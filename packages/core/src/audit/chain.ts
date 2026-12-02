import { canonicalJson } from '../approval/hash.js';
import { createHmac } from 'node:crypto';
import { appendFileSync, existsSync, openSync, readSync, closeSync, readFileSync } from 'node:fs';
import type { RiskLevel } from '../contracts/risk.js';

export type AuditOutcome =
  | 'denied'
  | 'approval_required'
  | 'approval_mismatch'
  | 'auto_approved'
  | 'executed'
  | 'failed';

export interface AuditEntry {
  seq: number;
  ts: number;
  traceId: string;
  capabilityId: string;
  risk: RiskLevel;
  paramsHash: string;
  outcome: AuditOutcome;
  paramsRedacted: Record<string, unknown>;
  prevHash: string;
  hash: string;
}

export interface AuditInput {
  traceId: string;
  capabilityId: string;
  risk: RiskLevel;
  paramsHash: string;
  outcome: AuditOutcome;
  params: Record<string, unknown>;
}

const SENSITIVE_KEY_RE =
  /(password|passwd|secret|token|apikey|api_key|credential|cookie|authorization|private_key)/i;
const MAX_STRING_LENGTH = 200;
const GENESIS = 'genesis';

/** 递归脱敏：敏感键值替换为 ***，长字符串截断，深度上限 8 层 */
export function redactParams(params: unknown, depth = 0): Record<string, unknown> {
  const root = redactValue(params, depth);
  return root !== null && typeof root === 'object' && !Array.isArray(root)
    ? (root as Record<string, unknown>)
    : { value: root };
}

