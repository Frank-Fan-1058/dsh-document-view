import assert from 'node:assert/strict';
import { parseStylesXml, scanParagraphs, tablePalette } from '../src/docx.mjs';

const palette = tablePalette('<a:clrScheme><a:accent1><a:srgbClr val="176C99"/></a:accent1></a:clrScheme>');
const fill = attrs => `<w:tcPr><w:shd ${attrs}/></w:tcPr>`;
const condition = (type, attrs) => `<w:tblStylePr w:type="${type}">${fill(attrs)}</w:tblStylePr>`;
const { tableStyles } = parseStylesXml('<w:styles><w:style w:type="table" w:styleId="Base">' + fill('w:fill="EFEFEF"') + condition('firstRow','w:themeFill="accent1" w:fill="FFFFFF"') + condition('band1Horz','w:fill="111111"') + '</w:style><w:style w:type="table" w:styleId="Child"><w:basedOn w:val="Base"/>' + condition('band2Horz','w:fill="222222"') + '</w:style></w:styles>', palette);
function rows(look, direct = '') {
  const cells = ['', '', '', fill('w:val="nil"'), fill('w:themeFill="missing" w:fill="AABBCC"')];
  const xml = `<w:tbl><w:tblPr><w:tblStyle w:val="Child"/><w:tblLook ${look}/>${direct}</w:tblPr>` + cells.map(tc => `<w:tr><w:tc>${tc}<w:p><w:r><w:t>x</w:t></w:r></w:p></w:tc></w:tr>`).join('') + '</w:tbl>';
  return scanParagraphs(xml, tableStyles, palette).map(p => p.table.fill);
}
assert.deepEqual(rows('w:val="0020"'), ['#176C99','#111111','#222222','transparent','#AABBCC']);
assert.deepEqual(rows('w:val="0020" w:firstRow="0" w:noHBand="1"').slice(0,3), Array(3).fill('#EFEFEF'));
assert.deepEqual(rows('w:firstRow="1"','<w:shd w:fill="BBBBBB"/>').slice(0,3), Array(3).fill('#BBBBBB'));
assert.equal(rows('', '<w:shd w:themeFill="accent1" w:themeFillTint="00"/>')[0], '#FFFFFF');
assert.equal(rows('', '<w:shd w:themeFill="accent1" w:themeFillShade="00"/>')[0], '#000000');
console.log('Word table style fill regression passed');
