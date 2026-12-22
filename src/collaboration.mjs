// Mounted components stay in their original React ownership tree. Only the shell's
// grid geometry changes; no node is moved, cloned, or remounted by this module.

// Native Calc exposes selection rectangles and positioned row/column headers,
// not a name box. Resolve both ends; never infer an off-screen address.
export function nativeSheetRange(rect, headers) {
  if (!rect || rect.width < 1 || rect.height < 1) return '';
  const columns = headers.filter(h => /^[A-Z]{1,3}$/.test(h.label));
  const rows = headers.filter(h => /^[1-9]\d*$/.test(h.label));
  const at = (list, point, start, end) => {
    const matches = list.filter(h => h.rect[start] <= point && point < h.rect[end]);
    return matches.length === 1 ? matches[0].label : '';
  };
  const dx = Math.min(1, rect.width / 2), dy = Math.min(1, rect.height / 2);
  const col1 = at(columns, rect.left + dx, 'left', 'right');
  const col2 = at(columns, rect.right - dx, 'left', 'right');
  const row1 = at(rows, rect.top + dy, 'top', 'bottom');
  const row2 = at(rows, rect.bottom - dy, 'top', 'bottom');
  if (!col1 || !col2 || !row1 || !row2) return '';
  const start = col1 + row1, end = col2 + row2;
  return start === end ? start : `${start}:${end}`;
}

// The header and body share a PreviewFrame. Never broadcast to the session:
// split panes can even show the same file.
export function toggleWordPreviewMarks(button) {
  const preview = button?.closest('[data-document-preview]');
  if (preview?.getAttribute('data-document-preview') !== 'dsh-document-view/docx-editor') return false;
  const editor = preview.querySelector('[data-textpreview-body] .dvw-shell');
  editor?.dispatchEvent(new CustomEvent('dsh-document-view:toggle-marks'));
  return true;
}

// Fail closed: this plugin depends on internal host services and DOM data
// attributes that are not a public API. If a future DSH release changes them,
// disable the plugin silently instead of throwing inside the module loader,
// so the host page keeps working. See docs/COMPATIBILITY.md for the checklist.
function hostContractIntact(scoped) {
  const slots = scoped?.slots;
  const sidebar = scoped?.sidebarRight;
  if (typeof scoped?.effect !== 'function') return false;
  if (!slots || typeof slots.inject !== 'function' || typeof slots.register !== 'function') return false;
  if (!sidebar || typeof sidebar.isExpanded !== 'function') return false;
  for (const store of [sidebar.mounted, sidebar.openTabs]) {
    if (!store || typeof store.getSnapshot !== 'function' || typeof store.subscribe !== 'function') return false;
  }
  return true;
}

