import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { describeEnvKeys, findEnvFile, loadDotEnv, parseDotEnv, SENSITIVE_ENV_KEYS } from '../src/config/env.js';

const touched: string[] = [];
const tempDirs: string[] = [];

function writeEnv(content: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'winmcp-env-'));
  tempDirs.push(dir);
  const file = path.join(dir, '.env');
  writeFileSync(file, content, 'utf8');
  return file;
}

function useEnv(key: string, value: string | undefined): void {
  touched.push(key);
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

afterEach(() => {
  for (const key of touched.splice(0)) delete process.env[key];
  for (const dir of tempDirs.splice(0)) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // 无所谓
    }
  }
});

describe('env · .env 解析与加载', () => {
  it('ENV-001 解析 KEY=VALUE、空行与 # 注释', () => {
    const parsed = parseDotEnv(['# 顶部注释', '', 'A=1', '  B = two  ', '# 行内注释行'].join('\n'));
    expect(parsed).toEqual({ A: '1', B: 'two' });
  });

  it('ENV-002 支持 export 前缀与两侧引号', () => {
    const parsed = parseDotEnv(['export A=1', 'B="two words"', "C='three'"].join('\n'));
    expect(parsed).toEqual({ A: '1', B: 'two words', C: 'three' });
  });

  it('ENV-003 双引号内的 \\n 转义生效，单引号内保持原样', () => {
    const parsed = parseDotEnv(['A="line1\\nline2"', "B='line1\\nline2'"].join('\n'));
    expect(parsed.A).toBe('line1\nline2');
    expect(parsed.B).toBe('line1\\nline2');
  });

  it('ENV-004 未加引号时行尾 " #" 之后是注释', () => {
    const parsed = parseDotEnv(['A=value # 说明', 'B="keep # this"'].join('\n'));
    expect(parsed.A).toBe('value');
    expect(parsed.B).toBe('keep # this');
  });

  it('ENV-005 非法行被跳过（无等号、键名不合法）', () => {
    const parsed = parseDotEnv(['NO_EQUALS', '1BAD=x', 'GOOD=1'].join('\n'));
    expect(parsed).toEqual({ GOOD: '1' });
  });

  it('ENV-006 loadDotEnv 写入 process.env，但不覆盖已存在的值', () => {
    const file = writeEnv(['WIN_MCP_TEST_NEW=from-file', 'WIN_MCP_TEST_OLD=from-file'].join('\n'));
    useEnv('WIN_MCP_TEST_NEW', undefined);
    useEnv('WIN_MCP_TEST_OLD', 'from-system');

    const result = loadDotEnv({ explicitPath: file });

    expect(result.loaded).toBe(true);
    expect(result.path).toBe(file);
    expect(process.env.WIN_MCP_TEST_NEW).toBe('from-file');
    expect(process.env.WIN_MCP_TEST_OLD).toBe('from-system');
    expect(result.keys).toContain('WIN_MCP_TEST_NEW');
    expect(result.ignored).toContain('WIN_MCP_TEST_OLD');
  });

  it('ENV-007 文件不存在时返回 loaded=false，不抛错', () => {
    const result = loadDotEnv({ explicitPath: path.join(tmpdir(), 'winmcp-no-such-file', '.env') });
    expect(result.loaded).toBe(false);
    expect(result.keys).toEqual([]);
  });

  it('ENV-008 findEnvFile 优先使用 WIN_MCP_ENV_FILE 指定的路径', () => {
    const file = writeEnv('A=1');
    expect(findEnvFile(file)).toBe(file);
    expect(findEnvFile(path.join(tmpdir(), 'winmcp-none', '.env'))).not.toBe(file);
  });

  it('ENV-009 日志描述敏感键时只给长度，不泄露值', () => {
    useEnv('WIN_MCP_TEST_TOKEN', 'super-secret-value');
    expect(SENSITIVE_ENV_KEYS.has('WIN_MCP_HTTP_TOKEN')).toBe(true);
    useEnv('WIN_MCP_HTTP_TOKEN', 'super-secret-value');
    useEnv('WIN_MCP_PLAIN_FLAG', '1');
    const text = describeEnvKeys(['WIN_MCP_HTTP_TOKEN', 'WIN_MCP_PLAIN_FLAG']);
    expect(text).not.toContain('super-secret-value');
    expect(text).toContain('WIN_MCP_HTTP_TOKEN(已设置, 18 字符)');
    expect(text).toContain('WIN_MCP_PLAIN_FLAG');
  });
});