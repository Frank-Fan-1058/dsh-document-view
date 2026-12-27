import test from 'node:test';
import assert from 'node:assert/strict';
import { scanParagraphs } from '../src/docx.mjs';

test('white header uses its cell fill; adjacent cell inherits the table, not the header or run fill', () => {
  const xml = '<w:tbl><w:tblPr><w:shd w:fill="eeeeee"/></w:tblPr><w:tr>' +
    '<w:tc><w:tcPr><w:shd w:val="clear" w:fill="17365D"/></w:tcPr>' +
    '<w:p><w:r><w:rPr><w:color w:val="FFFFFF"/><w:shd w:fill="999999"/></w:rPr><w:t>Header</w:t></w:r></w:p></w:tc>' +
    '<w:tc><w:p/></w:tc></w:tr></w:tbl>';
  const [header, adjacent] = scanParagraphs(xml);
  assert.equal(header.text, 'Header');
  assert.equal(header.table.fill, '#17365D');
  assert.equal(adjacent.table.fill, '#eeeeee');
});
