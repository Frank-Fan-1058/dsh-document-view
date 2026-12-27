<div align="center">
  <img src="icon.svg" alt="dsh-document-view" width="96" />

  <h1>dsh-document-view</h1>

  <p><strong>Read the document. Keep the conversation. Mark it up.</strong><br />A split document view for DeepSeek Harness: the file stays in the center, your chat on the right. Strike out or comment on Word / PDF / PowerPoint pages and hand the whole review to the AI in one message, edit Markdown and Word text in place, and see every edit highlighted in green.</p>

  <p>English · <a href="README.zh.md">简体中文 →</a></p>
</div>

[![Stars](https://img.shields.io/github/stars/Frank-Fan-1058/dsh-document-view?style=flat-square&logo=github)](https://github.com/Frank-Fan-1058/dsh-document-view/stargazers)
[![Forks](https://img.shields.io/github/forks/Frank-Fan-1058/dsh-document-view?style=flat-square)](https://github.com/Frank-Fan-1058/dsh-document-view/network/members)
[![Issues](https://img.shields.io/github/issues/Frank-Fan-1058/dsh-document-view?style=flat-square)](https://github.com/Frank-Fan-1058/dsh-document-view/issues)
[![npm](https://img.shields.io/npm/v/dsh-document-view?style=flat-square)](https://www.npmjs.com/package/dsh-document-view)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)
[![DSH](https://img.shields.io/badge/DSH-0.2.2--rc.5-4c51bf?style=flat-square)](https://github.com/deepseek-ai/DeepSeek-Harness)
[![Zero network requests](https://img.shields.io/badge/network-zero-2e7d32?style=flat-square)](SECURITY.md)

> ⭐ If this saves you a few round trips, star the repo — it helps other DeepSeek Harness users discover the plugin in marketplaces.

![Document view: the document in the center with annotation marks, the conversation on the right](docs/screenshots/01-overview.png)

> Screenshots are **real captures**: the session sidebar and conversation are masked, and the document is a sample agreement with fictional parties and prices.

**What you get**

- **Mark up, don't retype.** Strike out or comment on the page, then send the whole review to the AI as one structured message.
- **Watch the edit land.** Every replaced or deleted passage is re-anchored and highlighted in green once the file changes.
- **Edit in place.** Markdown gets a WYSIWYG editor, Word opens as an editable page — both save straight back to disk.
- **Stays out of the way.** No network requests, no bundled Office engine, no credentials; disable it and the native layout returns.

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

Package: [npm / dsh-document-view](https://www.npmjs.com/package/dsh-document-view) (currently `1.4.4`). Enable it in the DSH plugin list and refresh the page. Other install options are in [Install](#install).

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
- Reviewing a document: mark what should go, say what should change, send it all in one message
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

> Excel previews are an in-plugin canvas without a text layer, so they stay read-only in this version; you can still leave **cell-level review marks** on them (click a cell, then the Annotate button in the toolbar). **Word and Markdown are editable in place — see sections 7 and 8.**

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

The editor is [Milkdown](https://milkdown.dev) (Crepe, MIT), bundled with the plugin and loaded from local routes — no CDN, no network request while you edit. The **Source / WYSIWYG** switch in the toolbar flips back to plain text, and a bundle that fails to load falls back to the plain editor on its own.

- **Markdown only** — `.md` and `.markdown`. PDF, Excel, PowerPoint and HTML stay read-only, exactly as before; Word is section 8.
- **Inside the workspace only** — a save is refused when the path leaves the session workspace, when the resolved file is not Markdown, and when the text exceeds 4 MB.
- **Never clobbers a newer file** — the editor remembers the digest of what it opened. If the file changed underneath it (the agent edited it, another window saved it), the save is refused with a conflict rather than overwriting; reload to get the newer text.
- **Byte-faithful** — text is decoded as UTF-8 and written back unchanged, including a byte-order mark and CRLF endings. A file that is not valid UTF-8 opens read-only.
- **Refusals are explained** — the editor says why it cannot save instead of silently discarding your work.

### 8. Edit Word text in place

A `.docx` opens as a **page**: the document's own paper size, margins and style table, with the text edited where it sits. **Ctrl/Cmd+S** (or **Save**) writes the file back.

- **Click anywhere in a paragraph or a table cell and type.** The caret lands where you clicked, including a cell's padding. Typing does not rebuild the page.
- **Undo / redo.** **Ctrl/Cmd+Z** and **Ctrl/Cmd+Y** (or **Ctrl/Cmd+Shift+Z**) walk your own edit history across paragraphs, with matching buttons in the toolbar. To drop every edit and go back to the file on disk, use **Revert**.
- **Character formatting.** Bold, italic, underline, strikethrough, **font**, size, colour, highlight, clear formatting (**Ctrl/Cmd+B / I / U**, strikethrough **Ctrl/Cmd+Shift+S**, clear formatting **Ctrl/Cmd+\\**). Each property is written into that run's own `w:rPr`, so everything else Word declared there (font, language, spacing) survives.
- **Fits the panel.** The page opens scaled to the panel width — 30% to 200%, so a wide panel zooms in instead of leaving margins; **Ctrl/Cmd + mouse wheel** zooms in steps and the zoom button returns it to 100%.
- **It follows the app's theme.** In a dark shell the page turns dark paper with light ink instead of staying a white block, and the document's own colours are remapped to stay readable (dark text is lifted, pale cell fills are pulled down, highlights keep their colour and their ink is darkened). In a light shell nothing changes.
- **It is an approximation.** Fonts, sizes, spacing, indents, alignment and table structure follow the document; pages are not re-broken and columns are not recomputed. Use the rendered preview for real pagination.
- **Edits are visible.** Edited paragraphs carry a pale highlight and a left bar, the footer counts unsaved changes, and **Revert** restores the file's own text.
- **Read-only paragraphs are shown in place.** A paragraph holding an image, a field, a tab, a line break, a comment or revision mark, or a text box is dimmed and badged (hover for the reason).
- **Text only, never the layout.** The text of plain paragraphs and table cells is rewritten; every other part of the package (images, styles, numbering, headers) is copied verbatim, so nothing drifts.
- **Formatting follows the text.** Word splits a mixed-format paragraph into runs; an edit touches only the run it belongs to. The one exception: deleting or pasting across a run boundary lets the browser merge two pieces of text, and the merged part takes the neighbouring run's format.
- **The same three guards.** Inside the session workspace, the same content-digest conflict check, and a same-directory temporary file with an atomic rename. A document holding `vbaProject.bin` is refused, so macros and signatures survive.
- **The rendered preview is one click away.** The built-in Word renderer is still registered; the viewer switcher flips back to it, where annotations work as before.

The exact host services this depends on are listed in the [compatibility notes](docs/COMPATIBILITY.md).

## Privacy & security

The plugin touches your workspace UI, so every claim below is verifiable from the source:

- **No outbound requests** — the package contains no `http(s)://` address, no `XMLHttpRequest` and no `WebSocket`. Every request is same-origin and relative: reading the HTML file you just opened through the host's own local `dsh-resource://` protocol; POSTing a save to this plugin's own host route under `/api` (Markdown text, or the raw bytes of the Word package); and, for the Markdown editor, its two bundled assets served from this plugin's own `assets/` directory. There is no availability probe and no third-party runtime.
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
- **Licence** — this plugin is **MIT**; it bundles its own editors and no third-party engine. See [NOTICE.md](NOTICE.md).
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

**Which file types are supported?** Whatever the host supports natively — Markdown, PDF, Word, Excel, PowerPoint, local HTML, etc. The plugin adds no format restrictions. Annotation works on Word, PDF and PowerPoint pages (and on Excel cells); in-place editing works on Markdown and Word.

## Roadmap

Shipped: v1.0.0 first third-party installable release, v1.1.0 bilingual docs and safe-deactivation fallback, v1.1.1 npm trusted publishing, v1.2.0 page annotations and edit highlighting, v1.3.x Markdown and Word editing in place, v1.4.0 SuperDoc removed, Word cells click-to-edit; v1.4.1 narrow-panel toolbar fix, v1.4.2 cell-level review marks on Excel previews, v1.4.3 annotation panel placement and Excel cell jump, v1.4.4 PowerPoint annotations, undo/redo, zoom and Feishu-style shortcuts.

Already listed: npm package, 1024 Store / awesome catalog (PR #942 merged), and the GitHub `dsh-plugin` topic. Next (feedback-driven): follow up on the dsh-market catalog PR review; re-verify after new DSH releases; add more locales and layout presets. See [ROADMAP.md](ROADMAP.md) and [CHANGELOG.md](CHANGELOG.md).

## Contributing

Issues and PRs welcome — see [CONTRIBUTING.md](CONTRIBUTING.md). Rebuild `client.js` when changing `src/`; update both `locale/en.json` and `locale/zh.json` when changing UI copy. Never put real sessions, file names, accounts or personal data into illustrations or examples.

Want more people to find it inside DSH? See **[docs/PUBLISHING.md](docs/PUBLISHING.md)** for the full playbook (1024 Store, dsh-market, the `dsh-plugin` GitHub topic, npm publishing) and the ready-to-use [catalog entry](docs/awesome-dsh-catalog-entry.json).

## License

[MIT](LICENSE) © 2026 dsh-document-view contributors · third-party licences in [NOTICE.md](NOTICE.md)

---

<p align="center">Found it useful? <a href="https://github.com/Frank-Fan-1058/dsh-document-view">Give it a ⭐ Star</a> · <a href="https://github.com/Frank-Fan-1058/dsh-document-view/issues">Report an issue</a> · <a href="README.zh.md">中文 README</a></p>
