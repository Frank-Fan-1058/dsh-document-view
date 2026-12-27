// Markdown editing, client half: claim `.md` in the document preview registry
// with a body that can write the file back.
//
// The bytes arrive through the document owner's declared loading mode
// (`bytes-complete`), so the whole file is present and no page accumulation can
// hide the tail. Saving goes to this plugin's own Host route (index.js), which
// owns the workspace check and the atomic replace; the browser never touches a
// path by itself.

/** Registry identity of this implementation; also the document body slot key. */
export const MARKDOWN_EDITOR_ID = 'dsh-document-view/markdown-editor';

/**
 * App-relative form of the Host save route.
 *
 * Document-relative on purpose: the web app may be served under a path prefix,
 * exactly like the upload route the Host itself registers.
 */
export const MARKDOWN_SAVE_ROUTE = 'api/dsh-document-view/saveText';

/** Suffixes this implementation claims. */
export const MARKDOWN_EXTENSIONS = ['md', 'markdown'];

/** App-relative routes serving the Milkdown (Crepe) WYSIWYG bundle (see src/milkdown-assets.mjs). */
export const MILKDOWN_JS = 'api/dsh-document-view/milkdown/milkdown-crepe.js';
export const MILKDOWN_CSS = 'api/dsh-document-view/milkdown/milkdown-crepe.css';

/** Refuse to open a file larger than this in the editor; the Host enforces its own cap too. */
export const MARKDOWN_MAX_BYTES = 4 * 1024 * 1024;

const FILE_ADDRESS_PREFIX = 'dsh-resource://file/';

/**
 * Read the Session and path out of a `dsh-resource://file/session/<id>/<path>`
 * address, mirroring the Host's own grammar (segments are component-encoded,
 * `:` stays literal so a drive letter reads as written).
 * @param address - a candidate resource address.
 * @returns the Session and its `/`-separated path, or undefined for any other scope.
 */
export function parseFileTarget(address) {
  if (typeof address !== 'string' || !address.startsWith(FILE_ADDRESS_PREFIX)) return undefined;
  const end = address.search(/[?#]/);
  const parts = address.slice(FILE_ADDRESS_PREFIX.length, end === -1 ? undefined : end).split('/');
  if (parts[0] !== 'session') return undefined;
  const [sessionId, ...segments] = parts.slice(1);
  if (!sessionId || segments.length === 0) return undefined;
  try {
    return { sessionId: decodeURIComponent(sessionId), path: segments.map(decodeURIComponent).join('/') };
  } catch {
    return undefined;
  }
}

/**
 * Whether a name is one this editor may write back.
 * @param path - workspace-relative or absolute path.
 * @returns true for the suffixes in {@link MARKDOWN_EXTENSIONS}.
 */
export function isMarkdownPath(path) {
  const name = String(path ?? '').toLowerCase();
  return MARKDOWN_EXTENSIONS.some(extension => name.endsWith('.' + extension));
}

/**
 * Decode file bytes as UTF-8 without eating a byte-order mark, so a save writes
 * back the exact bytes it read. Invalid sequences become U+FFFD, which the
 * editor surfaces rather than silently rewrites.
 * @param bytes - the file as the owner loaded it.
 * @returns the text and whether the decoder had to substitute anything.
 */
export function decodeMarkdown(bytes) {
  const fatalDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  try {
    return { text: fatalDecoder.decode(bytes), clean: true };
  } catch {
    return { text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes), clean: false };
  }
}

/**
 * Hex SHA-256 of the text, used as the save's conflict token: the Host compares
 * it with what is on disk and refuses a stale overwrite.
 * @param text - the content the editor opened.
 * @returns the digest, or undefined when the browser cannot compute one.
 */
export async function textDigest(text) {
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (!subtle || typeof TextEncoder === 'undefined') return undefined;
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Write text back through the Host route.
 * @param request - Session, path, new text, and the digest of the text it started from.
 * @returns the Host's answer; `conflict` means the file changed under the editor.
 */
export async function saveMarkdownText({ sessionId, path, text, baseDigest }) {
  const response = await fetch(MARKDOWN_SAVE_ROUTE, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId, path, text, baseDigest: baseDigest ?? null }),
  });
  let payload;
  try {
    payload = await response.json();
  } catch {
    payload = undefined;
  }
  if (response.status === 409) return { conflict: true, ok: false };
  if (!response.ok || !payload || payload.ok !== true) {
    const reason = (payload && payload.error) || ('HTTP ' + response.status);
    throw new Error(String(reason));
  }
  return { ok: true, conflict: false, digest: payload.digest, bytes: payload.bytes };
}

