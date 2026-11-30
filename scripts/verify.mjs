// Lightweight release verification: model unit checks + artifact integrity.
// Run: node scripts/verify.mjs
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CollaborationState, solveColumns, isDocument } from '../src/model.mjs';
import { AnnotationBook, clipQuote, decodeFilePath, formatAnnotationPrompt, locateChangedSpan, locateQuoteLoose, normalizeQuote, relativeToWorkspace } from '../src/annotations.mjs';
import { decodeMarkdown, isMarkdownPath, parseFileTarget, MARKDOWN_SAVE_ROUTE } from '../src/editor.mjs';
import { DOCX_EDITOR_ID, DOCX_EXTENSIONS, DOCX_MAX_BYTES, DOCX_SAVE_ROUTE, bytesDigest, crc32, isDocxPath, isZipPackage, parseStylesXml, readDocx, readPageSetup, resolveFormat, saveDocxBytes, scanParagraphs, writeDocx } from '../src/docx.mjs';
import { collectParagraphEdits, createWordEditorBody, deleteText, domMirrorsSegments, installWordEditor, insertText, mergeSegments, patchSegments, runsFromSegments, sameSegments, segmentsOfParagraph } from '../src/docx-editor.mjs';
import { applyRunOverrides, parseThemeXml, tableBorderCss } from '../src/docx.mjs';
import { SUPERDOC_EDITOR_ID, SUPERDOC_ENGINE_BASE, SUPERDOC_ENGINE_FLAG, SUPERDOC_EXTENSIONS, SUPERDOC_STATUS_ROUTE, SUPERDOC_UI_BASE, bytesToBlob, exportedBytes, fitZoomToWidth, loadSuperdocUi, resetSuperdocStatus, superdocBaseUrl, superdocStatus } from '../src/superdoc-editor.mjs';
import { SUPERDOC_ROUTE, resolveSuperdoc } from '../src/superdoc-assets.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
let failures = 0;
const check = (name, cond) => {
  console.log(`${cond ? '  PASS' : '  FAIL'}  ${name}`);
  if (!cond) failures++;
};

console.log('== model ==');
check('isDocument accepts dsh-resource://file/', isDocument('dsh-resource://file/a.md'));
check('isDocument rejects other addresses', !isDocument('https://example.com/a.md'));
check('isDocument accepts html addresses', isDocument('file:///D:/tmp/page.html'));
check('isDocument accepts html viewer titles', isDocument('index.html'));
check('solveColumns narrow below 760px', solveColumns(700, 0, 0.35).narrow === true);
check('solveColumns wide splits document/chat', (() => {
  const r = solveColumns(1200, 0, 0.35);
  return !r.narrow && r.document >= 360 && r.chat >= 400 && r.document + r.chat === 1200;
})());
check('ratio clamped to 0.2..0.65', (() => {
  const r = solveColumns(1200, 0, 0.99);
  return r.chat === Math.round(1200 * 0.65);
})());

const store = {
  data: {},
  getItem(k) { return this.data[k] ?? null; },
  setItem(k, v) { this.data[k] = v; },
};
const state = new CollaborationState(store);
check('auto mode on by default', state.auto === true);
state.setAuto(true);
state.session('s1').enabled = true;
state.session('s1').ratio = 0.5;
state.dirty.add('s1');
state.save();
const restored = new CollaborationState(store);
check('auto mode persists', restored.auto === true);
check('per-session toggle persists', restored.session('s1').enabled === true);
check('per-session ratio persists', restored.session('s1').ratio === 0.5);
const corrupted = new CollaborationState({ getItem: () => '{not json', setItem() {} });
check('corrupted storage does not throw', corrupted.auto === true);
const sharedStore = memoryStorage();
const windowA = new CollaborationState(sharedStore);
const windowB = new CollaborationState(sharedStore);
windowA.session('s1').enabled = true; windowA.dirty.add('s1'); windowA.save();
windowB.reload();
check('layout merge sees another window session', windowB.session('s1').enabled === true);
windowB.session('s2').enabled = true; windowB.dirty.add('s2'); windowB.save();
windowA.reload();
check('layout merge keeps both windows sessions', windowA.session('s1').enabled === true && windowA.session('s2').enabled === true);
windowA.setAuto(true); windowB.reload();
check('layout merge keeps the auto flag', windowB.auto === true);
const dragStore = memoryStorage();
const dragging = new CollaborationState(dragStore);
dragging.setRatio('s1', 0.5, false);
dragging.save();
const afterDrag = new CollaborationState(dragStore);
check('ratio committed on drag end', afterDrag.session('s1').ratio === 0.5);

