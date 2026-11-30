// Rebuild the self-contained client bundle from src/.
// Usage: node scripts/build.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const name = 'dsh-document-view';

const strip = p => readFileSync(root + p, 'utf8').replace(/^export /gm, '');
const model = strip('src/model.mjs');
const annotations = strip('src/annotations.mjs');
const editor = strip('src/editor.mjs');
const docx = strip('src/docx.mjs');
const docxEditor = strip('src/docx-editor.mjs');
const superdocEditor = strip('src/superdoc-editor.mjs');
const browser = strip('src/collaboration.mjs');

const client = `// Independent document collaboration client; no UI patch bundle included.
window.__ModuleLoader__.load({
  id: '${name}',
  factory: (require) => {
${model}
${annotations}
${editor}
${docx}
${docxEditor}
${superdocEditor}
${browser}
    // Fail-safe activation: a future DSH release may change the module
    // loader or host contract. Never let an unexpected error inside this
    // plugin take down the page; disable it and report one clear line.
    function apply(ctx) {
      try {
        installDocumentCollaboration(ctx, require);
      } catch (error) {
        console.warn('[dsh-document-view] collaboration disabled safely after activation error:', error);
      }
      try {
        installMarkdownEditor(ctx, require);
      } catch (error) {
        console.warn('[dsh-document-view] markdown editor disabled safely after activation error:', error);
      }
      if (globalThis.__dshDocumentViewSuperdoc === true) {
        // Parked again by default (2026-11-30, user asked to go back to the
        // hand-written Word editor: 「再帮我看看之前自研的底座，能不能在上面改」).
        // SuperDoc stays available — set globalThis.__dshDocumentViewSuperdoc to
        // true to register it — and the built-in editor is what a document opens
        // with. It only ever registers when the host can resolve a local install.
        try {
          installSuperdocEditor(ctx, require);
        } catch (error) {
          console.warn('[dsh-document-view] superdoc editor disabled safely after activation error:', error);
        }
      }
      try {
        installWordEditor(ctx, require);
      } catch (error) {
        console.warn('[dsh-document-view] word editor disabled safely after activation error:', error);
      }
    }
    return { apply };
  }
});
`;

writeFileSync(root + 'client.js', client);
console.log('Built self-contained client.js for ' + name + ' (' + client.split('\n').length + ' lines).');