/**
 * Load the Milkdown Crepe bundle over this plugin's local asset routes.
 *
 * The bundle is an ESM file built ahead of time into the plugin's `assets/`
 * directory; it is fetched as a blob and imported dynamically so the plugin's
 * own client stays small and nothing here needs an import map. The stylesheet
 * is injected once as a `<link>`. Returns undefined when either file cannot be
 * fetched — the caller then falls back to the plain-text editor.
 * @returns the Crepe class, or undefined when unavailable.
 */
export async function loadMilkdown() {
  const existing = globalThis.__dshDocumentViewMilkdown;
  if (existing !== undefined) return existing;
  const promise = (async () => {
    const [jsResponse, cssResponse] = await Promise.all([
      fetch(MILKDOWN_JS, { credentials: 'same-origin' }),
      fetch(MILKDOWN_CSS, { credentials: 'same-origin' })
    ]);
    if (!jsResponse.ok || !cssResponse.ok) throw new Error('milkdown assets unavailable');
    if (!document.getElementById('dsh-document-view-milkdown-style')) {
      const link = document.createElement('link');
      link.id = 'dsh-document-view-milkdown-style';
      link.rel = 'stylesheet';
      link.href = URL.createObjectURL(await cssResponse.blob());
      document.head.appendChild(link);
    }
    const source = await jsResponse.text();
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    const module = await import(/* ignore */ url);
    URL.revokeObjectURL(url);
    const Crepe = module && (module.Crepe ?? module.default?.Crepe ?? module.default);
    if (typeof Crepe !== 'function') throw new Error('milkdown bundle has no Crepe export');
    return Crepe;
  })();
  promise.catch(() => { /* the fallback path handles it; keep the cache clean */ });
  globalThis.__dshDocumentViewMilkdown = promise;
  return promise;
}

/**
 * Build the document body component from the host's React copy.
 * @param React - the `react` module handed to this bundle.
 * @returns the component registered under {@link MARKDOWN_EDITOR_ID}.
 */