export function installDocumentCollaboration(ctx, require) {
  if (typeof window === 'undefined') return;
  ctx.inject(['slots', 'sidebarRight'], scoped => {
    if (!hostContractIntact(scoped)) {
      console.warn('[dsh-document-view] client host contract changed; plugin disabled safely. See docs/COMPATIBILITY.md');
      return;
    }
    scoped.effect(() => {
      const React = require('react');
      const { createPortal } = require('react-dom');
      const sidebar = scoped.sidebarRight;
      let storage;
      try { storage = window.localStorage; } catch {}
      const model = new CollaborationState(storage);
      const book = annotationBook(storage);
      const listeners = new Set();
      let revision = 0, fingerprint = '', raf = 0, disposed = false;
      let frame, right, center, observedFrame, observedPanel, drag;
      let pendingIntent, intentTimer;
      const headerMarks = new Map();
      const workbooks = new Map();
      let lastAddress = '', lastSession = '';
      let narrowView = 'document';
      let divider, compact, focusView;
      const focusMarks = new Map();
      const style = document.createElement('style');
      style.dataset.pluginCss = 'dsh-document-view/layout.css';
      style.textContent = `
        [data-fdc-active] { grid-template-columns:var(--fdc-columns) !important; transition:none !important; }
        [data-fdc-active] > [data-fdc-center] { grid-column:3; grid-row:1; min-width:0; border-radius:0 !important; }
        [data-fdc-active] > [data-rightbar-col] { grid-column:2; grid-row:1; position:relative; min-width:0; overflow:hidden; }
        [data-fdc-active] [data-sidebar-right-panel] { position:absolute !important; inset:0 !important; left:0 !important; right:0 !important; top:0 !important; bottom:0 !important; width:auto !important; max-width:none !important; --dsh-sidebar-width:100% !important; }
        [data-fdc-active] iframe[data-html-preview] { width:100% !important; height:100% !important; border:0 !important; display:block !important; background:var(--dsw-alias-bg-base,#fff); }
         [data-fdc-active] iframe[data-fdc-html] { position:absolute !important; inset:0 !important; width:100% !important; height:100% !important; border:0 !important; display:block !important; z-index:5 !important; background:var(--dsw-alias-bg-base,#fff); }
        [data-fdc-active] [data-rightbar-col] :has(> iframe[data-html-preview]) { width:100%; height:100%; }
        [data-fdc-active] iframe[data-sidebar-browser-frame] { width:100% !important; height:100% !important; border:0 !important; display:block !important; }
        [data-fdc-active] > [data-side="rightbar"] { display:none !important; }
        [data-fdc-active] [data-fdc-center] { --dsh-composer-side-clearance:12px; --dsh-composer-card-max-width:100%; border-left:1px solid var(--dsw-alias-border-l3,#ddd); }
        [data-fdc-divider] { position:absolute; top:var(--dsh-windows-titlebar-height,0px); bottom:0; width:8px; margin-left:-4px; z-index:30; cursor:col-resize; touch-action:none; }
        [data-fdc-divider]:hover,[data-fdc-divider]:focus-visible { background:color-mix(in srgb,var(--dsw-alias-button-info-fill,#2563eb) 35%,transparent); outline:none; }
        [data-fdc-active][data-fdc-narrow] > [data-fdc-center], [data-fdc-active][data-fdc-narrow] > [data-rightbar-col] { grid-column:2; padding-top:36px; }
        [data-fdc-active][data-fdc-narrow="document"] > [data-fdc-center], [data-fdc-active][data-fdc-narrow="chat"] > [data-rightbar-col] { visibility:hidden; pointer-events:none; }
        [data-fdc-active][data-fdc-narrow] [data-sidebar-right-panel] { top:36px !important; }
        /* Reuse the host's version watcher and tab-local page/zoom state. Never
           remount a document or refresh a dirty editor on our own timer. */
        [data-fdc-active] [data-rightbar-col] span[hidden]:has([data-textpreview-tool="auto-refresh"]) { display:inline-flex !important; }
        [data-fdc-active] [data-rightbar-col] [data-textpreview-tool="auto-refresh"] { width:auto; min-width:24px; padding:3px 6px; gap:4px; white-space:nowrap; }
        [data-fdc-active] [data-rightbar-col] [data-textpreview-tool="auto-refresh"]::after { content:"已暂停"; font-size:11px; }
        [data-fdc-active] [data-rightbar-col] [data-textpreview-tool="auto-refresh"][aria-pressed="true"]::after { content:"自动更新"; }
        .fdc-control { display:inline-flex; flex:none; align-items:center; gap:0; min-width:0; height:28px; font-size:12px; line-height:22px; border-radius:6px; background:transparent; color:var(--dsw-alias-label-tertiary,#666); }
        .fdc-control button { display:inline-flex; flex:none; align-items:center; justify-content:center; gap:5px; height:28px; box-sizing:border-box; color:inherit; background:transparent; border:0; border-radius:inherit; padding:3px 7px; font:inherit; cursor:pointer; white-space:nowrap; }
        .fdc-control .fdc-mode-state { color:var(--dsw-alias-label-tertiary,#8a8f98); font-size:11px; letter-spacing:.02em; }
        .fdc-control button:hover { color:var(--dsw-alias-label-primary,#333); }
        .fdc-control button:focus-visible,[data-fdc-compact] button:focus-visible { outline:2px solid var(--dsw-alias-state-business-primary,#2563eb); outline-offset:2px; }
        .fdc-control .fdc-settings { width:20px; padding:0; }
        .fdc-panel { position:fixed; z-index:1000; box-sizing:border-box; width:min(260px,calc(100vw - 16px)); padding:12px; border:1px solid var(--dsw-alias-border-l3,#ddd); border-radius:var(--dsw-radius-md,8px); background:var(--dsw-alias-bg-base,#fff); box-shadow:0 4px 18px #0002; color:var(--dsw-alias-label-primary,#333); font-size:12px; }
        .fdc-panel { max-height:calc(100vh - 16px); overflow-y:auto; }
        .fdc-presets { display:flex; gap:4px; margin-top:10px; flex-wrap:wrap; }
        .fdc-presets button { cursor:pointer; border:1px solid var(--dsw-alias-border-l3,#ddd); border-radius:4px; padding:4px 6px; font:inherit; color:inherit; background:transparent; }
        .fdc-presets button[aria-pressed="true"] { color:var(--dsw-alias-state-business-primary,#2563eb); background:var(--dsw-alias-fill-tsp-secondary,#f0f1f3); }
        .fdc-panel label { display:flex; align-items:flex-start; gap:6px; line-height:1.6; cursor:pointer; }
        .fdc-panel p { color:var(--dsw-alias-label-secondary,#666); margin:8px 0 0; line-height:1.6; }
        [data-fdc-active] [data-fdc-header] { padding-inline:12px; }
        [data-fdc-active] [data-fdc-title-row] { display:grid; grid-template-columns:minmax(0,1fr) auto auto; gap:6px 8px; padding-inline-start:0; }
        [data-fdc-active] [data-fdc-title-cluster] { display:contents; }
        [data-fdc-active] [data-fdc-title-cluster] > nav { grid-column:1; grid-row:1; min-width:0; }
        [data-fdc-active] [data-conversation-header-corner] { grid-column:3; grid-row:1; margin:0; }
        [data-fdc-active] [data-fdc-header-actions] { grid-column:1/-1; grid-row:2; min-width:0; flex-wrap:wrap; gap:6px; }
        [data-fdc-active] [data-fdc-header-utilities] { grid-column:2; grid-row:1; min-width:0; margin:0; gap:6px; }
        [data-fdc-active] [data-conversation-tabs] { gap:18px; padding-left:0; overflow-x:auto; overscroll-behavior-x:contain; scrollbar-width:thin; }
        [data-fdc-active] [data-conversation-tabs] > button { flex:none; white-space:nowrap; }
        [data-fdc-compact] button { color:var(--dsw-alias-label-primary,#333); background:transparent; border:0; border-radius:var(--dsw-radius-xs,4px); padding:4px 7px; font:inherit; cursor:pointer; white-space:nowrap; }
        [data-fdc-compact] button[aria-pressed="true"] { color:var(--dsw-alias-state-business-primary,#2563eb); background:var(--dsw-alias-fill-tsp-secondary,#f0f1f3); }
        [data-fdc-compact] { position:absolute; top:var(--dsh-windows-titlebar-height,0px); right:8px; height:32px; z-index:35; display:flex; align-items:center; gap:4px; font-size:12px; background:var(--dsw-alias-bg-base,#fff); }
        [data-fdc-compact][hidden],[data-fdc-divider][hidden] { display:none; }
        /* Annotation marks sit on the host's PDF surface; the page text layer is
           scaled by pdf.js, while percentages keep the marks glued to the page. */
        [data-fdc-anno-layer] { position:absolute; inset:0; pointer-events:none; z-index:3; }
        [data-fdc-anno-host] { position:relative; }
        .fdc-anno-mark { position:absolute; pointer-events:none; border-radius:2px; }
        .fdc-anno-mark.is-delete { color:#b42318; background:rgba(239,68,68,.18); }
        .fdc-anno-mark.is-delete::after { content:""; position:absolute; left:0; right:0; top:54%; border-top:1.5px solid currentColor; opacity:.85; }
        .fdc-anno-mark.is-comment { background:rgba(250,204,21,.36); border-bottom:2px dashed #d97706; }
        .fdc-anno-mark.is-done { background:rgba(22,163,74,.22); border-bottom:2px solid #16a34a; }
        .fdc-anno-mark.is-done::after { content:none; }
        .fdc-anno-mark.is-sent { opacity:.55; }
        .fdc-anno-mark.is-sent.is-done { opacity:1; }
        .fdc-anno-badge { position:absolute; transform:translate(-50%,-50%); min-width:16px; height:16px; box-sizing:border-box; border:0; border-radius:8px; background:#b45309; color:#fff; font:600 10px/16px system-ui,sans-serif; text-align:center; padding:0 3px; pointer-events:auto; cursor:pointer; z-index:4; box-shadow:0 1px 3px #0003; }
        .fdc-anno-badge.is-done { background:#15803d; }
        .fdc-anno-bubble { position:fixed; z-index:1200; display:flex; gap:2px; padding:3px; border:1px solid var(--dsw-alias-border-l3,#ddd); border-radius:8px; background:var(--dsw-alias-bg-base,#fff); box-shadow:0 6px 20px #0002; }
        .fdc-anno-bubble button,.fdc-anno-editor button,.fdc-anno-panel button,.fdc-anno-toast button { font:inherit; font-size:12px; border:0; border-radius:6px; padding:4px 9px; cursor:pointer; background:transparent; color:var(--dsw-alias-label-primary,#333); white-space:nowrap; }
        .fdc-anno-bubble button:hover,.fdc-anno-editor button:hover,.fdc-anno-panel button:hover { background:var(--dsw-alias-fill-tsp-secondary,#f0f1f3); }
        .fdc-anno-bubble button.primary,.fdc-anno-editor button.primary,.fdc-anno-panel button.primary { background:#2563eb; color:#fff; }
        .fdc-anno-bubble button.primary:hover,.fdc-anno-editor button.primary:hover,.fdc-anno-panel button.primary:hover { background:#1d4ed8; }
        .fdc-anno-editor,.fdc-anno-panel { position:fixed; z-index:1201; box-sizing:border-box; border:1px solid var(--dsw-alias-border-l3,#ddd); border-radius:var(--dsw-radius-md,8px); background:var(--dsw-alias-bg-base,#fff); box-shadow:0 8px 28px #0003; color:var(--dsw-alias-label-primary,#333); }
        .fdc-anno-editor { width:min(320px,calc(100vw - 16px)); padding:10px; }
        .fdc-anno-editor .fdc-anno-quote { font-size:12px; color:var(--dsw-alias-label-secondary,#666); background:var(--dsw-alias-fill-tsp-secondary,#f5f5f5); border-radius:5px; padding:5px 7px; margin-bottom:8px; max-height:64px; overflow:auto; line-height:1.5; }
        .fdc-anno-editor textarea { display:block; width:100%; min-height:62px; box-sizing:border-box; resize:vertical; border:1px solid var(--dsw-alias-border-l3,#ccc); border-radius:6px; padding:6px 8px; font:inherit; font-size:12px; line-height:1.55; background:transparent; color:inherit; }
        .fdc-anno-editor .fdc-anno-actions { display:flex; justify-content:flex-end; gap:6px; margin-top:8px; }
        .fdc-anno-panel { width:min(360px,calc(100vw - 16px)); max-height:min(72vh,540px); display:flex; flex-direction:column; }
        .fdc-anno-panel header { display:flex; align-items:center; justify-content:space-between; gap:8px; padding:9px 11px; border-bottom:1px solid var(--dsw-alias-border-l3,#eee); font-size:12px; }
        .fdc-anno-panel header span { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
        .fdc-anno-panel header button { flex:0 0 auto; width:22px; height:22px; padding:0; font-size:16px; line-height:20px; color:var(--dsw-alias-label-secondary,#666); }
        .fdc-anno-panel header b { color:#b45309; }
        .fdc-anno-list { overflow:auto; padding:6px 8px; margin:0; list-style:none; }
        .fdc-anno-item { border:1px solid var(--dsw-alias-border-l3,#eee); border-radius:8px; padding:7px 8px; margin:6px 0; cursor:pointer; }
        .fdc-anno-item.on { border-color:#2563eb; background:rgba(37,99,235,.05); }
        .fdc-anno-item.is-sent { opacity:.62; }
        .fdc-anno-item .fdc-anno-head { display:flex; align-items:center; gap:6px; font-size:11px; color:var(--dsw-alias-label-secondary,#666); }
        .fdc-anno-item .fdc-anno-head em { font-style:normal; flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
        .fdc-anno-item .fdc-anno-head b { color:#b45309; font-weight:600; }
        .fdc-anno-item .fdc-anno-text { font-size:12px; line-height:1.55; margin-top:4px; word-break:break-word; }
        .fdc-anno-item .fdc-anno-note { color:var(--dsw-alias-label-secondary,#555); }
        .fdc-anno-item .fdc-anno-tools { display:flex; gap:2px; }
        .fdc-anno-item .fdc-anno-tools button { padding:1px 5px; font-size:11px; }
        .fdc-anno-item textarea { display:block; width:100%; min-height:48px; box-sizing:border-box; margin-top:4px; border:1px solid var(--dsw-alias-border-l3,#ccc); border-radius:6px; padding:5px 7px; font:inherit; font-size:12px; background:transparent; color:inherit; resize:vertical; }
        .fdc-anno-panel footer { display:flex; align-items:center; gap:6px; padding:8px 10px; border-top:1px solid var(--dsw-alias-border-l3,#eee); }
        .fdc-anno-panel footer span { flex:1; min-width:0; font-size:11px; color:var(--dsw-alias-label-secondary,#666); }
        .fdc-anno-empty { padding:18px 10px; text-align:center; font-size:12px; color:var(--dsw-alias-label-secondary,#666); }
        .fdc-anno-toast { position:fixed; left:50%; bottom:28px; transform:translateX(-50%); z-index:1300; max-width:min(420px,calc(100vw - 24px)); padding:8px 12px; border-radius:8px; background:#1f2937; color:#fff; font-size:12px; line-height:1.5; box-shadow:0 8px 24px #0003; }
        .fdc-anno-toast.is-error { background:#b42318; }
         .fdc-anno-bubble[hidden],.fdc-anno-bubble button[hidden],.fdc-anno-editor[hidden],.fdc-anno-panel[hidden],.fdc-anno-toast[hidden] { display:none !important; }
      `;
      document.head.appendChild(style);
      const notify = value => {
        if (fingerprint === value) return;
        fingerprint = value;
        revision++;
        listeners.forEach(listener => listener());
      };
      const schedule = () => {
        if (!disposed && !raf) raf = requestAnimationFrame(() => { raf = 0; sync(); });
      };
      const currentId = () => sidebar.mounted.getSnapshot();
      const active = () => { try { return sidebar.active(); } catch { return undefined; } };
      // ---- Document annotations -------------------------------------------
      // Marks ride the host's existing PDF text layer, so the reader keeps the
      // native preview, zoom, paging and auto-refresh; only the marks and the
      // review prompt are ours. Everything is stored per file path.
      const ANNO_PAGE = '[data-pdf-page]';
      const ANNO_TEXT = '[data-pdf-text]';
      const ANNO_SURFACE = '[data-document-zoom-surface]';
      // Markdown / text previews are plain HTML: no PDF pages, no zoom surface.
      const ANNO_HTML = '[data-document-markdown]';
      // Excel previews paint their grid onto a canvas: no text to select, so a
      // review mark anchors on the cell range the name box already shows.
      const ANNO_SHEET = '[data-excel-preview]';
      const NATIVE_SHEET = '[data-office-document-area]';
      const workbookAddress = value => /\.(?:xlsx|xlsm|xls)$/i.test(decodeFilePath(value || ''));
      let annoPath = '', annoSession = '', annoTimer = 0;
      let annoBubble, annoEditor, annoPanel, annoToast, annoToastTimer, annoPending;
      const bump = () => {
        if (disposed) return;
        revision++;
        listeners.forEach(listener => listener());
      };
      const annotationCount = () => annoPath ? book.count(annoPath) : 0;
      const annotationPage = () => annoPath ? book.items(annoPath) : [];
      function annotationIndex(textEl) {
        const walker = document.createTreeWalker(textEl, NodeFilter.SHOW_TEXT);
        const nodes = [], starts = [];
        let text = '';
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (!node.nodeValue) continue;
          nodes.push(node);
          starts.push(text.length);
          text += node.nodeValue;
        }
        return { nodes, starts, text };
      }
      function annotationPoint(index, offset) {
        let low = 0, high = index.nodes.length - 1;
        while (low < high) {
          const middle = (low + high + 1) >> 1;
          if (index.starts[middle] <= offset) low = middle;
          else high = middle - 1;
        }
        const node = index.nodes[low];
        if (!node) return null;
        return { node, offset: Math.max(0, Math.min(node.nodeValue.length, offset - index.starts[low])) };
      }
      // Flat text offset of a selection boundary inside the page text layer.
      function annotationOffsetOf(textEl, node, offset) {
        const walker = document.createTreeWalker(textEl, NodeFilter.SHOW_TEXT);
        let total = 0;
        for (let current = walker.nextNode(); current; current = walker.nextNode()) {
          if (current === node) return total + Math.min(offset, current.nodeValue.length);
          total += current.nodeValue.length;
        }
        return -1;
      }
      // Collapse whitespace the PDF text layer inserts at line breaks while
      // keeping a map back to the original string, so a quote can be located
      // and converted into a text Range (and therefore into page rectangles).
      function annotationNormalize(text) {
        let out = '', map = [], space = false;
        for (let i = 0; i < text.length; i++) {
          const char = text[i];
          if (/\s/.test(char)) {
            if (!space && out) { out += ' '; map.push(i); space = true; }
          } else { out += char; map.push(i); space = false; }
        }
        let start = 0, end = out.length;
        while (start < end && out[start] === ' ') start++;
        while (end > start && out[end - 1] === ' ') end--;
        return { text: out.slice(start, end), map: map.slice(start, end) };
      }
      function annotationRoot() {
        if (annoSession && right) {
          const panel = right.querySelector(`[data-sidebar-right-session="${CSS.escape(annoSession)}"][data-sidebar-right-panel]`);
          if (panel) return panel;
        }
        return right || document;
      }
      function annotationPct(pageEl, range, baseRect) {
        const surface = pageEl.matches?.(ANNO_HTML) ? pageEl : pageEl.querySelector(ANNO_SURFACE);
        if (!surface) return [];
        const base = baseRect || surface.getBoundingClientRect();
        if (base.width < 1 || base.height < 1) return [];
        const seen = new Set(), rects = [];
        for (const rect of range.getClientRects()) {
          if (rect.width < 1 || rect.height < 1) continue;
          const value = {
            x: (rect.left - base.left) / base.width,
            y: (rect.top - base.top) / base.height,
            w: rect.width / base.width,
            h: rect.height / base.height,
          };
          const key = [value.x, value.y, value.w, value.h].map(number => Math.round(number * 10000)).join(':');
          if (seen.has(key)) continue;
          seen.add(key);
          rects.push(value);
        }
        return rects.slice(0, 128);
      }
      // One normalized page text per paint pass: a page with ten marks would
      // otherwise rebuild the same text index ten times.
      function annotationPageIndex(pageEl, cache) {
        let entry = cache?.get(pageEl);
        if (!entry) {
          const html = pageEl.matches?.(ANNO_HTML);
          const surface = html ? pageEl : pageEl.querySelector(ANNO_SURFACE);
          const textEl = html ? pageEl : pageEl.querySelector(ANNO_TEXT);
          entry = { surface, base: surface?.getBoundingClientRect(), textEl, index: null, normalized: null };
          if (textEl) {
            entry.index = annotationIndex(textEl);
            entry.normalized = annotationNormalize(entry.index.text);
          }
          cache?.set(pageEl, entry);
        }
        return entry;
      }
      function annotationRects(pageEl, item, cache) {
        const entry = annotationPageIndex(pageEl, cache);
        const quote = normalizeQuote(item.quote);
        if (entry.textEl && entry.index && entry.normalized && quote) {
          const { index, normalized } = entry;
          const positions = [];
          for (let at = normalized.text.indexOf(quote); at >= 0; at = normalized.text.indexOf(quote, at + 1)) positions.push(at);
          let chosen = positions[0];
          if (positions.length > 1) {
            let best = -1;
            for (const at of positions) {
              let score = 0;
              if (item.prefix && normalized.text.slice(Math.max(0, at - item.prefix.length), at).endsWith(item.prefix)) score += 2;
              if (item.suffix && normalized.text.slice(at + quote.length, at + quote.length + item.suffix.length).startsWith(item.suffix)) score += 2;
              if (score > best) { best = score; chosen = at; }
            }
          }
          if (chosen !== undefined) {
            const startOffset = normalized.map[chosen];
            const endOffset = normalized.map[chosen + quote.length - 1];
            const start = startOffset === undefined ? null : annotationPoint(index, startOffset);
            const end = endOffset === undefined ? null : annotationPoint(index, endOffset + 1);
            if (start && end) {
              try {
                const range = document.createRange();
                range.setStart(start.node, start.offset);
                range.setEnd(end.node, end.offset);
                const rects = annotationPct(pageEl, range, entry.base);
                if (rects.length) return rects;
              } catch { /* The text layer may be mid-rebuild. */ }
            }
          }
        }
        // If the text layer exists but no longer holds the quote, the document
        // changed; drawing the stored rectangles would point at the wrong line.
        return entry.textEl ? [] : (Array.isArray(item.rects) ? item.rects : []);
      }
      // A zero-length span (the reader deleted the text) has no client rects:
      // draw a thin caret at the seam instead.
      function annotationCaret(entry, offset) {
        const { index, normalized } = entry;
        if (offset === undefined || !normalized || !normalized.text.length || !entry.base) return null;
        const at = Math.min(offset, normalized.text.length - 1);
        const from = normalized.map[at];
        if (from === undefined) return null;
        const start = annotationPoint(index, from), end = annotationPoint(index, from + 1);
        if (!start || !end) return null;
        try {
          const range = document.createRange();
          range.setStart(start.node, start.offset);
          range.setEnd(end.node, end.offset);
          const rect = range.getBoundingClientRect();
          if (!rect.height || !entry.base.width || !entry.base.height) return null;
          return {
            x: (rect.left - entry.base.left) / entry.base.width,
            y: (rect.top - entry.base.top) / entry.base.height,
            w: 2 / entry.base.width,
            h: rect.height / entry.base.height,
          };
        } catch { return null; }
      }
      function annotationSpanRects(pageEl, entry, from, to) {
        const { index, normalized } = entry;
        if (from === undefined || from < 0) return null;
        if (to - from <= 1) {
          const caret = annotationCaret(entry, from);
          return caret ? [caret] : null;
        }
        const startMap = normalized.map[from], endMap = normalized.map[to - 1];
        if (startMap === undefined || endMap === undefined) return null;
        const start = annotationPoint(index, startMap), end = annotationPoint(index, endMap + 1);
        if (!start || !end) return null;
        try {
          const range = document.createRange();
          range.setStart(start.node, start.offset);
          range.setEnd(end.node, end.offset);
          const rects = annotationPct(pageEl, range, entry.base);
          if (rects.length) return rects;
          const caret = annotationCaret(entry, from);
          return caret ? [caret] : null;
        } catch { return null; }
      }
      // After the agent edits the file the marked text is gone, so the mark can
      // no longer be found by its quote. The chars that surrounded it normally
      // survive: highlight the seam between them, which is what changed.
      function annotationAnchorRects(pageEl, item, cache) {
        const entry = annotationPageIndex(pageEl, cache);
        const { index, normalized } = entry;
        if (!entry.textEl || !index || !normalized || !normalized.text) return null;
        const span = locateChangedSpan(normalized.text, item.prefix, item.suffix, item.quote);
        if (!span) return null;
        const rects = annotationSpanRects(pageEl, entry, span.from, span.to);
        return rects ? { rects } : null;
      }
      function annotationLayer(pageEl) {
        const html = pageEl.matches?.(ANNO_HTML);
        const surface = html ? pageEl : pageEl.querySelector(ANNO_SURFACE);
        if (!surface) return null;
        if (html) surface.setAttribute('data-fdc-anno-host', '');
        let layer = surface.querySelector('[data-fdc-anno-layer]');
        if (!layer) {
          layer = document.createElement('div');
          layer.dataset.fdcAnnoLayer = '';
          surface.appendChild(layer);
        }
        return layer;
      }
      function sheetPanel() {
        const root = annotationRoot();
        const address = active()?.contentId;
        if (!workbookAddress(address)) return null;
         const preview = [...root.querySelectorAll('[data-textpreview-url]')].filter(node =>
           node.getAttribute('data-textpreview-url') === address && visibleSheetNode(node));
         if (preview.length > 1) return null;
         const panels = preview.length === 1 ? preview[0].querySelectorAll(`${ANNO_SHEET},${NATIVE_SHEET}`)
           : [...root.querySelectorAll(ANNO_SHEET)].filter(node => !node.closest('[data-textpreview-url]'));
        const visible = [...panels].filter(visibleSheetNode);
        return visible.length === 1 ? visible[0] : null;
      }
      const visibleSheetNode = node => node.getClientRects().length > 0 &&
        !node.closest('[hidden]') && getComputedStyle(node).visibility === 'visible';
      function sheetAnchor(panel) {
        if (panel.matches(NATIVE_SHEET)) {
          const frames = [...panel.querySelectorAll('[data-office-selection]')].filter(visibleSheetNode);
          const frame = frames.length === 0 ? panel.querySelector('[data-office-cell-cursor]') : frames.length === 1 ? frames[0] : null;
          if (!frame || !visibleSheetNode(frame)) return null;
          const rect = frame.getBoundingClientRect();
          const viewport = panel.querySelector('[data-office-viewport]')?.getBoundingClientRect();
          if (!viewport || rect.left < viewport.left - 1 || rect.top < viewport.top - 1 ||
            rect.right > viewport.right + 1 || rect.bottom > viewport.bottom + 1) return null;
          const range = nativeSheetRange(rect, [...panel.querySelectorAll('button[data-range]')].filter(visibleSheetNode)
            .map(node => ({ label: node.textContent.trim(), rect: node.getBoundingClientRect() })));
          const tabId = panel.getAttribute('aria-labelledby');
          const sheetName = tabId ? document.getElementById(tabId)?.textContent?.trim() : '';
          return range ? { quote: normalizeQuote(sheetName ? `${sheetName} · ${range}` : range), range, sheetName, rect } : null;
        }
        const box = panel.querySelector('.fortune-name-box input, .fortune-name-box [contenteditable], .fortune-name-box');
        const range = (box?.value || box?.textContent || '').trim();
        if (!/^[A-Z]{1,3}[1-9]\d*(?::[A-Z]{1,3}[1-9]\d*)?$/i.test(range)) return null;
        const value = (panel.querySelector('.fortune-fx-input')?.value || '').trim();
        const sheetName = panel.querySelector('[role="tab"][aria-selected="true"], .fortune-sheet-list-item-active')?.textContent?.trim();
        return { quote: normalizeQuote([sheetName, range, value].filter(Boolean).join(' · ')), range, sheetName,
          rect: panel.querySelector('.luckysheet-cell-selected')?.getBoundingClientRect() };
      }
       function sheetBubbleInfo(expectedPanel) {
         const panel = sheetPanel();
         if (!panel || (expectedPanel && panel !== expectedPanel)) return null;
         const anchor = sheetAnchor(panel);
         if (!anchor) return null;
         return { info: { pageEl: panel, surface: 'sheet', page: 1, quote: anchor.quote, range: null,
           sheetRange: anchor.range, sheetName: anchor.sheetName, address: active()?.contentId }, rect: anchor.rect };
       }
       function showAnnotationBubble(info, rect) {
         if (!annoBubble) {
           annoBubble = document.createElement('div');
           annoBubble.className = 'fdc-anno-bubble';
           annoBubble.innerHTML = '<button type="button" data-act="delete">删除线</button><button type="button" data-act="comment">批注</button>';
           annoBubble.addEventListener('pointerdown', event => event.preventDefault());
           annoBubble.querySelector('[data-act="delete"]').addEventListener('click', () => {
             if (annoPending && annoPending.surface !== 'sheet') createAnnotation(annoPending, 'delete', '');
           });
          annoBubble.querySelector('[data-act="comment"]').addEventListener('click', () => {
            if (!annoPending) return;
            const rect = annoBubble.getBoundingClientRect();
            openAnnotationEditor(annoPending, rect);
            hideBubble();
          });
          document.body.appendChild(annoBubble);
        }
         annoPending = info;
         annoBubble.querySelector('[data-act="delete"]').hidden = info.surface === 'sheet';
         annoBubble.hidden = false;
         placement(annoBubble, rect);
       }
       function addSheetAnnotation() {
         const found = sheetBubbleInfo();
         if (!found) { toast('请先点选可见的单元格或区域，再添加批注', true); return; }
         annotationContext(currentId(), found.info.address);
         openAnnotationEditor(found.info, found.rect);
       }
        const sessionRootSheet = () => workbookAddress(active()?.contentId);
      function nativeSlide(preview) {
        const address = active()?.contentId;
        if (!/\.pptx?$/i.test(decodeFilePath(address || '') || '') ||
          preview?.getAttribute('data-textpreview-url') !== address || !annotationRoot().contains(preview)) return null;
        const panels = [...preview.querySelectorAll('[data-office-document-area][role="tabpanel"]')].filter(visibleSheetNode);
        if (panels.length !== 1) return null;
        const panel = panels[0];
        // Native Office part IDs encode the engine's zero-based index. Do not
        // infer it from localized tab names, DOM order or stored selection.
        const label = panel.getAttribute('aria-labelledby') || '';
        const page = nativeSlidePage(panel.id, label);
        if (page === null) return null;
        const tab = document.getElementById(label);
        if (!tab?.matches('[role="tab"][aria-selected="true"]') || !preview.contains(tab) ||
          tab.getAttribute('aria-controls') !== panel.id) return null;
        return { pageEl: panel, preview, page, address, surface: 'ppt-native', quote: '' };
      }
      function addSlideAnnotation(anchor) {
        const preview = anchor.closest('[data-textpreview-url]');
        if (preview?.querySelector(ANNO_PAGE)) { toast('请在 PDF 预览中选中文字，再添加批注'); return; }
        const info = nativeSlide(preview);
        if (!info) { toast('未能确认原生预览中的当前幻灯片，无法添加页级批注', true); return; }
        annotationContext(currentId(), info.address);
        openAnnotationEditor(info, anchor.getBoundingClientRect());
      }
      function paintAnnotations() {
        if (disposed) return;
        const items = annotationPage();
        const numbers = new Map(items.map((item, index) => [item.id, index + 1]));
        const pageRoot = annotationRoot();
        const pages = [...pageRoot.querySelectorAll(ANNO_PAGE)].filter(element => element.getClientRects().length > 0);
        const pageOf = new Map(pages.map(element => [Number(element.getAttribute('data-pdf-page')), element]));
        const htmlHosts = [...pageRoot.querySelectorAll(ANNO_HTML)].filter(element => element.getClientRects().length > 0);
        const cache = new Map();
        const resolved = [];
        for (const item of items) {
           if (item.surface === 'sheet' || item.surface === 'ppt-native') continue;
           if (item.surface === 'html') {
            const host = htmlHosts[0];
            if (!host) continue;
            let rects = annotationRects(host, item, cache);
            let landed = false;
            if (!rects.length && item.status === 'sent') {
              const changed = annotationAnchorRects(host, item, cache);
              if (changed) { rects = changed.rects; landed = true; }
            }
            if (rects.length) resolved.push({ item, pageEl: host, rects, landed });
            continue;
          }
          const stored = Number(item.page) || 1;
          const order = [stored, stored - 1, stored + 1, stored - 2, stored + 2];
          let pageEl = null, rects = [], landed = false;
          // After the agent edits and repaginates the file, the same quote can
          // move a page or two. Follow it instead of pointing at the old line.
          for (const which of order) {
            const candidate = pageOf.get(which);
            if (!candidate) continue;
            const found = annotationRects(candidate, item, cache);
            if (found.length) { pageEl = candidate; rects = found; break; }
          }
          // Submitted, and the marked text is gone: the edit landed between the
          // chars that surrounded it, so highlight that seam instead.
          if (!rects.length && item.status === 'sent') {
            for (const which of order) {
              const candidate = pageOf.get(which);
              if (!candidate) continue;
              const changed = annotationAnchorRects(candidate, item, cache);
              if (changed) { pageEl = candidate; rects = changed.rects; landed = true; break; }
            }
          }
          if (pageEl && rects.length) resolved.push({ item, pageEl, rects, landed });
        }
        for (const pageEl of pages) pageEl.querySelector(`${ANNO_SURFACE} [data-fdc-anno-layer]`)?.replaceChildren();
        for (const { item, pageEl, rects, landed } of resolved) {
          const layer = annotationLayer(pageEl);
          if (!layer) continue;
          const sent = item.status === 'sent';
          const kind = landed ? 'is-done' : (item.type === 'delete' ? 'is-delete' : 'is-comment');
          for (const rect of rects) {
            const mark = document.createElement('div');
            mark.className = `fdc-anno-mark ${kind}${!landed && sent ? ' is-sent' : ''}`;
            mark.dataset.fdcAnnoId = item.id;
            mark.style.left = `${rect.x * 100}%`;
            mark.style.top = `${rect.y * 100}%`;
            mark.style.width = `${rect.w * 100}%`;
            mark.style.height = `${rect.h * 100}%`;
            mark.title = landed
              ? `已改动（原批注：${clipQuote(item.quote, 60)}）`
              : `${item.type === 'delete' ? '删除' : '修改'}：${clipQuote(item.quote, 60)}`;
            layer.appendChild(mark);
          }
          const first = rects[0];
          const badge = document.createElement('button');
          badge.type = 'button';
          badge.className = `fdc-anno-badge${landed ? ' is-done' : ''}`;
          badge.dataset.fdcAnnoId = item.id;
          badge.textContent = landed ? '✓' : String(numbers.get(item.id) || '');
          badge.style.left = `${(first.x + first.w) * 100}%`;
          badge.style.top = `${first.y * 100}%`;
          badge.title = landed ? '改动位置（点开批注）' : '打开批注';
          badge.addEventListener('pointerdown', event => {
            event.preventDefault();
            event.stopPropagation();
            openAnnotationPanel(item.id);
          });
          layer.appendChild(badge);
        }
      }
      function schedulePaint() {
        if (disposed || annoTimer) return;
        annoTimer = setTimeout(() => { annoTimer = 0; paintAnnotations(); }, 120);
      }
      function selectionInfo() {
        const selection = window.getSelection();
        if (!selection || selection.rangeCount !== 1 || selection.isCollapsed) return null;
        const range = selection.getRangeAt(0);
        if (!range.toString().trim()) return null;
        const startEl = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
        const pdfPage = startEl?.closest?.(ANNO_PAGE);
        const htmlHost = pdfPage ? null : startEl?.closest?.(ANNO_HTML);
        const pageEl = pdfPage || htmlHost;
        if (!pageEl || !annotationRoot().contains(pageEl)) return null;
        const surface = pdfPage ? 'pdf' : 'html';
        const endEl = range.endContainer.nodeType === 1 ? range.endContainer : range.endContainer.parentElement;
        if (!pageEl.contains(endEl)) return null;
        const quote = normalizeQuote(range.toString());
        if (!quote) return null;
        // A .ppt/.pptx mounted in the host office preview is rendered as PDF
        // pages too; distinguish it only so prompts say 第 N 页幻灯片.
        const isSlide = pdfPage && /\.(?:ppt|pptx)$/i.test(annoPath || '');
        return { range: range.cloneRange(), pageEl, surface: isSlide ? 'ppt' : surface, page: Number(pageEl.getAttribute('data-pdf-page')) || 1, quote };
      }
      function hideBubble() {
        if (annoBubble) annoBubble.hidden = true;
      }
      function hideEditor() {
        if (annoEditor) annoEditor.hidden = true;
      }
      function hidePanel() {
        if (annoPanel) annoPanel.hidden = true;
      }
      function closeAnnotationUi() {
        annoPending = undefined;
        hideBubble();
        hideEditor();
        hidePanel();
      }
      function toast(message, error) {
        if (disposed) return;
        if (!annoToast) {
          annoToast = document.createElement('div');
          annoToast.className = 'fdc-anno-toast';
          annoToast.setAttribute('role', 'status');
          annoToast.setAttribute('aria-live', 'polite');
          document.body.appendChild(annoToast);
        }
        annoToast.textContent = message;
        annoToast.classList.toggle('is-error', !!error);
        annoToast.hidden = false;
        clearTimeout(annoToastTimer);
        annoToastTimer = setTimeout(() => { if (annoToast) annoToast.hidden = true; }, 2600);
      }
      function placement(panel, rect) {
        panel.hidden = false;
        panel.style.left = '8px';
        panel.style.top = '8px';
        const width = panel.offsetWidth, height = panel.offsetHeight;
        // No anchor: keep the popup on the document half. The plugin is a
        // split view — the chat lives on the right, and a centered/floating
        // panel can cover it (user 2026-12-05「弹出也不应该在右侧遮盖会话」),
        // so dock to the left edge instead of the middle of the window.
        const noRect = !rect || !(rect.width >= 0 && rect.height >= 0 && (rect.left || rect.top));
        const left = noRect ? 8 : Math.max(8, Math.min(window.innerWidth - width - 8, rect.left));
        let top = noRect ? Math.max(40, (window.innerHeight - height) / 2)
          : rect.bottom + 6;
        if (top + height > window.innerHeight - 8) top = Math.max(8, (rect && !noRect ? rect.top : window.innerHeight) - height - 6);
        panel.style.left = `${left}px`;
        panel.style.top = `${top}px`;
      }
      function annotationContext(id, address) {
        const path = decodeFilePath(address || '');
        if (path === annoPath && id === annoSession) return;
        annoPath = path;
        annoSession = id || '';
        closeAnnotationUi();
        bump();
        schedulePaint();
      }
      function createAnnotation(info, type, note) {
        if (!annoPath) { closeAnnotationUi(); toast('当前文件不支持批注', true); return; }
        if (info.surface === 'ppt-native') {
          const current = nativeSlide(info.preview);
          if (current?.address !== info.address || current?.page !== info.page || current?.pageEl !== info.pageEl) {
            closeAnnotationUi(); toast('幻灯片已切换，批注未保存', true); return;
          }
          if (!normalizeQuote(note)) { toast('请填写本页幻灯片的批注意见', true); return; }
        }
        if (!info.pageEl.isConnected || !annotationRoot().contains(info.pageEl) ||
          (info.surface === 'sheet' && (info.address !== active()?.contentId || sheetPanel() !== info.pageEl))) {
          closeAnnotationUi();
          toast('文档已切换，批注未保存', true);
          return;
        }
        const textEl = info.pageEl.querySelector(ANNO_TEXT);
        let prefix = '', suffix = '';
        if (textEl) {
          const index = annotationIndex(textEl);
          const normalized = annotationNormalize(index.text);
          const quote = normalizeQuote(info.quote);
          let at = normalized.text.indexOf(quote);
          // Prefer the occurrence the reader actually selected when the same
          // phrase appears more than once on the page.
          const flat = annotationOffsetOf(textEl, info.range.startContainer, info.range.startOffset);
          if (flat >= 0) {
            const hint = normalized.map.findIndex(raw => raw >= flat);
            if (hint >= 0 && normalized.text.startsWith(quote, hint)) at = hint;
          }
          if (at < 0) {
            // Spacing differences between the selection and the text layer
            // would otherwise leave the mark without anchors, and a mark
            // without anchors cannot be found again after the file is edited.
            const loose = locateQuoteLoose(normalized.text, quote);
            if (loose) {
              prefix = normalized.text.slice(Math.max(0, loose.from - 24), loose.from);
              suffix = normalized.text.slice(loose.to, loose.to + 24);
            }
          } else {
            prefix = normalized.text.slice(Math.max(0, at - 24), at);
            suffix = normalized.text.slice(at + quote.length, at + quote.length + 24);
          }
        }
        book.add(annoPath, {
          page: info.page,
          surface: info.surface,
          type,
          quote: info.quote,
          sheetRange: info.sheetRange,
          sheetName: info.sheetName,
          note,
          prefix,
          suffix,
          // A sheet mark has no text range: its anchor is the cell address.
          rects: info.range ? annotationPct(info.pageEl, info.range) : undefined,
        });
        closeAnnotationUi();
        bump();
        schedulePaint();
        const saved = !book.saveFailed;
        toast(saved
          ? (type === 'delete' ? '已加删除线' : '已保存批注')
          : '批注只在本页有效（本地存储写入失败）', !saved);
        // A sheet has no marks to click on, so hand the reader the review list
        // right away: that is where the marks get submitted.
        if (info.surface === 'sheet' || info.surface === 'ppt-native') openAnnotationPanel();
      }
      function openAnnotationEditor(info, rect) {
        annoPending = info;
        if (!annoEditor) {
          annoEditor = document.createElement('div');
          annoEditor.className = 'fdc-anno-editor';
          annoEditor.innerHTML = '<div class="fdc-anno-quote"></div><textarea placeholder="写清要怎么改，例如：把口径改成 2026 年"></textarea>' +
            '<div class="fdc-anno-actions"><button type="button" data-act="cancel">取消</button><button type="button" class="primary" data-act="save">保存批注</button></div>';
          annoEditor.addEventListener('pointerdown', event => event.stopPropagation());
          annoEditor.querySelector('[data-act="cancel"]').addEventListener('click', () => { annoPending = undefined; hideEditor(); });
          annoEditor.querySelector('[data-act="save"]').addEventListener('click', () => {
            const note = annoEditor.querySelector('textarea').value;
            if (!annoPending) return;
            createAnnotation(annoPending, 'comment', note);
          });
          document.body.appendChild(annoEditor);
        }
        annoEditor.querySelector('.fdc-anno-quote').textContent = info.surface === 'ppt-native'
          ? `第 ${info.page} 页幻灯片 · 页级批注` : `「${clipQuote(info.quote, 90)}」`;
        annoEditor.querySelector('textarea').value = '';
        placement(annoEditor, rect);
        annoEditor.querySelector('textarea').focus();
      }
      function renderPanel(focusId) {
        if (!annoPanel) return;
        const items = annotationPage();
        const numbers = new Map(items.map((item, index) => [item.id, index + 1]));
        const pending = items.filter(item => item.status !== 'sent').length;
        annoPanel.querySelector('header b').textContent = String(items.length);
        const list = annoPanel.querySelector('.fdc-anno-list');
        list.replaceChildren();
        if (!items.length) {
          const empty = document.createElement('div');
          empty.className = 'fdc-anno-empty';
          empty.textContent = sessionRootSheet() ? '还没有批注。点选单元格或区域后点「批注」。'
            : /\.pptx$/i.test(annoPath || '') ? '还没有批注。原生预览可用「页级批注」，PDF 预览可选中文字。'
              : '还没有批注。在文档里选中文字，点「删除线」或「批注」。';
          list.appendChild(empty);
        }
        for (const item of items) {
          const row = document.createElement('li');
          row.className = `fdc-anno-item${item.id === focusId ? ' on' : ''}${item.status === 'sent' ? ' is-sent' : ''}`;
          row.dataset.id = item.id;
          // Document text is untrusted input: every label goes through
          // textContent, never innerHTML.
          const head = document.createElement('div');
          head.className = 'fdc-anno-head';
          const title = document.createElement('b');
          title.textContent = `#${numbers.get(item.id)} · ${item.surface === 'sheet' ? 'Excel 单元格' : item.surface === 'html' ? 'Markdown' : item.surface === 'ppt-native' ? `第 ${item.page} 页幻灯片（页级）` : item.surface === 'ppt' ? `第 ${item.page} 页幻灯片` : `第 ${item.page} 页`}`;
          const kind = document.createElement('em');
          kind.textContent = item.type === 'delete' ? '删除' : '修改';
          const tools = document.createElement('span');
          tools.className = 'fdc-anno-tools';
          for (const [action, label] of [['jump', '定位'], ['edit', '编辑'], ['del', '删除']]) {
            const button = document.createElement('button');
            button.type = 'button';
            button.dataset.act = action;
            button.textContent = label;
            tools.appendChild(button);
          }
          head.append(title, kind, tools);
          const quote = document.createElement('div');
          quote.className = 'fdc-anno-text';
          quote.textContent = `「${clipQuote(item.quote, 70)}」`;
          quote.hidden = item.surface === 'ppt-native';
          const note = document.createElement('div');
          note.className = 'fdc-anno-note';
          note.textContent = item.type === 'delete'
            ? (item.note || '删掉这段文字。')
            : (item.note || '按意见修改这段文字。');
          row.append(head, quote, note);
          list.appendChild(row);
        }
        const pendingLabel = annoPanel.querySelector('footer span');
        pendingLabel.textContent = items.length === 0 ? '还没有批注' : (pending ? `${pending} 条待提交` : '已全部提交');
        annoPanel.querySelector('[data-act="submit"]').disabled = pending === 0;
        annoPanel.dataset.focus = focusId || '';
      }
      function openAnnotationPanel(focusId, anchor) {
        if (!annoPanel) {
          annoPanel = document.createElement('div');
          annoPanel.className = 'fdc-anno-panel';
          annoPanel.setAttribute('role', 'dialog');
          annoPanel.setAttribute('aria-label', '文档批注');
          annoPanel.innerHTML = '<header><span>文档批注 · <b>0</b> 条</span><button type="button" data-act="close" aria-label="关闭批注面板">×</button></header><ul class="fdc-anno-list"></ul>' +
            '<footer><span></span><button type="button" data-act="clear">清空</button><button type="button" class="primary" data-act="submit">提交给 AI</button></footer>';
          annoPanel.addEventListener('pointerdown', event => event.stopPropagation());
          annoPanel.querySelector('[data-act="close"]').addEventListener('click', hidePanel);
          annoPanel.querySelector('[data-act="submit"]').addEventListener('click', submitAnnotations);
          annoPanel.querySelector('[data-act="clear"]').addEventListener('click', () => {
            if (!annoPath || !book.count(annoPath)) return;
            if (!window.confirm(`清空「${relativeToWorkspace(annoPath, sessionCwd(annoSession)) || annoPath}」的全部批注？`)) return;
            book.clear(annoPath);
            bump(); renderPanel(); schedulePaint();
          });
          annoPanel.querySelector('.fdc-anno-list').addEventListener('click', event => {
            const button = event.target.closest('button[data-act]');
            const row = event.target.closest('.fdc-anno-item');
            if (!row) return;
            const item = annotationPage().find(entry => entry.id === row.dataset.id);
            if (!item || !button) return;
            event.preventDefault();
            event.stopPropagation();
            const action = button.dataset.act;
            if (action === 'jump') {
              if (item.surface === 'ppt-native') {
                toast(`请在原生预览中切换到第 ${item.page} 页幻灯片`);
                return;
              }
              // Sheet annotations have no DOM marks: the anchor is a cell
              // address like B15 (user 2026-12-05「定位按钮点了没用」). Drive
              // the name box — typing an address there and pressing Enter
              // selects that cell, which is FortuneSheet's own goto mechanism.
              if (item.surface === 'sheet') {
                const address = item.sheetRange;
                const panel = sheetPanel();
                if (panel?.matches(NATIVE_SHEET)) {
                  toast(`请在原生预览中定位到 ${[item.sheetName, address].filter(Boolean).join(' · ') || '批注对应的单元格'}`);
                  return;
                }
                if (item.sheetName && (!panel || sheetAnchor(panel)?.sheetName !== item.sheetName)) {
                  toast(`请先切换到工作表「${item.sheetName}」`);
                  return;
                }
                const nameBox = panel?.querySelector('.fortune-name-box input, .fortune-name-box [contenteditable], .fortune-name-box');
                if (address && nameBox) {
                  nameBox.focus();
                  if ('value' in nameBox) nameBox.value = address;
                  else nameBox.textContent = address;
                  nameBox.dispatchEvent(new Event('input', { bubbles: true }));
                  nameBox.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
                  nameBox.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true }));
                  nameBox.blur();
                } else {
                  toast(address ? '未找到表格名称框，无法定位' : '该批注没有单元格地址');
                }
                row.classList.add('on');
                return;
              }
              const root = annotationRoot();
              const mark = root.querySelector(`[data-fdc-anno-id="${CSS.escape(item.id)}"]`);
              const pageEl = mark?.closest(ANNO_PAGE) || root.querySelector(`${ANNO_PAGE}[data-pdf-page="${item.page}"]`);
              pageEl?.scrollIntoView({ block: 'center', behavior: 'smooth' });
              row.classList.add('on');
            } else if (action === 'del') {
              book.remove(annoPath, item.id);
              bump(); renderPanel(); schedulePaint();
            } else if (action === 'edit') {
              const note = row.querySelector('.fdc-anno-note');
              if (row.querySelector('textarea')) return;
              const textarea = document.createElement('textarea');
              textarea.value = item.note || '';
              note.replaceChildren(textarea);
              const save = document.createElement('button');
              save.type = 'button';
              save.className = 'primary';
              save.textContent = '保存';
              save.style.marginTop = '4px';
              save.addEventListener('click', event => {
                event.stopPropagation();
                if (item.surface === 'ppt-native' && !normalizeQuote(textarea.value)) {
                  toast('请填写本页幻灯片的批注意见', true); return;
                }
                book.update(annoPath, item.id, { note: textarea.value });
                bump(); renderPanel(item.id); schedulePaint();
              });
              note.appendChild(save);
              textarea.focus();
            }
          });
          document.body.appendChild(annoPanel);
        }
        renderPanel(focusId);
        // 统一位置（用户 2026-12-05）：所有格式的批注面板都开在工具栏「批注」
        // 按钮正下方，不再跟随选区或落在窗口右缘遮住会话。
        const toggle = anchor || document.querySelector('[data-fdc-anno-toggle]');
        const rect = toggle?.getBoundingClientRect?.();
        placement(annoPanel, rect);
      }
      function sessionsService() {
        for (const candidate of [scoped, ctx]) {
          try {
            const value = candidate?.get?.('sessions') || candidate?.sessions;
            if (value) return value;
          } catch { /* keep looking */ }
        }
        return undefined;
      }
      function sessionCwd(sessionId) {
        try {
          const rows = sessionsService()?.list?.getSnapshot?.()?.byId || {};
          return rows[sessionId]?.cwd || '';
        } catch { return ''; }
      }
      let annoSubmitting = false;
      async function submitAnnotations() {
        if (annoSubmitting) return;
        const path = annoPath, session = annoSession;
        if (!path) { toast('当前文件不支持批注', true); return; }
        if (!session) { toast('会话尚未就绪，稍后再试', true); return; }
        const items = book.items(path).filter(item => item.status !== 'sent')
          .slice().sort((left, right) => left.page - right.page || (left.createdAt || 0) - (right.createdAt || 0));
        if (!items.length) { toast('没有待提交的批注'); return; }
        const file = relativeToWorkspace(path, sessionCwd(session));
        const prompt = formatAnnotationPrompt(file, items);
        annoSubmitting = true;
        if (annoPanel) annoPanel.querySelector('[data-act="submit"]').disabled = true;
        let timer;
        try {
          const scope = sessionsService()?.scope?.(session);
          const conversation = typeof scope?.get === 'function' ? scope.get('conversation') : scope?.conversation;
          if (!conversation || typeof conversation.send !== 'function') throw new Error('会话发送服务不可用');
          // A stuck host channel must not leave the button disabled forever.
          await Promise.race([
            conversation.send(prompt),
            new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('发送超时，可能已排队')), 15000); }),
          ]);
          book.markSent(path, items.map(item => item.id));
          if (path === annoPath) {
            bump();
            renderPanel();
            schedulePaint();
          }
          toast(`已提交 ${items.length} 条批注`);
        } catch (error) {
          toast(`提交失败：${error?.message || error}`, true);
        } finally {
          clearTimeout(timer);
          annoSubmitting = false;
          if (annoPanel && !annoPanel.hidden) renderPanel();
        }
      }
      function installAnnotations() {
        let sheetTimer = 0;
        const pointer = event => {
          if (event.target instanceof Element && event.target.closest('.fdc-anno-bubble,.fdc-anno-editor,.fdc-anno-panel,.fdc-anno-toast')) return;
          clearTimeout(sheetTimer);
          const workbook = event.target instanceof Element && event.target.closest(`${ANNO_SHEET},${NATIVE_SHEET}`);
          if (workbook && sheetPanel() === workbook) {
            const native = workbook.matches(NATIVE_SHEET);
            if (event.type === 'keyup' && !/^(Arrow(?:Up|Down|Left|Right)|Home|End|PageUp|PageDown|Tab|Enter)$/.test(event.key)) return;
            hideBubble();
            if (event.type === 'mouseup' && (event.button !== 0 || (native && !event.target.closest('[data-office-viewport]')))) return;
            const address = active()?.contentId;
            const retry = remaining => {
              if (disposed || address !== active()?.contentId || sheetPanel() !== workbook) return;
              const found = sheetBubbleInfo(workbook);
              const r = found?.rect;
              const hit = event.type !== 'mouseup' || (r && event.clientX >= r.left - 2 && event.clientX <= r.right + 2 &&
                event.clientY >= r.top - 2 && event.clientY <= r.bottom + 2);
              if (found && (!native || hit)) {
                annotationContext(currentId(), address);
                const fallback = event.type === 'mouseup' ? { left: event.clientX, top: event.clientY, bottom: event.clientY, right: event.clientX } : undefined;
                showAnnotationBubble(found.info, r?.width > 0 ? r : fallback);
              } else if (native && remaining > 0) sheetTimer = setTimeout(() => retry(remaining - 1), 50);
            };
            sheetTimer = setTimeout(() => retry(12), native ? 100 : 0);
            return;
          }
          setTimeout(() => {
            if (disposed) return;
            const info = selectionInfo();
            if (!info) {
              if (!annoEditor || annoEditor.hidden) annoPending = undefined;
              hideBubble();
              return;
            }
            showAnnotationBubble(info, info.range.getBoundingClientRect());
          }, 0);
        };
        const scroll = () => {
          clearTimeout(sheetTimer);
          if (annoEditor && !annoEditor.hidden) return;
          annoPending = undefined;
          hideBubble();
        };
        const escape = event => { if (event.key === 'Escape') { clearTimeout(sheetTimer); closeAnnotationUi(); } };
        const outside = event => {
          if (!(event.target instanceof Element)) return;
          if (event.target.closest('.fdc-anno-panel,.fdc-anno-editor,.fdc-anno-bubble,[data-fdc-anno-toggle]')) return;
          clearTimeout(sheetTimer);
          hidePanel();
          if (annoEditor && !annoEditor.hidden) { annoPending = undefined; hideEditor(); }
          hideBubble();
        };
        const resize = () => { clearTimeout(sheetTimer); hidePanel(); hideBubble(); };
        const changes = new MutationObserver(records => {
          for (const record of records) {
            if (record.type === 'attributes') {
              if (record.target.matches?.(ANNO_SURFACE) || record.target.matches?.(ANNO_PAGE)) {
                schedulePaint();
                return;
              }
              continue;
            }
            const nodes = [...record.addedNodes, ...record.removedNodes];
            if (nodes.some(node => node instanceof Element && (node.matches(ANNO_PAGE) || node.matches(ANNO_TEXT) || node.matches(ANNO_SURFACE) || node.matches(ANNO_HTML) || node.matches('[data-fdc-anno-layer]') || !!node.closest(ANNO_TEXT)))) {
              schedulePaint();
              return;
            }
          }
        });
        changes.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
        // `storage` fires only in other windows/tabs; apply the exact record and
        // repaint so both windows converge without a reload.
        const storage = event => {
          if (event.key === null) {
            book.reload();
            model.reload();
            bump();
            schedulePaint();
            if (annoPanel && !annoPanel.hidden) renderPanel();
            schedule();
            return;
          }
          let changed = false;
          if (event.key === 'dsh.document-view.v1') { model.reload(); changed = true; }
          if (book.applyStorageEvent(event.key, event.newValue)) changed = true;
          if (!changed) return;
          bump();
          schedulePaint();
          if (annoPanel && !annoPanel.hidden) renderPanel();
          if (event.key === 'dsh.document-view.v1') schedule();
        };
        window.addEventListener('storage', storage);
        document.addEventListener('mouseup', pointer, true);
        document.addEventListener('keyup', pointer, true);
        document.addEventListener('scroll', scroll, true);
        document.addEventListener('keydown', escape, true);
        document.addEventListener('pointerdown', outside, true);
        window.addEventListener('resize', resize);
        return () => {
          clearTimeout(sheetTimer);
          changes.disconnect();
          document.removeEventListener('mouseup', pointer, true);
          document.removeEventListener('keyup', pointer, true);
          document.removeEventListener('scroll', scroll, true);
          document.removeEventListener('keydown', escape, true);
          document.removeEventListener('pointerdown', outside, true);
          window.removeEventListener('resize', resize);
          window.removeEventListener('storage', storage);
          clearTimeout(annoTimer);
          annoBubble?.remove();
          annoEditor?.remove();
          annoPanel?.remove();
          annoToast?.remove();
          clearTimeout(annoToastTimer);
        };
      }

      function clearIntent() {
        pendingIntent = undefined;
        clearTimeout(intentTimer);
      }
      function commitDrag() {
        if (drag?.changed) model.save();
        drag = undefined;
      }
      // The host's built-in HTML preview is a DOMPurify-sanitized document with
      // CSP `script-src 'none'` and an empty sandbox, so any single-file page
      // that lays itself out with inline JS (a deck calling fit()) never runs
      // The host renders HTML previews inside an empty sandbox with CSP
      // `script-src 'none'`, so every inline script is dead and a page that sizes
      // itself with JS stays at its intrinsic width and gets clipped. The host
      // ships its own escape hatch — an "临时解锁（不安全）" control that switches the
      // preview to the scripted blob renderer. Drive that instead of re-rendering
      // the sanitized markup ourselves: the page keeps its own paging and fit().
      const unlockTried = new WeakSet();
      function unlockHtmlPreview() {
        const host = document.querySelector('iframe[data-html-preview]:not([data-fdc-html])');
        if (!host || host.getAttribute('sandbox') !== '') return;
        if (unlockTried.has(host)) return;
        const panel = document.querySelector('[data-rightbar-col]') || host.parentElement;
        if (!panel) return;
        const scope = panel || document;
        const clickable = scope.querySelectorAll('button,[role="button"]');
        for (const node of clickable) {
          const label = ((node.textContent || '') + ' ' + (node.getAttribute('aria-label') || '')).trim();
          if (label.includes('临时解锁') || /unlock/i.test(label)) {
            node.click();
            unlockTried.add(host);
            return;
          }
        }
      }
      function consumeIntent(id, address) {
        if (!pendingIntent) return;
        const intent = pendingIntent;
        if (intent.id !== id || Date.now() >= intent.expires || !model.auto) { clearIntent(); return; }
        // A collapsed right panel must not swallow the intent: turning
        // collaboration on is exactly what expands it, so requiring
        // `isExpanded()` here deadlocked the fresh-session case — the reader
        // opens the Word card, the panel is still closed, and the intent is
        // dropped before the panel ever opens (user 2026-11-29).
        if (!isDocument(address)) return;
        let matches = intent.requested === address;
        const prefix = `dsh-resource://file/session/${id}/`;
        if (!matches && intent.path && address.startsWith(prefix)) {
          try {
            const viewed = decodeURIComponent(address.slice(prefix.length)).replace(/\\/g,'/');
            const clicked = intent.path.replace(/\\/g,'/');
            matches = clicked === viewed || (!viewed.startsWith('/') && !/^[A-Za-z]:/.test(viewed) && clicked.endsWith(`/${viewed}`));
          } catch {}
        }
        // The card's title and the tab address disagree in shape (an absolute
        // path vs `dsh-resource://file/session/<id>/…`), and a mismatch used to
        // drop the intent silently — which is why opening a Word card in a fresh
        // session never turned collaboration on (user 2026-11-29). The intent
        // already names this session and a document, so a document opening in it
        // fulfils the intent even when the two shapes cannot be reconciled.
        if (!matches && !intent.path) return;
        clearIntent();
        model.observe(id, address, true);
      }
      function setLayout(id, ratio) {
        if (!id || currentId() !== id) return;
        commitDrag();
        model.setRatio(id, ratio);
        schedule();
      }
      function focusNarrowPanel(panel) {
        const chat = focusView === 'chat';
        const region = chat ? center : panel;
        focusView = undefined;
        if (!region) return;
        const target = [...region.querySelectorAll(chat ? 'textarea,[contenteditable="true"]' : 'iframe,[role="document"],[tabindex="0"]')].find(node =>
          !node.disabled && node.getBoundingClientRect().width > 0 && getComputedStyle(node).visibility !== 'hidden');
        if (target) target.focus({preventScroll:true});
        else {
          if (!focusMarks.has(region)) focusMarks.set(region, region.getAttribute('tabindex'));
          region.setAttribute('tabindex','-1'); region.focus({preventScroll:true});
        }
      }
      function toggle(id) {
        clearIntent();
        if (!id || id !== currentId()) return;
        const tab = active();
        model.toggle(id, tab?.contentId);
        if (!model.session(id).enabled) {
          right?.querySelector('[data-sidebar-right-mode="push"]')?.click();
        }
        if (model.session(id).enabled && !sidebar.isExpanded()) {
          try {
            // Never open the file browser for a user who just flipped the switch:
            // with no document on screen it looked like an unrelated directory
            // panel popping up. Reveal the sidebar only when it already shows the
            // document (or the file view) this session is working with.
            if (isDocument(tab?.contentId) || tab?.kind === 'files' || tab?.kind === 'browser') sidebar.toggleExpanded();
          } catch { /* The arriving session may not have adopted its sidebar yet. */ }
        }
        narrowView = 'document';
        schedule();
      }
      function Controls({ collaborationSessionId: id, documentSeat }) {
        React.useSyncExternalStore(listener => { listeners.add(listener); return () => listeners.delete(listener); }, () => revision);
        const [settingsOpen, setSettingsOpen] = React.useState(false);
        const anchor = React.useRef(null), popover = React.useRef(null);
        React.useLayoutEffect(() => {
          if (!settingsOpen) return;
          const position = () => {
            const bounds = anchor.current?.getBoundingClientRect(), panel = popover.current;
            if (!bounds || !panel) return;
            panel.style.left = `${Math.max(8, Math.min(window.innerWidth - panel.offsetWidth - 8, bounds.right - panel.offsetWidth))}px`;
            panel.style.top = `${Math.max(8, Math.min(window.innerHeight - panel.offsetHeight - 8, bounds.bottom + 6))}px`;
          };
          const outside = event => {
            if (!anchor.current?.contains(event.target) && !popover.current?.contains(event.target)) setSettingsOpen(false);
          };
          const escape = event => {
            if (event.key === 'Escape') { event.stopPropagation(); setSettingsOpen(false); anchor.current?.focus(); }
          };
          position();
          popover.current?.querySelector('input,button')?.focus({preventScroll:true});
          window.addEventListener('resize',position); document.addEventListener('scroll',position,true);
          document.addEventListener('pointerdown',outside,true); document.addEventListener('keydown',escape,true);
          return () => {
            window.removeEventListener('resize',position); document.removeEventListener('scroll',position,true);
            document.removeEventListener('pointerdown',outside,true); document.removeEventListener('keydown',escape,true);
          };
        }, [settingsOpen]);
        React.useEffect(() => { setSettingsOpen(false); }, [id]);
        if (!id) return null;
        const state = model.session(id);
        const h = React.createElement;
        if (documentSeat) {
          const sheet = !!sessionRootSheet();
          const count = annotationCount();
          return h('div', { className:'fdc-control' },
            h('button', { type:'button', title: sheet
                ? '查看这份表格的单元格批注'
                : '在文档里划线批注，汇总后一键交给 AI',
              'data-fdc-anno-toggle':'',
              onClick:event => {
                if (toggleWordPreviewMarks(event.currentTarget)) return;
                if (annoPanel && !annoPanel.hidden) { hidePanel(); return; }
                openAnnotationPanel(undefined, event.currentTarget);
              } }, count ? `批注 ${count}` : '批注'),
            sheet && h('button', { type:'button', title:'给当前单元格（或选区）写批注，汇总后与 Word、PDF 的批注一起提交给 AI',
              onClick:() => addSheetAnnotation() }, '添加批注'),
            /\.pptx$/i.test(decodeFilePath(active()?.contentId || '') || '') && h('button', {
              type:'button', title:'给当前原生幻灯片写页级批注（不包含选中文字）',
              onClick:event => addSlideAnnotation(event.currentTarget),
            }, '页级批注'),
            null);
        }
        const icon = h('svg', {width:14,height:14,viewBox:'0 0 16 16',fill:'none','aria-hidden':true},
          h('rect',{x:2,y:2,width:12,height:12,rx:2,stroke:'currentColor'}),h('path',{d:'M9 2v12',stroke:'currentColor'}));
        return h('div', { className:'fdc-control' },
          h('button', { type:'button', 'aria-label':'文档协作模式', 'aria-pressed':state.enabled,
            title:state.enabled ? '退出文档协作，恢复普通会话布局' : '文档放在中间，对话放在右侧', onClick:() => toggle(id) },
            icon, '文档协作', h('span', { className:'fdc-mode-state' }, state.enabled ? 'on' : 'off')),
          h('button', { type:'button', className:'fdc-settings', ref:anchor, 'aria-label':'文档协作设置', 'aria-haspopup':'dialog', 'aria-expanded':settingsOpen,
            onClick:() => setSettingsOpen(value => !value) }, h('svg',{width:12,height:12,viewBox:'0 0 16 16',fill:'none','aria-hidden':true},h('path',{d:'m4 6 4 4 4-4',stroke:'currentColor',strokeWidth:1.5}))),
          settingsOpen && createPortal(h('div', {className:'fdc-panel',ref:popover,role:'dialog','aria-label':'文档协作选项'}, h('label', null, h('input', { type:'checkbox', checked:model.auto,
              onChange:event => { model.setAuto(event.target.checked); notify(`${fingerprint}:auto:${model.auto}`); schedule(); } }), '查看文档时自动进入协作模式'),
              h('div', {className:'fdc-presets',role:'group','aria-label':'分栏布局'},
                ...[['文档优先',0.35],['均衡',0.5],['对话优先',0.65]].map(([label,ratio]) => h('button', {
                  key:label,type:'button','aria-pressed':Math.abs(state.ratio-ratio)<0.001,
                  onClick:() => setLayout(id,ratio)
                },label))),
              h('p', null, '拖动分隔线调整宽度，双击或按 Home 恢复默认。'),
              h('p', null, '默认关闭。点击文件或切换文件标签时生效；AI 后台读写文件不会切换布局。手动退出后，同一文件不会反复开启。')),document.body));
      }
      function restoreFocusMarks() {
        for (const [node,value] of focusMarks) {
          if (value === null) node.removeAttribute('tabindex');
          else node.setAttribute('tabindex',value);
        }
        focusMarks.clear();
      }
      function removeGeometry() {
        restoreFocusMarks();
        if (frame) {
          frame.removeAttribute('data-fdc-active');
          frame.removeAttribute('data-fdc-narrow');
          frame.style.removeProperty('--fdc-columns');
        }
        if (divider) divider.hidden = true;
        if (compact) compact.hidden = true;
        commitDrag(); focusView = undefined;
      }
      function markHeader() {
        const actions = center?.querySelector('[data-slot="conversation.session.header.actions"]')?.parentElement;
        const cluster = actions?.parentElement, row = cluster?.parentElement;
        if (!cluster?.querySelector('nav') || !row?.querySelector('[data-conversation-header-corner]')) return;
        const elements = [[actions,'data-fdc-header-actions'],[cluster,'data-fdc-title-cluster'],[row,'data-fdc-title-row'],[row.parentElement,'data-fdc-header']];
        const utilities = row.querySelector('[data-slot="conversation.session.header.utilities"]')?.parentElement;
        if (utilities) elements.push([utilities,'data-fdc-header-utilities']);
        for (const [node, attribute] of elements) { node.setAttribute(attribute,''); headerMarks.set(node,attribute); }
        for (const [node, attribute] of headerMarks) {
          if (!node.isConnected) { node.removeAttribute(attribute); headerMarks.delete(node); }
        }
      }
      const workbookZoom = node => parseFloat(node.querySelector('.fortune-zoom-ratio-current')?.textContent || '') / 100;
      function zoomStep(node, goal) {
        const current = workbookZoom(node);
        if (!Number.isFinite(current) || Math.abs(current - goal) < 0.05) return false;
        // Native controls update both the canvas and the displayed percentage.
        // One click per animation frame avoids batching repeated stale ratios.
        const buttons = node.querySelectorAll('.fortune-zoom-container .fortune-zoom-button[role="button"]');
        const button = current < goal ? buttons[1] : buttons[0];
        if (!button) return false;
        button.click();
        return true;
      }
      function syncWorkbook(panel, enabled, fullscreen, projectedWidth) {
        for (const [node] of workbooks) if (!node.isConnected) workbooks.delete(node);
        const node = Array.from(panel?.querySelectorAll('[data-excel-preview]') || []).find(element =>
          !element.closest('[hidden]') && element.getBoundingClientRect().width > 0 && getComputedStyle(element).visibility !== 'hidden');
        if (!node) return;
        const width = node.getBoundingClientRect().width, zoom = workbookZoom(node);
        if (!Number.isFinite(zoom) || width < 1) return;
        let record = workbooks.get(node);
        if (!record) {
          record = { mode:'push', width:fullscreen ? projectedWidth : width, zoom, manual:false };
          workbooks.set(node,record);
        }
        if (record.switching) return;
        if (enabled && fullscreen) {
          if (record.mode !== 'fullscreen') { record.mode = 'fullscreen'; record.manual = false; }
          if (!record.manual) {
            const goal = Math.max(0.1, Math.min(4, Math.round(record.zoom * width / Math.max(1,record.width) * 10) / 10));
            if (zoomStep(node,goal)) schedule();
          }
        } else {
          if (record.mode === 'fullscreen') record.mode = record.manual ? 'push' : 'restoring';
          if (record.mode === 'restoring' && zoomStep(node,record.zoom)) { schedule(); return; }
          record.mode = 'push'; record.width = width; record.zoom = workbookZoom(node); record.manual = false;
        }
      }
      function manualZoom(event) {
        if (!event.isTrusted || !(event.target instanceof Element)) return;
        const keyboard = event.type === 'keydown' && (event.ctrlKey || event.metaKey) && ['+','=','-','0'].includes(event.key);
        const control = keyboard ? event.target : event.target.closest('.fortune-zoom-container');
        const node = control?.closest('[data-excel-preview]');
        const record = node && workbooks.get(node);
        if (record) { record.manual = true; if (record.mode === 'restoring') record.mode = 'push'; }
      }
      function sheetGesture(event) {
        if (!event.isTrusted || !(event.target instanceof Element)) return;
        const target = event.target.closest('.fortune-sheettab-container-c > *, .fortune-sheet-list-item');
        const node = target?.closest('[data-excel-preview]'), record = node && workbooks.get(node);
        if (!record || record.mode !== 'fullscreen') return;
        if (record.manual) { workbooks.delete(node); return; }
        event.preventDefault(); event.stopImmediatePropagation();
        if (record.switching) return;
        record.switching = true;
        let remaining = 40;
        const restore = () => {
          if (disposed || !node.isConnected || !target.isConnected) return;
          if (!record.manual && remaining-- && zoomStep(node,record.zoom)) { requestAnimationFrame(restore); return; }
          workbooks.delete(node);
          if (event.type === 'contextmenu') target.dispatchEvent(new MouseEvent('contextmenu', {bubbles:true,cancelable:true,clientX:event.clientX,clientY:event.clientY,button:2}));
          else target.click();
          schedule();
        };
        restore();
      }
      // Read the host's inline track, never our own overridden computed grid.
      // Measuring the sidebar here feeds the previous collaboration width back
      // into the next layout, preventing both collapse and native resizing.
      function sidebarWidth() {
        const track = frame?.style.gridTemplateColumns.match(/^\s*(\d+(?:\.\d+)?)px(?:\s|$)/);
        if (track) return Number(track[1]);
        if (frame?.hasAttribute('data-sidebar-collapsed')) return 0;
        return center?.previousElementSibling?.getBoundingClientRect().width || 0;
      }
      function markShell() {
        const column = document.querySelector('[data-rightbar-col]');
        const next = column?.parentElement;
        // The collapsed marker disappears when the panel opens. The owning
        // frame's explicit grid tracks remain present in both presentations.
        if (!next || !next.style.gridTemplateColumns) return false;
        if (frame !== next) {
          removeGeometry();
          center?.removeAttribute('data-fdc-center');
          divider?.remove(); compact?.remove();
          frame = next;
          frameObserver.disconnect(); nativeColumns = frame.style.gridTemplateColumns;
          frameObserver.observe(frame, {attributes:true,attributeFilter:['style']});
          right = column; center = right.previousElementSibling;
          if (!center) return false;
          center.setAttribute('data-fdc-center', '');
          divider = document.createElement('div');
          divider.dataset.fdcDivider = '';
          divider.setAttribute('role','separator'); divider.setAttribute('aria-label','调整文档与对话宽度');
          divider.title = '拖动调整宽度；双击或 Home 恢复默认';
          divider.addEventListener('dblclick', () => setLayout(currentId(),0.35));
          divider.setAttribute('aria-orientation','vertical'); divider.tabIndex = 0; divider.hidden = true;
          divider.addEventListener('pointerdown', event => {
            if (event.button !== 0 || !currentId()) return;
            event.preventDefault();
            commitDrag();
            drag = { id:currentId(), pointer:event.pointerId, changed:false };
            divider.setPointerCapture(event.pointerId);
          });
          divider.addEventListener('pointermove', event => {
            if (!drag || drag.pointer !== event.pointerId || drag.id !== currentId()) return;
            const rect = frame.getBoundingClientRect();
            const left = sidebarWidth();
            const previous = model.session(drag.id).ratio;
            model.setRatio(drag.id, (rect.right - event.clientX) / Math.max(1, rect.width - left), false);
            drag.changed ||= previous !== model.session(drag.id).ratio;
            schedule();
          });
          const release = commitDrag;
          divider.addEventListener('pointerup', release); divider.addEventListener('pointercancel', release); divider.addEventListener('lostpointercapture', release);
          divider.addEventListener('keydown', event => {
            const id = currentId();
            if (!id || !['ArrowLeft','ArrowRight','Home'].includes(event.key)) return;
            event.preventDefault();
            const width = frame.getBoundingClientRect().width, left = sidebarWidth();
            const geometry = solveColumns(width,left,model.session(id).ratio);
            const available = width-left;
            if (geometry.narrow || available <= 0) return;
            const ratio = geometry.chat/available;
            const minimum = Math.max(0.2,400/available), maximum = Math.min(0.65,1-360/available);
            setLayout(id,event.key === 'Home' ? 0.35 : Math.max(minimum,Math.min(maximum,ratio+(event.key === 'ArrowLeft' ? 0.02 : -0.02))));
            schedule();
          });
          compact = document.createElement('div'); compact.dataset.fdcCompact = ''; compact.hidden = true;
          for (const [label, view] of [['文档','document'],['对话','chat'],['退出协作','exit']]) {
            const button = document.createElement('button'); button.type = 'button'; button.textContent = label;
            button.dataset.view = view;
            button.addEventListener('click', () => {
              if (view === 'exit') toggle(currentId());
              else { narrowView = view; focusView = view; schedule(); }
            });
            compact.appendChild(button);
          }
          frame.append(divider, compact);
          schedulePaint();
        }
        if (observedFrame !== frame) { resize.disconnect(); resize.observe(frame); observedFrame = frame; observedPanel = undefined; }
        markHeader();
        return true;
      }
      function sync() {
        if (disposed) return;
        const focused = document.activeElement;
        const id = currentId();
        if (drag && drag.id !== id) commitDrag();
        if (!id) { clearIntent(); removeGeometry(); notify('none'); return; }
        const tab = active();
        const address = tab?.contentId || '';
        const state = model.session(id);
        const inventory = sidebar.openTabs.getSnapshot();
        const sessionRoot = document.querySelector(`[data-sidebar-right-session="${CSS.escape(id)}"]`) || right || document;
        const htmlPreview = !!sessionRoot.querySelector('iframe[data-html-preview]');
        const docs = inventory.filter(entry => entry.sessionId === id && isDocument(entry.contentId)).length + (htmlPreview ? 1 : 0);
        // A document the AI just wrote shows up as a deliverable card / file
        // mention in the conversation before anybody opens it. That presence —
        // not only an opened tab — is "查看文档" under auto mode: enter
        // collaboration for the session's first document by itself. (.md/.docx
        // only; HTML previews and images stay out of this.)
        const presentedDocument = !!sessionRoot.querySelector(
          '[data-presented-file] button[title$=".md"],[data-presented-file] button[title$=".docx"],[data-presented-file] button[title$=".MD"],[data-presented-file] button[title$=".DOCX"]');
        if (presentedDocument) model.autoEnter(id);
        model.observeCount(id, docs);
        consumeIntent(id, address);
        const expanded = sidebar.isExpanded();
        const changed = id !== lastSession || address !== lastAddress;
        if (changed) narrowView = 'document';
        lastSession = id; lastAddress = address;
        annotationContext(id, address);
        const shellReady = markShell();
        const panel = right?.querySelector(`[data-sidebar-right-session="${CSS.escape(id)}"][data-sidebar-right-panel]`);
        if (observedPanel !== panel) {
          if (observedPanel) resize.unobserve(observedPanel);
          if (panel) resize.observe(panel);
          observedPanel = panel;
        }
        const width = frame?.getBoundingClientRect().width || 0;
        const left = sidebarWidth();
        const geometry = solveColumns(width, left, state.ratio);
        // On wide windows, a native fullscreen request is respected. On narrow
        // windows, native auto-fullscreen is adapted to the document/chat switch.
        const fullscreen = panel?.getAttribute('data-sidebar-right-panel') === 'fullscreen' && !geometry.narrow;
        const visible = shellReady && state.enabled && expanded && !fullscreen && (isDocument(address) || htmlPreview || tab?.kind === 'files' || tab?.kind === 'browser');
        // The preview panel fills the visible column through CSS (absolute inset
        // 0), so the iframe's viewport equals what the user sees and a page that
        // sizes itself from it lands centred instead of clipped.
        if (visible) {
          frame.setAttribute('data-fdc-active','');
          // Only drive the host's script-unlock control after the reader
          // explicitly entered collaboration mode for this HTML preview.
          if (htmlPreview) unlockHtmlPreview();
          const columns = geometry.narrow ? `${left}px minmax(0,1fr) 0px` : `${left}px minmax(0,1fr) ${geometry.chat}px`;
          if (frame.style.getPropertyValue('--fdc-columns') !== columns) frame.style.setProperty('--fdc-columns', columns);
          if (geometry.narrow) frame.setAttribute('data-fdc-narrow', narrowView);
          else frame.removeAttribute('data-fdc-narrow');
          divider.hidden = geometry.narrow;
          divider.style.left = `${left + geometry.document}px`;
          const available = Math.max(1,width-left);
          const actual = Math.round(geometry.chat/available*100);
          divider.setAttribute('aria-valuenow',String(actual));
          divider.setAttribute('aria-valuemin',String(Math.round(Math.max(0.2,400/available)*100)));
          divider.setAttribute('aria-valuemax',String(Math.round(Math.min(0.65,1-360/available)*100)));
          divider.setAttribute('aria-valuetext',`对话 ${actual}%，文档 ${100-actual}%`);
          compact.hidden = !geometry.narrow;
          if (geometry.narrow && !focusView) {
            const hiddenRegion = narrowView === 'document' ? center : right;
            if (hiddenRegion?.contains(focused)) compact.querySelector(`[data-view="${narrowView}"]`)?.focus({preventScroll:true});
          }
          for (const button of compact.children) {
            const value=String(button.dataset.view === narrowView);
            if(button.getAttribute('aria-pressed')!==value) button.setAttribute('aria-pressed',value);
          }
        } else removeGeometry();
        if (visible && geometry.narrow && focusView) focusNarrowPanel(panel);
        else if (!geometry.narrow) focusView = undefined;
        syncWorkbook(panel, state.enabled, fullscreen, geometry.document);
        notify(JSON.stringify([id, state.enabled, model.auto, address, geometry.narrow, narrowView, visible, state.ratio]));
      }
      function viewGesture(event) {
        if (!event.isTrusted) return;
        const target = event.target instanceof Element ? event.target : document.activeElement;
        if (!target || target.closest('.fdc-control,[data-fdc-compact],[data-fdc-divider],.fdc-anno-badge,[data-fdc-anno-layer]')) return;
        if (event.type === 'keydown' && !['Enter',' '].includes(event.key)) return;
        if (target.closest('[data-dockkit-tab-close]')) return;
        const tabNode = target.closest('[data-dockkit-tab]');
        const fileAction = target.closest('[data-rightbar-col]') && target.closest('button,[role="button"],[data-files-entry="file"]');
        const resourceLink = target.closest('a[href^="dsh-resource://file/"],[data-resource-address^="dsh-resource://file/"]');
        // Native deliverable cards and Markdown file mentions are buttons whose
        // title carries the path, rather than links carrying a resource URL.
        const presentedPreview = target.closest('[data-presented-file] > button[title]');
        const mentionPreview = target.closest('code > button[title][aria-label]');
        if (!tabNode && !fileAction && !resourceLink && !presentedPreview && !mentionPreview) return;
        const id = currentId();
        const intendedTab = tabNode && sidebar.openTabs.getSnapshot().find(entry =>
          entry.sessionId === id && entry.tabId === tabNode.dataset.dockkitTab);
        const requested = intendedTab?.contentId || resourceLink?.getAttribute('href') || resourceLink?.getAttribute('data-resource-address');
        const row = presentedPreview || mentionPreview || target.closest('[data-files-entry="file"],[role="button"][title]');
        const requestedPath = row?.getAttribute('data-files-path') || row?.getAttribute('title');
        if (!isDocument(requested) && !requestedPath) return;
        clearIntent();
        if (!model.auto || !id) return;
        pendingIntent = {id, requested, path:requestedPath, expires:Date.now()+5000};
        intentTimer = setTimeout(clearIntent, 5000);
        // The next frame handles synchronous opens; subscriptions handle delayed ones.
        schedule();
      }
      const resize = new ResizeObserver(schedule);
      const frameObserver = new MutationObserver(() => {
        const columns = frame?.style.gridTemplateColumns;
        if (columns !== nativeColumns) { nativeColumns = columns; schedule(); }
      });
      let nativeColumns = '';
      // Deliverable cards and file rows appear while the model streams a reply:
      // they are the only signal that a document now exists for this session, so
      // a fresh session has to resync on them — otherwise nothing ever calls
      // sync() for a brand new session and the automatic collaboration entry
      // never runs (user 2026-11-29).
      const structuralSelector = '[data-rightbar-col],[data-sidebar-right-panel],[data-excel-preview],iframe[data-html-preview],[data-slot="conversation.session.header.actions"],.fortune-zoom-container,[data-presented-file],[data-files-entry]';
      const observer = new MutationObserver(records => {
        if (records.some(record => {
          if (record.type === 'attributes') {
            return record.target === frame || record.target.matches('[data-sidebar-right-panel]') ||
              (record.target.closest('[data-rightbar-col]') && record.attributeName === 'hidden');
          }
          return [...record.addedNodes,...record.removedNodes].some(node => node instanceof Element &&
            (node.matches(structuralSelector) || node.querySelector(structuralSelector)));
        })) schedule();
      });
      observer.observe(document.body, { childList:true, subtree:true, attributes:true,
        attributeFilter:['data-sidebar-right-open','data-sidebar-right-panel','hidden','aria-selected','data-sidebar-collapsed','data-rightbar-collapsed'] });
      document.addEventListener('click', viewGesture, true);
      document.addEventListener('keydown', viewGesture, true);
      document.addEventListener('click', manualZoom, true);
      document.addEventListener('keydown', manualZoom, true);
      document.addEventListener('click', sheetGesture, true);
      document.addEventListener('contextmenu', sheetGesture, true);
      const annoDispose = installAnnotations();
      const unsubMounted = sidebar.mounted.subscribe(schedule);
      const unsubTabs = sidebar.openTabs.subscribe(schedule);
      const disposers = [];
      for (const seat of ['conversation.session.header.actions','sidebar.right.tab.document.actions']) {
        disposers.push(scoped.slots.inject(seat, () => scoped.slots.register({
          name:seat, id:`dsh-document-view:${seat}`, order:5,
          inject:sessionId => ({ collaborationSessionId:sessionId, documentSeat:seat.startsWith('sidebar.') })
        }, Controls)));
      }
      schedule();
      return () => {
        disposed = true; clearIntent(); commitDrag(); cancelAnimationFrame(raf); resize.disconnect(); observer.disconnect(); frameObserver.disconnect();
        document.removeEventListener('click',viewGesture,true); document.removeEventListener('keydown',viewGesture,true);
        document.removeEventListener('click',manualZoom,true);
        document.removeEventListener('keydown',manualZoom,true);
        document.removeEventListener('click',sheetGesture,true);
        document.removeEventListener('contextmenu',sheetGesture,true);
        unsubMounted(); unsubTabs(); disposers.forEach(dispose => dispose());
        annoDispose();
        removeGeometry(); center?.removeAttribute('data-fdc-center'); divider?.remove(); compact?.remove(); style.remove(); listeners.clear();
        for (const [node,attribute] of headerMarks) node.removeAttribute(attribute);
        headerMarks.clear();
        // Restore temporary native zoom even if the plugin is disabled while a
        // workbook stays mounted. Stop immediately on a subsequent user change.
        for (const [node,record] of workbooks) {
          if (record.mode === 'push' || record.manual) continue;
          let expected = workbookZoom(node), remaining = 40;
          const restore = () => {
            if (!node.isConnected || !remaining-- || Math.abs(workbookZoom(node) - expected) > 0.05) return;
            if (!zoomStep(node,record.zoom)) return;
            expected += expected < record.zoom ? 0.1 : -0.1;
            requestAnimationFrame(restore);
          };
          restore();
        }
        workbooks.clear();
        restoreFocusMarks();
      };
    }, 'dsh-document-view');
  });
}
