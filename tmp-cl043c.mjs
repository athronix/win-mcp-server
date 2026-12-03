// CL-043：gate 的错误兜底改为统一还原（BridgeError → 领域码，而不是一律 INTERNAL）
import { readFileSync, writeFileSync } from 'node:fs';

const p = 'packages/core/src/approval/gate.ts';
let t = readFileSync(p, 'utf8');
const eol = t.includes('\r\n') ? '\r\n' : '\n';

if (t.includes('remoteErrorToToolError')) {
  console.log('already patched');
  process.exit(0);
}

// import
t = t.replace(
  "import { isToolFailure } from '../contracts/errors.js';",
  "import { isToolFailure } from '../contracts/errors.js';\nimport { remoteErrorToToolError } from '../bridge/errors.js';",
);
if (!t.includes('remoteErrorToToolError }')) {
  // import 行可能不同，退而求其次在第一个 import 后插入
  const lines = t.split(eol);
  lines.splice(1, 0, "import { remoteErrorToToolError } from '../bridge/errors.js';");
  t = lines.join(eol);
}

const oldBlock = [
  '      const message = error instanceof Error ? error.message : String(error);',
  '      // 领域失败（ToolFailure）保留原始错误码；其余折叠为 INTERNAL/TIMEOUT',
  '      const code: ErrorCode = isToolFailure(error)',
  '        ? error.toolError.code',
  "        : error instanceof Error && error.name === 'TimeoutError'",
  "          ? 'TIMEOUT'",
  "          : 'INTERNAL';",
  '      return {',
  '        envelope: failureEnvelope({',
  '          traceId: ctx.traceId,',
  '          risk,',
  '          error: isToolFailure(error) ? error.toolError : makeError(code, message),',
  '        }),',
  '        executed: false,',
  '      };',
].join(eol);

const newBlock = [
  '      // 领域失败（ToolFailure）原样保留；桥/传输层错误统一还原成领域码',
  '      // （PS 侧 `throw "BASH_NOT_FOUND: ..."` 以前在这里被折叠成 INTERNAL，',
  '      //  调用方只能去匹配中文文案 —— CL-043 逐项验收发现）',
  '      const restored: ToolError = isToolFailure(error)',
  '        ? error.toolError',
  "        : error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')",
  "          ? makeError('TIMEOUT', error.message)",
  '          : remoteErrorToToolError(error);',
  '      return {',
  '        envelope: failureEnvelope({',
  '          traceId: ctx.traceId,',
  '          risk,',
  '          error: restored,',
  '        }),',
  '        executed: false,',
  '      };',
].join(eol);

if (!t.includes(oldBlock)) {
  console.log('MISS block');
  process.exit(1);
}
t = t.replace(oldBlock, newBlock);

// 需要 ToolError 类型
if (!t.includes('type ToolError')) {
  t = t.replace(
    "import { isToolFailure } from '../contracts/errors.js';",
    "import { isToolFailure, type ToolError } from '../contracts/errors.js';",
  );
}

writeFileSync(p, t);
console.log('patched', t.includes('remoteErrorToToolError'), t.includes('type ToolError'));