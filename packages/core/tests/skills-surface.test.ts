import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  CAPABILITIES_URI,
  SKILLS_URI_PREFIX,
  capabilitiesSnapshot,
  listSkillServers,
  loadSkill,
  parseSopPrompts,
  registerSkillSurface,
  resolveSkillsRoot,
} from '../src/transport/skills.js';

const SAMPLE = `---
name: win-demo
description: 演示
---

# win-demo 场景手册

## 能力速查（2 项）

| 工具 | 风险 | 说明 |
|---|---|---|
| \`demo.a.b\` | L0 | 演示 |

## SOP

### "看看机器状态"
1. \`demo.a.b { }\`
2. 再看一眼

### "装个软件"
1. \`demo.a.b { x: 1 }\`

## 不要做

- 不要乱来
`;

describe('SKILL.md 解析', () => {
  it('SKL-001 每个 ### 小节变成一个 prompt，标题去掉引号', () => {
    const prompts = parseSopPrompts(SAMPLE, 'demo');
    expect(prompts).toHaveLength(2);
    expect(prompts[0]?.name).toBe('demo-sop-1');
    expect(prompts[0]?.title).toBe('看看机器状态');
    expect(prompts[0]?.body).toContain('demo.a.b');
    expect(prompts[1]?.title).toBe('装个软件');
  });

  it('SKL-002 只抽 SOP 段，不要做段不算 prompt', () => {
    const prompts = parseSopPrompts(SAMPLE, 'demo');
    expect(prompts.map((item) => item.title)).not.toContain('不要做');
    expect(prompts.every((item) => !item.body.includes('不要乱来'))).toBe(true);
  });

  it('SKL-003 没有 SOP 段时返回空数组（不抛错）', () => {
    expect(parseSopPrompts('# 只有标题\n\n## 其他\n\n内容', 'demo')).toEqual([]);
  });

  it('SKL-004 空小节被跳过（标题后立刻是下一个标题）', () => {
    const md = '## SOP\n\n### 空\n\n### 有内容\n1. 做事\n';
    const prompts = parseSopPrompts(md, 'demo');
    expect(prompts).toHaveLength(1);
    expect(prompts[0]?.title).toBe('有内容');
  });
});