function redactValue(value: unknown, depth: number): unknown {
  if (depth > 8) return '[depth-limit]';
  if (typeof value === 'string') {
    return value.length > MAX_STRING_LENGTH
      ? `${value.slice(0, MAX_STRING_LENGTH)}…[truncated ${value.length}]`
      : value;
  }
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.map((item) => redactValue(item, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SENSITIVE_KEY_RE.test(key) ? '***' : redactValue(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

export interface AuditChainOptions {
  secret?: string;
  now?: () => number;
  /**
   * 落盘路径（NDJSON，只追加）。不给就只在内存 —— 默认不落盘是有意的：
   * 脱敏后的参数仍然是业务痕迹，落盘等于把"临时"变成"永久"。
   */
  file?: string;
  /** 落盘异常/恢复情况的提示出口（默认 stderr 打一次） */
  onDiagnostic?: (message: string) => void;
}

/**
 * 审计链（FR-105）
 * hash = hmacSha256(secret, prevHash + '\0' + canonicalJson(正文))
 * 用途是防意外/低成本篡改（本机文件），不是密码学级防护。
 */
export class AuditChain {
  readonly #entries: AuditEntry[] = [];
  readonly #secret: string;
  readonly #now: () => number;
  readonly #file: string | undefined;
  readonly #diagnose: (message: string) => void;
  /** 从既有文件续接时的起始 seq 与 prevHash */
  #seqBase = 0;
  #prevHashSeed = GENESIS;
  #sinkBroken = false;

  constructor(opts: AuditChainOptions = {}) {
    this.#secret = opts.secret ?? 'win-mcp-servers/audit/v1';
    this.#now = opts.now ?? Date.now;
    this.#file = opts.file;
    this.#diagnose = opts.onDiagnostic ?? ((message) => process.stderr.write(`[audit] ${message}\n`));
    if (this.#file !== undefined) this.#restoreTail();
  }

  /** 读文件尾部一行，把 seq 与 hash 接上（保证重启后链不断） */
  #restoreTail(): void {
    const file = this.#file;
    if (file === undefined || !existsSync(file)) return;
    try {
      const size = readFileSync(file).length;
      if (size === 0) return;
      const window = Math.min(size, 8192);
      const buffer = Buffer.alloc(window);
      const fd = openSync(file, 'r');
      try {
        readSync(fd, buffer, 0, window, size - window);
      } finally {
        closeSync(fd);
      }
      const text = buffer.toString('utf8').trimEnd();
      const lastLine = text.slice(text.lastIndexOf('\n') + 1);
      const last = JSON.parse(lastLine) as AuditEntry;
      if (typeof last.seq === 'number' && typeof last.hash === 'string') {
        this.#seqBase = last.seq;
        this.#prevHashSeed = last.hash;
        this.#diagnose(`从 ${file} 续接审计链：已有 ${String(last.seq)} 条`);
      }
    } catch (error) {
      this.#diagnose(`审计文件尾部不可读，将从新链开始：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** 是否在落盘（false 表示纯内存，或落盘已失效） */
  get persisted(): boolean {
    return this.#file !== undefined && !this.#sinkBroken;
  }

  get file(): string | undefined {
    return this.#file;
  }

  append(input: AuditInput): AuditEntry {
    const prevHash =
      this.#entries.length === 0 ? this.#prevHashSeed : this.#entries[this.#entries.length - 1]!.hash;
    const entry: AuditEntry = {
      seq: this.#seqBase + this.#entries.length + 1,
      ts: this.#now(),
      traceId: input.traceId,
      capabilityId: input.capabilityId,
      risk: input.risk,
      paramsHash: input.paramsHash,
      outcome: input.outcome,
      paramsRedacted: redactParams(input.params),
      prevHash,
      hash: '',
    };
    entry.hash = this.#hashOf(entry);
    this.#entries.push(entry);
    this.#persist(entry);
    return { ...entry };
  }

  /** 追加一行；失败只降级不抛错 —— 磁盘满不该把业务操作全拦下来 */
  #persist(entry: AuditEntry): void {
    const file = this.#file;
    if (file === undefined || this.#sinkBroken) return;
    try {
      appendFileSync(file, `${JSON.stringify(entry)}\n`, 'utf8');
    } catch (error) {
      this.#sinkBroken = true;
      this.#diagnose(
        `审计落盘失败，已降级为仅内存（后续记录不会写入 ${file}）：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * 校验磁盘上的审计文件（含历史进程写下的记录）。
   * 与 verify() 的区别：verify() 只看本进程内存，这里读全文件。
   */
  verifyFile(): { valid: boolean; entries: number; brokenAtSeq?: number } {
    const file = this.#file;
    if (file === undefined || !existsSync(file)) return { valid: true, entries: 0 };
    let prevHash = GENESIS;
    let count = 0;
    const lines = readFileSync(file, 'utf8').split(/\r?\n/).filter((line) => line.trim().length > 0);
    for (const line of lines) {
      let entry: AuditEntry;
      try {
        entry = JSON.parse(line) as AuditEntry;
      } catch {
        return { valid: false, entries: count, brokenAtSeq: count + 1 };
      }
      const expected = this.#hashOf({ ...entry, prevHash });
      if (entry.prevHash !== prevHash || entry.hash !== expected) {
        return { valid: false, entries: count, brokenAtSeq: entry.seq };
      }
      prevHash = entry.hash;
      count += 1;
    }
    return { valid: true, entries: count };
  }

  entries(): readonly AuditEntry[] {
    return this.#entries.map((entry) => ({
      ...entry,
      paramsRedacted: structuredClone(entry.paramsRedacted),
    }));
  }

  /**
   * 校验审计链。
   * @param entries 可选：校验外部条目（如从文件加载后校验）；默认校验内存链
   */
  verify(entries: readonly AuditEntry[] = this.#entries): { valid: boolean; brokenAtSeq?: number } {
    let prevHash = GENESIS;
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i]!;
      const expected = this.#hashOf({ ...entry, prevHash });
      if (entry.prevHash !== prevHash || entry.hash !== expected) {
        return { valid: false, brokenAtSeq: entry.seq };
      }
      prevHash = entry.hash;
    }
    return { valid: true };
  }

  findByTraceId(traceId: string): AuditEntry[] {
    return this.#entries
      .filter((entry) => entry.traceId === traceId)
      .map((entry) => ({ ...entry, paramsRedacted: structuredClone(entry.paramsRedacted) }));
  }

  #hashOf(entry: AuditEntry): string {
    const payload = canonicalJson({
      seq: entry.seq,
      ts: entry.ts,
      traceId: entry.traceId,
      capabilityId: entry.capabilityId,
      risk: entry.risk,
      paramsHash: entry.paramsHash,
      outcome: entry.outcome,
      paramsRedacted: entry.paramsRedacted,
      prevHash: entry.prevHash,
    });
    return createHmac('sha256', this.#secret).update(payload).digest('hex');
  }
}