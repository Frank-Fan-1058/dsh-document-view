import assert from 'node:assert/strict';
import test from 'node:test';
import { annotationBook, formatAnnotationPrompt, nativeSlidePage } from '../src/annotations.mjs';

test('only a host part identity determines a native slide number', () => {
  assert.equal(nativeSlidePage('_r_2_', '_r_2_-sheet-0'), 1);
  assert.equal(nativeSlidePage('_r_2_', '_r_2_-sheet-11'), 12);
  for (const label of ['', '_r_3_-sheet-0', '_r_2_-sheet--1', '_r_2_-sheet-00', '_r_2_-sheet-9007199254740992']) {
    assert.equal(nativeSlidePage('_r_2_', label), null);
  }
});

test('page-only PPTX comments do not masquerade as PDF text marks', () => {
  const book = annotationBook(null);
  const native = book.add('slides.pptx', {
    surface: 'ppt-native', page: 4, type: 'comment', note: '调整图表标题', quote: 'not a real selection',
  });
  assert.equal(native.quote, '');
  assert.equal(book.update('slides.pptx', native.id, { note: '' }), undefined);
  const fallback = book.add('slides.pptx', { surface: 'ppt', page: 2, type: 'delete', quote: '保留真实原文' });
  const prompt = formatAnnotationPrompt('slides.pptx', [native, fallback]);
  assert.match(prompt, /第 4 页幻灯片 · 页级批注\n- 无文字选区/);
  assert.match(prompt, /- 意见：调整图表标题/);
  assert.match(prompt, /第 2 页幻灯片 · 删除\n- 目标（只删「」内的字符）：「保留真实原文」/);
  assert.doesNotMatch(prompt, /not a real selection/);
});
