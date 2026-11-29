// Host half of dsh-document-view.
//
// Everything visual in this plugin lives in client.js. The one capability a
// browser plugin cannot have is writing an edited file back: the workspace-files
// Remote is read-only by design (`this service exposes no mutations`), and the
// upload service stages bytes into attachment storage, never onto a workspace
// path. So this half owns exactly two routes — the document editors' saves — and
// nothing else.

import { createHash, randomUUID } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import { dirname, join } from 'node:path';

import { installSuperdocAssets } from './src/superdoc-assets.mjs';
import { installMilkdownAssets } from './src/milkdown-assets.mjs';

export const name = 'dsh-document-view';

/** Exact Fetch routes on the shared `/api` channel; only the owner principal reaches them. */
const SAVE_TEXT_ROUTE = '/api/dsh-document-view/saveText';
const SAVE_BYTES_ROUTE = '/api/dsh-document-view/saveBytes';
const READ_BYTES_ROUTE = '/api/dsh-document-view/readBytes';

/** Suffixes each route accepts, matching the client editors' registry claims. */
const TEXT_EXTENSIONS = ['md', 'markdown'];
const BINARY_EXTENSIONS = ['docx'];

/** Inclusive byte cap on one save; larger files stay read-only. */
const MAX_TEXT_BYTES = 4 * 1024 * 1024;
const MAX_BINARY_BYTES = 16 * 1024 * 1024;

/** ZIP local-file header: every `.docx` package starts with it. */
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];

/** Answer in the shape the client editors read. */
function json(body, status) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** Hex SHA-256 of raw bytes; the editors' conflict token. */
function digestOf(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Whether this path ends in one of the accepted suffixes.
 * @param path - workspace-relative or absolute path.
 * @param extensions - lowercase suffixes without the dot.
 * @returns true when the path may be written.
 */
function hasExtension(path, extensions) {
  const lower = path.toLowerCase();
  return extensions.some(extension => lower.endsWith('.' + extension));
}

/**
 * Read a request body, refusing anything larger than the cap.
 * @param request - the incoming Fetch request.
 * @param limit - inclusive byte cap.
 * @returns the body bytes, or undefined when the cap was exceeded.
 */
async function readBody(request, limit) {
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array(0);
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
    total += chunk.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => {});
      return undefined;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks.map(chunk => Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength)), total);
}

/**
 * Whether these bytes start like a ZIP package.
 * @param bytes - candidate file bytes.
 * @returns true when the first four bytes are a local file header.
 */
function isZip(bytes) {
  return bytes.length >= ZIP_MAGIC.length && ZIP_MAGIC.every((byte, index) => bytes[index] === byte);
}

/**
 * Replace one file's bytes atomically.
 *
 * The filesystem service only writes text (`writeText`), and it normalises line
 * endings on the value it returns, so edited Office packages are written here
 * directly: a temporary file in the same directory (§ rename is atomic only
 * within one volume) followed by a rename over the target, keeping its mode.
 * @param hostPath - absolute platform path of the existing file.
 * @param bytes - replacement content.
 * @param mode - permission bits to preserve.
 */
