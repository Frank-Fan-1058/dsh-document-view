// Client half of the optional SuperDoc integration.
//
// SuperDoc gives the Word tab a real Word-like editor (its toolbar, its pagination,
// its editing engine). It is never bundled with this plugin: the host half serves
// the copy of `superdoc` that the user's own package manager installed, and this
// half only loads it at runtime. When it is not installed, this view explains how
// to add it and the built-in text editor stays available through the view switcher.
//
// Licensing: SuperDoc's editor is AGPL-3.0 and its DOCX engine is proprietary and
// non-redistributable — hence this split. See NOTICE.md.
// 2026-11-30 用户要求「不分页」：SuperDoc 的 `web` 视图走浏览器常规流重排
// （没有分页边界、页眉页脚与页码），重排成本远低于分页打印引擎——这是本机
// 编辑卡顿的主要开关。改成 'print' 就回到分页视图，`flowMode` 与视角缩放会
// 一起切回去。
export const SUPERDOC_LAYOUT = 'web';
const WEB_LAYOUT = SUPERDOC_LAYOUT === 'web';

export const SUPERDOC_EDITOR_ID = 'dsh-document-view/superdoc-editor';
export const SUPERDOC_EXTENSIONS = ['docx'];
export const SUPERDOC_STATUS_ROUTE = 'api/dsh-document-view/superdoc/status';
export const SUPERDOC_UI_BASE = 'api/dsh-document-view/superdoc/ui';
export const SUPERDOC_ENGINE_BASE = 'api/dsh-document-view/superdoc/engine';
export const SUPERDOC_ENGINE_FLAG = 'SUPERDOC_ENGINE_CDN_BASE_URL';
export const SUPERDOC_LOAD_TIMEOUT_MS = 60000;

export const SUPERDOC_STYLE_ELEMENT_ID = 'dsh-document-view-superdoc-styles';

let statusPromise;

/** One shared probe of the host route; the answer cannot change while the page lives. */
export function superdocStatus(fetchImpl) {
  if (statusPromise === undefined) {
    statusPromise = Promise.resolve()
      .then(() => fetchImpl(SUPERDOC_STATUS_ROUTE, { credentials: 'same-origin' }))
      .then(async response => (response.ok ? await response.json() : { ok: false, available: false, reason: 'status-' + response.status }))
      .catch(error => ({ ok: false, available: false, reason: String(error?.message ?? error) }));
  }
  return statusPromise;
}

/** Test hook: forget the cached probe (used by the verification script). */
export function resetSuperdocStatus() {
  statusPromise = undefined;
}

export function superdocBaseUrl(base, relative) {
  return `${base}/${String(relative).replace(/^\/+/, '')}`;
}

/**
 * SuperDoc's `fit-width` only scales the pages with a transform; the laid-out width
 * stays the page's natural width, so its own scroller (`.superdoc__sub-document`,
 * which `contained` mode makes `overflow:auto`) grows a horizontal scrollbar.
 * Recompute the zoom from what is actually rendered, measuring that scroller rather
 * than our mount — the mount never overflows, the inner scroller does.
 */
export function fitZoomToWidth(instance, element) {
  if (instance === null || instance === undefined) return 0;
  if (element === null || element === undefined) return 0;
  if (typeof instance.setZoom !== 'function' || typeof instance.getZoom !== 'function') return 0;
  const scroller = (typeof element.querySelector === 'function' && element.querySelector('.superdoc__sub-document')) || element;
  let zoom = instance.getZoom();
  if (typeof zoom !== 'number' || !(zoom > 0)) zoom = 100;
  const visible = scroller.clientWidth;
  const content = scroller.scrollWidth;
  if (!(visible > 0) || !(content > 0)) return zoom;
  if (content - visible <= 1) return zoom;
  const next = Math.max(20, Math.min(100, Math.round(zoom * (visible / content) * 0.97)));
  if (next >= zoom) return zoom;
  try {
    instance.setZoom(next);
  } catch {
    return zoom;
  }
  return next;
}

