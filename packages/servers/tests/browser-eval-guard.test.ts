import { describe, expect, it } from 'vitest';
import { describeEvalRejection, inspectEvalScript } from '../src/browser/eval-guard.js';

describe('eval 脚本护栏（CL-036）', () => {
  it('EVG-001 普通抓取放行（读标题/计数/文本）', () => {
    for (const script of ['document.title', 'document.body.innerText.slice(0,200)', 'document.querySelectorAll("a").length']) {
      const verdict = inspectEvalScript(script);
      expect(verdict.ok, script).toBe(true);
      expect(verdict.labels).toEqual([]);
    }
  });

  it('EVG-002 cookie / storage 被拦，并给出命中片段', () => {
    const cookie = inspectEvalScript('document.cookie');
    expect(cookie.ok).toBe(false);
    expect(cookie.labels).toContain('cookie');
    expect(cookie.sample).toContain('document.cookie');

    const storage = inspectEvalScript('JSON.stringify(localStorage)');
    expect(storage.ok).toBe(false);
    expect(storage.labels).toContain('storage');
  });

  it('EVG-003 网络入口被拦（fetch / XHR / WebSocket / sendBeacon）', () => {
    for (const script of [
      'fetch("/api/me").then(r=>r.text())',
      'new XMLHttpRequest()',
      'new WebSocket("ws://x")',
      'navigator.sendBeacon("/log", "x")',
    ]) {
      const verdict = inspectEvalScript(script);
      expect(verdict.ok, script).toBe(false);
      expect(verdict.labels, script).toContain('network');
    }
  });

  it('EVG-004 动态执行被拦（eval / new Function / import()）', () => {
    expect(inspectEvalScript('eval("1+1")').labels).toContain('dynamic-code');
    expect(inspectEvalScript('new Function("return 1")()').labels).toContain('dynamic-code');
    expect(inspectEvalScript('import("/x.js")').labels).toContain('dynamic-import');
  });

  it('EVG-005 变量名里含 fetch/storage 不误伤', () => {
    expect(inspectEvalScript('const fetchCount = 3; fetchCount').ok).toBe(true);
    expect(inspectEvalScript('window.storageLimit ?? 10').ok).toBe(true);
  });

  it('EVG-006 allowSensitive 放行并跳过扫描', () => {
    expect(inspectEvalScript('document.cookie', { allowSensitive: true }).ok).toBe(true);
  });

  it('EVG-007 超长脚本只扫前段（不因长度炸正则）', () => {
    const long = `${'a'.repeat(30_000)};document.cookie`;
    const verdict = inspectEvalScript(long);
    // 命中点在后段，默认只扫前 20000 字符 → 放行（这是有意的成本取舍）
    expect(verdict.ok).toBe(true);
    // 提高扫描上限就能抓到
    expect(inspectEvalScript(long, { maxScan: 40_000 }).ok).toBe(false);
  });

  it('EVG-008 拒绝原因能翻成人话（含类别与替代建议）', () => {
    const verdict = inspectEvalScript('fetch("/x")');
    const text = describeEvalRejection(verdict);
    expect(text).toContain('敏感 API');
    expect(text).toContain('allowSensitive');
    expect(text).toContain('snapshot');
  });
});