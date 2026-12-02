/**
 * skills 的 MCP 暴露面（CL-035 / IP-1）
 *
 * 背景：初心的原话是"mcp-skills 以 mcp-prompts / resource 形式提供"，但在此之前
 * `gateway.ts` 只有 tools —— 73 个能力能调，Agent 却拿不到"什么时候该用哪个、
 * 什么情况下别用"。skills/*.md 只是仓库文件，得手工拷到客户端目录。
 *
 * 这里把同一份 SKILL.md 同时对客户端暴露成三种形态：
 *   resource  win-mcp://skills/<server>      → 手册全文（markdown）
 *   resource  win-mcp://capabilities         → 能力清单（json，由 registry 生成）
 *   prompt    <server>-sop-<n>               → 手册里 `### ` 小节变成可调用模板
 *
 * 关键取舍：**prompt 内容不手写，从 SKILL.md 的 SOP 小节现算**。这样手册改了 prompt
 * 自动跟着变，不存在"第二份需要同步的真相"。代价是 prompt 粒度等于 SOP 小节粒度 ——
 * 对本项目够用（每个 server 3~4 个小节）。
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CapabilitySpec } from '../contracts/capability.js';

/** SOP 小节抽出来的可调用模板 */
export interface SkillPrompt {
  name: string;
  title: string;
  description: string;
  body: string;
}

export interface SkillDocument {
  server: string;
  markdown: string;
  prompts: SkillPrompt[];
  /** 深度手册（可选）：比 SKILL.md 更细的坑与取舍 */
  handbook?: string;
}