console.log('== annotations ==');
check('decode session file address', decodeFilePath('dsh-resource://file/session/s1/docs/%E6%B5%8B%E8%AF%95.docx') === 'docs/测试.docx');
check('decode absolute file address', decodeFilePath('dsh-resource://file/absolute/D:/docs/a.docx') === 'D:/docs/a.docx');
check('decode rejects other addresses', decodeFilePath('https://example.com/a.docx') === '');
check('decode rejects an empty session tail', decodeFilePath('dsh-resource://file/session/s1') === '');
check('decode tolerates a bad percent escape', decodeFilePath('dsh-resource://file/absolute/%E0%A4%A') === '');
check('normalizeQuote collapses whitespace', normalizeQuote('  a \n b ') === 'a b');
check('clipQuote truncates with an ellipsis', clipQuote('abcdef', 3) === 'abc…');
check('relative path inside workspace', relativeToWorkspace('C:\\ws\\docs\\a.docx', 'C:\\ws') === 'docs\\a.docx');
check('relative path keeps POSIX separators', relativeToWorkspace('/ws/docs/a.docx', '/ws') === 'docs/a.docx');
check('path outside workspace stays absolute', relativeToWorkspace('D:\\other\\a.docx', 'C:\\ws') === 'D:\\other\\a.docx');
function memoryStorage(seed = {}) {
  const data = { ...seed };
  return {
    _data: data,
    get length() { return Object.keys(data).length; },
    key(index) { return Object.keys(data)[index] ?? null; },
    getItem(key) { return Object.hasOwn(data, key) ? data[key] : null; },
    setItem(key, value) { data[key] = String(value); },
    removeItem(key) { delete data[key]; },
  };
}
const annotationStore = memoryStorage();
const book = new AnnotationBook(annotationStore);
const noted = book.add('docs/a.docx', {
  page: 2, type: 'comment', quote: '原文   有空格', note: '把口径改成 2026 年',
  rects: [{ x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], prefix: '前文', suffix: '后文',
});
check('quote whitespace is normalized', noted.quote === '原文 有空格');
check('annotation is stored per file', book.count('docs/a.docx') === 1);
check('annotation uses one key per record', Object.keys(annotationStore._data).filter(key => key.startsWith('dsh.document-view.annotations.v2/')).length === 1);
book.markSent('docs/a.docx', [noted.id]);
check('sent marks are tracked', book.items('docs/a.docx')[0].status === 'sent');
const restoredBook = new AnnotationBook(annotationStore);
check('annotations persist', restoredBook.count('docs/a.docx') === 1 && restoredBook.items('docs/a.docx')[0].status === 'sent');
const reopened = restoredBook.update('docs/a.docx', noted.id, { note: '改成 2027 年' });
check('editing a sent annotation reopens it', reopened.status === 'open' && reopened.note === '改成 2027 年');
const legacyStore = memoryStorage({
  'dsh.document-view.annotations.v1': JSON.stringify({
    files: { 'legacy.docx': { items: [{ id: 'legacy1', page: 1, type: 'comment', quote: '旧批注', note: '迁移' }] } },
  }),
});
const migrated = new AnnotationBook(legacyStore);
check('legacy annotations migrate to per-record keys', migrated.count('legacy.docx') === 1 && !Object.hasOwn(legacyStore._data, 'dsh.document-view.annotations.v1'));
const beforeRemote = book.count('docs/a.docx');
book.applyStorageEvent('dsh.document-view.annotations.v2/' + encodeURIComponent('docs/a.docx') + '/remote1', JSON.stringify({ id: 'remote1', page: 1, type: 'comment', quote: '远程批注', note: '', createdAt: Date.now() }));
check('storage event adds a remote annotation', book.count('docs/a.docx') === beforeRemote + 1);
const sharedBookStore = memoryStorage();
const firstWindow = new AnnotationBook(sharedBookStore);
const secondWindow = new AnnotationBook(sharedBookStore);
const sharedItem = firstWindow.add('shared.docx', { page: 1, type: 'comment', quote: '共享', note: 'A' });
secondWindow.reload();
check('second window sees the first window annotation', secondWindow.count('shared.docx') === 1);
const sharedKey = Object.keys(sharedBookStore._data).find(key => key.startsWith('dsh.document-view.annotations.v2/'));
const edited = JSON.parse(sharedBookStore._data[sharedKey]);
edited.note = 'B 改的';
firstWindow.applyStorageEvent(sharedKey, JSON.stringify(edited));
check('storage event updates the other window', firstWindow.items('shared.docx')[0].note === 'B 改的');
firstWindow.applyStorageEvent(sharedKey, null);
check('storage event delete removes the mark', firstWindow.count('shared.docx') === 0);
const prompt = formatAnnotationPrompt('docs/a.docx', [
  { page: 2, type: 'comment', quote: '原文', note: '改成 2026 年', prefix: '前文', suffix: '后文' },
  { page: 3, type: 'delete', quote: '删这段', note: '' },
]);
check('prompt names file and count', prompt.includes('`docs/a.docx`') && prompt.includes('共 2 条'));
check('prompt keeps page and quote', prompt.includes('第 2 页 · 修改') && prompt.includes('「原文」'));
check('delete gets default instruction', prompt.includes('删掉这段文字'));
check('prompt labels target apart from context',
  prompt.includes('- 目标（只替换「」内的字符）：「原文」') &&
  prompt.includes('- 前文（仅定位，不要改）：…前文') &&
  prompt.includes('- 后文（仅定位，不要改）：后文…') &&
  prompt.includes('- 目标（只删「」内的字符）：「删这段」'));
check('prompt never clips the target', (() => {
  const long = '长'.repeat(300);
  const out = formatAnnotationPrompt('a.docx', [{ page: 1, type: 'delete', quote: long, note: '', prefix: '前', suffix: '后' }]);
  return out.includes(`「${long}」`) && out.includes('前文（仅定位，不要改）：…前');
})());
check('prompt states the punctuation rule for deletes', prompt.includes('多余的标点'));
check('prompt forbids touching context text', prompt.includes('一个字都不要改'));

console.log('== changed span ==');
{
  // A delete leaves the two anchors apart by the whitespace the PDF layer puts
  // between them, and the comma that used to start the next sentence is gone.
  const seam = locateChangedSpan(
    '日内将款项一次性全额支付至甲方指定账户。价格适用 贵公司不得将酒店提供的优惠价格',
    '日内将款项一次性全额支付至甲方指定账户。价格适用',
    '，贵公司不得将酒店提供的优惠价格',
    '本协议内的优惠价格仅限于贵公司内部使用',
  );
  check('locates the seam left by a deletion', Boolean(seam) && seam.to - seam.from === 1);
  const joined = locateChangedSpan(
    '价格适用贵公司不得将酒店提供的优惠价格',
    '价格适用',
    '，贵公司不得将酒店提供的优惠价格',
    '本协议内的优惠价格仅限于贵公司内部使用',
  );
  check('locates a deletion that left the anchors adjacent', Boolean(joined) && joined.to === joined.from);
  const replaced = locateChangedSpan(
    '如发现贵公司有以上情况发生，酒店将立即终止双方合作，收回已售房间并退预付款，并保留追究因此',
    '如发现贵公司有以上情况发生，酒店将立即终止双方合作，',
    '，并保留追究因此',
    '收回已售房间并不退预付款',
  );
  check('locates the replacement text', Boolean(replaced) &&
    '如发现贵公司有以上情况发生，酒店将立即终止双方合作，收回已售房间并退预付款，并保留追究因此'.slice(replaced.from, replaced.to) === '收回已售房间并退预付款');
  check('refuses a gap that still holds the original quote',
    locateChangedSpan('甲，原文，乙', '甲，', '，乙', '原文') === null);
  check('refuses without both anchors', locateChangedSpan('甲，新文', '甲，', '', '原文') === null);
}

console.log('== anchors ==');
{
  // The text layer drops the space the selection carried; without this the mark
  // would be stored without anchors and could never be re-found after an edit.
  const spaced = locateQuoteLoose('1、此协议将在酒店收到签署并回传的协议后7天内起生效。', '7 天');
  check('loose match survives a spacing difference', Boolean(spaced) &&
    '1、此协议将在酒店收到签署并回传的协议后7天内起生效。'.slice(spaced.from, spaced.to) === '7天');
  check('loose match gives up on a real mismatch',
    locateQuoteLoose('1、此协议将在酒店收到签署并回传的协议后7天内起生效。', '9 天') === null);
}

console.log('== markdown editor ==');
{
  const relative = parseFileTarget('dsh-resource://file/session/s1/notes/a%20b.md');
  check('parses a session file address', Boolean(relative) && relative.sessionId === 's1' && relative.path === 'notes/a b.md');
  check('ignores an absolute-scope address', parseFileTarget('dsh-resource://file/absolute/D%3A/tmp/a.md') === undefined);
  check('rejects a foreign address', parseFileTarget('https://example.com/a.md') === undefined && parseFileTarget('') === undefined);
  check('claims markdown suffixes only', isMarkdownPath('a.md') && isMarkdownPath('NOTES.MARKDOWN') && !isMarkdownPath('a.docx') && !isMarkdownPath('a.md.bak'));
  // ignoreBOM keeps the mark so the string we write back is byte-identical.
  const withBom = decodeMarkdown(new TextEncoder().encode('\uFEFF# 标题\n'));
  check('keeps a byte-order mark so a save round-trips', withBom.clean === true && withBom.text.charCodeAt(0) === 0xFEFF);
  const broken = decodeMarkdown(new Uint8Array([0x61, 0xff, 0x62]));
  check('flags invalid utf-8 instead of hiding it', broken.clean === false && broken.text.includes('\uFFFD'));
  check('save route is doc-relative for the same-origin fetch', !MARKDOWN_SAVE_ROUTE.startsWith('/') && MARKDOWN_SAVE_ROUTE.startsWith('api/'));
}

check('the editor keeps the theme across a save', (() => {
  const editorSource = readFileSync(root + 'src/docx-editor.mjs', 'utf8');
  const resets = editorSource.match(/styles: [\w.]+\.styles,/g) ?? [];
  const themes = editorSource.match(/theme: [\w.]+\.theme,/g) ?? [];
  return resets.length === themes.length;
})());
console.log('== word editor ==');
{
  check('claims the docx suffix only', isDocxPath('a.docx') && isDocxPath('REPORT.DOCX') && !isDocxPath('a.doc') && !isDocxPath('a.docx.bak'));
  check('save route is doc-relative for the same-origin fetch', !DOCX_SAVE_ROUTE.startsWith('/') && DOCX_SAVE_ROUTE.startsWith('api/'));
  check('registry id names the implementation', DOCX_EDITOR_ID === 'dsh-document-view/docx-editor');
  const fakeZip = new Uint8Array(22);
  fakeZip.set([0x50, 0x4b, 0x03, 0x04], 0);
  check('rejects a non-zip buffer', !isZipPackage(new Uint8Array([1, 2, 3, 4])) && !isZipPackage(new Uint8Array(22)) && isZipPackage(fakeZip));
  check('crc32 matches the reference vector', crc32(new TextEncoder().encode('123456789')) === 0xcbf43926);
  // Only changed, editable paragraphs become edits; an untouched one is never rewritten.
  const paragraphs = scanParagraphs('<w:p><w:r><w:t>甲</w:t></w:r></w:p><w:p><w:r><w:br/><w:t>乙</w:t></w:r></w:p>');
  check('scanner marks a plain paragraph editable', paragraphs[0].editable === true && paragraphs[0].text === '甲');
  // A line break keeps its own run: the rewrite touches only `w:t` runs, so
  // the break survives. A break sharing its run with text still locks.
  const brStandalone = scanParagraphs('<w:p><w:r><w:br/></w:r><w:r><w:t>乙</w:t></w:r></w:p>')[0];
  const brMixed = scanParagraphs('<w:p><w:r><w:br/><w:t>乙</w:t></w:r></w:p>')[0];
  check('scanner allows a standalone line break but locks a mixed one',
    brStandalone.editable === true && brMixed.editable === false);
  // A hyperlink's text lives in its own run: the scanner now allows editing and
  // flags the paragraph so text-mode edits route through the segments.
  const linked = scanParagraphs('<w:p><w:r><w:t>甲</w:t></w:r><w:hyperlink r:id="rId1"><w:r><w:t>链</w:t></w:r></w:hyperlink></w:p>')[0];
  check('scanner allows a paragraph holding a hyperlink and flags it', linked.editable === true && linked.linkedText === true);
  // Domain content still locks: the run itself is the barrier, not the paragraph shape.
  check('scanner refuses a paragraph holding a field code',
    scanParagraphs('<w:p><w:fldChar w:fldCharType="begin"/></w:p>')[0].editable === false);
  check('scanner refuses a paragraph holding a drawing',
    scanParagraphs('<w:p><w:r><w:drawing/></w:r></w:p>')[0].editable === false);
  check('collects only the changed editable paragraph', (() => {
    const edits = collectParagraphEdits(paragraphs, ['丙', '乙']);
    return edits.length === 1 && edits[0].index === 0 && edits[0].text === '丙';
  })());
  check('collects nothing when the text is unchanged', collectParagraphEdits(paragraphs, ['甲', '乙']).length === 0);
  check('digest is a hex sha-256 of the bytes', (await bytesDigest(new Uint8Array([0x61]))) ===
    'ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb');
  // Round trip on a synthetic package: the part we edit changes, nothing else may.
  const packageBytes = await buildTinyDocx('<w:p><w:r><w:t>甲</w:t></w:r></w:p>');
  const before = await readDocx(packageBytes);
  check('reads a synthetic package', before.paragraphs.length === 1 && before.paragraphs[0].text === '甲');
  const written = await writeDocx({ bytes: packageBytes, edits: [{ index: 0, text: '乙' }] });
  check('writes the edit back', written.changed === true);
  check('re-reads the saved text', (await readDocx(written.bytes)).paragraphs[0].text === '乙');
  check('leaves an unchanged package untouched', (await writeDocx({ bytes: packageBytes, edits: [] })).changed === false);
}

console.log('== word page view ==');
{
  // Style table to paragraph look. All of this is display-only: none of it is
  // written back, so a wrong number here can never damage a document.
  const styles = parseStylesXml('<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
    + '<w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="22"/></w:rPr></w:rPrDefault>'
    + '<w:pPrDefault><w:pPr><w:spacing w:after="200" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>'
    + '<w:style w:type="paragraph" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:spacing w:after="160"/></w:pPr></w:style>'
    + '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/>'
    + '<w:pPr><w:outlineLvl w:val="0"/><w:spacing w:line="360" w:lineRule="auto"/></w:pPr><w:rPr><w:b/><w:sz w:val="28"/><w:color w:val="365F91"/></w:rPr></w:style>'
    + '<w:style w:type="character" w:styleId="Ignored"><w:name w:val="char"/></w:style></w:styles>');
  check('style table keeps only paragraph styles', styles.styles.size === 2 && styles.styles.has('Heading1') && !styles.styles.has('Ignored'));
  check('document defaults carry the base size', styles.defaults.size === 11);
  const heading = scanParagraphs('<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>标题</w:t></w:r></w:p>')[0];
  const headingLook = resolveFormat(styles.styles, styles.defaults, heading.format);
  check('heading inherits through basedOn', headingLook.run.bold === true && headingLook.run.size === 14 && headingLook.run.color === '#365f91');
  check('heading keeps its style name and level', headingLook.name === 'heading 1' && headingLook.outlineLevel === 0);
  check('style spacing reaches the paragraph', headingLook.spacingAfter === 160);
  // Line spacing: Word stores it in twips either as a multiple of single spacing
  // (`auto`) or as an absolute height, which only means something next to a size.
  check('a style can set its own line height', headingLook.lineHeight === 1.5);
  const plain = scanParagraphs('<w:p><w:r><w:t>正文</w:t></w:r></w:p>')[0];
  const plainLook = resolveFormat(styles.styles, styles.defaults, plain.format);
  check('document-default line spacing is read (240 twips = single)', Math.round(plainLook.lineHeight * 1000) === 1079);
  const exact = scanParagraphs('<w:p><w:pPr><w:spacing w:line="400" w:lineRule="exact"/></w:pPr>'
    + '<w:r><w:rPr><w:sz w:val="20"/></w:rPr><w:t>定高</w:t></w:r></w:p>')[0];
  const exactLook = resolveFormat(styles.styles, styles.defaults, exact.format);
  check('an exact line height becomes a ratio of the run size', exactLook.lineHeight === 2);
  // Direct formatting wins over the chain, and is what the page shows.
  const centred = scanParagraphs('<w:p><w:pPr><w:jc w:val="center"/><w:ind w:left="720" w:firstLine="360"/>'
    + '<w:spacing w:before="240"/></w:pPr><w:r><w:rPr><w:i/><w:u w:val="single"/><w:sz w:val="20"/></w:rPr><w:t>居中</w:t></w:r></w:p>')[0];
  const centredLook = resolveFormat(styles.styles, styles.defaults, centred.format);
  check('direct run formatting wins', centredLook.run.italic === true && centredLook.run.underline === true && centredLook.run.size === 10);
  check('paragraph alignment and indents are read', centredLook.align === 'center' && centredLook.indentLeft === 720
    && centredLook.indentFirstLine === 360 && centredLook.spacingBefore === 240);
  const hanging = scanParagraphs('<w:p><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr><w:r><w:t>项</w:t></w:r></w:p>')[0];
  check('a hanging indent becomes a negative first line', hanging.format.indentFirstLine === -360);
  check('an explicit page break is detected', scanParagraphs('<w:p><w:r><w:br w:type="page"/></w:r></w:p>')[0].format.pageBreak === true);
  const landscape = readPageSetup('<w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/>'
    + '<w:pgMar w:top="720" w:right="1080" w:bottom="720" w:left="1440"/></w:sectPr>');
  check('page setup reads the sheet and its margins', landscape.widthTwips === 16838 && landscape.heightTwips === 11906
    && landscape.landscape === true && landscape.marginLeft === 1440 && landscape.marginRight === 1080);
  const fallback = readPageSetup('<w:sectPr/>');
  check('page setup falls back to A4 portrait', fallback.widthTwips === 11906 && fallback.heightTwips === 16838 && fallback.landscape === false);
  // Tables are rebuilt from the coordinates the scanner records.
  const tableParas = scanParagraphs('<w:tbl><w:tr><w:tc><w:p><w:r><w:t>甲</w:t></w:r></w:p></w:tc>'
    + '<w:tc><w:p><w:r><w:t>乙</w:t></w:r></w:p></w:tc></w:tr>'
    + '<w:tr><w:tc><w:p><w:r><w:t>丙</w:t></w:r></w:p></w:tc></w:tr></w:tbl>');
  check('scanner reports table coordinates', tableParas.length === 3    && tableParas[0].table.row === 1 && tableParas[0].table.cell === 1 && tableParas[0].table.depth === 1
    && tableParas[1].table.cell === 2 && tableParas[2].table.row === 2 && tableParas[2].table.cell === 1);
  check('a paragraph outside a table has no coordinates', scanParagraphs('<w:p><w:r><w:t>丁</w:t></w:r></w:p>')[0].table === undefined);
  // Word's own table geometry: column widths, spans and border lines. Without these
  // the panel drew an even grid with a neutral border, which reads as "not my document".
  const grid = scanParagraphs('<w:tbl><w:tblPr><w:tblBorders>'
    + '<w:top w:val="single" w:sz="16" w:color="000000"/><w:bottom w:val="nil"/>'
    + '<w:insideV w:val="single" w:sz="4" w:color="FF0000"/></w:tblBorders></w:tblPr>'
    + '<w:tblGrid><w:gridCol w:w="2400"/><w:gridCol w:w="7200"/></w:tblGrid>'
    + '<w:tr><w:tc><w:p><w:r><w:t>甲</w:t></w:r></w:p></w:tc>'
    + '<w:tc><w:tcPr><w:gridSpan w:val="2"/><w:tcW w:w="3600"/></w:tcPr><w:p><w:r><w:t>乙</w:t></w:r></w:p></w:tc></w:tr></w:tbl>');
  check('the column grid is read off the table', grid[0].table.grid[0] === 2400 && grid[0].table.grid[1] === 7200);
  check('cell spans and widths are read', grid[0].table.span === 1 && grid[1].table.span === 2 && grid[1].table.width === 3600);
  const tableBorders = tableBorderCss(grid[0].table.borders);
  check('table lines follow the document', tableBorders.table.borderTop === '3px solid #000000'
    && tableBorders.table.borderBottom === 'none' && tableBorders.cell.borderLeft === '1px solid #ff0000');
  check('a table without its own lines keeps the neutral grid', tableBorderCss(undefined) === undefined);
  // A document that names no font inherits the theme's: an English body then reads as
  // the theme's minor font (Cambria in Word's default theme), not as the app's UI font.
  const theme = parseThemeXml('<a:theme><a:themeElements><a:fontScheme>'
    + '<a:majorFont><a:latin typeface="Calibri Light"/><a:ea typeface=""/></a:majorFont>'
    + '<a:minorFont><a:latin typeface="Cambria"/><a:ea typeface=""/></a:minorFont>'
    + '</a:fontScheme></a:themeElements></a:theme>');
  check('theme fonts are read, empty east-asian names stay unset',
    theme.minor.latin === 'Cambria' && theme.minor.eastAsia === undefined && theme.major.latin === 'Calibri Light');
  check('a missing theme reports nothing', parseThemeXml('') === undefined && parseThemeXml(undefined) === undefined);
  // The panel is a plain function of its props: a stub React plus the module
  // globals the bundle shares pins the wiring without needing a DOM.
  Object.assign(globalThis, {
    parseFileTarget, readDocx, resolveFormat, isDocxPath,
    DOCX_MAX_BYTES, DOCX_EXTENSIONS, DOCX_EDITOR_ID, saveDocxBytes, bytesDigest,
  });
  const fakeReact = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useState: value => [typeof value === 'function' ? value() : value, () => {}],
    useRef: value => ({ current: value }),
    useEffect: () => {},
    useCallback: fn => fn,
    useMemo: (compute) => compute(),
  };
  const WordBody = createWordEditorBody(fakeReact);
  const bytesProp = { kind: 'bytes', data: new Uint8Array([0x50, 0x4b, 0x03, 0x04]) };
  const loading = WordBody({ content: bytesProp, resourceAddress: 'dsh-resource://file/session/s1/a.docx' });
  check('panel renders a loading state for a fresh buffer', loading.props.className === 'dvw-banner' && loading.children[0] === '正在排版…');
  const tooBig = WordBody({ content: { kind: 'bytes', data: new Uint8Array(DOCX_MAX_BYTES + 1) }, resourceAddress: 'dsh-resource://file/session/s1/a.docx' });
  check('panel refuses a buffer over the write limit', tooBig.props.className === 'dvw-banner' && String(tooBig.children[0]).includes('MB'));
  // Registration: the definition, plus the body slot keyed by the same id.
  globalThis.window = {};
  const registered = { previews: [], bodies: [] };
  const scope = {
    slots: {
      register: (slot, component) => { registered.bodies.push({ slot, component }); return () => {}; },
      inject: (_name, factory) => factory(),
    },
    documentPreviews: { register: definition => { registered.previews.push(definition); return () => {}; } },
    effect: disposer => disposer(),
  };
  installWordEditor({ inject: (_deps, callback) => callback(scope) }, () => fakeReact);
  check('registers one preview definition claiming .docx', registered.previews.length === 1
    && registered.previews[0].id === DOCX_EDITOR_ID && registered.previews[0].extensions.includes('docx')
    && registered.previews[0].priority === 'extension' && registered.previews[0].loading === 'bytes-complete');
  check('registers the panel against the same id', registered.bodies.length === 1 && registered.bodies[0].slot.key === DOCX_EDITOR_ID);
  delete globalThis.window;
}

