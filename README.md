<div align="center">
  <img src="icon.svg" alt="dsh-document-view" width="96" />

  <h1>dsh-document-view</h1>

  <p><strong>Read the document. Keep the conversation. Mark it up.</strong><br />A split document view for DeepSeek Harness: the file stays in the center, your AI chat stays on the right; strike out or comment on the page, send the review to the AI, and see each edit highlighted.</p>

  <p>English · <a href="README.zh.md">简体中文 →</a></p>
</div>

[![Stars](https://img.shields.io/github/stars/Frank-Fan-1058/dsh-document-view?style=flat-square&logo=github)](https://github.com/Frank-Fan-1058/dsh-document-view/stargazers)
[![Forks](https://img.shields.io/github/forks/Frank-Fan-1058/dsh-document-view?style=flat-square)](https://github.com/Frank-Fan-1058/dsh-document-view/network/members)
[![Issues](https://img.shields.io/github/issues/Frank-Fan-1058/dsh-document-view?style=flat-square)](https://github.com/Frank-Fan-1058/dsh-document-view/issues)
[![npm](https://img.shields.io/npm/v/dsh-document-view?style=flat-square)](https://www.npmjs.com/package/dsh-document-view)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)
[![DSH](https://img.shields.io/badge/DSH-0.2.2--rc.5-4c51bf?style=flat-square)](https://github.com/deepseek-ai/DeepSeek-Harness)
[![零网络请求](https://img.shields.io/badge/network-zero-2e7d32?style=flat-square)](SECURITY.md)

> ⭐ If this saves you a few round trips, star the repo — it helps other DeepSeek Harness users discover the plugin in marketplaces.

![Document view: the document in the center with annotation marks, the conversation on the right](docs/screenshots/01-overview.png)

> Screenshots are **real captures**: the session sidebar and conversation are masked, and the document is a sample agreement with fictional parties and prices.

<details>
<summary>Table of contents</summary>

- [Install in 30 seconds](#install-in-30-seconds)
- [The problem](#the-problem)
- [Who it is for](#who-it-is-for)
- [Features](#features)
- [Privacy & security](#privacy--security)
- [Requirements & compatibility](#requirements--compatibility)
- [Install](#install)
- [Usage](#usage)
- [FAQ](#faq)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [License](#license)

</details>

---

## Install in 30 seconds

Published on npm — one command:

```sh
# Official CLI
dsh plugin --profile web add dsh-document-view

# Or 1024 Store
dsh1024 plugin --profile web add dsh-document-view
```

Package: [npm / dsh-document-view](https://www.npmjs.com/package/dsh-document-view) (currently `1.2.0`). Enable it in the DSH plugin list and refresh the page. Other install options are in [Install](#install).

## The problem

Open a file in DSH and it takes over the right sidebar, pushing your conversation away. Asking the AI to explain, summarize or rewrite against that document means constantly switching between "reading" and "chatting" — and losing context every time. Pasting the content into the chat means repeated copy-paste and truncated context.

`dsh-document-view` does exactly one thing: **keeps both on screen**. It does not take over the editor, change save behavior, or touch your files. It only rearranges the window so DSH native document / Office preview and the chat panel work side by side.

| | Default | Document view on |
| --- | --- | --- |
| Document | Takes the right sidebar | Center area |
| Conversation | Pushed away | Always visible on the right |
| Ask AI about the document | Switch back and forth / paste | Same screen |
| Editing / saving / preview | Native | **Still native** |

## Who it is for

- Reading papers, reports, contracts or specs while asking the AI about them
- Checking Excel / PowerPoint data and following up on a specific row or slide
- Editing code or Markdown while getting AI review, without switching tabs
- Using a large or multi-monitor setup and wanting document and chat side by side

## Features

### 1. Document and chat, side by side

![Document view: the document in the center with three annotation marks, the conversation on the right](docs/screenshots/01-overview.png)

Open any file, then click **Document view** in the conversation header actions or the file tab actions. Drag the divider to resize; `←` / `→` nudge it, `Home` resets the ratio, and double-clicking the divider restores the default. The toggle and ratio are **saved per session**.

### 2. Mark up the page, hand the review to the agent

![Annotation panel: three marks listed by page, jump / edit / delete, with "Send to AI" at the bottom](docs/screenshots/02-annotations.png)

Select text in the Word / PDF / PowerPoint page and a small toolbar appears:

- **Strikethrough** marks a passage for deletion and draws the line on the page.
- **Comment** records your change request; the page shows an amber highlight with a dashed underline and a numbered badge.

The **Annotate N** button in the document toolbar opens the review list: jump to a mark, edit the comment, delete it. **Send to AI** turns the whole list into one structured message (file path, page, exact target text, surrounding context, request, working conventions) in the right-hand conversation. The agent edits the original file, and the native preview follows the disk change. Annotations are kept per file path in browser storage, so a refresh or restart keeps them.

> Excel previews are an in-plugin canvas without a text layer, so they are outside this version.
> Word editing is not part of this release: the preview toolbar already has an "open in app" control that hands the file to Word / WPS; saving there refreshes the preview. **Markdown is editable in the editor itself — see section 7.**

### 3. See where the edit landed

Once a review is sent, the quoted text no longer exists in the edited file. The plugin then re-anchors the mark with the text that surrounded it:

- a replaced passage gets a green highlight, a green underline and a **✓** badge;
- a deleted passage gets a 2px green caret in the seam between its neighbours;
- a mark whose text did not change stays as it was (dimmed) and is never marked green.

Each mark is resolved on its own; a mark without surrounding context is reported, not guessed.

### 4. Settings and auto-enter

![Document view settings: auto-enter toggle and the three layout presets](docs/screenshots/03-settings.png)

The arrow next to the toggle opens settings:

- **Auto-enter on document view** (on by default) — fires only when *you* click a file or file tab; background file operations never open it. After you exit manually, the same file will not re-open repeatedly. Turning it on while no document is open no longer opens the file browser for you: the split appears the next time you open a document.
- **Document-first / Balanced / Chat-first** presets, saved per session.
- **Auto update / Paused** — reuses the host native file watcher. Pause when you want to read carefully; resuming shows the latest content while preserving the native viewer page and zoom state.

### 5. Works in narrow windows

When the window is too narrow it switches to a single-column **Document / Chat** toggle. **Unsent input is preserved**, and focus moves to the visible switch if the current focus would be hidden.

### 6. Native all the way down

Rendering, conversion and preview of PDF, Word, Excel, PowerPoint and local HTML files stay entirely with DSH own viewers and Office engine, and no Office feature is reimplemented. There are exactly two exceptions: **Markdown editing** (section 7) and **Word paragraph text editing** (section 8) — the host ships no editing surface for either, so the plugin provides one. Disable the plugin and the default layout, and the read-only previews, return.

### 7. Edit Markdown in place

A `.md` file opens in an editor tab instead of the read-only text preview. Edit, then press **Ctrl/Cmd+S** (or **Save**); the file on disk changes immediately and the agent sees the new content at once.

- **Markdown only** — `.md` and `.markdown`. PDF, Excel, PowerPoint and HTML stay read-only, exactly as before; Word is section 8.
- **Inside the workspace only** — a save is refused when the path leaves the session workspace, when the resolved file is not Markdown, and when the text exceeds 4 MB.
- **Never clobbers a newer file** — the editor remembers the digest of what it opened. If the file changed underneath it (the agent edited it, another window saved it), the save is refused with a conflict rather than overwriting; reload to get the newer text.
- **Byte-faithful** — text is decoded as UTF-8 and written back unchanged, including a byte-order mark and CRLF endings. A file that is not valid UTF-8 opens read-only.
- **Refusals are explained** — the editor says why it cannot save instead of silently discarding your work.

### 8. Edit Word text in place

A `.docx` opens as a **page**: laid out on the document's own paper size and style table, with the text edited in place. **Ctrl/Cmd+S** (or **Save**) writes the file back.

> **With `superdoc` installed, `.docx` opens in SuperDoc instead** — a more Word-like editor, see section 9. The page view below stays available through the tab's viewer switcher.

- **Looks like the document, not like a form** — paper size and margins come from the package's `sectPr`; size, weight, colour, alignment, indents, spacing and highlighting come from its own `styles.xml` plus each paragraph's direct formatting. Tables are rebuilt as tables, and explicit page breaks split the sheet. The page scales to the panel width by default; the zoom button returns it to 100%.
- **Character formatting is editable** — select text and use the toolbar for bold, italic, underline, strikethrough, size, colour, highlight and **clear formatting** (**Ctrl/Cmd+B / I / U**). Each property is written into that run's own `w:rPr`, so everything else Word declared there (font, language, spacing) survives untouched.
- **It is an approximation** — it matches the document's font, size, spacing, indents, alignment and table structure; it does not reflow pages or recompute line breaking and columns. For the real pagination, use the rendered preview.
- **Edits are marked** — edited paragraphs carry a pale highlight and a left bar, the footer counts unsaved changes, and **Revert** puts the file's own text back.
- **Read-only paragraphs are shown in place** — a paragraph holding an image, a field, a tab, a line break, a comment or revision mark, or a text box is dimmed and badged 只读 (hover for the reason); the **只读段落** button folds them into one line.

- **Text only, never the layout** — v1 edits the text of plain paragraphs in the Word body, table cells included. A paragraph holding an image, a field, a tab, a line break, a comment or revision mark, or a text box is marked read-only with its reason instead of being rewritten.
- **Every other byte is copied verbatim** — a Word file is a zip package; only the document XML part is replaced, so images and every other part keep their original compressed bytes and cannot drift.
- **Formatting follows the text, it is no longer flattened** — Word splits a mixed-format paragraph into several runs; the editor remembers each run's own formatting, so typing and formatting only touch the run they belong to and the rest of the paragraph keeps its look. The one exception: deleting or pasting across a run boundary lets the browser merge two pieces of text, and the merged part follows the neighbouring run's formatting.
- **The same three guards** — inside the session workspace, the same content-digest conflict check, and a same-directory temporary file with an atomic rename.
- **Macro documents are refused** — a document holding `vbaProject.bin` is not written back, so macros and signatures survive.
- **The rendered preview is one click away** — the built-in Word renderer is still registered; the viewer switcher in the tab toolbar flips back to it, where annotations work as before.

The exact host services this depends on are listed in the [compatibility notes](docs/COMPATIBILITY.md).

### 9. Edit Word with SuperDoc (optional, install locally)

With `superdoc` installed, `.docx` opens in SuperDoc's editor by default: a real Word-like toolbar (styles, fonts, tables, comments, track changes, find and replace) with far higher layout fidelity than the approximate page view of section 8.

```sh
pnpm add superdoc    # run inside the DSH profile directory, then restart DSH
```

- **Works without it** — when `superdoc` is missing the plugin explains how to install it and keeps using the section-8 page view and the built-in rendered preview. Nothing breaks.
- **The engine is not redistributed here** — SuperDoc's editor is MIT, but the engine that does the real work, `@superdoc/docx-engine`, is proprietary commercial software whose licence forbids us to redistribute it. The plugin therefore only reads it at runtime from the `node_modules` already on your machine: no bundling, no mirroring, no resale.
- **This plugin ships under MIT** (it briefly moved to AGPL; reverted 2026-11-28. SuperDoc support is parked — see below).
- **Commercial use** — production business use of SuperDoc may require an agreement with SuperDoc (see their pricing page); the engine terms live in `DOCX-ENGINE-LICENSE.md` inside the dependency.

## Privacy & security

The plugin touches your workspace UI, so every claim below is verifiable from the source:

- **No outbound requests** — the package contains no `http(s)://` address, no `XMLHttpRequest` and no `WebSocket`. Every request is same-origin and relative: reading the HTML file you just opened through the host's own local `dsh-resource://` protocol; POSTing a save to this plugin's own host route under `/api` (Markdown text, or the raw bytes of the Word package); and, when you open a Word file, one availability probe plus the static assets of **the `superdoc` already installed on your machine** (`/api/dsh-document-view/superdoc/*`, read-only). SuperDoc ships with telemetry on by default; this plugin turns it off explicitly (`telemetry: { enabled: false }`).
- **Exactly two kinds of file write, and only when you ask** — the host half can write `.md` / `.markdown` and `.docx` inside the session workspace, when you press Save in the editor; for Word it replaces only the document XML part and copies every other part byte for byte. Annotations still only read the selected text from the rendered page text layer; no other file is opened or modified.
- **No credentials** — no API keys, tokens, passwords, cookies, `.env` or config files ship in the package.
- **Two local stores only** — `dsh.document-view.v1` holds the auto-enter toggle and per-session ratios; `dsh.document-view.annotations.v2/` holds one key per annotation (file path, page, quoted text, request, status), so several windows can add marks without overwriting each other. Both stay in browser `localStorage`; nothing is uploaded or written back to a file.
- **Narrow CSS scope** — all styles are scoped to the plugin own `[data-fdc-*]` attributes. No host components are moved, cloned or remounted; only the window grid geometry changes.

See [SECURITY.md](SECURITY.md) and [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md).

## Requirements & compatibility

- [DeepSeek Harness](https://github.com/deepseek-ai/DeepSeek-Harness) Desktop / Web, verified on **v0.2.2-rc.5**.
- Node.js >= 20 — **only for rebuilding from source**; not needed to install or use.
- **Markdown editing needs the configurable document preview registry** (`documentPreviews`). On a DSH build that does not expose it, the plugin keeps the built-in read-only preview and simply shows no editor; nothing else changes.
- **Word editing needs that registry plus the save route** — without `connection.fetch.register` no editor appears and the read-only preview stays.
- **The SuperDoc view needs `superdoc` installed locally** (`pnpm add superdoc`, then restart DSH). Without it the plugin falls back to its own page view and the rendered preview; it never fetches the engine from the network.
- **Licence** — this plugin is **MIT**. SuperDoc support is parked (not loaded by default); see [NOTICE.md](NOTICE.md).
- **Host requirement declared**: `dsh.engines.dsh = ">=0.2.2-rc.3"` (verified through rc.5). On older DSH versions the host refuses the install with `incompatible-version` instead of loading a plugin that would blank the page. Granular boundaries are in the [compatibility notes](docs/COMPATIBILITY.md).

> The plugin relies on the host DOM structure and slot names. If a DSH upgrade changes them, the plugin **disables itself safely and the page keeps working** (no white screen). Re-verify with the [upgrade checklist](docs/COMPATIBILITY.md).

## Install

**Option 0 — from npm (recommended, unlocks one-line install)**

```sh
dsh1024 plugin --profile web add dsh-document-view
# or
dsh plugin --profile web add dsh-document-view
```

**Option 1 — local directory**

```sh
git clone https://github.com/Frank-Fan-1058/dsh-document-view.git
```

Then in DSH: **Plugins → Add plugin**, pick the `dsh-document-view` directory, enable it, and refresh the page (or restart DSH).

**Option 2 — tarball**

```sh
npm pack
```

Extract `dsh-document-view-*.tgz` anywhere, then point step 2 of Option 1 at that directory.

**Option 3 — build from source**

```sh
npm install            # only needed to rebuild
node scripts/build.mjs
node scripts/verify.mjs
```

`src/` is the source; `client.js` is the self-contained build artifact (all CSS inlined, no runtime dependencies). **Rebuild `client.js` after any `src/` change** — do not hand-edit the artifact.

> `file:` dependencies are physical copies: after editing source, remove `node_modules/<package>` and reinstall so the running copy updates.

**Optional: Word-like Word editing** — run `pnpm add superdoc` inside the DSH profile directory and restart DSH; the plugin then makes SuperDoc the default `.docx` view (see [section 9](#9-edit-word-with-superdoc-optional-install-locally)). Skipping this changes nothing else.

## Usage

1. Open a file in the right sidebar (Markdown / PDF / Office).
2. Click **Document view** in the conversation header or file tab actions.
3. Drag the divider; `←` / `→` to nudge, `Home` or double-click to reset.
4. Open settings via the arrow for auto-enter and layout presets.
5. Click the toggle again (or the exit entry in the session / file header) to return to the default layout.

## FAQ

**Will it affect my editors or Office plugins?** No. It changes layout only — Univer, Office converters and native editors are untouched.

**Are my files read or uploaded?** No. No network requests, no file I/O, only the toggle and ratios are stored.

**Does anything remain after disabling?** No. All injected styles, attributes, the divider and listeners are removed on teardown.

**What if a DSH upgrade breaks it?** It disables itself safely and the page stays usable. Open an [Issue](https://github.com/Frank-Fan-1058/dsh-document-view/issues) with your DSH version.

**Which file types are supported?** Whatever the host supports natively — Markdown, PDF, Word, Excel, PowerPoint, local HTML, etc. The plugin adds no format restrictions.

## Roadmap

Shipped: v1.0.0 first third-party installable release, v1.1.0 bilingual docs and safe-deactivation fallback, v1.1.1 npm trusted publishing, v1.2.0 page annotations and edit highlighting.

Already listed: npm package, 1024 Store / awesome catalog (PR #942 merged), and the GitHub `dsh-plugin` topic. Next (feedback-driven): follow up on the dsh-market catalog PR review; re-verify after new DSH releases; add more locales and layout presets. See [ROADMAP.md](ROADMAP.md) and [CHANGELOG.md](CHANGELOG.md).

## Contributing

Issues and PRs welcome — see [CONTRIBUTING.md](CONTRIBUTING.md). Rebuild `client.js` when changing `src/`; update both `locale/en.json` and `locale/zh.json` when changing UI copy. Never put real sessions, file names, accounts or personal data into illustrations or examples.

Want more people to find it inside DSH? See **[docs/PUBLISHING.md](docs/PUBLISHING.md)** for the full playbook (1024 Store, dsh-market, the `dsh-plugin` GitHub topic, npm publishing) and the ready-to-use [catalog entry](docs/awesome-dsh-catalog-entry.json).

## License

[MIT](LICENSE) © 2026 dsh-document-view contributors · third-party licences in [NOTICE.md](NOTICE.md)

---

<p align="center">Found it useful? <a href="https://github.com/Frank-Fan-1058/dsh-document-view">Give it a ⭐ Star</a> · <a href="https://github.com/Frank-Fan-1058/dsh-document-view/issues">Report an issue</a> · <a href="README.zh.md">中文 README</a></p>
