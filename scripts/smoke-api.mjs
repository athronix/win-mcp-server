#!/usr/bin/env node
/**
 * 能力层契约冒烟（CL-037 / IP-2）· 覆盖 73 项
 *
 * 为什么需要它：`smoke-cdp.mjs` 直接调 CdpRuntime、`smoke-desktop.mjs` 直接调桥模块函数 ——
 * 它们验的是**实现**，而 capability handler 这一层的 schema 默认值、参数映射、
 * 返回结构、错误码映射从来没被执行过（CL-034 的 F3）。
 *
 * 这里只验契约，不验业务：
 *   1. 元数据：id 三段式 / risk 合法 / 名称与描述非空 / handler 是函数
 *   2. 调用：每个 L0 能力用最小参数真调一次，断言
 *        - 成功时返回带 data 的对象
 *        - 失败时错误码在白名单内（不出现 UNKNOWN / INTERNAL）
 *
 * L2/L3 不真调（会写系统或触发审批），只做元数据检查 —— 这一点在 TEST-PLAN 里写明。
 *
 * 前置：npm run build
 * 运行：npm run smoke:api
 */
import { writeSync } from 'node:fs';
import { PowerShellBridge } from '../packages/core/dist/index.js';
import { systemCapabilities } from '../packages/servers/dist/system/capabilities.js';
import { desktopCapabilities } from '../packages/servers/dist/desktop/capabilities.js';
import { resourceCapabilities } from '../packages/servers/dist/resource/capabilities.js';
import { browserCapabilities } from '../packages/servers/dist/browser/capabilities.js';
import { shellCapabilities } from '../packages/servers/dist/shell/capabilities.js';
import { appsCapabilities } from '../packages/servers/dist/apps/capabilities.js';

const results = [];
let failed = 0;
function check(id, name, ok, detail = '') {
  results.push({ id, name, ok });
  if (!ok) failed += 1;
  writeSync(1, `${ok ? 'PASS' : 'FAIL'}  ${id} ${name}${ok || detail === '' ? '' : ` :: ${String(detail).slice(0, 180)}`}\n`);
}

const FACTORIES = [
  ['system', systemCapabilities],
  ['desktop', desktopCapabilities],
  ['resource', resourceCapabilities],
  ['browser', browserCapabilities],
  ['shell', shellCapabilities],
  ['apps', appsCapabilities],
];

/** 允许出现的错误码：这些是"契约内的失败"，说明能力本身在正常工作 */
const ALLOWED_ERRORS = new Set([
  'PROVIDER_UNAVAILABLE',
  'CDP_UNAVAILABLE',
  'POLICY_DENIED',
  'INVALID_PARAMS',
  'WINDOW_NOT_FOUND',
  'NOT_FOUND',
  'ELEMENT_NOT_FOUND',
  'BRIDGE_REMOTE',
]);

/** 无副作用、可安全调用的 L0 能力及其最小参数 */
const SAFE_CALLS = {
  system: {
    'system.info.get': {},
    'system.service.list': { maxItems: 3 },
    'system.process.list': { top: 3 },
    'system.startup.list': {},
    'system.network.get': {},
    'system.eventlog.query': { maxEvents: 3 },
    'system.task.list': { maxItems: 3 },
    'system.backup.list': { maxItems: 3 },
  },
  desktop: {
    'desktop.window.list': {},
    'desktop.clipboard.get': {},
    'desktop.ui.focused': {},
    'desktop.control.state': {},
    'desktop.recorder.list': {},
  },
  resource: {
    'resource.metrics.get': {},
    'resource.disk.space': {},
    'resource.tune.catalog': {},
    'resource.tune.snapshots': {},
  },
  browser: {
    'browser.profile.list': {},
    'browser.bookmark.list': { maxItems: 3 },
    'browser.cdp.status': {},
    'browser.cdp.downloads': { maxItems: 3 },
  },
  shell: {
    'shell.env.info': {},
  },
  apps: {
    'apps.list.installed': { maxItems: 3 },
  },
};

let totalSpecs = 0;
const allIds = new Set();

// ---------- 1. 元数据契约（全部 73 项，不需要桥） ----------
const metaProblems = [];
for (const [name, factory] of FACTORIES) {
  const specs = factory({ call: async () => ({ ok: true, data: {} }) });
  totalSpecs += specs.length;
  for (const spec of specs) {
    allIds.add(spec.id);
    const parts = spec.id.split('.');
    if (parts.length !== 3) metaProblems.push(`${spec.id}: ID 不是三段式`);
    if (!spec.id.startsWith(`${name}.`)) metaProblems.push(`${spec.id}: 前缀与目录 ${name} 不符`);
    if (!['L0', 'L1', 'L2', 'L3'].includes(spec.risk)) metaProblems.push(`${spec.id}: risk=${String(spec.risk)}`);
    if (typeof spec.name !== 'string' || spec.name.length === 0) metaProblems.push(`${spec.id}: name 为空`);
    if (typeof spec.description !== 'string' || spec.description.length < 10) metaProblems.push(`${spec.id}: description 过短`);
    if (typeof spec.handler !== 'function') metaProblems.push(`${spec.id}: 缺 handler`);
    if (spec.inputSchema === undefined) metaProblems.push(`${spec.id}: 缺 inputSchema`);
    if ((spec.risk === 'L2' || spec.risk === 'L3') && spec.destructive !== true) {
      metaProblems.push(`${spec.id}: 风险 ${spec.risk} 但未标 destructive`);
    }
  }
}
check('API-01', `元数据契约：${String(totalSpecs)} 项全部合规（ID/risk/name/desc/handler/schema）`, metaProblems.length === 0, metaProblems.slice(0, 6).join('; '));