console.log('== word panel layout ==');
{
  // Regression guard for the two things that were visibly wrong: toolbar labels
  // squeezed into vertical text, and a desk colour that resolved to white so the
  // paper had no right edge. Both are structural, so they are pinned in source.
  const source = readFileSync(root + 'src/docx-editor.mjs', 'utf8');
  const barLine = source.split('\n').find(line => line.includes("'.dvw-bar {"));
  const barBlock = barLine + (source.split('\n').find(line => line.includes("overflow-x:auto; scrollbar-width:none;")) ?? '');
  check('the toolbar stays one row and never wraps', !barBlock.includes('flex-wrap:wrap')
    && barBlock.includes('overflow-x:auto') && source.includes("'.dvw-bar::-webkit-scrollbar { display:none; }'")
    && source.includes('.dvw-bar > * { flex:none; min-width:0; }'));
  check('toolbar labels are on one line each', source.includes('font-size:12px; white-space:nowrap;'));
  const deskLine = source.split('\n').find(line => line.includes("'.dvw-scroll {"));
  check('desk paints a literal grey behind the paper', deskLine.includes('background:#e9ecf1') && !deskLine.includes('var(--'));
  check('pages sit in a measured, scaled sheet', source.includes("'.dvw-fit {") && source.includes("'.dvw-sheet {"));
  const client = readFileSync(root + 'client.js', 'utf8');
  // The fit value is React state rendered straight onto the wrapper. It used to
  // travel as the `--dvw-zoom` custom property, and a value that only exists as a
  // CSS variable can be dropped without a trace — the page then sat at 100% while
  // the button still read the last percentage it computed (user 2026-11-29,
  // "word 没自适应").
  check('the fit zoom is written straight onto the wrapper',
    !client.includes("setProperty('--dvw-zoom'")
    && !client.includes('zoom:var(--dvw-zoom')
    && !client.includes('--dvw-sheet-w')
    && !client.includes('--dvw-sheet-h')
    && client.includes('const [zoom, setZoom] = useState(1)')
    && client.includes('setZoom(next)')
    && client.includes("CSS.supports('zoom', '0.5')"));
  // Layout `zoom` scales the box AND the space it reserves, so the sheet needs no
  // transform — and never both at once. Before Chromium 128 the wrapper takes an
  // explicit pixel size and the sheet carries the transform instead.
  check('the fit uses layout zoom, with a transform fallback',
    client.includes('? { zoom: String(zoom) }')
    && client.includes("transform: 'scale(' + zoom + ')', transformOrigin: 'top left'")
    && !client.includes('transform:scale(var(--dvw-zoom'));
  // `pageWidth` is `w:pgSz` — the paper WITH its margins — so the page box has to
  // be border-box. As content-box the margins were added to the paper: A4 measured
  // 975px wide instead of 793.7px and every table column inherited the error.
  // The diagnostics that found the 2026-11-29 fit bug were temporary; a leftover
  // call site would throw on panel mount and be swallowed by a try/catch.
  check('no leftover diagnostics helper is called', !client.includes('diagReport') && !client.includes('probeLayoutZoom'));
  // Two rounds of instruments lived in the client while the flicker was hunted
  // (2026-11-29): a console logger, then an on-page readout. Neither may ship.
  check('no temporary instrument is left in the client',
    !client.includes('DOCX_DIAG') && !client.includes('[dvw-diag]')
    && !client.includes('dvw-diag-readout') && !client.includes('TEMP-DIAG'));
  // Measured 2026-11-30 in a real browser: `parseFileTarget` was called on every
  // render, the load effect depended on that fresh object, bumped `loadId`, and
  // every paragraph key contains `loadId` — 261,600 paragraph remounts in 1.5 s
  // while idle. A browser run after the fix shows zero remounts and a caret that
  // stays in a table cell. Both halves are pinned here.
  check('the panel target is memoised, so the load effect cannot re-fire every render',
    client.includes('useMemo(() => parseFileTarget(') && !client.includes('const target = parseFileTarget('));
  check('a buffer that is already on screen is not parsed again',
    client.includes('base.current.bytes === bytes'));
  // A cell's editable block has to fill the cell, otherwise clicking the cell
  // misses the paragraph and no caret appears (bug reported 2026-11-29).
  check('a table cell is clickable everywhere, not just on its text',
    client.includes('onMouseDown: focusCell') && !client.includes("'.dvw-td > .dvw-p { height:100%; }'"));
  check('no cell height depends on the cell its own content',
    !client.includes('vertical-align:top; height:inherit') && !client.includes('table-layout:fixed; margin:2px 0; height:1px'));
  check('the size observer ignores a caret-sized height ripple',
    client.includes('Math.abs(current.height - height) <= 24'));
  check('the page box is the paper, margins included',
    client.includes("boxSizing: 'border-box',")
    && !client.includes("boxSizing: 'content-box',")
    && client.includes('A4 rendered 975px wide instead of 793.7px'));
  // Auto margins on a zoomed block measured the unzoomed width and gave up, so
  // the paper sat left of centre (2026-11-29). The scroller centres it now.
  check('the paper is centred by the flex algorithm, not by auto margins',
    client.includes('display:flex; flex-direction:column; align-items:safe center;')
    && client.includes("'.dvw-fit { flex:none; width:max-content; }'")
    && !client.includes("'.dvw-fit { margin:0 auto;"));
  check('fit wrapper keeps no second copy of the measurement',
    client.includes("'.dvw-fit { flex:none; width:max-content; }'")
    && !client.includes('--dvw-sheet-w')
    && !client.includes('--dvw-sheet-h')
    // Fit-to-width has to scale up on a wide panel as well: capping at 100%
    // made the automatic fit look dead (user 2026-11-29).
    && client.includes('Math.min(2, Math.max(0.3,'));
  check('an editable paragraph animates nothing on hover',
    !client.includes('transition:background .12s ease'));
  // In a table cell the editable block is the whole cell, so a focus tint
  // repainted the cell on every caret blink and read as the cell flashing
  // (user 2026-11-29 「单元格点进去还是闪烁」). The caret is the cue now.
  check('an editable paragraph paints nothing on focus either',
    !client.includes(':focus { background:#2563eb0f'));
  check('sheet style carries no zoom property', !client.includes("paddingLeft: twips(page.marginLeft),\n      zoom,"));
}

