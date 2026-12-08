import {
  ApprovalStore,
  AuditChain,
  CapabilityRegistry,
  DEFAULT_POLICY,
  PolicyEngine,
  PowerShellBridge,
  BridgeLaneRouter,
  ToolGate,
  createBridgeClassifier,
  createWinMcpServer,
  lastSkillSurface,
  resolveSkillsRoot,
  mergePolicy,
  loadDotEnv,
  describeEnvKeys,
  startHttp,
  startStdio,
  type CapabilitySpec,
  type DynamicClassifier,
  type PolicyConfig,
  type PolicyControlProvider,
} from '@win-mcp/core';

/** 能力构造只需要 call / status 这两个方法；桥与分道路由器都满足 */
export interface BridgeLike {
  call<T = unknown>(op: string, params?: Record<string, unknown>, opts?: { timeoutMs?: number }): Promise<T>;
  start(): Promise<{ version: string; edition: string; elevated: boolean }>;
  stop(): Promise<void>;
  readonly status: { running: boolean; pending: number; restarts: number };
}

export interface ServerBuildContext {
  bridge: PowerShellBridge;
}

export interface ServerRuntimeOptions {
  name: string;
  version: string;
  instructions: string;
  buildCapabilities: (ctx: ServerBuildContext) => CapabilitySpec[];
  policy?: Partial<PolicyConfig>;
  /** 用真 PowerShell AST 做动态判级（shell 需要） */
  useBridgeClassifier?: boolean;
  /** 桥分道（CL-037）：给了就按 laneOf 起多份 PowerShell，慢道不阻塞主道 */
  lanes?: { laneOf: (op: string, params: Record<string, unknown>) => string };
  /** 自定义判级器（优先于 useBridgeClassifier） */
  buildClassifier?: (ctx: ServerBuildContext) => DynamicClassifier;
  policyControl?: PolicyControlProvider;
}

function log(scope: string, message: string): void {
  process.stderr.write(`[${scope}] ${message}\n`);
}

/**
 * 六个业务 server 的统一运行器：
 * - 启动 pwsh 桥（失败即退出，不降级）
 * - 注册能力 + 组装 ToolGate（策略/审批/审计共享同一实例）
 * - stdio（默认）或 WIN_MCP_HTTP_PORT 指定的 HTTP
 */
