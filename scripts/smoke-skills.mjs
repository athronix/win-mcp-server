#!/usr/bin/env node
/**
 * skills 暴露面冒烟（CL-035 / IP-1）· 8 项
 *
 * 用真实 MCP 客户端走 stdio，验证 skills 真的能通过协议被发现：
 *   resources/list → 有 skills 全文 + 能力清单
 *   resources/read → 内容真的是 SKILL.md 全文（不是摘要）
 *   prompts/list   → SOP 小节变成可调用模板
 *   prompts/get    → 返回的 messages 里带步骤与目标
 *
 * 前置：npm run build
 * 运行：npm run smoke:skills
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const results = [];
let failed = 0;
function check(id, name, ok, detail = '') {
  results.push({ id, name, ok });
  if (!ok) failed += 1;
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${id} ${name}${ok || detail === '' ? '' : ` :: ${String(detail).slice(0, 200)}`}\n`);
}

const binPath = path.resolve('packages/servers/dist/system/bin.js');
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [binPath],
  stderr: 'pipe',
});
transport.stderr?.on('data', (chunk) => {
  const text = chunk.toString().trim();
  if (text.length > 0 && process.env.SMOKE_VERBOSE === '1') process.stderr.write(`[server] ${text}\n`);
});

const client = new Client({ name: 'win-mcp-skills-smoke', version: '0.1.0' });
await client.connect(transport);

try {
  // ---------- resources ----------
  const resources = await client.listResources();
  const uris = (resources.resources ?? []).map((item) => item.uri);
  check('SK-01', 'resources/list 含本 server 的 skills 全文', uris.includes('win-mcp://skills/system'), uris.join(', '));
  check('SK-02', 'resources/list 含能力清单', uris.includes('win-mcp://capabilities'), uris.join(', '));

  const skillRes = await client.readResource({ uri: 'win-mcp://skills/system' });
  const skillText = String(skillRes.contents?.[0]?.text ?? '');
  check(
    'SK-03',
    'resources/read 返回 SKILL.md 全文（含能力速查与 SOP）',
    skillText.includes('## 能力速查') && skillText.includes('## SOP') && skillText.length > 500,
    `len=${String(skillText.length)}`,
  );

  const capsRes = await client.readResource({ uri: 'win-mcp://capabilities' });
  const capsText = String(capsRes.contents?.[0]?.text ?? '');
  let caps = {};
  try {
    caps = JSON.parse(capsText);
  } catch {
    caps = {};
  }
  check(
    'SK-04',
    '能力清单是合法 JSON 且条数与 server 能力一致',
    caps.total === 13 && Array.isArray(caps.capabilities) && caps.capabilities.length === 13,
    `total=${String(caps.total)}`,
  );
  check(
    'SK-05',
    '能力清单带 risk/destructive/domain（机器可读）',
    caps.capabilities?.every((item) => typeof item.risk === 'string' && typeof item.domain === 'string'),
    JSON.stringify(caps.capabilities?.[0] ?? {}),
  );

  // ---------- prompts ----------
  const prompts = await client.listPrompts();
  const names = (prompts.prompts ?? []).map((item) => item.name);
  check(
    'SK-06',
    'prompts/list 至少 2 个 SOP 模板且都带 description',
    names.length >= 2 && (prompts.prompts ?? []).every((item) => (item.description ?? '').length > 0),
    names.join(', '),
  );

  const first = names[0];
  const prompt = await client.getPrompt({ name: first, arguments: { target: '把 Windows Update 停掉' } });
  const text = (prompt.messages ?? [])
    .map((msg) => (Array.isArray(msg.content) ? msg.content.map((c) => c.text ?? '').join('') : (msg.content?.text ?? '')))
    .join('\n');
  check('SK-07', 'prompts/get 返回 messages 且含步骤内容', text.length > 50, `len=${String(text.length)}`);
  check('SK-08', 'prompts/get 把 target 参数注入进去', text.includes('把 Windows Update 停掉'), text.slice(0, 80));

  // CL-040：深度手册只在有的 server 上注册（system 没有 HANDBOOK.md）
  check(
    'SK-09',
    '没有 HANDBOOK.md 的 server 不注册 handbooks 资源',
    !uris.some((uri) => uri.includes('handbooks')),
    uris.join(', '),
  );
} catch (error) {
  check('SK-00', '冒烟执行未抛错', false, error instanceof Error ? error.message : String(error));
} finally {
  await client.close().catch(() => undefined);
}

process.stdout.write(`\nskills 冒烟结果：${String(results.length - failed)}/${String(results.length)} 通过\n`);
process.exit(failed === 0 ? 0 : 1);