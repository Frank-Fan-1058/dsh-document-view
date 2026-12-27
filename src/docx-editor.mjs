// Word editing, client half: claim `.docx` in the document preview registry with
// a body that edits paragraph text — and now character formatting — on a
// page-shaped canvas.
//
// Scope is deliberately narrow: only text and character properties of paragraphs
// in `word/document.xml` are editable. Everything else in the package — styles,
// images, headers, footers, numbering, themes — is written back byte for byte by
// src/docx.mjs, so a save cannot corrupt a document it does not understand.
// Bytes arrive through the owner's `bytes-complete` loading mode; saving goes to
// this plugin's own Host route (index.js), which owns the workspace check, the
// conflict token, and the atomic replace.
//
// A paragraph is modelled as *segments*: one per run, in order, each carrying the
// text and the properties the user changed on top of that run's own `w:rPr`.
// Applying bold to a selection splits segments at the selection edges; on save
// each original run is replaced by exactly the runs that grew out of it, so
// runs the user never touched keep their bytes (and their bookmarks stay put).
//
// The page view is an approximation, drawn from the package's own style table
// (`word/styles.xml`) plus each paragraph's direct formatting. It exists so the
// text you edit sits where it sits in the document; it never claims to be a
// layout engine.

/**
 * Collect the paragraph edits a save should apply.
 *
 * Only paragraphs the scanner marked editable are considered, and only when the
 * text actually changed — an untouched paragraph is never rewritten, which keeps
 * the "other parts stay byte-identical" promise easy to audit.
 * @param paragraphs - the scan result for the current package.
 * @param values - current text, indexed like `paragraphs`.
 * @returns `{ index, text }` edits for src/docx.mjs.
 */
export function collectParagraphEdits(paragraphs, values) {
  const edits = [];
  for (let index = 0; index < paragraphs.length; index += 1) {
    const paragraph = paragraphs[index];
    const value = values[index];
    if (!paragraph || !paragraph.editable) continue;
    if (typeof value !== 'string' || value === paragraph.text) continue;
    edits.push({ index: paragraph.index, text: value });
  }
  return edits;
}

/** Word's highlight palette, as CSS colors. */
const HIGHLIGHT_COLORS = {
  yellow: '#fff3a3', brightGreen: '#b7f7b7', green: '#cfc', cyan: '#a9f5f5',
  magenta: '#fbcfcf', blue: '#cfe2ff', red: '#f8c9c9', darkBlue: '#c3d0f0',
  darkYellow: '#e6d78a', lightGray: '#f1f1f1', darkGray: '#d8d8d8', black: '#c9c9c9',
};

/** Highlight names offered by the toolbar, in Word's own vocabulary. */
const HIGHLIGHT_CHOICES = ['yellow', 'brightGreen', 'green', 'cyan', 'magenta', 'blue', 'red', 'lightGray'];
/** Chinese labels for the highlight dropdown (the values are OOXML `w:highlight` names). */
const HIGHLIGHT_LABELS = {
  yellow: '黄色', brightGreen: '亮绿', green: '绿色', cyan: '青色',
  magenta: '洋红', blue: '蓝色', red: '红色', lightGray: '浅灰',
};

/** Text colours offered by the toolbar. */
const COLOR_CHOICES = ['#c00000', '#e36c0a', '#808000', '#008000', '#1f6feb', '#7030a0', '#595959', '#000000'];

/** Font sizes (points) offered by the toolbar; `''` means "keep the document's". */
const SIZE_CHOICES = ['', 9, 10.5, 11, 12, 14, 16, 18, 20, 24, 28, 36];

/**
 * Fonts offered by the toolbar (user 2026-11-29: 「功能栏目的样式、功能」 — a Word
 * file with no font picker cannot reproduce its own headings, and font and size
 * are the two things a reader reaches for first). The names are written straight
 * into `w:rFonts`, so they are the names Word itself uses.
 */
const FONT_CHOICES = ['宋体', '黑体', '微软雅黑', '楷体', '仿宋', '等线', 'Times New Roman', 'Arial', 'Calibri', 'Cambria'];

const ALIGNMENTS = {
  left: 'left', start: 'left', center: 'center', right: 'right', end: 'right',
  both: 'justify', justify: 'justify', distribute: 'justify',
};

const STYLE_ELEMENT_ID = 'dsh-document-view-word-editor-styles';

/**
 * Dark paper.
 *
 * A `.docx` is black ink on white paper, but the app around it can be dark — the
 * sheet then stayed a glowing white block inside a dark panel. The page follows
 * the app instead: the paper goes dark and the ink is lifted, while every colour
 * the document itself carries (run colour, cell fill, highlight) is remapped so
 * it still reads on that paper. Paper colour is sampled from the theme tokens,
 * never assumed, because `light` and `dark` are the two shipped schemes.
 */
const themeWatch = { started: false, dark: false, listeners: new Set(), stop: undefined };

const DARK_PAPER_TEXT = '#e6e8ec';
/** The highlight palette is pale, so highlighted text keeps the document's ink. */
const HIGHLIGHT_INK = '#1f2328';
const PAPER_PROBE_TOKENS = ['--dsw-alias-bg-base', '--dsw-alias-bg-layer-1', '--dsw-specific-sidebar-fill'];

function toHex(rgb) {
  const channel = value => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0');
  return '#' + channel(rgb.r) + channel(rgb.g) + channel(rgb.b);
}

/** `#rgb`, `#rrggbb`, `rgb()` and `rgba()` — anything else is not a colour. */
function parseColor(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(text);
  if (hex !== null) {
    const digits = hex[1].length === 3 ? hex[1].split('').map(digit => digit + digit).join('') : hex[1];
    return {
      r: parseInt(digits.slice(0, 2), 16),
      g: parseInt(digits.slice(2, 4), 16),
      b: parseInt(digits.slice(4, 6), 16),
    };
  }
  const rgb = /^rgba?\(([0-9.]+)[ ,]+([0-9.]+)[ ,]+([0-9.]+)/.exec(text);
  if (rgb !== null) return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]) };
  return null;
}

