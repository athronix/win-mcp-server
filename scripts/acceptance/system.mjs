#!/usr/bin/env node
/**
 * 验收 · win-system（13 项）
 *
 * 走真实 MCP stdio 链路（schema → 策略 → 判级 → 审批 → handler → envelope）。
 * L2/L3 只验"第一次调用返回 APPROVAL_REQUIRED 且系统状态未变"，不真执行写操作。
 *
 * 运行：node scripts/acceptance/system.mjs
 */
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const results = [];
let failed = 0;
function record(id, name, ok, evidence = '') {
  results.push({ id, name, ok, evidence });
  if (!ok) failed += 1;
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${id}  ${name}${evidence === '' ? '' : `\n        证据：${evidence}`}\n`);
}

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [path.resolve('packages/servers/dist/system/bin.js')],
  stderr: 'pipe',
});
transport.stderr?.on('data', () => undefined);
const client = new Client({ name: 'acceptance-system', version: '1.0.0' });
await client.connect(transport);

async function call(name, args = {}) {
  const raw = await client.callTool({ name, arguments: args });
  const structured = raw.structuredContent ?? {};
  const text = Array.isArray(raw.content) && raw.content[0]?.type === 'text' ? raw.content[0].text : '';
  return { isError: raw.isError === true, ...structured, text, raw };
}

const errorCode = (out) => out.error?.code ?? (out.raw?.isError ? 'UNKNOWN' : '');
const okData = (out) => out.ok === true && out.data !== undefined;

try {
  // 1
  const info = await call('system.info.get');
  record('SYS-01', 'system.info.get 系统概览', okData(info) && typeof info.data.hostname === 'string',
    `hostname=${info.data?.hostname} os=${info.data?.os} build=${info.data?.build} 核=${String(info.data?.cpuLogical)}`);

  // 2
  const services = await call('system.service.list', { filter: 'wuauserv', maxItems: 5 });
  const svcItems = services.data?.items ?? [];
  record('SYS-02', 'system.service.list 服务列表 + filter 生效', okData(services) && svcItems.length === 1 && svcItems[0].name === 'wuauserv',
    `count=${String(svcItems.length)} name=${svcItems[0]?.name} status=${svcItems[0]?.status} startType=${svcItems[0]?.startType}`);

  // 3 L2：只验审批前置 + 状态未变
  const before3 = await call('system.service.list', { filter: 'wuauserv', maxItems: 1 });
  const control = await call('system.service.control', { name: 'wuauserv', action: 'stop' });
  const after3 = await call('system.service.list', { filter: 'wuauserv', maxItems: 1 });
  const approvalOk = control.isError === false && errorCode(control) === 'APPROVAL_REQUIRED' && typeof control.approval?.approvalId === 'string';
  const unchanged = before3.data?.items?.[0]?.status === after3.data?.items?.[0]?.status;
  record('SYS-03', 'system.service.control L2 走审批前置且系统状态未变', approvalOk && unchanged,
    `code=${errorCode(control)} isError=${String(control.isError)} approvalId=${String(control.approval?.approvalId).slice(0, 12)}… 状态 ${String(before3.data?.items?.[0]?.status)}→${String(after3.data?.items?.[0]?.status)}`);
  if (typeof control.approval?.approvalId === 'string') {
    // 用错参数复用凭证应被拒（验参数哈希绑定）
    const reuse = await call('system.service.control', { name: 'wuauserv', action: 'start', __approvalId: control.approval.approvalId });
    record('SYS-03b', '审批凭证与参数绑定（改参数即失效）', errorCode(reuse) === 'APPROVAL_MISMATCH' || errorCode(reuse) === 'APPROVAL_REQUIRED',
      `code=${errorCode(reuse)}`);
  }

  // 4
  const proc = await call('system.process.list', { top: 3 });
  const procItems = proc.data?.items ?? [];
  record('SYS-04', 'system.process.list 进程列表 + top 生效', okData(proc) && procItems.length > 0 && procItems.length <= 3,
    `count=${String(procItems.length)} first=${procItems[0]?.name}(cpu=${String(procItems[0]?.cpuPercent)})`);

  // 5 L2
  const terminate = await call('system.process.terminate', { name: 'no-such-process-for-acceptance' });
  record('SYS-05', 'system.process.terminate L2 走审批前置', errorCode(terminate) === 'APPROVAL_REQUIRED',
    `code=${errorCode(terminate)}`);

  // 6
  const events = await call('system.eventlog.query', { logName: 'System', maxEvents: 3 });
  const evItems = events.data?.items ?? [];
  record('SYS-06', 'system.eventlog.query 事件日志', okData(events) && Array.isArray(evItems),
    `count=${String(evItems.length)} first=${evItems[0]?.id ?? '—'} level=${evItems[0]?.level ?? '—'}`);

  // 7
  const tasks = await call('system.task.list', { maxItems: 5 });
  const taskItems = tasks.data?.items ?? [];
  record('SYS-07', 'system.task.list 计划任务', okData(tasks) && Array.isArray(taskItems),
    `count=${String(taskItems.length)} first=${taskItems[0]?.name ?? '—'}`);

  // 8
  const reg = await call('system.registry.read', { path: 'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion', name: 'ProductName' });
  record('SYS-08', 'system.registry.read 读注册表（HKLM 无冒号写法）', okData(reg) && reg.data?.exists === true,
    `path=${reg.data?.path} exists=${String(reg.data?.exists)} value=${reg.data?.value}`);

  // 9 L2
  const regWrite = await call('system.registry.write', { path: 'HKCU\\Software\\winmcp-acceptance', name: 'probe', value: '1' });
  record('SYS-09', 'system.registry.write L2 走审批前置（未落盘）', errorCode(regWrite) === 'APPROVAL_REQUIRED',
    `code=${errorCode(regWrite)}`);

  // 10
  const startup = await call('system.startup.list');
  record('SYS-10', 'system.startup.list 启动项', okData(startup) && Array.isArray(startup.data?.items),
    `count=${String(startup.data?.items?.length)}`);

  // 11
  const net = await call('system.network.get');
  record('SYS-11', 'system.network.get 网络配置', okData(net) && net.data !== undefined,
    `adapters=${String(net.data?.adapters?.length ?? net.data?.items?.length ?? '?')}`);

  // 12
  const backups = await call('system.backup.list', { maxItems: 5 });
  record('SYS-12', 'system.backup.list 设置备份列表', okData(backups) && Array.isArray(backups.data?.items),
    `count=${String(backups.data?.items?.length)}`);

  // 13
  const restore = await call('system.backup.restore', { backupId: 'no-such-backup' });
  record('SYS-13', 'system.backup.restore 走审批前置（L2 + destructive）', errorCode(restore) === 'APPROVAL_REQUIRED',
    `code=${errorCode(restore)} risk=${String(restore.risk)}`);
} catch (error) {
  record('SYS-00', '验收执行未抛错', false, error instanceof Error ? error.message : String(error));
} finally {
  await client.close().catch(() => undefined);
}

process.stdout.write(`\nwin-system 验收：${String(results.length - failed)}/${String(results.length)} 通过\n`);
process.exit(failed === 0 ? 0 : 1);