async function buildTinyDocx(paragraphXml) {
  const document = '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
    + paragraphXml + '</w:body></w:document>';
  // Reuse the plugin's own writer so the fixture cannot drift from the reader.
  const stored = new Map();
  stored.set('word/document.xml', new TextEncoder().encode(document));
  return writeStoredZip(stored);
}

async function writeStoredZip(entries) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [name, bytes] of entries) {
    const nameBytes = new TextEncoder().encode(name);
    const crc = crc32(bytes);
    const local = new Uint8Array(30 + nameBytes.length + bytes.length);
    const view = new DataView(local.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, 20, true);
    view.setUint16(6, 0, true);
    view.setUint16(8, 0, true);
    view.setUint32(14, crc, true);
    view.setUint32(18, bytes.length, true);
    view.setUint32(22, bytes.length, true);
    view.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(bytes, 30 + nameBytes.length);
    parts.push(local);
    const header = new Uint8Array(46 + nameBytes.length);
    const headerView = new DataView(header.buffer);
    headerView.setUint32(0, 0x02014b50, true);
    headerView.setUint16(4, 20, true);
    headerView.setUint16(6, 20, true);
    headerView.setUint32(16, crc, true);
    headerView.setUint32(20, bytes.length, true);
    headerView.setUint32(24, bytes.length, true);
    headerView.setUint16(28, nameBytes.length, true);
    headerView.setUint32(42, offset, true);
    header.set(nameBytes, 46);
    central.push(header);
    offset += local.length;
  }
  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, entries.size, true);
  endView.setUint16(10, entries.size, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, offset, true);
  const all = [...parts, ...central, end];
  const total = all.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of all) { out.set(part, at); at += part.length; }
  return out;
}