/** WCAG relative luminance: one number for "how bright is this colour". */
function luminanceOf(rgb) {
  const channel = value => {
    const scaled = value / 255;
    return scaled <= 0.03928 ? scaled / 12.92 : Math.pow((scaled + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b);
}

/** Is the app wearing a dark skin right now? Read from the live tokens. */
function computeDarkPaper() {
  if (typeof document === 'undefined' || document.documentElement === null) return false;
  const hosts = [document.documentElement, document.body].filter(host => host !== null && host !== undefined);
  // Tokens can be scoped to the app shell instead of :root, so the probe also
  // looks at the shell itself before falling back to the system preference.
  for (const selector of ['#root', '[data-dsw-app]', '[class*="_frame"]']) {
    let node = null;
    try {
      node = document.querySelector(selector);
    } catch {
      node = null;
    }
    if (node !== null) hosts.push(node);
  }
  for (const host of hosts) {
    let style;
    try {
      style = getComputedStyle(host);
    } catch {
      continue;
    }
    for (const token of PAPER_PROBE_TOKENS) {
      const rgb = parseColor(style.getPropertyValue(token));
      if (rgb !== null) return luminanceOf(rgb) < 0.4;
    }
  }
  // No token to read (an older shell, or a test page): fall back to the system
  // preference, which is what the "follow the system" option resolves to.
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  return false;
}

function currentDarkPaper() {
  return themeWatch.started ? themeWatch.dark : computeDarkPaper();
}

function syncDarkPaper() {
  const next = computeDarkPaper();
  if (next === themeWatch.dark) return;
  themeWatch.dark = next;
  for (const listener of themeWatch.listeners) {
    try {
      listener(next);
    } catch {
      // One subscriber must not starve the others.
    }
  }
}

function startThemeWatch() {
  if (themeWatch.started || typeof window === 'undefined') return;
  themeWatch.started = true;
  themeWatch.dark = computeDarkPaper();
  const stops = [];
  const sync = () => syncDarkPaper();
  try {
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    query.addEventListener('change', sync);
    stops.push(() => query.removeEventListener('change', sync));
  } catch {
    // An engine without media listeners: the observer and the poll still cover it.
  }
  try {
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true, attributeFilter: ['class', 'style', 'data-theme', 'data-color-scheme'],
    });
    if (document.body !== null) {
      observer.observe(document.body, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
    }
    stops.push(() => observer.disconnect());
  } catch {
    // No observer: the poll still covers it.
  }
  // A theme can also swap a stylesheet without touching an attribute, so a slow
  // poll is the backstop; it costs one computed style per mounted editor.
  const timer = setInterval(sync, 2000);
  stops.push(() => clearInterval(timer));
  themeWatch.stop = () => {
    for (const stop of stops) {
      try {
        stop();
      } catch {
        // Already torn down.
      }
    }
  };
}

function stopThemeWatch() {
  if (themeWatch.started !== true) return;
  if (typeof themeWatch.stop === 'function') themeWatch.stop();
  themeWatch.stop = undefined;
  themeWatch.started = false;
}

/** Subscribe one editor; the watch stops when the last editor unmounts. */
function subscribeDarkPaper(listener) {
  startThemeWatch();
  themeWatch.listeners.add(listener);
  return () => {
    themeWatch.listeners.delete(listener);
    if (themeWatch.listeners.size === 0) stopThemeWatch();
  };
}

/** Lift a document colour until it reads on dark paper, keeping its hue. */
function liftForDarkPaper(rgb) {
  for (let step = 0.4; step <= 1.0001; step += 0.05) {
    const lifted = {
      r: rgb.r + (255 - rgb.r) * step,
      g: rgb.g + (255 - rgb.g) * step,
      b: rgb.b + (255 - rgb.b) * step,
    };
    if (luminanceOf(lifted) >= 0.5) return toHex(lifted);
  }
  return DARK_PAPER_TEXT;
}

/** A run colour as it must look on dark paper (pure: `dark` is the paper flag). */
export function paperColorFor(color, dark) {
  if (dark !== true) return color;
  const rgb = parseColor(color);
  if (rgb === null) return color;
  if (luminanceOf(rgb) >= 0.4) return color;
  return liftForDarkPaper(rgb);
}

/** A cell fill as it must look on dark paper: a pale band cannot stay white. */
export function paperFillFor(fill, dark) {
  if (fill === undefined || fill === null || dark !== true) return fill;
  const rgb = parseColor(fill);
  if (rgb === null) return fill;
  const luminance = luminanceOf(rgb);
  if (luminance <= 0.18) return fill;
  const factor = 0.16 + luminance * 0.1;
  return toHex({ r: rgb.r * factor, g: rgb.g * factor, b: rgb.b * factor });
}

function paperColor(color) {
  return paperColorFor(color, currentDarkPaper());
}

function paperFill(fill) {
  return paperFillFor(fill, currentDarkPaper());
}

/** Exported for the regression test: the theme probe parses the same colours. */
export function paperLuminance(rgb) {
  return luminanceOf(rgb);
}

export function paperParseColor(value) {
  return parseColor(value);
}

/** One stylesheet for every instance; ids are prefixed so nothing leaks into the shell. */
function ensureWordEditorStyles() {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ELEMENT_ID) !== null) return;
  const style = document.createElement('style');
  style.id = STYLE_ELEMENT_ID;
  const css = [

    '.dvw-shell { position:relative; display:flex; flex-direction:column; width:100%; height:100%; min-height:0; min-width:0; font:inherit; }',
    // The toolbar is one row that must not wrap (user 2026-11-28: a wrapped row
    // looked broken). Buttons keep their labels, the toolbar scrolls sideways
    // only as a last resort, and secondary controls sit in the right menu.
    // The toolbar scrolls sideways when the panel is narrow, but the zoom
    // reading has to stay reachable: it sits in a docked strip outside the
    // scroller (user 2026-12-01: at 100% the button was clipped by the edge).
    '.dvw-barwrap { display:flex; align-items:center; flex:none; min-width:0;',
    ' border-bottom:1px solid var(--dsw-alias-border-l3,#e3e3e3); }',
    '.dvw-bar { display:flex; align-items:center; gap:4px; padding:5px 0 5px 10px; flex:1 1 auto;',
    ' font-size:12px; min-width:0; overflow-x:auto; scrollbar-width:none; white-space:nowrap; }',
    '.dvw-dock { display:flex; align-items:center; gap:4px; flex:none; min-width:0; max-width:60%;',
    ' padding:5px 10px 5px 0; }',
    '.dvw-bar::-webkit-scrollbar { display:none; }',
    '.dvw-bar > * { flex:none; min-width:0; }',
    '.dvw-bar .dvw-btn, .dvw-bar .dvw-size, .dvw-bar .dvw-msg { flex-shrink:0; }',
    '.dvw-group { display:inline-flex; align-items:center; gap:4px; flex:none; }',
    '.dvw-sep { width:1px; height:16px; background:var(--dsw-alias-border-l3,#e0e0e0); margin:0 5px; flex:none; }',
    '.dvw-btn { display:inline-flex; align-items:center; justify-content:center; height:24px; padding:0 9px;',
    ' font:inherit; font-size:12px; white-space:nowrap; border-radius:5px; cursor:pointer;',
    ' border:1px solid transparent; background:transparent; color:inherit; }',
    '.dvw-btn:hover:not(:disabled) { background:#0000000d; }',
    '.dvw-btn:active:not(:disabled) { background:#00000017; }',
    '.dvw-btn:disabled { opacity:.4; cursor:default; }',
    '.dvw-btn.is-on { color:var(--dsw-alias-state-business-primary,#2563eb); background:#2563eb1a; }',
    '.dvw-btn.is-mark { width:25px; padding:0; font-weight:700; font-size:13px; }',
    '.dvw-btn.is-mark.is-italic { font-style:italic; }',
    '.dvw-btn.is-mark.is-underline { text-decoration:underline; }',
    '.dvw-btn.is-mark.is-strike { text-decoration:line-through; }',
    // Font and size sit side by side as two compact dropdowns; both keep the
    // panel's own chrome (transparent until hovered) so the row reads as one
    // strip instead of a pile of controls.
    '.dvw-font, .dvw-size { height:24px; padding:0 4px; font:inherit; font-size:12px; border-radius:5px;',
    ' color:inherit; border:1px solid transparent; background:transparent; cursor:pointer; }',
    '.dvw-font { width:104px; }',
    '.dvw-size { width:62px; }',
    '.dvw-font:hover:not(:disabled), .dvw-size:hover:not(:disabled) { background:#0000000d; }',
    '.dvw-font:disabled, .dvw-size:disabled { opacity:.4; cursor:default; }',
    '.dvw-highlight-glyph { display:inline-block; min-width:15px; padding:0 2px; border-radius:3px;',
    ' font-weight:600; text-align:center; box-shadow:inset 0 -3px 0 #00000024; }',
    // Colour is one button showing the current colour that opens a small panel: the
    // row of eight inline swatches ate a third of the toolbar and forced it to wrap
    // (user 2026-11-27, asked for a compact single-row toolbar).
    '.dvw-pop { position:relative; display:inline-flex; }',
    '.dvw-color-letter { font-weight:700; line-height:1; border-bottom:3px solid #000; padding-bottom:1px; }',
    '.dvw-panel { position:absolute; top:26px; left:0; z-index:20; display:flex; flex-wrap:wrap; gap:4px;',
    ' width:132px; padding:6px; border-radius:8px; background:var(--dsw-alias-bg-base,#fff);',
    ' box-shadow:0 4px 16px #00000029, 0 0 0 1px #00000012; }',
    '.dvw-swatch { width:14px; height:14px; padding:0; border-radius:3px; cursor:pointer; border:1px solid #0000001f; }',
    '.dvw-swatch.is-on { box-shadow:0 0 0 2px #2563eb66; }',
    '.dvw-msg { margin-left:auto; min-width:0; max-width:260px; padding-left:10px; font-size:11px;',
    ' color:var(--dsw-alias-label-tertiary,#8a8f98); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }',
    '.dvw-banner { flex:none; padding:6px 10px; font-size:12px; background:#fff6e5; color:#8a5a00;',
    ' border-bottom:1px solid #f0d9a8; }',
    '.dvw-banner.is-error { background:#fdecec; color:#9b1c1c; border-bottom-color:#f3c2c2; }',
    // The scroller is a column flexbox so its single child is centred by the
    // flex algorithm, which positions the child using its painted size. With a
    // plain block, `margin:0 auto` measured the *unzoomed* width (794px) against
    // a 718px box, found no free space, gave up — and the page sat left of centre
    // with a wide strip on the right (user 2026-11-29 「没居中，两边间距不一样」).
    // `safe` keeps an over-wide page reachable while the first fit is computed.
    '.dvw-scroll { flex:1; min-height:0; display:flex; flex-direction:column; align-items:safe center;',
    ' background:var(--dsw-alias-bg-layer-2,#e9ecf1);',
    ' overflow-y:scroll; overflow-x:auto; scrollbar-gutter:stable; padding:14px 16px 24px; }',
    // Zoom is a CSS custom property on the scroller, set imperatively by JS —
    // it is NOT React state driving layout. Every scaled box derives its size
    // from the same variable via calc(), so a zoom change mutates two style
    // attributes instead of re-rendering (and re-laying-out) the whole
    // document tree. Nothing that merely hovers or streams text can move it.
    // Layout `zoom`, not `transform:scale`. A transform makes the browser
    // rasterise the whole sheet — often 900 x 7000 px — into one composited
    // layer and re-scale that raster on every hover/selection repaint, which is
    // what flashed while pointing at a paragraph or a table cell. `zoom` is a
    // layout-level scale: text stays crisp, repaints stay local to the edited
    // element, and the sheet still derives its size from the same variable.
    '.dvw-fit { flex:none; width:max-content; }',
    '.dvw-sheet { display:flex; flex-direction:column; align-items:flex-start; gap:14px; width:max-content; }',
    '.dvw-page { flex:none; background:#fff; border-radius:2px;',
    ' box-shadow:0 1px 2px #00000014, 0 6px 18px #00000012; color:#1f2328; }',
    '.dvw-p { position:relative; outline:none; white-space:pre-wrap; word-break:break-word; border-radius:3px;',
    ' padding:1px 3px; }',
    '.dvw-p:empty::after { content:"\\200b"; }',
    // No hover paint on an editable paragraph: the whole document is one tall
    // sheet inside a scroll container, so recolouring a paragraph on hover can
    // repaint the sheet's layer — that is what read as the page flashing while
    // the pointer moved (user 2026-11-29). Focus paints nothing either: in a
    // table cell the block IS the cell, and the caret repaints it twice a second
    // while it blinks, which read as the cell flashing.
    // (no `:focus` rule: the caret is the only focus cue, as in Word)
    '.dvw-p.is-edited { background:#fff8c5; box-shadow:inset 2px 0 0 #f0b429; }',
    '.dvw-p.is-locked { color:var(--dsw-alias-label-tertiary,#8a8f98); box-shadow:inset 2px 0 0 #d5d9e0; }',
    '.dvw-lock { font-size:10px; color:var(--dsw-alias-label-quaternary,#a4a9b1); background:#00000008;',
    ' border-radius:4px; padding:0 4px; margin-left:6px; cursor:help; user-select:none; }',
    // A locked image paragraph draws its embedded pictures: the bytes stay
    // untouched (the paragraph is not editable), the reader just sees them.
    '.dvw-image { display:block; max-width:100%; height:auto; margin:3pt 0; border-radius:2px; }',
    '.dvw-skip { font-size:11px; color:var(--dsw-alias-label-quaternary,#a4a9b1); padding:2px 3px; }',
    // The cell's editable block used to be stretched with a height:1px table,
    // height:inherit cells and full-height paragraphs. That chain makes a cell's
    // height depend on its own content, so a caret landing in one cell re-laid
    // the table, the sheet's height rippled by a pixel, the size observer fired,
    // the document re-rendered and the table was laid out again — a render loop
    // the user saw as the cell flashing (2026-11-30 「单元格点进去还是闪烁」). A cell
    // is made clickable by focusCell on the row instead, which puts the caret at
    // the end of the cell's text without any percentage height.
    '.dvw-table { border-collapse:collapse; width:100%; table-layout:fixed; margin:2px 0; }',
    '.dvw-td { border:1px solid #c6ccd5; padding:1px 6px; vertical-align:top; }',
    '.dvw-foot { flex:none; padding:4px 10px; font-size:11px;',
    ' color:var(--dsw-alias-label-tertiary,#8a8f98); border-top:1px solid var(--dsw-alias-border-l3,#e3e3e3); }',
    // Marks mirror the PDF flow: an annotated paragraph gets a soft tint and a
    // numbered chip in the margin. The chip is a CSS pseudo-element on purpose —
    // anything inserted into a `contentEditable` paragraph is part of the text and
    // would be picked up by the next save.
    // Only the annotated characters get the highlight (user 2026-11-28: marking
    // a few words lit up the whole paragraph).
    '.dvw-p.is-annotated { box-shadow:inset 2px 0 0 #f0a020; }',
    '.dvw-p .dvw-marked { background:#ffe9a8; box-shadow:0 0 0 1px #f0a02055; border-radius:2px; }',
    '.dvw-p.is-locked .dvw-marked { background:#ffe9a8; }',
    '.dvw-p[data-anno]::after { content:attr(data-anno); position:absolute; left:-18px; top:2px;',
    ' min-width:12px; padding:0 3px; border-radius:7px; background:#f0a020; color:#fff;',
    // `text-indent` is inherited: a hanging/first-line indent on the paragraph
    // would otherwise shift this glyph out of the pill (white on white).
    ' font-size:9px; line-height:13px; text-align:center; text-indent:0; user-select:none; }',
    // The selection bubble floats over the page at the selection, exactly like
    // the PDF annotations. It is positioned against the panel root (see
    // `floatingStyle`) rather than the viewport: an ancestor with a CSS
    // transform would silently re-base `position: fixed`.
    '.dvw-bubble { position:absolute; z-index:30; display:flex; gap:4px; padding:4px; background:var(--dsw-alias-bg-base,#fff); border:1px solid var(--dsw-alias-border-l3,#e3e3e3); border-radius:7px; box-shadow:0 4px 14px #0000001f; }',
    '.dvw-bubble .dvw-btn { height:22px; padding:0 8px; }',
    // The floating draft / list panel (user 2026-11-28: 「样式也要优化，使用体验不好」):
    // compact card with a header chip, a quote chip and a focused textarea.
    '.dvw-anno { position:absolute; top:26px; right:0; z-index:20; display:flex; flex-direction:column; gap:6px;',
    ' width:280px; padding:10px; border-radius:10px; background:var(--dsw-alias-bg-base,#fff); font-size:12px;',
    ' box-shadow:0 8px 24px #0000002b, 0 0 0 1px #00000012; }',
    '.dvw-anno-float { top:0; right:0; }',
    '.dvw-anno.is-float { position:absolute; top:auto; right:auto; z-index:30; }',
    '.dvw-anno-head { display:flex; align-items:center; gap:6px; font-weight:600; padding-right:22px; }',
    // The close control is pinned to the panel's top-right corner and stays a
    // bare icon: the host stylesheet gives bare <button> a visible frame.
    '.dvw-anno-close { position:absolute; top:6px; right:6px; z-index:1; flex:none; width:20px; height:20px; margin:0; padding:0;',
    ' display:inline-flex; align-items:center; justify-content:center; border:0 !important; border-radius:5px;',
    ' background:transparent !important; box-shadow:none; outline:none; appearance:none;',
    ' color:var(--dsw-alias-label-tertiary,#64748b); font-size:15px; line-height:1; cursor:pointer; }',
    '.dvw-anno-close:hover { background:#00000012 !important; color:inherit; }',
    '.dvw-anno-chip { flex:none; border-radius:8px; padding:0 7px; background:#f0a020; color:#fff; font-size:10px; line-height:16px; }',
    '.dvw-anno-chip.is-del { background:#c0392b; }',
    '.dvw-anno-quote { max-height:44px; overflow:auto; padding:4px 6px; border-radius:6px;',
    ' background:#f6f7f9; color:#475569; }',
    '.dvw-anno textarea { width:100%; height:52px; resize:vertical; padding:5px 6px; font:inherit; font-size:12px;',
    ' line-height:1.4; border:1px solid var(--dsw-alias-border-l3,#d5d9e0); border-radius:6px;',
    ' background:transparent; color:inherit; }',
    '.dvw-anno textarea:focus { outline:none; border-color:#2563eb66; box-shadow:0 0 0 2px #2563eb1a; }',
    '.dvw-anno-list { display:flex; flex-direction:column; max-height:200px; overflow:auto; margin:0 -2px; }',
    '.dvw-anno-row { padding:6px 2px; border-top:1px solid var(--dsw-alias-border-l3,#eef0f3);',
    ' display:flex; flex-direction:column; gap:3px; }',
    '.dvw-anno-row.is-sent { opacity:.55; }',
    '.dvw-anno-title { display:flex; align-items:center; gap:6px; font-weight:600; }',
    '.dvw-anno-note { color:var(--dsw-alias-label-tertiary,#64748b); }',
    '.dvw-anno-foot { display:flex; align-items:center; justify-content:flex-end; gap:6px; }',
    '.dvw-anno-foot .dvw-btn { height:22px; padding:0 8px; }',
    // Dark paper: the app is dark, so the sheet cannot stay a white block. Only
    // the sheet and its own chrome change; the toolbar and panels inherit the
    // theme's tokens already.
    '.dvw-shell[data-dvw-theme="dark"] .dvw-page { background:#1c1f24; color:#e6e8ec;',
    ' box-shadow:0 1px 2px #00000066, 0 6px 18px #0000004d; }',
    '.dvw-shell[data-dvw-theme="dark"] .dvw-td { border-color:#3b4048; }',
    '.dvw-shell[data-dvw-theme="dark"] .dvw-p.is-edited { background:#3b3320; box-shadow:inset 2px 0 0 #b98b1f; }',
    '.dvw-shell[data-dvw-theme="dark"] .dvw-p.is-locked { box-shadow:inset 2px 0 0 #3b4048; }',
    '.dvw-shell[data-dvw-theme="dark"] .dvw-lock { background:#ffffff14; }',
    '.dvw-shell[data-dvw-theme="dark"] .dvw-banner { background:#3a2f18; color:#f0c063; border-bottom-color:#5a4620; }',
    '.dvw-shell[data-dvw-theme="dark"] .dvw-banner.is-error { background:#3a1f1f; color:#f3a1a1; border-bottom-color:#5c2a2a; }',
    '.dvw-shell[data-dvw-theme="dark"] .dvw-btn:hover:not(:disabled) { background:#ffffff14; }',
    '.dvw-shell[data-dvw-theme="dark"] .dvw-btn:active:not(:disabled) { background:#ffffff1f; }',
    '.dvw-shell[data-dvw-theme="dark"] .dvw-anno-close:hover { background:#ffffff1a !important; }',
    '.dvw-shell[data-dvw-theme="dark"] .dvw-anno-quote { background:#ffffff0f; color:#c2c8d2; }',
  ].join('\n');
  style.textContent = css;
  document.head.appendChild(style);
  // Self-check: a browser drops every rule after a malformed one, so a mismatch
  // here means the shipped stylesheet is broken — log it instead of failing
  // silently (user 2026-11-28 saw half a stylesheet load).
  try {
    const applied = style.sheet !== null ? style.sheet.cssRules.length : -1;
    const expected = css.split('}').filter(part => part.includes('{')).length;
    if (applied >= 0 && applied !== expected) {
      console.warn('[dsh-document-view] word editor stylesheet parsed ' + applied
        + ' rules but shipped ' + expected + '; a rule was dropped. First bytes: '
        + css.slice(0, 200));
    }
  } catch { /* cssRules may be unavailable; never break the editor for a log */ }
}

