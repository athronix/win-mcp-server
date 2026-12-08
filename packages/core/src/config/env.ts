/**
 * `.env` 集中配置（CL-047）
 *
 * 动机：`WIN_MCP_*` 变量以前散在系统环境变量里 —— 换机器要重新配、token 会出现在
 * `set`/进程树/命令行历史里、客户端启动 server 时拿不到。统一收到 `.env` 后：
 * - 一处改完生效，客户端不必配置环境变量
 * - token / 审计密钥只存在文件里（靠 gitignore 保护，不进出口令本）
 *
 * 查找顺序（找到第一个就用，不叠加）：
 *   1. `WIN_MCP_ENV_FILE` 显式指定
 *   2. `<cwd>/.env`
 *   3. 从 bin.js 向上找 package.json 所在目录的 `.env`（开发态）
 *   4. `~/.win-mcp/.env`（用户级：客户端从任意 cwd 启动也能读到）
 *
 * 规则：
 * - **不覆盖**已存在的 `process.env`：命令行/系统变量永远优先（便于临时覆盖）
 * - 不打印值，只报键名与敏感项的长度
 */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

export interface LoadEnvResult {
  loaded: boolean;
  /** 实际读取的文件；未找到时为 undefined */
  path?: string;
  /** 本文件里生效的键（不含被系统环境变量覆盖的） */
  keys: string[];
  /** 文件里有、但被已有环境变量挡住没生效的键 */
  ignored: string[];
}

/** 这些键的值不能出现在日志/错误信息里 */
export const SENSITIVE_ENV_KEYS: ReadonlySet<string> = new Set([
  'WIN_MCP_HTTP_TOKEN',
  'WIN_MCP_AUDIT_SECRET',
]);

/**
 * 解析 `.env` 文本。支持：
 * - `KEY=VALUE`
 * - `export KEY=VALUE`
 * - `#` 注释、空行
 * - 值两侧的单/双引号（双引号内支持 `\n`）
 * - 行尾 ` # 注释`（仅当值未被引号包裹时）
 */
export function parseDotEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === '' || line.startsWith('#')) continue;

    const withoutExport = line.startsWith('export ') ? line.slice('export '.length).trim() : line;
    const eq = withoutExport.indexOf('=');
    if (eq <= 0) continue;

    const key = withoutExport.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;

    let value = withoutExport.slice(eq + 1).trim();
    if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
      const quote = value[0];
      value = value.slice(1, -1);
      if (quote === '"') {
        value = value.replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\t/g, '\t').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
      }
    } else {
      // 未加引号时，允许行尾注释
      const hash = value.indexOf(' #');
      if (hash >= 0) value = value.slice(0, hash).trim();
    }
    out[key] = value;
  }
  return out;
}

/** 按优先级找一个存在的 .env */
export function findEnvFile(explicit?: string): string | undefined {
  const candidates: string[] = [];
  if (explicit !== undefined && explicit !== '') candidates.push(path.resolve(explicit));
  candidates.push(path.resolve(process.cwd(), '.env'));

  // 从当前模块所在目录向上找项目根（开发态：packages/*/dist/... → 根）
  let dir = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
  for (let i = 0; i < 6; i += 1) {
    const pkg = path.join(dir, 'package.json');
    if (existsSync(pkg)) {
      candidates.push(path.join(dir, '.env'));
      break;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  candidates.push(path.join(homedir(), '.win-mcp', '.env'));

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

/**
 * 读取 `.env` 并写入 `process.env`（不覆盖已有值）。
 * 找不到文件不算错误 —— 很多场景只用系统环境变量。
 */
export function loadDotEnv(options: { explicitPath?: string; cwd?: string } = {}): LoadEnvResult {
  const explicit = options.explicitPath ?? process.env.WIN_MCP_ENV_FILE;
  const file = findEnvFile(explicit);
  if (file === undefined) return { loaded: false, keys: [], ignored: [] };

  let text = '';
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return { loaded: false, keys: [], ignored: [] };
  }

  const parsed = parseDotEnv(text);
  const keys: string[] = [];
  const ignored: string[] = [];
  for (const [key, value] of Object.entries(parsed)) {
    const existing = process.env[key];
    if (existing !== undefined && existing !== '') {
      ignored.push(key);
      continue;
    }
    process.env[key] = value;
    keys.push(key);
  }
  return { loaded: true, path: file, keys, ignored };
}

/** 日志用：键名 + 敏感项只给长度，绝不打印值 */
export function describeEnvKeys(keys: readonly string[]): string {
  return keys
    .map((key) => (SENSITIVE_ENV_KEYS.has(key) ? `${key}(已设置, ${String(process.env[key]?.length ?? 0)} 字符)` : key))
    .join(', ');
}