export function bytesToBlob(bytes, BlobCtor) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes ?? []);
  return new BlobCtor([view], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}

/** Normalise whatever `superdoc.export()` hands back into bytes. */
export async function exportedBytes(result) {
  if (result === undefined || result === null) return undefined;
  const value = result instanceof Object && 'blob' in result ? result.blob : result;
  if (value === undefined || value === null) return undefined;
  if (typeof value.arrayBuffer === 'function') return new Uint8Array(await value.arrayBuffer());
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  return undefined;
}

/**
 * Load the SuperDoc bundle from the host route exactly once:
 * point the engine loader at our own route first (so nothing is fetched from a
 * public CDN), then load the stylesheet and the classic script, then wait for the
 * global to appear.
 */
export function loadSuperdocUi(doc, options = {}) {
  const globalObject = options.globalObject ?? doc.defaultView ?? globalThis;
  const uiBase = options.uiBase ?? SUPERDOC_UI_BASE;
  const engineBase = options.engineBase ?? SUPERDOC_ENGINE_BASE;
  const entry = options.entry ?? 'superdoc.min.js';
  const style = options.style ?? 'superdoc.min.css';

  if (typeof globalObject.SuperDoc === 'function') return Promise.resolve(globalObject.SuperDoc);
  if (globalObject.__dshSuperdocLoading !== undefined) return globalObject.__dshSuperdocLoading;

  globalObject[SUPERDOC_ENGINE_FLAG] = `/${engineBase.replace(/^\/+/, '')}`;

  const loading = new Promise((resolve, reject) => {
    const timer = globalObject.setTimeout?.(() => reject(new Error('SuperDoc 加载超时')), SUPERDOC_LOAD_TIMEOUT_MS);
    const finish = value => {
      if (timer !== undefined) globalObject.clearTimeout?.(timer);
      resolve(value);
    };
    const fail = error => {
      if (timer !== undefined) globalObject.clearTimeout?.(timer);
      reject(error instanceof Error ? error : new Error(String(error)));
    };

    if (!doc.getElementById('dsh-document-view-superdoc-style')) {
      const link = doc.createElement('link');
      link.id = 'dsh-document-view-superdoc-style';
      link.rel = 'stylesheet';
      link.href = superdocBaseUrl(uiBase, style);
      doc.head.appendChild(link);
    }

    const script = doc.createElement('script');
    script.src = superdocBaseUrl(uiBase, entry);
    script.async = true;
    script.onload = () => {
      const ctor = globalObject.SuperDoc;
      if (typeof ctor === 'function') finish(ctor);
      else fail(new Error('SuperDoc 载入后没有暴露全局入口'));
    };
    script.onerror = () => fail(new Error('无法加载 SuperDoc 脚本'));
    doc.head.appendChild(script);
  });

  globalObject.__dshSuperdocLoading = loading;
  return loading;
}

