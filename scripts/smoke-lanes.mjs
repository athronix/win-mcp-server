#!/usr/bin/env node
/**
 * 桥分道冒烟（CL-037 / IP-3）· 6 项
 *
 * 验两件事：
 *   1. 功能不坏：分道后 UIA 与窗口操作都还能正常调用（这是最大风险）
 *   2. 路由正确：UIA 调用落在 uia 道、窗口调用落在 main 道
 *
 * 性能只打印不断言 —— 单次 UIA 快照在本机可能只有几十毫秒，
 * "并发更快"的断言会变成 flaky 测试。并发不阻塞的行为由单测 L-02（假桥）钉住。
 *
 * 前置：npm run build
 * 运行：npm run smoke:lanes
 */
import { writeSync } from 'node:fs';
import { BridgeLaneRouter, PowerShellBridge, desktopLaneOf } from '../packages/core/dist/index.js';
import { desktopCapabilities } from '../packages/servers/dist/desktop/capabilities.js';

const results = [];
let failed = 0;
function check(id, name, ok, detail = '') {
  results.push({ id, name, ok });
  if (!ok) failed += 1;
  writeSync(1, `${ok ? 'PASS' : 'FAIL'}  ${id} ${name}${ok || detail === '' ? '' : ` :: ${String(detail).slice(0, 180)}`}\n`);
}

const router = new BridgeLaneRouter({
  factory: () => new PowerShellBridge({ onDiagnostic: () => undefined }),
  laneOf: desktopLaneOf,
  onDiagnostic: (lane, line) => {
    if (process.env['SMOKE_VERBOSE'] === '1') process.stderr.write(`[${lane}] ${line}\n`);
  },
});

try {
  await router.start();
  const specs = desktopCapabilities(router);
  const handlerOf = (id) => {
    const spec = specs.find((item) => item.id === id);
    if (spec?.handler === undefined) throw new Error(`缺少能力 ${id}`);
    return spec.handler;
  };
  const ctx = (risk) => ({ traceId: `lanes-${Date.now()}`, risk });

  // ---------- 1. 启动后只有主道 ----------
  check('LN-01', '启动后只创建主道（懒启动）', router.lanes.length === 1 && router.lanes[0] === 'main', router.lanes.join(','));

  // ---------- 2. 主道调用（窗口枚举） ----------
  const windows = await handlerOf('desktop.window.list')({}, ctx('L0'));
  const list = windows.data?.windows ?? windows.data?.items ?? [];
  const handle = list.find((item) => Number(item.handle ?? 0) > 0)?.handle ?? 0;
  check('LN-02', '主道调用正常（窗口枚举）', Array.isArray(list), `count=${String(list.length)}`);
  check('LN-03', '主道调用后仍未创建 uia 道', router.lanes.length === 1, router.lanes.join(','));

  // ---------- 3. uia 道调用（UIA 快照） ----------
  let snapOk = false;
  let snapDetail = '';
  if (handle > 0) {
    const started = Date.now();
    try {
      const snap = await handlerOf('desktop.ui.snapshot')({ handle, maxNodes: 80 }, ctx('L0'));
      snapOk = Array.isArray(snap.data?.nodes ?? snap.data?.items);
      snapDetail = `nodes=${String((snap.data?.nodes ?? snap.data?.items ?? []).length)} in ${String(Date.now() - started)}ms`;
    } catch (error) {
      snapDetail = `${error?.toolError?.code ?? error?.code}: ${String(error?.message ?? '').slice(0, 80)}`;
    }
  } else {
    snapDetail = '没有可用窗口句柄';
  }
  check('LN-04', 'uia 道调用正常（UIA 快照）', snapOk, snapDetail);
  check('LN-05', 'uia 道被按需创建（共 2 条道）', router.lanes.includes('uia') && router.lanes.length === 2, router.lanes.join(','));

  // ---------- 4. 并发：两条道同时工作 ----------
  const before = Date.now();
  const [winAgain, snapAgain] = await Promise.allSettled([
    handlerOf('desktop.window.list')({}, ctx('L0')),
    handle > 0 ? handlerOf('desktop.ui.snapshot')({ handle, maxNodes: 40 }, ctx('L0')) : Promise.resolve({ data: {} }),
  ]);
  const elapsed = Date.now() - before;
  check(
    'LN-06',
    '两条道可并发工作（都成功）',
    winAgain.status === 'fulfilled' && snapAgain.status === 'fulfilled',
    `elapsed=${String(elapsed)}ms`,
  );

  const status = router.status;
  writeSync(1, `\n分道状态：${status.lanes.map((item) => `${item.lane}(running=${String(item.running)})`).join(' + ')}\n`);
} catch (error) {
  check('LN-00', '冒烟执行未抛错', false, error instanceof Error ? error.message : String(error));
} finally {
  await router.stop().catch(() => undefined);
}

writeSync(1, `\n桥分道冒烟结果：${String(results.length - failed)}/${String(results.length)} 通过\n`);
process.exit(failed === 0 ? 0 : 1);