async function writeBytesAtomic(hostPath, bytes, mode) {
  const temporary = join(dirname(hostPath), `.dsh-document-view-${randomUUID()}.tmp`);
  const handle = await fsp.open(temporary, 'wx', mode);
  let written = false;
  try {
    await handle.writeFile(bytes);
    written = true;
    await handle.close();
    await fsp.rename(temporary, hostPath);
  } catch (error) {
    await handle.close().catch(() => {});
    // Any failure before the rename leaves the temp file behind — remove it so
    // failed saves never litter the workspace (bug-hunt finding 3).
    await fsp.rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

/**
 * Resolve one save target inside the Session's workspace.
 *
 * Shared by both routes: the requested path is resolved against the workspace
 * root, the resolved target must still be inside it, and the suffix that counts
 * is the real file's — a link named `note.md` may point somewhere else entirely.
 * @param scope - context carrying the filesystem, sandbox policy, and sessions.
 * @param sessionId - the Session that owns the file.
 * @param path - requested path, workspace-relative or absolute.
 * @param request - the authenticated POST, for its abort signal.
 * @param extensions - suffixes this route may write.
 * @param label - what the refusal message should call the accepted files.
 * @returns the resolved target, or a refusal response.
 */
async function resolveTarget(scope, sessionId, path, request, extensions, label) {
  if (typeof sessionId !== 'string' || sessionId === '') return { error: json({ ok: false, error: '缺少 sessionId' }, 400) };
  if (typeof path !== 'string' || path === '') return { error: json({ ok: false, error: '缺少文件路径' }, 400) };
  if (!hasExtension(path, extensions)) return { error: json({ ok: false, error: '只允许' + label }, 415) };

  const session = scope.sessions.get(sessionId);
  if (!session) return { error: json({ ok: false, error: '会话不存在或已关闭' }, 404) };

  let policy;
  let rootTarget;
  let target;
  try {
    policy = scope.sandboxPolicy.resolve({ session });
    rootTarget = await scope.fs.resolve(policy.workspaceRoot, { signal: request.signal });
    target = await scope.fs.resolve(path, { cwd: policy.workspaceRoot, signal: request.signal });
  } catch (error) {
    return { error: json({ ok: false, error: '无法定位文件：' + (error?.message ?? error) }, 400) };
  }
  if (!scope.fs.contains(rootTarget, target)) {
    return { error: json({ ok: false, error: '只能写回会话工作区内的文件' }, 403) };
  }

  const hostPath = typeof scope.fs.processPath === 'function' ? scope.fs.processPath(target) : undefined;
  if (typeof hostPath !== 'string' || hostPath === '') {
    return { error: json({ ok: false, error: '无法定位文件的磁盘路径' }, 500) };
  }
  if (!hasExtension(hostPath, extensions)) return { error: json({ ok: false, error: '只支持' + label }, 415) };

  const info = await scope.fs.stat(target);
  if (!info) return { error: json({ ok: false, error: '文件不存在' }, 404) };
  if (info.type !== 'file') return { error: json({ ok: false, error: '目标不是普通文件' }, 409) };

  return { target, hostPath, info, policy };
}

/**
 * Whether the on-disk bytes still match the fingerprint the editor started from.
 * @param current - bytes currently on disk.
 * @param baseDigest - fingerprint the client sent, when it sent one.
 * @returns true when nothing else changed the file meanwhile.
 */
function unchanged(current, baseDigest) {
  return typeof baseDigest !== 'string' || baseDigest === '' || digestOf(current) === baseDigest;
}

/**
 * Write one edited Markdown file back.
 *
 * Text goes through the filesystem service, which owns the atomic replace and
 * the Session's sandbox policy, so file mode and the temporary-file rename stay
 * the harness's business. A stale buffer is reported, never overwritten.
 * @param scope - context carrying the filesystem, sandbox policy, and sessions.
 * @param request - the authenticated POST from this plugin's own browser half.
 * @returns JSON in the client's shape: ok/digest/bytes, or conflict, or a refusal.
 */
async function handleSaveText(scope, request) {
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'POST' } });
  const mediaType = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
  if (mediaType !== 'application/json') return new Response('content type must be application/json', { status: 415 });

  let payload;
  try {
    payload = await request.json();
  } catch {
    return json({ ok: false, error: '请求体不是合法 JSON' }, 400);
  }
  const { sessionId, path, text, baseDigest } = payload ?? {};
  if (typeof text !== 'string') return json({ ok: false, error: '缺少文件内容' }, 400);
  if (!hasExtension(typeof path === 'string' ? path : '', TEXT_EXTENSIONS)) {
    if (typeof path !== 'string' || path === '') return json({ ok: false, error: '缺少文件路径' }, 400);
    return json({ ok: false, error: '只允许写回 Markdown 文件' }, 415);
  }
  if (Buffer.byteLength(text, 'utf8') > MAX_TEXT_BYTES) return json({ ok: false, error: '文件超过编辑上限' }, 413);

  const resolved = await resolveTarget(scope, sessionId, path, request, TEXT_EXTENSIONS, '写回 Markdown 文件');
  if (resolved.error) return resolved.error;
  const { target, info, policy } = resolved;

  let onDisk;
  try {
    onDisk = await scope.fs.readBytes(target, request.signal, MAX_TEXT_BYTES);
  } catch (error) {
    if (error?.code === 'FS_NOT_FOUND') return json({ ok: false, error: '文件不存在' }, 404);
    return json({ ok: false, error: '文件超过编辑上限，或无法读取' }, 413);
  }
  if (!unchanged(onDisk, baseDigest)) {
    return json({ ok: false, conflict: true, error: '文件已被改动，未覆盖' }, 409);
  }

  try {
    const outcome = await scope.fs.writeText(
      target,
      text,
      { kind: 'replaceIfVersion', version: info.version },
      request.signal,
      policy,
    );
    return json({
      ok: true,
      bytes: Buffer.byteLength(text, 'utf8'),
      digest: digestOf(Buffer.from(text, 'utf8')),
      version: outcome?.version,
    }, 200);
  } catch (error) {
    if (error?.code === 'FS_STALE_VERSION') {
      return json({ ok: false, conflict: true, error: '文件在保存瞬间被改动，未覆盖' }, 409);
    }
    return json({ ok: false, error: '写入失败：' + (error?.message ?? error) }, 500);
  }
}

