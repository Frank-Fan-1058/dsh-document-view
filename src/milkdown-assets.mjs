// Host half of the Milkdown (Crepe) Markdown editor.
//
// Unlike the SuperDoc integration, the Milkdown bundle is built into this
// plugin's own `assets/` directory (MIT-licensed, see NOTICE.md), so there is
// nothing to resolve from the user's node_modules: the routes below simply
// serve those two files from the plugin directory. Keeping the bundle out of
// `client.js` keeps the always-loaded client small; the editor only fetches
// these when a Markdown file is actually opened.

import { createReadStream, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Readable } from 'node:stream';

export const MILKDOWN_ROUTE = '/api/dsh-document-view/milkdown';
export const MILKDOWN_ENTRY = 'milkdown-crepe.js';
export const MILKDOWN_STYLE = 'milkdown-crepe.css';

const CONTENT_TYPES = new Map([
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8']
]);

const CACHE_CONTROL = 'public, max-age=31536000, immutable';

function pluginDir(from) {
  // `from` lives in `src/`, the assets live one level up in the plugin root.
  return path.dirname(path.dirname(fileURLToPath(from)));
}

function assetEntry(root, name) {
  const full = path.join(root, name);
  if (!existsSync(full)) return undefined;
  const info = statSync(full);
  if (!info.isFile()) return undefined;
  return {
    full,
    size: info.size,
    type: CONTENT_TYPES.get(path.extname(name).toLowerCase()) ?? 'application/octet-stream'
  };
}

function respondWithFile(entry, request) {
  const headers = {
    'content-type': entry.type,
    'content-length': String(entry.size),
    'cache-control': CACHE_CONTROL,
    'x-content-type-options': 'nosniff'
  };
  if (request.method === 'HEAD') return new Response(null, { status: 200, headers });
  const stream = Readable.toWeb(createReadStream(entry.full));
  return new Response(stream, { status: 200, headers });
}

/**
 * Resolve the two asset files. `from` defaults to this module so the plugin's
 * own `assets/` directory is found wherever the plugin is installed; tests can
 * pass an explicit directory.
 */
export function resolveMilkdown({ from = import.meta.url } = {}) {
  const root = pluginDir(from);
  const assets = path.join(root, 'assets');
  const entry = assetEntry(assets, MILKDOWN_ENTRY);
  const style = assetEntry(assets, MILKDOWN_STYLE);
  if (entry === undefined || style === undefined) return null;
  return { root, entry, style };
}

export function installMilkdownAssets(scope, { from, logger } = {}) {
  const resolved = resolveMilkdown(from === undefined ? {} : { from });
  const disposers = [];
  const register = (route, handler) => {
    disposers.push(
      scope.connection.fetch.register({
        path: route,
        methods: ['GET', 'HEAD'],
        // Bodyless GET/HEAD must be buffered (same reason as superdoc-assets).
        requestBody: 'buffered',
        fetch: request => handler(request)
      })
    );
  };

  if (resolved === null) {
    logger?.info?.('[dsh-document-view] Milkdown assets missing; the Markdown editor stays on plain text.');
    return async () => {
      for (const dispose of disposers) await dispose();
    };
  }

  register(`${MILKDOWN_ROUTE}/${MILKDOWN_ENTRY}`, request => respondWithFile(resolved.entry, request));
  register(`${MILKDOWN_ROUTE}/${MILKDOWN_STYLE}`, request => respondWithFile(resolved.style, request));
  logger?.info?.(`[dsh-document-view] Milkdown editor available: ${MILKDOWN_ROUTE}/${MILKDOWN_ENTRY}`);

  return async () => {
    for (const dispose of disposers) await dispose();
  };
}