export function ensureSuperdocStyles() {
  if (typeof document === 'undefined') return;
  if (document.getElementById(SUPERDOC_STYLE_ELEMENT_ID) !== null) return;
  const style = document.createElement('style');
  style.id = SUPERDOC_STYLE_ELEMENT_ID;
  style.textContent = [
    '.dvs-shell{display:flex;flex-direction:column;width:100%;height:100%;min-height:0;min-width:0;font:inherit}',
    '.dvs-bar{display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px;padding:5px 8px;flex:none;font-size:12px;border-bottom:1px solid var(--dsw-alias-border-l3,#e3e3e3)}',
    '.dvs-bar > *{flex:none}',
    '.dvs-btn{display:inline-flex;align-items:center;justify-content:center;height:26px;padding:0 9px;font:inherit;font-size:12px;white-space:nowrap;border:1px solid var(--dsw-alias-border-l3,#dcdcdc);border-radius:6px;background:var(--dsw-alias-bg-base,#fff);color:inherit;cursor:pointer}',
    '.dvs-btn:hover{background:var(--dsw-alias-bg-secondary,#f2f3f5)}',
    '.dvs-msg{color:var(--dsw-alias-text-secondary,#6b7280);font-size:12px}',
    '.dvs-notice{display:flex;flex-direction:column;gap:8px;margin:20px;padding:14px 16px;border:1px solid var(--dsw-alias-border-l3,#e3e3e3);border-radius:10px;background:var(--dsw-alias-bg-base,#fff);font-size:13px;line-height:1.7}',
    '.dvs-notice h4{margin:0;font-size:13px;font-weight:650}',
    '.dvs-code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12px;padding:1px 5px;border-radius:5px;background:var(--dsw-alias-bg-secondary,#f2f3f5)}',
    '.dvs-reason{font-size:12px;opacity:.7;word-break:break-all}',
    // 注意：这里**不能**写 overflow-x:hidden。溢出菜单就长在这个容器里，
    // 一旦裁剪，下拉菜单会被切掉/错位（用户 2026-11-27 报的「展开后的排版很乱」）。
    // 工具栏不横向滚动的保证来自 hideButtons（放不下的进「⋯」），不是来自裁剪。
    '.dvs-toolbar{flex:none;min-width:0;border-bottom:1px solid var(--dsw-alias-border-l3,#e3e3e3)}',
    // The font-family picker shows the whole family name ("Microsoft YaHei"), which alone
    // can eat a third of a side panel (用户 2026-11-27：「字体选择那个框太宽了，占用空间过大」).
    // The vendor rule is width-less (`display:inline-flex;padding:2px 8px`), so cap the item
    // and ellipsise the label; the full name still shows inside the opened menu.
    '.dvs-toolbar [data-item-id="btn-fontFamily"]{max-width:132px;min-width:0}',
    '.dvs-toolbar [data-item-id="btn-fontFamily"] [data-sd-part="dropdown-trigger"]{max-width:118px;min-width:0;overflow:hidden}',
    '.dvs-toolbar [data-item-id="btn-fontFamily"] [data-sd-part="dropdown-trigger"] > div > div:nth-child(2){max-width:76px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    // SuperDoc puts every button on one row: `.superdoc-toolbar` and `.button-group`
    // are `display:flex` without wrapping, so a narrow panel forces a sideways drag.
    // Let both levels wrap. The group containers carry inline `minWidth:120px` and
    // `justifyContent`, so those need `!important`; `flex-wrap` also gets it because the
    // vendor stylesheet is injected *after* ours (equal specificity, later wins).
    '.dvs-toolbar .superdoc-toolbar{flex-wrap:wrap!important;justify-content:flex-start!important;align-items:center;row-gap:4px;width:100%;max-width:100%;box-sizing:border-box;padding:4px 10px}',
    // Wrapping is the *fallback*, not the normal path: with the overflow menu on, the
    // toolbar is one row and nothing scrolls. If the engine ever hands us a row that is
    // still a few pixels too wide (different font metrics), wrapping keeps the drag bar
    // away instead of pushing the row sideways.
    // `:not(.superdoc-toolbar-overflow)`: the 「⋯」 dropdown is itself a `button-group`,
    // and our rule would otherwise flatten its own layout (user 2026-11-27: "展开后的排版很乱").
    // The dropdown keeps the vendor stylesheet's rules.
    '.dvs-toolbar .button-group:not(.superdoc-toolbar-overflow){display:flex;flex-wrap:wrap!important;justify-content:flex-start!important;flex:0 1 auto;min-width:0!important;row-gap:2px}',
    // The editor sizes itself to the mount box and scrolls internally, so the box must
    // clip: with `overflow:auto` here the page keeps its natural width and pans sideways.
    '.dvs-mount{flex:1;min-height:0;min-width:0;width:100%;overflow:hidden}',
    // SuperDoc is created in `contained` mode, which only sets height:100%; give the
    // root the width of the mount so its own scroll area (not the sidebar) scrolls.
    '.dvs-mount > .superdoc{width:100%;height:100%;min-width:0}',
    // `contained` makes the engine's own scroller `overflow:auto`
    // (`.superdoc--contained .superdoc__sub-document{overflow:auto}`). That vendor rule has
    // the same specificity as ours but is injected *after* our stylesheet, so without
    // `!important` our `overflow-x:hidden` never applied — which is why a horizontal bar
    // stayed at the bottom (user 2026-11-27: 底部还存在滚动条). Vertical scrolling stays.
    '.dvs-mount .superdoc__sub-document{overflow-x:hidden!important}',
    '.dvs-mount .superdoc, .dvs-mount .superdoc__layers, .dvs-mount .superdoc__document{overflow-x:hidden!important;max-width:100%}',
    '.dvs-busy{padding:18px;font-size:13px;color:var(--dsw-alias-text-secondary,#6b7280)}'
  ].join('');
  document.head.appendChild(style);
}

