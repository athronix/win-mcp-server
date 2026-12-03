#!/usr/bin/env node
/**
 * 验收 · 业务指引（prompts + resources）
 *
 * 逐 server 走真实协议：每个 prompt 都 get 一次，每个 resource 都 read 一次。
 * 断言：非空、含可执行内容（工具名）、target 参数被注入。
 *
 * 运行：node scripts/acceptance/guidance.mjs
 */
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const SERVERS = ['system', 'shell', 'apps', 'resource', 'desktop', 'browser'];
const results = [];
let failed = 0;
function record(id, name, ok, evidence = '') {
  results.push({ id, name, ok });
  if (!ok) failed += 1;
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${id}  ${name}${evidence === '' ? '' : `\n        证据：${evidence}`}\n`);
}

let promptTotal = 0;
let resourceTotal = 0;

for (const server of SERVERS) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.resolve(`packages/servers/dist/${server}/bin.js`)],
    stderr: 'pipe',
  });
  transport.stderr?.on('data', () => undefined);
  const client = new Client({ name: `guidance-${server}`, version: '1.0.0' });

  try {
    await client.connect(transport);
    const [promptsRes, resourcesRes, toolsRes] = await Promise.all([
      client.listPrompts(),
      client.listResources(),
      client.listTools(),
    ]);
    const prompts = promptsRes.prompts ?? [];
    const resources = resourcesRes.resources ?? [];
    const toolNames = new Set(toolsRes.tools.map((tool) => tool.name));
    promptTotal += prompts.length;
    resourceTotal += resources.length;

    // 1) prompts：数量 + 逐个 get
    record(`G-${server}-p`, `${server} prompts 数量与逐个可读（${String(prompts.length)} 个）`, prompts.length > 0,
      prompts.map((p) => p.name).join(', '));

    for (const prompt of prompts) {
      let ok = false;
      let evidence = '';
      try {
        const got = await client.getPrompt({ name: prompt.name, arguments: { target: `验收目标-${server}` } });
        const text = (got.messages ?? [])
          .map((m) => (Array.isArray(m.content) ? m.content.map((c) => c.text ?? '').join('') : (m.content?.text ?? '')))
          .join('\n');
        // 正文里必须出现本 server 的真实工具名（证明它指向可执行能力，而不是空话）
        const mentioned = [...toolNames].filter((name) => text.includes(name));
        const injected = text.includes(`验收目标-${server}`);
        ok = text.length > 80 && mentioned.length > 0 && injected;
        evidence = `${prompt.name}: ${String(text.length)}字, 工具=${String(mentioned.length)}, target注入=${String(injected)}`;
      } catch (error) {
        evidence = `${prompt.name} 读取失败：${error instanceof Error ? error.message.slice(0, 60) : String(error)}`;
      }
      record(`G-${server}-p-${prompt.name}`, `prompt ${prompt.name} 内容可用`, ok, evidence);
    }

    // 2) resources：数量 + 逐个 read
    record(`G-${server}-r`, `${server} resources 数量（${String(resources.length)} 个）`, resources.length >= 2,
      resources.map((r) => r.uri).join(', '));

    for (const resource of resources) {
      let ok = false;
      let evidence = '';
      try {
        const got = await client.readResource({ uri: resource.uri });
        const content = got.contents?.[0];
        const text = String(content?.text ?? '');
        const isJson = String(content?.mimeType ?? '').includes('json');
        if (isJson) {
          const parsed = JSON.parse(text);
          ok = typeof parsed.total === 'number' && Array.isArray(parsed.capabilities) && parsed.capabilities.length > 0;
          evidence = `${resource.uri}: json total=${String(parsed.total)} items=${String(parsed.capabilities?.length)}`;
        } else {
          ok = text.length > 500;
          evidence = `${resource.uri}: ${String(text.length)}字`;
        }
      } catch (error) {
        evidence = `${resource.uri} 读取失败：${error instanceof Error ? error.message.slice(0, 60) : String(error)}`;
      }
      record(`G-${server}-r-${resource.uri.split('/').pop()}`, `resource ${resource.uri} 可读且非空`, ok, evidence);
    }
  } catch (error) {
    record(`G-${server}`, `${server} 指引验收`, false, error instanceof Error ? error.message : String(error));
  } finally {
    await client.close().catch(() => undefined);
  }
}

process.stdout.write(`\n业务指引验收：${String(results.length - failed)}/${String(results.length)} 通过（prompts ${String(promptTotal)} 个 / resources ${String(resourceTotal)} 个）\n`);
process.exit(failed === 0 ? 0 : 1);