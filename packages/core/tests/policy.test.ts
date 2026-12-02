import { describe, expect, it } from 'vitest';
import { DEFAULT_POLICY, mergePolicy } from '../src/policy/defaults.js';
import { PolicyEngine } from '../src/policy/engine.js';
import { globToRegex, normalizePath, pathMatchesAny } from '../src/policy/glob.js';

const engine = new PolicyEngine();

describe('FR-103 策略判定', () => {
  it('POL-001 ** 跨分隔符', () => {
    const re = globToRegex('C:\\Users\\**');
    expect(re.test('C:\\Users\\a\\b')).toBe(true);
  });

  it('POL-002 * 不跨分隔符', () => {
    const re = globToRegex('C:\\Users\\*');
    expect(re.test('C:\\Users\\a\\b')).toBe(false);
    expect(re.test('C:\\Users\\a')).toBe(true);
  });

  it('POL-003 目录自身匹配（补尾分隔符）', () => {
    expect(pathMatchesAny(normalizePath('C:\\Users'), [globToRegex('C:\\Users\\**')])).toBe(true);
  });

  it('POL-004 大小写不敏感', () => {
    expect(globToRegex('C:\\Windows\\**').test('c:\\windows\\x')).toBe(true);
  });

  it('POL-005 路径黑名单拒绝优先（不是审批）', () => {
    const v = engine.evaluate({
      capabilityId: 'system.file.delete',
      params: { path: 'C:\\Windows\\a.txt' },
      risk: 'L2',
      approved: false,
    });
    expect(v.allowed).toBe(false);
    expect(v.requiresApproval).toBe(false);
    expect(v.error?.code).toBe('POLICY_DENIED');
    expect(v.matchedRule).toBe('pathDenylist');
  });

  it('POL-006 命令黑名单', () => {
    const v = engine.evaluate({
      capabilityId: 'shell.cmd.invoke',
      params: { command: 'Invoke-Expression $x' },
      risk: 'L2',
      approved: true,
    });
    expect(v.allowed).toBe(false);
    expect(v.error?.code).toBe('POLICY_DENIED');
  });

  it('POL-007 命令内嵌路径受路径策略约束', () => {
    const v = engine.evaluate({
      capabilityId: 'shell.cmd.invoke',
      params: { command: 'Get-ChildItem C:\\Windows' },
      risk: 'L0',
      approved: false,
    });
    expect(v.allowed).toBe(false);
    expect(v.matchedRule).toBe('pathDenylist');
  });

  it('POL-008 注册表写默认仅 HKCU', () => {
    const denied = engine.evaluate({
      capabilityId: 'system.registry.write',
      params: { path: 'HKLM:\\SOFTWARE\\X' },
      risk: 'L2',
      approved: true,
    });
    expect(denied.allowed).toBe(false);
    expect(denied.matchedRule).toBe('registryWriteAllowlist:miss');

    const allowed = engine.evaluate({
      capabilityId: 'system.registry.write',
      params: { path: 'HKCU:\\Software\\X' },
      risk: 'L2',
      approved: true,
    });
    expect(allowed.allowed).toBe(true);
  });

  it('POL-009 注册表读允许 HKLM\\SOFTWARE', () => {
    const v = engine.evaluate({
      capabilityId: 'system.registry.read',
      params: { path: 'HKLM:\\SOFTWARE\\Vendor\\App' },
      risk: 'L0',
      approved: false,
    });
    expect(v.allowed).toBe(true);
  });

  it('POL-010 受保护进程禁止操作', () => {
    const v = engine.evaluate({
      capabilityId: 'system.process.terminate',
      params: { process: 'lsass' },
      risk: 'L2',
      approved: true,
    });
    expect(v.allowed).toBe(false);
    expect(v.matchedRule).toBe('processDenylist');
  });

  it('POL-011 风险封顶仅在显式声明 maxRisk 时生效', () => {
    const capped = engine.evaluate({
      capabilityId: 'system.power.control',
      params: {},
      risk: 'L3',
      approved: true,
      maxRisk: 'L2',
    });
    expect(capped.allowed).toBe(false);
    expect(capped.matchedRule).toBe('maxRisk:L2');

    const notCapped = engine.evaluate({
      capabilityId: 'system.power.control',
      params: {},
      risk: 'L3',
      approved: true,
    });
    expect(notCapped.allowed).toBe(true);
  });

  it('POL-012 L2 未批准需审批', () => {
    const v = engine.evaluate({
      capabilityId: 'system.service.control',
      params: {},
      risk: 'L2',
      approved: false,
    });
    expect(v.allowed).toBe(false);
    expect(v.requiresApproval).toBe(true);
    expect(v.error?.code).toBe('APPROVAL_REQUIRED');
  });

  it('POL-013 autoApprove 默认关闭', () => {
    expect(DEFAULT_POLICY.autoApprove.enabled).toBe(false);
  });

  it('POL-014 autoApprove 只放行 <= 配置上限', () => {
    const auto = new PolicyEngine(
      mergePolicy(DEFAULT_POLICY, { autoApprove: { enabled: true, maxRisk: 'L2' } }),
    );
    const l2 = auto.evaluate({
      capabilityId: 'system.service.control',
      params: {},
      risk: 'L2',
      approved: false,
    });
    expect(l2.allowed).toBe(true);
    expect(l2.autoApproved).toBe(true);

    const l3 = auto.evaluate({
      capabilityId: 'system.power.control',
      params: {},
      risk: 'L3',
      approved: false,
    });
    expect(l3.allowed).toBe(false);
    expect(l3.requiresApproval).toBe(true);
  });

  it('POL-015 forceApproval 覆盖 autoApprove', () => {
    const auto = new PolicyEngine(
      mergePolicy(DEFAULT_POLICY, { autoApprove: { enabled: true, maxRisk: 'L3' } }),
    );
    const v = auto.evaluate({
      capabilityId: 'meta.policy.set',
      params: {},
      risk: 'L3',
      approved: false,
      forceApproval: true,
    });
    expect(v.allowed).toBe(false);
    expect(v.requiresApproval).toBe(true);
  });

  it('POL-016 数组并集：用户无法删除红线', () => {
    const merged = mergePolicy(DEFAULT_POLICY, { pathDenylist: [], processDenylist: [] });
    expect(merged.pathDenylist).toContain('C:\\Windows\\**');
    expect(merged.processDenylist).toContain('lsass');
  });

  it('POL-017 非法能力 ID 直接拒绝', () => {
    const v = engine.evaluate({ capabilityId: 'bogus', params: {}, risk: 'L0', approved: false });
    expect(v.allowed).toBe(false);
    expect(v.matchedRule).toBe('capability:invalid-id');
  });

  it('POL-018 命令白名单启用时未命中即拒绝', () => {
    const strict = new PolicyEngine(
      mergePolicy(DEFAULT_POLICY, { commandAllowlist: ['^Get-Process$'] }),
    );
    const denied = strict.evaluate({
      capabilityId: 'shell.cmd.invoke',
      params: { command: 'Get-Service' },
      risk: 'L0',
      approved: false,
    });
    expect(denied.allowed).toBe(false);
    expect(denied.matchedRule).toBe('commandAllowlist:miss');

    const allowed = strict.evaluate({
      capabilityId: 'shell.cmd.invoke',
      params: { command: 'Get-Process' },
      risk: 'L0',
      approved: false,
    });
    expect(allowed.allowed).toBe(true);
  });

  it('POL-019 路径白名单命中用户区放行', () => {
    const v = engine.evaluate({
      capabilityId: 'system.file.write',
      params: { path: 'C:\\Users\\tester\\a.txt' },
      risk: 'L1',
      approved: false,
    });
    expect(v.allowed).toBe(true);
  });

  it('POL-020 路径白名单外拒绝', () => {
    const v = engine.evaluate({
      capabilityId: 'system.file.write',
      params: { path: 'E:\\Other\\a.txt' },
      risk: 'L1',
      approved: false,
    });
    expect(v.allowed).toBe(false);
    expect(v.matchedRule).toBe('pathAllowlist:miss');
  });

  it('POL-021 提供 pathEvidence 时命令原文路径不参与判定（注释场景不误拒）', () => {
    const v = engine.evaluate({
      capabilityId: 'shell.cmd.invoke',
      params: { command: '# Remove-Item C:\\Windows\\x' },
      risk: 'L0',
      approved: false,
      pathEvidence: [],
    });
    expect(v.allowed).toBe(true);
  });

  it('POL-022 pathEvidence 命中黑名单仍然拒绝', () => {
    const v = engine.evaluate({
      capabilityId: 'shell.cmd.invoke',
      params: { command: 'Get-ChildItem C:\\Windows' },
      risk: 'L0',
      approved: false,
      pathEvidence: ['C:\\Windows'],
    });
    expect(v.allowed).toBe(false);
    expect(v.matchedRule).toBe('pathDenylist');
  });

  it('POL-023 URL 参数不参与文件路径策略', () => {
    const v = engine.evaluate({
      capabilityId: 'browser.bookmark.add',
      params: { url: 'https://example.com/path' },
      risk: 'L2',
      approved: true,
    });
    expect(v.allowed).toBe(true);
  });

  it('POL-024 显式路径参数不受 pathEvidence 影响', () => {
    const v = engine.evaluate({
      capabilityId: 'system.file.write',
      params: { path: 'C:\\Windows\\x.txt' },
      risk: 'L1',
      approved: false,
      pathEvidence: [],
    });
    expect(v.allowed).toBe(false);
    expect(v.matchedRule).toBe('pathDenylist');
  });
});