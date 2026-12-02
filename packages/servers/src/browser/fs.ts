/**
 * 浏览器文件上传 / 下载的路径策略（CL-024 / CL-027）。
 *
 * 路径策略（B+）：
 *  - **允许任意绝对路径**，但默认目录之外要显式确认（`allowOutsideDefault`）
 *  - 默认目录只是"不用多问一句"的便利，不是沙箱
 *
 * 为什么不是硬白名单：真实用途里文件散落在桌面、下载目录、项目文件夹，
 * 强制白名单会让 `upload` 在实际场景里不可用；而 L2 审批已经在能力层兜底。
 * 多一道 `allowOutsideDefault` 的作用是**避免模型自作主张读用户没提到的位置**——
 * 越界时会失败并明确告知是哪个文件、有哪些默认目录。
 *
 * 内容策略（CL-027）：路径对了不代表文件对了。再判三层 ——
 * 大小上限、可执行/脚本类、扩展名与文件头是否一致（改名的 exe）。
 * 每一层都留了对应开关，宁可是"多问一句"也不要变成"悄悄放行"。
 */
import { existsSync, lstatSync, openSync, readSync, closeSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** 上传默认目录：用户目录（含 Desktop/Documents/Downloads）+ 临时目录 */
export function defaultUploadRoots(): string[] {
  const home = os.homedir();
  const roots = [home, os.tmpdir()];
  if (process.env['TEMP'] !== undefined) roots.push(process.env['TEMP']);
  return [...new Set(roots.filter((item) => item.length > 0).map((item) => normalize(item)))];
}

/** 下载默认目录 */
export function defaultDownloadDir(): string {
  const base = process.env['LOCALAPPDATA'] ?? os.tmpdir();
  return path.join(base, 'win-mcp', 'downloads');
}

/** 规范化：解析 `..`、统一分隔符、去尾部分隔符；Windows 下大小写不敏感 */
export function normalize(target: string): string {
  const resolved = path.resolve(target);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isInside(child: string, parent: string): boolean {
  const normalizedChild = normalize(child);
  const normalizedParent = normalize(parent);
  if (normalizedChild === normalizedParent) return true;
  // 必须带分隔符比较，否则 C:\Users\ab 会被判成在 C:\Users\a 之内
  const withSep = normalizedParent.endsWith(path.sep) ? normalizedParent : normalizedParent + path.sep;
  return normalizedChild.startsWith(withSep);
}

/** 是否落在任一默认目录内 */
export function isInsideDefaults(target: string, roots: readonly string[]): boolean {
  return roots.some((root) => isInside(target, root));
}

export type PathCheck =
  | { ok: true; path: string; size: number }
  | { ok: false; code: UploadRejectCode; message: string };

/**
 * 校验一个待上传的文件。
 *
 * 只做"存在 + 不是链接 + 是普通文件"，不做扩展名/MIME 判断：
 * 类型策略在 `evaluateUploadPaths` 里统一判，这里只保证路径本身可用。
 */
export function checkUploadPath(input: string, roots: readonly string[]): PathCheck {
  if (typeof input !== 'string' || input.trim().length === 0) {
    return { ok: false, code: 'INVALID_PARAMS', message: '文件路径不能为空' };
  }
  if (!path.isAbsolute(input)) {
    return { ok: false, code: 'INVALID_PARAMS', message: `必须是绝对路径（收到 '${input}'）` };
  }

  const resolved = path.resolve(input);
  if (!existsSync(resolved)) {
    return { ok: false, code: 'FS_NOT_FOUND', message: `文件不存在：${resolved}` };
  }

  // 先看链接本身：符号链接的目标可能在这一刻之后被换成任意位置，
  // 路径校验通过不代表上传的就是用户以为的那个文件
  let link;
  try {
    link = lstatSync(resolved);
  } catch (error) {
    return {
      ok: false,
      code: 'FS_NOT_FOUND',
      message: `无法读取文件信息：${error instanceof Error ? error.message : String(error)}`,
    };
  }
  if (link.isSymbolicLink()) {
    return {
      ok: false,
      code: 'FS_SYMLINK',
      message: `不支持符号链接：${resolved}（请直接给真实文件路径）`,
    };
  }
  if (!link.isFile()) {
    return { ok: false, code: 'FS_TYPE_REJECTED', message: `不是普通文件（可能是目录）：${resolved}` };
  }

  // 默认目录内一律放行；越界由调用方显式确认
  void roots;
  return { ok: true, path: resolved, size: link.size };
}

/**
 * 可执行 / 脚本类扩展名：默认要 `allowExecutable: true` 才放行。
 *
 * 为什么单独拎一类：把 exe/脚本塞进网页等于把"本机可执行载荷"交给对方站点，
 * 与传一张图片不是一个量级；但真实场景（内部工具分发、漏洞复现附件）
 * 也确实需要，所以做成"多问一句"而不是硬禁。
 */
export const EXECUTABLE_EXTENSIONS: ReadonlySet<string> = new Set([
  'exe',
  'dll',
  'msi',
  'msp',
  'msix',
  'appx',
  'bat',
  'cmd',
  'com',
  'scr',
  'pif',
  'ps1',
  'psm1',
  'vbs',
  'vbe',
  'js',
  'jse',
  'wsf',
  'wsh',
  'hta',
  'lnk',
  'reg',
  'jar',
  'cpl',
]);

/** 单文件默认上限 */
export const DEFAULT_MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
/** 单次上传总大小默认上限 */
export const DEFAULT_MAX_TOTAL_BYTES = 200 * 1024 * 1024;
/** 允许调用方把上限调到多大（再大就该换个通道了） */
export const MAX_UPLOAD_BYTES_LIMIT = 512 * 1024 * 1024;

/** 只读文件头判类型：全量读盘在大文件上不可接受 */
export function sniffFileKind(target: string): string {
  let head: Buffer | null = null;
  try {
    const fd = openSync(target, 'r');
    try {
      head = Buffer.alloc(8);
      const read = readSync(fd, head, 0, 8, 0);
      head = head.subarray(0, Math.max(read, 0));
    } finally {
      closeSync(fd);
    }
  } catch {
    return 'unknown';
  }
  if (head === null || head.length === 0) return 'empty';

  const hex = head.toString('hex').toLowerCase();
  if (hex.startsWith('4d5a')) return 'pe'; // MZ：exe/dll/sys
  if (hex.startsWith('7f454c46')) return 'elf';
  if (hex.startsWith('25504446')) return 'pdf'; // %PDF
  if (hex.startsWith('89504e47')) return 'png';
  if (hex.startsWith('ffd8ff')) return 'jpeg';
  if (hex.startsWith('47494638')) return 'gif';
  if (hex.startsWith('504b0304')) return 'zip'; // 也覆盖 docx/xlsx/jar/msix
  if (hex.startsWith('1f8b')) return 'gzip';
  if (hex.startsWith('52494646')) return 'riff'; // wav/avi/webp
  // 下到"登录页/错误页"时的典型特征：真文件被换成了 HTML
  const text = head.toString('latin1').trimStart().toLowerCase();
  if (text.startsWith('<!doctype') || text.startsWith('<html') || text.startsWith('<!doc')) return 'html';
  if (head.toString('utf8', 0, 2) === '#!') return 'script';
  return 'unknown';
}

export interface DownloadFileInfo {
  file: string;
  path: string;
  size: number;
  state: string;
  receivedBytes: number;
  /** 文件头判出的类型；未完成/读不到时为 unknown */
  kind?: string;
}

/**
 * 判断下载结果是不是"看起来成功、其实拿错了东西"。
 *
 * 最典型的是需要登录的下载链接：Chrome 老老实实把登录页存成文件并报 completed，
 * 调用方拿到一个 3KB 的 .zip 完全看不出问题。这里用文件头把这种情况挑出来，
 * 让人知道该先登录而不是重试。
 */
export function assessDownloads(
  files: readonly DownloadFileInfo[],
): { files: DownloadFileInfo[]; warnings: string[]; suspicious: boolean } {
  const warnings: string[] = [];
  let suspicious = false;

  for (const file of files) {
    const ext = path.extname(file.file).replace(/^\./, '').toLowerCase();
    const htmlByExtension = ext === 'html' || ext === 'htm';
    if (file.state === 'completed' && file.kind === 'html' && !htmlByExtension) {
      suspicious = true;
      warnings.push(
        `${file.file}：内容像 HTML 页面而不是目标文件——多半下到的是登录页/无权限页，先在页面里登录再重试`,
      );
      continue;
    }
    if (file.state === 'completed' && file.size === 0) {
      warnings.push(`${file.file}：下载完成但文件是 0 字节`);
      continue;
    }
    if (file.state === 'canceled') {
      warnings.push(`${file.file}：下载被取消，目录里可能留下 .crdownload 残留`);
    }
  }

  return { files: [...files], warnings, suspicious };
}

export interface UploadFileInfo {
  path: string;
  name: string;
  size: number;
  /** 小写扩展名（不含点）；无扩展名为空串 */
  ext: string;
  /** 文件头判出的类型；`unknown` 表示认不出（不是错误） */
  kind: string;
}

export interface UploadPolicyOptions {
  allowOutsideDefault: boolean;
  roots?: readonly string[];
  /** 允许可执行/脚本类；默认 false */
  allowExecutable?: boolean;
  /** 单文件上限，默认 50 MiB */
  maxFileBytes?: number;
  /** 单次总大小上限，默认 200 MiB */
  maxTotalBytes?: number;
  /** 扩展名白名单（不含点）；给了之后不在列表里的直接拒 */
  allowedExtensions?: readonly string[];
}

export type UploadEvaluation =
  | { ok: true; files: UploadFileInfo[]; totalBytes: number; warnings: string[] }
  | { ok: false; code: UploadRejectCode; message: string };

function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KiB`;
  return `${(value / 1024 / 1024).toFixed(1)} MiB`;
}

/**
 * 上传被拒的具体原因（CL-040）。
 *
 * 以前这些都塞进 INVALID_PARAMS，调用方没法按码分支 —— 只能匹配文案，
 * 而文案是中文、还会变。细分成 FS_* 之后，"越界/过大/类型不符"可以各自处理。
 */
export type UploadRejectCode =
  | 'INVALID_PARAMS'
  | 'FS_NOT_FOUND'
  | 'FS_SYMLINK'
  | 'FS_OUT_OF_SCOPE'
  | 'FS_TOO_LARGE'
  | 'FS_TYPE_REJECTED';

/** 扩展名与文件头对不上时的对照表（只列能可靠互认的几种） */
const EXPECTED_EXTENSIONS: Record<string, readonly string[]> = {
  png: ['png'],
  jpeg: ['jpg', 'jpeg', 'jpe'],
  gif: ['gif'],
  pdf: ['pdf'],
  gzip: ['gz', 'tgz'],
  riff: ['wav', 'avi', 'webp'],
};

/**
 * 文件名里的"视觉欺骗"字符。
 *
 * U+202E（RIGHT-TO-LEFT OVERRIDE）是经典手法：`report‮fdp.exe` 在资源管理器里
 * 显示成 `reportexe.pdf`。同类还有几个 bidi 控制符和零宽字符 —— 正常文件名用不到，
 * 出现即拒绝（不是告警：这类名字没有正当用途）。
 */
const DECEPTIVE_NAME_CHARS = /[\u202A-\u202E\u2066-\u2069\u200E\u200F\u2028\u2029]/;

/** 文件名是否含双向控制符/零宽字符/裸控制字符 */
export function hasDeceptiveName(name: string): boolean {
  if (DECEPTIVE_NAME_CHARS.test(name)) return true;
  // 允许 \t（极少见但无害），其余 C0 控制字符一律拒绝
  return /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(name);
}

/** zip 中央目录里发现的可疑条目 */
export interface ArchiveScan {
  /** 内部条目数（解析成功时） */
  entries: number;
  /** 内部的可执行/脚本条目（最多 10 个） */
  executables: string[];
  /** 是否含 VBA 宏工程 */
  hasMacro: boolean;
  /** 是否是有效的 zip（false 时其余字段无意义） */
  parsed: boolean;
}

/**
 * 扫 zip 的中央目录（不展开、不解压）。
 *
 * 只需要看"包里有什么文件"，中央目录就够了：它在文件尾部，文件名是明文。
 * 只读尾部 256 KiB，50 MiB 的包也不会把整个文件读进内存。
 */
export function scanZipArchive(target: string, size: number): ArchiveScan {
  const empty: ArchiveScan = { entries: 0, executables: [], hasMacro: false, parsed: false };
  if (size < 22) return empty;

  const tailBytes = Math.min(size, 256 * 1024);
  let buffer: Buffer;
  try {
    const fd = openSync(target, 'r');
    try {
      buffer = Buffer.alloc(tailBytes);
      readSync(fd, buffer, 0, tailBytes, size - tailBytes);
    } finally {
      closeSync(fd);
    }
  } catch {
    return empty;
  }

  // 从尾部往前找 EOCD（PK\x05\x06）
  let eocd = -1;
  for (let index = buffer.length - 22; index >= 0; index -= 1) {
    if (buffer.readUInt32LE(index) === 0x06054b50) {
      eocd = index;
      break;
    }
  }
  if (eocd < 0) return empty;

  const entryCount = buffer.readUInt16LE(eocd + 10);
  const cdSize = buffer.readUInt32LE(eocd + 12);
  const cdOffset = buffer.readUInt32LE(eocd + 16);
  // 中央目录可能落在窗口外（超大包）—— 不猜，直接放弃解析
  const windowStart = size - tailBytes;
  if (cdOffset < windowStart || cdOffset + cdSize > size) return empty;
  const localStart = cdOffset - windowStart;
  if (localStart < 0 || localStart >= buffer.length) return empty;

  const executables: string[] = [];
  let hasMacro = false;
  let index = localStart;
  let parsed = 0;
  for (let n = 0; n < entryCount; n += 1) {
    if (index + 46 > buffer.length) break;
    if (buffer.readUInt32LE(index) !== 0x02014b50) break;
    const nameLength = buffer.readUInt16LE(index + 28);
    const extraLength = buffer.readUInt16LE(index + 30);
    const commentLength = buffer.readUInt16LE(index + 32);
    const nameEnd = index + 46 + nameLength;
    if (nameEnd > buffer.length) break;
    const name = buffer.toString('utf8', index + 46, nameEnd);
    const lower = name.toLowerCase();
    if (lower.endsWith('vbaproject.bin')) hasMacro = true;
    const ext = path.extname(lower).replace(/^\./, '');
    if (EXECUTABLE_EXTENSIONS.has(ext) && !executables.includes(name) && executables.length < 10) {
      executables.push(name);
    }
    parsed += 1;
    index = nameEnd + extraLength + commentLength;
  }

  if (parsed === 0) return empty;
  return { entries: parsed, executables, hasMacro, parsed: true };
}

/** 会走"包里有什么"检查的容器格式扩展名 */
const ARCHIVE_EXTENSIONS = new Set(['zip', 'docx', 'xlsx', 'pptx', 'docm', 'xlsm', 'pptm', 'jar', 'msix', 'appx', 'vsix']);

/**
 * 汇总一次上传的路径 + 内容检查结果。
 *
 * 失败分支必须分开说，否则调用方不知道该改路径、该加确认、还是该换个文件：
 *  - INVALID_PARAMS：路径/类型本身有问题（不存在/链接/目录/白名单不符）
 *  - FS_OUT_OF_SCOPE / FS_TYPE_REJECTED：带上对应开关（allowOutsideDefault / allowExecutable）可以继续
 *    （`allowOutsideDefault` / `allowExecutable` / `maxFileBytes`）
 */
export function evaluateUploadPaths(files: readonly string[], options: UploadPolicyOptions): UploadEvaluation {
  const roots = options.roots ?? defaultUploadRoots();
  const allowExecutable = options.allowExecutable === true;
  const maxFileBytes = Math.min(
    Math.max(options.maxFileBytes ?? DEFAULT_MAX_UPLOAD_BYTES, 1),
    MAX_UPLOAD_BYTES_LIMIT,
  );
  // 不做"总上限至少等于单文件上限"的夹逼：调用方显式给了小总上限就是他想要的行为
  const maxTotalBytes = Math.max(options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES, 1);
  const allowedExtensions =
    options.allowedExtensions === undefined
      ? undefined
      : new Set(options.allowedExtensions.map((item) => item.replace(/^\./, '').toLowerCase()));

  const accepted: UploadFileInfo[] = [];
  const warnings: string[] = [];
  let totalBytes = 0;

  for (const file of files) {
    const checked = checkUploadPath(file, roots);
    if (!checked.ok) return { ok: false, code: checked.code, message: checked.message };

    if (!isInsideDefaults(checked.path, roots) && !options.allowOutsideDefault) {
      return {
        ok: false,
        code: 'FS_OUT_OF_SCOPE',
        message:
          `文件在默认目录之外：${checked.path}\n` +
          `默认目录：${roots.join(' / ')}\n` +
          '确认要上传这个位置的文件，请带 allowOutsideDefault: true 重试。',
      };
    }

    const name = path.basename(checked.path);
    if (hasDeceptiveName(name)) {
      return {
        ok: false,
        code: 'FS_TYPE_REJECTED',
        message:
          `文件名含双向控制符/零宽字符：${JSON.stringify(name)}。` +
          '这类字符能让 "xxx.exe" 在资源管理器里显示成 "xxx.pdf"，正常文件名用不到，已拒绝。',
      };
    }
    const ext = path.extname(name).replace(/^\./, '').toLowerCase();
    const kind = checked.size === 0 ? 'empty' : sniffFileKind(checked.path);
    const looksExecutable = EXECUTABLE_EXTENSIONS.has(ext);

    if (checked.size > maxFileBytes) {
      return {
        ok: false,
        code: 'FS_TOO_LARGE',
        message:
          `文件过大：${name} ${formatBytes(checked.size)}，超过单文件上限 ${formatBytes(maxFileBytes)}。` +
          `需要更大的文件请显式传 maxFileBytes（上限 ${formatBytes(MAX_UPLOAD_BYTES_LIMIT)}）。`,
      };
    }

    if (allowedExtensions !== undefined && !allowedExtensions.has(ext)) {
      return {
        ok: false,
        code: 'FS_TYPE_REJECTED',
        message: `扩展名 .${ext === '' ? '(无)' : ext} 不在本次允许的类型里（允许：${[...allowedExtensions].join(', ')}）`,
      };
    }

    // 内容是可执行文件（MZ/ELF）时不论扩展名都要显式确认：
    // 典型绕过手法就是把 setup.exe 改名成 notes.txt
    if ((kind === 'pe' || kind === 'elf') && !allowExecutable) {
      return {
        ok: false,
        code: 'FS_TYPE_REJECTED',
        message: looksExecutable
          ? `默认拒绝上传可执行/脚本文件：${name}（.${ext}）。确认这确实是你要交给对方站点的载荷，请带 allowExecutable: true 重试。`
          : `文件内容与扩展名不符：${name} 实际是可执行文件（扩展名可能被改过），默认拒绝。确认无误请带 allowExecutable: true 重试。`,
      };
    }

    if (looksExecutable && !allowExecutable) {
      return {
        ok: false,
        code: 'FS_TYPE_REJECTED',
        message:
          `默认拒绝上传可执行/脚本文件：${name}（.${ext}）。` +
          '确认这确实是你要交给对方站点的载荷，请带 allowExecutable: true 重试。',
      };
    }

    const expected = EXPECTED_EXTENSIONS[kind];
    if (expected !== undefined && ext !== '' && !expected.includes(ext)) {
      warnings.push(`${name}：扩展名 .${ext} 与实际内容（${kind}）不一致，请确认上传的是你想要的文件`);
    }
    if (checked.size === 0) warnings.push(`${name}：是空文件，多数表单会拒收`);

    // 容器格式再看一眼"包里有什么"：压缩包塞 exe、文档带宏，都是常见投递手法
    if (allowedExtensions === undefined || allowedExtensions.has(ext) || ARCHIVE_EXTENSIONS.has(ext)) {
      if (ARCHIVE_EXTENSIONS.has(ext) || kind === 'zip') {
        const archive = scanZipArchive(checked.path, checked.size);
        if (archive.hasMacro) {
          warnings.push(`${name}：包含 VBA 宏工程（vbaProject.bin），对方站点可能拒收或按宏文档处理`);
        }
        if (archive.executables.length > 0) {
          warnings.push(
            `${name}：压缩包内含可执行/脚本文件（${archive.executables.join(', ')}）` +
              `${archive.executables.length >= 10 ? ' 等' : ''}，请确认这是你要交付的内容`,
          );
        }
      }
    }

    totalBytes += checked.size;
    accepted.push({ path: checked.path, name, size: checked.size, ext, kind });
  }

  if (totalBytes > maxTotalBytes) {
    return {
      ok: false,
      code: 'FS_TOO_LARGE',
      message: `本次上传合计 ${formatBytes(totalBytes)}，超过总大小上限 ${formatBytes(maxTotalBytes)}（可用 maxTotalBytes 调整）`,
    };
  }

  return { ok: true, files: accepted, totalBytes, warnings };
}