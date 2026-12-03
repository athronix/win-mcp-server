import { ERROR_CODES, isToolFailure, makeError, type ErrorCode, type ToolError } from '../contracts/errors.js';
import { BridgeError } from './bridge.js';

/**
 * 把桥的远端错误（BRIDGE_REMOTE + detail.code）还原为 ToolError。
 *
 * 背景：PowerShell 模块函数用 "CODE: message" 约定抛领域错误（STALE_REF / CONTROL_DENIED ...）。
 * 桥把它透传成 `{ code, message }`，这里负责映射回统一错误码；未知码降级为 fallback，
 * 保证"宁可报通用错误，也不把未知码塞进契约"。
 */
export function remoteErrorToToolError(error: unknown, fallback: ErrorCode = 'INTERNAL'): ToolError {
  // 已经是领域失败（ToolFailure）就直接用它的错误码，别降级成 INTERNAL
  if (isToolFailure(error)) return error.toolError;
  if (error instanceof BridgeError) {
    if (error.code === 'TIMEOUT') {
      return makeError('TIMEOUT', error.message);
    }
    if (error.code === 'BRIDGE_UNAVAILABLE' || error.code === 'BRIDGE_EXITED' || error.code === 'BRIDGE_PROTOCOL') {
      return makeError('PROVIDER_UNAVAILABLE', error.message);
    }
    const detail = error.detail as { code?: unknown; message?: unknown } | undefined;
    if (detail !== undefined && typeof detail.code === 'string') {
      const code = detail.code;
      if ((ERROR_CODES as readonly string[]).includes(code)) {
        const message = typeof detail.message === 'string' ? detail.message : error.message;
        return makeError(code as ErrorCode, stripCodePrefix(message));
      }
      return withPrefixCode(error.message, fallback, { remoteCode: code });
    }
    return withPrefixCode(error.message, fallback);
  }
  const message = error instanceof Error ? error.message : String(error);
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === 'string') {
    if ((ERROR_CODES as readonly string[]).includes(code)) {
      return makeError(code as ErrorCode, message);
    }
    // 传输层错误码（CDP_* 等）统一归到可重试/不可用
    if (code === 'CDP_TIMEOUT') return makeError('TIMEOUT', message, { transportCode: code });
    if (code.startsWith('CDP_') || code.startsWith('BRIDGE_')) {
      return makeError('PROVIDER_UNAVAILABLE', message, { transportCode: code });
    }
  }
  return withPrefixCode(message, fallback);
}

/**
 * PS 侧 `throw "BASH_NOT_FOUND: git-bash not detected"` 时，桥把它包成
 * `{ code: "BRIDGE_ERROR", message: "<原样 message>" }` —— 真正的码在 message 前缀里。
 * 不救回来的话，调用方只能拿到 INTERNAL，无法按码分支（CL-043 逐项验收发现）。
 */
function withPrefixCode(message: string, fallback: ErrorCode, details?: Record<string, unknown>): ToolError {
  const matched = /^([A-Z][A-Z0-9_]{2,40}):\s*([\s\S]*)$/.exec(message);
  if (matched !== null) {
    const code = matched[1] ?? "";
    if ((ERROR_CODES as readonly string[]).includes(code)) {
      return makeError(code as ErrorCode, matched[2] ?? message, details);
    }
  }
  return makeError(fallback, message, details);
}
/** "STALE_REF: 元素已消失" → "元素已消失"（错误码已单独携带，不再重复前缀） */
export function stripCodePrefix(message: string): string {
  return message.replace(/^[A-Z][A-Z0-9_]{3,40}:\s*/, '');
}

/** 把任意 handler 异常转成 CapabilityResult 需要的 ToolError（供 server 侧统一 catch） */
export function toToolError(error: unknown): ToolError {
  return remoteErrorToToolError(error);
}