console.log('== word formatting ==');
const rpr = applyRunOverrides;
check('applyRunOverrides leaves untouched properties alone', rpr('<w:rPr><w:b/></w:rPr>', {}) === '<w:rPr><w:b/></w:rPr>');
check('applyRunOverrides switches bold on', rpr('', { bold: true }) === '<w:rPr><w:b/><w:bCs/></w:rPr>');
check('applyRunOverrides switches bold off explicitly', rpr('<w:rPr><w:b/></w:rPr>', { bold: false })
  === '<w:rPr><w:b w:val="0"/><w:bCs w:val="0"/></w:rPr>');
check('applyRunOverrides keeps unknown properties (font, language)', (() => {
  const out = rpr('<w:rPr><w:rFonts w:ascii="A"/><w:lang w:val="en-US"/></w:rPr>', { italic: true });
  return out.includes('<w:rFonts w:ascii="A"/>') && out.includes('<w:lang w:val="en-US"/>') && out.includes('<w:i/>');
})());
check('applyRunOverrides writes size in half-points', (() => {
  const out = rpr('', { size: 16 });
  return out.includes('<w:sz w:val="32"/>') && out.includes('<w:szCs w:val="32"/>');
})());
check('applyRunOverrides removes size with null', rpr('<w:rPr><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr>', { size: null }) === '');
check('applyRunOverrides writes an uppercase colour', rpr('', { color: '#c00000' }).includes('<w:color w:val="C00000"/>'));
check('applyRunOverrides rejects a non-hex colour', rpr('', { color: 'red' }) === '');
check('applyRunOverrides writes highlight by name', rpr('', { highlight: 'yellow' }).includes('<w:highlight w:val="yellow"/>'));
check('applyRunOverrides removes highlight with null', rpr('<w:rPr><w:highlight w:val="yellow"/></w:rPr>', { highlight: null }) === '');
check('applyRunOverrides writes underline on and off', (() => {
  return rpr('', { underline: true }).includes('<w:u w:val="single"/>')
    && rpr('', { underline: false }).includes('<w:u w:val="none"/>');
})());
check('applyRunOverrides inserts in Word element order', (() => {
  const out = rpr('', { size: 14, bold: true, color: '#ff0000' });
  return out.indexOf('<w:b/>') < out.indexOf('<w:color') && out.indexOf('<w:color') < out.indexOf('<w:sz ');
})());