/**
 * Write one edited Word package back.
 *
 * The body is the raw `.docx` the editor produced; `sessionId`, `path`, and the
 * optional `baseDigest` travel in the query string so the body stays a single
 * octet stream. The same three guards as the text route apply: inside the
 * workspace, still the same bytes we started from, and an atomic replace.
 * @param scope - context carrying the filesystem, sandbox policy, and sessions.
 * @param request - the authenticated POST from this plugin's own browser half.
 * @returns JSON in the client's shape: ok/bytes/digest/version, or conflict, or a refusal.
 */
async function handleSaveBytes(scope, request) {
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'POST' } });
  const mediaType = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
  if (mediaType !== 'application/octet-stream') return new Response('content type must be application/octet-stream', { status: 415 });

  let parameters;
  try {
    parameters = new URL(request.url).searchParams;
  } catch {
    return json({ ok: false, error: '无法解析请求地址' }, 400);
  }
  const sessionId = parameters.get('sessionId') ?? '';
  const path = parameters.get('path') ?? '';
  const baseDigest = parameters.get('baseDigest') ?? undefined;

  if (!hasExtension(path, BINARY_EXTENSIONS)) {
    if (path === '') return json({ ok: false, error: '缺少文件路径' }, 400);
    return json({ ok: false, error: '只允许写回 Word 文件' }, 415);
  }

  const bytes = await readBody(request, MAX_BINARY_BYTES);
  if (bytes === undefined) return json({ ok: false, error: '文件超过编辑上限' }, 413);
  if (bytes.length === 0) return json({ ok: false, error: '请求体是空文件' }, 400);
  if (!isZip(bytes)) return json({ ok: false, error: '请求体不是 Word 文件' }, 415);

  const resolved = await resolveTarget(scope, sessionId, path, request, BINARY_EXTENSIONS, '写回 Word 文件');
  if (resolved.error) return resolved.error;
  const { target, hostPath, info } = resolved;

  let onDisk;
  try {
    onDisk = await scope.fs.readBytes(target, request.signal, MAX_BINARY_BYTES);
  } catch (error) {
    if (error?.code === 'FS_NOT_FOUND') return json({ ok: false, error: '文件不存在' }, 404);
    return json({ ok: false, error: '文件超过编辑上限，或无法读取' }, 413);
  }
  if (!unchanged(onDisk, baseDigest)) {
    return json({ ok: false, conflict: true, error: '文件已被改动，未覆盖' }, 409);
  }

  let mode = 0o600;
  try {
    mode = (await fsp.stat(hostPath)).mode & 0o777;
  } catch {
    // Keep the conservative default; the rename still replaces the target.
  }

  try {
    await writeBytesAtomic(hostPath, bytes, mode);
  } catch (error) {
    return json({ ok: false, error: '写入失败：' + (error?.message ?? error) }, 500);
  }

  const after = await scope.fs.stat(target);
  return json({
    ok: true,
    bytes: bytes.length,
    digest: digestOf(bytes),
    version: after?.version,
  }, 200);
}