/** 小标题里的引号/标点会进 prompt 描述，统一去掉外层引号 */
function cleanTitle(raw: string): string {
  return raw
    .replace(/^["'“‘]/, '')
    .replace(/["'”’]$/, '')
    .trim();
}

/**
 * 从 SKILL.md 里抽 `## SOP` 到下一个 `## ` 之间的 `### ` 小节。
 *
 * 不解析更深的层级：手册的结构约定是"## SOP"下每个 `### ` 一个场景，
 * 再深的列表项属于步骤内容。
 */
export function parseSopPrompts(markdown: string, server: string): SkillPrompt[] {
  const lines = markdown.split(/\r?\n/);
  const prompts: SkillPrompt[] = [];
  let inSop = false;
  let current: { title: string; lines: string[] } | null = null;

  const flush = (): void => {
    if (current === null) return;
    const body = current.lines.join('\n').trim();
    const title = cleanTitle(current.title);
    if (body.length > 0 && title.length > 0) {
      prompts.push({
        name: `${server}-sop-${String(prompts.length + 1)}`,
        title,
        description: `${server}：${title}`,
        body,
      });
    }
    current = null;
  };

  for (const line of lines) {
    if (/^##\s+SOP\s*$/.test(line)) {
      inSop = true;
      continue;
    }
    if (inSop && /^##\s+/.test(line)) {
      flush();
      inSop = false;
      continue;
    }
    if (!inSop) continue;
    if (line.startsWith('### ')) {
      flush();
      current = { title: line.slice(4).trim(), lines: [] };
      continue;
    }
    if (current !== null) current.lines.push(line);
  }
  flush();
  return prompts;
}

/** 读取单个 skill 目录（`<root>/<server>/SKILL.md`） */
export function loadSkill(root: string, server: string): SkillDocument | null {
  const file = path.join(root, `win-${server}`, 'SKILL.md');
  const alt = path.join(root, server, 'SKILL.md');
  const target = existsSync(file) ? file : existsSync(alt) ? alt : null;
  if (target === null) return null;
  const markdown = readFileSync(target, 'utf8');
  const handbookPath = path.join(path.dirname(target), 'HANDBOOK.md');
  const handbook = existsSync(handbookPath) ? readFileSync(handbookPath, 'utf8') : undefined;
  return { server, markdown, prompts: parseSopPrompts(markdown, server), ...(handbook !== undefined ? { handbook } : {}) };
}

/** skills 根目录：从入口脚本往上找 `skills/`（最多 6 层），找不到就返回 null */
export function resolveSkillsRoot(entry: string = process.argv[1] ?? ''): string | null {
  if (entry === '') return null;
  let dir = path.dirname(path.resolve(entry));
  for (let depth = 0; depth < 6; depth += 1) {
    const candidate = path.join(dir, 'skills');
    if (existsSync(candidate) && statSync(candidate).isDirectory()) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/** 能力清单（给客户端做"我有哪些工具"的机器可读视图；参数 schema 在 tools/list 里） */
export function capabilitiesSnapshot(specs: readonly CapabilitySpec[]): Record<string, unknown> {
  return {
    total: specs.length,
    byRisk: specs.reduce<Record<string, number>>((acc, spec) => {
      acc[spec.risk] = (acc[spec.risk] ?? 0) + 1;
      return acc;
    }, {}),
    capabilities: specs.map((spec) => ({
      id: spec.id,
      name: spec.name,
      risk: spec.risk,
      destructive: spec.destructive === true,
      // domain 从 ID 第一段推导：CapabilitySpec 没有 domain 字段（那是 registry 归一化后才有的）
      domain: spec.id.split('.')[0] ?? '',
    })),
  };
}

export const SKILLS_URI_PREFIX = 'win-mcp://skills/';
export const HANDBOOK_URI_PREFIX = 'win-mcp://handbooks/';
export const CAPABILITIES_URI = 'win-mcp://capabilities';

export interface SkillSurfaceOptions {
  /** skills 根目录；为 null 时只注册能力清单资源 */
  skillsRoot: string | null;
  /** 本 server 的短名（system/shell/apps/resource/desktop/browser） */
  server: string;
  /** 该 server 的能力清单（用于 resources/capabilities） */
  specs: readonly CapabilitySpec[];
}

export interface SkillSurfaceResult {
  resources: string[];
  prompts: string[];
}

/**
 * 把一个 server 的 skills 与能力清单挂到 MCP 上。
 *
 * 全部失败都是"跳过"而非"抛错"：手册缺失不该让 server 起不来 ——
 * 有 tools 就能工作，只是 Agent 少了指引。
 */
export function registerSkillSurface(server: McpServer, options: SkillSurfaceOptions): SkillSurfaceResult {
  const resources: string[] = [];
  const prompts: string[] = [];
  const doc = options.skillsRoot === null ? null : loadSkill(options.skillsRoot, options.server);

  if (doc !== null) {
    server.registerResource(
      `${options.server}-skill`,
      `${SKILLS_URI_PREFIX}${options.server}`,
      {
        title: `win-${options.server} 场景手册`,
        description: `win-${options.server} 的能力速查 / SOP / 不要做（Markdown 全文）`,
        mimeType: 'text/markdown',
      },
      () => ({
        contents: [
          {
            uri: `${SKILLS_URI_PREFIX}${options.server}`,
            mimeType: 'text/markdown',
            text: doc.markdown,
          },
        ],
      }),
    );
    resources.push(`${SKILLS_URI_PREFIX}${options.server}`);

    if (doc.handbook !== undefined) {
      server.registerResource(
        `${options.server}-handbook`,
        `${HANDBOOK_URI_PREFIX}${options.server}`,
        {
          title: `win-${options.server} 深度手册`,
          description: `win-${options.server} 的取舍与踩坑（比 SKILL.md 更细）`,
          mimeType: 'text/markdown',
        },
        () => ({
          contents: [
            {
              uri: `${HANDBOOK_URI_PREFIX}${options.server}`,
              mimeType: 'text/markdown',
              text: doc.handbook ?? '',
            },
          ],
        }),
      );
      resources.push(`${HANDBOOK_URI_PREFIX}${options.server}`);
    }

    for (const prompt of doc.prompts) {
      server.registerPrompt(
        prompt.name,
        {
          title: prompt.title,
          description: prompt.description,
          argsSchema: { target: z.string().optional() },
        },
        (args) => {
          const target = args.target === undefined || args.target.length === 0 ? '（用户未指定，先问清目标）' : args.target;
          return {
            description: prompt.description,
            messages: [
              {
                role: 'user' as const,
                content: {
                  type: 'text' as const,
                  text:
                    `你在操作一台 Windows 机器。下面是《${prompt.title}》的标准流程，请按步骤执行；` +
                    `每一步涉及写入或不可逆操作时，先向用户确认再继续。\n\n` +
                    `${prompt.body}\n\n本次目标：${target}`,
                },
              },
            ],
          };
        },
      );
      prompts.push(prompt.name);
    }
  }

  server.registerResource(
    'capabilities',
    CAPABILITIES_URI,
    {
      title: 'win-mcp 能力清单',
      description: '本 server 暴露的全部能力（id / risk / destructive / domain），机器可读',
      mimeType: 'application/json',
    },
    () => ({
      contents: [
        {
          uri: CAPABILITIES_URI,
          mimeType: 'application/json',
          text: JSON.stringify(capabilitiesSnapshot(options.specs), null, 2),
        },
      ],
    }),
  );
  resources.push(CAPABILITIES_URI);

  return { resources, prompts };
}

/** 只读：列出 skills 根下有哪些 server 手册（给测试与自检用） */
export function listSkillServers(root: string): string[] {
  return readdirSync(root)
    .filter((name) => existsSync(path.join(root, name, 'SKILL.md')))
    .map((name) => name.replace(/^win-/, ''))
    .sort();
}