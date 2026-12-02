import { z } from 'zod';
import {
  DesktopControlGate,
  ToolFailure,
  createBridgeControlIo,
  createSpawnConsentRunner,
  createSpawnIndicator,
  collectUiaEvents,
  captureRecording,
  RecordingStore,
  remoteErrorToToolError,
  type CapabilitySpec,
  type PowerShellBridge,
} from '@win-mcp/core';
import { toToolError } from '../shared/errors.js';

function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function num(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function consentSeconds(): number {
  const raw = process.env['WIN_MCP_DESKTOP_CONSENT_SECONDS'];
  if (raw === undefined) return 10;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 60 ? parsed : 10;
}

/** 把桥的领域错误还原成带错误码的 ToolFailure（否则审批闸只能看到 INTERNAL） */
export function guard<T>(promise: Promise<T>): Promise<T> {
  return promise.catch((error: unknown) => {
    throw ToolFailure.from(remoteErrorToToolError(error));
  });
}

/**
 * win-desktop：截图、窗口、剪贴板 + UIA 语义树 + 受控输入 + 桌面门控
 *
 * 门控按 CursorTouch 的三档策略表判定；未登记的能力按 direct 处理（fail closed）。
 * 门控在 handler 内执行，因此只在审批通过后才征求桌面控制同意。
 */
export function desktopCapabilities(bridge: PowerShellBridge): CapabilitySpec[] {
  const call = <T>(fn: string, args: Record<string, unknown> = {}, timeoutMs?: number): Promise<T> =>
    bridge.call<T>('module', { module: 'desktop', function: fn, args }, timeoutMs !== undefined ? { timeoutMs } : {});

  const gate = new DesktopControlGate({
    io: createBridgeControlIo(bridge),
    consent: createSpawnConsentRunner(),
    indicator: createSpawnIndicator({
      onError: (message) => process.stderr.write(`[win-desktop][indicator] ${message}\n`),
    }),
    consentSeconds: consentSeconds(),
    onEvent: (event, detail) => {
      process.stderr.write(`[win-desktop][control] ${event} ${JSON.stringify(detail)}\n`);
    },
  });

  // 录制结果存在内存里：录制可能含敏感输入，落盘会把"临时录制"变成"永久留存"
  const recordings = new RecordingStore();

  return [
    {
      id: 'desktop.screen.capture',
      name: '截屏',
      description:
        '截取所有显示器（虚拟屏幕）并保存为 PNG 到 %TEMP%，返回文件路径与尺寸；maxWidth 可按宽度等比缩小（只读 L0）。',
      risk: 'L0',
      idempotent: true,
      timeoutMs: 30_000,
      inputSchema: {
        maxWidth: z.number().int().min(320).max(7680).optional().describe('按宽度等比缩放，省略则原尺寸'),
      },
      async handler(params) {
        return {
          data: await guard(call('Get-ScreenCapture', { MaxWidth: num(params.maxWidth, 0) })),
        };
      },
    },
    {
      id: 'desktop.window.list',
      name: '窗口列表',
      description: '列出可见且有标题的顶层窗口（句柄/标题/进程名），支持标题模糊过滤（只读 L0）。',
      risk: 'L0',
      idempotent: true,
      timeoutMs: 20_000,
      inputSchema: {
        filter: z.string().optional().describe('按窗口标题模糊过滤'),
        maxItems: z.number().int().min(1).max(500).optional().describe('最多返回条数，默认 100'),
      },
      async handler(params) {
        return {
          data: await guard(
            call('Get-WindowList', {
              Filter: str(params.filter),
              MaxItems: num(params.maxItems, 100),
            }),
          ),
        };
      },
    },
    {
      id: 'desktop.window.control',
      name: '窗口控制',
      description:
        '对指定窗口执行 minimize/maximize/restore/activate/close（L2，需审批）。handle 来自 desktop.window.list。',
      risk: 'L2',
      destructive: true,
      timeoutMs: 20_000,
      inputSchema: {
        handle: z.number().int().describe('窗口句柄（来自 desktop.window.list）'),
        action: z
          .enum(['minimize', 'maximize', 'restore', 'activate', 'close'])
          .describe('窗口操作'),
      },
      async handler(params) {
        return {
          data: await guard(
            call('Set-WindowState', {
              Handle: num(params.handle, 0),
              Action: str(params.action),
            }),
          ),
        };
      },
    },
    {
      id: 'desktop.clipboard.get',
      name: '读剪贴板',
      description: '读取剪贴板文本（只读 L0）。非文本内容返回空字符串。',
      risk: 'L0',
      idempotent: true,
      inputSchema: {},
      async handler() {
        return { data: await guard(call('Get-ClipboardContent')) };
      },
    },
    {
      id: 'desktop.clipboard.set',
      name: '写剪贴板',
      description: '写入剪贴板文本（L1，用户域可逆写）。会覆盖用户当前剪贴板内容。',
      risk: 'L1',
      inputSchema: {
        text: z.string().describe('要写入的文本（可为空字符串以清空）'),
      },
      async handler(params) {
        return { data: await guard(call('Set-ClipboardContent', { Text: str(params.text) })) };
      },
    },

    // ---------------- CL-011: UIA 语义树 / 受控输入 / 桌面门控 ----------------
    {
      id: 'desktop.ui.snapshot',
      name: 'UIA 语义树快照',
      description:
        '读取窗口的无障碍语义树（UIA），返回带 ref 的扁平节点列表（depth 表示层级）。ref 形如 @s3:e12，只在本次快照内有效。' +
        '这是桌面自动化的第一步：先快照 → 再按 ref 操作 → UI 变化后重新快照。只读 L0。',
      risk: 'L0',
      idempotent: true,
      timeoutMs: 30_000,
      inputSchema: {
        handle: z.number().int().optional().describe('窗口句柄，省略则取前台窗口'),
        maxDepth: z.number().int().min(1).max(20).optional().describe('最大深度，默认 8'),
        maxNodes: z.number().int().min(20).max(3000).optional().describe('最大节点数，默认 600'),
        includeOffscreen: z.boolean().optional().describe('是否包含屏幕外元素，默认 false'),
        filter: z.string().optional().describe('按元素名称过滤（保留路径上的容器）'),
      },
      async handler(params) {
        return {
          data: await guard(
            call('Get-UiTree', {
              Handle: num(params.handle, 0),
              MaxDepth: num(params.maxDepth, 8),
              MaxNodes: num(params.maxNodes, 600),
              IncludeOffscreen: bool(params.includeOffscreen, false),
              Filter: str(params.filter),
            }),
          ),
        };
      },
    },
    {
      id: 'desktop.ui.focused',
      name: '读取焦点元素',
      description:
        '读取当前键盘焦点元素（UIA `FocusedElement`）：role / name / automationId / 值 / 是否密码框 / 所属顶层窗口。只读 L1。' +
        '用途：确认"刚才那串输入到底落到了哪个控件"，以及在不快照整棵树的情况下拿到输入框内容。' +
        '值来自 ValuePattern，取不到时退回 TextPattern（上限 20000 字符，超出保留尾部）；' +
        '密码框恒返回空值（`isPassword=true`），不读明文。',
      risk: 'L1',
      idempotent: true,
      timeoutMs: 15_000,
      inputSchema: {
        maxChars: z.number().int().min(100).max(20000).optional().describe('值最多返回多少字符，默认 4000'),
      },
      async handler(params) {
        return {
          data: await guard(call('Get-UiFocusedText', { MaxChars: num(params.maxChars, 4000) })),
        };
      },
    },
    {
      id: 'desktop.ui.act',
      name: '按 ref 操作元素',
      description:
        '对快照里的 ref 执行 click/doubleClick/rightClick/setValue/focus/toggle/expand/collapse/select/scrollIntoView/getText。' +
        '优先用 UIA 控件模式（invoke/toggle/value 等），无模式时才回退鼠标。L2 需审批；受桌面门控约束。' +
        '返回 via 说明用了哪种路径，resolved 说明 ref 是活体命中还是重新识别。',
      risk: 'L2',
      destructive: true,
      timeoutMs: 30_000,
      inputSchema: {
        ref: z.string().describe('元素 ref（@s<snapshot>:e<N>，来自 desktop.ui.snapshot）'),
        action: z
          .enum([
            'click',
            'doubleClick',
            'rightClick',
            'setValue',
            'focus',
            'toggle',
            'expand',
            'collapse',
            'select',
            'scrollIntoView',
            'getText',
          ])
          .describe('操作类型'),
        text: z.string().optional().describe('setValue 时要写入的文本'),
        allowMouseFallback: z
          .boolean()
          .optional()
          .describe('无控件模式时是否允许回退到物理鼠标点击，默认 true；设为 false 则严格语义操作'),
      },
      async handler(params) {
        const args = { ref: str(params.ref), action: str(params.action) };
        const { result, probe } = await gate.run('desktop.ui.act', args, async () =>
          guard(
            call('Invoke-UiAction', {
              Ref: args.ref,
              Action: args.action,
              Text: str(params.text),
              AllowMouseFallback: bool(params.allowMouseFallback, true),
            }),
          ),
        );
        return {
          data: { ...(result as Record<string, unknown>), control: probe },
          warnings: probe.consent === 'timeout' ? ['同意倒计时无应答，已按策略自动放行'] : [],
        };
      },
    },
    {
      id: 'desktop.input.send',
      name: '键盘鼠标注入',
      description:
        '发送按键组合（press，如 Ctrl+Shift+Esc）、文本（type，Unicode 直送，不受输入法影响）、' +
        '鼠标点击/移动/滚轮/拖拽。L2 需审批；受桌面门控约束。' +
        '注意：坐标是物理像素（已按 DPI 感知校正）；press 的组合键受限，Win+L 等系统锁屏键会立即中断会话。',
      risk: 'L2',
      destructive: true,
      timeoutMs: 30_000,
      inputSchema: {
        action: z.enum(['press', 'type', 'click', 'move', 'scroll', 'drag']).describe('输入类型'),
        chord: z.string().optional().describe('press 的组合键，如 Ctrl+A / Alt+F4 / Ctrl+Shift+Esc'),
        text: z.string().optional().describe('type 要输入的文本'),
        x: z.number().int().optional().describe('屏幕 X 坐标（物理像素）'),
        y: z.number().int().optional().describe('屏幕 Y 坐标（物理像素）'),
        toX: z.number().int().optional().describe('drag 终点 X'),
        toY: z.number().int().optional().describe('drag 终点 Y'),
        button: z.enum(['left', 'right', 'middle']).optional().describe('鼠标键，默认 left'),
        count: z
          .number()
          .int()
          .min(1)
          .max(3)
          .optional()
          .describe('点击次数，默认 1（press 的重复次数走 repeat）'),
        repeat: z
          .number()
          .int()
          .min(1)
          .max(200)
          .optional()
          .describe('press 的重复次数，默认 1（用于「退格 N 次」这类删除段）'),
        delta: z.number().int().optional().describe('滚轮增量，正数向上，一格 120'),
      },
      async handler(params) {
        const args = { action: str(params.action) };
        const { result, probe } = await gate.run('desktop.input.send', args, async () =>
          guard(
            call('Send-UiInput', {
              Action: args.action,
              Chord: str(params.chord),
              Text: str(params.text),
              X: num(params.x, -1),
              Y: num(params.y, -1),
              ToX: num(params.toX, -1),
              ToY: num(params.toY, -1),
              Button: str(params.button, 'left'),
              // 同一个 Count 在 PS 侧有两种语义：click 是点击次数（1..3），
              // press 是重复次数（1..200）。按 action 分流，避免 200 次点击。
              Count: args.action === 'press' ? num(params.repeat, 1) : num(params.count, 1),
              Delta: num(params.delta, 0),
            }),
          ),
        );
        return {
          data: { ...(result as Record<string, unknown>), control: probe },
          warnings: probe.consent === 'timeout' ? ['同意倒计时无应答，已按策略自动放行'] : [],
        };
      },
    },
    {
      id: 'desktop.ui.batch',
      name: '批量桌面动作',
      description:
        '一次调用按顺序执行多步（≤20 步），减少往返（L2 需审批，受桌面门控约束）。' +
        'step 支持 act（按 ref 操作）/ input（键鼠）/ wait（等条件）/ snapshot；stopOnError 默认 true（首步失败即停）。' +
        '不是事务：已完成步骤不回滚；每步结果单独返回。语义动作仍走 UIA 控件模式优先、鼠标回退。',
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
                action: z.enum([
                  'click',
                  'doubleClick',
                  'rightClick',
                  'setValue',
                  'focus',
                  'toggle',
                  'expand',
                  'collapse',
                  'select',
                  'scrollIntoView',
                  'getText',
                ]),
                text: z.string().optional(),
              }),
              z.object({
                kind: z.literal('input'),
                action: z.enum(['press', 'type', 'click', 'move', 'scroll', 'drag']),
                chord: z.string().optional(),
                text: z.string().optional(),
                x: z.number().int().optional(),
                y: z.number().int().optional(),
                toX: z.number().int().optional(),
                toY: z.number().int().optional(),
              }),
              z.object({
                kind: z.literal('wait'),
                text: z.string().optional(),
                role: z.string().optional(),
                automationId: z.string().optional(),
                timeoutMs: z.number().int().min(100).max(60000).optional(),
              }),
              z.object({
                kind: z.literal('snapshot'),
                maxNodes: z.number().int().min(20).max(1500).optional(),
                maxDepth: z.number().int().min(1).max(20).optional(),
              }),
            ]),
          )
          .min(1)
          .max(20)
          .describe('按顺序执行的步骤'),
        stopOnError: z.boolean().optional().describe('首步失败即停，默认 true'),
      },
      async handler(params) {
        const steps = Array.isArray(params.steps) ? (params.steps as Record<string, unknown>[]) : [];
        const stopOnError = params.stopOnError !== false;
        const hasInput = steps.some((step) => step['kind'] === 'act' || step['kind'] === 'input');

        const batchOutcome = await gate.run('desktop.ui.batch', { hasInput }, async () => {
          const results: Record<string, unknown>[] = [];
          let stopped = false;

          for (let index = 0; index < steps.length; index += 1) {
            const step = steps[index]!;
            const kind = String(step['kind'] ?? '');
            try {
              if (kind === 'act') {
                const outcome = await guard(
                  call('Invoke-UiAction', {
                    Ref: str(step['ref']),
                    Action: str(step['action']),
                    Text: str(step['text']),
                    AllowMouseFallback: true,
                  }),
                );
                results.push({ index, kind, ok: true, via: (outcome as { via?: string }).via });
              } else if (kind === 'input') {
                const outcome = await guard(
                  call('Send-UiInput', {
                    Action: str(step['action']),
                    Chord: str(step['chord']),
                    Text: str(step['text']),
                    X: num(step['x'], -1),
                    Y: num(step['y'], -1),
                    ToX: num(step['toX'], -1),
                    ToY: num(step['toY'], -1),
                  }),
                );
                results.push({ index, kind, ok: true, sent: (outcome as { sent?: boolean }).sent });
              } else if (kind === 'wait') {
                const waited = await guard(
                  call(
                    'Wait-UiCondition',
                    {
                      Handle: num(step['handle'], 0),
                      Text: str(step['text']),
                      Role: str(step['role']),
                      AutomationId: str(step['automationId']),
                      TimeoutMs: num(step['timeoutMs'], 10_000),
                      MaxNodes: 400,
                      MaxDepth: 8,
                    },
                    num(step['timeoutMs'], 10_000) + 10_000,
                  ),
                );
                results.push({ index, kind, ok: true, ref: (waited as { ref?: string }).ref ?? null });
              } else if (kind === 'snapshot') {
                const snap = await guard(
                  call('Get-UiTree', {
                    Handle: 0,
                    MaxDepth: num(step['maxDepth'], 8),
                    MaxNodes: num(step['maxNodes'], 600),
                  }),
                );
                results.push({
                  index,
                  kind,
                  ok: true,
                  snapshotId: (snap as { snapshotId?: number }).snapshotId ?? null,
                  nodeCount: (snap as { nodeCount?: number }).nodeCount ?? 0,
                });
              } else {
                throw new ToolFailure('INVALID_PARAMS', `第 ${index} 步 kind 未知：${kind}`);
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
            totals: { total: steps.length, executed: results.length, failed: failedCount, stopped },
            results,
          };
        });

        const outcome = batchOutcome.result as {
          totals: { total: number; executed: number; failed: number; stopped: boolean };
          results: Record<string, unknown>[];
        };
        return {
          data: { ...outcome, control: batchOutcome.probe },
          effectState: outcome.totals.failed === 0 ? 'committed' : 'unknown',
          ...(outcome.totals.failed > 0
            ? { warnings: ['批量中有失败步骤，桌面可能处于中间状态，先快照确认再决定下一步'] }
            : {}),
        };
      },
    },
    {
      id: 'desktop.ui.wait',
      name: '等待 UI 条件',
      description:
        '在服务端等待某个元素出现/消失（L0，只读）。条件：text（名称包含）/ role / automationId，可组合。' +
        '命中时返回匹配节点的 ref 与所在快照 id，可直接用于 desktop.ui.act；超时抛 TIMEOUT。' +
        '比调用方反复快照便宜得多——一次调用完成等待，只回传一个节点。',
      risk: 'L0',
      idempotent: true,
      timeoutMs: 70_000,
      inputSchema: {
        handle: z.number().int().optional().describe('窗口句柄，省略则取前台窗口'),
        text: z.string().optional().describe('元素名称包含该字符串（不区分大小写）'),
        role: z.string().optional().describe('角色精确匹配，如 button / textbox'),
        automationId: z.string().optional().describe('AutomationId 精确匹配'),
        disappear: z.boolean().optional().describe('true 表示等待该条件消失，默认 false'),
        timeoutMs: z.number().int().min(100).max(60000).optional().describe('最长等待，默认 10000'),
        pollMs: z.number().int().min(100).max(5000).optional().describe('轮询间隔，默认 250'),
        maxNodes: z.number().int().min(20).max(1500).optional().describe('每轮最多遍历节点，默认 400'),
        maxDepth: z.number().int().min(1).max(20).optional().describe('每轮最大深度，默认 8'),
      },
      async handler(params) {
        return {
          data: await guard(
            call(
              'Wait-UiCondition',
              {
                Handle: num(params.handle, 0),
                Text: str(params.text),
                Role: str(params.role),
                AutomationId: str(params.automationId),
                Disappear: bool(params.disappear, false),
                TimeoutMs: num(params.timeoutMs, 10_000),
                PollMs: num(params.pollMs, 250),
                MaxNodes: num(params.maxNodes, 400),
                MaxDepth: num(params.maxDepth, 8),
              },
              num(params.timeoutMs, 10_000) + 10_000,
            ),
          ),
        };
      },
    },
    {
      id: 'desktop.ui.events',
      name: '采集 UIA 原生事件',
      description:
        '订阅一段时间内的 UIA 真实事件（结构变化 + 焦点变化）并返回列表，只读 L0。' +
        '这是**轮询结构上做不到**的能力：存活几百毫秒的 toast / 提示条 / 一闪而过的进度框，' +
        '250ms 轮询会直接漏掉，事件能抓到；也能看到变化顺序，用来排查"点了为什么没反应"。' +
        '事件来自独立 STA 进程的 Application.Run() 消息泵（桥的 MTA 线程拿不到回调，已实测），' +
        '因此有约 2 秒启动开销：durationMs 低于 1 秒基本全是启动成本。' +
        'events 可含 property（值/名称/启用/可见性变化），这是等"进度条到 100%"的唯一可靠方式。' +
        '**注意 property 事件没有元素语义**（noElement=true，窗口/角色/名称都是空）：那类回调线程读元素属性会永久挂住，' +
        '所以只报 changeType + value；筛选它只能用 valueContains，roles/textContains/handle 对其无效。' +
        '同一 (窗口,角色,名称,变化类型) 120ms 内只报一次，suppressed 给出被节流的数量。',
      risk: 'L0',
      idempotent: true,
      timeoutMs: 75_000,
      inputSchema: {
        durationMs: z.number().int().min(100).max(30000).optional().describe('观察时长，默认 3000'),
        handle: z.number().int().optional().describe('只看这个窗口内的事件；省略或 0 = 全桌面'),
        roles: z.array(z.string()).max(20).optional().describe('只要这些角色，如 ["window","text"]'),
        textContains: z.string().optional().describe('名称必须包含该子串（不区分大小写）；对 property 事件无效'),
        valueContains: z
          .string()
          .optional()
          .describe('属性值必须包含该子串（不区分大小写）。筛选 property 事件只能用这个（它们没有 name）'),
        maxEvents: z.number().int().min(1).max(500).optional().describe('最多条数，默认 200'),
        events: z
          .array(z.enum(['structure', 'focus', 'property']))
          .max(3)
          .optional()
          .describe(
            '订阅哪些事件源，默认 structure+focus。property = 值/名称/启用状态/可见性变化，' +
              '是捕获"进度到 100%"的唯一可靠手段（这类变化不产生结构事件）',
          ),
      },
      async handler(params) {
        const durationMs = num(params.durationMs, 3000);
        const batch = await collectUiaEvents({
          durationMs,
          handle: num(params.handle, 0),
          ...(Array.isArray(params.roles) ? { roles: params.roles as string[] } : {}),
          ...(typeof params.textContains === 'string' ? { textContains: params.textContains } : {}),
          ...(typeof params.valueContains === 'string' ? { valueContains: params.valueContains } : {}),
          maxEvents: num(params.maxEvents, 200),
          ...(Array.isArray(params.events)
            ? { events: params.events as ('structure' | 'focus' | 'property')[] }
            : {}),
        });

        if (batch.unavailableReason !== undefined) {
          throw new ToolFailure(
            'PROVIDER_UNAVAILABLE',
            `${batch.unavailableReason}；可用 desktop.ui.watch 或 desktop.ui.wait 作为替代（它们是轮询，抓不到瞬态）`,
            { subscriptions: batch.subscriptions },
          );
        }

        return {
          data: batch,
          ...(batch.events.length === 0
            ? {
                warnings: [
                  `观察 ${batch.elapsedMs}ms 内没有匹配事件（UIA 原始推送 ${batch.hits} 条都被过滤/节流掉，或这段时间界面确实没变）`,
                ],
              }
            : {}),
        };
      },
    },
    {
      id: 'desktop.ui.watch',
      name: '跨请求等待（arm/status）',
      description:
        '先 arm 一次记住条件，之后反复 status 查询——不受单次请求 60 秒上限约束，适合等下载/编译/长任务（L0 只读）。' +
        '每次 status 只做一次轻量扫描（命中早退），mat条件满足时自动移除并返回可用 ref。' +
        '注意：handle=-1 表示整个桌面，扫描量远大于单窗口，能给出具体窗口句柄就别用 -1。' +
        '（本机实测 .NET UIA 事件回调不触发，所以这里是"按需重查"而非事件推送，但语义与事件订阅等效且不会卡死。）',
      risk: 'L0',
      timeoutMs: 60_000,
      inputSchema: {
        action: z.enum(['arm', 'status', 'cancel', 'list']).describe('arm 建立 / status 查询 / cancel 取消 / list 列出'),
        watchId: z.string().optional().describe('status/cancel 必填（arm 返回）'),
        handle: z.number().int().optional().describe('窗口句柄，省略=前台窗口，-1=整个桌面（昂贵）'),
        text: z.string().optional().describe('元素名称包含该字符串'),
        role: z.string().optional().describe('角色精确匹配，如 window / button'),
        automationId: z.string().optional().describe('AutomationId 精确匹配'),
        disappear: z.boolean().optional().describe('true 表示等条件消失'),
        maxNodes: z.number().int().min(20).max(3000).optional().describe('每轮扫描上限，默认 400'),
        maxDepth: z.number().int().min(1).max(20).optional().describe('每轮最大深度，默认 8'),
        ttlMinutes: z.number().int().min(1).max(240).optional().describe('watch 存活时长，默认 30 分钟'),
      },
      async handler(params) {
        const action = str(params.action, 'status');
        if (action === 'list') {
          return { data: await guard(call('Get-UiWatchList')) };
        }
        if (action === 'cancel') {
          return { data: await guard(call('Stop-UiWatch', { WatchId: str(params.watchId) })) };
        }
        if (action === 'status') {
          const watchId = str(params.watchId);
          if (watchId.length === 0) {
            throw new ToolFailure('INVALID_PARAMS', 'action=status 需要 watchId（来自 arm 的返回值）');
          }
          return { data: await guard(call('Get-UiWatchStatus', { WatchId: watchId })) };
        }

        // arm
        const armed = await guard(
          call('Start-UiWatch', {
            Handle: num(params.handle, 0),
            Text: str(params.text),
            Role: str(params.role),
            AutomationId: str(params.automationId),
            Disappear: bool(params.disappear, false),
            MaxNodes: num(params.maxNodes, 400),
            MaxDepth: num(params.maxDepth, 8),
            TtlMinutes: num(params.ttlMinutes, 30),
          }),
        );
        const armedData = armed as { alreadyMet?: boolean; watchId?: string };
        return {
          data: armedData,
          ...(armedData.alreadyMet === true
            ? { warnings: ['条件在 arm 时就已满足：直接调 action=status 取 ref，或改用 desktop.ui.wait'] }
            : {}),
        };
      },
    },
    {
      id: 'desktop.recorder.capture',
      name: '录制用户操作',
      description:
        '用低级鼠标/键盘钩子录制一段真实操作，返回可重放的动作序列（L2 需审批）。' +
        '每个点击都会反查出命中的 UIA 元素（role/name/automationId/所属窗口），所以重放是按语义而不是按像素。' +
        'captureText=false（默认）时不记录输入内容，只记"发生了输入"；开启后屏幕上所有键盘输入（含密码）都会进入结果，必须先告知用户。' +
        '开启 captureText 时会同时轮询焦点元素的值做差分，所以**输入法组字（中文/日文/韩文）也能录到**' +
        '（textSource=uia-diff）；轮询在本进程外进行，不影响输入手感。密码框不采样。' +
        '前台窗口变化会插一条 focus 动作，重放时据此切换窗口，跨应用流程才不会把字打进别的窗口。' +
        '钩子进程只记坐标（回调必须微秒级返回），语义反查在本进程异步完成，因此不影响你的输入手感。' +
        '**强烈建议传 handle** 限定录制范围：不传是全桌面，用户一边录一边用电脑时，别的窗口操作也会被录进去，重放时会重演。',
      risk: 'L2',
      destructive: true,
      timeoutMs: 90_000,
      inputSchema: {
        durationMs: z.number().int().min(500).max(60000).optional().describe('录制时长，默认 10000'),
        captureText: z.boolean().optional().describe('是否记录输入的字符（默认 false；开启有隐私风险）'),
        captureKeyboard: z.boolean().optional().describe('是否录键盘（默认 true；只要鼠标可设 false）'),
        maxActions: z.number().int().min(1).max(1000).optional().describe('最多动作数，默认 500'),
        handle: z
          .number()
          .int()
          .optional()
          .describe('只录这个窗口内的输入（句柄）；省略 = 全桌面。建议必传，否则会把用户同时操作别的窗口也录进来'),
      },
      async handler(params) {
        const outcome = await gate.run(
          'desktop.recorder.capture',
          { durationMs: num(params.durationMs, 10_000) },
          async () => {
            const targetHandle = num(params.handle, 0);
            const result = await captureRecording({
              durationMs: num(params.durationMs, 10_000),
              captureText: params.captureText === true,
              captureKeyboard: params.captureKeyboard !== false,
              maxActions: num(params.maxActions, 500),
              handle: targetHandle,
              // 钩子只给坐标，语义在这里补（bridge 往返 ~400ms，异步不影响输入）
              resolveTarget: async (x, y) => {
                try {
                  const probe = await call<{
                    found?: boolean;
                    role?: string;
                    name?: string;
                    automationId?: string;
                  }>('Resolve-UiElementAtPoint', { X: x, Y: y }, 15_000);
                  if (probe.found !== true) return null;
                  return {
                    role: String(probe.role ?? ''),
                    name: String(probe.name ?? ''),
                    automationId: String(probe.automationId ?? ''),
                  };
                } catch {
                  return null;
                }
              },
              // 输入法组字不经过键盘钩子（vkCode 变成 229），只能靠轮询焦点元素
              // 的值再取差集。这里在进程外采样，钩子回调完全不受影响。
              sampleText: async () => {
                try {
                  const focused = await call<{
                    found?: boolean;
                    role?: string;
                    name?: string;
                    automationId?: string;
                    isPassword?: boolean;
                    value?: string;
                    windowHandle?: number;
                    windowTitle?: string;
                  }>('Get-UiFocusedText', {}, 8_000);
                  if (focused.found !== true) return null;
                  // 密码框永不采样：拿不到真值，也不该拿
                  if (focused.isPassword === true) return null;
                  const handle = Number(focused.windowHandle ?? 0);
                  // handle 作用域同样约束采样：不在录制窗口里的输入不该进结果
                  if (targetHandle > 0 && handle !== targetHandle) return null;
                  return {
                    elementKey: `${handle}:${String(focused.role ?? '')}:${String(
                      focused.automationId ?? '',
                    ) || String(focused.name ?? '')}`,
                    value: String(focused.value ?? ''),
                    windowHandle: handle,
                    windowTitle: String(focused.windowTitle ?? ''),
                  };
                } catch {
                  return null;
                }
              },
            });

            if (result.unavailableReason !== undefined) {
              throw new ToolFailure('PROVIDER_UNAVAILABLE', result.unavailableReason);
            }

            recordings.add(result);
            return {
              recordingId: result.recordingId,
              actionCount: result.actionCount,
              elapsedMs: result.elapsedMs,
              captureText: result.captureText,
              textSource: result.textSource,
              sampleCount: result.sampleCount,
              editCount: result.editCount,
              installed: result.installed,
              resolveCalls: result.resolveCalls,
              resolveAvgMs: result.resolveAvgMs,
              actions: result.actions,
              nextStep: `用 desktop.recorder.replay { recordingId: "${result.recordingId}", dryRun: true } 先看重放计划`,
            };
          },
        );

        const data = outcome.result as { captureText: boolean; recordingId: string };
        return {
          data: { ...data, control: outcome.probe },
          ...(data.captureText
            ? { warnings: ['本次录制记录了键盘输入内容（含可能的密码），结果只存在内存中，不要导出到不安全的位置'] }
            : {}),
        };
      },
    },
    {
      id: 'desktop.recorder.list',
      name: '录制列表',
      description: '列出内存中的录制结果（id/动作数/时长/是否含文本），只读 L0。录制 60 分钟未使用会过期。',
      risk: 'L0',
      idempotent: true,
      inputSchema: {},
      async handler() {
        return { data: { items: recordings.list() } };
      },
    },
    {
      id: 'desktop.recorder.replay',
      name: '重放录制',
      description:
        '按语义重放一次录制（L2 需审批）。每个点击先按 (窗口, automationId 或 role+name) 在当前 UI 里找元素，' +
        '找到就用 UIA 动作点（与录制时的窗口位置无关）；找不到才退回按坐标点击，并在结果里标 degraded。' +
        '录制里的 focus 步会把对应窗口置前（先 AttachThreadInput 再 SetForegroundWindow 并回读验证），' +
        '所以跨应用流程的按键会落到目标窗口而不是"重放那一刻恰好在前台的窗口"；' +
        '不想要这个行为就传 focusWindows=false（此时跨窗口流程基本必然错位）。' +
        '`delete` 步表示"先退格 N 次"——录制时选中一段再输入，文本差分看到的是' +
        '`removed` + `inserted`，只打字不删的话结果是旧文本+新文本。' +
        '建议先 dryRun=true 看计划：它会告诉你每一步能不能对上，不会真的操作。' +
        '不是事务：中途失败不会回滚已执行的步骤。',
      risk: 'L2',
      destructive: true,
      timeoutMs: 180_000,
      inputSchema: {
        recordingId: z.string().min(8).describe('desktop.recorder.capture 返回的 id'),
        dryRun: z.boolean().optional().describe('只生成计划不执行，默认 false'),
        stopOnError: z.boolean().optional().describe('首步失败即停，默认 true'),
        focusWindows: z
          .boolean()
          .optional()
          .describe('执行前把录制里的窗口置前（默认 true）；关掉后跨窗口流程会错位'),
      },
      async handler(params) {
        const record = recordings.get(str(params.recordingId));
        if (record === null) {
          throw new ToolFailure('BACKUP_NOT_FOUND', `录制 ${str(params.recordingId)} 不存在或已过期`);
        }
        const dryRun = params.dryRun === true;
        const stopOnError = params.stopOnError !== false;
        const focusWindows = params.focusWindows !== false;

        return gate.run('desktop.recorder.replay', { recordingId: record.recordingId, steps: record.actionCount }, async () => {
          const results: Record<string, unknown>[] = [];
          let failed = 0;
          let stopped = false;
          let focusedHandle = 0;
          let focusFailures = 0;
          let lastResolvedRef: string | null = null;

          // 把某个窗口置前；已经在前台就跳过（每次都抢前台会打断用户）
          const ensureFocus = async (handle: number | undefined): Promise<void> => {
            if (dryRun || !focusWindows) return;
            if (handle === undefined || handle <= 0 || handle === focusedHandle) return;
            try {
              const out = await call<{ focused?: boolean; foreground?: number }>(
                'Focus-Window',
                { Handle: handle },
                15_000,
              );
              focusedHandle = Number(out?.foreground ?? handle);
              if (out?.focused !== true) focusFailures += 1;
            } catch {
              // 窗口已关闭：交给这一步自己失败，别把整轮重放搞挂
              focusFailures += 1;
              focusedHandle = handle;
            }
          };

          // 把录制的 (role,name,automationId) 映射到当前 UI 的 ref
          const locateTarget = async (
            target: { role: string; name: string; automationId: string },
            windowHandle?: number,
          ): Promise<{ ref: string; via: string } | null> => {
            const tree = await call<{ nodes: { ref: string; role: string; name: string; automationId: string }[] }>(
              'Get-UiTree',
              {
                Handle: windowHandle !== undefined && windowHandle > 0 ? windowHandle : 0,
                MaxDepth: 10,
                MaxNodes: 1200,
              },
              30_000,
            );
            const nodes = Array.isArray(tree.nodes) ? tree.nodes : [];

            // 精确度从高到低：automationId > role+name > name 包含
            if (target.automationId.length > 0) {
              const byId = nodes.find((node) => node.automationId === target.automationId);
              if (byId !== undefined) return { ref: byId.ref, via: 'automationId' };
            }
            const byName = nodes.find((node) => node.role === target.role && node.name === target.name);
            if (byName !== undefined) return { ref: byName.ref, via: 'role+name' };
            if (target.name.length > 2) {
              const byContains = nodes.find((node) => node.name.includes(target.name));
              if (byContains !== undefined) return { ref: byContains.ref, via: 'name-contains' };
            }
            return null;
          };

          for (let index = 0; index < record.actions.length; index += 1) {
            const action = record.actions[index]!;
            try {
              if (action.kind === 'focus') {
                await ensureFocus(action.windowHandle);
                results.push({
                  index,
                  kind: 'focus',
                  ok: true,
                  windowHandle: action.windowHandle ?? 0,
                  windowTitle: action.windowTitle ?? '',
                });
                continue;
              }

              // 非 focus 步也兜一层：录制里没有显式 focus（老录制）时，
              // 至少保证点击/按键落在它本该落的窗口里
              await ensureFocus(action.windowHandle);

              if (action.kind === 'click') {
                if (action.target !== null && action.target !== undefined) {
                  const hit = await locateTarget(action.target, action.windowHandle);
                  if (hit !== null) {
                    if (!dryRun) {
                      await call('Invoke-UiAction', { Ref: hit.ref, Action: action.button === 'right' ? 'rightClick' : 'click' });
                    }
                    lastResolvedRef = hit.ref;
                    results.push({ index, kind: 'click', ok: true, via: hit.via, ref: hit.ref });
                    continue;
                  }
                }
                // 语义定位失败：退回坐标（换个窗口位置就会点错，所以标 degraded）
                if (action.x === undefined || action.y === undefined) {
                  throw new ToolFailure('STALE_REF', '该步既定位不到元素也没有坐标，无法重放');
                }
                if (!dryRun) {
                  await call('Send-UiInput', { Action: 'click', X: action.x, Y: action.y, Chord: '', Text: '', ToX: -1, ToY: -1 });
                }
                results.push({ index, kind: 'click', ok: true, via: 'coordinate', degraded: true, x: action.x, y: action.y });
                continue;
              }

              if (action.kind === 'delete') {
                // 录制里"选中再输入"的删除段：先退格再打字，否则结果是旧文本+新文本
                const count = Math.min(Math.max(action.count ?? 1, 1), 200);
                if (!dryRun) {
                  await call(
                    'Send-UiInput',
                    { Action: 'press', Chord: 'Backspace', Text: '', X: -1, Y: -1, ToX: -1, ToY: -1, Count: count },
                    60_000,
                  );
                }
                results.push({
                  index,
                  kind: 'delete',
                  ok: true,
                  count,
                  ...(action.truncated === true ? { degraded: true, reason: '删除长度超过单步上限 200，只删了一部分' } : {}),
                });
                continue;
              }

              if (action.kind === 'type') {
                if (!dryRun) {
                  await call('Send-UiInput', { Action: 'type', Text: action.text ?? '', X: -1, Y: -1, Chord: '', ToX: -1, ToY: -1 }, 60_000);
                }
                results.push({ index, kind: 'type', ok: true, length: (action.text ?? '').length });
                continue;
              }

              if (action.kind === 'wheel') {
                if (!dryRun) {
                  await call('Send-UiInput', {
                    Action: 'scroll',
                    X: action.x ?? -1,
                    Y: action.y ?? -1,
                    Chord: '',
                    Text: String(action.delta ?? 0),
                    ToX: -1,
                    ToY: -1,
                  });
                }
                results.push({ index, kind: 'wheel', ok: true, delta: action.delta ?? 0 });
                continue;
              }

              // key：只有能映射成 chord 的才重放
              const chord = action.vk !== undefined ? VK_CHORDS[action.vk] : undefined;
              if (chord === undefined) {
                results.push({ index, kind: 'key', ok: true, skipped: true, reason: 'vk 无对应按键名，已跳过' });
                continue;
              }
              if (!dryRun) {
                await call('Send-UiInput', { Action: 'press', Chord: chord, Text: '', X: -1, Y: -1, ToX: -1, ToY: -1 });
              }
              results.push({ index, kind: 'key', ok: true, chord });
            } catch (error) {
              const mapped = toToolError(error);
              failed += 1;
              results.push({ index, kind: action.kind, ok: false, code: mapped.code, message: mapped.message.slice(0, 240) });
              if (stopOnError) {
                stopped = true;
                break;
              }
            }
          }

          const degraded = results.filter((item) => item['degraded'] === true).length;
          return {
            totals: {
              total: record.actions.length,
              executed: results.length,
              failed,
              stopped,
              degraded,
              dryRun,
              focused: results.filter((item) => item['kind'] === 'focus').length,
              focusFailures,
            },
            results,
            lastRef: lastResolvedRef,
          };
        }).then((outcome) => {
          const totals = outcome.result.totals;
          return {
            data: { ...outcome.result, control: outcome.probe },
            effectState: totals.dryRun === true ? ('committed' as const) : totals.failed === 0 ? ('committed' as const) : ('unknown' as const),
            ...(totals.dryRun === true
              ? { warnings: ['dryRun：只生成计划，未执行任何操作'] }
              : [
                  ...(totals.focusFailures > 0
                    ? [`有 ${totals.focusFailures} 次窗口置前没成功（可能被前台锁定或窗口已关闭），这些步可能操作到了别的窗口`]
                    : []),
                  ...(totals.degraded > 0
                    ? [`${totals.degraded} 步只能按坐标点击（元素没对上），换个窗口位置就会点错`]
                    : []),
                ]),
          };
        });
      },
    },
    {
      id: 'desktop.control.state',
      name: '桌面控制状态',
      description:
        '读取当前桌面门控策略、租约剩余时间、空闲毫秒、前台窗口与光标位置（只读 L0，永不需要门控）。',
      risk: 'L0',
      idempotent: true,
      inputSchema: {},
      async handler() {
        return {
          data: { control: await gate.status(), desktop: await guard(call('Get-ControlState')) },
        };
      },
    },
    {
      id: 'desktop.control.policy',
      name: '设置桌面门控策略',
      description:
        '调整桌面门控三档策略：relaxed（仅直接输入需授权）/ balanced（直接输入+可能干扰）/ strict（几乎全部需授权）。' +
        '放权会显著提高 AI 静默干扰用户的风险，因此固定 L3 强制人工审批（不受 autoApprove 影响）。',
      risk: 'L3',
      destructive: true,
      inputSchema: {
        policy: z.enum(['relaxed', 'balanced', 'strict']).describe('目标策略'),
      },
      async handler(params) {
        const policy = str(params.policy, 'balanced');
        const normalized = policy === 'relaxed' || policy === 'strict' ? policy : 'balanced';
        return { data: { control: await gate.setPolicy(normalized) } };
      },
    },
  ];
}

/**
 * 常见非字符键的 vkCode -> chord 名。
 *
 * 只覆盖重放里真正需要的几个：字母数字由 type 动作承担，这里处理控制键。
 * 没列出的 vk 在重放时会被跳过并在结果里说明，而不是猜一个按键发出去。
 */
const VK_CHORDS: Record<number, string> = {
  13: 'Enter',
  9: 'Tab',
  27: 'Escape',
  8: 'Backspace',
  46: 'Delete',
  32: 'Space',
  37: 'Left',
  38: 'Up',
  39: 'Right',
  40: 'Down',
  36: 'Home',
  35: 'End',
  33: 'PageUp',
  34: 'PageDown',
  17: 'Ctrl',
  16: 'Shift',
  18: 'Alt',
};
