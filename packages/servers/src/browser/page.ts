/**
 * 页面级 CDP 控制器：语义快照 / 按 ref 动作 / 断言 / 截图
 *
 * ref 语义与 desktop 一致（`@b<N>:e<M>`），但存的是页内数组下标：
 * - 页面导航会清空 `window.__wmcRefs`，旧 ref 直接 STALE_REF（这就是想要的行为）
 * - 每次动作前用 tag + 文本指纹复核，DOM 被框架重建时同样判 STALE_REF
 */
import { writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CdpClient, CdpError, listTargets, type CdpTarget } from './cdp.js';

export interface CdpNode {
  ref: string;
  role: string;
  name: string;
  depth: number;
  states: string[];
  actions: string[];
  value: string;
  bounds: { x: number; y: number; width: number; height: number } | null;
  tag: string;
  id: string;
  /**
   * 所属跨站 iframe 的短 id（空字符串 = 主文档）。
   * 只在合并了 OOPIF 的快照里出现；跨 frame 的 depth 不成树，按本字段分组看。
   */
  frame?: string;
  /**
   * 该元素所在的 iframe 在**父文档里**被别的元素盖住了。
   *
   * 只在被遮挡时出现（否则省略，省体积）。iframe 内部的 elementFromPoint
   * 看不到父文档的浮层，所以必须靠这个字段提示"点了不会有反应"。
   */
  hostCovered?: boolean;
  /** 盖住 iframe 的那个元素，如 `div#modal-mask` */
  hostCoveredBy?: string;
  /**
   * 遮挡实际发生在哪一层 iframe（frameId 前 8 位）。
   *
   * 通常是节点自己的 frame；嵌套 iframe 里则是外层那个 —— 内层 iframe 的
   * elementFromPoint 看不到主文档的浮层，但外层宿主被盖住时内层一样点不到。
   */
  hostCoveredAt?: string;
}

/** 一个 OOPIF（跨站 iframe）的执行上下文 */
export interface FrameSessionInfo {
  /** OOPIF 的 targetId，在 Chromium 里就是 frameId */
  frameId: string;
  /** 该 frame 独立 target 的 sessionId */
  sessionId: string;
  url: string;
  /** 是否成功在快照中合并过（失败过就不再尝试，避免每次快照都等超时） */
  snapshotFailed: boolean;
  /**
   * 这个 OOPIF 是挂在哪个 session 下的（主文档 session 或另一个 OOPIF 的 session）。
   *
   * Chromium 的 `Target.attachedToTarget` 回调第二个参数就是"事件来源 session"，
   * 它天然编码了父子关系 —— 之前直接把它当"必须等于主 session"的过滤条件用，
   * 结果嵌套 iframe（跨站里再套跨站）的第二层永远收不到。
   */
  parentSessionId: string;
}

export interface SnapshotResult {
  snapshotId: number;
  url: string;
  title: string;
  nodes: CdpNode[];
  nodeCount: number;
  truncated: boolean;
  /** 跨域 iframe 中**操作不了**的数量（附着失败 / 求值失败） */
  blockedFrames: number;
  /** 成功合并进本次快照的跨站 iframe 数量（其节点带 frame 字段） */
  oopifFrames: number;
  capturedAt: string;
  refHint: string;
}

export interface ActOptions {
  text?: string;
  expect?: ExpectCondition[];
  /** 跳过动作前置检查（隐藏/禁用/被遮挡）；默认 false */
  force?: boolean;
}

export interface ExpectCondition {
  ref: string;
  exists?: boolean;
  text?: string;
  value?: string;
  checked?: boolean;
  attribute?: { name: string; value: string };
}

export type ActAction =
  | 'click'
  | 'setValue'
  | 'focus'
  | 'scrollIntoView'
  | 'getText'
  | 'selectOption'
  | 'submit';

const SNAPSHOT_SCRIPT = (maxNodes: number, maxDepth: number): string => `
(() => {
  const MAXN = ${maxNodes};
  const MAXD = ${maxDepth};
  const root = document.body || document.documentElement;
  if (!root) return { nodes: [], truncated: false, url: location.href, title: document.title };

  const isHidden = (el) => {
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return true;
    const rect = el.getBoundingClientRect();
    return rect.width <= 1 || rect.height <= 1;
  };
  const ROLE = { a:'link', button:'button', select:'combobox', textarea:'textbox', img:'img',
    h1:'heading', h2:'heading', h3:'heading', h4:'heading', h5:'heading', h6:'heading',
    ul:'list', ol:'list', li:'listitem', table:'table', tr:'row', td:'cell', th:'columnheader',
    nav:'navigation', main:'main', header:'banner', footer:'contentinfo', form:'form',
    label:'text', p:'text', span:'text', div:'generic', section:'region', article:'article',
    dialog:'dialog', iframe:'iframe', video:'video', canvas:'canvas' };
  const roleOf = (el) => {
    const explicit = el.getAttribute('role');
    if (explicit) return explicit.trim();
    const tag = el.tagName.toLowerCase();
    if (tag === 'input') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (type === 'checkbox') return 'checkbox';
      if (type === 'radio') return 'radio';
      if (type === 'submit' || type === 'button' || type === 'reset') return 'button';
      if (type === 'search') return 'searchbox';
      return 'textbox';
    }
    return ROLE[tag] || tag;
  };
  const nameOf = (el) => {
    const candidates = ['aria-label', 'placeholder', 'alt', 'title'];
    for (const attr of candidates) {
      const value = el.getAttribute(attr);
      if (value && value.trim().length > 0) return value.trim().slice(0, 160);
    }
    const text = (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim();
    return text.slice(0, 160);
  };
  const statesOf = (el) => {
    const out = [];
    if (el.disabled === true || el.getAttribute('aria-disabled') === 'true') out.push('disabled');
    if (el.type === 'checkbox' || el.type === 'radio') { if (el.checked) out.push('checked'); }
    else if (el.getAttribute('aria-checked') === 'true') out.push('checked');
    if (el.getAttribute('aria-expanded') === 'true') out.push('expanded');
    if (el.getAttribute('aria-selected') === 'true' || el.selected === true) out.push('selected');
    if (el.readOnly === true) out.push('readonly');
    if (el.required === true) out.push('required');
    if (document.activeElement === el) out.push('focused');
    return out;
  };
  const actionsOf = (el, role) => {
    const tag = el.tagName.toLowerCase();
    const out = [];
    const clickable = ['button','link','tab','menuitem','option','checkbox','radio','switch','treeitem'];
    if (clickable.indexOf(role) >= 0) out.push('click');
    if (tag === 'a' && el.getAttribute('href')) out.push('click');
    if (tag === 'input') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (type === 'checkbox' || type === 'radio' || type === 'submit' || type === 'button') out.push('click');
      else out.push('setValue', 'focus');
    }
    if (tag === 'textarea') out.push('setValue', 'focus');
    if (tag === 'select') out.push('selectOption');
    if (el.getAttribute('contenteditable') === 'true') out.push('setValue', 'focus');
    out.push('scrollIntoView');
    if (nameOf(el).length > 0) out.push('getText');
    if (tag === 'form') out.push('submit');
    return out.filter((value, index) => out.indexOf(value) === index);
  };

  const refs = [];
  const nodes = [];
  let truncated = false;
  let blockedFrames = 0;

  const walk = (el, depth, frameLabel) => {
    if (nodes.length >= MAXN) { truncated = true; return; }
    if (depth > MAXD) return;
    if (isHidden(el)) return;
    const role = roleOf(el);
    const name = nameOf(el);
    const actions = actionsOf(el, role);
    const interesting = name.length > 0 || actions.length > 0 || role !== 'generic';
    let nextDepth = depth;
    if (interesting) {
      const rect = el.getBoundingClientRect();
      refs.push(el);
      nodes.push({
        ref: refs.length - 1,
        role,
        name,
        depth,
        states: statesOf(el),
        actions,
        value: typeof el.value === 'string' ? el.value.slice(0, 200) : '',
        bounds: {
          x: Math.round(rect.x), y: Math.round(rect.y),
          width: Math.round(rect.width), height: Math.round(rect.height)
        },
        tag: el.tagName.toLowerCase(),
        id: el.id || '',
        frame: frameLabel || ''
      });
      nextDepth = depth + 1;
    }
    for (const child of el.children) walk(child, nextDepth, frameLabel);

    // 同源 iframe 内联展开；跨域拿不到 contentDocument，只能计数并在结果里披露
    if (el.tagName === 'IFRAME') {
      let doc = null;
      try { doc = el.contentDocument; } catch (e) { doc = null; }
      if (doc && doc.body) {
        walk(doc.body, nextDepth, el.getAttribute('src') || 'about:blank');
      } else {
        blockedFrames = blockedFrames + 1;
      }
    }
  };

  walk(root, 0, '');
  window.__wmcRefs = refs;
  window.__wmcGen = (window.__wmcGen || 0) + 1;
  return { nodes, truncated, blockedFrames, url: location.href, title: document.title };
})()
`;

