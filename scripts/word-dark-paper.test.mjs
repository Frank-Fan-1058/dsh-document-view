// Dark paper: the Word page follows the app's colour scheme, so the document's
// own black ink and pale cell fills have to be remapped. Light paper must stay
// byte-identical to the document — a light user never sees a colour change.
import assert from 'node:assert/strict';
import { paperColorFor, paperFillFor, paperLuminance, paperParseColor } from '../src/docx-editor.mjs';

const luminance = hex => paperLuminance(paperParseColor(hex));

// Light paper is a pass-through, including values that are not colours at all.
assert.equal(paperColorFor('#000000', false), '#000000');
assert.equal(paperColorFor('inherit', false), 'inherit');
assert.equal(paperFillFor('#EFEFEF', false), '#EFEFEF');
assert.equal(paperFillFor(undefined, false), undefined);
assert.equal(paperFillFor('transparent', false), 'transparent');

// Dark paper lifts dark ink far enough to read on #1c1f24.
const black = paperColorFor('#000000', true);
assert.match(black, /^#[0-9a-f]{6}$/);
assert.ok(luminance(black) >= 0.4, 'black ink must be lifted on dark paper, got ' + black);
const darkGrey = paperColorFor('#333333', true);
assert.ok(luminance(darkGrey) >= 0.4, 'dark grey ink must be lifted, got ' + darkGrey);
// The lift keeps the hue: a lifted blue stays a blue (channel order preserved).
const navy = paperParseColor(paperColorFor('#003366', true));
assert.ok(navy !== null && navy.b > navy.r && navy.b > navy.g, 'a navy run must stay blue, got ' + paperColorFor('#003366', true));

// Ink that is already bright is left alone: a highlighted or coloured run reads
// on dark paper exactly as the document asked.
assert.equal(paperColorFor('#FFD700', true), '#FFD700');
assert.equal(paperColorFor('#E6E8EC', true), '#E6E8EC');

// Values the probe cannot read are passed through untouched.
assert.equal(paperColorFor('', true), '');
assert.equal(paperColorFor('rgb(0, 0, 0)', true).startsWith('#'), true);

// Cell fills drop into the paper's own range instead of staying a white block.
const header = paperFillFor('#DEEAF6', true);
assert.match(header, /^#[0-9a-f]{6}$/);
assert.ok(luminance(header) <= 0.3, 'a pale header band must not stay bright, got ' + header);
assert.ok(luminance(paperFillFor('#FFFFFF', true)) <= 0.3, 'white fill must be pulled down');
// An already dark fill is left alone, and a fill that is not a colour survives.
assert.equal(paperFillFor('#141414', true), '#141414');
assert.equal(paperFillFor('transparent', true), 'transparent');

console.log('Word dark paper regression passed');
