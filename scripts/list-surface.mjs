#!/usr/bin/env node
/**
 * 能力面清点：逐 server 走真实 MCP 协议列出 tools / prompts / resources
 *
 * 用途：验收的「清单»阶段 —— 先看清客户端实际能看到什么，再逐项测。
 * 运行：node scripts/list-surface.mjs [server...]
 */
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const SERVERS = process.argv.length > 2 ? process.argv.slice(2) : ['system', 'shell', 'apps', 'resource', 'desktop', 'browser'];

const row = (cells, widths) => cells.map((cell, index) => String(cell).padEnd(widths[index] ?? 0)).join('  ');

for (const name of SERVERS) {
  const bin = path.resolve(`packages/servers/dist/${name}/bin.js`);
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [bin],
    stderr: 'pipe',
  });
  transport.stderr?.on('data', () => undefined);
  const client = new Client({ name: 'surface-lister', version: '1.0.0' });

  const started = Date.now();
  try {
    await client.connect(transport);
    const [tools, prompts, resources] = await Promise.all([
      client.listTools(),
      client.listPrompts().catch(() => ({ prompts: [] })),
      client.listResources().catch(() => ({ resources: [] })),
    ]);

    console.log(`\n${'='.repeat(96)}`);
    console.log(`win-mcp-${name}  ·  tools ${String(tools.tools.length)} / prompts ${String((prompts.prompts ?? []).length)} / resources ${String((resources.resources ?? []).length)}  ·  ${String(Date.now() - started)}ms`);
    console.log('='.repeat(96));
    console.log(row(['#', 'tool', 'risk', 'RO', 'DESTR', 'IDEM', 'OPEN', 'params'], [3, 34, 4, 4, 6, 5, 5, 40]));
    console.log('-'.repeat(96));
    tools.tools.forEach((tool, index) => {
      const ann = tool.annotations ?? {};
      const schema = tool.inputSchema ?? {};
      const params = Object.keys(schema.properties ?? {}).filter((key) => key !== '__approvalId');
      const required = new Set(schema.required ?? []);
      console.log(
        row(
          [
            index + 1,
            tool.name,
            (String(tool.description ?? '').match(/L([0-3])\b/) ?? ['',''])[1] ? 'L' + (String(tool.description).match(/L([0-3])\b/) ?? [])[1] : '',
            ann.readOnlyHint === true ? 'Y' : '-',
            ann.destructiveHint === true ? 'Y' : '-',
            ann.idempotentHint === true ? 'Y' : '-',
            ann.openWorldHint === true ? 'Y' : '-',
            params.map((key) => (required.has(key) ? `${key}*` : key)).join(',') || '—',
          ],
          [3, 34, 4, 4, 6, 5, 5, 40],
        ),
      );
    });

    if ((prompts.prompts ?? []).length > 0) {
      console.log(`\nprompts:`);
      for (const prompt of prompts.prompts) {
        console.log(`  - ${prompt.name}  ·  ${prompt.description ?? ''}  ·  args=${(prompt.arguments ?? []).map((a) => a.name).join(',') || '—'}`);
      }
    }
    if ((resources.resources ?? []).length > 0) {
      console.log(`\nresources:`);
      for (const resource of resources.resources) {
        console.log(`  - ${resource.uri}  ·  ${resource.name ?? ''}  ·  ${resource.mimeType ?? ''}`);
      }
    }
  } catch (error) {
    console.log(`\n[${name}] 启动失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    await client.close().catch(() => undefined);
  }
}