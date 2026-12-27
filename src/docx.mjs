// Word (.docx) paragraph editing, pure logic: the OPC/ZIP container, the
// WordprocessingML paragraph scan, and a text-only rewrite that leaves every
// other part of the package byte-identical.
//
// The design constraint that keeps this small: never convert OOXML to HTML and
// back. We splice `w:t` contents in place,
// so styles, numbering, tables, images, headers, footnotes and the exact XML
// Word wrote all survive — a save rewrites one part and copies the rest. What
// this deliberately cannot do is change layout (that needs a real layout
// engine), so the editor offers paragraph text, not a page view.

/** Registry identity of this implementation; also the document body slot key. */
export const DOCX_EDITOR_ID = 'dsh-document-view/docx-editor';

/**
 * App-relative form of the Host save route for binary content.
 *
 * Document-relative on purpose: the web app may be served under a path prefix,
 * exactly like the Markdown route and the Host's own upload route.
 */
export const DOCX_SAVE_ROUTE = 'api/dsh-document-view/saveBytes';
export const DOCX_READ_ROUTE = 'api/dsh-document-view/readBytes';

/** Suffixes this implementation writes back. */
export const DOCX_EXTENSIONS = ['docx'];

/** Refuse to open a package larger than this; the Host enforces its own cap too. */
export const DOCX_MAX_BYTES = 16 * 1024 * 1024;

/** The one part a paragraph edit rewrites. */
const DOCUMENT_PART = 'word/document.xml';
const STYLES_PART = 'word/styles.xml';
const THEME_PART = 'word/theme/theme1.xml';
const RELS_PART = 'word/_rels/document.xml.rels';

/** Element that turns a package into a macro-enabled document we must not rewrite. */
const MACRO_PART = 'word/vbaProject.bin';

// --- ZIP container -------------------------------------------------------

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const ZIP64_LIMIT = 0xffffffff;
const ZIP64_ENTRIES = 0xffff;

/** Thrown for any package this module refuses to touch; `code` is stable. */
export class DocxError extends Error {
  /**
   * @param message - human-readable reason, shown in the editor.
   * @param code - stable identifier used by callers and tests.
   */
  constructor(message, code) {
    super(message);
    this.name = 'DocxError';
    this.code = code;
  }
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = (value & 1) !== 0 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[index] = value >>> 0;
  }
  return table;
})();

/**
 * CRC-32 of a byte range, as ZIP stores it.
 * @param bytes - the uncompressed content.
 * @returns the checksum.
 */