/** Points to CSS pixels at 96 dpi. */
const pt = value => Math.round(value * 4 / 3 * 100) / 100;

/** Twips (1/1440 inch) to CSS pixels at 96 dpi. */
const twips = value => (Number.isFinite(value) ? value / 15 : 0);

/**
 * Does this browser scale a box with layout `zoom`? Chromium has it since 128,
 * which also means it reserves the SCALED space in the scroller — the fit needs
 * no second copy of the measurement. Browsers without it get an explicit pixel
 * size plus a transform on the sheet instead.
 */
const SUPPORTS_LAYOUT_ZOOM = typeof CSS === 'object' && CSS !== null
  && typeof CSS.supports === 'function' && CSS.supports('zoom', '0.5');

const cloneSegment = segment => ({
  text: segment.text,
  source: segment.source,
  format: segment.format,
  overrides: { ...segment.overrides },
});

const sameOverrides = (left, right) => {
  const a = Object.keys(left);
  const b = Object.keys(right);
  if (a.length !== b.length) return false;
  for (const key of a) if (left[key] !== right[key]) return false;
  return true;
};

/**
 * Merge neighbouring segments that say exactly the same thing.
 * @param segments - segment list, in paragraph order.
 */
export function mergeSegments(segments) {
  const output = [];
  for (const segment of segments) {
    if (segment.text === '') continue;
    const last = output[output.length - 1];
    if (last !== undefined && last.source === segment.source
      && sameOverrides(last.overrides, segment.overrides)
      && JSON.stringify(last.format ?? {}) === JSON.stringify(segment.format ?? {})) {
      last.text += segment.text;
      continue;
    }
    output.push(cloneSegment(segment));
  }
  return output;
}

/**
 * Apply character properties to a character range of one paragraph.
 *
 * Segments are split at the range edges, the patch is merged into the covered
 * parts, and neighbours that end up identical are merged back. A collapsed range
 * (a plain caret) patches the segment the caret sits in, which is what "click
 * into a word and press bold" should mean.
 * @param segments - the paragraph's segments.
 * @param start - selection start, as a character offset in the paragraph.
 * @param end - selection end, as a character offset in the paragraph.
 * @param patch - `{ bold?, italic?, underline?, strike?, size?, color?, highlight? }`.
 */
export function patchSegments(segments, start, end, patch) {
  const from = Math.max(0, Math.min(start, end));
  const to = Math.max(start, end);
  const output = [];
  let cursor = 0;
  let collapsedTarget = -1;
  if (from === to) {
    // A collapsed caret has no text of its own: it formats the run the caret sits
    // in, and at a run boundary that means the run starting there (the next
    // character), the same way Word applies the caret's format.
    segments.forEach((segment, index) => {
      if (cursor <= from) collapsedTarget = index;
      cursor += segment.text.length;
    });
  }
  cursor = 0;
  segments.forEach((segment, index) => {
    const segmentStart = cursor;
    const segmentEnd = cursor + segment.text.length;
    cursor = segmentEnd;
    if (from === to) {
      if (index === collapsedTarget) {
        output.push({ ...cloneSegment(segment), overrides: { ...segment.overrides, ...patch } });
      } else {
        output.push(cloneSegment(segment));
      }
      return;
    }
    const overlaps = segmentStart < to && segmentEnd > from;
    if (!overlaps) {
      output.push(cloneSegment(segment));
      return;
    }
    const localStart = Math.max(0, from - segmentStart);
    const localEnd = Math.min(segment.text.length, to - segmentStart);
    if (localStart > 0) output.push({ ...cloneSegment(segment), text: segment.text.slice(0, localStart) });
    output.push({
      ...cloneSegment(segment),
      text: segment.text.slice(localStart, localEnd),
      overrides: { ...segment.overrides, ...patch },
    });
    if (localEnd < segment.text.length) {
      output.push({ ...cloneSegment(segment), text: segment.text.slice(localEnd) });
    }
  });
  return mergeSegments(output);
}

/**
 * Delete a character range (or one character to the left/right of the caret)
 * from a paragraph's segments.
 *
 * Used by Backspace/Delete: instead of letting the browser rewrite the editable
 * DOM and then guessing where the caret went (it reports offset 0 against the
 * paragraph element the moment a span goes empty, which used to teleport the
 * caret to the start of the paragraph), the deletion happens in the model and
 * the caret is placed by exact offset afterwards.
 * @param segments - the paragraph's segments.
 * @param start - caret/selection start, as a character offset.
 * @param end - caret/selection end, as a character offset.
 * @param direction - 'backspace' deletes towards the left, 'delete' towards the right.
 * @returns `{ segments, caret }` — the new segments and the caret offset after the edit.
 */
export function deleteText(segments, start, end, direction) {
  const from = Math.max(0, Math.min(start, end));
  const to = Math.max(start, end);
  const whole = segments.reduce((length, segment) => length + segment.text.length, 0);
  let rangeStart = from;
  let rangeEnd = to;
  if (from === to) {
    if (direction === 'delete') {
      rangeStart = Math.min(from, whole);
      rangeEnd = Math.min(from + 1, whole);
    } else {
      rangeStart = Math.max(0, from - 1);
      rangeEnd = Math.min(from, whole);
    }
  }
  const output = [];
  let cursor = 0;
  for (const segment of segments) {
    const segmentStart = cursor;
    const segmentEnd = cursor + segment.text.length;
    cursor = segmentEnd;
    if (rangeEnd <= segmentStart || rangeStart >= segmentEnd) {
      output.push(cloneSegment(segment));
      continue;
    }
    const localStart = Math.max(0, rangeStart - segmentStart);
    const localEnd = Math.min(segment.text.length, rangeEnd - segmentStart);
    const head = segment.text.slice(0, localStart);
    const tail = segment.text.slice(localEnd);
    if (head !== '') output.push({ ...cloneSegment(segment), text: head });
    if (tail !== '') output.push({ ...cloneSegment(segment), text: tail });
  }
  return { segments: mergeSegments(output), caret: rangeStart };
}

/**
 * Insert plain text over a character range of one paragraph.
 *
 * Used by paste: the text lands in the segment under the caret and keeps that
 * run's own `w:rPr`, so pasting inside a heading does not strip the heading's
 * character formatting.
 * @param segments - the paragraph's segments.
 * @param start - range start, as a character offset.
 * @param end - range end, as a character offset.
 * @param text - the pasted plain text.
 */
export function insertText(segments, start, end, text) {
  const from = Math.max(0, Math.min(start, end));
  const to = Math.max(start, end);
  const output = [];
  let cursor = 0;
  let inserted = false;
  for (const segment of segments) {
    const segmentStart = cursor;
    const segmentEnd = cursor + segment.text.length;
    cursor = segmentEnd;
    if (to < segmentStart || from > segmentEnd || (from === to && (from < segmentStart || from > segmentEnd))) {
      output.push(cloneSegment(segment));
      continue;
    }
    const localStart = Math.max(0, from - segmentStart);
    const localEnd = Math.min(segment.text.length, to - segmentStart);
    const head = segment.text.slice(0, localStart);
    const tail = segment.text.slice(localEnd);
    if (head !== '') output.push({ ...cloneSegment(segment), text: head });
    if (!inserted) {
      output.push({ ...cloneSegment(segment), text });
      inserted = true;
    }
    if (tail !== '') output.push({ ...cloneSegment(segment), text: tail });
  }
  if (!inserted) {
    const last = segments[segments.length - 1];
    output.push({
      text,
      source: last === undefined ? undefined : last.source,
      format: last === undefined ? {} : last.format,
      overrides: last === undefined ? {} : { ...last.overrides },
    });
  }
  return mergeSegments(output);
}

/**
 * The segments a paragraph starts life with: one per text run.
 * @param paragraph - a paragraph from the scanner.
 */
export function segmentsOfParagraph(paragraph) {
  return mergeSegments((paragraph.segments ?? []).map((segment, index) => ({
    text: segment.text,
    source: index,
    format: segment.format ?? {},
    overrides: {},
  })));
}

/** The runs payload a save sends for one paragraph. */
export function runsFromSegments(segments) {
  return segments.map(segment => {
    const run = { text: segment.text, source: segment.source };
    if (segment.overrides !== undefined && Object.keys(segment.overrides).length > 0) {
      run.overrides = { ...segment.overrides };
    }
    return run;
  });
}

/** True when nothing about this paragraph differs from what is on disk. */
export function sameSegments(baseline, segments) {
  if (baseline.length !== segments.length) return false;
  for (let index = 0; index < baseline.length; index += 1) {
    if (baseline[index].text !== segments[index].text) return false;
    if (baseline[index].source !== segments[index].source) return false;
    if (Object.keys(segments[index].overrides).length > 0) return false;
  }
  return true;
}

/** Character offset of a DOM position inside one paragraph element. */
/**
 * Where a floating panel goes for a selection box. Coordinates are relative to
 * the panel root (`anchor` = its bounding box) and the box is clamped inside it:
 * `position: fixed` would be re-based by any transformed ancestor, and the page
 * itself is scaled, so viewport coordinates are not safe here.
 */
function floatingStyle(rect, width, height, anchor) {
  if (rect === undefined) return { top: 0, left: 0 };
  const width_ = anchor === undefined ? 0 : anchor.width;
  const height_ = anchor === undefined ? 0 : anchor.height;
  const boxLeft = anchor === undefined ? 0 : anchor.left;
  const boxTop = anchor === undefined ? 0 : anchor.top;
  const left = Math.min(Math.max(8, rect.left - boxLeft), Math.max(8, width_ - width - 8));
  const top = Math.min(Math.max(8, rect.bottom - boxTop + 6), Math.max(8, height_ - height - 8));
  return { top: Math.round(top), left: Math.round(left) };
}

function textOffset(root, node, offset) {
  let total = 0;
  let value;
  let found = false;
  const visit = element => {
    if (found) return;
    if (element.nodeType === 3) {
      if (element === node) { value = total + offset; found = true; return; }
      total += element.nodeValue.length;
      return;
    }
    if (element === node) {
      for (let index = 0; index < offset && index < element.childNodes.length; index += 1) {
        total += element.childNodes[index].textContent.length;
      }
      value = total;
      found = true;
      return;
    }
    for (const child of element.childNodes) visit(child);
  };
  visit(root);
  return found ? value : undefined;
}

/** Put the caret (or a selection) back at character offsets inside one paragraph. */
function placeCaret(root, start, end) {
  if (typeof window === 'undefined' || window.getSelection === undefined) return;
  const selection = window.getSelection();
  if (selection === null) return;
  const range = document.createRange();
  let total = 0;
  let startNode;
  let startOffset;
  let endNode;
  let endOffset;
  const visit = element => {
    for (const child of element.childNodes) {
      if (child.nodeType === 3) {
        const length = child.nodeValue.length;
        if (startNode === undefined && start <= total + length) {
          startNode = child;
          startOffset = Math.max(0, start - total);
        }
        if (endNode === undefined && end <= total + length) {
          endNode = child;
          endOffset = Math.max(0, end - total);
        }
        total += length;
      } else if (child.nodeType === 1) {
        visit(child);
      }
    }
  };
  visit(root);
  if (startNode === undefined) {
    range.selectNodeContents(root);
    range.collapse(false);
  } else {
    range.setStart(startNode, startOffset);
    range.setEnd(endNode ?? startNode, endOffset ?? startOffset);
  }
  selection.removeAllRanges();
  selection.addRange(range);
}

/** Read a paragraph element back into segments, keeping each piece's origin. */
/** True when the rendered spans are exactly one span per segment, in order. */
export function domMirrorsSegments(spans, segments) {
  if (spans.length !== segments.length) return false;
  for (let index = 0; index < spans.length; index += 1) {
    if (spans[index].textContent !== segments[index].text) return false;
  }
  return true;
}

function readSegments(node, previous) {
  const output = [];
  let inherit = previous.length > 0 ? previous[0] : { source: undefined, format: {}, overrides: {} };
  const push = (text, base) => {
    if (text === '') return;
    const last = output[output.length - 1];
    if (last !== undefined && last.source === base.source && sameOverrides(last.overrides, base.overrides)) {
      last.text += text;
      return;
    }
    output.push({ text, source: base.source, format: base.format, overrides: { ...base.overrides } });
  };
  for (const child of node.childNodes) {
    if (child.nodeType === 3) {
      push(child.nodeValue ?? '', inherit);
      continue;
    }
    if (child.nodeType !== 1) continue;
    if (child.tagName === 'BR') continue;
    const marked = child.getAttribute('data-seg');
    if (marked !== null && previous[Number(marked)] !== undefined) {
      inherit = previous[Number(marked)];
      push(child.textContent ?? '', inherit);
      continue;
    }
    push(child.textContent ?? '', inherit);
  }
  return output;
}

/**
 * Build the document body component from the host's React copy.
 *
 * The panel draws the document as a page: paragraph text is edited in place, in
 * the size/weight/colour the package declares, with tables rebuilt as tables and
 * paragraphs the scanner refused shown as locked (with the reason on hover).
 * @param React - the `react` module handed to this bundle.
 * @returns the component registered under {@link DOCX_EDITOR_ID}.
 */
// A live preedit belongs to the native editable, not the draft. Updating the
// model with it lets selection-triggered renders replay transient pinyin.
export function wordInputEvents(composing, commit) {
  return {
    onCompositionStart() { composing.current = true; },
    onInput(event) {
      if (!composing.current && !event.isComposing && !event.nativeEvent?.isComposing) {
        commit(event.currentTarget, false);
      }
    },
    onCompositionEnd(event) {
      composing.current = false;
      commit(event.currentTarget, true);
    },
  };
}

