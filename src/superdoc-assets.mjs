// Host half of the optional SuperDoc integration.
//
// This file serves the SuperDoc editor bundle and its DOCX engine to the browser
// from the copy of `superdoc` that the *user's* package manager installed. The
// plugin itself never ships SuperDoc, its engine, or any of their files: the only
// thing it does here is read the installed files from disk and hand them to the
// page over the local origin.
//
// Licensing (see NOTICE.md): the SuperDoc editor is AGPL-3.0; @superdoc/docx-engine
// is proprietary and forbids redistribution, which is exactly why it is only ever
// read from the user's own node_modules here.
import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

export const SUPERDOC_ROUTE = '/api/dsh-document-view/superdoc';
export const SUPERDOC_UI_DIR = 'dist-cdn';
export const SUPERDOC_ENGINE_DIR = 'dist-cdn';
export const SUPERDOC_UI_ENTRY = 'superdoc.min.js';
export const SUPERDOC_UI_STYLE = 'superdoc.min.css';
export const SUPERDOC_ENGINE_ENTRY = 'docx-engine.es.js';

const CONTENT_TYPES = new Map([
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.cjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.wasm', 'application/wasm'],
  ['.map', 'application/json; charset=utf-8'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.md', 'text/markdown; charset=utf-8']
]);

const CACHE_CONTROL = 'public, max-age=31536000, immutable';

function fileEntry(root, relative) {
  const full = path.join(root, relative);
  const info = statSync(full);
  return {
    relative: relative.split(path.sep).join('/'),
    full,
    size: info.size,
    type: CONTENT_TYPES.get(path.extname(relative).toLowerCase()) ?? 'application/octet-stream'
  };
}

function listFiles(root, prefix = '') {
  const out = [];
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const relative = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) out.push(...listFiles(path.join(root, entry.name), relative));
    else if (entry.isFile()) out.push(relative);
  }
  return out;
}

function readVersion(dir) {
  try {
    const raw = statSync(path.join(dir, 'package.json'));
    if (!raw.isFile()) return undefined;
    // Read through require() so a malformed package.json cannot throw here.
    const loaded = createRequire(import.meta.url)(path.join(dir, 'package.json'));
    return typeof loaded?.version === 'string' ? loaded.version : undefined;
  } catch {
    return undefined;
  }
}

function describeRoots(superdocRoot) {
  const engineCandidates = [
    path.join(superdocRoot, '..', '@superdoc', 'docx-engine'),
    path.join(superdocRoot, 'node_modules', '@superdoc', 'docx-engine')
  ];
  const engineRoot = engineCandidates.find(candidate => existsSync(path.join(candidate, SUPERDOC_ENGINE_DIR, SUPERDOC_ENGINE_ENTRY)));
  const uiRoot = path.join(superdocRoot, SUPERDOC_UI_DIR);
  if (!existsSync(path.join(uiRoot, SUPERDOC_UI_ENTRY))) return null;

  const uiFiles = listFiles(uiRoot).filter(name => CONTENT_TYPES.has(path.extname(name).toLowerCase()));
  const engineFiles = engineRoot
    ? listFiles(path.join(engineRoot, SUPERDOC_ENGINE_DIR)).filter(name => CONTENT_TYPES.has(path.extname(name).toLowerCase()))
    : [];
  if (engineFiles.length === 0) return null;

  return {
    superdocRoot,
    engineRoot,
    version: readVersion(superdocRoot),
    engineVersion: engineRoot === undefined ? undefined : readVersion(engineRoot),
    ui: uiFiles.map(name => fileEntry(uiRoot, name)),
    engine: engineFiles.map(name => fileEntry(path.join(engineRoot, SUPERDOC_ENGINE_DIR), name))
  };
}

/** Diagnostics for the last resolution attempt (surfaced by the status route). */
const lastProbe = { bases: [], lastError: null };

/**
 * Locate the SuperDoc packages the user installed. Resolution order:
 *   1. ordinary Node resolution from this module (works when the plugin's own
 *      node_modules holds the dependency),
 *   2. probing the plugin directory, its parents, the working directory and the
 *      DSH home / desktop profile,
 *   3. extra roots passed in.
 * Returns null when SuperDoc is not installed — the caller then simply does not
 * offer the SuperDoc editor.
 */
