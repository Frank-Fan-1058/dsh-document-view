import assert from 'node:assert/strict';
import test from 'node:test';
import { scanParagraphs } from '../src/docx.mjs';

test('table margins apply per side; an explicit zero and alignment stay local to a cell', () => {
  const xml = '<w:tbl><w:tblPr><w:tblCellMar><w:left w:w="120" w:type="dxa"/><w:top w:w="80"/></w:tblCellMar></w:tblPr>' +
    '<w:tr><w:tc><w:tcPr><w:vAlign w:val="center"/><w:tcMar><w:left w:w="0"/></w:tcMar></w:tcPr><w:p/></w:tc>' +
    '<w:tc><w:p/></w:tc></w:tr></w:tbl>';
  const [a,b] = scanParagraphs(xml);
  assert.deepEqual(a.table.layout, { paddingLeft:'0pt', paddingTop:'4pt', verticalAlign:'middle' });
  assert.deepEqual(b.table.layout, { paddingLeft:'6pt', paddingTop:'4pt' });
});
