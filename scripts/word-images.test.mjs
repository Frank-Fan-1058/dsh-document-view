// Regression: a docx paragraph that only carries a picture used to render as a
// bare 「只读」 badge with nothing in it. The scanner now keeps the drawing's
// byte span, reads the relationship id and size out of it, and `readDocx`
// resolves the media part into a data URL the editor can draw.
import assert from 'node:assert/strict';
import { parseDocumentRels, scanParagraphs } from '../src/docx.mjs';

const rels = parseDocumentRels('<Relationships>'
  + '<Relationship Id="rId1" Type="http://…/image" Target="media/pic.png"/>'
  + '<Relationship Id="rId2" Target="https://example.com/x.png" TargetMode="External"/>'
  + '</Relationships>');
assert.deepEqual(rels.get('rId1'), { target: 'media/pic.png', external: false });
assert.equal(rels.get('rId2').external, true);

const drawing = embed => '<w:drawing><wp:inline><wp:extent cx="1905000" cy="952500"/>'
  + '<wp:docPr id="1" name="图 1" descr="三证对照"/>'
  + `<a:graphic><pic:pic><pic:blipFill><a:blip r:embed="${embed}"/></pic:blipFill></pic:pic></a:graphic></wp:inline></w:drawing>`;
const xml = '<w:document><w:body>'
  + `<w:p><w:r>${drawing('rId1')}</w:r><w:r><w:t>图注文字</w:t></w:r></w:p>`
  + '<w:p><w:r><w:pict><v:shape style="width:158.75pt;height:79.4pt"><v:imagedata r:id="rId9"/></v:shape></w:pict></w:r></w:p>'
  + '<w:p><w:r><w:t>普通段落</w:t></w:r></w:p>'
  + '</w:body></w:document>';
const [picture, legacy, plain] = scanParagraphs(xml);
assert.equal(picture.editable, false);
assert.equal(picture.text, '图注文字');
assert.deepEqual(picture.images, [{ rel: 'rId1', cx: 1905000, cy: 952500, descr: '三证对照' }]);
assert.equal(legacy.editable, false);
// 158.75pt × 12700 EMU/pt and 79.4pt × 12700, rounded.
assert.deepEqual(legacy.images, [{ rel: 'rId9', cx: 2016125, cy: 1008380, descr: undefined }]);
assert.equal(plain.editable, true);
assert.deepEqual(plain.images, []);

console.log('Word embedded image regression passed');