/**
 * Read the current on-disk bytes of one workspace file.
 *
 * Read-only GET for the editors' self-recovery: when the host pushed bytes the
 * editor cannot parse (a file rewritten badly by an external program while the
 * panel was open), the editor re-fetches the disk state once before giving up,
 * so a follow-up good write shows up without the user closing and reopening.
 * @param scope - context carrying the filesystem, sandbox policy, and sessions.
 * @param request - the authenticated GET from this plugin's own browser half.
 * @returns JSON `{ ok, bytes?, digest?, version? }` or a refusal.
 */
async function handleReadBytes(scope, request) {
  if (request.method !== 'GET') return new Response(null, { status: 405, headers: { allow: 'GET' } });
  let parameters;
  try {
    parameters = new URL(request.url).searchParams;
  } catch {
    return json({ ok: false, error: '无法解析请求地址' }, 400);
  }
  const sessionId = parameters.get('sessionId') ?? '';
  const path = parameters.get('path') ?? '';
  if (path === '') return json({ ok: false, error: '缺少文件路径' }, 400);
  // Resolve with the union of editable suffixes; a read is not a write, but the
  // route still refuses paths outside the session workspace or unknown types.
  const resolved = await resolveTarget(scope, sessionId, path, request, [...TEXT_EXTENSIONS, ...BINARY_EXTENSIONS], '读取可编辑的文件');
  if (resolved.error) return resolved.error;
  const { target, info } = resolved;
  let bytes;
  try {
    bytes = await scope.fs.readBytes(target, request.signal, MAX_BINARY_BYTES);
  } catch (error) {
    if (error?.code === 'FS_NOT_FOUND') return json({ ok: false, error: '文件不存在' }, 404);
    return json({ ok: false, error: '文件超过读取上限，或无法读取' }, 413);
  }
  // Plain array, not a Buffer: JSON.stringify turns a Buffer into a
  // {type:'Buffer',data:[…]} object the client cannot read back as bytes.
  return json({ ok: true, bytes: Array.from(bytes), digest: digestOf(bytes), version: info?.version }, 200);
}

/**
 * Register this plugin's save routes for its lifetime.
 * @param ctx - the host context.
 */
export function apply(ctx) {
  // The read-only SuperDoc route surface only needs `connection`; keeping it in
  // its own injection lets it come up even when a save-related service is absent.
  ctx.inject(['connection'], scope => {
    if (typeof scope.connection?.fetch?.register !== 'function') {
      console.warn('[dsh-document-view] connection.fetch unavailable; the SuperDoc editor will not load. See docs/COMPATIBILITY.md');
      return;
    }
    scope.effect(() => installSuperdocAssets(scope, { logger: console }), 'dsh-document-view: superdoc assets');
    scope.effect(() => installMilkdownAssets(scope, { logger: console }), 'dsh-document-view: milkdown assets');
  });

  ctx.inject(['connection', 'fs', 'sandboxPolicy', 'sessions'], scope => {
    if (typeof scope.connection?.fetch?.register !== 'function' || !scope.fs || !scope.sandboxPolicy || !scope.sessions) {
      console.warn('[dsh-document-view] host services unavailable; the document editors will not save. See docs/COMPATIBILITY.md');
      return;
    }
    scope.effect(() => scope.connection.fetch.register({
      path: SAVE_TEXT_ROUTE,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: request => handleSaveText(scope, request),
    }), 'dsh-document-view: markdown save route');
    scope.effect(() => scope.connection.fetch.register({
      path: SAVE_BYTES_ROUTE,
      methods: ['POST'],
      requestBody: 'streaming',
      fetch: request => handleSaveBytes(scope, request),
    }), 'dsh-document-view: docx save route');
    scope.effect(() => scope.connection.fetch.register({
      path: READ_BYTES_ROUTE,
      methods: ['GET'],
      fetch: request => handleReadBytes(scope, request),
    }), 'dsh-document-view: file read route');
  });
}
