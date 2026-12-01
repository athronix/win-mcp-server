/**
 * CL-019 冒烟：跨站 iframe（OOPIF）
 *
 * 为什么需要独立冒烟：跨站 iframe 要求"两个不同 site"，用 data: URL 造不出来，
 * 必须起本地 HTTP server 并让 iframe 指向另一个 host（localhost vs 127.0.0.1）。
 * 这段编排放在主 smoke-cdp 里会把那个文件的意图搅浑，所以单独一个脚本。
 *
 * 不联网：两个 host 都指向本机随机端口。
 */
import { createServer } from 'node:http';
import { writeSync } from 'node:fs';
import { CdpClient, launchBrowser, targetIdOf } from '../packages/servers/dist/browser/cdp.js';
import { PageController } from '../packages/servers/dist/browser/page.js';

const log = (m) => writeSync(1, `${m}\n`);
let pass = 0;
let fail = 0;
const check = (id, label, ok, detail = '') => {
  if (ok) pass += 1;
  else fail += 1;
  log(`${ok ? 'PASS' : 'FAIL'} ${id} ${label}${detail ? ` :: ${detail}` : ''}`);
};

const PAGE = `<!doctype html><html><body>
<h1>Host page</h1>
<button id=outer>Outer button</button>
<iframe id=f src="http://localhost:PORT/inner"></iframe>
</body></html>`;
const INNER = `<!doctype html><html><body>
<button id=inner>Inside cross-site frame</button>
<input aria-label="frame-input">
</body></html>`;

const server = createServer((req, res) => {
  const port = server.address().port;
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end((req.url === '/inner' ? INNER : PAGE).replace(/PORT/g, String(port)));
});
await new Promise((r) => server.listen(0, '::', r));
const port = server.address().port;

const launched = await launchBrowser({ headless: true, startUrl: 'about:blank' });
const client = await CdpClient.connect(launched.wsUrl.replace('://127.0.0.1', '://localhost'), {
  timeoutMs: 15_000,
});
const targets = await client.send('Target.getTargets', {});
const pageTarget = (targets['targetInfos'] ?? []).find((t) => t.type === 'page');
const page = await PageController.attach(client, targetIdOf(pageTarget));

await page.navigate(`http://127.0.0.1:${port}/`);

const snap = await page.snapshot({ maxNodes: 400 });
log(`快照 b${snap.snapshotId}: nodes=${snap.nodeCount} oopif=${snap.oopifFrames} blocked=${snap.blockedFrames}`);

const innerBtn = snap.nodes.find((n) => n.name.includes('Inside cross-site'));
check('OP-01', '跨站 iframe 元素进入快照', innerBtn !== undefined, `name=${innerBtn?.name ?? 'none'} frame=${innerBtn?.frame ?? 'main'}`);
check('OP-02', '节点带 frame 标注', innerBtn !== undefined && (innerBtn.frame ?? '') !== '', `frame=${innerBtn?.frame}`);
check('OP-03', 'oopifFrames 计数正确', snap.oopifFrames === 1, String(snap.oopifFrames));

// 在 OOPIF 里点击
let clickOk = false;
let via = '';
try {
  const outcome = await page.act(innerBtn.ref, 'click');
  clickOk = true;
  via = String(outcome['via']);
} catch (e) {
  via = `${e.code}: ${e.message.slice(0, 80)}`;
}
check('OP-04', '按 ref 点击跨站 iframe 内元素', clickOk, via);

const frameInput = snap.nodes.find((n) => n.role === 'textbox' && (n.frame ?? '') !== '');
let typed = '';
if (frameInput !== undefined) {
  try {
    await page.act(frameInput.ref, 'setValue', { text: 'hello oopif' });
    typed = 'ok';
  } catch (e) {
    typed = `${e.code}: ${e.message.slice(0, 60)}`;
  }
}
check('OP-05', '跨站 iframe 内输入框可写', typed === 'ok', typed);

// 读回 iframe 内的值（用 wait 的跨 frame 能力间接验证）
const waited = await page.wait({ text: 'Inside cross-site frame', timeoutMs: 5000 });
check('OP-06', 'wait 能命中 iframe 内文本', waited.matched === true, `frame=${waited.frame ?? ''} waited=${waited.waitedMs}ms`);

// frames() 标注
const frames = await page.frames();
const oopifFrame = frames.find((f) => f.parentId !== '');
check(
  'OP-07',
  'frames() 标出 OOPIF 且 operable=true',
  oopifFrame !== undefined && oopifFrame.oopif === true && oopifFrame.operable === true,
  JSON.stringify(oopifFrame && { sameOrigin: oopifFrame.sameOrigin, oopif: oopifFrame.oopif, operable: oopifFrame.operable }),
);

// 主文档元素仍正常
const outerBtn = snap.nodes.find((n) => n.name === 'Outer button');
let outerOk = false;
try {
  await page.act(outerBtn.ref, 'click');
  outerOk = true;
} catch {
  outerOk = false;
}
check('OP-08', '主文档元素不受影响', outerOk, `ref=${outerBtn?.ref}`);

// 导航后 ref 作废（frame session 清理）
await page.navigate(`http://127.0.0.1:${port}/`);
let staleCode = '';
try {
  await page.act(innerBtn.ref, 'click');
} catch (e) {
  staleCode = e.code;
}
check('OP-09', '导航后旧 ref → STALE_REF', staleCode === 'STALE_REF', staleCode);

const afterNav = await page.snapshot({ maxNodes: 400 });
check('OP-10', '导航后 OOPIF 重新附着', afterNav.oopifFrames === 1, `oopif=${afterNav.oopifFrames} nodes=${afterNav.nodeCount}`);

log(`\nOOPIF 冒烟结果：${pass}/${pass + fail} 通过`);
client.close();
server.close();
try {
  process.kill(launched.pid, 'SIGKILL');
} catch {
  /* 已退出 */
}
process.exit(fail === 0 ? 0 : 1);