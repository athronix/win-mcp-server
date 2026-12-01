/**
 * CL-024 冒烟：嵌套 OOPIF + 文件上传 / 下载
 *
 * 三件事都在真实 headless Edge 上跑，全程本机、不联网：
 *  - 三层 iframe（主 → localhost → 127.0.0.1）验证嵌套附着与深层操作
 *  - 上传：默认目录放行 / 越界要 allowOutsideDefault / 非 file input 报错
 *  - 下载：落盘 + 事件完成 + 越界目录被拒 + 目录列表
 */
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { writeSync } from 'node:fs';
import { PowerShellBridge } from '../packages/core/dist/index.js';
import { browserCapabilities } from '../packages/servers/dist/browser/capabilities.js';

const log = (m) => writeSync(1, `${m}\n`);
let pass = 0;
let fail = 0;
const check = (id, label, ok, detail = '') => {
  if (ok) pass += 1;
  else fail += 1;
  log(`${ok ? 'PASS' : 'FAIL'} ${id} ${label}${detail ? ` :: ${detail}` : ''}`);
};

const PAGE = `<!doctype html><html><body>
<h1>Host</h1>
<input id=f type=file aria-label="pick" multiple>
<button id=btn>not a file input</button>
<input aria-label="cover"><div id=veil style="display:none"></div>
<a id=dl href="/sample.txt" download="sample.txt">download sample</a>
<button id=nodl>no download</button>
<iframe id=a src="http://localhost:PORT/lvl1"></iframe>
</body></html>`;

const LVL1 = `<!doctype html><html><body>
<button id=lvl1>lvl1 button</button>
<iframe id=b src="http://127.0.0.1:PORT/lvl2"></iframe>
</body></html>`;

const LVL2 = `<!doctype html><html><body>
<button id=lvl2>deep button</button>
<input type=file aria-label="deep pick">
</body></html>`;

