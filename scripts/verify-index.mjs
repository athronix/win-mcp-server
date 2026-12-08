#!/usr/bin/env node
/**
 * DDD 索引自检门禁（BL-4 / CL-033）
 *
 * 为什么需要它：CL-029 一次性修掉了索引里 8 处失真（.dev/README 停在 v0.1.0、
 * 文件索引漏掉 servers/src 整块、状态文档的测试数停在 139）。靠人记不住，
 * 靠"我数过了"也不可靠 —— 那次我写的新索引里又错了三个数字。
 *
 * 所以把能机械判的都交给脚本，六项：
 *   I1 六索引齐全
 *   I2 版本一致（3 个 package.json + bin.ts + 4 个索引头部）
 *   I3 源文件覆盖（实际 → 索引，按 basename）
 *   I4 索引引用存在（索引 → 实际）
 *   I5 测试条数（逐文件 + 分组合计 + 总数）
 *   I6 文档登记（docs/**\/*.md ↔ docs-index）
 *
 * 失败即 exit 1。不跑 vitest（太慢），测试条数按 `it(`/`test(` 静态计数。
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const INDEX_FILES = [
  '.dev/README.md',
  '.dev/project-dir-file-index.md',
  '.dev/docs-index.md',
  '.dev/project-dev-status.md',
  '.dev/changed-log.md',
  '.dev/changing-log.md',
];

const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');
const exists = (rel) => existsSync(path.join(ROOT, rel));

let pass = 0;
let fail = 0;
const details = [];
const check = (id, label, ok, detail = '') => {
  if (ok) pass += 1;
  else fail += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${label}${detail === '' ? '' : ` :: ${detail}`}`);
};
const note = (line) => details.push(line);

function walk(rel, filter) {
  const out = [];
  const full = path.join(ROOT, rel);
  if (!existsSync(full)) return out;
  for (const entry of readdirSync(full)) {
    const childRel = path.posix.join(rel, entry);
    const childFull = path.join(ROOT, childRel);
    if (statSync(childFull).isDirectory()) out.push(...walk(childRel, filter));
    else if (filter(childRel)) out.push(childRel);
  }
  return out;
}

// ---------------------------------------------------------------- I1 六索引
const missingIndexes = INDEX_FILES.filter((rel) => !exists(rel));
check('I1', '六索引齐全', missingIndexes.length === 0, missingIndexes.join(', ') || `${INDEX_FILES.length} 个`);

// ---------------------------------------------------------------- I2 版本一致
const pkgVersions = ['package.json', 'packages/core/package.json', 'packages/servers/package.json'].map((rel) => ({
  rel,
  version: JSON.parse(read(rel)).version,
}));
const binVersion = (read('packages/servers/src/browser/bin.ts').match(/VERSION\s*=\s*'([\d.]+)'/) ?? [])[1] ?? '?';
const headVersions = [
  '.dev/README.md',
  '.dev/docs-index.md',
  '.dev/project-dev-status.md',
  '.dev/project-dir-file-index.md',
].map((rel) => ({ rel, version: (read(rel).match(/v(\d+\.\d+\.\d+)/) ?? [])[1] ?? '?' }));

const allVersions = new Set([
  ...pkgVersions.map((item) => item.version),
  binVersion,
  ...headVersions.map((item) => item.version),
]);
check(
  'I2',
  '版本号一致（包 + bin + 索引头部）',
  allVersions.size === 1 && !allVersions.has('?'),
  [...allVersions].join(' / '),
);

// ---------------------------------------------------------------- I3 源文件覆盖
const indexText = read('.dev/project-dir-file-index.md');

const sourceFiles = [
  ...walk('packages/core/src', (f) => f.endsWith('.ts')),
  ...walk('packages/servers/src', (f) => f.endsWith('.ts')),
  ...walk('packages/core/ps', (f) => f.endsWith('.ps1')),
  ...walk('packages/core/tests', (f) => f.endsWith('.test.ts')),
  ...walk('packages/servers/tests', (f) => f.endsWith('.test.ts')),
  ...walk('scripts', (f) => f.endsWith('.mjs') || f.endsWith('.ps1')),
  ...walk('skills', (f) => f.endsWith('.md')),
  ...walk('examples', () => true),
];

// 同名文件（6 个 bin.ts / capabilities.ts / SKILL.md、3 个 errors.ts …）只写裸名会互相掩盖：
// CL-034 的 bridge/errors.ts 就是这样漏登记的（被 contracts/errors.ts 顶替）。
// 规则：名字唯一用裸名；重名时逐级加路径段，直到在组内唯一。
const byBasename = new Map();
for (const rel of sourceFiles) {
  const base = path.posix.basename(rel);
  byBasename.set(base, [...(byBasename.get(base) ?? []), rel]);
}
const needFor = (rel, group) => {
  if (group.length <= 1) return path.posix.basename(rel);
  for (let n = 2; n <= 4; n += 1) {
    const segment = rel.split('/').slice(-n).join('/');
    const collide = group.filter((other) => other !== rel && other.split('/').slice(-n).join('/') === segment);
    if (collide.length === 0) return segment;
  }
  return rel;
};
const uncovered = sourceFiles.filter((rel) => {
  const group = byBasename.get(path.posix.basename(rel)) ?? [];
  return !indexText.includes(needFor(rel, group));
});
const heavyNames = [...byBasename.entries()].filter(([, group]) => group.length > 1);
check(
  'I3',
  '源文件全部登记在文件索引里（重名文件要求带路径）',
  uncovered.length === 0,
  uncovered.length === 0
    ? `${sourceFiles.length} 个文件；${heavyNames.length} 组重名已按路径校验`
    : uncovered.join(', '),
);

// ---------------------------------------------------------------- I4 引用存在
const REF_RE = /`([A-Za-z0-9_][A-Za-z0-9_./-]*\.(?:ts|mjs|ps1|md|json))`/g;
const refs = new Set();
for (const match of indexText.matchAll(REF_RE)) refs.add(match[1]);

// 索引里大量使用"裸文件名"（表格左列），所以按 basename 兜底匹配；
// 但索引里写了明确路径却找不到的，仍然要报 —— 那才是真的写错了
const knownBasenames = new Set(
  [
    ...sourceFiles,
    ...walk('docs', (f) => f.endsWith('.md')),
    ...walk('examples', () => true),
  ].map((rel) => path.posix.basename(rel)),
);
const SEARCH_ROOTS = ['', 'packages/core/src', 'packages/servers/src', 'packages/core/ps', 'scripts', 'bin', 'docs', 'examples', 'packages'];
const dangling = [];
for (const ref of refs) {
  if (ref.includes('*') || ref.includes('…')) continue;
  const byPath = SEARCH_ROOTS.some((base) => exists(base === '' ? ref : `${base}/${ref}`));
  if (byPath) continue;
  if (!ref.includes('/') && knownBasenames.has(ref)) continue;
  dangling.push(ref);
}
check(
  'I4',
  '索引里引用的文件都存在',
  dangling.length === 0,
  dangling.length === 0 ? `${refs.size} 处引用` : dangling.join(', '),
);

// ---------------------------------------------------------------- I5 测试条数
const countTests = (rel) => {
  const text = read(rel);
  // 只数顶层用例声明（it/test，含 it.each 等修饰）
  return (text.match(/^\s*(?:it|test)(?:\.(?:each|skip|only|todo|concurrent))*\(/gm) ?? []).length;
};

const testFiles = [
  ...walk('packages/core/tests', (f) => f.endsWith('.test.ts')),
  ...walk('packages/servers/tests', (f) => f.endsWith('.test.ts')),
];
const declared = new Map();
for (const match of indexText.matchAll(/\|\s*`([\w.-]+\.test\.ts)`\s*\|\s*(\d+)\s*\|/g)) {
  declared.set(match[1], Number(match[2]));
}

const rows = testFiles.map((rel) => {
  const name = path.posix.basename(rel);
  return { rel, name, actual: countTests(rel), declared: declared.get(name) };
});
const missingRows = rows.filter((item) => item.declared === undefined).map((item) => item.name);
const mismatch = rows.filter((item) => item.declared !== undefined && item.declared !== item.actual);
check(
  'I5a',
  '每个测试文件在索引里都有条数',
  missingRows.length === 0,
  missingRows.length === 0 ? `${rows.length} 个文件` : missingRows.join(', '),
);
check(
  'I5b',
  '逐文件条数与实际一致',
  mismatch.length === 0,
  mismatch.length === 0
    ? `${rows.reduce((sum, item) => sum + item.actual, 0)} 条`
    : mismatch.map((item) => `${item.name} 索引${String(item.declared)}≠实际${String(item.actual)}`).join('; '),
);

const coreTotal = rows
  .filter((item) => item.rel.startsWith('packages/core'))
  .reduce((sum, item) => sum + item.actual, 0);
const serversTotal = rows.reduce((sum, item) => sum + item.actual, 0) - coreTotal;
const groupDeclared = (label) => {
  const match = indexText.match(new RegExp(`${label}[^）]*?(\\d+)\\s*文件\\s*/\\s*(\\d+)\\s*条`));
  return match === null ? null : { files: Number(match[1]), entries: Number(match[2]) };
};
const coreGroup = groupDeclared('packages/core/tests');
const serversGroup = groupDeclared('packages/servers/tests');
const coreFiles = testFiles.filter((rel) => rel.startsWith('packages/core')).length;
const serversFiles = testFiles.length - coreFiles;
const groupOk =
  coreGroup !== null &&
  serversGroup !== null &&
  coreGroup.entries === coreTotal &&
  serversGroup.entries === serversTotal &&
  coreGroup.files === coreFiles &&
  serversGroup.files === serversFiles;
check(
  'I5c',
  '分组小计与逐文件求和一致',
  groupOk,
  `core ${coreTotal}/${String(coreFiles)} 文件（索引 ${coreGroup?.entries ?? '?'}/${String(coreGroup?.files ?? '?')}）；` +
    `servers ${serversTotal}/${String(serversFiles)} 文件（索引 ${serversGroup?.entries ?? '?'}/${String(serversGroup?.files ?? '?')}）`,
);

const statusText = read('.dev/project-dev-status.md');
const statusMatch = statusText.match(/(\d+)\s*passed\s*\/\s*(\d+)\s*files/);
const totalActual = rows.reduce((sum, item) => sum + item.actual, 0);
const totalOk =
  statusMatch !== null && Number(statusMatch[1]) === totalActual && Number(statusMatch[2]) === testFiles.length;
check(
  'I5d',
  '开发状态里的测试总数与实际一致',
  totalOk,
  `索引 ${statusMatch?.[1] ?? '?'} passed / ${statusMatch?.[2] ?? '?'} files；实际 ${String(totalActual)} / ${String(testFiles.length)}`,
);

// ---------------------------------------------------------------- I6 文档登记
const docFiles = walk('docs', (f) => f.endsWith('.md'));
const docsIndexText = read('.dev/docs-index.md') + '\n' + indexText;
const unregistered = docFiles.filter((rel) => !docsIndexText.includes(path.posix.basename(rel)));
check(
  'I6a',
  'docs 下每个文档都在索引里登记',
  unregistered.length === 0,
  unregistered.length === 0 ? `${docFiles.length} 份文档` : unregistered.join(', '),
);

const docRefs = new Set();
for (const match of docsIndexText.matchAll(/`(docs\/[A-Za-z0-9_./-]+\.md)`/g)) docRefs.add(match[1]);
const missingDocs = [...docRefs].filter((rel) => !exists(rel));
check(
  'I6b',
  '索引里引用的文档都存在',
  missingDocs.length === 0,
  missingDocs.length === 0 ? `${docRefs.size} 处引用` : missingDocs.join(', '),
);

// ---------------------------------------------------------------- 汇总
if (details.length > 0) console.log(`\n${details.join('\n')}`);
console.log(`\n索引自检：${String(pass)}/${String(pass + fail)} 通过`);
process.exit(fail === 0 ? 0 : 1);