export async function runServer(options: ServerRuntimeOptions): Promise<void> {
  // CL-047：先加载 .env，再读任何 WIN_MCP_* —— 让客户端不必配置系统环境变量。
  // 已存在的环境变量优先（命令行临时覆盖仍然有效）。
  const envResult = loadDotEnv();
  if (envResult.loaded && envResult.path !== undefined) {
    log(options.name, `env: 已加载 ${envResult.path}（${describeEnvKeys(envResult.keys)}）`);
    if (envResult.ignored.length > 0) {
      log(options.name, `env: 被系统环境变量覆盖（保持系统值）：${envResult.ignored.join(', ')}`);
    }
  } else {
    log(options.name, 'env: 未找到 .env，使用系统环境变量');
  }
  const makeBridge = (): PowerShellBridge =>
    new PowerShellBridge({
      onDiagnostic: (line) => log(options.name, `[bridge] ${line}`),
    });

  // 分道模式（CL-037）：UIA 之类的慢调用走独立进程，不阻塞主道
  const laneRouter =
    options.lanes === undefined
      ? undefined
      : new BridgeLaneRouter({
          factory: makeBridge,
          laneOf: options.lanes.laneOf,
          onDiagnostic: (lane, line) => log(options.name, `[bridge:${lane}] ${line}`),
        });
  const bridge: BridgeLike = laneRouter ?? makeBridge();

  let info;
  try {
    info = await bridge.start();
  } catch (error) {
    log(options.name, `PowerShell 桥启动失败：${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
  log(options.name, `pwsh ${info.version} (${info.edition}, elevated=${info.elevated})`);
  if (laneRouter !== undefined) {
    log(options.name, `桥分道已启用（按需起进程，当前 ${String(laneRouter.lanes.length)} 条）`);
  }

  const registry = new CapabilityRegistry();
  // 分道模式下 router 与桥同形（call/start/stop/status），能力层只用到这些
  registry.registerAll(options.buildCapabilities({ bridge: bridge as PowerShellBridge }));

  const policy = new PolicyEngine(mergePolicy(DEFAULT_POLICY, options.policy));
  const store = new ApprovalStore({ ttlMs: policy.config.approvalTimeoutMs });
  // 审计落盘（CL-040 / IP-7）：显式给 WIN_MCP_AUDIT_FILE 才写，默认只在内存
  const auditFile = process.env.WIN_MCP_AUDIT_FILE;
  const audit = new AuditChain({
    ...(process.env.WIN_MCP_AUDIT_SECRET !== undefined ? { secret: process.env.WIN_MCP_AUDIT_SECRET } : {}),
    ...(auditFile !== undefined && auditFile.length > 0 ? { file: auditFile } : {}),
    onDiagnostic: (message) => log(options.name, message),
  });

  if (laneRouter !== undefined && (options.useBridgeClassifier === true || options.buildClassifier !== undefined)) {
    log(options.name, '配置错误：分道模式（lanes）与桥判级不能同时启用');
    process.exit(1);
  }

  const classifier =
    options.buildClassifier !== undefined
      ? options.buildClassifier({ bridge: bridge as PowerShellBridge })
      : options.useBridgeClassifier === true
        ? createBridgeClassifier(bridge as PowerShellBridge)
        : undefined;

  const gate = new ToolGate({
    policy,
    store,
    audit,
    ...(classifier !== undefined ? { classify: classifier } : {}),
  });

  // skills 暴露（CL-035）：找不到 skills 目录就只挂能力清单，不影响 tools
  const skillsRoot = resolveSkillsRoot();
  const server = createWinMcpServer({
    name: options.name,
    version: options.version,
    instructions: options.instructions,
    registry,
    gate,
    // server 名形如 win-mcp-system，skills 目录是 skills/win-system → 取最后一段
    skills: { root: skillsRoot, server: options.name.split('-').pop() ?? options.name },
    ...(options.policyControl !== undefined ? { policyControl: options.policyControl } : {}),
  });
  const surface = lastSkillSurface();
  log(
    options.name,
    `skills 暴露：${String(surface.resources.length)} 个 resource / ${String(surface.prompts.length)} 个 prompt` +
      (skillsRoot === null ? '（未找到 skills 目录，只挂能力清单）' : ''),
  );

  const health = (): Record<string, unknown> => ({
    name: options.name,
    version: options.version,
    capabilities: registry.size,
    resources: lastSkillSurface().resources.length,
    prompts: lastSkillSurface().prompts.length,
    pendingApprovals: store.size,
    chainValid: audit.verify().valid,
    auditFile: audit.persisted ? audit.file : null,
    auditEntries: audit.entries().length,
    bridge: {
      running: bridge.status.running,
      restarts: bridge.status.restarts,
      ...(laneRouter !== undefined ? { lanes: laneRouter.status.lanes } : {}),
    },
    policy: { autoApprove: policy.config.autoApprove, maxRisk: policy.config.defaultMaxRisk },
  });

  const shutdown = (): void => {
    void bridge.stop().finally(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  const httpPort = process.env.WIN_MCP_HTTP_PORT;
  if (httpPort !== undefined && httpPort.length > 0) {
    const httpHost = process.env.WIN_MCP_HTTP_HOST ?? 'localhost';
    const allowRemote = process.env.WIN_MCP_HTTP_ALLOW_REMOTE === '1';
    const httpToken = process.env.WIN_MCP_HTTP_TOKEN;
    const loopbackHosts = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
    const isLoopback = loopbackHosts.has(httpHost);

    // 远端暴露 = 把整台机器的控制权交给能连上这个端口的人。
    // 没 token 就不许绑非回环：fail-closed，别指望"反正内网"（CL-046）。
    if (!isLoopback && (!allowRemote || httpToken === undefined || httpToken.length === 0)) {
      throw new Error(
        `REMOTE_BIND_REQUIRES_TOKEN: 绑定 ${httpHost} 需要同时设置 ` +
          'WIN_MCP_HTTP_ALLOW_REMOTE=1 与 WIN_MCP_HTTP_TOKEN=<随机串>；' +
          '若只想本机/隧道访问，保持 WIN_MCP_HTTP_HOST 默认（localhost）即可',
      );
    }

    const httpServer = await startHttp(server, {
      port: Number(httpPort),
      health,
      host: httpHost,
      allowRemote,
      ...(httpToken !== undefined && httpToken.length > 0 ? { token: httpToken } : {}),
    });

    if (isLoopback) {
      log(options.name, `HTTP ready: http://localhost:${httpPort}/mcp (health: /health)`);
    } else {
      log(options.name, `HTTP ready: http://${httpHost}:${httpPort}/mcp —— 已绑非回环地址，已启用 Bearer token 校验`);
      log(
        options.name,
        'WARNING: 该端口无 TLS。远程使用请优先 SSH 隧道 / Tailscale，不要把明文端口暴露到公网',
      );
    }
    process.on('SIGTERM', () => httpServer.close());
    return;
  }

  await startStdio(server);
  log(options.name, `stdio ready，${registry.size} 个能力`);
}