const riskCount = {};
for (const [, factory] of FACTORIES) {
  for (const spec of factory({ call: async () => ({ ok: true, data: {} }) })) riskCount[spec.risk] = (riskCount[spec.risk] ?? 0) + 1;
}
check('API-02', '风险分布符合预期（L0 34 / L1 12 / L2 25 / L3 2）', riskCount.L0 === 34 && riskCount.L1 === 12 && riskCount.L2 === 25 && riskCount.L3 === 2, JSON.stringify(riskCount));

// ---------- 2. 调用契约（逐个 server 起桥，只调 SAFE_CALLS 里的 L0） ----------
const ctx = (risk) => ({ traceId: `api-smoke-${Date.now()}`, risk });

for (const [name, factory] of FACTORIES) {
  const calls = SAFE_CALLS[name] ?? {};
  if (Object.keys(calls).length === 0) {
    check(`API-${name}`, `${name}：无可安全调用的 L0（跳过）`, true, '');
    continue;
  }

  const bridge = new PowerShellBridge({ onDiagnostic: () => undefined });
  let started = false;
  const problems = [];
  let okCount = 0;
  try {
    await bridge.start();
    started = true;
    const specs = factory(bridge);
    for (const [id, args] of Object.entries(calls)) {
      const spec = specs.find((item) => item.id === id);
      if (spec?.handler === undefined) {
        problems.push(`${id}: spec 缺失`);
        continue;
      }
      try {
        const out = await spec.handler(args, ctx(spec.risk));
        if (typeof out !== 'object' || out === null || !('data' in out)) problems.push(`${id}: 返回里没有 data`);
        else okCount += 1;
      } catch (error) {
        const code = error?.toolError?.code ?? error?.code ?? 'UNKNOWN';
        if (ALLOWED_ERRORS.has(code)) okCount += 1;
        else problems.push(`${id}: ${String(code)} ${String(error?.message ?? '').slice(0, 60)}`);
      }
    }
  } catch (error) {
    problems.push(`桥启动失败：${String(error?.message ?? error).slice(0, 80)}`);
  } finally {
    if (started) await bridge.stop().catch(() => undefined);
  }

  check(
    `API-${name}`,
    `${name}：${String(okCount)}/${String(Object.keys(calls).length)} 个 L0 能力调用契约成立`,
    problems.length === 0,
    problems.slice(0, 4).join('; '),
  );
}

// ---------- 3. 一致性：能力 ID 唯一 + 与 FUNCTION-SPEC 对齐由 verify:skills 负责 ----------
check('API-03', '能力 ID 全局唯一且无跨域重名', allIds.size === totalSpecs, `${String(allIds.size)}/${String(totalSpecs)}`);

// ---------- 4. 注册表根名归一化（CL-042） ----------
// 以前只认 HKLM:\\X 这种 provider 形式，写 HKLM\\X 或 HKEY_LOCAL_MACHINE\\X 会静默返回
// exists=false —— Agent 会误判成"这个键不存在"，进而给出错结论。
const registryCases = [];
const regBridge = new PowerShellBridge({ onDiagnostic: () => undefined });
try {
  await regBridge.start();
  const regSpecs = systemCapabilities(regBridge);
  const regRead = regSpecs.find((item) => item.id === 'system.registry.read')?.handler;
  if (regRead === undefined) throw new Error('缺少 system.registry.read');
  const regCtx = { traceId: `api-reg-${Date.now()}`, risk: 'L0' };
  const tail = 'SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion';
  for (const root of ['HKLM', 'HKEY_LOCAL_MACHINE']) {
    for (const sep of ['', ':']) {
      const path = `${root}${sep}\\${tail}`;
      const out = await regRead({ path, name: 'ProductName' }, regCtx);
      registryCases.push({ form: `${root}${sep}`, ok: out.data?.exists === true && typeof out.data?.value === 'string' });
    }
  }
  // 两种失败原因要能区分
  const missValue = await regRead({ path: `HKLM\\${tail}`, name: 'NoSuchValue' }, regCtx);
  const missKey = await regRead({ path: 'HKLM\\SOFTWARE\\NoSuchKey\\X', name: 'ProductName' }, regCtx);
  const reasonsOk = missValue.data?.reason === 'VALUE_NOT_FOUND' && missKey.data?.reason === 'KEY_NOT_FOUND';
  check(
    'API-registry',
    '注册表根名四种写法（HKLM/HKEY_LOCAL_MACHINE × 带不带冒号）都能读到',
    registryCases.every((item) => item.ok),
    registryCases.map((item) => `${item.form}:${String(item.ok)}`).join(' '),
  );
  check('API-registry-reason', '键不存在与值不存在给出不同 reason', reasonsOk, `value=${String(missValue.data?.reason)} key=${String(missKey.data?.reason)}`);
} catch (error) {
  check('API-registry', '注册表归一化验证', false, error instanceof Error ? error.message : String(error));
} finally {
  await regBridge.stop().catch(() => undefined);
}
writeSync(1, `\n能力层契约冒烟结果：${String(results.length - failed)}/${String(results.length)} 通过（${String(totalSpecs)} 项能力）\n`);
process.exit(failed === 0 ? 0 : 1);