export function createWordEditorBody(React, options) {
  const { useCallback, useEffect, useMemo, useRef, useState } = React;
  const h = React.createElement;
  // Supplied by `installWordEditor`: the sessions service, used only when the
  // reader submits annotations to the conversation. Optional, inject-free.
  const sessionService = options && typeof options.sessionService === 'function' ? options.sessionService : undefined;

  /** Dark paper: the app's scheme decides how the sheet looks, and a flip re-renders. */
  function useDarkPaper() {
    const [dark, setDark] = useState(() => currentDarkPaper());
    useEffect(() => subscribeDarkPaper(setDark), []);
    return dark;
  }

  return function WordEditorBody(props) {
    const { content, resourceAddress } = props;
    // Memoised: parseFileTarget returns a fresh object, and the load effect
    // below depends on it. Without the memo that object is a new identity on
    // every render, so the effect re-ran after every render, bumped `loadId`,
    // which changes every paragraph key and remounts the whole document — a
    // self-feeding loop (measured 2026-11-30 in a real browser: 261,600
    // paragraph remounts in 1.5 s while idle). That loop is the “闪动”, and it
    // is why a caret could not stay in a cell: the node under the pointer was
    // destroyed dozens of times per second.
    const target = useMemo(() => parseFileTarget(resourceAddress), [resourceAddress]);
    const path = target ? target.path : '';
    // In the bundled client the host-route reader is defined earlier in the
    // same factory scope; in isolation (tests) it is absent and the recovery
    // attempt is skipped.
    const hostReader = typeof readBytesFromHost === 'function' ? readBytesFromHost : undefined;
    const bytes = content && content.kind === 'bytes' ? content.data : undefined;
    const oversized = bytes !== undefined && bytes.length > DOCX_MAX_BYTES;

    const [state, setState] = useState({
      status: 'loading', paragraphs: [], blocked: undefined, reason: undefined,
      styles: undefined, defaults: undefined, page: undefined, loadId: 0,
    });
    const [dirty, setDirty] = useState(false);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');
    const [showLocked, setShowLocked] = useState(true);
    const [fitWidth, setFitWidth] = useState(true);
    // The fit value is React state, written straight onto `.dvw-fit` at render
    // time. It used to travel as the `--dvw-zoom` custom property; a value that
    // only exists as a CSS variable can be dropped without a trace, and the page
    // then sits at 100% while the button still shows the last percentage it
    // computed.
    const [zoom, setZoom] = useState(1);
    const [sheetSize, setSheetSize] = useState({ width: 0, height: 0 });
    const [caret, setCaret] = useState(undefined);
    // Read before the styles that use it: `paperColor`/`paperFill` only need the
    // value, this hook exists so a scheme flip re-runs them.
    const darkPaper = useDarkPaper();
    // The colour palette is a popover instead of eight inline swatches: the row of
    // swatches ate a third of the toolbar and made it wrap (user 2026-11-27, comparing
    // one compact row).
    const [palette, setPalette] = useState(false);
    // Highlight opens the same kind of popover as the colour button; the two are
    // mutually exclusive so only one panel is ever on screen.
    const [highlight, setHighlight] = useState(false);
    // Annotations live in the same per-file store the PDF / Markdown layer uses,
    // so a file's marks follow it whichever surface made them.
    const [marks, setMarks] = useState([]);
    const [markPanel, setMarkPanel] = useState(false);
    const [selection, setSelection] = useState(undefined);
    // The live selection range, kept so the floating bubble can follow its box
    // while the page scrolls or the panel is resized.
    const rangeRef = useRef(null);
    // The panel root doubles as the coordinate anchor for the floating bubble.
    const root = useRef(null);
    const [markDraft, setMarkDraft] = useState(undefined);
    const [submitting, setSubmitting] = useState(false);

    const base = useRef({ bytes: undefined });
    const drafts = useRef(new Map());
    const edited = useRef(new Set());
    // Paragraphs the user deleted whole: an empty paragraph refuses Backspace
    // in the text model (nothing to delete inside it), so the key instead marks
    // the paragraph itself and a save removes its XML block.
    const deleted = useRef(new Set());
    // Undo history: one snapshot per model change, taken BEFORE the change.
    const history = useRef([]);
    // Redo walks forward again: undo moves the popped snapshot here, and any
    // new edit clears it (standard undo/redo semantics).
    const redoStack = useRef([]);
    const dirtyRef = useRef(false);
    const scroll = useRef(null);
    const sheet = useRef(null);
    const editedBadge = useRef(null);
    const caretRef = useRef(undefined);
    const lastCaret = useRef(undefined);
    const pendingCaret = useRef(undefined);
    const composing = useRef(false);
    const bookRef = useRef(null);

    const wordBook = useCallback(() => {
      if (bookRef.current === null) {
        let storage;
        try { storage = window.localStorage; } catch { /* private mode: marks stay in memory only */ }
        bookRef.current = annotationBook(storage);
      }
      return bookRef.current;
    }, []);

    const refreshMarks = useCallback(() => {
      setMarks(path === '' ? [] : wordBook().items(path));
    }, [path, wordBook]);

    // The marks entry lives in the tab header (top-right), rendered by the
    // collaboration layer for consistency with the PDF flow (user 2026-11-28):
    // this component only keeps the panel; the header button talks to us via
    // a DOM event addressed to this editor root, not to the whole session.
    useEffect(() => {
      const editor = root.current;
      if (!editor) return;
      const onToggle = () => {
        setMarkPanel(value => !value);
        refreshMarks();
      };
      editor.addEventListener('dsh-document-view:toggle-marks', onToggle);
      return () => editor.removeEventListener('dsh-document-view:toggle-marks', onToggle);
    });
    useEffect(() => {
      const broadcast = value => window.dispatchEvent(new CustomEvent('dsh-document-view:marks', { detail: { count: value } }));
      broadcast(marks.length);
      return () => broadcast(0);
    }, [marks.length]);

    useEffect(() => { refreshMarks(); }, [refreshMarks, state.loadId]);

    useEffect(() => {
      ensureWordEditorStyles();
    }, []);

    // Open the package whenever a new buffer arrives. A reload of the same file
    // replaces the page only when nothing is unsaved; an edit in progress is
    // never thrown away by a background refresh.
    useEffect(() => {
      if (bytes === undefined || oversized) {
        setState(current => ({ ...current, status: oversized ? 'oversized' : 'loading', paragraphs: [] }));
        return undefined;
      }
      if (dirtyRef.current) return undefined;
      // Same buffer as the one already on screen: nothing new to read. Guards
      // against a host that hands over an equal-but-not-identical prop on every
      // render, which would otherwise re-parse and remount the document.
      if (base.current !== undefined && base.current.bytes === bytes) return undefined;
      let cancelled = false;
      // One self-recovery attempt: when the pushed bytes cannot be parsed (the
      // file was rewritten badly while the panel was open), fetch the disk
      // state through the plugin's own read route once — a follow-up good
      // write then arrives without the user closing and reopening the panel.
      const attempt = (input, retried) => readDocx(input)
        .then(document => {
          if (cancelled) return;
          drafts.current = new Map();
          edited.current = new Set();
          deleted.current = new Set();
          dirtyRef.current = false;
          setDirty(false);
          setMessage('');
          base.current = { bytes: input };
          setState(current => ({
            status: 'ready',
            paragraphs: document.paragraphs,
            blocked: document.blocked,
            reason: undefined,
            styles: document.styles,
            defaults: document.defaults,
            theme: document.theme,
            page: document.page,
            loadId: current.loadId + 1,
          }));
        })
        .catch(error => {
          if (cancelled) return;
          if (!retried && target !== undefined && hostReader !== undefined) {
            hostReader({ sessionId: target.sessionId, path: target.path })
              .then(fresh => {
                if (cancelled) return;
                if (fresh !== undefined && fresh.length !== input.length) {
                  attempt(fresh, true);
                  return;
                }
                setState(current => ({
                  ...current,
                  status: 'error',
                  paragraphs: [],
                  reason: error && error.message ? error.message : String(error),
                }));
              })
              .catch(() => {
                if (cancelled) return;
                setState(current => ({
                  ...current,
                  status: 'error',
                  paragraphs: [],
                  reason: error && error.message ? error.message : String(error),
                }));
              });
            return;
          }
          setState(current => ({
            ...current,
            status: 'error',
            paragraphs: [],
            reason: error && error.message ? error.message : String(error),
          }));
        });
      attempt(bytes, false);
      return () => { cancelled = true; };
    }, [bytes, oversized, target]);

    const paragraphs = state.paragraphs;
    const page = state.page ?? {
      widthTwips: 11906, heightTwips: 16838,
      marginTop: 1440, marginRight: 1440, marginBottom: 1440, marginLeft: 1440,
    };
    const pageWidth = twips(page.landscape ? page.heightTwips : page.widthTwips);
    const editableCount = paragraphs.filter(paragraph => paragraph.editable).length;

    // Measure the sheet as laid out (no transform in play), then scale it into
    // the panel: the sheet keeps the document's own line breaks, the `.dvw-fit`
    // wrapper carries the zoom, and a panel resize is picked up by the
    // observers instead of by a page-width guess.
    useEffect(() => {
      const node = sheet.current;
      if (node === null) return undefined;
      const measure = () => {
        const width = node.offsetWidth;
        const height = node.offsetHeight;
        // The fit only needs the width; the height only moves the transform
        // fallback wrapper. A caret landing in a table cell ripples the height by
        // a pixel or two, and feeding that back re-rendered the document and
        // re-laid the table (the loop behind 「单元格点进去还是闪烁」). A real content
        // change moves the height by at least a line, so ignore the ripple.
        setSheetSize(current => {
          if (current.width === width && Math.abs(current.height - height) <= 24) return current;
          return { width, height };
        });
      };
      measure();
      if (typeof ResizeObserver === 'function') {
        const observer = new ResizeObserver(measure);
        observer.observe(node);
        return () => observer.disconnect();
      }
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }, [state.status, state.loadId, showLocked, path]);

    useEffect(() => {
      // One state write per settled zoom step, never per frame: the 1%
      // quantisation, the 2% dead band and the 120ms quiet window below are what
      // keep zoom off the frame path.
      const node = scroll.current;
      if (node === null) return undefined;
      let applied = NaN;
      const apply = next => {
        if (next === applied) return;
        applied = next;
        setZoom(next);
      };
      if (!fitWidth) { apply(1); return undefined; }
      let frame = 0;
      let settle = 0;
      let settledOnce = false;
      const compute = () => {
        // Leave a strip of desk on each side so the paper's edge stays
        // visible; a sheet that exactly fills the panel reads as a white band.
        const available = node.clientWidth - 32 - 24;
        if (available <= 0 || sheetSize.width <= 0) return;
        // Fit-to-width means BOTH directions: a wide panel zooms the paper up
        // (user 2026-11-29: capping at 100% made the automatic fit look dead).
        const next = Math.min(2, Math.max(0.3, Math.round(available / sheetSize.width * 100) / 100));
        // Quantise to 1% steps with a 2% dead band: sub-pixel layout drift
        // (font metrics settling, scrollbar edges) cannot flip the value back
        // and forth — that feedback loop used to flicker the page at high
        // frequency.
        if (!Number.isNaN(applied) && Math.abs(next - applied) < 0.02) return;
        apply(next);
      };
      // Debounce into a quiet window: while a panel resize ANIMATION is
      // streaming (every frame fires the observer), each intermediate zoom
      // re-lays-out the whole document — that rendered as sustained flicker.
      // Apply immediately only for the first event (initial layout, user
      // toggled fit mode); every following burst waits for the size to stop
      // changing for a moment, then lands the zoom exactly once.
      const update = () => {
        if (settle !== 0) clearTimeout(settle);
        settle = setTimeout(() => {
          settledOnce = true;
          compute();
        }, 120);
        if (!settledOnce && frame === 0) {
          frame = requestAnimationFrame(() => { frame = 0; settledOnce = true; compute(); });
        }
      };
      update();
      if (typeof ResizeObserver === 'function') {
        const observer = new ResizeObserver(update);
        observer.observe(node);
        return () => {
          observer.disconnect();
          if (frame !== 0) cancelAnimationFrame(frame);
          if (settle !== 0) clearTimeout(settle);
        };
      }
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }, [fitWidth, sheetSize.width, state.status, state.loadId]);

    /** The resolved look of one segment, with the user's overrides on top. */
    const runOf = useCallback((paragraph, segment) => {
      const resolved = resolveFormat(state.styles, state.defaults, { ...paragraph.format, run: segment.format });
      return { ...(resolved.run ?? {}), ...segment.overrides };
    }, [state.defaults, state.styles]);

    /** The look of one paragraph block (spacing, alignment, indents). */
    const formatOf = useCallback(paragraph => {
      const resolved = resolveFormat(state.styles, state.defaults, paragraph.format);
      const run = resolved.run ?? {};
      const decorations = [];
      if (run.underline) decorations.push('underline');
      if (run.strike) decorations.push('line-through');
      const before = twips(resolved.spacingBefore ?? 0);
      const after = twips(resolved.spacingAfter ?? 0);
      const style = {
        fontSize: pt(run.size ?? 11),
        fontWeight: run.bold ? 600 : 400,
        fontStyle: run.italic ? 'italic' : 'normal',
        textDecoration: decorations.length > 0 ? decorations.join(' ') : 'none',
        textAlign: ALIGNMENTS[resolved.align] ?? 'left',
        // Only Word's own numbers: `w:spacing/@w:before|@w:after` (twips) and
        // `@w:line` (single-spacing multiple, 240 = single). Inventing a fallback
        // gap made every paragraph — and every table cell — taller than Word
        // renders it (user 2026-11-27: 「word内容的排版读取展示」差距还是蛮大的);
        // a document that specifies no spacing really is glued together.
        marginTop: before,
        marginBottom: after,
        lineHeight: Number.isFinite(resolved.lineHeight) ? resolved.lineHeight : 1.15,
      };
      if (run.color !== undefined) style.color = paperColor(run.color);
      if (run.font !== undefined) style.fontFamily = '"' + String(run.font).replace(/"/g, '') + '", inherit';
      if (run.highlight !== undefined && HIGHLIGHT_COLORS[run.highlight] !== undefined) {
        style.backgroundColor = HIGHLIGHT_COLORS[run.highlight];
        if (darkPaper === true) style.color = HIGHLIGHT_INK;
      }
      if (Number.isFinite(resolved.indentLeft)) style.marginLeft = twips(resolved.indentLeft);
      if (Number.isFinite(resolved.indentFirstLine)) style.textIndent = twips(resolved.indentFirstLine);
      if (Number.isFinite(resolved.numberingLevel) || resolved.numbering === true) style.paddingLeft = 4;
      return style;
    }, [darkPaper, state.defaults, state.styles]);

    /** The inline look of one segment. */
    const segmentStyle = useCallback((paragraph, segment) => {
      const run = runOf(paragraph, segment);
      const decorations = [];
      if (run.underline) decorations.push('underline');
      if (run.strike) decorations.push('line-through');
      const style = {
        fontWeight: run.bold ? 600 : 400,
        fontStyle: run.italic ? 'italic' : 'normal',
        textDecoration: decorations.length > 0 ? decorations.join(' ') : 'none',
      };
      if (run.size !== undefined) style.fontSize = pt(run.size);
      if (run.color !== undefined) style.color = paperColor(run.color);
      if (run.font !== undefined) style.fontFamily = '"' + String(run.font).replace(/"/g, '') + '", inherit';
      if (run.highlight !== undefined && HIGHLIGHT_COLORS[run.highlight] !== undefined) {
        style.backgroundColor = HIGHLIGHT_COLORS[run.highlight];
        if (darkPaper === true) style.color = HIGHLIGHT_INK;
      }
      return style;
    }, [runOf, darkPaper]);

    /** The draft for one paragraph: what the page shows and what a save writes. */
    const draftOf = useCallback((paragraph, index) => {
      let draft = drafts.current.get(index);
      if (draft === undefined) {
        draft = { segments: segmentsOfParagraph(paragraph), version: 0 };
        drafts.current.set(index, draft);
      }
      return draft;
    }, []);

    const refreshBadge = useCallback(() => {
      const changedCount = edited.current.size + deleted.current.size;
      if (editedBadge.current !== null) {
        editedBadge.current.textContent = changedCount > 0
          ? changedCount + ' 处改动未保存' : '未改动';
      }
      const nextDirty = changedCount > 0;
      if (nextDirty !== dirtyRef.current) {
        dirtyRef.current = nextDirty;
        setDirty(nextDirty);
      }
    }, []);

    const markEdited = useCallback((paragraph, index, segments) => {
      const baseline = segmentsOfParagraph(paragraph);
      const node = scroll.current === null ? null : scroll.current.querySelector('[data-dvw-index="' + index + '"]');
      if (sameSegments(baseline, segments)) {
        edited.current.delete(index);
        if (node !== null) node.classList.remove('is-edited');
      } else {
        edited.current.add(index);
        if (node !== null) node.classList.add('is-edited');
      }
      refreshBadge();
    }, [refreshBadge]);

    /**
     * Read the paragraph back into the model and hand the DOM back to React when
     * it no longer mirrors the model.
     *
     * The browser rewrites those spans on its own while typing: a span that went
     * empty disappears, two neighbours get merged, one gets split. Leaving the DOM
     * alone after such a change would leave every `data-seg` pointing at the wrong
     * segment — the caret looks like it jumps on the next Backspace and a save
     * would move text between runs. So compare, and re-render when they disagree.
     */
    const reconcile = useCallback((node, paragraph, index, force) => {
      const draft = draftOf(paragraph, index);
      const selection = window.getSelection();
      const anchor = selection !== null && selection.anchorNode !== null && node.contains(selection.anchorNode)
        ? textOffset(node, selection.anchorNode, selection.anchorOffset)
        : undefined;
      const next = readSegments(node, draft.segments);
      draft.segments = next;
      markEdited(paragraph, index, next);
      if (!force && domMirrorsSegments(node.querySelectorAll('[data-seg]'), next)) return;
      draft.version += 1;
      if (anchor !== undefined) pendingCaret.current = { index, start: anchor, end: anchor, collapsed: true };
      setState(current => ({ ...current, paragraphs: current.paragraphs.slice() }));
    }, [draftOf, markEdited]);

    /** Track where the caret is, so the toolbar can show and change the format. */
    useEffect(() => {
      if (state.status !== 'ready') return undefined;
      // Clicking a cell walks the selection through the <td> before it lands in
      // the paragraph, so the same "outside the document" state fires several
      // times per click. Re-rendering on each of those (the whole document tree)
      // is what made a click feel like a flash.
      const clearCaret = () => {
        if (caretRef.current === undefined) return;
        caretRef.current = undefined;
        lastCaret.current = undefined;
        setCaret(undefined);
      };
      const onSelectionChange = () => {
        const node = scroll.current;
        if (node === null) return undefined;
        const selection = window.getSelection();
        if (selection === null || selection.rangeCount === 0) { clearCaret(); return undefined; }
        const range = selection.getRangeAt(0);
        let element = range.startContainer;
        while (element !== null && element.nodeType !== 1) element = element.parentNode;
        const host = element === null ? null : element.closest('.dvw-p[data-dvw-index]');
        if (host === null || !node.contains(host)) { clearCaret(); return undefined; }
        const index = Number(host.getAttribute('data-dvw-index'));
        const start = textOffset(host, range.startContainer, range.startOffset);
        const end = textOffset(host, range.endContainer, range.endOffset);
        if (start === undefined || end === undefined) { clearCaret(); return undefined; }
        const paragraph = paragraphs[index];
        if (paragraph === undefined) { clearCaret(); return undefined; }
        const draft = draftOf(paragraph, index);
        const info = { index, start, end, run: runOf(paragraph, segmentAt(draft.segments, start, end)) };
        caretRef.current = info;
        // Re-render only when something the toolbar reads actually changed —
        // every selectionchange used to rebuild the whole document tree, which
        // made clicking around visibly stutter on long documents.
        const previous = lastCaret.current;
        if (previous === undefined || previous.index !== info.index || previous.start !== info.start
          || previous.end !== info.end || previous.run?.bold !== info.run?.bold || previous.run?.italic !== info.run?.italic
          || previous.run?.underline !== info.run?.underline || previous.run?.strike !== info.run?.strike
          || previous.run?.color !== info.run?.color || previous.run?.size !== info.run?.size) {
          lastCaret.current = info;
          setCaret(info);
        } else {
          lastCaret.current = info;
        }
      };
      document.addEventListener('selectionchange', onSelectionChange);
      return () => document.removeEventListener('selectionchange', onSelectionChange);
    }, [draftOf, paragraphs, runOf, state.status]);

    // After the model changed, put the caret back where the user had it: the
    // paragraph is re-created (new key) so React owns its children again.
    useEffect(() => {
      const pending = pendingCaret.current;
      if (pending === undefined) return;
      pendingCaret.current = undefined;
      const node = scroll.current;
      if (node === null) return;
      const host = node.querySelector('.dvw-p[data-dvw-index="' + pending.index + '"]');
      if (host === null) return;
      host.focus();
      if (pending.collapsed) {
        placeCaret(host, pending.end, pending.end);
      } else {
        placeCaret(host, pending.start, pending.end);
      }
    });

    /** Apply one patch to the current selection (or to the current segment). */
    const applyPatch = useCallback(patch => {
      const info = caretRef.current;
      if (info === undefined || !target) {
        setMessage('先把光标放到要改的文字里');
        return;
      }
      const paragraph = paragraphs[info.index];
      if (paragraph === undefined) return;
      const draft = draftOf(paragraph, info.index);
      const next = patchSegments(draft.segments, info.start, info.end, patch);
      if (JSON.stringify(next) === JSON.stringify(draft.segments)) return;
      pushHistory();
      draft.segments = next;
      draft.version += 1;
      pendingCaret.current = info.start === info.end
        ? { index: info.index, start: info.start, end: info.start, collapsed: true }
        : { index: info.index, start: info.start, end: info.end, collapsed: false };
      markEdited(paragraph, info.index, next);
      setState(current => ({ ...current, paragraphs: current.paragraphs.slice() }));
    }, [draftOf, markEdited, paragraphs, target]);

    const toggle = useCallback((key, current) => {
      applyPatch({ [key]: !current });
    }, [applyPatch]);

    /** Snapshot the model before a change; undo walks this stack back. */
    const pushHistory = useCallback(() => {
      const snapshot = { drafts: new Map(), edited: new Set(edited.current), deleted: new Set(deleted.current), caret: caretRef.current };
      for (const [index, draft] of drafts.current) {
        snapshot.drafts.set(index, { segments: draft.segments.map(segment => ({ ...segment })), version: draft.version });
      }
      history.current.push(snapshot);
      if (history.current.length > 100) history.current.shift();
      redoStack.current = [];
    }, []);

    const undo = useCallback(() => {
      const snapshot = history.current.pop();
      if (snapshot === undefined) { setMessage('没有可撤销的操作'); return; }
      drafts.current = snapshot.drafts;
      edited.current = snapshot.edited;
      deleted.current = snapshot.deleted;
      if (snapshot.caret !== undefined && snapshot.caret.index !== undefined) {
        pendingCaret.current = {
          index: snapshot.caret.index,
          start: snapshot.caret.start, end: snapshot.caret.end,
          collapsed: snapshot.caret.start === snapshot.caret.end,
        };
        caretRef.current = snapshot.caret;
      }
      // Same remount path as restore(): a new loadId makes every editable node
      // take its (restored) text again.
      dirtyRef.current = snapshot.edited.size + snapshot.deleted.size > 0;
      setDirty(dirtyRef.current);
      refreshBadge();
      setMessage('已撤销');
      setState(current => ({ ...current, loadId: current.loadId + 1, paragraphs: current.paragraphs.slice() }));
      redoStack.current.push(snapshot);
    }, [refreshBadge]);

    const redo = useCallback(() => {
      const snapshot = redoStack.current.pop();
      if (snapshot === undefined) { setMessage('没有可重做的操作'); return; }
      drafts.current = snapshot.drafts;
      edited.current = snapshot.edited;
      deleted.current = snapshot.deleted;
      if (snapshot.caret !== undefined && snapshot.caret.index !== undefined) {
        pendingCaret.current = {
          index: snapshot.caret.index,
          start: snapshot.caret.start, end: snapshot.caret.end,
          collapsed: snapshot.caret.start === snapshot.caret.end,
        };
        caretRef.current = snapshot.caret;
      }
      dirtyRef.current = snapshot.edited.size + snapshot.deleted.size > 0;
      setDirty(dirtyRef.current);
      refreshBadge();
      setMessage('已重做');
      setState(current => ({ ...current, loadId: current.loadId + 1, paragraphs: current.paragraphs.slice() }));
      history.current.push(snapshot);
    }, [refreshBadge]);

    const restore = useCallback(() => {
      drafts.current = new Map();
      edited.current = new Set();
      deleted.current = new Set();
      history.current = [];
      redoStack.current = [];
      dirtyRef.current = false;
      setDirty(false);
      setMessage('已还原');
      if (editedBadge.current !== null) editedBadge.current.textContent = '未改动';
      // A new source key forces every editable node to take its text again.
      setState(current => ({ ...current, loadId: current.loadId + 1, paragraphs: current.paragraphs.slice() }));
    }, []);

    const save = useCallback(async () => {
      if (state.status !== 'ready') return;
      // Keep the caret across the reload so Ctrl+S does not drop focus.
      const savedCaret = caretRef.current;

      if (!target) { setMessage('这份文件没有会话，不能保存'); return; }
      if (state.blocked !== undefined) { setMessage('这个文档不保存：' + state.blocked); return; }
      const edits = [];
      for (const index of deleted.current) {
        const paragraph = paragraphs[index];
        if (paragraph === undefined || !paragraph.editable || paragraph.table !== undefined) continue;
        edits.push({ index, delete: true });
      }
      for (const index of edited.current) {
        const paragraph = paragraphs[index];
        const draft = drafts.current.get(index);
        if (paragraph === undefined || draft === undefined) continue;
        if (sameSegments(segmentsOfParagraph(paragraph), draft.segments)) continue;
        edits.push({ index, runs: runsFromSegments(draft.segments) });
      }
      const removed = edits.filter(edit => edit.delete === true).length;
      if (edits.length === 0) { setMessage('没有可写的改动'); return; }
      setBusy(true);
      setMessage('保存中…');
      try {
        const written = await writeDocx({ bytes: base.current.bytes, edits });
        if (!written.changed) {
          setMessage(written.skipped.length > 0
            ? '这些段落不能改写：' + written.skipped.map(entry => entry.reason).join('、')
            : '没有可写的改动');
          return;
        }
        const baseDigest = await bytesDigest(base.current.bytes);
        const result = await saveDocxBytes({
          sessionId: target.sessionId, path: target.path, bytes: written.bytes, baseDigest,
        });
        if (result.conflict) {
          setMessage('文件已被改动，未覆盖');
          return;
        }
        // Re-open what we just wrote: the model then carries the saved runs as
        // its new baseline, so a second save never re-sends the first edit.
        const reloaded = await readDocx(written.bytes);
        base.current = { bytes: written.bytes };
        drafts.current = new Map();
        edited.current = new Set();
        deleted.current = new Set();
        history.current = [];
        redoStack.current = [];
        dirtyRef.current = false;
        setDirty(false);
        if (editedBadge.current !== null) editedBadge.current.textContent = '已保存';
        setState(current => ({
          status: 'ready',
          paragraphs: reloaded.paragraphs,
          blocked: reloaded.blocked,
          reason: undefined,
          styles: reloaded.styles,
          defaults: reloaded.defaults,
          theme: reloaded.theme,
          page: reloaded.page,
          loadId: current.loadId + 1,
        }));
        // Put the caret back where the user was editing: the reload rebuilt
        // every node, so without this Ctrl+S always dropped focus out of the text.
        if (savedCaret !== undefined && savedCaret.index !== undefined) {
          const stillThere = reloaded.paragraphs[savedCaret.index];
          if (stillThere !== undefined && stillThere.editable) {
            const clamped = Math.min(savedCaret.start, stillThere.text.length);
            pendingCaret.current = {
              index: savedCaret.index, start: clamped, end: clamped, collapsed: true,
            };
            caretRef.current = { ...savedCaret, start: clamped, end: clamped };
          }
        }
        const formatted = edits.filter(edit => edit.runs !== undefined && edit.runs.some(run => run.overrides !== undefined)).length;
        setMessage('已保存 ' + new Date().toLocaleTimeString()
          + '（' + (edits.length - removed) + ' 段改动'
          + (removed > 0 ? '，删 ' + removed + ' 段' : '')
          + (formatted > 0 ? '，含文字格式' : '') + '）');
      } catch (error) {
        setMessage('保存失败：' + (error && error.message ? error.message : error));
      } finally {
        setBusy(false);
      }
    }, [paragraphs, state.blocked, state.status, target]);

    const onKeyDown = useCallback((event, index, paragraph) => {
      if (composing.current || event.isComposing || event.nativeEvent?.isComposing || event.keyCode === 229) return;
      if ((event.ctrlKey || event.metaKey) && (event.key === 's' || event.key === 'S')) {
        event.preventDefault();
        void save();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && (event.key === 'z' || event.key === 'Z') && !event.shiftKey) {
        event.preventDefault();
        undo();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && ((event.key === 'y' || event.key === 'Y')
        || ((event.key === 'z' || event.key === 'Z') && event.shiftKey))) {
        event.preventDefault();
        redo();
        return;
      }
      const info = caretRef.current;
      if (info === undefined || info.index !== index) return;
      // Feishu-docs scheme (user 2026-12-06): strikethrough = Ctrl+Shift+S,
      // clear formatting = Ctrl+\.
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && (event.key === 's' || event.key === 'S')) {
        event.preventDefault();
        applyPatch({ strike: info.run.strike !== true });
        return;
      }
      if ((event.ctrlKey || event.metaKey) && (event.key === '\\')) {
        event.preventDefault();
        applyPatch({
          bold: false, italic: false, underline: false, strike: false,
          size: null, color: null, highlight: null,
        });
        return;
      }
      if ((event.ctrlKey || event.metaKey) && (event.key === 'b' || event.key === 'B')) {
        event.preventDefault();
        toggle('bold', info.run.bold === true);
        return;
      }
      if ((event.ctrlKey || event.metaKey) && (event.key === 'i' || event.key === 'I')) {
        event.preventDefault();
        toggle('italic', info.run.italic === true);
        return;
      }
      if ((event.ctrlKey || event.metaKey) && (event.key === 'u' || event.key === 'U')) {
        event.preventDefault();
        toggle('underline', info.run.underline === true);
        return;
      }
      if (event.key === 'Enter') {
        // A paragraph is one block here: a new line would need `w:br`, which the
        // writer refuses to invent. Say so instead of silently dropping it.
        event.preventDefault();
        setMessage('这一段里不支持换行；另起一段请在原来的编辑器里做');
      }
      if (event.key === 'Backspace' || event.key === 'Delete') {
        // Deleting through the model instead of letting the browser rewrite the
        // editable DOM: the moment a span goes empty the browser reports the
        // caret as offset 0 against the paragraph element, which used to send
        // the caret to the start of the paragraph after every deletion.
        event.preventDefault();
        pushHistory();
        const draft = draftOf(paragraph, index);
        const whole = draft.segments.reduce((length, segment) => length + segment.text.length, 0);
        const info = caretRef.current;
        const start = info === undefined || info.index !== index ? whole : info.start;
        const end = info === undefined || info.index !== index ? whole : info.end;
        const before = draft.segments.map(segment => segment.text).join('');
        const outcome = deleteText(draft.segments, start, end, event.key === 'Delete' ? 'delete' : 'backspace');
        const after = outcome.segments.map(segment => segment.text).join('');
        if (after === before) {
          history.current.pop(); // the snapshot was taken before we knew nothing would change
          // Nothing inside this paragraph to delete. Backspace on an empty
          // paragraph (or with the caret at its start) removes the paragraph
          // itself; Delete with the caret at the end removes the next one.
          // Table paragraphs carry the `w:tc` structure, so they never go.
          if (paragraph.table !== undefined || !paragraph.editable) return;
          if (event.key === 'Backspace' && (before === '' || start === 0)) {
            const target = before === '' ? index : index - 1;
            if (target < 0) return;
            const neighbour = paragraphs[target];
            if (neighbour === undefined || !neighbour.editable || neighbour.table !== undefined) return;
            deleted.current.add(target);
            edited.current.delete(target);
            drafts.current.delete(target);
            if (caretRef.current !== undefined && caretRef.current.index === target) {
              caretRef.current = undefined;
            }
            setMessage('将删除 1 个段落，保存后生效');
            refreshBadge();
            setState(current => ({ ...current, paragraphs: current.paragraphs.slice() }));
            return;
          }
          if (event.key === 'Delete' && (before === '' || end === whole)) {
            const neighbour = paragraphs[index + 1];
            if (neighbour === undefined || !neighbour.editable || neighbour.table !== undefined) return;
            deleted.current.add(index + 1);
            edited.current.delete(index + 1);
            drafts.current.delete(index + 1);
            setMessage('将删除 1 个段落，保存后生效');
            refreshBadge();
            setState(current => ({ ...current, paragraphs: current.paragraphs.slice() }));
            return;
          }
          return; // nothing to delete (caret at the edge)
        }
        draft.segments = outcome.segments;
        draft.version += 1;
        pendingCaret.current = { index, start: outcome.caret, end: outcome.caret, collapsed: true };
        markEdited(paragraph, index, outcome.segments);
        setState(current => ({ ...current, paragraphs: current.paragraphs.slice() }));
      }
    }, [draftOf, markEdited, save, toggle, refreshBadge, paragraphs, undo, redo, pushHistory]);

    const onPaste = useCallback((paragraph, index) => event => {
      const clipboard = event.clipboardData;
      const text = clipboard === undefined || clipboard === null ? '' : clipboard.getData('text/plain');
      if (text === '') return;
      event.preventDefault();
      pushHistory();
      const draft = draftOf(paragraph, index);
      const whole = draft.segments.map(segment => segment.text).join('');
      const info = caretRef.current;
      const start = info === undefined || info.index !== index ? whole.length : info.start;
      const end = info === undefined || info.index !== index ? whole.length : info.end;
      // Plain text only, and it keeps the character formatting of the run it lands in.
      const next = insertText(draft.segments, start, end, text);
      draft.segments = next;
      draft.version += 1;
      pendingCaret.current = {
        index, start: start + text.length, end: start + text.length, collapsed: true,
      };
      markEdited(paragraph, index, next);
      setState(current => ({ ...current, paragraphs: current.paragraphs.slice() }));
    }, [draftOf, markEdited, pushHistory]);

    // ---- Word marks -------------------------------------------------------
    // Same flow as the PDF annotations: select text, write the change you want,
    // submit the whole set to the conversation. The anchors are a paragraph index
    // plus character offsets, and quote/prefix/suffix travel with the item so a
    // changed paragraph can still be located later.
    const captureSelection = useCallback(() => {
      if (path === '' || typeof window.getSelection !== 'function') { setSelection(undefined); return; }
      const picked = window.getSelection();
      if (!picked || picked.rangeCount === 0) { setSelection(undefined); return; }
      const range = picked.getRangeAt(0);
      if (range.collapsed) { setSelection(undefined); return; }
      const elementOf = node => (node && node.nodeType === 1 ? node : (node ? node.parentElement : null));
      const startElement = elementOf(range.startContainer);
      const endElement = elementOf(range.endContainer);
      const paragraphEl = startElement && typeof startElement.closest === 'function'
        ? startElement.closest('.dvw-p[data-dvw-index]')
        : null;
      const endParagraph = endElement && typeof endElement.closest === 'function'
        ? endElement.closest('.dvw-p[data-dvw-index]')
        : null;
      if (paragraphEl === null || paragraphEl !== endParagraph) { setSelection(undefined); return; }
      const index = Number(paragraphEl.dataset.dvwIndex);
      if (!Number.isFinite(index)) { setSelection(undefined); return; }
      const start = textOffset(paragraphEl, range.startContainer, range.startOffset);
      const end = textOffset(paragraphEl, range.endContainer, range.endOffset);
      const text = paragraphEl.textContent === null ? '' : paragraphEl.textContent;
      if (!(end > start)) { setSelection(undefined); return; }
      // Remember the range so the bubble can keep up with scrolling, and the box
      // for where to draw it. Same interaction as the PDF layer: selecting text
      // pops the annotation bubble right there.
      rangeRef.current = range.cloneRange();
      const box = range.getBoundingClientRect();
      setSelection({
        index,
        start,
        end,
        quote: text.slice(start, end),
        rect: { top: box.top, bottom: box.bottom, left: box.left, right: box.right },
      });
    }, [path]);

    // Keep the bubble glued to the selection while the page scrolls or the panel
    // is resized (rAF-throttled; the range is cloned when the selection is made).
    useEffect(() => {
      if (selection === undefined) return undefined;
      const view = typeof window === 'undefined' ? undefined : (window.defaultView || window);
      if (view === undefined || typeof view.addEventListener !== 'function') return undefined;
      let frame = 0;
      const track = () => {
        if (frame !== 0) return;
        frame = view.requestAnimationFrame(() => {
          frame = 0;
          const live = rangeRef.current;
          if (live === null || live.startContainer.isConnected === false) { setSelection(undefined); return; }
          const box = live.getBoundingClientRect();
          if (box.width === 0 && box.height === 0) { setSelection(undefined); return; }
          setSelection(current => (current === undefined ? current
            : (current.rect.top === box.top && current.rect.bottom === box.bottom
              && current.rect.left === box.left && current.rect.right === box.right
              ? current
              : { ...current, rect: { top: box.top, bottom: box.bottom, left: box.left, right: box.right } })));
        });
      };
      view.addEventListener('scroll', track, true);
      view.addEventListener('resize', track);
      return () => {
        if (frame !== 0) view.cancelAnimationFrame(frame);
        view.removeEventListener('scroll', track, true);
        view.removeEventListener('resize', track);
      };
    }, [selection === undefined]);

    // Bounding box of the panel root — the coordinate base for floating panels.
    const anchorBox = () => {
      const element = root.current;
      if (element === null || typeof element.getBoundingClientRect !== 'function') return undefined;
      const box = element.getBoundingClientRect();
      return { top: box.top, left: box.left, width: box.width, height: box.height };
    };

    const paragraphText = useCallback(index => {
      const draft = drafts.current.get(index);
      if (draft === undefined) return '';
      return draft.segments.map(segment => segment.text).join('');
    }, []);

    const addMark = useCallback((spec, note) => {
      if (path === '' || spec === undefined) return;
      const text = paragraphText(spec.index);
      const quote = normalizeQuote(text.slice(spec.start, spec.end)) || normalizeQuote(spec.quote);
      if (quote === '') return;
      wordBook().add(path, {
        surface: 'docx',
        para: spec.index,
        start: spec.start,
        end: spec.end,
        // `page` keeps the PDF-shaped items sortable; the prompt prints 「第 N 段」.
        page: spec.index + 1,
        type: spec.type,
        quote,
        prefix: text.slice(Math.max(0, spec.start - 24), spec.start),
        suffix: text.slice(spec.end, spec.end + 24),
        note: normalizeQuote(note),
      });
      refreshMarks();
      rangeRef.current = null;
      setSelection(undefined);
      setMarkDraft(undefined);
      setMessage('已加批注');
    }, [paragraphText, path, refreshMarks, wordBook]);

    /** Where a mark's text sits now: offsets may have moved after an edit. */
    const locateMark = useCallback(item => {
      const text = paragraphText(item.para);
      if (item.quote !== '' && text.slice(item.start, item.start + item.quote.length) === item.quote) return item;
      const found = locateQuoteLoose(text, item.quote) ?? locateChangedSpan(text, item.prefix, item.suffix, item.quote);
      return found === null ? item : { ...item, start: found.from, end: found.to };
    }, [paragraphText]);

    const jumpToMark = useCallback(item => {
      const node = scroll.current === null ? null : scroll.current.querySelector('.dvw-p[data-dvw-index="' + item.para + '"]');
      if (node && typeof node.scrollIntoView === 'function') node.scrollIntoView({ block: 'center', behavior: 'smooth' });
      setMessage('第 ' + (item.para + 1) + ' 段');
    }, []);

    const dropMark = useCallback(item => {
      if (path === '') return;
      wordBook().remove(path, item.id);
      refreshMarks();
    }, [path, refreshMarks, wordBook]);

    const clearMarks = useCallback(() => {
      if (path === '' || marks.length === 0) return;
      if (!window.confirm('清空「' + (relativeToWorkspace(path, '') || path) + '」的全部批注？')) return;
      for (const item of marks) wordBook().remove(path, item.id);
      refreshMarks();
    }, [marks, path, refreshMarks, wordBook]);

    const submitMarks = useCallback(async () => {
      if (path === '' || submitting) return;
      const pending = marks.filter(item => item.status !== 'sent');
      if (pending.length === 0) { setMessage('没有待提交的批注'); return; }
      const service = sessionService === undefined ? undefined : sessionService();
      const sessionId = target === undefined || target === null ? undefined : target.sessionId;
      let cwd = '';
      try { cwd = service?.list?.getSnapshot?.()?.byId?.[sessionId]?.cwd ?? ''; } catch { /* optional */ }
      let conversation;
      try {
        const scoped = service?.scope?.(sessionId);
        conversation = typeof scoped?.get === 'function' ? scoped.get('conversation') : scoped?.conversation;
      } catch { /* optional */ }
      if (!conversation || typeof conversation.send !== 'function') { setMessage('会话发送服务不可用，稍后再试'); return; }
      const ordered = pending.slice().sort((left, right) =>
        (left.para - right.para) || ((left.createdAt || 0) - (right.createdAt || 0)));
      setSubmitting(true);
      try {
        await conversation.send(formatAnnotationPrompt(relativeToWorkspace(path, cwd), ordered));
        wordBook().markSent(path, ordered.map(item => item.id));
        refreshMarks();
        setMessage('已提交 ' + ordered.length + ' 条批注');
      } catch (error) {
        setMessage('提交失败：' + (error && error.message ? error.message : String(error)));
      } finally {
        setSubmitting(false);
      }
    }, [marks, path, refreshMarks, sessionService, submitting, target, wordBook]);

    const markNumbers = new Map();
    marks.forEach((item, position) => markNumbers.set(item.id, position + 1));
    const marksByParagraph = new Map();
    for (const item of marks) {
      const list = marksByParagraph.get(item.para);
      if (list === undefined) marksByParagraph.set(item.para, [item]);
      else list.push(item);
    }
    const markAttrs = index => {
      const list = marksByParagraph.get(index);
      if (list === undefined) return undefined;
      return {
        'data-anno': list.map(item => (item.type === 'delete'
          ? '删'
          : String(markNumbers.get(item.id)))).join(' '),
        title: list.map(item => {
          const head = '#' + markNumbers.get(item.id) + ' · ' + (item.type === 'delete' ? '删除' : '修改');
          const body = (item.type === 'delete' ? (item.note || '删掉这段文字。') : (item.note || '按意见修改这段文字。'));
          return head + '「' + clipQuote(item.quote, 40) + '」' + body;
        }).join('\n'),
        ranges: list
          .map(item => ({ start: item.start, end: item.end }))
          .filter(range => Number.isFinite(range.start) && Number.isFinite(range.end) && range.end > range.start)
          .sort((left, right) => left.start - right.start),
      };
    };

    // Keep the caret where the user put it. A panel re-render right after a
    // click can drop focus to <body>: the caret flashed and then typing went
    // nowhere (user 2026-11-30 「光标可以点击进表格内的文字，但是闪一下就没了，也没法打字
    // 编辑」). Only a drop to nothing is repaired — clicking a control sets
    // `relatedTarget`, and that is respected — and the repair is capped at two
    // per half second so it can never ping-pong. The footer message says what
    // happened, which is the only channel we can read back from the user's app.
    const keeper = useRef({ in: 0, out: 0, rm: 0 });
    useEffect(() => {
      const shell = root.current;
      if (shell === null) return undefined;
      let restores = [];
      const onIn = () => { keeper.current.in += 1; };
      const onOut = event => {
        keeper.current.out += 1;
        if (event.relatedTarget !== null && event.relatedTarget !== undefined) return;
        const left = event.target;
        if (left === null || typeof left.closest !== 'function') return;
        if (left.closest('.dvw-p[data-dvw-index]') === null) return;
        const info = caretRef.current;
        if (info === undefined) return;
        const now = Date.now();
        restores = restores.filter(time => now - time < 500);
        if (restores.length >= 2) return;
        restores.push(now);
        window.setTimeout(() => {
          const active = document.activeElement;
          if (active !== null && active !== shell && shell.contains(active)) return;
          const host = shell.querySelector('.dvw-p[data-dvw-index="' + info.index + '"]');
          if (host === null || host.isContentEditable !== true) return;
          host.focus();
          placeCaret(host, info.start, info.end);
          setMessage('已把光标放回第 ' + (info.index + 1) + ' 段（in' + keeper.current.in
            + ' out' + keeper.current.out + ' rm' + keeper.current.rm + '）');
        }, 0);
      };
      const observer = typeof MutationObserver === 'function'
        ? new MutationObserver(list => {
          for (const record of list) keeper.current.rm += record.removedNodes.length;
        })
        : null;
      shell.addEventListener('focusin', onIn, true);
      shell.addEventListener('focusout', onOut, true);
      if (observer !== null) observer.observe(shell, { childList: true, subtree: true });
      return () => {
        if (observer !== null) observer.disconnect();
        shell.removeEventListener('focusin', onIn, true);
        shell.removeEventListener('focusout', onOut, true);
      };
      // [] would fire on the first commit, while the package is still loading
      // and `root.current` is null, and would then never fire again — the
      // keeper (and every counter in it) simply never installed. Re-install
      // when the editor reaches its real state.
    }, [state.status]);
    if (oversized) {
      return h('div', { className: 'dvw-banner' },
        '文件超过 ' + Math.round(DOCX_MAX_BYTES / 1024 / 1024) + ' MB，编辑器未打开；文档视图仍可只读预览。');
    }
    if (bytes === undefined) return h('div', { className: 'dvw-banner' }, '正在读取文件…');
    if (state.status === 'error') return h('div', { className: 'dvw-banner is-error' }, '这个文件打不开：' + state.reason);
    if (state.status !== 'ready') return h('div', { className: 'dvw-banner' }, '正在排版…');
    if (!isDocxPath(path)) return h('div', { className: 'dvw-banner' }, '只支持编辑 .docx 文件。');

    /** One paragraph, editable in place (text and character format) or locked. */
    const renderParagraph = (paragraph, index) => {
      if (deleted.current.has(index)) return null;
      if (false && !paragraph.editable && !showLocked) {
        return h('div', { key: 'p' + index, className: 'dvw-skip' }, '⋯ 只读内容已隐藏');
      }
      const style = formatOf(paragraph);
      const annotated = markAttrs(index);
      if (!paragraph.editable) {
        // Pictures come from the package's own bytes (`readDocx` resolves the
        // relationships into data URLs). The paragraph stays locked — a rewrite
        // would drop the drawing — but the reader sees the image again.
        const pictures = (paragraph.images ?? []).filter(image => image.src !== undefined);
        return h('div', {
          key: 'p' + index,
          className: 'dvw-p is-locked' + (annotated === undefined ? '' : ' is-annotated'),
          style,
          'data-dvw-index': index,
          'data-anno': annotated === undefined ? undefined : annotated['data-anno'],
          title: annotated === undefined ? paragraph.reason : paragraph.reason + '\n' + annotated.title,
        },
          ...pictures.map((image, position) => h('img', {
            key: 'img' + position,
            className: 'dvw-image',
            src: image.src,
            width: image.cx === undefined ? undefined : Math.max(1, Math.round(image.cx / 9525)),
            height: image.cy === undefined ? undefined : Math.max(1, Math.round(image.cy / 9525)),
            alt: image.descr ?? '',
          })),
          paragraph.text === '' ? '' : paragraph.text,
          h('span', { className: 'dvw-lock', title: paragraph.reason }, '只读'));
      }
      const draft = draftOf(paragraph, index);
      const ranges = annotated === undefined ? [] : annotated.ranges;
      // Split segments at annotation boundaries so only the marked characters
      // carry the highlight (marking a few words used to tint the whole paragraph).
      const children = [];
      let segmentOffset = 0;
      draft.segments.forEach((segment, position) => {
        const segmentStart = segmentOffset;
        const segmentEnd = segmentStart + segment.text.length;
        segmentOffset = segmentEnd;
        const inside = ranges.filter(range => range.start < segmentEnd && range.end > segmentStart);
        if (inside.length === 0) {
          children.push(h('span', {
            key: 's' + position, 'data-seg': position,
            style: segmentStyle(paragraph, segment),
          }, segment.text));
          return;
        }
        const bounds = new Set([segmentStart, segmentEnd]);
        for (const range of inside) {
          bounds.add(Math.max(segmentStart, Math.min(segmentEnd, range.start)));
          bounds.add(Math.max(segmentStart, Math.min(segmentEnd, range.end)));
        }
        const edges = [...bounds].sort((left, right) => left - right);
        for (let edge = 0; edge < edges.length - 1; edge += 1) {
          const pieceStart = edges[edge];
          const pieceEnd = edges[edge + 1];
          if (pieceEnd <= pieceStart) continue;
          const marked = inside.some(range => range.start <= pieceStart && pieceEnd <= range.end);
          const whole = pieceStart === segmentStart && pieceEnd === segmentEnd;
          children.push(h('span', {
            key: 's' + position + '-' + edge,
            'data-seg': whole ? position : undefined,
            className: marked ? 'dvw-marked' : undefined,
            style: segmentStyle(paragraph, segment),
          }, segment.text.slice(pieceStart - segmentStart, pieceEnd - segmentStart)));
        }
      });
      return h('div', {
        key: 'p' + index + ':' + draft.version + ':' + state.loadId + (deleted.current.has(index) ? ':del' : ''),
        className: 'dvw-p' + (ranges.length > 0 ? ' is-annotated' : ''),
        style,
        'data-dvw-index': index,
        'data-anno': annotated === undefined ? undefined : annotated['data-anno'],
        title: annotated === undefined ? undefined : annotated.title,
        contentEditable: true,
        suppressContentEditableWarning: true,
        spellCheck: false,
        'data-dvw-index': index,
        ...wordInputEvents(composing, (node, force) => reconcile(node, paragraph, index, force)),
        onKeyDown: event => onKeyDown(event, index, paragraph),
        onPaste: onPaste(paragraph, index),
      }, children.length > 0 ? children : '');
    };

    /** Body paragraphs stay body paragraphs; runs of table paragraphs rebuild the grid. */
    const blocks = [];
    for (let index = 0; index < paragraphs.length;) {
      const paragraph = paragraphs[index];
      if (paragraph.table === undefined) {
        blocks.push({ kind: 'block', paragraph, index });
        index += 1;
        continue;
      }
      const rows = new Map();
      const firstIndex = index;
      // The first cell carries the table's own geometry: column grid and borders.
      let borders;
      let grid;
      while (index < paragraphs.length && paragraphs[index].table !== undefined) {
        const cell = paragraphs[index];
        if (!rows.has(cell.table.row)) rows.set(cell.table.row, new Map());
        const row = rows.get(cell.table.row);
        if (!row.has(cell.table.cell)) row.set(cell.table.cell, []);
        row.get(cell.table.cell).push({ paragraph: cell, index });
        if (borders === undefined) borders = cell.table.borders;
        if (grid === undefined && cell.table.depth === 1) grid = cell.table.grid;
        index += 1;
      }
      blocks.push({ kind: 'table', rows, borders, grid, firstIndex });
    }

    const pages = [[]];
    for (const block of blocks) {
      pages[pages.length - 1].push(block);
      const format = block.kind === 'block' ? formatOf(block.paragraph) : undefined;
      if (format !== undefined && format.pageBreak === true) pages.push([]);
    }
    const visiblePages = pages.filter(list => list.length > 0);

    // The document's own body font: what `w:docDefaults` names, else the theme's
    // minor font (a Word document that names neither still reads as, say, Cambria).
    const documentFont = state.defaults?.font
      ?? state.theme?.minor?.eastAsia ?? state.theme?.minor?.latin
      ?? state.theme?.major?.eastAsia ?? state.theme?.major?.latin;
    const sheetStyle = {
      width: pageWidth,
      paddingTop: twips(page.marginTop),
      paddingRight: twips(page.marginRight),
      paddingBottom: twips(page.marginBottom),
      paddingLeft: twips(page.marginLeft),
      // `pageWidth` is `w:pgSz` — the paper, margins included — so the page box
      // has to be border-box. As content-box the margins were ADDED to the
      // paper: A4 rendered 975px wide instead of 793.7px, and every table
      // column inherited that 23% error.
      boxSizing: 'border-box',
      fontFamily: documentFont === undefined ? undefined : '"' + String(documentFont).replace(/"/g, '') + '", inherit',
    };
    const fitStyle = !fitWidth || zoom === 1
      ? undefined
      : SUPPORTS_LAYOUT_ZOOM
        ? { zoom: String(zoom) }
        : {
          width: Math.max(1, Math.floor(sheetSize.width * zoom)) + 'px',
          height: Math.max(1, Math.floor(sheetSize.height * zoom)) + 'px',
        };
    const sheetFitStyle = fitWidth && !SUPPORTS_LAYOUT_ZOOM && zoom !== 1
      ? { transform: 'scale(' + zoom + ')', transformOrigin: 'top left' }
      : undefined;

    /**
     * A click on a cell's border or padding lands on the <td>, not on the text,
     * so nothing happens. Put the caret at the end of that cell's text instead —
     * what Word does when you click a cell.
     */
    const focusCell = event => {
      if (event.target !== event.currentTarget) return;
      const host = event.currentTarget.querySelector('.dvw-p[contenteditable="true"]');
      if (host === null) return;
      event.preventDefault();
      host.focus();
      const text = host.textContent === null ? '' : host.textContent;
      placeCaret(host, text.length, text.length);
    };

    const renderBlock = block => {
      if (block.kind === 'block') return renderParagraph(block.paragraph, block.index);
      const rows = [...block.rows.entries()].sort((left, right) => left[0] - right[0]);
      // Word's own column widths and lines, when the document states them.
      const borders = tableBorderCss(block.borders);
      const grid = block.grid;
      return h('table', {
        className: 'dvw-table', key: 'table' + block.firstIndex,
        style: borders === undefined ? undefined : borders.table,
      },
        grid === undefined ? null : h('colgroup', null,
          grid.map((width, column) => h('col', { key: 'g' + column, style: { width: twips(width) + 'px' } }))),
        h('tbody', null, rows.map(([rowIndex, cells]) => h('tr', { key: 'r' + rowIndex },
          [...cells.entries()].sort((left, right) => left[0] - right[0]).map(([cellIndex, items]) => h('td', {
            className: 'dvw-td', key: 'c' + cellIndex, onMouseDown: focusCell,
            colSpan: items[0].paragraph.table.span > 1 ? items[0].paragraph.table.span : undefined,
            style: {
              ...borders?.cell,
              ...items[0].paragraph.table.layout,
              backgroundColor: paperFill(items[0].paragraph.table.fill),
            },
          }, items.map(item => renderParagraph(item.paragraph, item.index)))),
        ))));
    };

    const run = caret === undefined ? {} : caret.run;
    // The font dropdown shows the document's own font even when it is not one of
    // the presets (a Word file normally brings its own), so the control never
    // lies about what the caret is actually in.
    const fontNow = run.font ?? '';
    const fontChoices = fontNow === '' || FONT_CHOICES.includes(fontNow)
      ? FONT_CHOICES
      : [fontNow].concat(FONT_CHOICES);
    const markButton = (key, label, className) => h('button', {
      type: 'button',
      className: 'dvw-btn is-mark' + (className === undefined ? '' : ' ' + className) + (run[key] === true ? ' is-on' : ''),
      disabled: busy || caret === undefined,
      title: label + '（Ctrl+' + key[0].toUpperCase() + '）',
      onMouseDown: event => event.preventDefault(),
      onClick: () => toggle(key, run[key] === true),
    }, label);

    return h('div', { className: 'dvw-shell', ref: root, 'data-dvw-theme': darkPaper === true ? 'dark' : 'light' },
      h('div', { className: 'dvw-barwrap' },
      h('div', { className: 'dvw-bar' },
        h('span', { className: 'dvw-group' },
          h('button', {
            type: 'button', className: 'dvw-btn', disabled: busy || state.blocked !== undefined || !dirty,
            onClick: () => { void save(); }, title: 'Ctrl+S',
          }, dirty ? '保存 *' : '保存'),
          h('button', {
            type: 'button', className: 'dvw-btn', disabled: !dirty || busy, onClick: undo,
            title: 'Ctrl+Z',
          }, '撤销'),
          h('button', {
            type: 'button', className: 'dvw-btn', disabled: !dirty || busy, onClick: redo,
            title: 'Ctrl+Y',
          }, '重做'),
          h('button', {
            type: 'button', className: 'dvw-btn', disabled: !dirty || busy, onClick: restore,
          }, '还原')),
        h('span', { className: 'dvw-sep' }),
        markButton('bold', 'B', undefined),
        markButton('italic', 'I', 'is-italic'),
        markButton('underline', 'U', 'is-underline'),
        markButton('strike', 'S', 'is-strike'),
        h('span', { className: 'dvw-sep' }),
        h('select', {
          className: 'dvw-font', disabled: busy || caret === undefined, value: fontNow,
          title: '字体',
          onChange: event => applyPatch({ font: event.target.value === '' ? null : event.target.value }),
        }, [h('option', { key: '__font', value: '' }, '字体')].concat(
          fontChoices.map(name => h('option', { key: name, value: name }, name)))),
        h('select', {
          className: 'dvw-size', disabled: busy || caret === undefined, value: run.size ?? '',
          title: '字号',
          onChange: event => {
            const value = event.target.value;
            applyPatch({ size: value === '' ? null : Number(value) });
          },
        }, SIZE_CHOICES.map(size => h('option', { key: String(size), value: String(size) },
          size === '' ? '字号' : size + ' pt'))),
        h('span', { className: 'dvw-sep' }),
        h('span', { className: 'dvw-pop' },
          h('button', {
            type: 'button', className: 'dvw-btn is-color' + (palette ? ' is-on' : ''),
            disabled: busy || caret === undefined, title: '文字颜色',
            onMouseDown: event => event.preventDefault(),
            onClick: () => setPalette(value => !value),
          }, h('span', {
            className: 'dvw-color-letter',
            style: { borderBottomColor: run.color ?? '#000000' },
          }, 'A')),
          palette ? h('div', { className: 'dvw-panel' },
            ...COLOR_CHOICES.map(color => h('button', {
              key: color, type: 'button', className: 'dvw-swatch' + (run.color === color ? ' is-on' : ''),
              style: { backgroundColor: color }, title: '文字颜色 ' + color, disabled: busy || caret === undefined,
              onMouseDown: event => event.preventDefault(),
              onClick: () => { applyPatch({ color }); setPalette(false); },
            })),
            h('button', {
              type: 'button', className: 'dvw-btn',
              title: '去掉文字颜色', onMouseDown: event => event.preventDefault(),
              onClick: () => { applyPatch({ color: null }); setPalette(false); },
            }, '自动')) : null,
        ),
        h('select', {
          className: 'dvw-size is-icon', disabled: busy || caret === undefined, value: run.highlight ?? '',
          title: '高亮',
          onChange: event => {
            const value = event.target.value;
            applyPatch({ highlight: value === '' ? null : value });
          },
        }, [h('option', { key: '', value: '' }, '高亮')].concat(HIGHLIGHT_CHOICES.map(name => h('option', {
          key: name, value: name,
        }, HIGHLIGHT_LABELS[name] ?? name)))),
        h('button', {
          type: 'button', className: 'dvw-btn', disabled: busy || caret === undefined,
          title: '清除选中文字的格式（不加粗、不斜体、无下划线、不要颜色与高亮）',
          onMouseDown: event => event.preventDefault(),
          onClick: () => applyPatch({
            bold: false, italic: false, underline: false, strike: false,
            size: null, color: null, highlight: null,
          }),
        }, '清格式'),
      ),
      h('div', { className: 'dvw-dock' },
        h('span', { className: 'dvw-msg dvw-grow' }, message),
        h('button', {
          type: 'button', className: 'dvw-btn', disabled: fitWidth,
          onClick: () => setZoom(value => Math.min(2, Math.max(0.3, Math.round((value - 0.1) * 100) / 100))),
          title: '缩小（Ctrl+滚轮也可以）',
        }, '−'),
        h('button', {
          type: 'button', className: 'dvw-btn' + (fitWidth ? ' is-on' : ''),
          onClick: () => setFitWidth(value => !value), title: '按面板宽度自动缩放；点击后可手动调节',
        }, fitWidth ? Math.round(zoom * 100) + '%' : Math.round(zoom * 100) + '%'),
        h('button', {
          type: 'button', className: 'dvw-btn', disabled: fitWidth,
          onClick: () => setZoom(value => Math.min(2, Math.max(0.3, Math.round((value + 0.1) * 100) / 100))),
          title: '放大（Ctrl+滚轮也可以）',
        }, '+'),
      ),
      ),
      state.blocked !== undefined ? h('div', { className: 'dvw-banner' }, state.blocked) : null,
      h('div', { className: 'dvw-scroll', ref: scroll, onMouseUp: captureSelection,
        onWheel: event => {
          if (!event.ctrlKey && !event.metaKey) return;
          event.preventDefault();
          setFitWidth(false);
          setZoom(value => Math.min(2, Math.max(0.3, Math.round((value + (event.deltaY < 0 ? 0.1 : -0.1)) * 100) / 100)));
        } },
        h('div', { className: 'dvw-fit', style: fitStyle },
          h('div', { className: 'dvw-sheet', ref: sheet, style: sheetFitStyle },
            visiblePages.length === 0
              ? h('div', { className: 'dvw-page', style: sheetStyle }, h('div', { className: 'dvw-p is-locked' }, '这份文档没有段落。'))
              : visiblePages.map((list, pageIndex) => h('div', {
                  className: 'dvw-page', style: sheetStyle, key: 'page' + pageIndex,
                }, list.map(renderBlock)))),
        ),
      ),
      h('div', { className: 'dvw-foot' },
        h('span', null, '可编辑 ' + editableCount + ' / ' + paragraphs.length + ' 段'
          + (visiblePages.length > 1 ? ' · ' + visiblePages.length + ' 页（按分页符）' : '')),
        h('span', { ref: editedBadge, style: { marginLeft: 10 } }, '未改动'),
        h('span', { style: { marginLeft: 10 } }, '文字与选中格式改在原文里，版式、图片与其余样式不动'),
      ),
      // The marks list panel now floats at the panel's top-right corner; the
      // entry button lives in the tab header (collaboration layer) like PDF.
      markPanel ? h('div', { className: 'dvw-anno dvw-anno-float' },
        h('div', { className: 'dvw-anno-head' },
          h('span', null, '文档批注 · ' + marks.length + ' 条'),
          h('button', {
            type: 'button', className: 'dvw-anno-close', title: '关闭批注面板', 'aria-label': '关闭批注面板',
            onClick: () => setMarkPanel(false),
          }, '×')),
        marks.length === 0
          ? h('div', { className: 'dvw-anno-quote' }, '还没有批注：选中文字后点「批注」。')
          : h('div', { className: 'dvw-anno-list' }, marks.map((item, position) => h('div', {
              key: item.id,
              className: 'dvw-anno-row' + (item.status === 'sent' ? ' is-sent' : ''),
            },
            h('div', { className: 'dvw-anno-title' },
              h('span', { className: 'dvw-anno-chip' + (item.type === 'delete' ? ' is-del' : '') },
                item.type === 'delete' ? '删除' : '修改'),
              '#' + (position + 1) + ' · 第 ' + (item.para + 1) + ' 段'),
            h('div', { className: 'dvw-anno-quote' }, '「' + clipQuote(item.quote, 60) + '」'),
            h('div', { className: 'dvw-anno-note' },
              item.note || (item.type === 'delete' ? '删掉这段文字。' : '按意见修改这段文字。')),
            h('div', { className: 'dvw-anno-foot' },
              h('button', {
                type: 'button', className: 'dvw-btn',
                onClick: () => jumpToMark(locateMark(item)),
              }, '定位'),
              h('button', {
                type: 'button', className: 'dvw-btn',
                onClick: () => dropMark(item),
              }, '删除'))))),
        h('div', { className: 'dvw-anno-foot' },
          h('button', { type: 'button', className: 'dvw-btn', onClick: clearMarks }, '清空'),
          h('button', {
            type: 'button', className: 'dvw-btn is-on',
            disabled: submitting || marks.every(item => item.status === 'sent'),
            onClick: () => { void submitMarks(); },
          }, submitting ? '提交中…' : '提交给 AI'))) : null,
      // Floating layer: selecting text pops the bubble right at the selection,
      // exactly like the PDF annotations. Fixed positioning in viewport
      // coordinates keeps it honest under the page zoom transform.
      markDraft === undefined
        ? (selection === undefined ? null : h('div', {
            className: 'dvw-bubble',
            style: floatingStyle(selection.rect, 150, 32, anchorBox()),
            onMouseDown: event => event.preventDefault(),
          },
            h('button', {
              type: 'button', className: 'dvw-btn',
              title: '给选中的文字加批注',
              onClick: () => setMarkDraft({
                index: selection.index, start: selection.start, end: selection.end,
                quote: selection.quote, type: 'comment', rect: selection.rect,
              }),
            }, '批注'),
            h('button', {
              type: 'button', className: 'dvw-btn',
              title: '把选中的文字标成「删除」，提交后由 AI 删掉',
              onClick: () => addMark({ ...selection, type: 'delete' }, ''),
            }, '标删')))
        : h('div', {
            className: 'dvw-anno is-float',
            style: floatingStyle(markDraft.rect, 280, 160, anchorBox()),
          },
            h('div', { className: 'dvw-anno-head' },
              h('span', { className: 'dvw-anno-chip' + (markDraft.type === 'delete' ? ' is-del' : '') },
                markDraft.type === 'delete' ? '删除' : '修改'),
              '给选中的文字加批注'),
            h('div', { className: 'dvw-anno-quote' }, '「' + clipQuote(markDraft.quote, 80) + '」'),
            h('textarea', {
              autoFocus: true,
              value: markDraft.note,
              placeholder: '写下要改什么；留空就按最小改动处理',
              onChange: event => setMarkDraft(current => (current === undefined
                ? current
                : { ...current, note: event.target.value })),
            }),
            h('div', { className: 'dvw-anno-foot' },
              h('button', {
                type: 'button', className: 'dvw-btn is-on',
                onClick: () => addMark(markDraft, markDraft.note),
              }, '加批注'),
              h('button', {
                type: 'button', className: 'dvw-btn',
                onClick: () => { rangeRef.current = null; setMarkDraft(undefined); setSelection(undefined); },
              }, '取消'))),
    );
  };
}

/** The segment a character offset falls in (or the last one). */
function segmentAt(segments, start, end) {
  const from = Math.max(0, Math.min(start, end));
  let cursor = 0;
  for (const segment of segments) {
    const segmentStart = cursor;
    const segmentEnd = cursor + segment.text.length;
    cursor = segmentEnd;
    if (segmentStart <= from && from < segmentEnd) return segment;
  }
  return segments[segments.length - 1] ?? { source: undefined, format: {}, overrides: {} };
}

/**
 * Register the implementation and its body against the document preview services.
 * @param ctx - the client context.
 * @param require - the module loader's require, used for the host React copy.
 */
export function installWordEditor(ctx, require) {
  if (typeof window === 'undefined') return;
  // Optional, non-blocking: only the "submit annotations" path needs the sessions
  // service, so a host without it still gets the editor.
  const sessionService = () => {
    try {
      return ctx?.get?.('sessions') || ctx?.sessions;
    } catch { return undefined; }
  };
  // Install the stylesheet once per page, before any panel opens, so the first
  // paint of a document is never unstyled. Best-effort: a host without a document
  // still gets the editor, just with a late stylesheet.
  try { ensureWordEditorStyles(); } catch { /* the stylesheet is best-effort */ }
  ctx.inject(['slots', 'documentPreviews'], scoped => {
    if (!scoped.slots || typeof scoped.slots.register !== 'function') return;
    if (!scoped.documentPreviews || typeof scoped.documentPreviews.register !== 'function') return;
    const React = require('react');
    scoped.effect(() => scoped.documentPreviews.register({
      id: DOCX_EDITOR_ID,
      extensions: DOCX_EXTENSIONS,
      priority: 'extension',
      title: () => 'Word 编辑',
      loading: 'bytes-complete',
      wrap: false,
    }));
    scoped.effect(() => scoped.slots.inject('sidebar.right.tab.document', () => scoped.slots.register(
      { name: 'sidebar.right.tab.document', key: DOCX_EDITOR_ID },
      createWordEditorBody(React, { sessionService }),
    )));
  });
}