export function resolveSuperdoc({ from = import.meta.url, extra = [] } = {}) {
  const bases = [];
  lastProbe.bases = bases;
  lastProbe.lastError = null;
  const here = path.dirname(fileURLToPath(from));
  bases.push(path.resolve(here, '..'), path.resolve(here, '../..'), process.cwd());
  for (const key of ['DSH_HOME']) {
    const value = process.env[key];
    if (typeof value === 'string' && value !== '') bases.push(value);
  }
  const home = process.env.USERPROFILE ?? process.env.HOME;
  if (typeof home === 'string' && home !== '') {
    bases.push(path.join(home, '.dsh'), path.join(home, '.dsh', 'profiles', 'desktop'));
  }
  if (Array.isArray(extra)) bases.push(...extra);

  try {
    const resolved = createRequire(from).resolve('superdoc/package.json');
    const found = describeRoots(path.dirname(resolved));
    if (found !== null) return found;
  } catch (error) {
    // `superdoc` does not export `./package.json`, so this arm normally throws
    // ERR_PACKAGE_PATH_NOT_EXPORTED; the directory probe below is authoritative.
    lastProbe.lastError = String(error?.code ?? error?.message ?? error);
  }
  for (const base of bases) {
    for (const relative of ['node_modules/superdoc', 'superdoc']) {
      const candidate = path.join(base, relative);
      if (!existsSync(path.join(candidate, SUPERDOC_UI_DIR, SUPERDOC_UI_ENTRY))) continue;
      const found = describeRoots(candidate);
      if (found !== null) return found;
    }
  }
  return null;
}

function respondJson(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
  });
}

function respondWithFile(entry, request) {
  const modified = statSync(entry.full).mtime.toUTCString();
  const headers = {
    'content-type': entry.type,
    'content-length': String(entry.size),
    'cache-control': CACHE_CONTROL,
    'last-modified': modified,
    'x-content-type-options': 'nosniff'
  };
  if (request.method === 'HEAD') return new Response(null, { status: 200, headers });
  const stream = Readable.toWeb(createReadStream(entry.full));
  return new Response(stream, { status: 200, headers });
}

/**
 * Register the status probe plus one read-only route per installed file. The
 * route surface is exact (`ctx.connection.fetch.register` matches whole paths),
 * so every asset gets its own entry rather than relying on a prefix match.
 */
export function installSuperdocAssets(scope, { logger } = {}) {
  const resolved = resolveSuperdoc();
  const disposers = [];
  const register = (path, handler) => {
    disposers.push(
      scope.connection.fetch.register({
        path,
        methods: ['GET', 'HEAD'],
        // Bodyless GET/HEAD must be buffered: the streaming mode builds the
        // WHATWG Request around a request-body stream, which throws for a
        // method without a body and surfaces as an empty 400 from the carrier.
        requestBody: 'buffered',
        fetch: request => handler(request)
      })
    );
  };

  register(`${SUPERDOC_ROUTE}/status`, request => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return respondJson({ ok: false, error: 'method-not-allowed' }, 405);
    }
    if (resolved === null) {
      return respondJson({
        ok: true,
        available: false,
        reason: 'superdoc-not-installed',
        diagnostics: { bases: lastProbe.bases, requireError: lastProbe.lastError }
      });
    }
    return respondJson({
      ok: true,
      available: true,
      version: resolved.version ?? null,
      engineVersion: resolved.engineVersion ?? null,
      uiBase: `${SUPERDOC_ROUTE}/ui`,
      engineBase: `${SUPERDOC_ROUTE}/engine`,
      entry: SUPERDOC_UI_ENTRY,
      style: SUPERDOC_UI_STYLE,
      fileCount: resolved.ui.length + resolved.engine.length
    });
  });

  if (resolved !== null) {
    for (const entry of resolved.ui) {
      register(`${SUPERDOC_ROUTE}/ui/${entry.relative}`, request => respondWithFile(entry, request));
    }
    for (const entry of resolved.engine) {
      // The engine loader appends `dist-cdn/` to the base URL it is given
      // (`import(`${base}/dist-cdn/docx-engine.es.js`)`), so the route must keep
      // that segment even though `engineRoot` already points inside `dist-cdn`.
      register(`${SUPERDOC_ROUTE}/engine/${SUPERDOC_ENGINE_DIR}/${entry.relative}`, request => respondWithFile(entry, request));
    }
  }

  logger?.info?.(
    resolved === null
      ? '[dsh-document-view] SuperDoc is not installed; the SuperDoc Word editor stays hidden.'
      : `[dsh-document-view] SuperDoc ${resolved.version ?? '?'} (engine ${resolved.engineVersion ?? '?'}) available: ${resolved.ui.length + resolved.engine.length} files served from ${resolved.superdocRoot}`
  );

  return async () => {
    for (const dispose of disposers) await dispose();
  };
}
