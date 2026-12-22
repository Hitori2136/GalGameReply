import { normalizePeer, peerKey } from './lib/messages.js';

const ROOTS = '.aio, .aio-container, .chat-container, .chat-panel, .aio-panel';
const EDITORS = '.ck-editor__editable[contenteditable="true"], .ql-editor[contenteditable="true"], .chat-input-area [contenteditable="true"], .chat-input [contenteditable="true"], .input-area [contenteditable="true"], .native-editor[contenteditable="true"], textarea.native-editor';
export const visible = node => Boolean(node?.isConnected && node.getClientRects().length && getComputedStyle(node).visibility !== 'hidden');
export const readEditor = editor => /^(INPUT|TEXTAREA)$/.test(editor.tagName) ? editor.value : (editor.innerText ?? editor.textContent ?? '');
export const hasRichDraft = editor => Boolean(editor.querySelector('img, video, audio, [data-type="at"], .mention, [contenteditable="false"]'));
export function findComposer(row) {
  const root = row?.closest(ROOTS);
  if (!root) return null;
  const editors = [...root.querySelectorAll(EDITORS)].filter(node => !node.closest('.ggr-panel') && visible(node));
  return editors.length === 1 ? { editor: editors[0], root } : null;
}
function peerFrom(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 2) return null;
  const direct = normalizePeer(value); if (direct) return direct;
  for (const key of ['peer', 'currentPeer', 'activePeer', 'aioData', 'currentAioData', 'chatInfo', 'session', 'contact']) {
    const found = peerFrom(value[key]?.value || value[key], depth + 1); if (found) return found;
  }
  return null;
}
export function assertComposerPeer(ctx, row, peer) {
  if (!visible(row)) throw new Error('目标消息已离开当前消息区，请回到该消息后再选择');
  const result = findComposer(row);
  if (!result) throw new Error('未识别到当前聊天输入框，请先关闭其他输入面板并返回聊天');
  let instance = ctx.vue?.getInstance(result.editor);
  for (let depth = 0; instance && depth < 10; depth++, instance = instance.parent) {
    const current = peerFrom(instance.props) || peerFrom(instance.setupState);
    if (current) {
      if (peerKey(current) !== peerKey(peer)) throw new Error('当前会话已切换，请重新选择目标消息');
      break;
    }
  }
  return result;
}
export function insertReply(editor, text) {
  const original = readEditor(editor), insertion = original.trim() ? `\n${text}` : text;
  if (/^(INPUT|TEXTAREA)$/.test(editor.tagName)) {
    const prototype = editor.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(editor, original + insertion);
    editor.dispatchEvent(new Event('input', { bubbles: true })); editor.focus(); editor.setSelectionRange(editor.value.length, editor.value.length);
    return true;
  }
  editor.focus();
  const selection = editor.ownerDocument.getSelection(), range = editor.ownerDocument.createRange();
  range.selectNodeContents(editor); range.collapse(false); selection.removeAllRanges(); selection.addRange(range);
  let inputReceived = false;
  const observed = () => { inputReceived = true; };
  editor.addEventListener('input', observed);
  try { editor.ownerDocument.execCommand?.('insertText', false, insertion); } finally { editor.removeEventListener('input', observed); }
  const after = readEditor(editor);
  if (after !== original && after.replace(/\r/g, '').trimEnd().endsWith(text.replace(/\r/g, '').trimEnd())) {
    if (!inputReceived) editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: insertion }));
    return true;
  }
  if (after !== original) throw new Error('输入框只写入了部分内容，请先检查当前草稿');
  return false;
}
