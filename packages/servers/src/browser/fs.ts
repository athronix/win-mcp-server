/**
 * 浏览器文件上传 / 下载的路径策略（CL-024）。
 *
 * 策略（B+）：
 *  - **允许任意绝对路径**，但默认目录之外要显式确认（`allowOutsideDefault`）
 *  - 默认目录只是"不用多问一句"的便利，不是沙箱
 *
 * 为什么不是硬白名单：真实用途里文件散落在桌面、下载目录、项目文件夹，
 * 强制白名单会让 `upload` 在实际场景里不可用；而 L2 审批已经在能力层兜底。
 * 多一道 `allowOutsideDefault` 的作用是**避免模型自作主张读用户没提到的位置**——
 * 越界时会失败并明确告知是哪个文件、有哪些默认目录。
 */
import { existsSync, statSync } from 'node:fs';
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
  | { ok: false; code: 'INVALID_PARAMS' | 'POLICY_DENIED'; message: string };

/**
 * 校验一个待上传的文件。
 *
 * 只做"存在 + 是普通文件 + 是否越界"，不做扩展名/MIME 判断：
 * 上传什么类型由业务决定，我们只保证不因为路径写法绕过策略。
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
    return { ok: false, code: 'INVALID_PARAMS', message: `文件不存在：${resolved}` };
  }
  let stat;
  try {
    stat = statSync(resolved);
  } catch (error) {
    return {
      ok: false,
      code: 'INVALID_PARAMS',
      message: `无法读取文件信息：${error instanceof Error ? error.message : String(error)}`,
    };
  }
  if (!stat.isFile()) {
    return { ok: false, code: 'INVALID_PARAMS', message: `不是普通文件（可能是目录）：${resolved}` };
  }

  // 默认目录内一律放行；越界由调用方显式确认
  void roots;
  return { ok: true, path: resolved, size: stat.size };
}

/**
 * 汇总一次上传的路径检查结果。
 *
 * 三个失败分支必须分开说，否则调用方不知道该改路径还是该加 `allowOutsideDefault`：
 *  - INVALID_PARAMS：路径本身有问题（不存在/不是文件/相对路径）
 *  - POLICY_DENIED（越界且没确认）：加 `allowOutsideDefault: true` 可继续
 */
export function evaluateUploadPaths(
  files: readonly string[],
  options: { allowOutsideDefault: boolean; roots?: readonly string[] },
): { ok: true; files: { path: string; size: number }[] } | { ok: false; code: 'INVALID_PARAMS' | 'POLICY_DENIED'; message: string } {
  const roots = options.roots ?? defaultUploadRoots();
  const accepted: { path: string; size: number }[] = [];

  for (const file of files) {
    const checked = checkUploadPath(file, roots);
    if (!checked.ok) return { ok: false, code: checked.code, message: checked.message };

    if (!isInsideDefaults(checked.path, roots) && !options.allowOutsideDefault) {
      return {
        ok: false,
        code: 'POLICY_DENIED',
        message:
          `文件在默认目录之外：${checked.path}\n` +
          `默认目录：${roots.join(' / ')}\n` +
          '确认要上传这个位置的文件，请带 allowOutsideDefault: true 重试。',
      };
    }
    accepted.push({ path: checked.path, size: checked.size });
  }

  return { ok: true, files: accepted };
}