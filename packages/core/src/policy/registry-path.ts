/**
 * 注册表路径归一化（Node 侧，策略用）—— CL-043
 *
 * 为什么需要两份：PS 侧（实际读写）和 Node 侧（策略判定）都要认「AgHT 会怎么写」。
 * CL-042 只修了 PS 侧，结果策略层先把 `HKLM\SOFTWARE\...` 拒了，
 * 归一化根本没机会跑 —— 这是逐项验收才发现的。
 *
 * 规则与 `packages/core/ps/modules/system.ps1` 的 ConvertTo-RegistryProviderPath 保持一致：
 *   HKLM / HKLM: / HKEY_LOCAL_MACHINE / HKEY_LOCAL_MACHINE:  →  HKLM:
 */

const ROOT_ALIASES: Record<string, string> = {
  HKLM: 'HKLM:',
  HKCU: 'HKCU:',
  HKCR: 'HKCR:',
  HKU: 'HKU:',
  HKCC: 'HKCC:',
  HKEY_LOCAL_MACHINE: 'HKLM:',
  HKEY_CURRENT_USER: 'HKCU:',
  HKEY_CLASSES_ROOT: 'HKCR:',
  HKEY_USERS: 'HKU:',
  HKEY_CURRENT_CONFIG: 'HKCC:',
};

/** 归一化成 PowerShell provider 形式（`HKLM:\SOFTWARE\X`）；认不出的原样返回 */
export function normalizeRegistryPath(raw: string): string {
  if (typeof raw !== 'string') return raw;
  const trimmed = raw.trim();
  if (trimmed === '') return trimmed;

  const separatorAt = trimmed.indexOf('\\');
  const head = separatorAt < 0 ? trimmed : trimmed.slice(0, separatorAt);
  const rest = separatorAt < 0 ? '' : trimmed.slice(separatorAt + 1);

  const root = head.replace(/:+$/, '').toUpperCase();
  const mapped = ROOT_ALIASES[root];
  if (mapped === undefined) return trimmed;

  return rest === '' ? mapped : `${mapped}\\${rest}`;
}
