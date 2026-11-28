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
 * Build the document body component from the host's React copy.
 * @param React - the `react` module handed to this bundle.
 * @returns the component registered under {@link MARKDOWN_EDITOR_ID}.
 */
export function createMarkdownEditorBody(React) {
  const { useCallback, useEffect, useRef, useState } = React;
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
    const target = parseFileTarget(resourceAddress);
    const bytes = content && content.kind === 'bytes' ? content.data : undefined;
    const oversized = bytes !== undefined && bytes.length > MARKDOWN_MAX_BYTES;
    const decoded = bytes !== undefined && !oversized ? decodeMarkdown(bytes) : undefined;
    const source = decoded ? decoded.text : '';
    const [draft, setDraft] = useState(source);
    const [dirty, setDirty] = useState(false);
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState('');
    const base = useRef({ text: source });

    // A reload of the same file replaces the buffer only when nothing is unsaved;
    // an edit in progress is never thrown away by a background refresh.
    useEffect(() => {
      if (dirty) return;
      base.current = { text: source };
      setDraft(source);
    }, [source, dirty]);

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

    return h('div', { style: shell },
      h('div', { style: bar },
        h('button', {
          type: 'button', style: button, disabled: busy,
          onClick: () => { void save(); },
          title: 'Ctrl+S',
        }, dirty ? '保存 *' : '保存'),
        h('button', {
          type: 'button', style: button, disabled: !dirty || busy,
          onClick: () => { setDraft(base.current.text); setDirty(false); setStatus('已还原'); },
        }, '还原'),
        h('span', { style: statusStyle }, status || (dirty ? '有未保存的修改' : '')),
      ),
      h('textarea', {
        style: area, value: draft, spellCheck: false, wrap: 'off', onKeyDown,
        onChange: event => { setDraft(event.target.value); setDirty(true); },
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
