#!/usr/bin/env node
/**
 * skills ↔ 能力 一致性门禁（CL-034）
 *
 * 背景：CL-034 之前 skills 覆盖只有 37/73 = 51%，缺的正好是最复杂的部分
 * （CDP 16 项、UIA/录制 13 项）。没人发现是因为没有任何机制在比对。
 *
 * 校验四件事：
 *   S1 每个能力至少在某个 skill 里出现（否则 Agent 拿不到指引）
 *   S2 skill 里提到的每个工具都真实存在（防止文档写过时能力）
 *   S3 每个 server 的 skill 覆盖自己域的全部能力
 *   S4 FUNCTION-SPEC.md 的能力表与实现一致（条数 + ID 集合）
 *
 * S2/S4 失败即 exit 1；跨域引用只提示不失败。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');

const SERVERS = ['system', 'shell', 'apps', 'resource', 'desktop', 'browser'];

let pass = 0;
let fail = 0;
const check = (id, label, ok, detail = '') => {
  if (ok) pass += 1;
  else fail += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${label}${detail === '' ? '' : ` :: ${detail}`}`);
};
const notes = [];

// 实际能力（按 server 分组）
const actual = new Map();
for (const name of SERVERS) {
  const text = read(`packages/servers/src/${name}/capabilities.ts`);
  const ids = [...text.matchAll(/id: '([a-z0-9.]+)',/g)].map((m) => m[1]);
  actual.set(name, ids);
}
const allIds = new Set([...actual.values()].flat());

// skills 里提到的工具（按 skill 分组）
const skillDirs = readdirSync(path.join(ROOT, 'skills'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);
const fromSkills = new Map();
for (const dir of skillDirs) {
  // SKILL.md + HANDBOOK.md 都算指引来源：手册里提到的工具同样必须真实存在
  const skill = read(`skills/${dir}/SKILL.md`);
  const handbookPath = `skills/${dir}/HANDBOOK.md`;
  const text = existsSync(handbookPath) ? skill + String.fromCharCode(10) + read(handbookPath) : skill;
  // 只认六大域开头的 ID：手册里会用反引号包裹文件名（如 reportexe.pdf），不该当工具
  const ids = new Set([...text.matchAll(/`((?:system|shell|apps|resource|desktop|browser)\.[a-z0-9.]+)`/g)].map((m) => m[1]));
  fromSkills.set(dir, ids);
}

// S1 每个能力至少被一个 skill 覆盖
const covered = new Set([...fromSkills.values()].flatMap((set) => [...set]));
const uncovered = [...allIds].filter((id) => !covered.has(id)).sort();
check('S1', '每个能力都至少被一个 skill 覆盖', uncovered.length === 0,
  uncovered.length === 0 ? `${String(allIds.size)} 项全覆盖` : uncovered.join(', '));

// S2 skill 里的工具必须真实存在
const bogus = [];
for (const [dir, ids] of fromSkills) {
  for (const id of ids) {
    // 允许提到别的域（跨域指路），但必须真实存在
    if (!allIds.has(id)) bogus.push(`${dir}:${id}`);
  }
}
check('S2', 'skill 里提到的工具都真实存在', bogus.length === 0, bogus.join(', ') || '—');

// S3 每个 server 的 skill 覆盖自己的全部能力（跨域引用只提示）
const missingOwn = [];
const crossRefs = [];
for (const name of SERVERS) {
  const ids = fromSkills.get(`win-${name}`);
  if (ids === undefined) {
    missingOwn.push(`win-${name} 缺失`);
    continue;
  }
  const own = actual.get(name) ?? [];
  for (const id of own) if (!ids.has(id)) missingOwn.push(`win-${name} 缺 ${id}`);
  for (const id of ids) {
    if (allIds.has(id) && !own.includes(id)) crossRefs.push(`win-${name} → ${id}`);
  }
}
check('S3', '每个 server 的 skill 覆盖自己域全部能力', missingOwn.length === 0,
  missingOwn.join('; ') || SERVERS.map((name) => `win-${name}`).join(', '));
if (crossRefs.length > 0) notes.push(`提示：skill 里存在跨域引用（不影响判定，便于指路）\n  ${crossRefs.join('\n  ')}`);

// S4 FUNCTION-SPEC.md 与实现一致
const specText = read('docs/04-peripherals/FUNCTION-SPEC.md');
const specIds = new Set([...specText.matchAll(/^\| `([a-z0-9.]+)` \|/gm)].map((m) => m[1]));
const missingInSpec = [...allIds].filter((id) => !specIds.has(id));
const extraInSpec = [...specIds].filter((id) => !allIds.has(id));
check(
  'S4',
  'FUNCTION-SPEC 的能力表与实现一致',
  missingInSpec.length === 0 && extraInSpec.length === 0,
  missingInSpec.length === 0 && extraInSpec.length === 0
    ? `${String(specIds.size)} 项`
    : `缺 ${missingInSpec.join(', ') || '—'}；多 ${extraInSpec.join(', ') || '—'}`,
);

if (notes.length > 0) console.log(`\n${notes.join('\n')}`);
console.log(`\nskills 一致性：${String(pass)}/${String(pass + fail)} 通过（能力 ${String(allIds.size)} 项，覆盖 ${String(covered.size)} 项）`);
process.exit(fail === 0 ? 0 : 1);