const RESOLVE_SCRIPT = (index: number): string => `
(() => {
  const refs = window.__wmcRefs;
  if (!refs) return { ok: false, reason: 'no-snapshot' };
  const el = refs[${index}];
  if (!el) return { ok: false, reason: 'no-snapshot' };
  if (!el.isConnected) return { ok: false, reason: 'detached' };
  return {
    ok: true,
    tag: el.tagName.toLowerCase(),
    id: el.id || '',
    text: ((el.innerText || el.value || '') + '').replace(/\\s+/g, ' ').trim().slice(0, 120)
  };
})()
`;

const ACT_SCRIPT = (index: number, action: string, text: string, force: boolean): string => `
(() => {
  const refs = window.__wmcRefs;
  if (!refs) return { ok: false, reason: 'no-snapshot' };
  const el = refs[${index}];
  if (!el || !el.isConnected) return { ok: false, reason: 'detached' };
  const payload = ${JSON.stringify(text)};
  const tag = el.tagName.toLowerCase();
  const fire = (type) => { el.dispatchEvent(new Event(type, { bubbles: true })); };
  const declared = ${JSON.stringify(action)};
  const force = ${force ? 'true' : 'false'};

  // 动作前置检查（照 agent-browser 的"隐藏/禁用/被遮挡时明确失败，不谎报成功"）
  const checkActionability = () => {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 1 || rect.height <= 1) return { ok: false, reason: 'hidden', message: '元素尺寸为 0（隐藏或未布局）' };
    const style = getComputedStyle(el);
    if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) {
      return { ok: false, reason: 'hidden', message: '元素不可见（visibility/display/opacity）' };
    }
    if (el.disabled === true || el.getAttribute('aria-disabled') === 'true') {
      return { ok: false, reason: 'disabled', message: '元素处于禁用状态' };
    }
    if (typeof el.checkVisibility === 'function' && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) === false) {
      return { ok: false, reason: 'hidden', message: 'checkVisibility 判定不可见' };
    }
    if (declared === 'click' || declared === 'setValue' || declared === 'selectOption' || declared === 'submit') {
      const doc = el.ownerDocument;
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const hit = doc.elementFromPoint(cx, cy);
      const isSelf = hit === el || (hit && el.contains(hit));
      if (!isSelf) {
        const label = hit
          ? (hit.tagName.toLowerCase() + (hit.id ? '#' + hit.id : '') + (hit.className ? '.' + String(hit.className).split(' ')[0] : ''))
          : 'null';
        return { ok: false, reason: 'occluded', message: '点击点被其它元素覆盖', occluder: label };
      }
    }
    return { ok: true };
  };

  if (!force) {
    const check = checkActionability();
    if (!check.ok) return check;
  }

  try {
    if (declared === 'click') {
      el.scrollIntoView({ block: 'center', inline: 'center' });
      el.click();
      return { ok: true, via: 'element.click' };
    }
    if (declared === 'setValue') {
      el.scrollIntoView({ block: 'center' });
      if (tag === 'input' || tag === 'textarea') {
        el.focus();
        const proto = tag === 'input' ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
        setter.call(el, payload);
      } else if (el.isContentEditable) {
        el.focus();
        el.textContent = payload;
      } else {
        return { ok: false, reason: 'not-editable' };
      }
      fire('input');
      fire('change');
      return { ok: true, via: 'value-setter', value: (el.value || '').slice(0, 120) };
    }
    if (declared === 'focus') { el.focus(); return { ok: true, via: 'focus' }; }
    if (declared === 'scrollIntoView') {
      el.scrollIntoView({ block: 'center', inline: 'center' });
      return { ok: true, via: 'scroll-into-view' };
    }
    if (declared === 'getText') {
      return { ok: true, text: ((el.innerText || el.value || '') + '').slice(0, 4000) };
    }
    if (declared === 'selectOption') {
      if (tag !== 'select') return { ok: false, reason: 'not-select' };
      el.value = payload;
      fire('input');
      fire('change');
      return { ok: true, via: 'value', value: el.value };
    }
    if (declared === 'submit') {
      const form = tag === 'form' ? el : el.closest('form');
      if (!form) return { ok: false, reason: 'no-form' };
      if (typeof form.requestSubmit === 'function') form.requestSubmit(); else form.submit();
      return { ok: true, via: 'requestSubmit' };
    }
    return { ok: false, reason: 'unsupported-action' };
  } catch (error) {
    return { ok: false, reason: 'exception', message: String(error) };
  }
})()
`;