const server = createServer((req, res) => {
  const port = server.address().port;
  if (req.url === '/sample.txt') {
    res.writeHead(200, { 'content-type': 'text/plain', 'content-disposition': 'attachment; filename="sample.txt"' });
    res.end('download payload\n');
    return;
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  const body = req.url === '/lvl1' ? LVL1 : req.url === '/lvl2' ? LVL2 : PAGE;
  res.end(body.replace(/PORT/g, String(port)));
});
await new Promise((r) => server.listen(0, '::', r));
const port = server.address().port;

// 默认目录内的文件（临时目录 = 默认允许）
const insideDir = mkdtempSync(path.join(tmpdir(), 'winmcp-in-'));
const insideFile = path.join(insideDir, 'inside.txt');
writeFileSync(insideFile, 'inside payload', 'utf8');

// 默认目录外的文件（系统目录）
const outsideFile = 'C:/Windows/win.ini';

const bridge = new PowerShellBridge({ onDiagnostic: () => undefined });
const specs = browserCapabilities(bridge);
const handlerOf = (id) => {
  const spec = specs.find((item) => item.id === id);
  if (spec?.handler === undefined) throw new Error(`缺少能力 ${id}`);
  return spec.handler;
};
const ctx = (risk) => ({ traceId: `smoke-${Date.now()}`, risk });

const cleanup = [];
try {
  // ---------- 起浏览器并导航 ----------
  const launch = await handlerOf('browser.cdp.launch')({ startUrl: 'about:blank', headless: true }, ctx('L2'));
  check('BF-01', '浏览器启动（独立 profile + headless）', launch.data?.port > 0, `port=${String(launch.data?.port)}`);

  await handlerOf('browser.cdp.navigate')({ url: `http://127.0.0.1:${port}/` }, ctx('L2'));

  // ---------- 嵌套 OOPIF ----------
  const frames = await handlerOf('browser.cdp.frames')({}, ctx('L0'));
  const list = frames.data.frames;
  const oopifs = list.filter((f) => f.oopif);
  const nested = oopifs.some((f) => oopifs.some((p) => p.frameId === f.parentId));
  check('BF-02', '两层跨站 iframe 都附着（嵌套）', oopifs.length === 2, `oopif=${oopifs.length}`);
  check('BF-03', '嵌套父子关系正确（第二层挂在第一层下）', nested, oopifs.map((f) => `${f.frameId.slice(0, 6)}<${f.parentId.slice(0, 6)}`).join(' '));

  const snap = await handlerOf('browser.cdp.snapshot')({ maxNodes: 500 }, ctx('L1'));
  const deep = snap.data.nodes.find((n) => n.name === 'deep button');
  check('BF-04', '第二层 iframe 的元素进入快照', deep !== undefined, `frame=${String(deep?.frame)}`);

  let deepClick = '';
  if (deep !== undefined) {
    try {
      const out = await handlerOf('browser.cdp.act')({ ref: deep.ref, action: 'click' }, ctx('L2'));
      deepClick = String(out.data.via);
    } catch (e) {
      deepClick = `${e.toolError?.code ?? e.code}: ${String(e.message).slice(0, 60)}`;
    }
  }
  check('BF-05', '第二层 iframe 内元素可点击', deepClick === 'element.click', deepClick);

  // ---------- 上传 ----------
  const fileInput = snap.data.nodes.find((n) => n.role === 'textbox' && (n.name === 'pick' || n.name.includes('pick')));
  const insideUpload = await handlerOf('browser.cdp.upload')(
    { ref: fileInput.ref, files: [insideFile] },
    ctx('L2'),
  );
  check(
    'BF-06',
    '默认目录内的文件可上传（无需额外确认）',
    insideUpload.data.count === 1 && insideUpload.data.names.includes('inside.txt'),
    `count=${insideUpload.data.count} names=${insideUpload.data.names.join(',')}`,
  );

  let outsideCode = '';
  try {
    await handlerOf('browser.cdp.upload')({ ref: fileInput.ref, files: [outsideFile] }, ctx('L2'));
  } catch (e) {
    outsideCode = e.toolError?.code ?? e.code ?? '';
  }
  check('BF-07', '默认目录之外的文件被拒（POLICY_DENIED）', outsideCode === 'POLICY_DENIED', outsideCode);

  let outsideAllowed = false;
  let outsideDetail = '';
  if (existsSync(outsideFile)) {
    try {
      const out = await handlerOf('browser.cdp.upload')(
        { ref: fileInput.ref, files: [outsideFile], allowOutsideDefault: true },
        ctx('L2'),
      );
      outsideAllowed = out.data.count >= 1;
      outsideDetail = `count=${out.data.count} names=${out.data.names.join(',')}`;
    } catch (e) {
      outsideDetail = `${e.toolError?.code ?? e.code}: ${String(e.message).slice(0, 80)}`;
    }
  }
  check('BF-08', '带 allowOutsideDefault 后可上传越界文件', outsideAllowed, outsideDetail || 'win.ini 不存在，跳过');

  const btn = snap.data.nodes.find((n) => n.name === 'not a file input');
  let notInputCode = '';
  try {
    await handlerOf('browser.cdp.upload')({ ref: btn.ref, files: [insideFile] }, ctx('L2'));
  } catch (e) {
    notInputCode = e.toolError?.code ?? e.code ?? '';
  }
  check('BF-09', '对非 file input 上传 → INVALID_PARAMS', notInputCode === 'INVALID_PARAMS', notInputCode);

  // ---------- 下载 ----------
  const dl = snap.data.nodes.find((n) => n.role === 'link');
  log(`  下载链接 ref=${String(dl?.ref)} role=${String(dl?.role)} name=${String(dl?.name)}`);
  const downloadOut = await handlerOf('browser.cdp.download')({ ref: dl.ref, timeoutMs: 20_000 }, ctx('L2'));
  const dlData = downloadOut.data;
  check('BF-10', '下载开始并被确认完成', dlData.started === true && dlData.timedOut === false, `started=${dlData.started} timedOut=${dlData.timedOut}`);
  const completed = dlData.files.find((f) => f.state === 'completed');
  check(
    'BF-11',
    '文件真的落到默认下载目录',
    completed !== undefined && completed.size > 0,
    completed ? `${completed.path} (${completed.size}B)` : `files=${JSON.stringify(dlData.files)}`,
  );
  if (completed !== undefined) cleanup.push(completed.path);

  const listed = await handlerOf('browser.cdp.downloads')({ maxItems: 10 }, ctx('L0'));
  check(
    'BF-12',
    'downloads 能列到刚下载的文件',
    listed.data.items.some((item) => item.name.includes('sample')),
    `count=${listed.data.items.length}`,
  );

  let dirCode = '';
  try {
    await handlerOf('browser.cdp.download')({ ref: dl.ref, downloadPath: 'C:/Windows/Temp/winmcp-should-be-denied', timeoutMs: 3000 }, ctx('L2'));
  } catch (e) {
    dirCode = e.toolError?.code ?? e.code ?? '';
  }
  check('BF-13', '下载到默认目录之外被拒（POLICY_DENIED）', dirCode === 'POLICY_DENIED', dirCode);

  const nodl = snap.data.nodes.find((n) => n.name === 'no download');
  const noDownload = await handlerOf('browser.cdp.download')({ ref: nodl.ref, timeoutMs: 2000 }, ctx('L2'));
  check(
    'BF-14',
    '点了但不产生下载时 started=false（不谎报成功）',
    noDownload.data.started === false,
    `started=${noDownload.data.started} warnings=${String(noDownload.warnings?.[0] ?? '').slice(0, 40)}`,
  );

  if (existsSync(insideFile)) readFileSync(insideFile);
} finally {
  for (const file of cleanup) {
    try {
      rmSync(file, { force: true });
    } catch {
      /* ignore */
    }
  }
  try {
    rmSync(insideDir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
  // 关掉调试实例
  try {
    execFileSync('taskkill', ['/IM', 'msedge.exe', '/F'], { stdio: 'ignore' });
  } catch {
    /* ignore */
  }
  await bridge.stop();
}

log(`\n浏览器文件/嵌套冒烟结果：${pass}/${pass + fail} 通过`);
process.exit(fail === 0 ? 0 : 1);