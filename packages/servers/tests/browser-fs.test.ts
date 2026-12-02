import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  assessDownloads,
  defaultDownloadDir,
  defaultUploadRoots,
  evaluateUploadPaths,
  isInsideDefaults,
  normalize,
} from '../src/browser/fs.js';

describe('路径策略', () => {
  it('BFS-001 normalize 解析 .. 并统一大小写（Windows）', () => {
    const resolved = normalize('C:\\Users\\x\\..\\Windows');
    expect(resolved.endsWith('windows')).toBe(true);
    expect(resolved).not.toContain('..');
  });

  it('BFS-002 前缀相同但不是子目录不能算在内', () => {
    // C:\Users\ab 不在 C:\Users\a 之内 —— 朴素 startsWith 会误判
    expect(isInsideDefaults('C:\\Users\\ab\\secret.txt', ['C:\\Users\\a'])).toBe(false);
    expect(isInsideDefaults('C:\\Users\\a\\secret.txt', ['C:\\Users\\a'])).toBe(true);
  });

  it('BFS-003 .. 穿越不能绕过默认目录判定', () => {
    expect(isInsideDefaults('C:\\Users\\a\\..\\Windows\\system.ini', ['C:\\Users\\a'])).toBe(false);
  });

  it('BFS-004 默认上传目录含用户目录与临时目录', () => {
    const roots = defaultUploadRoots();
    expect(roots.length).toBeGreaterThan(0);
    for (const root of roots) expect(path.isAbsolute(root)).toBe(true);
  });

  it('BFS-005 默认下载目录在 LOCALAPPDATA 下', () => {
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

    it('BFS-006 默认目录内的文件直接通过', () => {
      const { file, dir } = setup();
      try {
        const out = evaluateUploadPaths([file], { allowOutsideDefault: false, roots: [dir] });
        expect(out.ok).toBe(true);
        if (out.ok) expect(out.files[0]).toMatchObject({ size: 1 });
      } finally {
        rmSync(workDir, { recursive: true, force: true });
      }
    });

    it('BFS-007 越界且未确认 → POLICY_DENIED，并告诉调用方怎么继续', () => {
      const { file } = setup();
      try {
        const out = evaluateUploadPaths([file], { allowOutsideDefault: false, roots: ['C:\\Windows'] });
        expect(out.ok).toBe(false);
        if (!out.ok) {
          expect(out.code).toBe('FS_OUT_OF_SCOPE');
          expect(out.message).toContain('allowOutsideDefault');
          expect(out.message).toContain('默认目录');
        }
      } finally {
        rmSync(workDir, { recursive: true, force: true });
      }
    });

    it('BFS-008 越界但显式确认 → 通过', () => {
      const { file } = setup();
      try {
        const out = evaluateUploadPaths([file], { allowOutsideDefault: true, roots: ['C:\\Windows'] });
        expect(out.ok).toBe(true);
      } finally {
        rmSync(workDir, { recursive: true, force: true });
      }
    });

    it('BFS-009 相对路径直接拒（避免把 cwd 当基准）', () => {
      const out = evaluateUploadPaths(['a.txt'], { allowOutsideDefault: true, roots: [] });
      expect(out.ok).toBe(false);
      if (!out.ok) {
        expect(out.code).toBe('INVALID_PARAMS');
        expect(out.message).toContain('绝对路径');
      }
    });

    it('BFS-010 不存在的文件给出明确路径', () => {
      const out = evaluateUploadPaths(['C:\\definitely\\not\\here.txt'], { allowOutsideDefault: true, roots: [] });
      expect(out.ok).toBe(false);
      if (!out.ok) expect(out.message).toContain('不存在');
    });

    it('BFS-011 目录（非普通文件）被拒', () => {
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

    it('BFS-012 多个文件里有一个越界 → 整批拒绝（不做部分上传）', () => {
      const { file, dir } = setup();
      try {
        const out = evaluateUploadPaths([file, 'C:\\Windows\\win.ini'], {
          allowOutsideDefault: false,
          roots: [dir],
        });
        expect(out.ok).toBe(false);
        if (!out.ok) expect(out.code).toBe('FS_OUT_OF_SCOPE');
      } finally {
        rmSync(workDir, { recursive: true, force: true });
      }
    });
  });

  describe('evaluateUploadPaths：内容策略（CL-027）', () => {
    let workDir = '';
    const make = (name: string, content: Buffer | string): string => {
      workDir = workDir === '' ? mkdtempSync(path.join(tmpdir(), 'winmcp-fs-body-')) : workDir;
      const target = path.join(workDir, name);
      writeFileSync(target, content);
      return target;
    };
    const opts = (extra: Record<string, unknown> = {}) => ({
      allowOutsideDefault: false,
      roots: [workDir],
      ...extra,
    });

    /** 最小 zip 构造器（store 方式，不压缩）：只为了让中央目录扫描有真东西可读 */
    const makeZip = (entries: { name: string; data: string }[]): Buffer => {
      const locals: Buffer[] = [];
      const centrals: Buffer[] = [];
      let offset = 0;
      for (const entry of entries) {
        const nameBuf = Buffer.from(entry.name, 'utf8');
        const data = Buffer.from(entry.data, 'utf8');
        const local = Buffer.alloc(30 + nameBuf.length);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt32LE(data.length, 18);
        local.writeUInt32LE(data.length, 22);
        local.writeUInt16LE(nameBuf.length, 26);
        nameBuf.copy(local, 30);
        locals.push(local, data);

        const central = Buffer.alloc(46 + nameBuf.length);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(20, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt32LE(data.length, 20);
        central.writeUInt32LE(data.length, 24);
        central.writeUInt16LE(nameBuf.length, 28);
        central.writeUInt32LE(offset, 42);
        nameBuf.copy(central, 46);
        centrals.push(central);
        offset += local.length + data.length;
      }
      const cd = Buffer.concat(centrals);
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(entries.length, 8);
      eocd.writeUInt16LE(entries.length, 10);
      eocd.writeUInt32LE(cd.length, 12);
      eocd.writeUInt32LE(offset, 16);
      return Buffer.concat([...locals, cd, eocd]);
    };

    const cleanup = (): void => {
      if (workDir !== '') rmSync(workDir, { recursive: true, force: true });
      workDir = '';
    };

    it('BFS-013 超过单文件上限 → POLICY_DENIED，并告知可以调 maxFileBytes', () => {
      try {
        const file = make('big.bin', Buffer.alloc(64, 0x41));
        const out = evaluateUploadPaths([file], opts({ maxFileBytes: 32 }));
        expect(out.ok).toBe(false);
        if (!out.ok) {
          expect(out.code).toBe('FS_TOO_LARGE');
          expect(out.message).toContain('文件过大');
          expect(out.message).toContain('maxFileBytes');
        }
      } finally {
        cleanup();
      }
    });

    it('BFS-014 可执行扩展名默认拒绝，allowExecutable 后放行', () => {
      try {
        const exe = make('setup.exe', Buffer.from('MZ\x90\x00payload', 'binary'));
        const denied = evaluateUploadPaths([exe], opts());
        expect(denied.ok).toBe(false);
        if (!denied.ok) {
          expect(denied.code).toBe('FS_TYPE_REJECTED');
          expect(denied.message).toContain('allowExecutable');
        }
        const allowed = evaluateUploadPaths([exe], opts({ allowExecutable: true }));
        expect(allowed.ok).toBe(true);
        if (allowed.ok) expect(allowed.files[0]).toMatchObject({ ext: 'exe', kind: 'pe' });
      } finally {
        cleanup();
      }
    });

    it('BFS-015 改了扩展名的可执行文件（PE 内容 + .txt）按内容拦下', () => {
      try {
        const disguised = make('notes.txt', Buffer.from('MZ\x90\x00i am not a text file', 'binary'));
        const out = evaluateUploadPaths([disguised], opts());
        expect(out.ok).toBe(false);
        if (!out.ok) {
          expect(out.code).toBe('FS_TYPE_REJECTED');
          expect(out.message).toContain('扩展名不符');
        }
      } finally {
        cleanup();
      }
    });

    it('BFS-016 allowedExtensions 白名单之外直接拒', () => {
      try {
        const txt = make('note.txt', 'hello');
        const out = evaluateUploadPaths([txt], opts({ allowedExtensions: ['png', '.jpg'] }));
        expect(out.ok).toBe(false);
        if (!out.ok) {
          expect(out.code).toBe('FS_TYPE_REJECTED');
          expect(out.message).toContain('png, jpg');
        }
      } finally {
        cleanup();
      }
    });

    it('BFS-017 合计超过总上限 → 拒绝（单文件都没超也没用）', () => {
      try {
        const a = make('a.bin', Buffer.alloc(40, 0x41));
        const b = make('b.bin', Buffer.alloc(40, 0x42));
        const out = evaluateUploadPaths([a, b], opts({ maxFileBytes: 100, maxTotalBytes: 50 }));
        expect(out.ok).toBe(false);
        if (!out.ok) {
          expect(out.code).toBe('FS_TOO_LARGE');
          expect(out.message).toContain('合计');
        }
      } finally {
        cleanup();
      }
    });

    it('BFS-018 扩展名与内容不一致（png 内容 + .txt）只告警不阻断', () => {
      try {
        const mislabeled = make('shot.txt', Buffer.from('89504e470d0a1a0a', 'hex'));
        const out = evaluateUploadPaths([mislabeled], opts());
        expect(out.ok).toBe(true);
        if (out.ok) {
          expect(out.files[0]?.kind).toBe('png');
          expect(out.warnings.join(' ')).toContain('不一致');
        }
      } finally {
        cleanup();
      }
    });

    it('BFS-019 空文件通过但带"表单可能拒收"的告警', () => {
      try {
        const empty = make('empty.txt', '');
        const out = evaluateUploadPaths([empty], opts());
        expect(out.ok).toBe(true);
        if (out.ok) {
          expect(out.files[0]?.kind).toBe('empty');
          expect(out.warnings.join(' ')).toContain('空文件');
        }
      } finally {
        cleanup();
      }
    });

    it('BFS-020 多个正常文件带出 size/kind 汇总', () => {
      try {
        const png = make('a.png', Buffer.from('89504e470d0a1a0a0000', 'hex'));
        const txt = make('b.txt', 'abc');
        const out = evaluateUploadPaths([png, txt], opts());
        expect(out.ok).toBe(true);
        if (out.ok) {
          expect(out.totalBytes).toBe(10 + 3);
          expect(out.files.map((item) => item.kind)).toEqual(['png', 'unknown']);
        }
      } finally {
        cleanup();
      }
    });

    it('BFS-021 文件名含双向控制符（RTLO 伪装）直接拒', () => {
      try {
        let deceptive: string;
        try {
          // report<U+202E>fdp.exe 在资源管理器里显示成 reportexe.pdf
          deceptive = make('report\u202Efdp.exe', 'x');
        } catch {
          return; // 文件系统不接受该名字就跳过
        }
        const out = evaluateUploadPaths([deceptive], opts());
        expect(out.ok).toBe(false);
        if (!out.ok) {
          expect(out.code).toBe('FS_TYPE_REJECTED');
          expect(out.message).toContain('双向控制符');
        }
      } finally {
        cleanup();
      }
    });

    it('BFS-022 压缩包内含可执行文件 → 告警（不阻断）', () => {
      try {
        const archive = make('bundle.zip', makeZip([{ name: 'setup.exe', data: 'MZ' }, { name: 'readme.txt', data: 'hi' }]));
        const out = evaluateUploadPaths([archive], opts());
        expect(out.ok).toBe(true);
        if (out.ok) {
          expect(out.warnings.join(' ')).toContain('setup.exe');
          expect(out.warnings.join(' ')).toContain('可执行');
        }
      } finally {
        cleanup();
      }
    });

    it('BFS-023 文档含 VBA 宏工程 → 告警', () => {
      try {
        const doc = make(
          'contract.docm',
          makeZip([{ name: 'word/vbaProject.bin', data: 'macro' }, { name: 'word/document.xml', data: '<x/>' }]),
        );
        const out = evaluateUploadPaths([doc], opts({ allowExecutable: true }));
        expect(out.ok).toBe(true);
        if (out.ok) expect(out.warnings.join(' ')).toContain('宏');
      } finally {
        cleanup();
      }
    });

    it('BFS-024 干净的压缩包没有任何告警', () => {
      try {
        const archive = make('photos.zip', makeZip([{ name: 'a.txt', data: 'x' }, { name: 'b.png', data: 'y' }]));
        const out = evaluateUploadPaths([archive], opts());
        expect(out.ok).toBe(true);
        if (out.ok) expect(out.warnings).toEqual([]);
      } finally {
        cleanup();
      }
    });

    it('BFS-025 符号链接被拒（目标可变，路径校验不作数）', () => {
      try {
        const real = make('real.txt', 'x');
        const link = path.join(workDir, 'link.txt');
        try {
          symlinkSync(real, link, 'file');
        } catch {
          return; // 没权限建链接（未开开发者模式）就跳过，不算失败
        }
        const out = evaluateUploadPaths([link], opts());
        expect(out.ok).toBe(false);
        if (!out.ok) expect(out.message).toContain('符号链接');
      } finally {
        cleanup();
      }
    });
  });

  describe('assessDownloads：下到登录页要能被看出来', () => {
    const file = (patch: Record<string, unknown> = {}) => ({
      file: 'report.zip',
      path: 'C:\\dl\\report.zip',
      size: 3072,
      state: 'completed',
      receivedBytes: 3072,
      ...patch,
    });

    it('BFS-026 内容是 HTML 但扩展名不是 → suspicious + 提示先登录', () => {
      const out = assessDownloads([file({ kind: 'html' })]);
      expect(out.suspicious).toBe(true);
      expect(out.warnings.join(' ')).toContain('登录');
    });

    it('BFS-027 真的下载网页（.html）时不误报', () => {
      const out = assessDownloads([file({ file: 'page.html', kind: 'html' })]);
      expect(out.suspicious).toBe(false);
      expect(out.warnings).toEqual([]);
    });

    it('BFS-028 正常二进制文件没有任何告警', () => {
      const out = assessDownloads([file({ kind: 'zip' })]);
      expect(out.suspicious).toBe(false);
      expect(out.warnings).toEqual([]);
    });

    it('BFS-029 0 字节与下载取消各自单独说明', () => {
      const empty = assessDownloads([file({ kind: undefined, size: 0, receivedBytes: 0 })]);
      expect(empty.warnings.join(' ')).toContain('0 字节');
      const canceled = assessDownloads([file({ state: 'canceled', kind: undefined, size: 0 })]);
      expect(canceled.warnings.join(' ')).toContain('crdownload');
    });
  });
});