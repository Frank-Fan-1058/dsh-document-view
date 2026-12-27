import assert from 'node:assert/strict';
import test from 'node:test';
import { wordInputEvents } from '../src/docx-editor.mjs';

test('IME preedit never enters the draft, including across paragraph renders', () => {
  const active = { current: false }, writes = [], cell = { textContent: '原' };
  const render = () => wordInputEvents(active, (node, force) => writes.push([node.textContent, force]));
  render().onCompositionStart();
  for (const text of ['n', 'ni', '你']) {
    cell.textContent = '原' + text;
    render().onInput({ currentTarget: cell });
  }
  assert.deepEqual(writes, []);
  render().onCompositionEnd({ currentTarget: cell });
  cell.textContent += '。';
  render().onInput({ currentTarget: cell });
  assert.deepEqual(writes, [['原你', true], ['原你。', false]]);
});

test('native and synthetic composing signals suppress preedit without a start event', () => {
  const events = wordInputEvents({ current: false }, () => assert.fail('unexpected draft write'));
  events.onInput({ nativeEvent: { isComposing: true } });
  events.onInput({ isComposing: true });
});