export function crc32(bytes) {
  let crc = 0xffffffff;
  for (let index = 0; index < bytes.length; index += 1) {
    crc = CRC_TABLE[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Little-endian readers over a byte range. */
function readUint16(bytes, offset) {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readUint32(bytes, offset) {
  return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
}

/** Little-endian writers into a fixed-width buffer. */
function writeUint16(bytes, offset, value) {
  bytes[offset] = value & 0xff;
  bytes[offset + 1] = (value >>> 8) & 0xff;
}

function writeUint32(bytes, offset, value) {
  bytes[offset] = value & 0xff;
  bytes[offset + 1] = (value >>> 8) & 0xff;
  bytes[offset + 2] = (value >>> 16) & 0xff;
  bytes[offset + 3] = (value >>> 24) & 0xff;
}

/** Latin-1 name encoding, which is what ZIP uses for entry names. */
function decodeName(bytes) {
  let name = '';
  for (let index = 0; index < bytes.length; index += 1) name += String.fromCharCode(bytes[index]);
  return name;
}

function encodeName(name) {
  const bytes = new Uint8Array(name.length);
  for (let index = 0; index < name.length; index += 1) bytes[index] = name.charCodeAt(index) & 0xff;
  return bytes;
}

/**
 * Whether the buffer starts like a ZIP package.
 * @param bytes - candidate bytes.
 * @returns true when the local-file-header signature is present.
 */
export function isZipPackage(bytes) {
  return bytes instanceof Uint8Array && bytes.length >= 22 && readUint32(bytes, 0) === LOCAL_SIGNATURE;
}

/**
 * Locate the end-of-central-directory record.
 *
 * The record sits at the end but may be followed by an archive comment; the
 * spec caps that at 64 KiB, and the walk stops there in the common case. If
 * the tail carries more than that (a tool appended data after the comment),
 * the search keeps going to the head of the file before giving up — the last
 * EOCD signature wins, which is how standard ZIP readers behave, so such a
 * file still opens instead of dying on "no directory end".
 * @param bytes - the whole package.
 * @returns the record offset.
 */
function findEndOfCentralDirectory(bytes) {
  for (let offset = bytes.length - 22; offset >= 0; offset -= 1) {
    if (readUint32(bytes, offset) === EOCD_SIGNATURE) return offset;
  }
  // Nothing anywhere. Say what shape the damage took so the user can act:
  // a package that still starts with "PK" but lost its tail was cut short by
  // a failed or in-flight write; anything else was clobbered wholesale.
  const looksTruncated = bytes.length >= 4 && readUint32(bytes, 0) === LOCAL_SIGNATURE;
  const size = bytes.length >= 1024
    ? Math.round(bytes.length / 1024) + ' KB'
    : bytes.length + ' 字节';
  if (looksTruncated) {
    throw new DocxError(
      '这个文件像被截断了（大小 ' + size + '，找不到 ZIP 目录结尾）。'
      + '它可能正被另一个程序写入，或写入时中途失败；'
      + '编辑器会自动重读一次，仍失败请确认文件完好后再试',
      'ZIP_NO_EOCD');
  }
  throw new DocxError(
    '这个文件不是有效的 ZIP 包（大小 ' + size + '，找不到 ZIP 目录结尾）。'
    + '它可能被外部程序改坏或不是 Word 文件；'
    + '编辑器会自动重读一次，仍失败请确认文件完好后再试',
    'ZIP_NO_EOCD');
}

/**
 * Read the central directory into per-entry descriptors.
 *
 * Only the descriptor table and each local header are parsed; entry bodies stay
 * in place and are sliced on demand, so an untouched part is never recompressed.
 * @param bytes - the whole package.
 * @returns the package with one descriptor per entry, in directory order.
 */
export function parseZipPackage(bytes) {
  if (!isZipPackage(bytes)) throw new DocxError('这个文件不是有效的 ZIP 包', 'ZIP_NOT_A_PACKAGE');
  const eocd = findEndOfCentralDirectory(bytes);
  const totalEntries = readUint16(bytes, eocd + 10);
  const directorySize = readUint32(bytes, eocd + 12);
  const directoryOffset = readUint32(bytes, eocd + 16);
  if (totalEntries === ZIP64_ENTRIES || directorySize === ZIP64_LIMIT || directoryOffset === ZIP64_LIMIT) {
    throw new DocxError('这个文件使用了 ZIP64 扩展，暂时不支持编辑', 'ZIP64_UNSUPPORTED');
  }
  const entries = [];
  let cursor = directoryOffset;
  for (let index = 0; index < totalEntries; index += 1) {
    if (readUint32(bytes, cursor) !== CENTRAL_SIGNATURE) {
      throw new DocxError('压缩包的目录项损坏', 'ZIP_BAD_DIRECTORY');
    }
    const flags = readUint16(bytes, cursor + 8);
    const method = readUint16(bytes, cursor + 10);
    const time = readUint16(bytes, cursor + 12);
    const date = readUint16(bytes, cursor + 14);
    const crc = readUint32(bytes, cursor + 16);
    const compressedSize = readUint32(bytes, cursor + 20);
    const uncompressedSize = readUint32(bytes, cursor + 24);
    const nameLength = readUint16(bytes, cursor + 28);
    const extraLength = readUint16(bytes, cursor + 30);
    const commentLength = readUint16(bytes, cursor + 32);
    const versionMadeBy = readUint16(bytes, cursor + 4);
    const externalAttributes = readUint32(bytes, cursor + 38);
    const localOffset = readUint32(bytes, cursor + 42);
    const name = decodeName(bytes.subarray(cursor + 46, cursor + 46 + nameLength));
    if (compressedSize === ZIP64_LIMIT || uncompressedSize === ZIP64_LIMIT || localOffset === ZIP64_LIMIT) {
      throw new DocxError('这个文件使用了 ZIP64 扩展，暂时不支持编辑', 'ZIP64_UNSUPPORTED');
    }
    if ((flags & 0x1) !== 0) throw new DocxError('这个文件被 ZIP 加密了，暂时不支持编辑', 'ZIP_ENCRYPTED');
    if (readUint32(bytes, localOffset) !== LOCAL_SIGNATURE) {
      throw new DocxError('压缩包的本地头损坏', 'ZIP_BAD_LOCAL_HEADER');
    }
    const localNameLength = readUint16(bytes, localOffset + 26);
    const localExtraLength = readUint16(bytes, localOffset + 28);
    const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
    entries.push({
      name,
      method,
      flags,
      time,
      date,
      crc,
      compressedSize,
      uncompressedSize,
      localOffset,
      dataOffset,
      versionMadeBy,
      externalAttributes,
    });
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return { bytes, entries, byName: new Map(entries.map(entry => [entry.name, entry])) };
}

/** Decompress a deflate-raw stream through the platform's own codec. */
async function inflateRaw(bytes) {
  if (typeof DecompressionStream !== 'function') {
    throw new DocxError('当前环境不支持解压，无法打开这个文件', 'ZIP_NO_DECOMPRESSOR');
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Compress with deflate-raw, or report that this environment cannot. */
async function deflateRaw(bytes) {
  if (typeof CompressionStream !== 'function') return undefined;
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * Read one entry's bytes.
 * @param pkg - a parsed package.
 * @param entry - the descriptor to read.
 * @returns the uncompressed content.
 */
export async function readEntryBytes(pkg, entry) {
  const slice = pkg.bytes.subarray(entry.dataOffset, entry.dataOffset + entry.compressedSize);
  if (entry.method === 0) return slice.slice();
  if (entry.method === 8) return inflateRaw(slice);
  throw new DocxError('压缩包使用了不支持的压缩方式：' + entry.method, 'ZIP_UNSUPPORTED_METHOD');
}

/** TextDecoder shared by every part read in one call path. */
const UTF8 = new TextDecoder('utf-8');

/**
 * Rebuild the package with a few parts replaced.
 *
 * Unchanged entries keep their original compressed bytes (no recompression, no
 * size drift); the central directory is regenerated because the replaced entry
 * may change length. Data descriptors are not re-emitted: every local header is
 * written with its real sizes, which is valid and simpler to verify.
 * @param pkg - the parsed source package.
 * @param replacements - entry name to new uncompressed bytes.
 * @returns the new package bytes.
 */
export async function writeZipPackage(pkg, replacements) {
  const pieces = [];
  const directory = [];
  let offset = 0;
  for (const entry of pkg.entries) {
    const nameBytes = encodeName(entry.name);
    let method = entry.method;
    let compressed;
    let uncompressedSize = entry.uncompressedSize;
    let crc = entry.crc;
    if (replacements.has(entry.name)) {
      const content = replacements.get(entry.name);
      const deflated = await deflateRaw(content);
      if (deflated !== undefined && deflated.length < content.length) {
        method = 8;
        compressed = deflated;
      } else {
        method = 0;
        compressed = content;
      }
      uncompressedSize = content.length;
      crc = crc32(content);
    } else {
      compressed = pkg.bytes.subarray(entry.dataOffset, entry.dataOffset + entry.compressedSize);
    }
    if (compressed.length === ZIP64_LIMIT || offset === ZIP64_LIMIT) {
      throw new DocxError('编辑后的文件过大，暂时不支持保存', 'ZIP64_OUTPUT');
    }
    const local = new Uint8Array(30 + nameBytes.length);
    writeUint32(local, 0, LOCAL_SIGNATURE);
    writeUint16(local, 4, 20);
    // Clear bit 3 (data descriptor) and bit 11 (language encoding): the sizes
    // below are final and names are written as raw bytes.
    writeUint16(local, 6, entry.flags & ~0x808);
    writeUint16(local, 8, method);
    writeUint16(local, 10, entry.time);
    writeUint16(local, 12, entry.date);
    writeUint32(local, 14, crc);
    writeUint32(local, 18, compressed.length);
    writeUint32(local, 22, uncompressedSize);
    writeUint16(local, 26, nameBytes.length);
    writeUint16(local, 28, 0);
    local.set(nameBytes, 30);
    pieces.push(local, compressed);

    const central = new Uint8Array(46 + nameBytes.length);
    writeUint32(central, 0, CENTRAL_SIGNATURE);
    writeUint16(central, 4, entry.versionMadeBy);
    writeUint16(central, 6, 20);
    writeUint16(central, 8, entry.flags & ~0x808);
    writeUint16(central, 10, method);
    writeUint16(central, 12, entry.time);
    writeUint16(central, 14, entry.date);
    writeUint32(central, 16, crc);
    writeUint32(central, 20, compressed.length);
    writeUint32(central, 24, uncompressedSize);
    writeUint16(central, 28, nameBytes.length);
    writeUint16(central, 30, 0);
    writeUint16(central, 32, 0);
    writeUint16(central, 34, 0);
    writeUint16(central, 36, 0);
    writeUint32(central, 38, entry.externalAttributes);
    writeUint32(central, 42, offset);
    central.set(nameBytes, 46);
    directory.push(central);

    offset += local.length + compressed.length;
  }
  if (pkg.entries.length >= ZIP64_ENTRIES) throw new DocxError('压缩包条目过多，暂时不支持保存', 'ZIP64_OUTPUT');
  const directorySize = directory.reduce((total, chunk) => total + chunk.length, 0);
  const eocd = new Uint8Array(22);
  writeUint32(eocd, 0, EOCD_SIGNATURE);
  writeUint16(eocd, 8, pkg.entries.length);
  writeUint16(eocd, 10, pkg.entries.length);
  writeUint32(eocd, 12, directorySize);
  writeUint32(eocd, 16, offset);
  const total = offset + directorySize + eocd.length;
  const output = new Uint8Array(total);
  let cursor = 0;
  for (const piece of pieces) {
    output.set(piece, cursor);
    cursor += piece.length;
  }
  for (const chunk of directory) {
    output.set(chunk, cursor);
    cursor += chunk.length;
  }
  output.set(eocd, cursor);
  return output;
}

// --- WordprocessingML scan ----------------------------------------------

/** Run children that carry structure we must not rewrite as plain text. */
const RUN_BARRIERS = new Map([
  ['w:drawing', '这一段落里有图片或浮动对象，暂不支持编辑'],
  ['w:pict', '这一段落里有图片，暂不支持编辑'],
  ['w:object', '这一段落里有嵌入对象，暂不支持编辑'],
  ['w:fldChar', '这一段落里有域代码，暂不支持编辑'],
  ['w:instrText', '这一段落里有域代码，暂不支持编辑'],
  ['m:oMath', '这一段落里有公式，暂不支持编辑'],
  ['m:oMathPara', '这一段落里有公式，暂不支持编辑'],
]);

/** Run children a rewrite must keep: they sit between runs, so untouched
 * segments preserve them — unless one shares its run with text, where the
 * segment's bytes cover the marker and a rewrite would drop it. */
const RUN_MARKERS = new Map([
  ['w:br', '这一段落里有换行符，为避免破坏换行，暂不支持编辑'],
  ['w:tab', '这一段落里有制表符，为避免打乱对齐，暂不支持编辑'],
  ['w:footnoteReference', '这一段落里有脚注引用，暂不支持编辑'],
  ['w:endnoteReference', '这一段落里有尾注引用，暂不支持编辑'],
  ['w:commentReference', '这一段落里有批注引用，暂不支持编辑'],
]);

/** Paragraph children that change what "the text" means. */
const PARAGRAPH_BARRIERS = new Map([
  ['w:sdt', '这一段落是内容控件，暂不支持编辑'],
  ['w:fldSimple', '这一段落里有域代码，暂不支持编辑'],
  ['w:altChunk', '这一段落里有外部引入内容，暂不支持编辑'],
]);

// --- Formatting (read-only, for the editor's page view) ------------------
//
// The editor draws an approximation of the page: it never writes any of this
// back, it only decides how a paragraph should look while you edit its text.

/** Portrait A4 in twips (twentieths of a point), Word's own unit. */
const DEFAULT_PAGE = Object.freeze({
  widthTwips: 11906,
  heightTwips: 16838,
  marginTop: 1440,
  marginRight: 1440,
  marginBottom: 1440,
  marginLeft: 1440,
  landscape: false,
});

/** Read one attribute out of a raw start tag. */
function attrValue(open, name) {
  if (typeof open !== 'string' || open === '') return undefined;
  const pattern = new RegExp('\\s' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*=\\s*"([^"]*)"');
  const match = pattern.exec(open);
  return match === null ? undefined : decodeXmlText(match[1]);
}

/**
 * Find a start tag without matching a longer name.
 * `indexOf('<w:r')` also hits `<w:rPr`, so the character after the name decides.
 */
function findTag(scope, name, from) {
  let index = from === undefined ? 0 : from;
  const needle = '<' + name;
  for (;;) {
    const start = scope.indexOf(needle, index);
    if (start === -1) return -1;
    const after = scope[start + needle.length];
    if (after === undefined) return -1;
    if (after === '>' || after === '/' || after === ' ' || after === '\t' || after === '\n' || after === '\r') return start;
    index = start + needle.length;
  }
}

/** Bounds and content window of the first `name` element inside `scope`. */
function sliceElement(scope, name, from) {
  const start = findTag(scope, name, from);
  if (start === -1) return undefined;
  const { end, selfClosing } = endOfTag(scope, start);
  if (selfClosing) return { start, end, contentStart: end, contentEnd: end };
  const close = scope.indexOf('</' + name, end);
  return { start, end, contentStart: end, contentEnd: close === -1 ? scope.length : close };
}

/** Inner XML of the first `name` element, or undefined. */
function bodyOf(scope, name, from) {
  const slice = sliceElement(scope, name, from);
  return slice === undefined ? undefined : scope.slice(slice.contentStart, slice.contentEnd);
}

/** `w:val` of the first `name` element inside `scope`. */
function valOf(scope, name) {
  const slice = sliceElement(scope, name);
  if (slice === undefined) return undefined;
  return attrValue(scope.slice(slice.start, slice.end), 'w:val');
}

/** A toggle property: present without `w:val` means on, `w:val="0"` means off. */
function flagIn(scope, name) {
  const slice = sliceElement(scope, name);
  if (slice === undefined) return undefined;
  const value = attrValue(scope.slice(slice.start, slice.end), 'w:val');
  if (value === undefined) return true;
  const lowered = String(value).toLowerCase();
  return !(lowered === '0' || lowered === 'false' || lowered === 'off' || lowered === 'none');
}

/** Normalize `w:color` into `#rrggbb`, or undefined when it is automatic. */
function colorOf(value) {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (/^[0-9a-fA-F]{6}$/.test(trimmed)) return '#' + trimmed.toLowerCase();
  return undefined;
}

/** The run properties that decide how a stretch of text looks. */
function describeRunProperties(scope) {
  const body = bodyOf(scope, 'w:rPr') ?? '';
  const run = {};
  for (const [key, tag] of [['bold', 'w:b'], ['italic', 'w:i'], ['strike', 'w:strike']]) {
    const flag = flagIn(body, tag);
    if (flag !== undefined) run[key] = flag;
  }
  const underline = valOf(body, 'w:u');
  if (underline !== undefined) run.underline = underline !== 'none';
  const points = Number.parseInt(valOf(body, 'w:sz') ?? '', 10);
  if (Number.isFinite(points) && points > 0) run.size = points / 2;
  const color = colorOf(valOf(body, 'w:color'));
  if (color !== undefined) run.color = color;
  const fonts = sliceElement(body, 'w:rFonts');
  if (fonts !== undefined) {
    const open = body.slice(fonts.start, fonts.end);
    const font = attrValue(open, 'w:eastAsia') ?? attrValue(open, 'w:ascii');
    if (font !== undefined && font !== '') run.font = font;
  }
  const highlight = valOf(body, 'w:highlight');
  if (highlight !== undefined && highlight !== 'none') run.highlight = highlight;
  const vertAlign = valOf(body, 'w:vertAlign');
  if (vertAlign === 'superscript' || vertAlign === 'subscript') run.vertAlign = vertAlign;
  return run;
}

/**
 * Parse `word/styles.xml` into a style table plus document defaults.
 *
 * Only what the page view needs: sizes, emphasis, alignment, numbering and the
 * outline level, resolved through `w:basedOn` chains.
 * @param xml - the decoded styles part, when the package has one.
 * @returns `{ styles, defaults }`.
 */
/**
 * Turn `w:spacing/@w:line` into a CSS `line-height` ratio.
 *
 * `w:line` counts twentieths of a point: with `w:lineRule="auto"` it is a
 * multiple of single spacing (240 = single), otherwise it is an absolute height
 * ("exact"/"atLeast") that we express relative to the size we render with.
 * The editor used to hardcode `lineHeight: 1.55` for every paragraph, which is
 * why the page sat much lower than Word renders it (user 2026-11-27:
 * 「word内容的排版读取展示」差距还是蛮大的).
 */
function lineHeightOf(open, size) {
  const line = Number.parseInt(attrValue(open, 'w:line') ?? '', 10);
  if (!Number.isFinite(line) || line <= 0) return undefined;
  const rule = attrValue(open, 'w:lineRule');
  if (rule === undefined || rule === 'auto') return Math.round((line / 240) * 1000) / 1000;
  const points = line / 20;
  const fontPoints = Number.isFinite(size) && size > 0 ? size : 11;
  return Math.round((points / fontPoints) * 1000) / 1000;
}

function shading(tag, palette) {
  if (attrValue(tag, 'w:val') === 'nil') return 'transparent';
  const slot = attrValue(tag, 'w:themeFill');
  const aliases = { dark1: 'dk1', light1: 'lt1', dark2: 'dk2', light2: 'lt2', text1: 'dk1', background1: 'lt1', text2: 'dk2', background2: 'lt2' };
  const theme = palette?.get(aliases[slot] ?? slot);
  const shade = attrValue(tag, 'w:themeFillShade'), tint = attrValue(tag, 'w:themeFillTint');
  if (theme && /^[\da-f]{2}$/i.test(shade ?? tint ?? '')) {
    // Word changes HSL luminance, preserving hue and saturation.
    const rgb = theme.match(/../g).map(n => parseInt(n, 16) / 255);
    const light = (Math.min(...rgb) + Math.max(...rgb)) / 2;
    const factor = parseInt(shade ?? tint, 16) / 255;
    const next = shade !== undefined ? light * factor : 1 - (1 - light) * factor;
    const radius = Math.min(light, 1 - light);
    const scale = radius ? Math.min(next, 1 - next) / radius : 0;
    return '#' + rgb.map(v => Math.round((next + (v - light) * scale) * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
  }
  const hex = theme ?? attrValue(tag, 'w:fill');
  return hex === 'auto' ? 'transparent' : /^[\da-f]{6}$/i.test(hex ?? '') ? '#' + hex : undefined;
}

export function tablePalette(xml) {
  const palette = new Map();
  const scheme = bodyOf(xml, 'a:clrScheme') ?? '';
  for (const slot of ['dk1','lt1','dk2','lt2','accent1','accent2','accent3','accent4','accent5','accent6','hlink','folHlink']) {
    const tag = (bodyOf(scheme, 'a:' + slot) ?? '').match(/<a:(?:srgbClr|sysClr)\b[^>]*>/)?.[0] ?? '';
    const hex = attrValue(tag, tag.startsWith('<a:sysClr') ? 'lastClr' : 'val');
    if (/^[\da-f]{6}$/i.test(hex ?? '')) palette.set(slot, hex);
  }
  return palette;
}

function tableStyle(body, palette) {
  const rules = {};
  function fill(scope) {
    for (const prop of ['w:tcPr', 'w:tblPr']) {
      const tag = (bodyOf(scope, prop) ?? '').match(/<w:shd\b[^>]*>/)?.[0];
      if (tag) return shading(tag, palette);
    }
  }
  const base = body.replace(/<w:tblStylePr\b([^>]*?)(?:\/>|>([\s\S]*?)<\/w:tblStylePr>)/g, (_, attrs, inner) => {
    const type = attrValue('<w:tblStylePr' + attrs + '>', 'w:type');
    const color = fill(inner ?? '');
    if (['wholeTable','firstRow','band1Horz','band2Horz'].includes(type) && color !== undefined) rules[type] = color;
    return '';
  });
  const whole = fill(base);
  if (whole !== undefined) rules.wholeTable ??= whole;
  const size = Number(valOf(bodyOf(base, 'w:tblPr') ?? '', 'w:tblStyleRowBandSize'));
  if (Number.isSafeInteger(size) && size > 0) rules.size = size;
  return { basedOn: valOf(base, 'w:basedOn'), rules };
}

export function parseStylesXml(xml, palette) {
  const styles = new Map();
  const result = { styles, defaults: undefined, tableStyles: new Map() };
  if (typeof xml !== 'string' || xml === '') return result;
  const docDefaults = bodyOf(xml, 'w:docDefaults');
  if (docDefaults !== undefined) {
    const props = describeRunProperties(bodyOf(docDefaults, 'w:rPrDefault') ?? '');
    // Word's document-wide paragraph defaults live here (`w:pPrDefault/w:pPr/w:spacing`):
    // typically `w:after="160" w:line="259" w:lineRule="auto"` — the "single spacing"
    // every paragraph starts from before its own style and direct formatting.
    const paragraphDefaults = bodyOf(docDefaults, 'w:pPrDefault') ?? '';
    const spacing = sliceElement(paragraphDefaults, 'w:spacing');
    if (spacing !== undefined) {
      const open = paragraphDefaults.slice(spacing.start, spacing.end);
      const height = lineHeightOf(open, props.size);
      if (height !== undefined) props.lineHeight = height;
      for (const [key, attribute] of [['spacingBefore', 'w:before'], ['spacingAfter', 'w:after']]) {
        const value = Number.parseInt(attrValue(open, attribute) ?? '', 10);
        if (Number.isFinite(value)) props[key] = value;
      }
    }
    if (Object.keys(props).length > 0) result.defaults = props;
  }
  let cursor = 0;
  for (;;) {
    const start = findTag(xml, 'w:style', cursor);
    if (start === -1) break;
    const { end, selfClosing } = endOfTag(xml, start);
    const open = xml.slice(start, end);
    cursor = end;
    if (selfClosing) continue;
    const type = attrValue(open, 'w:type');
    const id = attrValue(open, 'w:styleId');
    if (!['paragraph','table'].includes(type) || id === undefined) continue;
    const close = xml.indexOf('</w:style>', end);
    const body = xml.slice(end, close === -1 ? xml.length : close);
    if (type === 'table') {
      result.tableStyles.set(id, tableStyle(body, palette));
      continue;
    }
    const entry = { basedOn: valOf(body, 'w:basedOn') ?? valOf(body, 'w:link') };
    const name = valOf(body, 'w:name');
    if (name !== undefined) entry.name = name;
    const paragraphProps = bodyOf(body, 'w:pPr') ?? '';
    const align = valOf(paragraphProps, 'w:jc');
    if (align !== undefined) entry.align = align;
    const outline = valOf(paragraphProps, 'w:outlineLvl');
    if (Number.isFinite(Number.parseInt(outline ?? '', 10))) entry.outlineLevel = Number.parseInt(outline, 10);
    if (paragraphProps.includes('<w:numPr')) entry.numbering = true;
    // Space and indents set by the style matter as much as the run properties:
    // Word puts a heading's "24pt above" here, not on the paragraph.
    const indent = sliceElement(paragraphProps, 'w:ind');
    if (indent !== undefined) {
      const open = paragraphProps.slice(indent.start, indent.end);
      const left = Number.parseInt(attrValue(open, 'w:left') ?? '', 10);
      const firstLine = Number.parseInt(attrValue(open, 'w:firstLine') ?? '', 10);
      const hanging = Number.parseInt(attrValue(open, 'w:hanging') ?? '', 10);
      if (Number.isFinite(left)) entry.indentLeft = left;
      if (Number.isFinite(firstLine)) entry.indentFirstLine = firstLine;
      if (Number.isFinite(hanging)) entry.indentFirstLine = -hanging;
    }
    const spacing = sliceElement(paragraphProps, 'w:spacing');
    if (spacing !== undefined) {
      const open = paragraphProps.slice(spacing.start, spacing.end);
      for (const [key, attribute] of [['spacingBefore', 'w:before'], ['spacingAfter', 'w:after']]) {
        const value = Number.parseInt(attrValue(open, attribute) ?? '', 10);
        if (Number.isFinite(value)) entry[key] = value;
      }
      const height = lineHeightOf(open, (entry.run ?? {}).size);
      if (height !== undefined) entry.lineHeight = height;
    }
    entry.run = describeRunProperties(body);
    styles.set(id, entry);
  }
  return result;
}

/** Merge a style's `w:basedOn` chain into one look. */
export function resolveStyle(styles, styleId) {
  const chain = [];
  let id = styleId;
  for (let depth = 0; depth < 6 && id !== undefined && styles !== undefined; depth += 1) {
    const entry = styles.get(id);
    if (entry === undefined) break;
    chain.unshift(entry);
    id = entry.basedOn;
  }
  const resolved = { run: {} };
  for (const entry of chain) {
    if (entry.align !== undefined) resolved.align = entry.align;
    if (entry.outlineLevel !== undefined) resolved.outlineLevel = entry.outlineLevel;
    if (entry.numbering === true) resolved.numbering = true;
    if (entry.name !== undefined) resolved.name = entry.name;
    for (const key of ['spacingBefore', 'spacingAfter', 'lineHeight', 'indentLeft', 'indentFirstLine']) {
      if (entry[key] !== undefined) resolved[key] = entry[key];
    }
    Object.assign(resolved.run, entry.run ?? {});
  }
  return resolved;
}

/**
 * Page geometry from the body's final `w:sectPr`.
 * @param xml - the decoded `word/document.xml`.
 * @returns width/height/margins in twips.
 */
export function readPageSetup(xml) {
  const page = { ...DEFAULT_PAGE };
  const start = xml.lastIndexOf('<w:sectPr');
  if (start === -1) return page;
  const { end, selfClosing } = endOfTag(xml, start);
  const section = selfClosing ? '' : bodyOf(xml.slice(start), 'w:sectPr') ?? '';
  const size = sliceElement(section, 'w:pgSz');
  if (size !== undefined) {
    const open = section.slice(size.start, size.end);
    const width = Number.parseInt(attrValue(open, 'w:w') ?? '', 10);
    const height = Number.parseInt(attrValue(open, 'w:h') ?? '', 10);
    if (Number.isFinite(width) && width > 0) page.widthTwips = width;
    if (Number.isFinite(height) && height > 0) page.heightTwips = height;
    page.landscape = (attrValue(open, 'w:orient') ?? '') === 'landscape';
  }
  const margins = sliceElement(section, 'w:pgMar');
  if (margins !== undefined) {
    const open = section.slice(margins.start, margins.end);
    for (const [key, attribute] of [['marginTop', 'w:top'], ['marginRight', 'w:right'], ['marginBottom', 'w:bottom'], ['marginLeft', 'w:left']]) {
      const value = Number.parseInt(attrValue(open, attribute) ?? '', 10);
      if (Number.isFinite(value) && value >= 0) page[key] = value;
    }
  }
  return page;
}

/**
 * The look of one paragraph: document defaults, then its style chain, then the
 * direct formatting Word wrote on the paragraph and its first run.
 * @param styles - the table from {@link parseStylesXml}.
 * @param defaults - document default run properties, when the package has them.
 * @param format - `paragraph.format` from {@link scanParagraphs}.
 * @returns merged `{ run, align, outlineLevel, numbering, name }`.
 */
export function resolveFormat(styles, defaults, format) {
  // `defaults` holds the document defaults from `w:docDefaults`. Run properties go
  // into the run look; paragraph ones (line height, space before/after) stay
  // paragraph-level and form the weakest layer of the paragraph look.
  const defaultRun = {};
  const defaultParagraph = {};
  for (const [key, value] of Object.entries(defaults ?? {})) {
    if (key === 'lineHeight' || key === 'spacingBefore' || key === 'spacingAfter') defaultParagraph[key] = value;
    else defaultRun[key] = value;
  }
  const base = resolveStyle(styles, 'Normal');
  const resolved = {
    run: { ...defaultRun, ...(base.run ?? {}) },
    align: base.align,
    outlineLevel: base.outlineLevel,
    numbering: base.numbering === true,
    name: base.name,
    spacingBefore: base.spacingBefore ?? defaultParagraph.spacingBefore,
    spacingAfter: base.spacingAfter ?? defaultParagraph.spacingAfter,
    lineHeight: base.lineHeight ?? defaultParagraph.lineHeight,
    indentLeft: base.indentLeft,
    indentFirstLine: base.indentFirstLine,
  };
  const styleId = format === undefined ? undefined : format.styleId;
  if (styleId !== undefined) {
    const named = resolveStyle(styles, styleId);
    if (named.align !== undefined) resolved.align = named.align;
    if (named.outlineLevel !== undefined) resolved.outlineLevel = named.outlineLevel;
    if (named.name !== undefined) resolved.name = named.name;
    if (named.numbering === true) resolved.numbering = true;
    for (const key of ['spacingBefore', 'spacingAfter', 'lineHeight', 'indentLeft', 'indentFirstLine']) {
      if (named[key] !== undefined) resolved[key] = named[key];
    }
    Object.assign(resolved.run, named.run ?? {});
  }
  if (format !== undefined) {
    if (format.align !== undefined) resolved.align = format.align;
    if (format.outlineLevel !== undefined) resolved.outlineLevel = format.outlineLevel;
    if (format.numbering === true) resolved.numbering = true;
    resolved.numberingLevel = format.numberingLevel ?? resolved.numberingLevel;
    for (const key of ['spacingBefore', 'spacingAfter', 'lineHeight', 'indentLeft', 'indentFirstLine']) {
      if (format[key] !== undefined) resolved[key] = format[key];
    }
    resolved.pageBreak = format.pageBreak === true;
    resolved.sectionBreak = format.sectionBreak === true;
    Object.assign(resolved.run, format.run ?? {});
  }
  return resolved;
}

/** Paragraph-level look: style id, alignment, indents, numbering, page break. */
function describeParagraphFormat(scope) {
  const paragraphProps = bodyOf(scope, 'w:pPr') ?? '';
  const format = { run: describeRunProperties(paragraphProps) };
  // Merge the first run's properties up front: they carry the font size an exact
  // line height has to be measured against (and the later blocks expect the final
  // run look, since nothing after them changes it).
  const firstRun = sliceElement(scope, 'w:r');
  // The run's own properties live inside it, not in its opening tag.
  if (firstRun !== undefined) {
    Object.assign(format.run, describeRunProperties(scope.slice(firstRun.start, firstRun.contentEnd)));
  }
  const styleId = valOf(paragraphProps, 'w:pStyle');
  if (styleId !== undefined) format.styleId = styleId;
  const align = valOf(paragraphProps, 'w:jc');
  if (align !== undefined) format.align = align;
  const outline = Number.parseInt(valOf(paragraphProps, 'w:outlineLvl') ?? '', 10);
  if (Number.isFinite(outline)) format.outlineLevel = outline;
  if (paragraphProps.includes('<w:numPr')) {
    format.numbering = true;
    const level = Number.parseInt(valOf(bodyOf(paragraphProps, 'w:numPr') ?? '', 'w:ilvl') ?? '', 10);
    if (Number.isFinite(level)) format.numberingLevel = level;
  }
  const indent = sliceElement(paragraphProps, 'w:ind');
  if (indent !== undefined) {
    const open = paragraphProps.slice(indent.start, indent.end);
    const left = Number.parseInt(attrValue(open, 'w:left') ?? '', 10);
    const firstLine = Number.parseInt(attrValue(open, 'w:firstLine') ?? '', 10);
    const hanging = Number.parseInt(attrValue(open, 'w:hanging') ?? '', 10);
    if (Number.isFinite(left)) format.indentLeft = left;
    if (Number.isFinite(firstLine)) format.indentFirstLine = firstLine;
    if (Number.isFinite(hanging)) format.indentFirstLine = -hanging;
  }
  const spacing = sliceElement(paragraphProps, 'w:spacing');
  if (spacing !== undefined) {
    const open = paragraphProps.slice(spacing.start, spacing.end);
    for (const [key, attribute] of [['spacingBefore', 'w:before'], ['spacingAfter', 'w:after']]) {
      const value = Number.parseInt(attrValue(open, attribute) ?? '', 10);
      if (Number.isFinite(value)) format[key] = value;
    }
    const height = lineHeightOf(open, (format.run ?? {}).size);
    if (height !== undefined) format.lineHeight = height;
  }
  if (paragraphProps.includes('<w:sectPr')) format.sectionBreak = true;
  if (scope.includes('<w:br') && /<w:br[^>]*w:type="page"/.test(scope)) format.pageBreak = true;
  return format;
}

/**
 * `w:tblBorders` → React-style borders for the table and its cells. Word states each
 * side as `w:sz` (eighths of a point) plus a colour; `nil` / `none` mean "no line".
 * An empty string or a missing block returns `undefined`, which keeps the neutral
 * grid this panel drew before (Word's own default depends on the table style).
 */
export function tableBorderCss(bordersXml) {
  if (typeof bordersXml !== 'string' || bordersXml === '') return undefined;
  const side = name => {
    const start = bordersXml.indexOf('<' + name);
    if (start === -1) return undefined;
    const { end } = endOfTag(bordersXml, start);
    const open = bordersXml.slice(start, end);
    const value = (attrValue(open, 'w:val') ?? 'single').toLowerCase();
    if (value === 'nil' || value === 'none') return 'none';
    const size = Number.parseInt(attrValue(open, 'w:sz') ?? '', 10);
    const color = colorOf(attrValue(open, 'w:color') ?? '') ?? '#000000';
    const px = Number.isFinite(size) && size > 0 ? Math.max(1, Math.round(size / 8 * 4 / 3)) : 1;
    return `${px}px solid ${color}`;
  };
  const insideH = side('w:insideH') ?? 'none';
  const insideV = side('w:insideV') ?? 'none';
  return {
    table: {
      borderTop: side('w:top') ?? 'none',
      borderBottom: side('w:bottom') ?? 'none',
      borderLeft: side('w:left') ?? 'none',
      borderRight: side('w:right') ?? 'none',
    },
    cell: { borderTop: insideH, borderBottom: insideH, borderLeft: insideV, borderRight: insideV },
  };
}

/**
 * `word/theme/theme1.xml` → the fonts a document falls back to when neither the run
 * nor `w:docDefaults` names one. Only the two families Word would use are taken:
 * `minor` for body text, `major` for headings.
 */
export function parseThemeXml(xml) {
  if (typeof xml !== 'string' || xml === '') return undefined;
  const family = tag => {
    const start = xml.indexOf('<' + tag);
    if (start === -1) return undefined;
    const close = xml.indexOf('</' + tag + '>', start);
    const body = xml.slice(start, close === -1 ? xml.length : close);
    const pick = name => {
      const match = body.match(new RegExp('<' + name + '\\s[^>]*typeface="([^"]*)"'));
      return match === null || match[1] === '' ? undefined : match[1];
    };
    return { latin: pick('a:latin'), eastAsia: pick('a:ea'), complex: pick('a:cs') };
  };
  const theme = { minor: family('a:minorFont'), major: family('a:majorFont') };
  return theme.minor === undefined && theme.major === undefined ? undefined : theme;
}

/** Decode the five XML entities Word writes plus numeric references. */
export function decodeXmlText(value) {
  return value.replace(/&(?:#x([0-9a-fA-F]+)|#([0-9]+)|(amp|lt|gt|quot|apos));/g, (match, hex, decimal, name) => {
    if (hex !== undefined) return String.fromCodePoint(Number.parseInt(hex, 16));
    if (decimal !== undefined) return String.fromCodePoint(Number.parseInt(decimal, 10));
    if (name === 'amp') return '&';
    if (name === 'lt') return '<';
    if (name === 'gt') return '>';
    if (name === 'quot') return '"';
    if (name === 'apos') return "'";
    return match;
  });
}

/**
 * Escape text for a `w:t` body.
 * @param value - plain text.
 * @returns the XML-safe form.
 */
export function escapeXmlText(value) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Find the end of one tag, honouring quoted attribute values.
 * @param xml - the document part.
 * @param from - offset of the `<`.
 * @returns the offset just past the closing `>`, and whether the tag self-closes.
 */
function endOfTag(xml, from) {
  let quote = '';
  for (let index = from + 1; index < xml.length; index += 1) {
    const char = xml[index];
    if (quote !== '') {
      if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === '>') {
      return { end: index + 1, selfClosing: xml[index - 1] === '/' };
    }
  }
  throw new DocxError('文档正文结构损坏（标签没有闭合）', 'OOXML_UNTERMINATED_TAG');
}

/**
 * Read the element name out of a start tag.
 * @param xml - the document part.
 * @param from - offset of the `<`.
 * @param to - offset just past `>`.
 * @returns the qualified name, e.g. `w:p`.
 */
function tagName(xml, from, to) {
  let index = from + 1;
  let name = '';
  while (index < to) {
    const char = xml[index];
    if (char === ' ' || char === '\t' || char === '\n' || char === '\r' || char === '/' || char === '>') break;
    name += char;
    index += 1;
  }
  return name;
}

/**
 * List the paragraphs of a document part with what may be edited in them.
 *
 * Paragraphs inside a text box are skipped: they live in a drawing, where a
 * text change would need layout awareness we do not have.
 * @param xml - the decoded `word/document.xml`.
 * @returns one descriptor per editable-or-refused paragraph, in document order.
 */
// --- Run formatting (the one thing a save writes besides text) -----------
//
// A run's `w:rPr` carries every character property. The editor sends only the
// properties the user actually changed, and those are merged into the run's own
// `w:rPr`, so styles, language tags and everything else Word put there survive
// a save untouched.

/** Word's CT_RPr child order; a property has to be inserted in this sequence. */
const RPR_ORDER = [
  'w:rStyle', 'w:rFonts', 'w:b', 'w:bCs', 'w:i', 'w:iCs', 'w:caps', 'w:smallCaps',
  'w:strike', 'w:dstrike', 'w:outline', 'w:shadow', 'w:emboss', 'w:imprint',
  'w:noProof', 'w:snapToGrid', 'w:vanish', 'w:webHidden', 'w:color', 'w:spacing',
  'w:w', 'w:kern', 'w:position', 'w:sz', 'w:szCs', 'w:highlight', 'w:u', 'w:effect',
  'w:bdr', 'w:shd', 'w:fitText', 'w:vertAlign', 'w:rtl', 'w:cs', 'w:em', 'w:lang',
  'w:eastAsianLayout', 'w:specVanish', 'w:oMath',
];
const RPR_RANK = new Map(RPR_ORDER.map((name, index) => [name, index]));
const RPR_UNKNOWN_RANK = 650;

/** Start/end of every child element in a fragment (comments and closers skipped). */
function childSpans(xml) {
  const spans = [];
  let index = 0;
  while (index < xml.length) {
    const open = xml.indexOf('<', index);
    if (open === -1) break;
    if (xml.startsWith('<!--', open)) {
      const close = xml.indexOf('-->', open + 4);
      index = close === -1 ? xml.length : close + 3;
      continue;
    }
    if (xml.startsWith('<?', open) || xml.startsWith('<!', open)) {
      const close = xml.indexOf('>', open);
      index = close === -1 ? xml.length : close + 1;
      continue;
    }
    const { end } = endOfTag(xml, open);
    if (xml[open + 1] === '/') {
      index = end;
      continue;
    }
    spans.push({ name: tagName(xml, open, end), start: open, end });
    index = end;
  }
  return spans;
}

/** The children of a `w:rPr` element, or an empty string when there is none. */
function rprInner(rprXml) {
  if (typeof rprXml !== 'string' || rprXml === '') return '';
  return rprXml.replace(/^<w:rPr\b[^>]*>/, '').replace(/<\/w:rPr>\s*$/, '');
}

/** Replace one child of a `w:rPr` body, keeping Word's element order. */
function setRprChild(inner, name, element) {
  let output = inner;
  const existing = childSpans(output).filter(span => span.name === name);
  for (const span of existing.slice().sort((left, right) => right.start - left.start)) {
    output = output.slice(0, span.start) + output.slice(span.end);
  }
  if (element === undefined) return output;
  const rank = RPR_RANK.get(name) ?? RPR_UNKNOWN_RANK;
  for (const span of childSpans(output)) {
    const other = RPR_RANK.get(span.name) ?? RPR_UNKNOWN_RANK;
    if (other > rank) return output.slice(0, span.start) + element + output.slice(span.start);
  }
  return output + element;
}

/**
 * Merge character overrides into a run's `w:rPr`.
 *
 * `undefined` leaves a property alone, `null` removes it (size, colour,
 * highlight), and a value sets it. The result is the whole `w:rPr` element, or
 * an empty string when nothing is left to declare.
 * @param rprXml - the run's current `w:rPr`, or undefined.
 * @param overrides - `{ bold?, italic?, underline?, strike?, size?, color?, highlight? }`.
 */
export function applyRunOverrides(rprXml, overrides) {
  if (overrides === undefined || overrides === null) return rprXml ?? '';
  let inner = rprInner(rprXml);
  const flag = (key, tags) => {
    if (overrides[key] === undefined) return;
    const on = overrides[key] === true;
    for (const tag of tags) inner = setRprChild(inner, tag, on ? '<' + tag + '/>' : '<' + tag + ' w:val="0"/>');
  };
  flag('bold', ['w:b', 'w:bCs']);
  flag('italic', ['w:i', 'w:iCs']);
  flag('strike', ['w:strike']);
  if (overrides.underline !== undefined) {
    inner = setRprChild(inner, 'w:u', overrides.underline ? '<w:u w:val="single"/>' : '<w:u w:val="none"/>');
  }
  if (overrides.size !== undefined) {
    if (overrides.size === null) {
      inner = setRprChild(inner, 'w:sz', undefined);
      inner = setRprChild(inner, 'w:szCs', undefined);
    } else {
      const half = Math.max(1, Math.round(Number(overrides.size) * 2));
      if (Number.isFinite(half)) {
        inner = setRprChild(inner, 'w:sz', '<w:sz w:val="' + half + '"/>');
        inner = setRprChild(inner, 'w:szCs', '<w:szCs w:val="' + half + '"/>');
      }
    }
  }
  if (overrides.color !== undefined) {
    if (overrides.color === null) {
      inner = setRprChild(inner, 'w:color', undefined);
    } else {
      const hex = String(overrides.color).replace('#', '').toUpperCase();
      if (/^[0-9A-F]{6}$/.test(hex)) inner = setRprChild(inner, 'w:color', '<w:color w:val="' + hex + '"/>');
    }
  }
  if (overrides.highlight !== undefined) {
    if (overrides.highlight === null) {
      inner = setRprChild(inner, 'w:highlight', undefined);
    } else {
      const value = String(overrides.highlight);
      if (/^[A-Za-z]+$/.test(value)) {
        inner = setRprChild(inner, 'w:highlight', '<w:highlight w:val="' + value + '"/>');
      }
    }
  }
  // A font choice is a run-level font name: Word stores the same name on four
  // script slots, so all four are written (otherwise a Chinese paragraph keeps
  // reading in the old eastAsia font while the Latin text switches).
  if (overrides.font !== undefined) {
    if (overrides.font === null) {
      inner = setRprChild(inner, 'w:rFonts', undefined);
    } else {
      const name = String(overrides.font).replace(/["<>&']/g, '');
      if (name !== '') {
        const attr = ' w:ascii="' + name + '" w:hAnsi="' + name + '" w:eastAsia="' + name + '" w:cs="' + name + '"';
        inner = setRprChild(inner, 'w:rFonts', '<w:rFonts' + attr + '/>');
      }
    }
  }
  return inner === '' ? '' : '<w:rPr>' + inner + '</w:rPr>';
}

/** One run of a rewritten paragraph: text plus the properties that changed. */
function renderSegmentRun(segment, run) {
  const text = typeof run.text === 'string' ? run.text : '';
  const rpr = applyRunOverrides(segment.rpr, run.overrides);
  if (text === '' && rpr === '') return '';
  const body = text === '' ? '' : '<w:t xml:space="preserve">' + escapeXmlText(text) + '</w:t>';
  return '<w:r>' + rpr + body + '</w:r>';
}

/** True when a rewritten group differs from the run it replaces. */
function segmentChanged(segment, group) {
  if (group === undefined) return true;
  if (group.length !== 1) return true;
  const run = group[0];
  if (run.text !== segment.text) return true;
  const overrides = run.overrides ?? {};
  return Object.keys(overrides).length > 0;
}

export function scanParagraphs(xml, tableStyles, palette) {
  const paragraphs = [];
  const frames = [];
  const tables = [];
  const ancestors = [];
  let textBoxDepth = 0;

  /** Where the paragraph sits, so the editor can rebuild the table grid. */
  const tableAt = () => {
    if (tables.length === 0) return undefined;
    const table = tables[tables.length - 1];
    return {
      row: table.row,
      cell: table.cell,
      depth: tables.length,
      /** Column widths in twips, from `w:tblGrid`. */
      grid: table.grid.length === 0 ? undefined : table.grid.slice(),
      /** How many grid columns this cell covers (`w:gridSpan`). */
      span: table.span,
      /** The cell width the document states (`w:tcW`), in twips. */
      layout: { ...table.defaultLayout, ...table.cellLayout },
      width: table.width,
      /** `w:tblBorders` verbatim: Word's own lines, not a neutral guess. */
      borders: table.borders,
      fill: table.cellFill ?? table.tableFill ?? (table.first && table.row === 1 ? table.rules.firstRow : undefined)
        ?? (!table.noBands && table.row > Number(table.first) ? table.rules[Math.floor((table.row - 1 - Number(table.first)) / (table.rules.size ?? 1)) % 2 ? 'band2Horz' : 'band1Horz'] : undefined) ?? table.rules.wholeTable,
    };
  };
  for (let index = 0; index < xml.length; index += 1) {
    if (xml[index] !== '<') {
      const next = xml.indexOf('<', index);
      index = next === -1 ? xml.length : next - 1;
      continue;
    }
    if (xml.startsWith('<!--', index)) {
      const end = xml.indexOf('-->', index + 4);
      index = end === -1 ? xml.length : end + 2;
      continue;
    }
    if (xml.startsWith('<![CDATA[', index)) {
      const end = xml.indexOf(']]>', index + 9);
      index = end === -1 ? xml.length : end + 2;
      continue;
    }
    if (xml.startsWith('<?', index)) {
      const end = xml.indexOf('?>', index + 2);
      index = end === -1 ? xml.length : end + 1;
      continue;
    }
    const closing = xml[index + 1] === '/';
    const { end, selfClosing } = endOfTag(xml, index);
    const name = closing ? tagName(xml, index + 1, end) : tagName(xml, index, end);
    const parent = ancestors[ancestors.length - 1];
    if (!closing && tables.length) {
      const table = tables[tables.length - 1];
      if (name === 'w:tc') table.cellLayout = {};
      if (parent === 'w:tcPr' && name === 'w:vAlign') {
        const alignment = attrValue(xml.slice(index, end), 'w:val');
        if (['top', 'center', 'bottom'].includes(alignment)) table.cellLayout.verticalAlign = alignment === 'center' ? 'middle' : alignment;
      }
      if ((parent === 'w:tblCellMar' || parent === 'w:tcMar') && /^w:(top|bottom|left|right|start|end)$/.test(name)) {
        const tag = xml.slice(index, end);
        const unit = attrValue(tag, 'w:type') ?? 'dxa';
        const width = unit === 'nil' ? '0' : attrValue(tag, 'w:w');
        if ((unit === 'dxa' || unit === 'nil') && /^\d+$/.test(width ?? '')) {
          const layout = parent === 'w:tcMar' ? table.cellLayout : (table.defaultLayout ??= {});
          const side = { top:'Top', bottom:'Bottom', left:'Left', right:'Right', start:'InlineStart', end:'InlineEnd' }[name.slice(2)];
          if (layout) layout['padding' + side] = Number(width) / 20 + 'pt';
        }
      }
    }
    if (closing) ancestors.pop();
    else if (!selfClosing) ancestors.push(name);
    const frame = frames.length > 0 ? frames[frames.length - 1] : undefined;

    if (!closing) {
      if (name === 'w:txbxContent' && !selfClosing) textBoxDepth += 1;
      if (name === 'w:tbl' && !selfClosing) {
        tables.push({ row: 0, cell: 0, grid: [], span: 1, rules: {}, first: false });
      } else if (tables.length && parent === 'w:tblPr' && name === 'w:tblStyle') {
        let id = attrValue(xml.slice(index, end), 'w:val');
        const chain = [], seen = new Set();
        while (tableStyles?.has(id) && !seen.has(id)) {
          seen.add(id);
          const entry = tableStyles.get(id);
          chain.push(entry.rules);
          id = entry.basedOn;
        }
        const rules = tables.at(-1).rules;
        for (const entry of chain.reverse()) Object.assign(rules, entry);
      } else if (tables.length && parent === 'w:tblPr' && name === 'w:tblLook') {
        const tag = xml.slice(index, end), mask = parseInt(attrValue(tag, 'w:val'), 16);
        for (const [key, attr, bit] of [['first','firstRow',32],['noBands','noHBand',512]]) {
          const value = attrValue(tag, 'w:' + attr);
          tables.at(-1)[key] = value === undefined ? Boolean(mask & bit) : /^(1|true|on)$/i.test(value);
        }
      } else if (tables.length > 0 && name === 'w:tr') {
        const table = tables[tables.length - 1];
        table.row += 1;
        table.cell = 0;
      } else if (tables.length > 0 && name === 'w:tc') {
        const table = tables[tables.length - 1];
        table.cell += 1;
        table.span = 1;
        table.width = undefined;
        table.cellFill = undefined;
      } else if (tables.length && name === 'w:shd' && (parent === 'w:tcPr' || parent === 'w:tblPr')) {
        const tag = xml.slice(index, end);
        const table = tables[tables.length - 1];
        table[parent === 'w:tcPr' ? 'cellFill' : 'tableFill'] = shading(tag, palette);
      } else if (tables.length > 0 && name === 'w:gridCol') {
        // `w:tblGrid` is the column geometry Word lays the table out with.
        const width = Number.parseInt(attrValue(xml.slice(index, end), 'w:w') ?? '', 10);
        if (Number.isFinite(width)) tables[tables.length - 1].grid.push(width);
      } else if (tables.length > 0 && name === 'w:gridSpan') {
        const span = Number.parseInt(attrValue(xml.slice(index, end), 'w:val') ?? '', 10);
        if (Number.isFinite(span) && span > 1) tables[tables.length - 1].span = span;
      } else if (tables.length > 0 && name === 'w:tcW') {
        const width = Number.parseInt(attrValue(xml.slice(index, end), 'w:w') ?? '', 10);
        if (Number.isFinite(width)) tables[tables.length - 1].width = width;
      } else if (tables.length > 0 && name === 'w:tblBorders') {
        const close = selfClosing ? end : xml.indexOf('</w:tblBorders>', end);
        if (close !== -1) {
          tables[tables.length - 1].borders = xml.slice(index, selfClosing ? end : close + '</w:tblBorders>'.length);
        }
      }
      if (name === 'w:p' && selfClosing) {
        // `<w:p/>` is Word's empty paragraph: it has no child to scan, and an
        // edit turns the tag itself into `<w:p>…</w:p>` (see applyParagraphEdits).
        if (textBoxDepth === 0) {
          paragraphs.push({
            index: paragraphs.length,
            start: index,
            closeStart: index,
            end,
            texts: [],
            text: '',
            runs: 0,
            segments: [],
            images: [],
            editable: true,
            reason: undefined,
            mergedRuns: false,
            selfClosing: true,
            format: describeParagraphFormat(xml.slice(index, end)),
            table: tableAt(),
          });
        }
      } else if (name === 'w:p') {
        frames.push({
          start: index,
          closeStart: selfClosing ? end : -1,
          end: -1,
          textBox: textBoxDepth > 0,
          texts: [],
          runs: 0,
          runDepth: 0,
          barrier: undefined,
          /** Byte spans of `w:drawing`/`w:pict`/`w:object` blocks, for image refs. */
          drawings: [],
          /** Marker tags seen in marker-only runs; a rewrite keeps their bytes. */
          markers: [],
          /** A `w:t` lives inside a `w:hyperlink`: a text-mode edit would
           * empty it, so such paragraphs must edit through their segments. */
          linkedText: false,
          /** Nesting depth of `w:hyperlink` wrappers, to spot linked text. */
          linkDepth: 0,
          /** A `w:t` lives inside a `w:hyperlink`: a text-mode edit would
           * empty it, so such paragraphs must edit through their segments. */
          linkedText: false,
          /** Text runs in order, with the formatting each one carries. */
          segments: [],
          /** The run being read, so its `w:rPr` and span can be captured. */
          run: undefined,
        });
      } else if (frame !== undefined) {
        if (name === 'w:r') {
          frame.runs += 1;
          if (!selfClosing) {
            // Remember where the run starts: a rewrite replaces these exact
            // bytes, so nothing between runs (bookmarks, proofing marks) moves.
            if (frame.runDepth === 0) {
              frame.run = { start: index, end: -1, rpr: undefined, rprStart: -1, texts: [], markers: [] };
            }
            frame.runDepth += 1;
          }
        } else if (name === 'w:rPr') {
          if (frame.run !== undefined && frame.run.rprStart === -1 && !selfClosing) {
            frame.run.rprStart = index;
          }
        } else if (name === 'w:t') {
          const node = {
            tagStart: index,
            tagEnd: selfClosing ? end : -1,
            contentStart: selfClosing ? -1 : end,
            contentEnd: selfClosing ? -1 : -1,
            selfClosing,
            text: '',
            run: frame.run,
          };
          frame.texts.push(node);
          if (frame.run !== undefined) frame.run.texts.push(node);
          if (frame.linkDepth > 0) frame.linkedText = true;
        } else if (name === 'w:hyperlink' && !selfClosing) {
          frame.linkDepth += 1;
        } else if (frame !== undefined && !selfClosing && (name === 'w:drawing' || name === 'w:pict' || name === 'w:object')) {
          // Remember the block's byte span so its picture refs can be shown.
          // The paragraph still locks (see RUN_BARRIERS): rewriting its runs
          // would drop the drawing, but the reader now gets to see the image.
          frame.drawings.push({ start: index, end: -1 });
          if (frame.barrier === undefined) frame.barrier = RUN_BARRIERS.get(name);
        } else if ((RUN_BARRIERS.has(name) || RUN_MARKERS.has(name)) && frame !== undefined && frame.barrier === undefined) {
          // A hard barrier locks the paragraph outright. A marker stays safe
          // while it keeps its own run: the rewrite touches only `w:t` runs,
          // so the marker's bytes survive — but a run that mixes the marker
          // with text has its span covered by the segment, and rewriting the
          // segment would drop the marker. That verdict waits for the run to
          // close: the marker may come before the run's `w:t`.
          if (RUN_BARRIERS.has(name)) {
            frame.barrier = RUN_BARRIERS.get(name);
          } else if (frame.run !== undefined) {
            frame.run.markers.push(name);
          } else {
            frame.markers.push(name);
          }
        } else if (PARAGRAPH_BARRIERS.has(name) && frame.barrier === undefined) {
          frame.barrier = PARAGRAPH_BARRIERS.get(name);
        }
      }
      index = end - 1;
      continue;
    }

    if (name === 'w:txbxContent') textBoxDepth = Math.max(0, textBoxDepth - 1);
    if (frame !== undefined && (name === 'w:drawing' || name === 'w:pict' || name === 'w:object')) {
      const open = frame.drawings.find(entry => entry.end === -1);
      if (open !== undefined) open.end = end;
    }
    if (name === 'w:hyperlink' && frame !== undefined) {
      // The opening branch already bumped linkDepth; closing unwinds it.
      if (closing) frame.linkDepth = Math.max(0, frame.linkDepth - 1);
    }
    if (name === 'w:tbl' && tables.length > 0) {
      tables.pop();
      index = end - 1;
      continue;
    }
    if (name === 'w:t' && frame !== undefined) {
      const node = frame.texts[frame.texts.length - 1];
      if (node !== undefined && node.tagEnd === -1) {
        node.contentEnd = index;
        node.tagEnd = end;
        node.text = decodeXmlText(xml.slice(node.contentStart, node.contentEnd));
      }
    } else if (name === 'w:rPr' && frame !== undefined && frame.run !== undefined) {
      if (frame.run.rprStart !== -1 && frame.run.rpr === undefined) {
        frame.run.rpr = xml.slice(frame.run.rprStart, end);
      }
    } else if (name === 'w:r' && frame !== undefined) {
      const run = frame.run;
      if (run !== undefined && run.end === -1) {
        run.end = end;
        let text = '';
        let complete = true;
        for (const node of run.texts) {
          if (node.selfClosing) continue;
          if (node.contentEnd === -1) { complete = false; continue; }
          text += node.text;
        }
        // A run with text is a segment: the editor shows and rewrites it by itself.
        if (complete && text !== '') {
          frame.segments.push({
            text,
            rpr: run.rpr,
            start: run.start,
            end: run.end,
            format: describeRunProperties(xml.slice(run.start, run.end)),
          });
          // The run mixed a marker (br/tab/…) with its text: the segment spans
          // the marker's bytes, so rewriting the segment would drop them.
          if (run.markers.length > 0 && frame.barrier === undefined) {
            frame.barrier = RUN_MARKERS.get(run.markers[0]);
          }
        } else if (run.markers.length > 0) {
          frame.markers.push(...run.markers);
        }
        frame.run = undefined;
      }
      frame.runDepth = Math.max(0, frame.runDepth - 1);
    } else if (name === 'w:p' && frames.length > 0) {
      const done = frames.pop();
      done.end = end;
      if (done.closeStart === -1) done.closeStart = index;
      if (done.textBox) {
        index = end - 1;
        continue;
      }
      let text = '';
      let complete = true;
      for (const node of done.texts) {
        if (node.selfClosing) continue;
        if (node.contentEnd === -1) {
          complete = false;
          continue;
        }
        text += node.text;
      }
      const barrier = done.barrier !== undefined
        ? done.barrier
        // A marker that kept its own run is safe to edit around; it only
        // matters when the paragraph's text cannot be fully resolved, in
        // which case the structural verdict below still applies.
        : done.markers.length > 0 && !complete ? '这一段落的结构无法完整解析，暂不支持编辑'
        : complete ? undefined : '这一段落的结构无法完整解析，暂不支持编辑';
      const images = [];
      for (const drawing of done.drawings) {
        if (drawing.end === -1) continue;
        const slice = xml.slice(drawing.start, drawing.end);
        // DrawingML sizes in EMU (9525 per CSS pixel); legacy VML writes points
        // in the shape style — normalised to the same unit.
        const extent = /wp:extent\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/.exec(slice);
        const vmlSize = /style="[^"]*?width:[ \t]*([\d.]+)pt[^"]*?height:[ \t]*([\d.]+)pt/.exec(slice);
        const cx = extent !== null ? Number(extent[1]) : vmlSize !== null ? Math.round(Number(vmlSize[1]) * 12700) : undefined;
        const cy = extent !== null ? Number(extent[2]) : vmlSize !== null ? Math.round(Number(vmlSize[2]) * 12700) : undefined;
        const descr = attrValue(slice, 'descr');
        for (const blip of slice.matchAll(/\ba:blip\b[^>]*\br:embed="([^"]+)"/g)) {
          images.push({ rel: blip[1], cx, cy, descr });
        }
        for (const ref of slice.matchAll(/\bv:imagedata\b[^>]*\br:(?:id|embed)="([^"]+)"/g)) {
          images.push({ rel: ref[1], cx, cy, descr });
        }
      }
      paragraphs.push({
        index: paragraphs.length,
        start: done.start,
        closeStart: done.closeStart,
        end: done.end,
        texts: done.texts,
        text,
        runs: done.runs,
        segments: done.segments,
        images,
        editable: barrier === undefined,
        reason: barrier,
        /** True when a `w:hyperlink` holds text: text-mode edits would empty
         * it, so they are redirected through the segment rewrite. */
        linkedText: done.linkedText,
        /** True when the paragraph mixes runs, so a rewrite collapses their formatting. */
        mergedRuns: done.texts.length > 1,
        selfClosing: false,
        format: describeParagraphFormat(xml.slice(done.start, done.end)),
        table: tableAt(),
      });
      index = end - 1;
      continue;
    }
    index = end - 1;
  }
  if (frames.length > 0) throw new DocxError('文档正文结构损坏（段落没有闭合）', 'OOXML_UNBALANCED');
  return paragraphs;
}

/**
 * Rewrite paragraph text in place.
 *
 * Every `w:t` of a paragraph is merged into the first one (which keeps that
 * run's formatting) and the rest are emptied; nothing outside the touched
 * paragraphs changes, so the part stays byte-identical elsewhere.
 * @param xml - the decoded `word/document.xml`.
 * @param edits - `{ index, text }` pairs, index as returned by {@link scanParagraphs}.
 * @returns the rewritten part plus what was applied and what was refused.
 */
/**
 * Rewrite a paragraph's runs from the editor's segment list.
 *
 * Runs the user did not touch keep their original bytes; a run that was split,
 * formatted or emptied is replaced by exactly the runs that came out of it, so
 * everything between runs (bookmarks, proofing marks) stays where it was.
 * @returns the new paragraph XML, or undefined when nothing changed.
 */
function rewriteParagraphRuns(xml, paragraph, runs) {
  if (paragraph.segments.length === 0) {
    const body = runs.map(run => renderSegmentRun({ rpr: undefined }, run)).join('');
    if (body === '') return undefined;
    const piece = xml.slice(paragraph.start, paragraph.end);
    if (paragraph.selfClosing) {
      const inner = xml.slice(paragraph.start + 1, paragraph.end).replace(/\/>\s*$/, '');
      const space = inner.search(/\s/);
      const attributes = space === -1 ? '' : inner.slice(space);
      return '<w:p' + attributes + '>' + body + '</w:p>';
    }
    const closeRelative = paragraph.closeStart - paragraph.start;
    return piece.slice(0, closeRelative) + body + piece.slice(closeRelative);
  }
  // Group runs by the segment they grew out of. Text typed at a boundary has no
  // source of its own; it follows the segment before it and inherits that run's
  // own `w:rPr` as the base for whatever the user asked for.
  const groups = new Map();
  let fallback = 0;
  for (const run of runs) {
    let source = Number.isInteger(run.source) ? run.source : fallback;
    if (source < 0 || source >= paragraph.segments.length) source = fallback;
    fallback = source;
    if (!groups.has(source)) groups.set(source, []);
    groups.get(source).push(run);
  }
  const items = [];
  for (let index = 0; index < paragraph.segments.length; index += 1) {
    const segment = paragraph.segments[index];
    const group = groups.get(index);
    if (!segmentChanged(segment, group)) continue;
    const replacement = (group ?? []).map(run => renderSegmentRun(segment, run)).join('');
    items.push({ start: segment.start, end: segment.end, replacement });
  }
  if (items.length === 0) return undefined;
  let piece = xml.slice(paragraph.start, paragraph.end);
  for (const item of items.sort((left, right) => right.start - left.start)) {
    piece = piece.slice(0, item.start - paragraph.start) + item.replacement + piece.slice(item.end - paragraph.start);
  }
  return piece;
}

/**
 * Spread a plain text edit over a linked paragraph's segments: every character
 * goes to the first segment, later segments become empty and their runs stay
 * untouched (the link structure survives even though its text is now empty).
 * @returns the runs payload, or undefined when the segments cannot hold the text.
 */
function segmentRunsForText(paragraph, text) {
  const runs = [];
  let remaining = text;
  for (let index = 0; index < paragraph.segments.length; index += 1) {
    const segment = paragraph.segments[index];
    if (index === 0) {
      runs.push({ text: remaining, source: 0 });
      remaining = '';
    } else if (remaining !== '') {
      // Text longer than the first segment keeps flowing into later segments.
      const take = remaining.slice(0, segment.text.length);
      runs.push({ text: take, source: index });
      remaining = remaining.slice(take.length);
    }
    // Segments past the text keep their original text: run without `text`
    // means "unchanged", so `rewriteParagraphRuns` leaves their bytes alone.
    if (index > 0 && runs[index] === undefined && segment.text !== '') {
      runs.push({ text: segment.text, source: index });
    }
  }
  return runs;
}

export function applyParagraphEdits(xml, edits) {
  const paragraphs = scanParagraphs(xml);
  const applied = [];
  const skipped = [];
  const pending = [];
  for (const edit of edits) {
    const paragraph = paragraphs[edit.index];
    if (paragraph === undefined) {
      skipped.push({ index: edit.index, reason: '段落不存在' });
      continue;
    }
    if (!paragraph.editable) {
      skipped.push({ index: edit.index, reason: paragraph.reason });
      continue;
    }
    if (edit.delete === true) {
      // Deleting a whole paragraph removes its XML block. Only an editable
      // paragraph outside a table may go: a table cell's `w:p` carries the
      // `w:tc` structure, and removing it would corrupt the row.
      if (paragraph.table !== undefined) {
        skipped.push({ index: edit.index, reason: '表格内的段落不能整段删除' });
        continue;
      }
      pending.push({ paragraph, deleteParagraph: true });
      continue;
    }
    if (Array.isArray(edit.runs)) {
      pending.push({
        paragraph,
        runs: edit.runs,
        text: edit.runs.map(run => (typeof run.text === 'string' ? run.text : '')).join(''),
      });
      continue;
    }
    if (paragraph.text === edit.text) continue;
    // A paragraph whose link holds text cannot take a text-mode edit: the
    // rewrite merges all `w:t`s into the first one and would empty the link's
    // run. Route it through the segments instead, which touch only the runs
    // whose text actually changed.
    if (paragraph.linkedText && paragraph.segments.length > 0) {
      const runs = segmentRunsForText(paragraph, edit.text);
      if (runs !== undefined) {
        pending.push({ paragraph, runs, text: edit.text });
        continue;
      }
    }
    pending.push({ paragraph, text: edit.text, runs: undefined });
  }
  pending.sort((left, right) => right.paragraph.start - left.paragraph.start);
  let output = xml;
  for (const item of pending) {
    const { paragraph } = item;
    if (item.deleteParagraph === true) {
      output = output.slice(0, paragraph.start) + output.slice(paragraph.end);
      applied.push({ index: paragraph.index, deleted: true });
      continue;
    }
    if (item.runs !== undefined) {
      const rewritten = rewriteParagraphRuns(xml, paragraph, item.runs);
      if (rewritten === undefined) continue;
      output = output.slice(0, paragraph.start) + rewritten + output.slice(paragraph.end);
      applied.push({ index: paragraph.index, mergedRuns: false, formatted: true });
      continue;
    }
    const text = item.text;
    let piece = output.slice(paragraph.start, paragraph.end);
    if (paragraph.selfClosing) {
      // `<w:p w:rsidR="…"/>` becomes a real paragraph carrying the same
      // attributes, so Word keeps whatever identity the empty tag had.
      const inner = piece.slice(1).replace(/\/>\s*$/, '');
      const space = inner.search(/\s/);
      const attributes = space === -1 ? '' : inner.slice(space);
      piece = '<w:p' + attributes + '><w:r><w:t xml:space="preserve">' + escapeXmlText(text) + '</w:t></w:r></w:p>';
    } else if (paragraph.texts.length === 0) {
      const closeRelative = paragraph.closeStart - paragraph.start;
      const run = '<w:r><w:t xml:space="preserve">' + escapeXmlText(text) + '</w:t></w:r>';
      piece = piece.slice(0, closeRelative) + run + piece.slice(closeRelative);
    } else {
      for (let index = paragraph.texts.length - 1; index >= 0; index -= 1) {
        const node = paragraph.texts[index];
        const tagStart = node.tagStart - paragraph.start;
        const tagEnd = node.tagEnd - paragraph.start;
        const value = index === 0 ? text : '';
        const replacement = '<w:t xml:space="preserve">' + escapeXmlText(value) + '</w:t>';
        piece = piece.slice(0, tagStart) + replacement + piece.slice(tagEnd);
      }
    }
    output = output.slice(0, paragraph.start) + piece + output.slice(paragraph.end);
    applied.push({ index: paragraph.index, mergedRuns: paragraph.mergedRuns });
  }
  return { xml: output, applied, skipped };
}

// --- Package-level API --------------------------------------------------

/** Media extensions the browser decodes without extra codecs; others stay hidden. */
const IMAGE_MIMES = Object.freeze({
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  bmp: 'image/bmp', webp: 'image/webp', svg: 'image/svg+xml',
});

/**
 * Read `word/_rels/document.xml.rels` into relationship ids.
 * @param xml - the decoded relationships part.
 * @returns a map of `r:embed` id → `{ target, external }`.
 */
export function parseDocumentRels(xml) {
  const rels = new Map();
  for (const match of xml.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attrValue(match[0], 'Id');
    const target = attrValue(match[0], 'Target');
    if (id === undefined || target === undefined) continue;
    rels.set(id, { target, external: attrValue(match[0], 'TargetMode') === 'External' });
  }
  return rels;
}

/** Base64 for a data URL, in chunks so the argument list stays small. */
function bytesToBase64(bytes) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

/**
 * Open a .docx and describe its paragraphs.
 * @param bytes - the whole package.
 * @returns the part text, its paragraphs, and a package-level refusal if any.
 */
export async function readDocx(bytes) {
  if (!(bytes instanceof Uint8Array)) throw new DocxError('没有拿到文件内容', 'DOCX_NO_BYTES');
  if (bytes.length > DOCX_MAX_BYTES) {
    throw new DocxError('文件超过 ' + Math.round(DOCX_MAX_BYTES / 1024 / 1024) + ' MB，编辑器未打开', 'DOCX_TOO_LARGE');
  }
  const pkg = parseZipPackage(bytes);
  const document = pkg.byName.get(DOCUMENT_PART);
  if (document === undefined) throw new DocxError('这个文件里没有 Word 正文（不是 .docx？）', 'DOCX_NO_DOCUMENT_PART');
  const blocked = pkg.byName.has(MACRO_PART)
    ? '这个文档启用了宏（.docm），为避免破坏签名与宏，编辑器不保存它'
    : undefined;
  const xml = UTF8.decode(await readEntryBytes(pkg, document));
  const stylesPart = pkg.byName.get(STYLES_PART);
  // A document that names no font in `w:docDefaults` inherits the theme's, which is
  // why an English body text reads as Cambria (the theme's minor font) in Word.
  const themePart = pkg.byName.get(THEME_PART);
  const themeXml = themePart === undefined ? '' : UTF8.decode(await readEntryBytes(pkg, themePart));
  const palette = tablePalette(themeXml);
  const table = parseStylesXml(stylesPart === undefined ? '' : UTF8.decode(await readEntryBytes(pkg, stylesPart)), palette);
  const paragraphs = scanParagraphs(xml, table.tableStyles, palette);
  const relsEntry = pkg.byName.get(RELS_PART);
  const rels = relsEntry === undefined ? new Map() : parseDocumentRels(UTF8.decode(await readEntryBytes(pkg, relsEntry)));
  const documentFolder = DOCUMENT_PART.slice(0, DOCUMENT_PART.lastIndexOf('/') + 1);
  for (const paragraph of paragraphs) {
    if (paragraph.images.length === 0) continue;
    paragraph.images = await Promise.all(paragraph.images.map(async image => {
      const relationship = rels.get(image.rel);
      if (relationship === undefined || relationship.external) return { ...image, missing: true };
      // Targets are relative to the document's own folder (`word/`); a leading
      // slash means package-absolute; a `#fragment` suffix is dropped.
      const name = relationship.target.replace(/^\.\//, '').split('#')[0];
      const entry = pkg.byName.get(name.startsWith('/') ? name.slice(1) : documentFolder + name);
      if (entry === undefined) return { ...image, missing: true };
      const mime = IMAGE_MIMES[name.slice(name.lastIndexOf('.') + 1).toLowerCase()];
      if (mime === undefined) return { ...image, unsupported: true };
      return { ...image, src: 'data:' + mime + ';base64,' + bytesToBase64(await readEntryBytes(pkg, entry)) };
    }));
  }
  return {
    pkg,
    xml,
    paragraphs,
    blocked,
    styles: table.styles,
    defaults: table.defaults,
    theme: parseThemeXml(themeXml),
    page: readPageSetup(xml),
  };
}

/**
 * Apply paragraph edits and rebuild the package.
 * @param options - the original bytes and the `{ index, text }` edits.
 * @returns the new package bytes plus what happened.
 */
export async function writeDocx({ bytes, edits }) {
  const { pkg, xml, paragraphs, blocked } = await readDocx(bytes);
  if (blocked !== undefined) throw new DocxError(blocked, 'DOCX_MACRO');
  if (edits.length === 0) return { bytes, applied: [], skipped: [], changed: false };
  const result = applyParagraphEdits(xml, edits);
  if (result.applied.length === 0) {
    return { bytes, applied: [], skipped: result.skipped, changed: false };
  }
  if (result.xml === xml) return { bytes, applied: [], skipped: result.skipped, changed: false };
  const encoded = new TextEncoder().encode(result.xml);
  const output = await writeZipPackage(pkg, new Map([[DOCUMENT_PART, encoded]]));
  return {
    bytes: output,
    applied: result.applied,
    skipped: result.skipped,
    changed: true,
    paragraphs,
  };
}

/**
 * Hex SHA-256 of the package, the save's conflict token.
 * @param bytes - the file content.
 * @returns the digest, or undefined when the runtime cannot compute one.
 */
export async function bytesDigest(bytes) {
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (!subtle) return undefined;
  const digest = await subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Whether a name is one this editor writes back.
 * @param path - workspace-relative or absolute path.
 * @returns true for {@link DOCX_EXTENSIONS}.
 */
export function isDocxPath(path) {
  const name = String(path ?? '').toLowerCase();
  return DOCX_EXTENSIONS.some(extension => name.endsWith('.' + extension));
}

/**
 * Write an edited package back through the Host route.
 *
 * The bytes travel as the request body (not as base64 in JSON) so a package
 * with images is not inflated by a third; the conflict token and the target
 * travel as query parameters.
 * @param request - Session, path, new bytes, and the digest they started from.
 * @returns the Host's answer; `conflict` means the file changed under the editor.
 */
export async function saveDocxBytes({ sessionId, path, bytes, baseDigest }) {
  const query = new URLSearchParams({ sessionId, path });
  if (typeof baseDigest === 'string' && baseDigest !== '') query.set('baseDigest', baseDigest);
  const response = await fetch(DOCX_SAVE_ROUTE + '?' + query.toString(), {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/octet-stream' },
    body: bytes,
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
 * Read the current on-disk bytes of one file through the plugin's own Host
 * route. Used for self-recovery: when the bytes the host pushed cannot be
 * parsed (the file was rewritten badly while the panel was open), the editor
 * re-fetches the disk state once before showing a dead end.
 * @param args - `{ sessionId, path }` of the file to read.
 * @returns the bytes, or undefined when the route refused.
 */
export async function readBytesFromHost({ sessionId, path }) {
  const query = new URLSearchParams({ sessionId, path });
  const response = await fetch(DOCX_READ_ROUTE + '?' + query.toString(), {
    method: 'GET',
    credentials: 'same-origin',
  });
  if (!response.ok) return undefined;
  let payload;
  try {
    payload = await response.json();
  } catch {
    return undefined;
  }
  if (!payload || payload.ok !== true || !Array.isArray(payload.bytes)) return undefined;
  return new Uint8Array(payload.bytes);
}
