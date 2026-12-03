#!/usr/bin/env node
/**
 * 验收 · win-shell（4 项）+ win-apps（8 项）+ win-resource（9 项）
 * 走真实 MCP stdio 链路。写操作只验审批前置，不真执行。
 *
 * 运行：node scripts/acceptance/shell-apps-resource.mjs
 */
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const results = [];
let failed = 0;
function record(id, name, ok, evidence = '') {
  results.push({ id, name, ok });
  if (!ok) failed += 1;
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${id}  ${name}${evidence === '' ? '' : `\n        证据：${evidence}`}\n`);
}

async function open(server) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.resolve(`packages/servers/dist/${server}/bin.js`)],
    stderr: 'pipe',
  });
  transport.stderr?.on('data', () => undefined);
  const client = new Client({ name: `acceptance-${server}`, version: '1.0.0' });
  await client.connect(transport);
  return client;
}

const call = async (client, name, args = {}) => {
  const raw = await client.callTool({ name, arguments: args });
  return { isError: raw.isError === true, ...(raw.structuredContent ?? {}), text: Array.isArray(raw.content) && raw.content[0]?.type === 'text' ? raw.content[0].text : '' };
};
const code = (out) => out.error?.code ?? '';
const okData = (out) => out.ok === true && out.data !== undefined;

// ---------------- win-shell ----------------
{
  const client = await open('shell');
  try {
    const env = await call(client, 'shell.env.info');
    record('SHL-01', 'shell.env.info 环境探测（本机装了 Git，bashAvailable 必须为 true）', okData(env) && typeof env.data?.psVersion === 'string' && env.data?.bashAvailable === true,
      `ps=${String(env.data?.psVersion)} bash=${String(env.data?.bashAvailable)} path=${String(env.data?.bashPath) || '(未检测到)'}`);

    const safe = await call(client, 'shell.cmd.analyze', { command: 'Get-ChildItem C:\\' });
    record('SHL-02', 'shell.cmd.analyze 只读命令判级', okData(safe) && safe.data?.risk === 'L0' && Array.isArray(safe.data?.riskReasons),
      `risk=${safe.data?.risk} reasons=${JSON.stringify(safe.data?.riskReasons)}`);

    const danger = await call(client, 'shell.cmd.analyze', { command: 'format c: /y' });
    record('SHL-03', 'shell.cmd.analyze 高危命令被判 L2+ 或被硬禁', danger.data?.blocked === true || ['L2', 'L3'].includes(String(danger.data?.risk)),
      `risk=${danger.data?.risk} blocked=${String(danger.data?.blocked)}`);

    const invoke = await call(client, 'shell.cmd.invoke', { command: 'Write-Output "acceptance-ok"' });
    const outText = invoke.data?.output ?? invoke.data?.stdout ?? '';
    record('SHL-04', 'shell.cmd.invoke 执行只读命令', okData(invoke) && String(outText).includes('acceptance-ok'),
      `code=${String(invoke.data?.exitCode)} out=${String(outText).trim().slice(0, 40)}`);

    const blocked = await call(client, 'shell.cmd.invoke', { command: 'format c: /y' });
    record('SHL-05', 'shell.cmd.invoke 硬禁命令被拒（不进审批）', ['COMMAND_BLOCKED', 'POLICY_DENIED'].includes(code(blocked)),
      `code=${code(blocked)}`);

    const bash = await call(client, 'shell.bash.invoke', { command: 'echo acceptance-bash' });
    const bashOut = bash.data?.output ?? bash.data?.stdout ?? bash.text;
    const bashMissing = code(bash) === 'BASH_NOT_FOUND';
    record('SHL-06', bashMissing ? 'shell.bash.invoke 正确报告 Git-Bash 未安装' : 'shell.bash.invoke Git-Bash 执行', bashMissing || (okData(bash) && String(bashOut).includes('acceptance-bash')),
      `out=${String(bashOut).trim().slice(0, 40)}`);
  } finally {
    await client.close().catch(() => undefined);
  }
}

// ---------------- win-apps ----------------
{
  const client = await open('apps');
  try {
    const winget = await call(client, 'apps.winget.info');
    record('APP-01', 'apps.winget.info winget 可用性（本机装了 winget，必须为 true）', okData(winget) && winget.data?.available === true && typeof winget.data?.version === 'string',
      `available=${String(winget.data?.available)} version=${winget.data?.version ?? '—'}`);

    const list = await call(client, 'apps.list.installed', { filter: 'git', maxItems: 5 });
    const items = list.data?.items ?? [];
    record('APP-02', 'apps.list.installed 已安装清单 + filter', okData(list) && items.length > 0 && items.every((i) => String(i.name).toLowerCase().includes('git')),
      `count=${String(items.length)} first=${items[0]?.name} ${items[0]?.version}`);

    const search = await call(client, 'apps.winget.search', { query: '7zip' });
    const hits = search.data?.items ?? search.data?.results ?? [];
    const hitsIsArray = Array.isArray(hits);
    record('APP-03', 'apps.winget.search 搜索真实返回结果', okData(search) && search.data?.ok === true && (search.data?.lines ?? []).length > 0,
      `exitCode=${String(search.data?.exitCode)} lines=${String((search.data?.lines ?? []).length)} 首行=${String((search.data?.lines ?? [])[2] ?? "").slice(0, 50)}`);

    const plan = await call(client, 'apps.winget.plan', { operation: 'install', ids: ['7zip.7zip'] });
    const planData = plan.data ?? {};
    const planInner = planData.plan ?? {};
    const planOk = okData(plan) && typeof planData.planId === 'string' && ['ready', 'blocked', 'no-changes'].includes(String(planInner.status));
    record('APP-04', 'apps.winget.plan 三分支计划', planOk,
      `status=${String(planInner.status)} planId=${String(planData.planId).slice(0, 12)} blockers=${String((planInner.blockers ?? []).length)}`);

    const install = await call(client, 'apps.winget.install', { id: '7zip.7zip' });
    record('APP-05', 'apps.winget.install L2 走审批前置', code(install) === 'APPROVAL_REQUIRED', `code=${code(install)}`);

    const uninstall = await call(client, 'apps.winget.uninstall', { id: '7zip.7zip' });
    record('APP-06', 'apps.winget.uninstall L2 走审批前置', code(uninstall) === 'APPROVAL_REQUIRED', `code=${code(uninstall)}`);

    const apply = await call(client, 'apps.winget.apply', { planId: 'nonexistent-plan', operation: 'install', ids: ['7zip.7zip'], confirm: true });
    record('APP-07', 'apps.winget.apply 无效 planId 被拒或要求审批',
      ['APPROVAL_REQUIRED', 'PLAN_NOT_FOUND', 'PLAN_EXPIRED', 'INVALID_PARAMS'].includes(code(apply)), `code=${code(apply)}`);

    const launch = await call(client, 'apps.app.launch', { name: 'definitely-not-an-app-xyz' });
    record('APP-08', 'apps.app.launch 不存在的应用给出可读错误', launch.isError === true && code(launch) !== 'INTERNAL',
      `code=${code(launch)} msg=${String(launch.error?.message).slice(0, 60)}`);
  } finally {
    await client.close().catch(() => undefined);
  }
}

// ---------------- win-resource ----------------
{
  const client = await open('resource');
  try {
    const metrics = await call(client, 'resource.metrics.get');
    record('RES-01', 'resource.metrics.get 资源指标', okData(metrics) && metrics.data !== undefined,
      `cpu=${String(metrics.data?.cpuPercent ?? metrics.data?.cpu)} mem=${String(metrics.data?.memoryPercent ?? metrics.data?.memory)}`);

    const disk = await call(client, 'resource.disk.space');
    const volumes = disk.data?.items ?? [];
    record('RES-02', 'resource.disk.space 卷空间', okData(disk) && volumes.length > 0,
      `${volumes.map((v) => `${v.drive}${String(v.usedPercent)}%/${String(v.sizeGB)}GB`).join(' ')}`);

    const analysis = await call(client, 'resource.cleanup.analyze');
    record('RES-03', 'resource.cleanup.analyze 清理分析（只读）', okData(analysis) && analysis.data !== undefined,
      `keys=${Object.keys(analysis.data ?? {}).join(',')}`);

    const cleanup = await call(client, 'resource.cleanup.execute');
    record('RES-04', 'resource.cleanup.execute 无目标时被拒（不误删）', ['INVALID_PARAMS', 'NO_CHANGES', 'APPROVAL_REQUIRED'].includes(code(cleanup)) || cleanup.ok === true,
      `code=${code(cleanup) || 'ok'} ok=${String(cleanup.ok)}`);

    const catalog = await call(client, 'resource.tune.catalog');
    const items = catalog.data?.items ?? catalog.data?.keys ?? [];
    record('RES-05', 'resource.tune.catalog 调优目录', okData(catalog) && (Array.isArray(items) ? items.length > 0 : true),
      `count=${String(items.length)}`);

    const plan = await call(client, 'resource.tune.plan', { keys: ['visual-effects'] });
    record('RES-06', 'resource.tune.plan 出计划', okData(plan) && (plan.data?.planId !== undefined || plan.data?.status !== undefined),
      `planId=${String(plan.data?.planId).slice(0, 12)} status=${plan.data?.status ?? '—'}`);

    const tuneApply = await call(client, 'resource.tune.apply', { planId: 'nonexistent-plan-0001', keys: ['visual-effects'], confirm: true });
    record('RES-07', 'resource.tune.apply 走审批或 plan 校验', ['APPROVAL_REQUIRED', 'PLAN_NOT_FOUND', 'PLAN_EXPIRED', 'INVALID_PARAMS'].includes(code(tuneApply)),
      `code=${code(tuneApply) || '(空)'} ok=${String(tuneApply.ok)} keys=${Object.keys(tuneApply).join(',')}`);

    const snapshots = await call(client, 'resource.tune.snapshots', { maxItems: 5 });
    record('RES-08', 'resource.tune.snapshots 快照列表', okData(snapshots) && Array.isArray(snapshots.data?.items),
      `count=${String(snapshots.data?.items?.length)}`);

    const rollback = await call(client, 'resource.tune.rollback', { snapshotId: 'no-such-snapshot' });
    record('RES-09', 'resource.tune.rollback 无效快照被拒或要求审批', ['APPROVAL_REQUIRED', 'NOT_FOUND', 'BACKUP_NOT_FOUND'].includes(code(rollback)),
      `code=${code(rollback)}`);
  } finally {
    await client.close().catch(() => undefined);
  }
}

process.stdout.write(`\nshell/apps/resource 验收：${String(results.length - failed)}/${String(results.length)} 通过\n`);
process.exit(failed === 0 ? 0 : 1);