/**
 * 跨 frame 遮挡探测。
 *
 * 为什么必须单独做：`elementFromPoint` 只在**元素所属文档**内判定。
 * iframe 内的按钮在自己的文档里没被遮挡，但主文档的浮层盖在整个 iframe 上时，
 * iframe 内的检查会通过 —— 点击"成功"，页面却没反应。
 *
 * 这里在主文档里对每个 iframe 的中心点做命中检测，结果按 src 关联到 OOPIF。
 */
const FRAME_HOST_SCRIPT = `
(() => {
  const frames = Array.from(document.querySelectorAll('iframe'));
  return frames.map((frame, index) => {
    const rect = frame.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const info = {
      index,
      src: frame.getAttribute('src') || '',
      // 规范化成绝对 URL：OOPIF 的 url 是绝对的，直接比 src 属性会比不出来
      resolvedSrc: (() => {
        try { return new URL(frame.getAttribute('src') || 'about:blank', location.href).href; } catch (e) { return ''; }
      })(),
      x: rect.left,
      y: rect.top,
      width: rect.width,
      height: rect.height,
      inViewport:
        rect.width > 0 &&
        rect.height > 0 &&
        cx >= 0 &&
        cy >= 0 &&
        cx <= window.innerWidth &&
        cy <= window.innerHeight,
      covered: false,
      coveredBy: null,
    };
    if (!info.inViewport) return info;
    try {
      const hit = document.elementFromPoint(cx, cy);
      const self = hit === frame || (hit !== null && frame.contains(hit));
      info.covered = !self;
      if (!self && hit !== null) {
        const cls = hit.className && typeof hit.className === 'string' ? '.' + hit.className.split(' ')[0] : '';
        info.coveredBy = hit.tagName.toLowerCase() + (hit.id ? '#' + hit.id : '') + cls;
      }
    } catch (e) {
      info.covered = false;
    }
    return info;
  });
})()
`;

interface FrameHostInfo {
  index: number;
  src: string;
  resolvedSrc: string;
  x: number;
  y: number;
  width: number;
  height: number;
  inViewport: boolean;
  covered: boolean;
  coveredBy: string | null;
}

/**
 * 一个 OOPIF 连同它所有祖先 iframe 的遮挡结论。
 *
 * 嵌套 iframe 的遮挡是**传递**的：外层 iframe 被浮层盖住，嵌在它里面的
 * 第二层、第三层同样点不到 —— 而第二层的 elementFromPoint 只看得到父 frame
 * 的文档，永远发现不了主文档里的那层浮层。
 */
interface FrameOcclusion {
  covered: boolean;
  /** 盖住链路的那一层元素 */
  coveredBy?: string;
  /** 被遮挡的那一层（frameId 前 8 位），未遮挡时为空 */
  atFrame?: string;
  /** 从最外层到目标层的 frameId 前 8 位链 */
  path: string[];
}

const EXPECT_SCRIPT = (conditions: { index: number; condition: Omit<ExpectCondition, 'ref'> }[]): string => `
(() => {
  const refs = window.__wmcRefs;
  const conditions = ${JSON.stringify(conditions)};
  const failures = [];
  for (const entry of conditions) {
    const el = refs ? refs[entry.index] : undefined;
    const condition = entry.condition;
    const label = 'e' + entry.index;
    if (condition.exists === true && (!el || !el.isConnected)) { failures.push(label + ': 元素不存在'); continue; }
    if (!el || !el.isConnected) continue;
    const text = ((el.innerText || el.textContent || '') + '').replace(/\\s+/g, ' ').trim();
    if (typeof condition.text === 'string' && text.indexOf(condition.text) < 0) {
      failures.push(label + ': 文本不含 ' + JSON.stringify(condition.text));
    }
    if (typeof condition.value === 'string' && String(el.value || '') !== condition.value) {
      failures.push(label + ': value 不是 ' + JSON.stringify(condition.value));
    }
    if (typeof condition.checked === 'boolean' && Boolean(el.checked) !== condition.checked) {
      failures.push(label + ': checked 不是 ' + condition.checked);
    }
    if (condition.attribute) {
      const actual = el.getAttribute(condition.attribute.name);
      if (actual !== condition.attribute.value) {
        failures.push(label + ': 属性 ' + condition.attribute.name + ' 不是 ' + JSON.stringify(condition.attribute.value));
      }
    }
  }
  return { ok: failures.length === 0, failures };
})()
`;

interface FrameTreeNode {
  frame: { id: string; parentId?: string; url: string; name?: string; securityOrigin?: string };
  childFrames?: FrameTreeNode[];
}

interface EvaluationResult {
  result?: { value?: unknown; description?: string };
  exceptionDetails?: { text?: string; exception?: { description?: string } };
}

export class PageController {
  readonly #client: CdpClient;
  readonly #sessionId: string;
  readonly targetId: string;
  #snapshotSeq = 0;
  #url = '';
  /** 跨站 iframe（OOPIF）：frameId -> 独立 session */
  readonly #frameSessions = new Map<string, FrameSessionInfo>();
  /**
   * 全局 ref 序号 -> 真实执行位置。
   *
   * 对调用方 ref 仍是 `@b3:e12`，但 e12 是**合并后**的全局序号；
   * 真正的 localIndex 是各自 frame 内 __wmcRefs 的下标。
   * 这样跨 frame 操作对上层完全透明。
   */
  #refMap = new Map<number, { sessionId: string; localIndex: number; frame: string }>();
  #oopifAttached = 0;
  #oopifDetached = 0;
  /** 已确认本页面没有跨域子 frame，避免每次快照都查 frameTree */
  #noCrossOriginFrame = false;

  private constructor(client: CdpClient, sessionId: string, targetId: string) {
    this.#client = client;
    this.#sessionId = sessionId;
    this.targetId = targetId;
  }