describe('skills 目录加载', () => {
  const withRoot = (fn: (root: string) => void): void => {
    const root = mkdtempSync(path.join(tmpdir(), 'winmcp-skills-'));
    try {
      mkdirSync(path.join(root, 'win-demo'));
      writeFileSync(path.join(root, 'win-demo', 'SKILL.md'), SAMPLE);
      writeFileSync(path.join(root, 'README.md'), '# not a skill');
      fn(root);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };

  it('SKL-005 加载 win-<server>/SKILL.md 并解析出 prompt', () => {
    withRoot((root) => {
      const doc = loadSkill(root, 'demo');
      expect(doc?.server).toBe('demo');
      expect(doc?.markdown).toContain('win-demo 场景手册');
      expect(doc?.prompts).toHaveLength(2);
    });
  });

  it('SKL-006 目录不存在时返回 null，不抛错', () => {
    withRoot((root) => {
      expect(loadSkill(root, 'nope')).toBeNull();
    });
  });

  it('SKL-007 listSkillServers 只认含 SKILL.md 的子目录', () => {
    withRoot((root) => {
      expect(listSkillServers(root)).toEqual(['demo']);
    });
  });
});

describe('能力清单快照', () => {
  const specs = [
    { id: 'demo.a.b', name: 'A', description: '', risk: 'L0' },
    { id: 'demo.c.d', name: 'C', description: '', risk: 'L2', destructive: true },
  ];

  it('SKL-008 汇总总数 / 风险分布 / 逐项元数据', () => {
    const snapshot = capabilitiesSnapshot(specs as never);
    expect(snapshot['total']).toBe(2);
    expect(snapshot['byRisk']).toEqual({ L0: 1, L2: 1 });
    const list = snapshot['capabilities'] as { id: string; domain: string; destructive: boolean }[];
    expect(list[0]).toMatchObject({ id: 'demo.a.b', domain: 'demo', destructive: false });
    expect(list[1]?.destructive).toBe(true);
  });
});

describe('注册到 MCP server', () => {
  /** 只记录调用，不真起 transport */
  const fakeServer = () => {
    const resources: { name: string; uri: string }[] = [];
    const prompts: { name: string; description: string }[] = [];
    const readers = new Map<string, () => { contents: { text: string }[] }>();
    const server = {
      registerResource: (name: string, uri: string, _config: unknown, read: () => { contents: { text: string }[] }) => {
        resources.push({ name, uri });
        readers.set(uri, read);
      },
      registerPrompt: (name: string, config: { description?: string }) => {
        prompts.push({ name, description: config.description ?? '' });
      },
    };
    return { server, resources, prompts, readers };
  };

  it('SKL-009 注册 1 个 skills 资源 + 1 个能力清单 + N 个 prompt', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'winmcp-surface-'));
    try {
      mkdirSync(path.join(root, 'win-demo'));
      writeFileSync(path.join(root, 'win-demo', 'SKILL.md'), SAMPLE);
      const { server, resources, prompts, readers } = fakeServer();
      const surface = registerSkillSurface(server as never, {
        skillsRoot: root,
        server: 'demo',
        specs: [{ id: 'demo.a.b', name: 'A', description: '', risk: 'L0' }] as never,
      });
      expect(resources.map((item) => item.uri)).toEqual([`${SKILLS_URI_PREFIX}demo`, CAPABILITIES_URI]);
      expect(prompts).toHaveLength(2);
      expect(surface.resources).toHaveLength(2);
      expect(surface.prompts).toEqual(['demo-sop-1', 'demo-sop-2']);
      // 资源读出来必须是 markdown 全文（不是摘要）
      const text = readers.get(`${SKILLS_URI_PREFIX}demo`)?.().contents[0]?.text ?? '';
      expect(text).toContain('## SOP');
      const json = readers.get(CAPABILITIES_URI)?.().contents[0]?.text ?? '';
      expect(JSON.parse(json).total).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('SKL-010 没有 skills 目录时仍注册能力清单（tools 不受影响）', () => {
    const { server, resources, prompts } = fakeServer();
    const surface = registerSkillSurface(server as never, {
      skillsRoot: null,
      server: 'demo',
      specs: [],
    });
    expect(resources.map((item) => item.uri)).toEqual([CAPABILITIES_URI]);
    expect(prompts).toHaveLength(0);
    expect(surface.prompts).toHaveLength(0);
  });

  it('SKL-011 resolveSkillsRoot 从入口向上找到 skills/ 目录', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'winmcp-root-'));
    try {
      const deep = path.join(root, 'packages', 'servers', 'dist', 'demo');
      mkdirSync(deep, { recursive: true });
      mkdirSync(path.join(root, 'skills'));
      expect(resolveSkillsRoot(path.join(deep, 'bin.js'))).toBe(path.join(root, 'skills'));
      // 找不到时返回 null：用一个祖先里没有 skills/ 的深路径（超出 6 层探测范围）
      const lonely = path.join(tmpdir(), 'winmcp-no-skills', 'a', 'b', 'c', 'd', 'e', 'f');
      mkdirSync(lonely, { recursive: true });
      expect(resolveSkillsRoot(path.join(lonely, 'bin.js'))).toBeNull();
      expect(resolveSkillsRoot('')).toBeNull();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
describe('深度手册（CL-040 / IP-10）', () => {
  const withHandbook = (fn: (root: string) => void): void => {
    const root = mkdtempSync(path.join(tmpdir(), 'winmcp-handbook-'));
    try {
      mkdirSync(path.join(root, 'win-demo'));
      writeFileSync(path.join(root, 'win-demo', 'SKILL.md'), SAMPLE);
      writeFileSync(path.join(root, 'win-demo', 'HANDBOOK.md'), '# 深度手册\n\n这里有更多取舍。\n');
      fn(root);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };

  it('SKL-012 有 HANDBOOK.md 时多注册一个 handbooks resource', () => {
    withHandbook((root) => {
      const recorded: string[] = [];
      const readers = new Map<string, () => { contents: { text: string }[] }>();
      const server = {
        registerResource: (name: string, uri: string, _c: unknown, read: () => { contents: { text: string }[] }) => {
          recorded.push(uri);
          readers.set(uri, read);
        },
        registerPrompt: () => undefined,
      };
      registerSkillSurface(server as never, { skillsRoot: root, server: 'demo', specs: [] });
      expect(recorded).toContain('win-mcp://handbooks/demo');
      expect(readers.get('win-mcp://handbooks/demo')?.().contents[0]?.text).toContain('更多取舍');
    });
  });

  it('SKL-013 没有 HANDBOOK.md 时不注册 handbooks resource', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'winmcp-nohb-'));
    try {
      mkdirSync(path.join(root, 'win-demo'));
      writeFileSync(path.join(root, 'win-demo', 'SKILL.md'), SAMPLE);
      const recorded: string[] = [];
      const server = { registerResource: (_n: string, uri: string) => recorded.push(uri), registerPrompt: () => undefined };
      registerSkillSurface(server as never, { skillsRoot: root, server: 'demo', specs: [] });
      expect(recorded.some((uri) => uri.includes('handbooks'))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
