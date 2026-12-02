/**
 * `browser.cdp.eval` 的脚本护栏（CL-036 / IP-4）
 *
 * 背景：eval 本身已是 L3（强制人工确认），但 L3 只保证"人点了同意"，
 * 不保证"点同意的人知道脚本会读密码"。真实风险不是"执行了代码"，而是
 * **一段看起来很平常的脚本把登录态导出去了**。
 *
 * 所以这里做的是内容层的第一道筛：命中敏感 API 就要求显式 `allowSensitive`。
 * 这不是沙箱（JS 能绕过的写法太多），只是把"顺手写一句 fetch"变成"必须表明意图"。
 */
export interface EvalGuardResult {
  ok: boolean;
  /** 命中的敏感类别（ok=false 时给） */
  labels: string[];
  /** 首次命中的片段（便于报错时指出位置） */
  sample?: string;
}

interface Rule {
  label: string;
  pattern: RegExp;
  /** 为什么算敏感 */
  why: string;
}

/**
 * 只拦"读凭据 / 发请求 / 动态执行"三类。
 * 刻意不用 `document.querySelector`、`innerHTML` 这类 —— 它们是正常抓取，
 * 拦了会让 eval 彻底不可用（那样还不如删掉这个能力）。
 */
const RULES: Rule[] = [
  { label: 'cookie', pattern: /\bdocument\s*\.\s*cookie\b/, why: '读取会话 cookie' },
  { label: 'storage', pattern: /\b(localStorage|sessionStorage|indexedDB)\b/, why: '读取本地存储（常含 token）' },
  { label: 'network', pattern: /\b(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon)\s*\(/, why: '对外发请求（可外带数据）' },
  { label: 'dynamic-code', pattern: /\b(eval|Function)\s*\(/, why: '动态执行代码（绕过本检查）' },
  { label: 'dynamic-import', pattern: /\bimport\s*\(/, why: '动态加载外部模块' },
  { label: 'credentials', pattern: /\bnavigator\s*\.\s*(clipboard|credentials)\b/, why: '访问剪贴板或凭据接口' },
  { label: 'form-dump', pattern: /\b(HTMLInputElement|querySelectorAll)\b[^;]{0,80}\b(value|password)\b/i, why: '批量读取表单值（可能是密码框）' },
];

export interface EvalGuardOptions {
  /** 显式允许敏感 API */
  allowSensitive?: boolean;
  /** 一次最多检查多少字符（超长脚本只查前段，避免正则回溯爆炸） */
  maxScan?: number;
}

const DEFAULT_MAX_SCAN = 20_000;

export function inspectEvalScript(script: string, options: EvalGuardOptions = {}): EvalGuardResult {
  if (options.allowSensitive === true) return { ok: true, labels: [] };

  const limit = options.maxScan ?? DEFAULT_MAX_SCAN;
  // 注意：slice 的第二个参数必须用算好的 limit，不能直接用 options.maxScan
  // （undefined 会被当成"到结尾"，扫描上限就失效了 —— E-07 抓到的就是这个）
  const scan = script.length > limit ? script.slice(0, limit) : script;
  const labels: string[] = [];
  let sample: string | undefined;

  for (const rule of RULES) {
    const match = rule.pattern.exec(scan);
    if (match === null) continue;
    labels.push(rule.label);
    if (sample === undefined) {
      const start = Math.max(0, match.index - 12);
      sample = scan.slice(start, Math.min(scan.length, match.index + match[0].length + 12)).trim();
    }
  }

  return { ok: labels.length === 0, labels, ...(sample === undefined ? {} : { sample }) };
}

/** 把命中原因翻成人能看懂的一句话（错误信息里用） */
export function describeEvalRejection(result: EvalGuardResult): string {
  const reasons = RULES.filter((rule) => result.labels.includes(rule.label)).map((rule) => `${rule.label}（${rule.why}）`);
  return (
    `脚本命中敏感 API：${reasons.join('、')}${result.sample === undefined ? '' : `\n片段：${result.sample}`}\n` +
    '确认脚本只做你需要的读取/操作，带 allowSensitive: true 重试；' +
    '如果只是想抓页面文本，用 snapshot + act 的 getText 更安全。'
  );
}