export function createMarkdownEditorBody(React) {
  const { useCallback, useEffect, useMemo, useRef, useState } = React;
  const h = React.createElement;

  const shell = { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, font: 'inherit' };
  const bar = {
    display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px',
    borderBottom: '1px solid var(--dsw-alias-border-l3,#e3e3e3)', fontSize: 12, flex: 'none',
  };
  const button = {
    font: 'inherit', fontSize: 12, lineHeight: '20px', padding: '2px 10px', borderRadius: 6, cursor: 'pointer',
    border: '1px solid var(--dsw-alias-border-l3,#d5d5d5)', background: 'transparent', color: 'inherit',
  };
  const statusStyle = { color: 'var(--dsw-alias-label-tertiary,#8a8f98)', fontSize: 11, marginLeft: 'auto', whiteSpace: 'nowrap' };
  const area = {
    flex: 1, minHeight: 0, width: '100%', boxSizing: 'border-box', resize: 'none', border: 0, outline: 'none',
    padding: '12px 14px', font: '13px/1.6 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace',
    color: 'var(--dsw-alias-label-primary,#1f2328)', background: 'transparent', tabSize: 2,
  };
  const notice = { padding: '10px 14px', fontSize: 12, color: 'var(--dsw-alias-label-tertiary,#8a8f98)' };

  return function MarkdownEditorBody(props) {
    const { content, resourceAddress } = props;
    const target = useMemo(() => parseFileTarget(resourceAddress), [resourceAddress]);
    const bytes = content && content.kind === 'bytes' ? content.data : undefined;
    const oversized = bytes !== undefined && bytes.length > MARKDOWN_MAX_BYTES;
    const decoded = bytes !== undefined && !oversized ? decodeMarkdown(bytes) : undefined;
    const source = decoded ? decoded.text : '';
    const [draft, setDraft] = useState(source);
    const [dirty, setDirty] = useState(false);
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState('');
    const [mode, setMode] = useState('wysiwyg'); // 'wysiwyg' | 'text'
    const [engine, setEngine] = useState('loading'); // 'loading' | 'milkdown' | 'plain'
    const base = useRef({ text: source });
    const milkdownRef = useRef(null);
    const rootRef = useRef(null);
    const dirtyRef = useRef(false);
    dirtyRef.current = dirty;

    // A reload of the same file replaces the buffer only when nothing is unsaved;
    // an edit in progress is never thrown away by a background refresh.
    useEffect(() => {
      if (dirty) return;
      base.current = { text: source };
      setDraft(source);
    }, [source, dirty]);

    // Resolve the WYSIWYG engine once: the Milkdown route either answers with
    // the bundle (mode stays 'wysiwyg') or it does not and we degrade to the
    // plain-text editor without asking anyone anything.
    useEffect(() => {
      let alive = true;
      loadMilkdown().then(Crepe => {
        if (alive) setEngine(Crepe === undefined ? 'plain' : 'milkdown');
      }).catch(() => {
        if (alive) { setEngine('plain'); setMode('text'); }
      });
      return () => { alive = false; };
    }, []);

    // Mount Milkdown into the root div and keep `draft` in sync with its output.
    useEffect(() => {
      if (engine !== 'milkdown' || mode !== 'wysiwyg') return undefined;
      const root = rootRef.current;
      if (!root) return undefined;
      let crepeInstance = null;
      let cancelled = false;
      let pullTimer = 0;
      Promise.resolve().then(async () => {
        const Crepe = await loadMilkdown();
        if (cancelled || Crepe === undefined || rootRef.current === null) return;
        crepeInstance = new Crepe({ root: rootRef.current, defaultValue: draft });
        await crepeInstance.create();
        if (cancelled) return;
        milkdownRef.current = crepeInstance;
        // Crepe has no cheap change event exposed at this integration level, so
        // poll the serialized markdown and only touch React state on real
        // changes; `getMarkdown()` is synchronous-fast for typical files.
        let last = draft;
        pullTimer = window.setInterval(() => {
          if (milkdownRef.current === null) return;
          Promise.resolve(milkdownRef.current.getMarkdown()).then(text => {
            if (typeof text !== 'string' || text === last) return;
            last = text;
            setDraft(text);
            setDirty(true);
          }).catch(() => { /* editor tearing down */ });
        }, 350);
      }).catch(error => {
        if (!cancelled) {
          console.warn('[dsh-document-view] Milkdown failed to start; falling back to plain text:', error);
          setEngine('plain');
          setMode('text');
        }
      });
      return () => {
        cancelled = true;
        if (pullTimer !== 0) window.clearInterval(pullTimer);
        milkdownRef.current = null;
        try { crepeInstance?.destroy(); } catch { /* already gone */ }
      };
    // `draft` is deliberately not a dependency: the instance is mounted once per
    // file/mode and pulls its own updates; re-running it on every keystroke would
    // rebuild the editor mid-typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [engine, mode]);

    const save = useCallback(async () => {
      if (!target) { setStatus('这份文件没有会话，不能保存'); return; }
      setBusy(true);
      setStatus('保存中…');
      try {
        const baseDigest = await textDigest(base.current.text);
        const result = await saveMarkdownText({ sessionId: target.sessionId, path: target.path, text: draft, baseDigest });
        if (result.conflict) {
          setStatus('文件已被改动，未覆盖');
          return;
        }
        base.current = { text: draft };
        setDirty(false);
        setStatus('已保存 ' + new Date().toLocaleTimeString());
      } catch (error) {
        setStatus('保存失败：' + (error && error.message ? error.message : error));
      } finally {
        setBusy(false);
      }
    }, [draft, target]);

    const onKeyDown = useCallback(event => {
      if ((event.ctrlKey || event.metaKey) && (event.key === 's' || event.key === 'S')) {
        event.preventDefault();
        void save();
      }
    }, [save]);

    if (bytes === undefined) return h('div', { style: notice }, '正在读取文件…');
    if (oversized) {
      return h('div', { style: notice },
        '文件超过 ' + Math.round(MARKDOWN_MAX_BYTES / 1024 / 1024) + ' MB，编辑器未打开；文档视图仍可只读预览。');
    }
    if (decoded && !decoded.clean) {
      return h('div', { style: notice }, '这个文件不是有效的 UTF-8 文本，为避免改坏编码，编辑器未打开。');
    }
    if (!isMarkdownPath(target ? target.path : '')) {
      return h('div', { style: notice }, '只支持编辑 Markdown 文件。');
    }

    const toolbar = h('div', { style: bar },
      h('button', {
        type: 'button', className: 'dvw-btn', disabled: busy || !dirty,
        onClick: () => { void save(); },
        title: 'Ctrl+S',
      }, dirty ? '保存 *' : '保存'),
      h('button', {
        type: 'button', style: button, disabled: !dirty || busy,
        onClick: () => {
          setDraft(base.current.text);
          setDirty(false);
          // Reset the WYSIWYG surface to the restored text too.
          if (engine === 'milkdown' && mode === 'wysiwyg' && milkdownRef.current !== null) {
            const instance = milkdownRef.current;
            try { instance.destroy?.(); } catch { /* already gone */ }
            milkdownRef.current = null;
            setEngine('loading');
            Promise.resolve().then(() => setEngine('milkdown'));
          }
        },
      }, '还原'),
      engine === 'milkdown' ? h('button', {
        type: 'button', style: { ...button, ...(mode === 'wysiwyg' ? { background: '#2563eb1a', borderColor: '#2563eb66' } : {}) },
        onClick: () => setMode(mode === 'wysiwyg' ? 'text' : 'wysiwyg'),
        title: '切换所见即所得 / 源码',
      }, mode === 'wysiwyg' ? '源码' : '所见即所得') : null,
      h('span', { style: statusStyle }, status || (dirty ? '有未保存的修改' : '')),
    );

    if (engine === 'plain' || mode === 'text') {
      return h('div', { style: shell }, toolbar,
        h('textarea', {
          style: area, value: draft, spellCheck: false, wrap: 'off', onKeyDown,
          onChange: event => { setDraft(event.target.value); setDirty(true); },
        }),
      );
    }
    // engine 'loading' | 'milkdown' in wysiwyg mode — Milkdown mounts into the div.
    return h('div', { style: shell }, toolbar,
      h('div', {
        ref: rootRef,
        style: { flex: 1, minHeight: 0, overflow: 'auto', padding: '12px 14px' },
        onKeyDown,
      }),
    );
  };
}

/**
 * Register the implementation and its body against the document preview services.
 * @param ctx - the client context.
 * @param require - the module loader's require, used for the host React copy.
 */
export function installMarkdownEditor(ctx, require) {
  if (typeof window === 'undefined') return;
  ctx.inject(['slots', 'documentPreviews'], scoped => {
    if (!scoped.slots || typeof scoped.slots.register !== 'function') return;
    if (!scoped.documentPreviews || typeof scoped.documentPreviews.register !== 'function') return;
    const React = require('react');
    scoped.effect(() => scoped.documentPreviews.register({
      id: MARKDOWN_EDITOR_ID,
      extensions: MARKDOWN_EXTENSIONS,
      priority: 'extension',
      title: () => 'Markdown 编辑',
      loading: 'bytes-complete',
      wrap: false,
    }));
    scoped.effect(() => scoped.slots.inject('sidebar.right.tab.document', () => scoped.slots.register(
      { name: 'sidebar.right.tab.document', key: MARKDOWN_EDITOR_ID },
      createMarkdownEditorBody(React),
    )));
  });
}

/** Registry identity of the native sidebar tab claim; also its body slot key. */
export const MARKDOWN_TAB_ID = 'dsh-document-view/markdown-tab';

/** The native tab kind the claim registers; unique across the right Sidebar. */
export const MARKDOWN_TAB_KIND = 'dsh-document-view/markdown';

/** App-relative form of the Host read route the pane body self-loads through. */
export const MARKDOWN_READ_ROUTE = 'api/dsh-document-view/readBytes';

/** File-address suffixes the native tab claims (mirrors {@link MARKDOWN_EXTENSIONS}). */
export const MARKDOWN_TAB_PATTERNS = [
  'dsh-resource://file/*.md',
  'dsh-resource://file/*.markdown',
];

/**
 * The file-name part of one file address, for the tab chip title.
 * @param address - a `dsh-resource://file/…` address.
 * @returns the last path segment, or undefined for a foreign address.
 */
export function markdownFileTitle(address) {
  const parsed = parseFileTarget(address);
  if (!parsed) return undefined;
  const segments = parsed.path.split('/').filter(segment => segment !== '');
  return segments.length === 0 ? undefined : segments[segments.length - 1];
}

/**
 * Read one workspace file's bytes through the Host's read route.
 * @param request - Session, path, and an optional abort signal.
 * @returns the bytes, digest, and version the Host reports; throws on any refusal.
 */
export async function fetchMarkdownBytes({ sessionId, path, signal }) {
  const query = new URLSearchParams({ sessionId, path });
  const response = await fetch(MARKDOWN_READ_ROUTE + '?' + query.toString(), {
    credentials: 'same-origin',
    ...(signal ? { signal } : {}),
  });
  let payload;
  try {
    payload = await response.json();
  } catch {
    payload = undefined;
  }
  if (!response.ok || !payload || payload.ok !== true) {
    const reason = (payload && payload.error) || ('HTTP ' + response.status);
    throw new Error(String(reason));
  }
  return { bytes: payload.bytes, digest: payload.digest, version: payload.version };
}

/**
 * Build the pane body for the native tab claim: a self-loading wrapper around
 * the document body. The document-tab flow has the Host push bytes through the
 * document owner; a standalone tab has no owner, so this wrapper reads the
 * file itself through {@link fetchMarkdownBytes} and hands the existing editor
 * body the same `content` + `resourceAddress` props it gets there — saving,
 * modes, and limits stay one implementation.
 * @param React - the `react` module handed to this bundle.
 * @returns the component registered under {@link MARKDOWN_TAB_ID}.
 */
export function createMarkdownPaneBody(React) {
  const { useEffect, useMemo, useState } = React;
  const h = React.createElement;
  const EditorBody = createMarkdownEditorBody(React);
  const notice = { padding: '10px 14px', fontSize: 12, color: 'var(--dsw-alias-label-tertiary,#8a8f98)' };
  const retry = {
    font: 'inherit', fontSize: 12, lineHeight: '20px', padding: '2px 10px', borderRadius: 6,
    marginLeft: 8, cursor: 'pointer',
    border: '1px solid var(--dsw-alias-border-l3,#d5d5d5)', background: 'transparent', color: 'inherit',
  };

  return function MarkdownPaneBody(props) {
    // The host hands every pane body a `useTabInfo` hook; the address (and with
    // it Session + path) is the tab's contentId, not a navigation param.
    const info = typeof props.useTabInfo === 'function' ? props.useTabInfo() : undefined;
    const resourceAddress = info ? info.tab.contentId : props.resourceAddress;
    const target = useMemo(() => parseFileTarget(resourceAddress), [resourceAddress]);
    const [bytes, setBytes] = useState(undefined); // undefined = loading, null = failed
    const [error, setError] = useState('');
    const [nonce, setNonce] = useState(0);

    useEffect(() => {
      if (!target) return undefined;
      const controller = new AbortController();
      let alive = true;
      setBytes(undefined);
      setError('');
      fetchMarkdownBytes({ sessionId: target.sessionId, path: target.path, signal: controller.signal })
        .then(result => { if (alive) setBytes(result.bytes); })
        .catch(loadError => {
          if (!alive || controller.signal.aborted) return;
          setError('读取失败：' + (loadError && loadError.message ? loadError.message : loadError));
          setBytes(null);
        });
      return () => { alive = false; controller.abort(); };
      // `nonce` re-runs the load on the retry button; the digest is irrelevant.
    }, [target ? target.sessionId : '', target ? target.path : '', nonce]);

    if (!target) {
      return h('div', { style: notice }, '这个地址不是会话文件，编辑器未打开。');
    }
    if (error) {
      return h('div', { style: notice }, error,
        h('button', { type: 'button', style: retry, onClick: () => setNonce(nonce + 1) }, '重试'));
    }
    if (bytes === undefined) {
      return h('div', { style: notice }, '正在读取文件…');
    }
    return h(EditorBody, { content: { kind: 'bytes', data: bytes }, resourceAddress });
  };
}

/**
 * Claim `.md`/`.markdown` file addresses as a native right-Sidebar tab type.
 *
 * The document-tab flow only wins files the chat or a delivered artifact opens;
 * a file opened from a Sidebar's own file tree goes through the native tab
 * registry, where an `extension`-band catch-all (e.g. dsh-better-sidebar's
 * editor at `dsh-resource://file/**`) outranks the `fallback` text preview —
 * and would swallow markdown before this plugin's document-tab renderer is
 * ever consulted. Registering a MORE SPECIFIC pattern at the same band wins on
 * matched-pattern length, so the markdown editor owns its files with or
 * without any other plugin installed; other file trees hand the address over
 * through the registry's own ranking (`candidates()[0]`, not this plugin).
 * @param ctx - the client context.
 * @param require - the module loader's require, used for the host React copy.
 */
export function installMarkdownTabClaim(ctx, require) {
  if (typeof window === 'undefined') return;
  // Wait for the tab-type registry: a declaration-triggered callback can run
  // before the host provides the service, and ctx.inject re-runs on appearance.
  ctx.inject(['slots', 'sidebarRightTabs'], scoped => {
    if (!scoped.slots || typeof scoped.slots.register !== 'function') return;
    if (!scoped.sidebarRightTabs || typeof scoped.sidebarRightTabs.register !== 'function') return;
    const React = require('react');
    scoped.effect(() => scoped.sidebarRightTabs.register({
      id: MARKDOWN_TAB_ID,
      kind: MARKDOWN_TAB_KIND,
      multiple: true,
      keepMounted: true,
      patterns: MARKDOWN_TAB_PATTERNS,
      priority: 'extension',
      title: address => markdownFileTitle(address) ?? 'Markdown',
    }));
    scoped.effect(() => scoped.slots.inject('sidebar.right.pane.tab', () => scoped.slots.register(
      { name: 'sidebar.right.pane.tab', key: MARKDOWN_TAB_ID },
      createMarkdownPaneBody(React),
    )));
  });
}
