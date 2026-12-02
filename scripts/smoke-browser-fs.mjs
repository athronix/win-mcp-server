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
<input aria-label="cover"><div id=veil style="display:none;position:fixed;inset:0;background:rgba(0,0,0,.3);z-index:99"></div>
<a id=dl href="/sample.txt" download="sample.txt">download sample</a>
<button id=nodl>no download</button>
<iframe id=a src="http://localhost:PORT/lvl1" style="display:block;width:600px;height:400px;border:0"></iframe>
</body></html>`;

const LVL1 = `<!doctype html><html><body style="margin:0">
<div style="position:relative;z-index:20;height:60px">
  <button id=lvl1toggle>toggle veil</button>
  <button id=lvl1>lvl1 button</button>
</div>
<div style="position:absolute;left:0;top:80px;width:400px;height:200px">
  <iframe id=b src="http://127.0.0.1:PORT/lvl2" style="width:100%;height:100%;border:0"></iframe>
  <div id=lvl1veil style="display:none;position:absolute;left:0;top:0;right:0;bottom:0;background:rgba(0,0,0,.3);z-index:9"></div>
</div>
<script>
  document.getElementById('lvl1toggle').addEventListener('click', () => {
    const veil = document.getElementById('lvl1veil');
    veil.style.display = veil.style.display === 'block' ? 'none' : 'block';
  });
