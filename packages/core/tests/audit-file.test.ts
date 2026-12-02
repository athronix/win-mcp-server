import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { AuditChain } from '../src/audit/chain.js';

const input = (traceId: string) => ({
  traceId,
  capabilityId: 'system.info.get',
  risk: 'L0' as const,
  paramsHash: 'h',
  outcome: 'executed' as const,
  params: { token: 'secret-value', path: 'C:/x' },
});

const withFile = (fn: (file: string, dir: string) => void): void => {
  const dir = mkdtempSync(path.join(tmpdir(), 'winmcp-audit-'));
  try {
    fn(path.join(dir, 'audit.ndjson'), dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

describe('审计链落盘（CL-040 / IP-7）', () => {
  it('AUD-001 默认为纯内存，不写文件', () => {
    const chain = new AuditChain({ now: () => 1 });
    chain.append(input('t1'));
    expect(chain.persisted).toBe(false);
    expect(chain.file).toBeUndefined();
  });

  it('AUD-002 配了 file 就追加 NDJSON，一行一条且已脱敏', () => {
    withFile((file) => {
      const chain = new AuditChain({ file, now: () => 1 });
      chain.append(input('t1'));
      chain.append(input('t2'));
      const lines = readFileSync(file, 'utf8').trim().split('\n');
      expect(lines).toHaveLength(2);
      const first = JSON.parse(lines[0]!) as { seq: number; paramsRedacted: Record<string, unknown> };
      expect(first.seq).toBe(1);
      expect(first.paramsRedacted['token']).toBe('***');
      expect(chain.persisted).toBe(true);
    });
  });

  it('AUD-003 重启后从文件续接：seq 与 prevHash 不断链', () => {
    withFile((file) => {
      const first = new AuditChain({ file, now: () => 1 });
      first.append(input('t1'));
      first.append(input('t2'));

      // 新实例 = 进程重启
      const second = new AuditChain({ file, now: () => 2, onDiagnostic: () => undefined });
      const entry = second.append(input('t3'));
      expect(entry.seq).toBe(3);
      expect(entry.prevHash).toBe(first.entries()[1]?.hash);

      const check = second.verifyFile();
      expect(check.valid).toBe(true);
      expect(check.entries).toBe(3);
    });
  });

  it('AUD-004 篡改中间一行 → verifyFile 指出断点', () => {
    withFile((file) => {
      const chain = new AuditChain({ file, now: () => 1 });
      chain.append(input('t1'));
      chain.append(input('t2'));
      chain.append(input('t3'));

      const lines = readFileSync(file, 'utf8').trim().split('\n');
      const tampered = JSON.parse(lines[1]!) as { outcome: string };
      tampered.outcome = 'denied'; // 改判定结果，hash 就对不上了
      lines[1] = JSON.stringify(tampered);
      writeFileSync(file, `${lines.join('\n')}\n`);

      const check = chain.verifyFile();
      expect(check.valid).toBe(false);
      expect(check.brokenAtSeq).toBe(2);
    });
  });

  it('AUD-005 落盘失败只降级不抛错（路径是目录）', () => {
    withFile((_file, dir) => {
      const messages: string[] = [];
      const chain = new AuditChain({ file: dir, onDiagnostic: (m) => messages.push(m), now: () => 1 });
      expect(() => chain.append(input('t1'))).not.toThrow();
      expect(chain.persisted).toBe(false);
      expect(messages.join(' ')).toContain('降级');
      // 内存链仍然完整可用
      expect(chain.verify().valid).toBe(true);
      expect(chain.entries()).toHaveLength(1);
    });
  });

  it('AUD-006 verifyFile 容忍空文件与不存在的文件', () => {
    withFile((file, dir) => {
      const chain = new AuditChain({ file, onDiagnostic: () => undefined });
      expect(chain.verifyFile()).toEqual({ valid: true, entries: 0 });
      const missing = new AuditChain({ file: path.join(dir, 'nope.ndjson'), onDiagnostic: () => undefined });
      expect(missing.verifyFile()).toEqual({ valid: true, entries: 0 });
    });
  });

  it('AUD-007 尾部损坏时不接旧链（从新链开始，且说明原因）', () => {
    withFile((file) => {
      writeFileSync(file, 'not-json\n');
      const messages: string[] = [];
      const chain = new AuditChain({ file, onDiagnostic: (m) => messages.push(m), now: () => 1 });
      const entry = chain.append(input('t1'));
      expect(entry.seq).toBe(1);
      expect(messages.join(' ')).toContain('从新链开始');
    });
  });
});

// 让 mkdirSync 的导入不被 lint 判未使用（测试里用它造目录场景）
void mkdirSync;