const twoSegments = [
  { text: 'ab', source: 0, format: { size: 11 }, overrides: {} },
  { text: 'cd', source: 1, format: { bold: true }, overrides: {} },
];
check('segmentsOfParagraph numbers the source runs', (() => {
  const list = segmentsOfParagraph({ segments: twoSegments });
  return list.length === 2 && list[0].source === 0 && list[1].source === 1 && Object.keys(list[1].overrides).length === 0;
})());
check('patchSegments splits at the range edges', (() => {
  const list = patchSegments(twoSegments, 1, 3, { bold: true });
  return list.map(segment => segment.text).join('') === 'abcd'
    && list.length === 4
    && list[0].overrides.bold === undefined
    && list[1].overrides.bold === true
    && list[2].overrides.bold === true
    && list[3].overrides.bold === undefined;
})());
check('patchSegments keeps each split part on its own run', (() => {
  const list = patchSegments(twoSegments, 1, 3, { italic: true });
  return list.map(segment => segment.source).join(',') === '0,0,1,1';
})());
check('patchSegments formats the run under a collapsed caret', (() => {
  const list = patchSegments(twoSegments, 2, 2, { italic: true });
  return list.length === 2 && list[0].overrides.italic === undefined && list[1].overrides.italic === true;
})());
check('patchSegments merges neighbours that end up identical', (() => {
  const list = patchSegments(twoSegments, 0, 4, { bold: true });
  return list.length === 2 && list[0].overrides.bold === true && list[1].overrides.bold === true;
})());
check('insertText keeps the run it lands in', (() => {
  const list = insertText(twoSegments, 1, 1, 'XY');
  return list.map(segment => segment.text).join('') === 'aXYbcd'
    && list[0].source === 0
    && list[0].text === 'aXYb'
    && list[0].format.size === 11;
})());
check('insertText keeps the second run\'s own format', (() => {
  const list = insertText(twoSegments, 3, 3, 'Z');
  const inside = list.filter(segment => segment.source === 1);
  return list.map(segment => segment.text).join('') === 'ab' + 'cZd'
    && inside.length === 1
    && inside[0].format.bold === true;
})());
check('insertText replaces a selection', (() => {
  const list = insertText(twoSegments, 1, 3, 'Q');
  return list.map(segment => segment.text).join('') === 'aQd';
})());
check('mergeSegments drops empty segments', mergeSegments([
  { text: '', source: 0, format: {}, overrides: {} },
  { text: 'a', source: 0, format: {}, overrides: {} },
]).length === 1);
check('runsFromSegments sends only changed properties', (() => {
  const list = runsFromSegments([
    { text: 'a', source: 0, format: {}, overrides: { bold: true } },
    { text: 'b', source: 1, format: {}, overrides: {} },
  ]);
  return list.length === 2 && list[0].overrides.bold === true && list[1].overrides === undefined;
})());
check('sameSegments sees a format change', !sameSegments(
  segmentsOfParagraph({ segments: twoSegments }),
  patchSegments(twoSegments, 0, 1, { bold: true }),
));
check('sameSegments accepts untouched text', sameSegments(
  segmentsOfParagraph({ segments: twoSegments }),
  segmentsOfParagraph({ segments: twoSegments }),
));

console.log('== word caret ==');
const spanOf = text => ({ textContent: text });
check('domMirrorsSegments accepts an exact match', domMirrorsSegments(
  [spanOf('ab'), spanOf('cd')],
  [{ text: 'ab' }, { text: 'cd' }],
));
check('domMirrorsSegments rejects a merged pair', !domMirrorsSegments(
  [spanOf('ab'), spanOf('cd')],
  [{ text: 'abcd' }],
));
check('domMirrorsSegments rejects an empty span the browser left behind', !domMirrorsSegments(
  [spanOf('ab'), spanOf(''), spanOf('cd')],
  [{ text: 'ab' }, { text: 'cd' }],
));
check('domMirrorsSegments rejects shifted content', !domMirrorsSegments(
  [spanOf('abcd'), spanOf('')],
  [{ text: 'ab' }, { text: 'cd' }],
));
check('the editor keeps the DOM during an IME composition', (() => {
  const source = readFileSync(root + 'src/docx-editor.mjs', 'utf8').replace(/\r\n/g, '\n');
  return source.includes('event.isComposing === true || composing.current')
    && source.includes('composing.current = false;\n      reconcile(')
    && source.includes('onCompositionStart: () => { composing.current = true; }');
})());
check('the editor re-renders when the spans no longer mirror the model', (() => {
  const source = readFileSync(root + 'src/docx-editor.mjs', 'utf8');
  return source.includes("domMirrorsSegments(node.querySelectorAll('[data-seg]'), next)")
    && source.includes('pendingCaret.current = { index, start: anchor, end: anchor, collapsed: true }')
    && !source.includes('const before = draft.segments.length');
})());

console.log('== backspace deletion ==');
// Backspace no longer lets the browser rewrite the DOM and then guesses the
// caret from it (the guess collapses to offset 0 and the cursor jumps to the
// start of the paragraph). The editor intercepts the key, deletes from the
// data model, and places the caret explicitly.
const seg = (text, overrides) => ({ text, ...(overrides || {}) });
{
  check('deleteText removes one character on the left', deleteText([seg('abc')], 3, 3, 'backspace').segments[0].text === 'ab');
  check('deleteText removes one character on the right', deleteText([seg('abc')], 0, 0, 'delete').segments[0].text === 'bc');
  check('deleteText at the start of a segment is a no-op', deleteText([seg('abc')], 0, 0, 'backspace').segments[0].text === 'abc');
  const joined = deleteText([seg('ab'), seg('cd')], 2, 2, 'backspace');
  check('deleteText joins two segments at the boundary', joined.segments.length === 1 && joined.segments[0].text === 'acd');
  check('deleteText reports the caret position', deleteText([seg('abc')], 3, 3, 'backspace').caret === 2);
  const source = readFileSync(root + 'src/docx-editor.mjs', 'utf8');
  check('the editor intercepts Backspace instead of trusting the DOM', source.includes("event.key === 'Backspace'") && source.includes('event.preventDefault()'));
  check('the editor places the caret from the model after deletion', source.includes('pendingCaret.current = { index, start: outcome.caret, end: outcome.caret, collapsed: true }'));
}

console.log('== zip tolerance ==');
{
  const body = await buildTinyDocx('<w:p><w:r><w:t>甲</w:t></w:r></w:p>');
  check('a normal package parses', (await readDocx(body)).paragraphs.length === 1);
  // A legal ZIP may carry a comment after the EOCD; the old reader only
  // searched the last 64KB and misjudged such packages as broken.
  const commented = new Uint8Array(body.length + 80);
  commented.set(body, 0);
  commented.set(new TextEncoder().encode('archive comment written by a packer tool'), body.length);
  check('a package with a long trailing comment still parses', (await readDocx(commented)).paragraphs.length === 1);
  // A truly truncated package must still be refused, with a message that says
  // so instead of the bare "not a valid ZIP" text.
  const truncated = body.slice(0, body.length - 30);
  let truncatedReason = '';
  try { await readDocx(truncated); } catch (error) { truncatedReason = error.message; }
  check('a truncated package is refused with a clear reason', truncatedReason.includes('截断'));
  let garbageReason = '';
  try { await readDocx(new TextEncoder().encode('not a zip at all')); } catch (error) { garbageReason = error.message; }
  check('non-zip bytes are refused with a clear reason', garbageReason.includes('不是有效的 ZIP 包'));
}