function notice(React, title, lines) {
  return React.createElement(
    'div',
    { className: 'dvs-notice' },
    React.createElement('h4', null, title),
    ...lines.map((line, index) =>
      React.createElement('div', { key: 'line-' + index }, line)
    )
  );
}

export function createSuperdocEditorBody(React) {
  return function SuperdocEditorBody(props) {
    const doc = typeof document === 'undefined' ? undefined : document;
    const [phase, setPhase] = React.useState('probing');
    const [message, setMessage] = React.useState('');
    const [reason, setReason] = React.useState('');
    const [instance, setInstance] = React.useState(null);
    const [bytes, setBytes] = React.useState(null);
    const host = React.useRef(null);
    const toolbar = React.useRef(null);
    const base = React.useRef({ bytes: null, digest: null, sessionId: null, path: null });
    const ids = React.useRef(null);
    if (ids.current === null) {
      const nonce = Math.random().toString(36).slice(2, 9);
      ids.current = { host: 'dvs-host-' + nonce, toolbar: 'dvs-bar-' + nonce };
    }

    const content = props?.content;
    const data = content?.kind === 'bytes' ? content.data : undefined;

    React.useEffect(() => {
      if (doc === undefined) return undefined;
      ensureSuperdocStyles();
      let cancelled = false;
      superdocStatus(window.fetch.bind(window)).then(status => {
        if (cancelled) return;
        if (status?.available !== true) {
          const diagnostic = typeof status?.reason === 'string' ? status.reason : '';
          const bases = Array.isArray(status?.diagnostics?.bases)
            ? status.diagnostics.bases
            : [];
          const detail = bases.length > 0
            ? `${diagnostic}（已查找：${bases.join('、')}${status?.diagnostics?.requireError ? `；${status.diagnostics.requireError}` : ''}）`
            : diagnostic;
          setReason(detail);
          setPhase('missing');
        } else setPhase('ready');
      });
      return () => {
        cancelled = true;
      };
    }, [doc]);

    React.useEffect(() => {
      if (data === undefined || data === null) return;
      setBytes(data);
    }, [data]);

    const target = props?.resourceAddress === undefined ? undefined : (() => {
      const parsed = parseFileTarget(props.resourceAddress);
      return parsed === undefined ? undefined : parsed;
    })();

    React.useEffect(() => {
      if (phase !== 'ready' || bytes === null || doc === undefined || host.current === null) return undefined;
      if (target === undefined) {
        setPhase('unsupported');
        return undefined;
      }
      let alive = true;
      let created;
      base.current = { bytes, digest: null, sessionId: target.sessionId, path: target.path };
      setMessage('正在装载 Word 编辑器…');
      loadSuperdocUi(doc)
        .then(SuperDocCtor => {
          if (!alive) return;
          created = new SuperDocCtor({
            selector: '#' + ids.current.host,
            document: bytesToBlob(bytes, Blob),
            documentMode: 'editing',
            user: { name: 'DSH' },
            // `contained` makes SuperDoc fill — and scroll inside — the element it was
            // given. Without it the root grows with the page and spills out of the
            // sidebar tab.
            contained: true,
            // 2026-11-30：不分页（`web` 视图）——内容按浏览器常规流重排，容器变宽
            // 就重排，不产生分页边界；`semantic` 让排版引擎放弃分页游标。分页打印
            // 引擎要反复测量页高、拆页、维护虚拟化窗口，正是长文档编辑卡的来源。
            viewOptions: { layout: SUPERDOC_LAYOUT },
            layoutEngineOptions: { flowMode: WEB_LAYOUT ? 'semantic' : 'paginated' },
            // 分页视图里页面是固定宽度，窄侧栏必须按面板宽度缩放否则溢出；
            // web 视图宽度天然跟随容器，再缩放就是二次缩放，所以不设。
            zoom: WEB_LAYOUT ? undefined : { mode: 'fit-width' },
            // SuperDoc ships telemetry enabled by default and posts to
            // `ingest.superdoc.dev`. This plugin's promise is "no outbound
            // requests", so it is switched off explicitly.
            telemetry: { enabled: false },
            // `responsiveTo: 'container'` measures the tab instead of the window, so the
            // toolbar switches to its compact layout in a narrow sidebar.
            // `hideButtons` must be `false`: SuperDoc's fitter *force-feeds* a handful of
            // items into the "⋯" menu by name while it hides buttons at all. Its tables are
            //   Nn = ['linkedStyles','clearFormatting','copyFormat','formattingMarks']
            //     → hidden whenever the measured width is below `dp.xl` (1410)
            //   Fr = ['zoom','fontFamily','fontSize','redo']
            //     → hidden whenever the measured width is below `dp.sm` (768)
            // and both branches are gated on `hideButtons`. That is exactly why font family
            // and font size kept ending up inside the menu even when listed first — the user
            // requires them on the toolbar at all times (用户 2026-11-27：「字体，字号还缩在
            // 里面，没看到放出来」/「字体，字号要放在前面，是必须要留的」). With `false` the
            // fitter keeps every item and our `flex-wrap` lets the row grow instead; at a
            // normal sidebar width it still fits on one line.
            ui: {
              toolbar: {
                container: '#' + ids.current.toolbar,
                responsiveTo: 'container',
                hideButtons: false,
                excludeItems: [
                  'link',
                  'image',
                  'ruler',
                  'copyFormat',
                  'search',
                  'measurementUnit',
                  'acceptTrackedChangeBySelection',
                  'rejectTrackedChangeOnSelection',
                  // 用户 2026-11-27：「比例也不要，自适应就行」——页面本来就按面板宽度
                  // 自适应（我们的 setZoomMode/fitZoomToWidth 由代码驱动），不需要手动的
                  // 缩放控件；它和「高亮」「清除格式」一起被点名删除。
                  'zoom',
                  'highlight',
                  'clearFormatting'
                ],
                // `items` pins the order. Font family and font size sit at the very
                // front because the user needs them always at hand (用户 2026-11-27:
                // 「字体、字号要放在前面，是必须要留的」); the trimmer drops from the
                // end, so whatever is first survives in a narrow panel.
                // Listing items replaces SuperDoc's default arrangement — every
                // button we want must be named here (names match the bundle's item
                // registry, and the "btn-" prefix seen in the DOM is not part of it).
                items: {
                  left: ['undo', 'redo'],
                  center: [
                    'fontFamily',
                    'fontSize',
                    'bold',
                    'italic',
                    'underline',
                    'strike',
                    'color',
                    'table',
                    'tableActions',
                    'textAlign',
                    'list',
                    'numberedlist',
                    'indentleft',
                    'indentright',
                    'lineHeight'
                  ],
                  // 用户 2026-11-27：工具栏最右那个「刷子」图标是 `linkedStyles`
                  // （宽面板显示为「Format text」下拉，窄面板只剩一个小图标），
                  // 已按「这个按钮也不要了」从 items 中删除。注意它在引擎里同时属于
                  // 「宽度 < dp.xl(1410) 就被强制塞进「⋯」」的那一组，所以名字必须点掉，
                  // 光靠 excludeItems 的排序压不住它。
                  // 用户 2026-11-27：「这个按钮也不要了」（截图里 Editing / Suggesting /
                  // Viewing 的文档模式下拉）。去掉后编辑器固定以 `documentMode:'editing'`
                  // 打开，不再给入口切到建议/只读模式。
                  right: []
                }
              }
            },
            onReady: () => {
              if (!alive) return;
              // web 视图由浏览器重排，宽度跟着容器走，不存在「页面比面板宽」这件事，
              // 所以不跑缩放走查（分页视图才需要）。
              if (!WEB_LAYOUT) {
                // config.zoom.mode is applied during init; re-assert once the layout
                // is measured so a resize before ready still ends up fitted, then walk
                // the zoom down until the mount genuinely stops overflowing.
                try {
                  created?.setZoomMode?.('fit-width');
                } catch {
                  // Zoom is cosmetic here: a failure must not break the editor.
                }
                if (host.current !== null) fitZoomToWidth(created, host.current);
                // The engine measures its own viewport a frame or two after `onReady`
                // (fonts, page metrics), so fit once more after layout settles.
                const view = doc.defaultView;
                if (typeof view?.setTimeout === 'function') {
                  view.setTimeout(() => {
                    if (!alive || host.current === null) return;
                    try {
                      created?.setZoomMode?.('fit-width');
                    } catch {
                      // Same as above: purely cosmetic.
                    }
                    fitZoomToWidth(created, host.current);
                  }, 400);
                }
              }
              setMessage('已就绪');
            }
          });
          setInstance(created);
          // SuperDoc's own toolbar mounts into the element we reserved above.
        })
        .catch(error => {
          if (!alive) return;
          setPhase('failed');
          setMessage(String(error?.message ?? error));
        });
      return () => {
        alive = false;
        try {
          created?.destroy?.();
        } catch {
          // A failed teardown must not break the panel.
        }
        setInstance(null);
      };
    }, [phase, bytes, doc]);

    // The sidebar is resizable: re-fit whenever the mount changes width, otherwise a
    // narrower panel keeps the zoom that fitted the previous width.
    React.useEffect(() => {
      if (WEB_LAYOUT) return undefined;
      if (instance === null || doc === undefined) return undefined;
      const element = host.current;
      if (element === null) return undefined;
      const Observer = doc.defaultView?.ResizeObserver ?? globalThis.ResizeObserver;
      if (typeof Observer !== 'function') return undefined;
      let timer;
      const observer = new Observer(() => {
        if (timer !== undefined) doc.defaultView?.clearTimeout?.(timer);
        timer = doc.defaultView?.setTimeout?.(() => {
          try {
            instance.setZoomMode?.('fit-width');
          } catch {
            // Ignore: the manual fit below still runs.
          }
          fitZoomToWidth(instance, element);
        }, 120);
      });
      observer.observe(element);
      return () => {
        if (timer !== undefined) doc.defaultView?.clearTimeout?.(timer);
        observer.disconnect();
      };
    }, [instance, doc]);

    const save = React.useCallback(async () => {
      if (instance === null) return;
      setMessage('正在导出…');
      try {
        const exported = await instance.export({ triggerDownload: false });
        const next = await exportedBytes(exported);
        if (next === undefined || next.length === 0) {
          setMessage('导出失败：没有拿到文件内容');
          return;
        }
        if (base.current.digest === null) {
          base.current.digest = await bytesDigest(base.current.bytes);
        }
        const saved = await saveDocxBytes({
          sessionId: base.current.sessionId,
          path: base.current.path,
          bytes: next,
          baseDigest: base.current.digest
        });
        if (saved?.conflict === true) {
          setMessage('文件已被改动，未覆盖');
          return;
        }
        if (saved?.ok !== true) {
          setMessage('保存失败：' + (saved?.error ?? '未知错误'));
          return;
        }
        base.current = { bytes: next, digest: saved.digest ?? null, sessionId: base.current.sessionId, path: base.current.path };
        setMessage('已保存 ' + new Date().toLocaleTimeString() + '（' + saved.bytes + ' 字节）');
      } catch (error) {
        setMessage('保存失败：' + String(error?.message ?? error));
      }
    }, [instance]);

    React.useEffect(() => {
      if (doc === undefined) return undefined;
      const onKey = event => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
          event.preventDefault();
          void save();
        }
      };
      doc.addEventListener('keydown', onKey, true);
      return () => doc.removeEventListener('keydown', onKey, true);
    }, [doc, save]);

    if (phase === 'probing') {
      return React.createElement('div', { className: 'dvs-busy' }, '正在检测 Word 编辑器…');
    }
    if (phase === 'missing') {
      const lines = [
        '这个 Word 编辑器由 SuperDoc 提供，需要它安装在你的 DSH 配置目录里（它不由本插件打包，许可证也不允许我们代发）。',
        React.createElement('div', null, '安装命令：', React.createElement('span', { className: 'dvs-code' }, 'pnpm add superdoc')),
        '装好之后重启 DSH，这个页签就会变成 SuperDoc 编辑器；现在仍然可以用工具栏的视图切换器切回本插件自带的「文字编辑」。'
      ];
      if (reason !== '') {
        lines.push(React.createElement('div', { className: 'dvs-reason' }, '诊断：' + reason));
      }
      return notice(React, '还没有安装 SuperDoc 编辑器', lines);
    }
    if (phase === 'unsupported') {
      return notice(React, '无法定位这个文件', ['这个编辑视图只支持会话工作区里的文件，请从文件列表打开。']);
    }
    if (phase === 'failed') {
      return notice(React, 'Word 编辑器加载失败', [message || '未知错误']);
    }

    return React.createElement(
      'div',
      { className: 'dvs-shell' },
      React.createElement(
        'div',
        { className: 'dvs-bar' },
        React.createElement('button', { type: 'button', className: 'dvs-btn', onClick: () => void save() }, '保存'),
        React.createElement('span', { className: 'dvs-msg' }, message)
      ),
      React.createElement('div', { className: 'dvs-toolbar', id: ids.current.toolbar, ref: toolbar }),
      React.createElement('div', { className: 'dvs-mount', id: ids.current.host, ref: host })
    );
  };
}

export function installSuperdocEditor(ctx, require) {
  const React = require('react');
  const body = createSuperdocEditorBody(React);
  ctx.inject(['slots', 'documentPreviews'], scope => {
    const previews = scope.documentPreviews;
    if (previews === undefined || typeof previews.register !== 'function') return;
    try {
      scope.effect(() => previews.register({
        id: SUPERDOC_EDITOR_ID,
        extensions: SUPERDOC_EXTENSIONS,
        priority: 'extension',
        loading: 'bytes-complete',
        title: () => 'SuperDoc 编辑器'
      }), 'dsh-document-view: superdoc preview');
      scope.effect(
        () => scope.slots.inject('sidebar.right.tab.document', () => scope.slots.register(
          { name: 'sidebar.right.tab.document', key: SUPERDOC_EDITOR_ID },
          body
        )),
        'dsh-document-view: superdoc body'
      );
    } catch (error) {
      console.warn('[dsh-document-view] superdoc editor disabled safely after activation error', error);
    }
  });
}