</script>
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
  if (req.url === '/fake.txt') {
    // 需要登录的下载链接：浏览器会把登录页原样存成文件，并且报"下载完成"
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'content-disposition': 'attachment; filename="fake.txt"',
    });
    res.end('<!doctype html><html><body><h1>请先登录</h1></body></html>');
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
  check('BF-07', '默认目录之外的文件被拒（FS_OUT_OF_SCOPE）', outsideCode === 'FS_OUT_OF_SCOPE', outsideCode);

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

  // ---------- CL-025：嵌套层的遮挡（宿主 iframe 在父 frame 的文档里） ----------
  const outerFrame = oopifs.find((f) => !oopifs.some((p) => p.frameId === f.parentId));
  const innerFrame = oopifs.find((f) => f.frameId !== outerFrame?.frameId);
  const outerId = String(outerFrame?.frameId ?? '').slice(0, 8);
  const innerId = String(innerFrame?.frameId ?? '').slice(0, 8);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // 在**第二层文档**里点亮浮层，盖住第三层 iframe（主文档完全看不到这层浮层）
  const snapA = await handlerOf('browser.cdp.snapshot')({ maxNodes: 500 }, ctx('L1'));
  const toggle = snapA.data.nodes.find((n) => n.name === 'toggle veil');
  let toggled = '';
  try {
    await handlerOf('browser.cdp.act')({ ref: toggle.ref, action: 'click' }, ctx('L2'));
    toggled = 'ok';
  } catch (e) {
    toggled = `${e.toolError?.code ?? e.code}: ${String(e.message).slice(0, 60)}`;
  }
  check('BF-15', '能在第二层文档里点亮浮层', toggled === 'ok', toggled);
  await sleep(200);

  const snapB = await handlerOf('browser.cdp.snapshot')({ maxNodes: 500 }, ctx('L1'));
  const deepCovered = snapB.data.nodes.find((n) => n.name === 'deep button');
  check(
    'BF-16',
    '父 frame 文档里的浮层盖住内层 iframe → 内层节点标 hostCovered（CL-024 的遗留）',
    deepCovered?.hostCovered === true && String(deepCovered?.hostCoveredBy ?? '').includes('lvl1veil'),
    `covered=${String(deepCovered?.hostCovered)} by=${String(deepCovered?.hostCoveredBy)} at=${String(deepCovered?.hostCoveredAt)}`,
  );
  check(
    'BF-17',
    'hostCoveredAt 指向内层 frame 自己（遮挡就发生在它身上）',
    String(deepCovered?.hostCoveredAt ?? '') === innerId,
    `at=${String(deepCovered?.hostCoveredAt)} 期望=${innerId}`,
  );

  let nestedDenied = '';
  try {
    await handlerOf('browser.cdp.act')({ ref: deepCovered.ref, action: 'click' }, ctx('L2'));
  } catch (e) {
    nestedDenied = e.toolError?.code ?? e.code ?? '';
  }
  check('BF-18', '嵌套层遮挡时 act → OCCLUDED', nestedDenied === 'OCCLUDED', nestedDenied);

  let nestedForced = '';
  try {
    const out = await handlerOf('browser.cdp.act')({ ref: deepCovered.ref, action: 'click', force: true }, ctx('L2'));
    nestedForced = String(out.data.via);
  } catch (e) {
    nestedForced = `${e.toolError?.code ?? e.code}: ${String(e.message).slice(0, 60)}`;
  }
  check('BF-19', '嵌套层 force=true 仍可跳过', nestedForced === 'element.click', nestedForced);

  // 关掉浮层恢复（ref 属于最近一次快照，snapA 的已经过期）
  const toggle2 = snapB.data.nodes.find((n) => n.name === 'toggle veil');
  await handlerOf('browser.cdp.act')({ ref: toggle2.ref, action: 'click' }, ctx('L2')).catch(() => undefined);
  await sleep(200);
  const snapC = await handlerOf('browser.cdp.snapshot')({ maxNodes: 500 }, ctx('L1'));
  const deepClear = snapC.data.nodes.find((n) => n.name === 'deep button');
  let clearClick = '';
  try {
    const out = await handlerOf('browser.cdp.act')({ ref: deepClear.ref, action: 'click' }, ctx('L2'));
    clearClick = String(out.data.via);
  } catch (e) {
    clearClick = `${e.toolError?.code ?? e.code}: ${String(e.message).slice(0, 60)}`;
  }
  check(
    'BF-20',
    '关掉浮层后恢复（节点不再带 hostCovered 且可点）',
    deepClear?.hostCovered === undefined && clearClick === 'element.click',
    `covered=${String(deepClear?.hostCovered)} click=${clearClick}`,
  );

  // ---------- 传递遮挡：主文档浮层盖住**外层** iframe，内层一并不可达 ----------
  await handlerOf('browser.cdp.eval')(
    { expression: "document.getElementById('veil').style.display='block'" },
    ctx('L3'),
  );
  await sleep(200);
  const snapD = await handlerOf('browser.cdp.snapshot')({ maxNodes: 500 }, ctx('L1'));
  const deepTransitive = snapD.data.nodes.find((n) => n.name === 'deep button');
  check(
    'BF-21',
    '主文档浮层盖住外层 iframe → 内层节点也算遮挡',
    deepTransitive?.hostCovered === true,
    `covered=${String(deepTransitive?.hostCovered)} by=${String(deepTransitive?.hostCoveredBy)}`,
  );
  check(
    'BF-22',
    '传递遮挡的 hostCoveredAt 指向被盖的那一层（外层）',
    String(deepTransitive?.hostCoveredAt ?? '') === outerId,
    `at=${String(deepTransitive?.hostCoveredAt)} 期望=${outerId}`,
  );
  let transitiveMsg = '';
  try {
    await handlerOf('browser.cdp.act')({ ref: deepTransitive.ref, action: 'click' }, ctx('L2'));
  } catch (e) {
    transitiveMsg = `${e.toolError?.code ?? e.code}: ${String(e.message)}`;
  }
  check(
    'BF-23',
    '传递遮挡的错误信息说清"外层挡住了、内层不可达"',
    transitiveMsg.includes('OCCLUDED') && transitiveMsg.includes('嵌套'),
    transitiveMsg.slice(0, 100),
  );
  await handlerOf('browser.cdp.eval')(
    { expression: "document.getElementById('veil').style.display='none'" },
    ctx('L3'),
  );

  // ---------- CL-027：上传内容校验 ----------
  // 路径对了不代表文件对了：大小、可执行类、扩展名与文件头是否一致
  const snapE = await handlerOf('browser.cdp.snapshot')({ maxNodes: 500 }, ctx('L1'));
  const pick = snapE.data.nodes.find((n) => n.role === 'textbox' && String(n.name).includes('pick'));
  const bigFile = path.join(insideDir, 'big.bin');
  writeFileSync(bigFile, Buffer.alloc(64, 0x41));
  const exeFile = path.join(insideDir, 'tool.exe');
  writeFileSync(exeFile, Buffer.from('MZ\x90\x00payload', 'binary'));
  const fakeTxt = path.join(insideDir, 'notes.txt');
  writeFileSync(fakeTxt, Buffer.from('MZ\x90\x00i am not text', 'binary'));

  const uploadErr = async (args) => {
    try {
      await handlerOf('browser.cdp.upload')(args, ctx('L2'));
      return { code: 'OK', message: '' };
    } catch (e) {
      return { code: e.toolError?.code ?? e.code ?? '', message: String(e.toolError?.message ?? e.message) };
    }
  };

  const tooBig = await uploadErr({ ref: pick.ref, files: [bigFile], maxFileBytes: 32 });
  check(
    'BF-24',
    '超过单文件上限被拒（并提示可调 maxFileBytes）',
    tooBig.code === 'FS_TOO_LARGE' && tooBig.message.includes('过大'),
    tooBig.code,
  );

  const exeDenied = await uploadErr({ ref: pick.ref, files: [exeFile] });
  check(
    'BF-25',
    '可执行文件默认拒绝（提示 allowExecutable）',
    exeDenied.code === 'FS_TYPE_REJECTED' && exeDenied.message.includes('allowExecutable'),
    exeDenied.code,
  );

  let exeAllowed = '';
  try {
    const out = await handlerOf('browser.cdp.upload')(
      { ref: pick.ref, files: [exeFile], allowExecutable: true },
      ctx('L2'),
    );
    exeAllowed = `count=${out.data.count} kind=${String(out.data.files?.[0]?.kind ?? '')}`;
  } catch (e) {
    exeAllowed = `${e.toolError?.code ?? e.code}: ${String(e.message).slice(0, 60)}`;
  }
  check('BF-26', '带 allowExecutable 后可上传（并披露 kind=pe）', exeAllowed.includes('kind=pe'), exeAllowed);

  const disguised = await uploadErr({ ref: pick.ref, files: [fakeTxt] });
  check(
    'BF-27',
    '改了扩展名的可执行文件按内容拦下',
    disguised.code === 'FS_TYPE_REJECTED' && disguised.message.includes('扩展名不符'),
    disguised.code,
  );

  const whitelist = await uploadErr({ ref: pick.ref, files: [insideFile], allowedExtensions: ['png'] });
  check(
    'BF-28',
    'allowedExtensions 白名单之外被拒',
    whitelist.code === 'FS_TYPE_REJECTED' && whitelist.message.includes('png'),
    whitelist.code,
  );

  // ---------- CL-036：eval 内容护栏 ----------
  // eval 本身是 L3，但 L3 只保证"人点了同意"，不保证他看清脚本要干什么
  const evalDenied = await (async () => {
    try {
      await handlerOf('browser.cdp.eval')({ expression: 'document.cookie' }, ctx('L3'));
      return 'NOT_BLOCKED';
    } catch (e) {
      return e.toolError?.code ?? e.code ?? 'UNKNOWN';
    }
  })();
  check('BF-31', 'eval 命中 cookie 被内容护栏拦下', evalDenied === 'POLICY_DENIED', evalDenied);

  let evalOk = '';
  try {
    const out = await handlerOf('browser.cdp.eval')({ expression: 'document.title' }, ctx('L3'));
    evalOk = typeof out.data === 'string' ? `title=${out.data.slice(0, 24)}` : JSON.stringify(out.data).slice(0, 40);
  } catch (e) {
    evalOk = `${e.toolError?.code ?? e.code}: ${String(e.message).slice(0, 60)}`;
  }
  check('BF-32', 'eval 普通抓取（读标题）放行', evalOk.startsWith('title='), evalOk);

  // ---------- CL-028：下到登录页要能看出来 ----------
  // /fake.txt 用 attachment 头把一段 HTML 当文件发下去 —— 这正是"要登录的下载链接"
  // 在浏览器里的表现：下载完成、有文件名、内容是登录页
  const loginPage = await handlerOf('browser.cdp.download')(
    { url: `http://127.0.0.1:${port}/fake.txt`, timeoutMs: 20_000 },
    ctx('L2'),
  );
  const loginFile = loginPage.data.files[0];
  check(
    'BF-29',
    '下到 HTML（登录页）时标 suspicious 并提示先登录',
    loginPage.data.suspicious === true && (loginPage.warnings ?? []).some((w) => String(w).includes('登录')),
    `suspicious=${String(loginPage.data.suspicious)} warnings=${JSON.stringify(loginPage.warnings ?? []).slice(0, 120)}`,
  );
  check('BF-30', '下载结果披露 kind=html', String(loginFile?.kind ?? '') === 'html', `kind=${String(loginFile?.kind)}`);
  if (loginFile?.path) cleanup.push(loginFile.path);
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