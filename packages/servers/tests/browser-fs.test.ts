import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  defaultDownloadDir,
  defaultUploadRoots,
  evaluateUploadPaths,
  isInsideDefaults,
  normalize,
} from '../src/browser/fs.js';

describe('路径策略', () => {
  it('F-01 normalize 解析 .. 并统一大小写（Windows）', () => {
    const resolved = normalize('C:\\Users\\x\\..\\Windows');
    expect(resolved.endsWith('windows')).toBe(true);
    expect(resolved).not.toContain('..');
  });

  it('F-02 前缀相同但不是子目录不能算在内', () => {
    // C:\Users\ab 不在 C:\Users\a 之内 —— 朴素 startsWith 会误判
    expect(isInsideDefaults('C:\\Users\\ab\\secret.txt', ['C:\\Users\\a'])).toBe(false);
    expect(isInsideDefaults('C:\\Users\\a\\secret.txt', ['C:\\Users\\a'])).toBe(true);
  });

  it('F-03 .. 穿越不能绕过默认目录判定', () => {
    expect(isInsideDefaults('C:\\Users\\a\\..\\Windows\\system.ini', ['C:\\Users\\a'])).toBe(false);
  });

  it('F-04 默认上传目录含用户目录与临时目录', () => {
    const roots = defaultUploadRoots();
    expect(roots.length).toBeGreaterThan(0);
    for (const root of roots) expect(path.isAbsolute(root)).toBe(true);
  });

  it('F-05 默认下载目录在 LOCALAPPDATA 下', () => {
    expect(normalize(defaultDownloadDir())).toContain('win-mcp');
  });

  describe('evaluateUploadPaths', () => {
    let workDir: string;
    const setup = (): { file: string; dir: string } => {
      workDir = mkdtempSync(path.join(tmpdir(), 'winmcp-fs-test-'));
      const file = path.join(workDir, 'a.txt');
      writeFileSync(file, 'x', 'utf8');
      return { file, dir: workDir };
    };

    it('F-06 默认目录内的文件直接通过', () => {
      const { file, dir } = setup();
      try {
        const out = evaluateUploadPaths([file], { allowOutsideDefault: false, roots: [dir] });
        expect(out.ok).toBe(true);
        if (out.ok) expect(out.files[0]).toMatchObject({ size: 1 });
      } finally {
        rmSync(workDir, { recursive: true, force: true });
      }
    });

    it('F-07 越界且未确认 → POLICY_DENIED，并告诉调用方怎么继续', () => {
      const { file } = setup();
      try {
        const out = evaluateUploadPaths([file], { allowOutsideDefault: false, roots: ['C:\\Windows'] });
        expect(out.ok).toBe(false);
        if (!out.ok) {
          expect(out.code).toBe('POLICY_DENIED');
          expect(out.message).toContain('allowOutsideDefault');
          expect(out.message).toContain('默认目录');
        }
      } finally {
        rmSync(workDir, { recursive: true, force: true });
      }
    });

    it('F-08 越界但显式确认 → 通过', () => {
      const { file } = setup();
      try {
        const out = evaluateUploadPaths([file], { allowOutsideDefault: true, roots: ['C:\\Windows'] });
        expect(out.ok).toBe(true);
      } finally {
        rmSync(workDir, { recursive: true, force: true });
      }
    });

    it('F-09 相对路径直接拒（避免把 cwd 当基准）', () => {
      const out = evaluateUploadPaths(['a.txt'], { allowOutsideDefault: true, roots: [] });
      expect(out.ok).toBe(false);
      if (!out.ok) {
        expect(out.code).toBe('INVALID_PARAMS');
        expect(out.message).toContain('绝对路径');
      }
    });

    it('F-10 不存在的文件给出明确路径', () => {
      const out = evaluateUploadPaths(['C:\\definitely\\not\\here.txt'], { allowOutsideDefault: true, roots: [] });
      expect(out.ok).toBe(false);
      if (!out.ok) expect(out.message).toContain('不存在');
    });

    it('F-11 目录（非普通文件）被拒', () => {
      const dir = mkdtempSync(path.join(tmpdir(), 'winmcp-fs-dir-'));
      try {
        mkdirSync(path.join(dir, 'child'));
        const out = evaluateUploadPaths([path.join(dir, 'child')], { allowOutsideDefault: true, roots: [] });
        expect(out.ok).toBe(false);
        if (!out.ok) expect(out.message).toContain('不是普通文件');
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it('F-12 多个文件里有一个越界 → 整批拒绝（不做部分上传）', () => {
      const { file, dir } = setup();
      try {
        const out = evaluateUploadPaths([file, 'C:\\Windows\\win.ini'], {
          allowOutsideDefault: false,
          roots: [dir],
        });
        expect(out.ok).toBe(false);
        if (!out.ok) expect(out.code).toBe('POLICY_DENIED');
      } finally {
        rmSync(workDir, { recursive: true, force: true });
      }
    });
  });
});