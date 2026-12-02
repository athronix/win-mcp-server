import { z } from 'zod';
import { ToolFailure, type CapabilitySpec, type PowerShellBridge } from '@win-mcp/core';
import { CdpError } from './cdp.js';
import { guard, toToolError } from '../shared/errors.js';
import {
  DEFAULT_MAX_UPLOAD_BYTES,
  MAX_UPLOAD_BYTES_LIMIT,
  assessDownloads,
  defaultDownloadDir,
  evaluateUploadPaths,
  isInsideDefaults,
  normalize,
} from './fs.js';
import { CdpRuntime } from './runtime.js';
import { describeEvalRejection, inspectEvalScript } from './eval-guard.js';

/** eval 返回值上限：再大客户端也消化不了，且容易把凭据整段带出来 */
const MAX_EVAL_RESPONSE = 8192;

function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function num(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/**
 * win-browser：书签读写（直接操作 Bookmarks JSON）+ 打开 URL + CDP 通道
 *
 * CDP 通道是 Chromium/Electron 的正解：UIA 拿不到的语义树，DOM 一定有。
 * 默认启动**独立 profile**（%LOCALAPPDATA%\win-mcp\browser-profile），不碰用户日常登录态。
 */
export function browserCapabilities(bridge: PowerShellBridge): CapabilitySpec[] {
  const call = <T>(fn: string, args: Record<string, unknown> = {}, timeoutMs?: number): Promise<T> =>
    bridge.call<T>('module', { module: 'browser', function: fn, args }, timeoutMs !== undefined ? { timeoutMs } : {});

  const cdp = new CdpRuntime();

  return [
    {
      id: 'browser.profile.list',
      name: '浏览器配置文件',
      description:
        '列出本机 Chrome / Edge 的用户配置文件及其 Bookmarks 文件路径（只读 L0）。其它浏览器（Firefox 等）不支持。',
      risk: 'L0',
      idempotent: true,
      inputSchema: {},
      async handler() {
        return { data: await call('Get-BrowserProfiles') };
      },
    },
    {
      id: 'browser.bookmark.list',
      name: '书签列表',
      description:
        '读取指定配置的书签（书签栏/其它/移动端同步），返回扁平列表（id/名称/URL/所在文件夹），支持模糊过滤（只读 L0）。',
      risk: 'L0',
      idempotent: true,
      timeoutMs: 30_000,
      inputSchema: {
        profilePath: z.string().min(3).describe('配置目录绝对路径（来自 browser.profile.list）'),
        filter: z.string().optional().describe('按名称或 URL 模糊过滤'),
        maxItems: z.number().int().min(1).max(2000).optional().describe('最多返回条数，默认 500'),
      },
      async handler(params) {
        return {
          data: await call('Get-Bookmarks', {
            ProfilePath: str(params.profilePath),
            Filter: str(params.filter),
            MaxItems: num(params.maxItems, 500),
          }),
        };
      },
    },
    {
      id: 'browser.bookmark.add',
      name: '添加书签',
      description:
        '向书签栏添加一个书签（L2，需审批；写入前自动备份到 %LOCALAPPDATA%\\win-mcp\\backups）。必须先关闭浏览器，否则浏览器退出时会覆盖该文件。',
      risk: 'L2',
      destructive: true,
      snapshot: 'before',
      timeoutMs: 30_000,
      inputSchema: {
        profilePath: z.string().min(3).describe('配置目录绝对路径'),
        name: z.string().min(1).describe('书签名称'),
        url: z.string().url().describe('书签 URL（需含协议）'),
      },
      async handler(params) {
        const result = await call<{ backupPath?: string }>('Add-Bookmark', {
          ProfilePath: str(params.profilePath),
          Name: str(params.name),
          Url: str(params.url),
        });
        return {
          data: result,
          ...(result.backupPath !== undefined ? { warnings: [`原文件已备份：${result.backupPath}`] } : {}),
        };
      },
    },
    {
      id: 'browser.bookmark.delete',
      name: '删除书签',
      description:
        '按 id 或 url 删除书签（L2，需审批；写入前自动备份）。两者都传时任一命中即删除，返回删除数量。',
      risk: 'L2',
      destructive: true,
      snapshot: 'before',
      timeoutMs: 30_000,
      inputSchema: {
        profilePath: z.string().min(3).describe('配置目录绝对路径'),
        id: z.string().optional().describe('书签 id'),
        url: z.string().optional().describe('书签 URL'),
      },
      async handler(params) {
        return {
          data: await call('Remove-Bookmark', {
            ProfilePath: str(params.profilePath),
            Id: str(params.id),
            Url: str(params.url),
          }),
        };
      },
    },
    {
      id: 'browser.url.open',
      name: '打开网页',
      description: '用默认浏览器打开 http/https URL（L1）。会新开标签页，不改变现有书签。',
      risk: 'L1',
      inputSchema: {
        url: z.string().url().describe('http/https URL'),
      },
      async handler(params) {
        return { data: await call('Open-Url', { Url: str(params.url) }) };
      },
    },
    // ---------------- CL-012: CDP 通道 ----------------
    {
      id: 'browser.cdp.status',
      name: 'CDP 连接状态',
      description:
        '查询调试实例是否在线、浏览器版本、可操作 target 列表与当前是否已附着页面（只读 L0）。' +
        '返回 hint 说明下一步该做什么。',
      risk: 'L0',
      idempotent: true,
      timeoutMs: 20_000,
      inputSchema: {},
      async handler() {
        return { data: await guard(cdp.status()) };
      },
    },
    {
      id: 'browser.cdp.launch',
      name: '启动调试浏览器',
      description:
        '用独立 profile 启动 Edge/Chrome 并开放 CDP（L2 需审批）。端口由系统分配后从 DevToolsActivePort 读回，避免端口冲突。' +
        '独立 profile 意味着没有你的登录态与扩展；要用日常 profile 需先彻底退出浏览器，再用 attach 方式（本版本未提供，属已知边界）。',
      risk: 'L2',
      destructive: true,
      timeoutMs: 60_000,
      inputSchema: {
        startUrl: z.string().optional().describe('启动后打开的地址，默认 about:blank'),
        headless: z.boolean().optional().describe('是否无头启动，默认 false（有头便于用户观察）'),
        userDataDir: z.string().optional().describe('自定义 profile 目录，默认 %LOCALAPPDATA%\\win-mcp\\browser-profile'),
      },
      async handler(params) {
        return {
          data: await guard(
            cdp.launch({
              ...(typeof params.startUrl === 'string' ? { startUrl: params.startUrl } : {}),
              headless: params.headless === true,
              ...(typeof params.userDataDir === 'string' ? { userDataDir: params.userDataDir } : {}),
            }),
          ),
        };
      },
    },
    {
      id: 'browser.cdp.attach',
      name: '附着到已有调试端口',
      description:
        '连接到用户自己启动的调试实例（--remote-debugging-port），从而复用真实登录态与本机 profile（L1）。' +
        '前提：日常浏览器必须**先彻底退出**——已有实例在跑时新进程会忽略调试参数。' +
        '失败返回 PROVIDER_UNAVAILABLE 并给出排查提示。',
      risk: 'L1',
      timeoutMs: 20_000,
      inputSchema: {
        port: z.number().int().min(1).max(65535).describe('浏览器已开放的 DevTools 端口，如 9222'),
      },
      async handler(params) {
        return { data: await guard(cdp.attach(Number(params.port ?? 0))) };
      },
    },
    {
      id: 'browser.cdp.navigate',
      name: '导航',
      description:
        '让当前页面导航到指定 URL 并等待 load（L2 需审批）。load 超时不等于失败：SPA 可能仍在加载，' +
        '应接着 snapshot 观察实际状态，不要盲目重试导航。',
      risk: 'L2',
      destructive: true,
      timeoutMs: 60_000,
      inputSchema: {
        url: z.string().describe('目标地址（http/https 或 about:blank）'),
      },
      async handler(params) {
        const url = str(params.url);
        const page = await guard(cdp.ensure());
        return { data: await guard(page.navigate(url)) };
      },
    },
    {
      id: 'browser.cdp.snapshot',
      name: 'DOM 语义快照',
      description:
        '把当前页面折叠成带 ref 的语义节点列表（role/name/value/states/actions/bounds）。ref 形如 @b3:e12，' +
        '只在本次快照内有效；导航或 DOM 重建后必须重新快照。只读 L1。' +
        '同源 iframe 内联展开；**跨站 iframe（OOPIF）也会合并进来**，其节点带 frame 字段（短 id），' +
        'ref 可直接用于 act。跨 frame 的 depth 不成树，按 frame 分组看；oopifFrames 是合并成功的个数，' +
        'blockedFrames 是真正操作不了的（附着/求值失败）。' +
        'iframe 被浮层盖住的节点带 hostCovered + hostCoveredBy；嵌套 iframe 里是外层被盖时，' +
        'hostCoveredAt 指出被盖的是哪一层（点不到，先去关那一层的浮层）。',
      risk: 'L1',
      idempotent: true,
      timeoutMs: 30_000,
      inputSchema: {
        maxNodes: z.number().int().min(20).max(3000).optional().describe('最多节点数，默认 600'),
        maxDepth: z.number().int().min(1).max(40).optional().describe('最大语义深度，默认 12'),
      },
      async handler(params) {
        const page = await guard(cdp.ensure());
        return {
          data: await guard(
            page.snapshot({
              ...(typeof params.maxNodes === 'number' ? { maxNodes: params.maxNodes } : {}),
              ...(typeof params.maxDepth === 'number' ? { maxDepth: params.maxDepth } : {}),
            }),
          ),
        };
      },
    },
    {
      id: 'browser.cdp.act',
      name: '按 ref 操作页面元素',
      description:
        '对快照 ref 执行 click/setValue/focus/scrollIntoView/getText/selectOption/submit（L2 需审批）。' +
        'expect 是动作前的字面断言（≤16 条）：页面已变就 fail 而不是照着旧 ref 乱点。' +
        '结果带 via 说明用了哪条路径（element.click / value-setter ...），frame 说明元素在哪个跨站 iframe 里（空=主文档）。' +
        '**遮挡检测的边界**：elementFromPoint 只在元素所属文档内判定，主文档的浮层盖住整个 iframe 时检测不到——' +
        '那种情况表现为点击"成功"但页面无反应，需要先 snapshot 看遮挡元素。',
      risk: 'L2',
      destructive: true,
      timeoutMs: 40_000,
      inputSchema: {
        ref: z.string().describe('元素 ref（@b<snapshot>:e<N>）'),
        action: z.enum(['click', 'setValue', 'focus', 'scrollIntoView', 'getText', 'selectOption', 'submit']).describe('动作'),
        text: z.string().optional().describe('setValue/selectOption 的值'),
        force: z
          .boolean()
          .optional()
          .describe('跳过动作前置检查（隐藏/禁用/被遮挡）。默认 false：检查不通过就报错，不谎报成功'),
        expect: z
          .array(
            z.object({
              ref: z.string().describe('断言的元素 ref'),
              exists: z.boolean().optional(),
              text: z.string().optional(),
              value: z.string().optional(),
              checked: z.boolean().optional(),
              attribute: z.object({ name: z.string(), value: z.string() }).optional(),
            }),
          )
          .max(16)
          .optional()
          .describe('动作前的字面断言，任何一条不满足即失败'),
      },
      async handler(params) {
        const page = await guard(cdp.ensure());
        const expect = Array.isArray(params.expect) ? (params.expect as never[]) : undefined;
        return {
          data: await guard(
            page.act(str(params.ref), str(params.action) as never, {
              text: str(params.text),
              ...(expect !== undefined ? { expect } : {}),
              ...(params.force === true ? { force: true } : {}),
            }),
          ),
        };
      },
    },
    {
      id: 'browser.cdp.frames',
      name: 'frame 列表',
      description:
        '列出页面 frame 树（frameId/父 id/url/是否同源/是否 OOPIF/是否可操作），只读 L0。' +
        'operable 才是关键：主文档、同源内联 iframe、已附着的跨站 iframe 都能用 ref 操作；operable=false 是真正的盲区。',
      risk: 'L0',
      idempotent: true,
      timeoutMs: 20_000,
      inputSchema: {},
      async handler() {
        const page = await guard(cdp.ensure());
        const frames = await guard(page.frames());
        return {
          data: { frames, count: frames.length, blocked: frames.filter((item) => !item.sameOrigin && item.parentId !== '').length },
        };
      },
    },
    {
      id: 'browser.cdp.batch',
      name: '批量动作',
      description:
        '一次调用按顺序执行多步（≤20 步），减少往返（L2 需审批）。step 支持 act / wait / navigate / snapshot；' +
        'stopOnError 默认 true（首步失败即停，照 BrowserSkill `bsk_plan` 的语义）。' +
        '不是事务：已完成的前几步不会回滚；每步结果单独返回，失败的那步带原因。',
      risk: 'L2',
      destructive: true,
      timeoutMs: 180_000,
      inputSchema: {
        steps: z
          .array(
            z.discriminatedUnion('kind', [
              z.object({
                kind: z.literal('act'),
                ref: z.string(),
                action: z.enum(['click', 'setValue', 'focus', 'scrollIntoView', 'getText', 'selectOption', 'submit']),
                text: z.string().optional(),
                force: z.boolean().optional(),
              }),
              z.object({
                kind: z.literal('wait'),
                selector: z.string().optional(),
                text: z.string().optional(),
                urlContains: z.string().optional(),
                timeoutMs: z.number().int().min(200).max(30000).optional(),
              }),
              z.object({ kind: z.literal('navigate'), url: z.string() }),
              z.object({ kind: z.literal('snapshot'), maxNodes: z.number().int().min(20).max(1500).optional() }),
            ]),
          )
          .min(1)
          .max(20)
          .describe('按顺序执行的步骤'),
        stopOnError: z.boolean().optional().describe('首步失败即停，默认 true'),
      },
      async handler(params) {
        const page = await guard(cdp.ensure());
        const steps = Array.isArray(params.steps) ? (params.steps as Record<string, unknown>[]) : [];
        const stopOnError = params.stopOnError !== false;

        const results: Record<string, unknown>[] = [];
        let stopped = false;

        for (let index = 0; index < steps.length; index += 1) {
          const step = steps[index]!;
          const kind = String(step['kind'] ?? '');
          try {
            if (kind === 'act') {
              const outcome = await page.act(String(step['ref'] ?? ''), String(step['action'] ?? '') as never, {
                text: str(step['text']),
                ...(step['force'] === true ? { force: true } : {}),
              });
              results.push({ index, kind, ok: true, via: outcome['via'] });
            } else if (kind === 'wait') {
              const waited = await page.wait({
                ...(typeof step['selector'] === 'string' ? { selector: step['selector'] } : {}),
                ...(typeof step['text'] === 'string' ? { text: step['text'] } : {}),
                ...(typeof step['urlContains'] === 'string' ? { urlContains: step['urlContains'] } : {}),
                ...(typeof step['timeoutMs'] === 'number' ? { timeoutMs: step['timeoutMs'] } : {}),
              });
              if (!waited.matched) {
                throw new CdpError('TIMEOUT', `第 ${index} 步等待超时（${waited.waitedMs}ms）`);
              }
              results.push({ index, kind, ok: true, waitedMs: waited.waitedMs });
            } else if (kind === 'navigate') {
              const nav = await page.navigate(String(step['url'] ?? ''));
              results.push({ index, kind, ok: true, url: nav.url });
            } else if (kind === 'snapshot') {
              const snap = await page.snapshot({
                ...(typeof step['maxNodes'] === 'number' ? { maxNodes: step['maxNodes'] } : {}),
              });
              results.push({ index, kind, ok: true, snapshotId: snap.snapshotId, nodeCount: snap.nodeCount });
            } else {
              throw new CdpError('INVALID_PARAMS', `第 ${index} 步 kind 未知：${kind}`);
            }
          } catch (error) {
            const mapped = toToolError(error);
            results.push({ index, kind, ok: false, code: mapped.code, message: mapped.message.slice(0, 300) });
            if (stopOnError) {
              stopped = true;
              break;
            }
          }
        }

        const failedCount = results.filter((item) => item['ok'] === false).length;
        return {
          data: {
            total: steps.length,
            executed: results.length,
            failed: failedCount,
            stopped,
            results,
            note: '批量不是事务：已完成的步骤不会回滚；ref 属于各自快照，导航后必须重新快照',
          },
          effectState: failedCount === 0 ? 'committed' : 'unknown',
          ...(failedCount > 0 ? { warnings: ['批量中有失败步骤，效果可能部分生效（effectState=unknown），不要盲目整体重放'] } : {}),
        };
      },
    },
    {
      id: 'browser.cdp.upload',
      name: '上传文件到 file input',
      description:
        '把本地文件塞进页面上的 `<input type=file>`（L2 需审批）。ref 必须来自当前快照，且指向 file input 本身。' +
        '允许任意绝对路径，但**默认目录之外**（用户目录 / 临时目录）需要 `allowOutsideDefault: true` 显式确认——' +
        '这是为了防止模型自作主张读用户没提到的位置，不是沙箱。' +
        '内容也做校检：单文件默认上限 50 MiB、单次合计 200 MiB；**可执行/脚本类**（.exe/.bat/.ps1/.lnk 等）' +
        '以及"改了扩展名的可执行文件"（文件头是 MZ 却是 .txt）默认拒绝，需要 `allowExecutable: true`；' +
        '还可用 `allowedExtensions` 限定本次只收哪几种（如只收 png/jpg）。' +
        '文件名含双向控制符（U+202E 这类，能把 .exe 显示成 .pdf）直接拒绝；' +
        '压缩包/Office 文档会扫中央目录：内含可执行文件或 VBA 宏只告警不阻断（可能需要人工确认）。' +
        '设置成功后会回读 `input.files` 确认，被页面 onchange 清空的情况会如实反映。',
      risk: 'L2',
      destructive: true,
      timeoutMs: 60_000,
      inputSchema: {
        ref: z.string().describe('file input 的 ref（@b<snapshot>:e<N>）'),
        files: z.array(z.string().min(1)).min(1).max(10).describe('绝对路径列表（支持 multiple 的 input）'),
        allowOutsideDefault: z
          .boolean()
          .optional()
          .describe('允许上传默认目录（用户目录/临时目录）之外的文件；默认 false'),
        allowExecutable: z
          .boolean()
          .optional()
          .describe('允许上传可执行/脚本类文件（.exe/.bat/.ps1/.lnk…，或内容是 PE 的可执行文件）；默认 false'),
        maxFileBytes: z
          .number()
          .int()
          .min(1)
          .max(MAX_UPLOAD_BYTES_LIMIT)
          .optional()
          .describe(`单文件大小上限，默认 ${DEFAULT_MAX_UPLOAD_BYTES}（50 MiB）`),
        allowedExtensions: z
          .array(z.string().min(1))
          .max(20)
          .optional()
          .describe('本次只允许这些扩展名（不含点，如 ["png","jpg"]）；省略 = 不限'),
      },
      async handler(params) {
        const files = Array.isArray(params.files) ? (params.files as string[]) : [];
        const allowedExtensions = Array.isArray(params.allowedExtensions)
          ? (params.allowedExtensions as string[])
          : undefined;
        const checked = evaluateUploadPaths(files, {
          allowOutsideDefault: params.allowOutsideDefault === true,
          allowExecutable: params.allowExecutable === true,
          ...(params.maxFileBytes === undefined ? {} : { maxFileBytes: num(params.maxFileBytes, DEFAULT_MAX_UPLOAD_BYTES) }),
          ...(allowedExtensions === undefined ? {} : { allowedExtensions }),
        });
        if (!checked.ok) {
          throw new ToolFailure(checked.code, checked.message);
        }

        const page = await guard(cdp.ensure());
        const result = await guard(page.upload(str(params.ref), checked.files.map((item) => item.path)));

        if (result.count !== checked.files.length) {
          return {
            data: { ...result, requested: checked.files, totalBytes: checked.totalBytes },
            effectState: 'unknown' as const,
            warnings: [
              `设置后回读只看到 ${result.count}/${checked.files.length} 个文件——页面可能重置了 input，先 snapshot 确认状态`,
              ...checked.warnings,
            ],
          };
        }

        return {
          data: {
            ...result,
            requested: checked.files,
            totalBytes: checked.totalBytes,
            files: checked.files.map((item) => ({ name: item.name, size: item.size, kind: item.kind })),
          },
          effectState: 'committed' as const,
          ...(checked.warnings.length > 0 ? { warnings: checked.warnings } : {}),
        };
      },
    },
    {
      id: 'browser.cdp.download',
      name: '触发并等待下载',
      description:
        '点击页面元素（或导航到下载地址）并等待下载完成（L2 需审批）。' +
        '默认落到 `%LOCALAPPDATA%\\win-mcp\\downloads`；传 downloadPath 可改，但默认目录之外需要 `allowOutsideDefault: true`。' +
        '超时不等于失败：返回 timedOut=true 与已收到字节数，文件可能还在下载。' +
        '`started=false` 表示这段时间内根本没有产生下载（多半是点错了元素）。' +
        '**会检查下载到的内容**：如果文件头是 HTML 而不是目标格式（典型：需要登录的链接把登录页存成了文件），' +
        '返回 suspicious=true 并告警——先在同一浏览器里登录再重试；0 字节与下载被取消也会单独说明。',
      risk: 'L2',
      destructive: true,
      timeoutMs: 660_000,
      inputSchema: {
        ref: z.string().optional().describe('触发下载的元素 ref（通常是下载按钮/链接）'),
        url: z.string().optional().describe('直接导航到下载地址（best-effort，部分场景不会触发下载）'),
        downloadPath: z.string().optional().describe('下载目录（绝对路径），默认 %LOCALAPPDATA%\\win-mcp\\downloads'),
        allowOutsideDefault: z.boolean().optional().describe('允许下载到默认目录之外；默认 false'),
        timeoutMs: z.number().int().min(1000).max(600000).optional().describe('等待下载完成的上限，默认 60000'),
      },
      async handler(params) {
        const defaultDir = defaultDownloadDir();
        const requestedDir = typeof params.downloadPath === 'string' && params.downloadPath.trim().length > 0
          ? params.downloadPath
          : defaultDir;

        if (!isInsideDefaults(requestedDir, [defaultDir]) && params.allowOutsideDefault !== true) {
          throw new ToolFailure(
            'POLICY_DENIED',
            `下载目录在默认位置之外：${normalize(requestedDir)}\n默认目录：${defaultDir}\n` +
              '确认要往这里写文件，请带 allowOutsideDefault: true 重试。',
          );
        }

        const ref = str(params.ref);
        const url = str(params.url);
        if (ref.length === 0 && url.length === 0) {
          throw new ToolFailure('INVALID_PARAMS', 'ref 与 url 至少要给一个');
        }

        const page = await guard(cdp.ensure());
        const result = await guard(
          cdp.download({
            downloadPath: requestedDir,
            timeoutMs: num(params.timeoutMs, 60_000),
            trigger: async () => {
              if (ref.length > 0) {
                await page.act(ref, 'click');
                return;
              }
              await page.navigate(url, 15_000);
            },
          }),
        );

        const assessed = assessDownloads(result.files);
        const warnings: string[] = [...assessed.warnings];
        if (!result.started) {
          warnings.push('这段时间内没有产生任何下载——先确认点的是不是下载按钮（snapshot 看一眼）');
        } else if (result.timedOut) {
          warnings.push('超时，文件可能还在下载；稍后用 browser.cdp.downloads 再查');
        }

        return {
          data: { ...result, files: assessed.files, suspicious: assessed.suspicious },
          effectState: result.files.some((item) => item.state === 'completed') ? ('committed' as const) : ('unknown' as const),
          ...(warnings.length > 0 ? { warnings } : {}),
        };
      },
    },
    {
      id: 'browser.cdp.downloads',
      name: '下载目录列表',
      description:
        '列出下载目录里的文件（按修改时间倒序），只读 L0。默认目录 `%LOCALAPPDATA%\\win-mcp\\downloads`；' +
        '列默认目录之外的位置需要 `allowOutsideDefault: true`（目录结构本身也算信息）。',
      risk: 'L0',
      idempotent: true,
      timeoutMs: 20_000,
      inputSchema: {
        path: z.string().optional().describe('目录绝对路径，默认 %LOCALAPPDATA%\\win-mcp\\downloads'),
        allowOutsideDefault: z.boolean().optional().describe('允许列默认目录之外的路径；默认 false'),
        maxItems: z.number().int().min(1).max(200).optional().describe('最多条数，默认 50'),
      },
      async handler(params) {
        const defaultDir = defaultDownloadDir();
        const requested = typeof params.path === 'string' && params.path.trim().length > 0 ? params.path : defaultDir;
        if (!isInsideDefaults(requested, [defaultDir]) && params.allowOutsideDefault !== true) {
          throw new ToolFailure(
            'POLICY_DENIED',
            `目录在默认位置之外：${normalize(requested)}\n默认目录：${defaultDir}\n` +
              '确认要列这个位置，请带 allowOutsideDefault: true 重试。',
          );
        }
        return {
          data: {
            path: requested,
            defaultPath: defaultDir,
            items: cdp.listDownloads(requested, num(params.maxItems, 50)),
          },
        };
      },
    },
    {
      id: 'browser.cdp.wait',
      name: '等待页面条件',
      description:
        '在页面内等待条件成立（selector / 文本 / URL 片段），服务端阻塞到超时（L1）。' +
        '比调用方反复快照便宜得多：一次调用完成等待，并在命中后附带一份新快照（ref 可直接用）。' +
        '超时抛 TIMEOUT，不代表页面坏了，先快照看实际状态再决定是否重试。',
      risk: 'L1',
      timeoutMs: 70_000,
      inputSchema: {
        selector: z.string().optional().describe('CSS 选择器，如 #result 或 button[type=submit]'),
        text: z.string().optional().describe('页面 body 文本包含该字符串'),
        urlContains: z.string().optional().describe('location.href 包含该片段'),
        timeoutMs: z.number().int().min(200).max(60000).optional().describe('最长等待，默认 10000'),
        pollMs: z.number().int().min(100).max(2000).optional().describe('轮询间隔，默认 250'),
        withSnapshot: z.boolean().optional().describe('命中后是否附带新快照，默认 true'),
      },
      async handler(params) {
        const page = await guard(cdp.ensure());
        const result = await guard(
          page.wait({
            ...(typeof params.selector === 'string' ? { selector: params.selector } : {}),
            ...(typeof params.text === 'string' ? { text: params.text } : {}),
            ...(typeof params.urlContains === 'string' ? { urlContains: params.urlContains } : {}),
            ...(typeof params.timeoutMs === 'number' ? { timeoutMs: params.timeoutMs } : {}),
            ...(typeof params.pollMs === 'number' ? { pollMs: params.pollMs } : {}),
          }),
        );
        if (!result.matched) {
          throw new ToolFailure('TIMEOUT', `等待 ${result.waitedMs}ms 未满足条件；先 browser.cdp.snapshot 看实际状态`);
        }
        const withSnapshot = params.withSnapshot !== false;
        const data: Record<string, unknown> = { ...result };
        if (withSnapshot) {
          data['snapshot'] = await guard(page.snapshot({ maxNodes: 400 }));
        }
        return { data };
      },
    },
    {
      id: 'browser.cdp.screenshot',
      name: '页面截图',
      description: '截取当前视口为 PNG 存到 %TEMP%，返回路径与字节数（只读 L0）。',
      risk: 'L0',
      idempotent: true,
      timeoutMs: 30_000,
      inputSchema: {},
      async handler() {
        const page = await guard(cdp.ensure());
        return { data: await guard(page.screenshot()) };
      },
    },
    {
      id: 'browser.cdp.tabs',
      name: '标签页管理',
      description:
        '列出/切换/新建标签页（L1）。close 需要单独用 browser.cdp.tab.close（L2）。' +
        '切换后当前操作页随之改变，之前的 ref 全部失效。',
      risk: 'L1',
      timeoutMs: 30_000,
      inputSchema: {
        action: z.enum(['list', 'activate', 'open', 'attach']).describe('操作'),
        targetId: z.string().optional().describe('activate/attach 的目标 id'),
        url: z.string().optional().describe('open 的地址，默认 about:blank'),
      },
      async handler(params) {
        const action = str(params.action, 'list');
        if (action === 'list') {
          return { data: { action, targets: await guard(cdp.targets()) } };
        }
        if (action === 'activate') {
          await guard(cdp.activateTab(str(params.targetId)));
          return { data: { action, targetId: str(params.targetId), activated: true } };
        }
        if (action === 'open') {
          const opened = await guard(cdp.openTab(str(params.url, 'about:blank')));
          return { data: { action, ...opened } };
        }
        const page = await guard(cdp.attachTab(str(params.targetId)));
        return { data: { action: 'attach', targetId: page.targetId, url: page.url } };
      },
    },
    {
      id: 'browser.tab.close',
      name: '关闭标签页',
      description: '关闭指定标签页（L2 需审批）。关闭当前操作页后需要重新 attach 才能继续。',
      risk: 'L2',
      destructive: true,
      timeoutMs: 20_000,
      inputSchema: {
        targetId: z.string().describe('要关闭的 target id'),
      },
      async handler(params) {
        await guard(cdp.closeTab(str(params.targetId)));
        return { data: { closed: true, targetId: str(params.targetId) } };
      },
    },
    {
      id: 'browser.cdp.eval',
      name: '执行页面脚本',
      description:
        '在页面上下文执行任意 JS 并取回返回值（L3 强制人工审批）。这是最高危的浏览器能力：' +
        '脚本能读 cookie、发请求、改页面。仅供确有需要的场景，优先用 action 类能力。' +
        '**内容护栏**：命中敏感 API（cookie / localStorage / fetch / XHR / eval / import() / 剪贴板 / 批量读表单）' +
        '会被拒绝，需要显式 `allowSensitive: true` —— L3 只保证"人点了同意"，不保证他看清了脚本要干什么。' +
        '返回值超过 8KB 会截断并标 `truncated`。',
      risk: 'L3',
      destructive: true,
      timeoutMs: 40_000,
      inputSchema: {
        expression: z.string().min(1).describe('要执行的 JS 表达式（返回值需可序列化）'),
        allowSensitive: z
          .boolean()
          .optional()
          .describe('允许脚本使用 cookie/storage/网络等敏感 API；默认 false'),
      },
      async handler(params) {
        const expression = str(params.expression);
        const verdict = inspectEvalScript(expression, { allowSensitive: params.allowSensitive === true });
        if (!verdict.ok) {
          throw new ToolFailure('POLICY_DENIED', describeEvalRejection(verdict), { labels: verdict.labels });
        }
        const page = await guard(cdp.ensure());
        const raw = await guard(page.evaluate<unknown>(expression));
        const serialized = JSON.stringify(raw ?? null) ?? 'null';
        if (serialized.length > MAX_EVAL_RESPONSE) {
          return {
            data: {
              truncated: true,
              size: serialized.length,
              preview: `${serialized.slice(0, MAX_EVAL_RESPONSE)}…`,
              note: '返回值过大已截断；需要完整数据请让脚本自己过滤后再返回',
            },
          };
        }
        return { data: raw };
      },
    },
  ];
}