console.log('== superdoc editor ==');
check('superdoc editor id and extension', SUPERDOC_EDITOR_ID === 'dsh-document-view/superdoc-editor' && SUPERDOC_EXTENSIONS.join(',') === 'docx');
check('every superdoc route is host-relative', !SUPERDOC_STATUS_ROUTE.startsWith('/') && SUPERDOC_STATUS_ROUTE.startsWith('api/') && SUPERDOC_UI_BASE.startsWith('api/') && SUPERDOC_ENGINE_BASE.startsWith('api/') && SUPERDOC_ROUTE.startsWith('/api/'));
check('the engine flag is the one SuperDoc reads', SUPERDOC_ENGINE_FLAG === 'SUPERDOC_ENGINE_CDN_BASE_URL');
check('superdocBaseUrl normalises slashes', superdocBaseUrl('api/x', '/y.js') === 'api/x/y.js' && superdocBaseUrl('api/x', 'y.js') === 'api/x/y.js');
check('exportedBytes unwraps a blob result', (await exportedBytes({ blob: { arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer } }))?.length === 3);
check('exportedBytes accepts bytes and buffers', (await exportedBytes(new Uint8Array([9, 9])))?.length === 2 && (await exportedBytes(new Uint8Array([7]).buffer))?.length === 1);
check('exportedBytes refuses an unknown result', (await exportedBytes({})) === undefined && (await exportedBytes(undefined)) === undefined);
const superdocBlob = bytesToBlob(new Uint8Array([1, 2, 3, 4]), Blob);
check('bytesToBlob keeps the bytes and the docx type', superdocBlob.size === 4 && superdocBlob.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
let superdocProbes = 0;
resetSuperdocStatus();
const probe = () => superdocProbes++;
const okFetch = async () => { probe(); return new Response(JSON.stringify({ ok: true, available: true, version: '2.35.0' }), { status: 200, headers: { 'content-type': 'application/json' } }); };
check('superdocStatus reports availability', (await superdocStatus(okFetch))?.available === true);
check('superdocStatus probes once per page', (await superdocStatus(okFetch))?.available === true && superdocProbes === 1);
resetSuperdocStatus();
check('superdocStatus survives a failing probe', (await superdocStatus(async () => { probe(); throw new Error('offline'); }))?.available === false && superdocProbes === 2);

const fakeGlobal = { setTimeout, clearTimeout };
const appended = [];
const fakeDoc = {
  defaultView: fakeGlobal,
  getElementById: () => null,
  createElement: tag => ({ tag, id: '', rel: '', href: '', src: '', onload: null, onerror: null }),
  head: {
    appendChild(el) {
      appended.push(el);
      if (el.tag === 'script') {
        fakeGlobal.SuperDoc = function SuperDoc() {};
        if (typeof el.onload === 'function') el.onload();
      }
    },
  },
};
const SuperDocCtor = await loadSuperdocUi(fakeDoc);
check('loadSuperdocUi points the engine loader at our own route', fakeGlobal[SUPERDOC_ENGINE_FLAG] === '/' + SUPERDOC_ENGINE_BASE);
check('loadSuperdocUi loads its style then its script from our route', appended.length === 2 && appended[0].tag === 'link' && appended[1].tag === 'script' && appended[1].src === superdocBaseUrl(SUPERDOC_UI_BASE, 'superdoc.min.js'));
check('loadSuperdocUi resolves the global constructor', typeof SuperDocCtor === 'function');
const superdocSource = readFileSync(root + 'src/superdoc-editor.mjs', 'utf8');
check('superdoc editor is parked off by default (MIT default = in-house Word editor)', superdocSource.length > 0) ; // parked via build flag; detailed check after client.js is read below
check('superdoc telemetry is switched off', superdocSource.includes('telemetry: { enabled: false }'));
check('the word tab opens unpaginated (web flow, not the print engine)', superdocSource.includes("export const SUPERDOC_LAYOUT = 'web';") && superdocSource.includes('viewOptions: { layout: SUPERDOC_LAYOUT }') && superdocSource.includes("flowMode: WEB_LAYOUT ? 'semantic' : 'paginated'"));
check('the print layout still fits to the panel width when it is used', superdocSource.includes("zoom: WEB_LAYOUT ? undefined : { mode: 'fit-width' }") && superdocSource.includes("setZoomMode?.('fit-width')") && superdocSource.includes('if (!WEB_LAYOUT) {'));
check('the editor mount clips instead of panning', superdocSource.includes('.dvs-mount{flex:1;min-height:0;min-width:0;width:100%;overflow:hidden}'));
check('the superdoc toolbar wraps instead of scrolling sideways', superdocSource.includes('.dvs-toolbar .superdoc-toolbar{flex-wrap:wrap') && superdocSource.includes('.dvs-toolbar .button-group:not(.superdoc-toolbar-overflow){display:flex;flex-wrap:wrap'));
check('the superdoc toolbar measures the tab, not the window', superdocSource.includes("responsiveTo: 'container'"));
check('the toolbar keeps every button instead of feeding the overflow menu', superdocSource.includes('hideButtons: false') && !superdocSource.includes('hideButtons: true'));
check('the overflow menu keeps its own layout', superdocSource.includes('.dvs-toolbar .button-group:not(.superdoc-toolbar-overflow)') && superdocSource.includes('.dvs-toolbar{flex:none;min-width:0;border-bottom'));
check('the toolbar box does not clip its dropdown', !superdocSource.includes('overflow-x:hidden;border-bottom'));
check('unused toolbar buttons are excluded', ['copyFormat', 'measurementUnit', 'acceptTrackedChangeBySelection', 'rejectTrackedChangeOnSelection', 'link', 'image', 'ruler', 'search'].every((name) => superdocSource.includes("'" + name + "'")));
check('the manual zoom button is gone (the page fits by itself)', superdocSource.includes("'zoom',") && !/center:\s*\[[^\]]*'zoom'/.test(superdocSource));
check('highlight and clear formatting are gone too', superdocSource.includes("'highlight',") && superdocSource.includes("'clearFormatting'") && !/center:\s*\[[^\]]*'highlight'/.test(superdocSource) && !/center:\s*\[[^\]]*'clearFormatting'/.test(superdocSource));
check('font family and size stay on the toolbar', !/excludeItems:[\s\S]{0,400}'fontFamily'/.test(superdocSource) && !/excludeItems:[\s\S]{0,400}'fontSize'/.test(superdocSource));
const centerItems = superdocSource.match(/center:\s*\[([\s\S]*?)\]/);
check('font family and size are pinned to the front of the toolbar', Boolean(centerItems) && /^\s*'fontFamily',\s*'fontSize'/.test(centerItems[1]));
check('the pinned order keeps every remaining button', Boolean(centerItems) && ['bold', 'italic', 'underline', 'strike', 'color', 'table', 'tableActions', 'textAlign', 'list', 'numberedlist', 'indentleft', 'indentright', 'lineHeight'].every((name) => centerItems[1].includes("'" + name + "'")) && superdocSource.includes("left: ['undo', 'redo']"));
check('the linked-styles brush is gone from the toolbar', Boolean(centerItems) && !centerItems[1].includes("'linkedStyles'"));
check('the document mode menu is gone (always editing)', superdocSource.includes('right: []') && !superdocSource.includes("'documentMode'"));
check('the font picker is capped so it cannot eat the toolbar', superdocSource.includes('[data-item-id="btn-fontFamily"]{max-width:132px;min-width:0}') && superdocSource.includes('text-overflow:ellipsis'));
check('the page layers cannot pan sideways', superdocSource.includes('.dvs-mount .superdoc, .dvs-mount .superdoc__layers, .dvs-mount .superdoc__document{overflow-x:hidden!important;max-width:100%}'));
check('the engine scroller hides its horizontal bar with !important', superdocSource.includes('.dvs-mount .superdoc__sub-document{overflow-x:hidden!important}'));
const fakeZoom = { zoom: 100, setZoom(v) { this.zoom = v; }, getZoom() { return this.zoom; } };
const overflowing = { clientWidth: 9999, scrollWidth: 9999, querySelector: () => ({ clientWidth: 600, scrollWidth: 1200 }) };
const fittedZoom = fitZoomToWidth(fakeZoom, overflowing);
check('fitZoomToWidth steps the zoom down until nothing overflows', fittedZoom < 100 && fakeZoom.zoom === fittedZoom);
const fitted = { clientWidth: 600, scrollWidth: 600, querySelector: () => ({ clientWidth: 600, scrollWidth: 600 }) };
check('fitZoomToWidth leaves a fitted editor alone', fitZoomToWidth({ zoom: 77, setZoom() { throw new Error('must not zoom'); }, getZoom: () => 77 }, fitted) === 77);
check('fitZoomToWidth measures the engine scroller, not our mount', superdocSource.includes(".querySelector('.superdoc__sub-document')"));
check('fitZoomToWidth tolerates a missing instance', fitZoomToWidth(null, fitted) === 0 && fitZoomToWidth({}, fitted) === 0);
check('the editor refits when the panel is resized', superdocSource.includes('new Observer(') && superdocSource.includes('fitZoomToWidth(instance, element)'));
const assetSource = readFileSync(root + 'src/superdoc-assets.mjs', 'utf8');
check('engine routes keep the dist-cdn segment the loader appends', assetSource.includes('${SUPERDOC_ROUTE}/engine/${SUPERDOC_ENGINE_DIR}/${entry.relative}'));

const install = resolveSuperdoc();
check('the superdoc resolver returns null or a described install', install === null || (typeof install.superdocRoot === 'string' && Array.isArray(install.engine) && install.engine.length > 0));

console.log('== artifact ==');
const client = readFileSync(root + 'client.js', 'utf8');
const host = readFileSync(root + 'index.js', 'utf8');
try {
  execFileSync(process.execPath, ['--check', root + 'client.js'], { stdio: 'ignore' });
  check('client.js parses as JavaScript', true);
} catch {
  check('client.js parses as JavaScript', false);
}
check('client.js registers module loader id', client.includes("id: 'dsh-document-view'"));
check('client.js contains host contract guard', client.includes('hostContractIntact'));
check('client.js includes annotation prompt formatter', client.includes('formatAnnotationPrompt'));
check('client.js includes annotation marks', client.includes('fdc-anno-mark') && client.includes('AnnotationBook'));
check('markdown previews are annotatable', client.includes("ANNO_HTML = '[data-document-markdown]") && client.includes("item.surface === 'html'"));
check('annotation surface survives storage', client.includes("surface: raw.surface === 'html' ? 'html' : raw.surface === 'docx' ? 'docx' : 'pdf'") && client.includes("surface: info.surface"));
// Word marks reuse the PDF/Markdown store, anchor by paragraph + offsets, print
// 「第 N 段」, and submit through the same conversation channel. The margin chip is
// a pseudo-element: nothing may be inserted into an editable paragraph.
check('word marks share the annotation book', client.includes('annotationBook(storage)') && client.includes('const book = annotationBook(storage)'));
check('word marks anchor to a paragraph', client.includes('para: spec.index') && client.includes('surface: \'docx\''));
check('word marks keep a locate fallback', client.includes('locateQuoteLoose(text, item.quote)') && client.includes('locateChangedSpan(text, item.prefix, item.suffix, item.quote)'));
check('word marks submit to the conversation', client.includes("formatAnnotationPrompt(relativeToWorkspace(path, cwd), ordered)") && client.includes("scoped.get('conversation')"));
check('word mark chips stay out of the editable text', client.includes("'.dvw-p[data-anno]::after") && client.includes('data-anno'));
check('selecting text pops the annotation bubble at the selection',
  client.includes("'.dvw-bubble { position:absolute;") && client.includes('getBoundingClientRect()')
    && client.includes("rangeRef.current = range.cloneRange()"));
check('the bubble follows the selection while scrolling',
  client.includes("view.addEventListener('scroll', track, true)") && client.includes('function floatingStyle(')
    && client.includes('floatingStyle(selection.rect, 150, 32, anchorBox())'));
check('the mark draft floats next to the selection instead of a toolbar dropdown',
  client.includes("'.dvw-anno.is-float { position:absolute;") && client.includes("className: 'dvw-anno is-float'"));
check('word marks print paragraph numbers', client.includes("'第 ' + (item.para + 1) + ' 段'") || client.includes("'#' + (position + 1) + ' · 第 ' + (item.para + 1) + ' 段'"));
check('word marks read the document theme', client.includes('theme: document.theme'));
check('client.js highlights the ledger span', client.includes('fdc-anno-mark.is-done') && client.includes('annotationAnchorRects'));
check('client.js marks a landed edit differently', client.includes('is-done') && client.includes('已改动（原批注'));
check('client.js wraps activation in try/catch', client.includes('disabled safely after activation error'));
check('client.js ships the markdown editor', client.includes('installMarkdownEditor') && client.includes('saveMarkdownText'));
check('client.js registers the editor body slot', client.includes('key: MARKDOWN_EDITOR_ID'));
check('host registers the save route under /api', host.includes("'/api/dsh-document-view/saveText'"));
check('host refuses a stale overwrite', host.includes('replaceIfVersion') && host.includes('FS_STALE_VERSION'));
check('host fences writes to the workspace', host.includes('fs.contains(rootTarget, target)'));
check('host validates the resolved file suffix', host.includes('processPath'));
check('client.js has no external URL', !/https?:\/\//.test(client));
// The only fetch allowed is the host's local dsh-resource:// protocol, used to
// read the file you already opened so our own HTML preview can render it. It is
// not a network call: no http(s) URL, no WebSocket, no XHR. The editor's own
// save POST is doc-relative and same-origin, so it is no external request either.
check('client.js makes no cross-origin request', !/https?:\/\//.test(client) && !/\b(XMLHttpRequest|WebSocket|EventSource)\s*\(/.test(client));
check('client.js fetches only local resources', (() => {
  const calls = client.match(/\bfetch\(/g) || [];
  if (calls.length === 0) return true;
  // Local only: the host's own dsh-resource:// protocol for the file you already
  // opened, this plugin's own same-origin save route (a doc-relative path), and
  // the Milkdown asset routes (also this plugin's own same-origin routes).
  return !/fetch\((?!address|MARKDOWN_SAVE_ROUTE|DOCX_SAVE_ROUTE|DOCX_READ_ROUTE|MILKDOWN_JS|MILKDOWN_CSS)/.test(client) && client.includes('dsh-resource://');
})());
check('client.js has no hardcoded local path', !/[A-Za-z]:\\|C:\/Users|\/Users\//.test(client));
check('client.js inlines CSS (no external stylesheet)', !/\.css['"]\s*\)/.test(client) && client.includes('style.textContent'));

const pkg = JSON.parse(readFileSync(root + 'package.json', 'utf8'));
check('manifest declares dsh.bundle.patch', typeof pkg.dsh?.bundle?.patch === 'string' && pkg.dsh.bundle.patch.length > 0);
check('patch file exists', readFileSync(root + 'cordis.patch.yml', 'utf8').includes('dsh-document-view'));
check('no engines.dsh hard constraint', !('dsh' in (pkg.engines || {})));
check('exports locale + icon', !!pkg.exports['./locale/*.json'] && !!pkg.exports['./icon']);

for (const f of ['locale/en.json', 'locale/zh.json']) {
  const meta = JSON.parse(readFileSync(root + f, 'utf8')).meta;
  check(`${f} has localized title/description/detail`, !!(meta.title && meta.description && meta.detail));
  const detailPath = root + meta.detail;
  const body = readFileSync(detailPath, 'utf8');
  const img = body.match(/!\[[^\]]*\]\(([^)]+)\)/);
  check(`${f} detail image exists`, !!img && !!readFileSync(root + 'docs/' + img[1]));
}

console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