  static async attach(client: CdpClient, targetId: string): Promise<PageController> {
    const attached = await client.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });
    const page = new PageController(client, attached.sessionId, targetId);
    await page.#client.send('Page.enable', {}, { sessionId: page.#sessionId });
    await page.#client.send('Runtime.enable', {}, { sessionId: page.#sessionId });
    await page.#enableOopifAutoAttach();
    return page;
  }

  /**
   * 让跨站 iframe 以独立 target 自动附着。
   *
   * 这里有两个必须同时满足的条件，实测记录：
   *  1. `flatten: true` —— 不 flatten 的话新 target 要单独开 WebSocket，没法复用连接；
   *  2. autoAttach 是**按 session 层级**生效的。只在 root session 上开，只能收到
   *     直接子 target（page / service_worker）；OOPIF 是 **page 的子 target**，
   *     必须在 page session 上再开一次才会冒出来。
   *
   * `waitForDebuggerOnStart: false` 是故意的：true 会让 iframe 停在启动前，
   * 必须在另一个 session 里手动 runIfWaitingForDebugger，多一个失败点而没收益。
   */
  async #enableOopifAutoAttach(): Promise<void> {
    this.#client.on('Target.attachedToTarget', (params, fromSessionId) => {
      // 只接管"本 page 的子树"：主 session，或已经认识的某个 OOPIF session。
      // 别的 tab 的 iframe 与我们无关。
      if (fromSessionId !== this.#sessionId && !this.#isFrameSession(fromSessionId ?? '')) return;
      const info = (params['targetInfo'] ?? {}) as Record<string, unknown>;
      if (info['type'] !== 'iframe') return;
      const frameId = String(info['targetId'] ?? info['id'] ?? '');
      const sessionId = String(params['sessionId'] ?? '');
      if (frameId === '' || sessionId === '') return;
      this.#frameSessions.set(frameId, {
        frameId,
        sessionId,
        url: String(info['url'] ?? ''),
        snapshotFailed: false,
        parentSessionId: fromSessionId ?? this.#sessionId,
      });
      this.#oopifAttached += 1;

      // 关键：autoAttach 只对"直接子 target"生效。不在新 session 上再开一次，
      // 跨站 iframe 里再套跨站 iframe 时第三层永远收不到。
      void this.#client
        .send(
          'Target.setAutoAttach',
          { autoAttach: true, waitForDebuggerOnStart: false, flatten: true },
          { sessionId, timeoutMs: 8_000 },
        )
        .catch(() => undefined);
    });

    this.#client.on('Target.detachedFromTarget', (params) => {
      const sessionId = String(params['sessionId'] ?? '');
      // 连同以它作为父的整棵子树一起摘掉（父 frame 没了，子 frame 也不存在）
      const doomed = [sessionId];
      for (let guard = 0; guard < 8; guard += 1) {
        let grew = false;
        for (const frame of this.#frameSessions.values()) {
          if (doomed.includes(frame.parentSessionId) && !doomed.includes(frame.sessionId)) {
            doomed.push(frame.sessionId);
            grew = true;
          }
        }
        if (!grew) break;
      }
      for (const [frameId, frame] of [...this.#frameSessions]) {
        if (doomed.includes(frame.sessionId)) {
          this.#frameSessions.delete(frameId);
          this.#oopifDetached += 1;
        }
      }
    });

    try {
      await this.#client.send(
        'Target.setAutoAttach',
        { autoAttach: true, waitForDebuggerOnStart: false, flatten: true },
        { sessionId: this.#sessionId, timeoutMs: 10_000 },
      );
    } catch {
      // 老版本 / 受限环境不支持就算了：退化成"只操作主文档 + 跨域计数披露"
    }
  }

  #isFrameSession(sessionId: string): boolean {
    if (sessionId === '') return false;
    for (const frame of this.#frameSessions.values()) {
      if (frame.sessionId === sessionId) return true;
    }
    return false;
  }

  /**
   * 等 OOPIF 附着完成。
   *
   * `Target.attachedToTarget` 是异步事件，导航刚结束就快照可能还没收到。
   * 代价控制：只有"目前没有任何 OOPIF"且"页面确实有跨域子 frame"时才等，
   * 一旦确认本页没有跨域 frame 就缓存结论，后续快照零额外开销。
   */
  async #settleOopif(): Promise<void> {
    if (this.#frameSessions.size > 0 || this.#noCrossOriginFrame) return;

    for (let attempt = 0; attempt < 3; attempt += 1) {
      // 注意：`Page.getFrameTree` **看不到**跨进程子 frame（实测只返回主文档那一个），
      // 所以判断"有没有 OOPIF"只能用 Target.getTargets —— 它会把 iframe 列出来。
      let count = 0;
      try {
        const listed = await this.#client.send<{ targetInfos?: { type?: string }[] }>('Target.getTargets', {});
        count = (listed.targetInfos ?? []).filter((item) => item.type === 'iframe').length;
      } catch {
        return;
      }

      if (count === 0) {
        this.#noCrossOriginFrame = true;
        return;
      }
      if (this.#frameSessions.size > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }

  /**
   * 探测每个 OOPIF 的宿主 iframe 是否被遮挡。
   *
   * 关键：宿主 iframe 在**它父级 frame 的文档**里，而不是永远在主文档里。
   * A 站嵌 B 站、B 站又嵌 C 站时，C 的宿主 iframe 只存在于 B 的文档中，
   * 只在主文档里 querySelectorAll('iframe') 永远找不到第二层的宿主 ——
   * 所以按 parentSessionId 分组，逐组在对应文档里求值。
   *
   * 关联方式：iframe 的规范化 src 与 OOPIF 的 url 比对（同 src 多个时按顺序分配，
   * 用过的不再复用）。比不出来就不放进结果——无法判定时不该阻断动作。
   */
  async #frameHostStates(): Promise<Map<string, FrameHostInfo>> {
    const result = new Map<string, FrameHostInfo>();
    if (this.#frameSessions.size === 0) return result;

    await this.#refreshFrameUrls();

    // 父 session -> 挂在它下面的 OOPIF 列表
    const byParent = new Map<string, FrameSessionInfo[]>();
    for (const frame of this.#frameSessions.values()) {
      const list = byParent.get(frame.parentSessionId) ?? [];
      list.push(frame);
      byParent.set(frame.parentSessionId, list);
    }

    for (const [parentSessionId, children] of byParent) {
      let hosts: FrameHostInfo[] = [];
      try {
        const raw = await this.evaluateIn<FrameHostInfo[]>(parentSessionId, FRAME_HOST_SCRIPT, 8_000);
        hosts = Array.isArray(raw) ? raw : [];
      } catch {
        // 父 frame 已经 detach / 渲染进程崩了：整组跳过（判不了 ≠ 遮挡）
        continue;
      }
      if (hosts.length === 0) continue;

      const used = new Set<number>();
      const pick = (frame: FrameSessionInfo): FrameHostInfo | undefined => {
        if (frame.url === '') return undefined;
        // OOPIF 的 url 可能带额外参数，前缀匹配兜一层
        return (
          hosts.find((item) => !used.has(item.index) && item.resolvedSrc === frame.url) ??
          hosts.find((item) => !used.has(item.index) && item.resolvedSrc.startsWith(frame.url))
        );
      };

      for (const frame of children) {
        const hit = pick(frame);
        if (hit === undefined) continue;
        used.add(hit.index);
        result.set(frame.frameId, hit);
      }

      // 顺序兜底：URL 完全对不上时按 DOM 顺序分配剩余 iframe。
      // 单文档单跨域 iframe（最常见）下这个兜底就是准确的。
      for (const frame of children) {
        if (result.has(frame.frameId)) continue;
        const candidate = hosts.find((item) => !used.has(item.index));
        if (candidate === undefined) break;
        used.add(candidate.index);
        result.set(frame.frameId, candidate);
      }
    }

    return result;
  }

  /**
   * OOPIF 刚附着时 targetInfo.url 常常是空串（实测），先补一次 URL，
   * 否则 src 匹配永远对不上，遮挡检测形同虚设。
   */
  async #refreshFrameUrls(): Promise<void> {
    if (![...this.#frameSessions.values()].some((frame) => frame.url === '')) return;
    try {
      const listed = await this.#client.send<{
        targetInfos?: { type?: string; targetId?: string; url?: string }[];
      }>('Target.getTargets', {});
      for (const info of listed.targetInfos ?? []) {
        if (info.type !== 'iframe') continue;
        const frame = this.#frameSessions.get(info.targetId ?? '');
        if (frame !== undefined && frame.url === '' && (info.url ?? '').length > 0) {
          frame.url = String(info.url);
        }
      }
    } catch {
      // 补不到就靠顺序兜底
    }
  }

  #frameBySession(sessionId: string): FrameSessionInfo | undefined {
    for (const frame of this.#frameSessions.values()) {
      if (frame.sessionId === sessionId) return frame;
    }
    return undefined;
  }

  /**
   * 沿 parentSessionId 往上走到主文档，逐层查宿主遮挡。
   *
   * 从最外层往里查：外层被盖住，内层必然也点不到（传递遮挡）。
   */
  #occlusionOf(frameId: string, states: Map<string, FrameHostInfo>): FrameOcclusion {
    const chain: FrameSessionInfo[] = [];
    let current = this.#frameSessions.get(frameId);
    for (let guard = 0; guard < 8 && current !== undefined; guard += 1) {
      chain.unshift(current);
      current = this.#frameBySession(current.parentSessionId);
    }
    const path = chain.map((frame) => frame.frameId.slice(0, 8));

    for (const frame of chain) {
      const host = states.get(frame.frameId);
      if (host?.covered === true) {
        return { covered: true, coveredBy: host.coveredBy ?? '未知元素', atFrame: frame.frameId.slice(0, 8), path };
      }
    }
    return { covered: false, path };
  }

  get sessionId(): string {
    return this.#sessionId;
  }

  get url(): string {
    return this.#url;
  }

  async evaluate<T>(expression: string, timeoutMs = 20_000): Promise<T> {
    return this.evaluateIn<T>(this.#sessionId, expression, timeoutMs);
  }

  /** 在指定 session（主文档或某个 OOPIF）里求值 */
  private async evaluateIn<T>(sessionId: string, expression: string, timeoutMs = 20_000): Promise<T> {
    const raw =
      (await this.#client.send<EvaluationResult>(
        'Runtime.evaluate',
        { expression, returnByValue: true, awaitPromise: true, userGesture: true },
        { sessionId, timeoutMs },
      )) ?? {};
    if (raw.exceptionDetails !== undefined) {
      const detail = raw.exceptionDetails.exception?.description ?? raw.exceptionDetails.text ?? '未知异常';
      throw new CdpError('CDP_EVAL_FAILED', detail.split('\n')[0] ?? detail);
    }
    return raw.result?.value as T;
  }

  async navigate(url: string, timeoutMs = 30_000): Promise<{ url: string; title: string }> {
    // 导航会销毁所有 frame，旧 session 映射与 ref 全部作废
    this.#frameSessions.clear();
    this.#refMap.clear();
    this.#noCrossOriginFrame = false;
    await this.#client.send('Page.navigate', { url }, { sessionId: this.#sessionId, timeoutMs });
    // 等 load 事件；超时不代表失败（可能是 SPA 长轮询），由调用方决定是否重试
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => resolve(), Math.min(timeoutMs, 15_000));
      if (typeof timer.unref === 'function') timer.unref();
      const listener = (_params: Record<string, unknown>, sessionId?: string): void => {
        if (sessionId !== undefined && sessionId !== this.#sessionId) return;
        clearTimeout(timer);
        resolve();
      };
      this.#client.on('Page.loadEventFired', listener);
    });
    const info = await this.evaluate<{ url: string; title: string }>(
      '({ url: location.href, title: document.title })',
    );
    this.#url = info.url;
    return info;
  }

  async snapshot(options: { maxNodes?: number; maxDepth?: number } = {}): Promise<SnapshotResult> {
    const maxNodes = options.maxNodes ?? 600;
    const maxDepth = options.maxDepth ?? 12;
    interface RawNode {
      ref: number;
      role: string;
      name: string;
      depth: number;
      states: string[];
      actions: string[];
      value: string;
      bounds: { x: number; y: number; width: number; height: number } | null;
      tag: string;
      id: string;
      frame?: string;
    }
    interface RawSnapshot {
      nodes: RawNode[];
      truncated: boolean;
      blockedFrames?: number;
      url: string;
      title: string;
    }

    // 导航刚结束时 OOPIF 可能还没 attach；没有这一步会"第一次快照看不到 iframe"
    await this.#settleOopif();

    const script = SNAPSHOT_SCRIPT(maxNodes, maxDepth);
    const readFrame = async (sessionId: string): Promise<RawSnapshot> => {
      const value = (await this.evaluateIn<RawSnapshot>(sessionId, script)) ?? ({} as RawSnapshot);
      return {
        nodes: Array.isArray(value.nodes) ? value.nodes : [],
        truncated: value.truncated === true,
        blockedFrames: typeof value.blockedFrames === 'number' ? value.blockedFrames : 0,
        url: value.url ?? '',
        title: value.title ?? '',
      };
    };

    const main = await readFrame(this.#sessionId);
    // 父文档里 iframe 是否被浮层盖住 —— iframe 自己看不到这件事
    const hostStates = await this.#frameHostStates();

    // 跨站 iframe：各自在独立 session 里跑同一脚本，然后按顺序拼成一份全局编号
    const frameSnapshots: { frame: string; frameId: string; sessionId: string; raw: RawSnapshot }[] = [];
    let oopifFailed = 0;
    for (const frame of this.#frameSessions.values()) {
      if (frame.snapshotFailed) {
        oopifFailed += 1;
        continue;
      }
      try {
        const raw = await readFrame(frame.sessionId);
        frameSnapshots.push({ frame: frame.frameId.slice(0, 8), frameId: frame.frameId, sessionId: frame.sessionId, raw });
      } catch {
        // 渲染进程崩溃 / frame 已销毁：标记后不再重试，避免每次快照都白等
        frame.snapshotFailed = true;
        oopifFailed += 1;
      }
    }

    this.#snapshotSeq += 1;
    const snapshotId = this.#snapshotSeq;
    this.#url = main.url;

    const refMap = new Map<number, { sessionId: string; localIndex: number; frame: string }>();
    const nodes: SnapshotResult['nodes'] = [];
    let truncated = main.truncated;

    const merge = (raw: RawSnapshot, sessionId: string, frame: string, hostFrameId: string): void => {
      // 遮挡是整条 iframe 链的事：外层被盖住，内层也跟着不可达
      const verdict = hostFrameId === '' ? undefined : this.#occlusionOf(hostFrameId, hostStates);
      for (const node of raw.nodes) {
        // 全局序号必须由合并顺序决定，不能用各 frame 自己的 ref
        const globalIndex = nodes.length;
        refMap.set(globalIndex, { sessionId, localIndex: node.ref, frame });
        nodes.push({
          ...node,
          ref: formatBrowserRef(snapshotId, globalIndex),
          frame,
          // 只在真被遮挡时才加这些字段，避免每条节点都背几个假值
          ...(verdict?.covered === true
            ? {
                hostCovered: true,
                hostCoveredBy: verdict.coveredBy ?? '未知元素',
                // 遮挡发生在祖先层时，和节点自己的 frame 不是一个 —— 调用方需要知道盖的是哪一层
                ...(verdict.atFrame !== undefined ? { hostCoveredAt: verdict.atFrame } : {}),
              }
            : {}),
        });
      }
      if (raw.truncated) truncated = true;
    };

    merge(main, this.#sessionId, '', '');
    for (const item of frameSnapshots) merge(item.raw, item.sessionId, item.frame, item.frameId);
    this.#refMap = refMap;

    // 同源 iframe 由脚本内联展开（blockedFrames=0）；跨域的那部分现在由 OOPIF 接管，
    // 只有"跨域且附着/求值失败"的才真正算 blocked。
    const sameOriginBlocked = main.blockedFrames ?? 0;
    const oopifOk = frameSnapshots.length;

    return {
      snapshotId,
      url: main.url,
      title: main.title,
      nodes,
      nodeCount: nodes.length,
      truncated,
      blockedFrames: oopifFailed + Math.max(0, sameOriginBlocked - oopifOk),
      oopifFrames: oopifOk,
      capturedAt: new Date().toISOString(),
      refHint:
        `refs are only valid for snapshot b${snapshotId};导航或 DOM 重建后必须重新快照。` +
        (oopifOk > 0
          ? `跨站 iframe 已合并 ${oopifOk} 个（节点带 frame 字段）；跨 frame 的 depth 不成树，按 frame 分组看。`
          : ''),
    };
  }

  async act(ref: string, action: ActAction, options: ActOptions = {}): Promise<Record<string, unknown>> {
    const parsed = parseBrowserRef(ref);
    if (parsed === null) {
      throw new CdpError('INVALID_PARAMS', `ref 必须形如 @b3:e12（收到 '${ref}'）`);
    }
    if (parsed.snapshotId !== this.#snapshotSeq) {
      throw new CdpError(
        'STALE_REF',
        `ref ${ref} 属于快照 b${parsed.snapshotId}，当前是 b${this.#snapshotSeq}；请重新快照`,
      );
    }

    // 全局 ref 序号 -> 真实执行位置（主文档或某个 OOPIF session）
    const locate = (index: number, label: string): { sessionId: string; localIndex: number; frame: string } => {
      const hit = this.#refMap.get(index);
      if (hit === undefined) {
        throw new CdpError(
          'STALE_REF',
          `${label} 在当前快照里没有对应元素（DOM 可能已重建），请重新调用 browser.cdp.snapshot`,
        );
      }
      return hit;
    };

    if (options.expect !== undefined && options.expect.length > 0) {
      // 断言可能分布在不同的 frame，按 session 分组，每组一次求值
      const bySession = new Map<string, { index: number; condition: Record<string, unknown> }[]>();
      for (const condition of options.expect) {
        const expectRef = parseBrowserRef(condition.ref);
        if (expectRef === null) {
          throw new CdpError('INVALID_PARAMS', `expect.ref 非法：'${condition.ref}'`);
        }
        if (expectRef.snapshotId !== this.#snapshotSeq) {
          throw new CdpError('STALE_REF', `expect.ref ${condition.ref} 属于旧快照，请重新快照`);
        }
        const located = locate(expectRef.index, `expect.ref ${condition.ref}`);
        const { ref: _ignored, ...rest } = condition;
        const bucket = bySession.get(located.sessionId) ?? [];
        bucket.push({ index: located.localIndex, condition: rest as Record<string, unknown> });
        bySession.set(located.sessionId, bucket);
      }

      const failures: string[] = [];
      for (const [sessionId, conditions] of bySession) {
        const checked = await this.evaluateIn<{ ok: boolean; failures: string[] }>(
          sessionId,
          // EXPECT_SCRIPT 的第二参数类型是 ExpectCondition 子集，这里做一次收窄
          EXPECT_SCRIPT(conditions as unknown as { index: number; condition: Omit<ExpectCondition, 'ref'> }[]),
        );
        if (!checked.ok) failures.push(...checked.failures);
      }
      if (failures.length > 0) {
        throw new CdpError('GUARD_ASSERTION_FAILED', `动作前断言失败：${failures.join('；')}`);
      }
    }

    const target = locate(parsed.index, ref);

    // 跨 frame 遮挡：iframe 内部的 elementFromPoint 看不到父文档的浮层，
    // 所以必须在父文档里对 iframe 宿主做一次命中检测，否则会"点成功但没反应"。
    const needsPhysicalCheck =
      action === 'click' || action === 'setValue' || action === 'selectOption' || action === 'submit';
    if (target.frame !== '' && needsPhysicalCheck && options.force !== true) {
      const frameEntry = [...this.#frameSessions.values()].find((item) => item.frameId.slice(0, 8) === target.frame);
      if (frameEntry !== undefined) {
        const hosts = await this.#frameHostStates();
        // 沿 iframe 链一路往上查：外层被盖住，内层同样点不到
        const verdict = this.#occlusionOf(frameEntry.frameId, hosts);
        if (verdict.covered) {
          const where =
            verdict.atFrame !== undefined && verdict.atFrame !== target.frame
              ? `外层 iframe ${verdict.atFrame} 被 ${verdict.coveredBy ?? '未知元素'} 遮挡，嵌套在其中的 frame ${target.frame} 同样不可达`
              : `元素所在的跨站 iframe 被父文档的 ${verdict.coveredBy ?? '未知元素'} 遮挡`;
          throw new CdpError('OCCLUDED', `${where}，点击不会到达；请先关闭浮层，或用 force=true 明确承担点空的风险`);
        }
      }
    }

    const resolved = await this.evaluateIn<{ ok: boolean; reason?: string; tag?: string; text?: string }>(
      target.sessionId,
      RESOLVE_SCRIPT(target.localIndex),
    );
    if (!resolved.ok) {
      const reason = resolved.reason ?? 'unknown';
      throw new CdpError(
        'STALE_REF',
        reason === 'no-snapshot'
          ? '页面已导航或未快照，ref 失效；请重新调用 browser.cdp.snapshot'
          : `${ref} 元素已从 DOM 移除，请重新快照`,
      );
    }

    const result = await this.evaluateIn<{
      ok: boolean;
      reason?: string;
      via?: string;
      value?: string;
      text?: string;
      message?: string;
      occluder?: string;
    }>(target.sessionId, ACT_SCRIPT(target.localIndex, action, options.text ?? '', options.force === true));

    if (!result.ok) {
      if (result.reason === 'occluded') {
        throw new CdpError(
          'OCCLUDED',
          `点击点被 ${String((result as { occluder?: string }).occluder ?? '其它元素')} 覆盖，未执行动作；` +
            '请先关闭遮挡层/滚动到可见位置，或用 force=true 明确承担点错的风险',
        );
      }
      if (result.reason === 'hidden' || result.reason === 'disabled') {
        throw new CdpError('INVALID_PARAMS', `元素当前不可操作（${result.reason}）：${String((result as { message?: string }).message ?? '')}`);
      }
      if (result.reason === 'unsupported-action') {
        throw new CdpError('INVALID_PARAMS', `该元素不支持 ${action}`);
      }
      if (result.reason === 'not-editable' || result.reason === 'not-select' || result.reason === 'no-form') {
        throw new CdpError('INVALID_PARAMS', `该元素不支持 ${action}（原因是 ${result.reason}）`);
      }
      throw new CdpError('STALE_REF', `动作失败：${result.reason}${result.message !== undefined ? ` ${result.message}` : ''}`);
    }

    return {
      ref,
      action,
      via: result.via ?? 'unknown',
      // 空字符串表示主文档；否则是该 OOPIF 的短 frameId
      frame: target.frame,
      resolved: { tag: resolved.tag ?? '', fingerprint: resolved.text ?? '' },
      readback: { value: result.value ?? '', text: result.text ?? '' },
    };
  }

  /**
   * 往 file input 塞本地文件（CL-024）。
   *
   * 走 `DOM.setFileInputFiles` + objectId：`Runtime.evaluate` 用 `returnByValue:false`
   * 拿到元素的 objectId，再交给 DOM 域。这样跨 frame（OOPIF）也能用——
   * objectId 属于对应 session 的 JS 上下文。
   *
   * 路径策略（存在性/绝对路径/是否越界）由调用方在进这里之前校验完；
   * 这里只负责"塞进去并回读确认"。
   */
  async upload(
    ref: string,
    files: readonly string[],
  ): Promise<{ ref: string; frame: string; count: number; names: string[] }> {
    const parsed = parseBrowserRef(ref);
    if (parsed === null) {
      throw new CdpError('INVALID_PARAMS', `ref 必须形如 @b3:e12（收到 '${ref}'）`);
    }
    if (parsed.snapshotId !== this.#snapshotSeq) {
      throw new CdpError(
        'STALE_REF',
        `ref ${ref} 属于快照 b${parsed.snapshotId}，当前是 b${this.#snapshotSeq}；请重新快照`,
      );
    }
    const target = this.#refMap.get(parsed.index);
    if (target === undefined) {
      throw new CdpError('STALE_REF', `${ref} 在当前快照里没有对应元素，请重新快照`);
    }
    if (files.length === 0) {
      throw new CdpError('INVALID_PARAMS', 'files 不能为空');
    }

    await this.#client.send('DOM.enable', {}, { sessionId: target.sessionId, timeoutMs: 10_000 });

    const handle = await this.#client.send<{ result?: { objectId?: string; description?: string } }>(
      'Runtime.evaluate',
      { expression: `window.__wmcRefs[${target.localIndex}]`, returnByValue: false },
      { sessionId: target.sessionId, timeoutMs: 15_000 },
    );
    const objectId = handle.result?.objectId;
    if (objectId === undefined) {
      throw new CdpError('STALE_REF', `${ref} 已不是可访问的对象（可能已从 DOM 移除），请重新快照`);
    }

    try {
      await this.#client.send(
        'DOM.setFileInputFiles',
        { files: [...files], objectId },
        { sessionId: target.sessionId, timeoutMs: 30_000 },
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // CDP 自己会拒非 file input（实测：Node is not a file input element）
      if (message.includes('not a file input')) {
        throw new CdpError('INVALID_PARAMS', `${ref} 不是 file input 元素，无法设置文件`);
      }
      throw error;
    }

    // 回读：setFileInputFiles 成功不代表页面真的认了（被 onchange 重置等）
    const check = await this.evaluateIn<{ count: number; names: string[] }>(
      target.sessionId,
      `(() => {
        const el = window.__wmcRefs[${target.localIndex}];
        if (!el || !el.files) return { count: 0, names: [] };
        return { count: el.files.length, names: Array.from(el.files).map((f) => f.name) };
      })()`,
    );

    return { ref, frame: target.frame, count: check.count, names: Array.isArray(check.names) ? check.names : [] };
  }

  /**
   * 等待页面条件（服务端阻塞，最多 timeoutMs）。
   *
   * 与调用方自己轮询快照的区别：一次调用完成等待，不用每次把整棵语义树传一遍。
   * 条件在页内求值（selector / 文本 / URL 片段），任一满足即返回。
   */
  async wait(options: {
    selector?: string;
    text?: string;
    urlContains?: string;
    timeoutMs?: number;
    pollMs?: number;
  }): Promise<{ matched: boolean; waitedMs: number; reason?: string }> {
    const timeoutMs = Math.min(Math.max(options.timeoutMs ?? 10_000, 200), 60_000);
    const pollMs = Math.min(Math.max(options.pollMs ?? 250, 100), 2_000);
    if (
      (options.selector ?? '').length === 0 &&
      (options.text ?? '').length === 0 &&
      (options.urlContains ?? '').length === 0
    ) {
      throw new CdpError('INVALID_PARAMS', 'wait 至少需要一个条件（selector / text / urlContains）');
    }

    const script = `
(async () => {
  const deadline = Date.now() + ${timeoutMs};
  const selector = ${JSON.stringify(options.selector ?? '')};
  const needle = ${JSON.stringify(options.text ?? '')};
  const urlPart = ${JSON.stringify(options.urlContains ?? '')};
  const started = Date.now();
  const check = () => {
    if (urlPart.length > 0 && location.href.indexOf(urlPart) < 0) return false;
    if (selector.length > 0 && document.querySelector(selector) === null) return false;
    if (needle.length > 0) {
      const body = document.body ? (document.body.innerText || '') : '';
      if (body.indexOf(needle) < 0) return false;
    }
    return true;
  };
  if (check()) return { matched: true, waitedMs: 0 };
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, ${pollMs}));
    if (check()) return { matched: true, waitedMs: Date.now() - started };
  }
  return { matched: false, waitedMs: Date.now() - started, reason: 'timeout' };
})()
`;

    // 条件可能只存在于某个跨站 iframe 里：所有 session 并发等，谁先满足算谁
    const sessions = [this.#sessionId, ...[...this.#frameSessions.values()].map((frame) => frame.sessionId)];
    const attempts = sessions.map((sessionId) =>
      this.evaluateIn<{ matched: boolean; waitedMs: number; reason?: string; frame?: string }>(
        sessionId,
        script,
        timeoutMs + 5_000,
      ).then((value) => ({
        ...value,
        // 空字符串表示主文档
        frame: sessionId === this.#sessionId ? '' : ([...this.#frameSessions.values()].find((f) => f.sessionId === sessionId)?.frameId.slice(0, 8) ?? ''),
      })),
    );

    return new Promise((resolve) => {
      let settled = false;
      for (const attempt of attempts) {
        attempt.then((value) => {
          if (settled) return;
          if (value.matched) {
            settled = true;
            resolve(value);
          }
        }).catch(() => {
          // 单个 frame 求值失败（被销毁等）不影响其它 frame
        });
      }
      // 全部超时 / 全失败：等第一个结果即可（它的 waitedMs 最接近真实等待）
      Promise.allSettled(attempts).then((results) => {
        if (settled) return;
        settled = true;
        const first = results.find((item) => item.status === 'fulfilled');
        resolve(
          first?.status === 'fulfilled'
            ? first.value
            : { matched: false, waitedMs: timeoutMs, reason: 'timeout' },
        );
      });
    });
  }

  /**
   * 列出 frame 树。
   *
   * 两个数据源必须合并：
   *  - `Page.getFrameTree` 只有**同进程**的 frame（同源 iframe 在这里）；
   *  - 跨站 iframe 是独立 target，只在 `Target.getTargets` 里出现，且主树的
   *    childFrames 里完全没有它的位置。
   *
   * `operable` 才是关键字段：主文档 / 同源内联 / 已附着的 OOPIF 都能操作，
   * 其余是真正的盲区。
   */
  async frames(): Promise<
    {
      frameId: string;
      parentId: string;
      url: string;
      name: string;
      sameOrigin: boolean;
      oopif: boolean;
      operable: boolean;
    }[]
  > {
    const tree = await this.#client.send<{ frameTree?: FrameTreeNode }>(
      'Page.getFrameTree',
      {},
      { sessionId: this.#sessionId, timeoutMs: 10_000 },
    );
    if (tree?.frameTree === undefined) {
      throw new CdpError('CDP_FAILED', 'Page.getFrameTree 未返回 frameTree');
    }

    const rootOrigin = tree.frameTree.frame.securityOrigin ?? (await this.evaluate<string>('location.origin'));
    const collected: {
      frameId: string;
      parentId: string;
      url: string;
      name: string;
      sameOrigin: boolean;
      oopif: boolean;
      operable: boolean;
    }[] = [];

    const walk = (node: FrameTreeNode): void => {
      const frame = node.frame;
      const origin = frame.securityOrigin ?? '';
      const isRoot = frame.parentId === undefined || frame.parentId === '';
      const sameOrigin = isRoot ? true : origin !== '' && origin === rootOrigin;
      const oopif = this.#frameSessions.has(frame.id);
      collected.push({
        frameId: frame.id,
        parentId: frame.parentId ?? '',
        url: frame.url,
        name: frame.name ?? '',
        sameOrigin,
        oopif,
        operable: isRoot || sameOrigin || oopif,
      });
      for (const child of node.childFrames ?? []) walk(child);
    };
    walk(tree.frameTree);

    // 补上跨站 iframe：它们不在上面的树里
    try {
      const listed = await this.#client.send<{
        targetInfos?: { type?: string; targetId?: string; url?: string; title?: string }[];
      }>('Target.getTargets', {});
      const known = new Set(collected.map((item) => item.frameId));
      for (const info of listed.targetInfos ?? []) {
        if (info.type !== 'iframe') continue;
        const frameId = info.targetId ?? '';
        if (frameId === '' || known.has(frameId)) continue;
        const session = this.#frameSessions.get(frameId);
        // 父 frame 由"事件来源 session"反查：主 session → 主文档 frame；
        // 某个 OOPIF session → 那个 OOPIF 的 frameId。嵌套层级因此才是真的。
        let parentId = tree.frameTree.frame.id;
        if (session !== undefined && session.parentSessionId !== this.#sessionId) {
          for (const parent of this.#frameSessions.values()) {
            if (parent.sessionId === session.parentSessionId) {
              parentId = parent.frameId;
              break;
            }
          }
        }
        collected.push({
          frameId,
          parentId,
          url: session !== undefined && session.url !== '' ? session.url : (info.url ?? ''),
          name: info.title ?? '',
          sameOrigin: false,
          oopif: session !== undefined,
          operable: session !== undefined,
        });
      }
    } catch {
      // getTargets 失败就只返回同进程 frame，不影响主流程
    }

    return collected;
  }

  async screenshot(): Promise<{ path: string; bytes: number }> {
    const shot = await this.#client.send<{ data: string }>(
      'Page.captureScreenshot',
      { format: 'png', captureBeyondViewport: false },
      { sessionId: this.#sessionId, timeoutMs: 30_000 },
    );
    const buffer = Buffer.from(shot.data, 'base64');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const file = path.join(os.tmpdir(), `win-mcp-web-${stamp}.png`);
    writeFileSync(file, buffer);
    return { path: file, bytes: buffer.length };
  }

  async closeTarget(): Promise<void> {
    await this.#client.send('Target.closeTarget', { targetId: this.targetId });
  }
}

export function formatBrowserRef(snapshotId: number, index: number): string {
  return `@b${snapshotId}:e${index}`;
}

export function parseBrowserRef(value: string): { snapshotId: number; index: number } | null {
  const matched = /^@b(\d+):e(\d+)$/.exec(value);
  if (matched === null) return null;
  return { snapshotId: Number(matched[1]), index: Number(matched[2]) };
}

/** 找到第一个 page 类型 target（跳过 devtools / service worker） */
export function pickPageTarget(targets: readonly CdpTarget[]): CdpTarget | null {
  return targets.find((target) => target.type === 'page') ?? null;
}

export { targetIdOf } from './cdp.js';

export { listTargets };