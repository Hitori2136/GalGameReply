import { normalizeMessage } from '../src/lib/messages.js';
export const PEER = { chatType: 1, peerUid: 'u_friend', guildId: '' };
export const ACCOUNT = { uid: 'u_self', uin: '100001' };
export const NOW = 1797800000;
export function record(index, overrides = {}) {
  return { ...PEER, msgId: String(100000 + index), msgSeq: String(index), timestamp: NOW - 2000 + index * 10, senderUid: index % 3 === 0 ? 'u_self' : 'u_friend', senderUin: index % 3 === 0 ? '100001' : '100002', senderName: index % 3 === 0 ? '测试自己' : '测试朋友', segments: [{ type: 'text', text: `这是第 ${index} 条用于交流的普通文字内容。` }], ...overrides };
}
export class FakeReader {
  constructor(records, account = ACCOUNT) { this.records = records; this.account = account; this.calls = 0; this.directionCalls = []; this.historyCalls = 0; this.quoteCalls = 0; this.drafts = []; }
  async identity() { this.calls++; return this.account; }
  async message(peer, id) { this.calls++; return normalizeMessage(this.records.find(item => item.msgId === id || String(item.messageId) === id), peer); }
  async sequence(peer, seq) { this.calls++; this.quoteCalls++; return normalizeMessage(this.records.find(item => String(item.msgSeq) === String(seq)), peer); }
  async directional(peer, seq, count, after) {
    this.calls++; this.directionCalls.push({ seq: String(seq), count, after });
    const items = this.records.filter(item => after ? BigInt(item.msgSeq) >= BigInt(seq) : BigInt(item.msgSeq) <= BigInt(seq)).sort((a, b) => Number(BigInt(a.msgSeq) - BigInt(b.msgSeq)));
    if (!after) items.reverse();
    return items.slice(0, count).map(item => normalizeMessage(item, peer)).filter(Boolean);
  }
  async history(peer, anchor, count) {
    this.calls++; this.historyCalls++;
    let items = [...this.records].sort((a, b) => Number(BigInt(b.msgSeq) - BigInt(a.msgSeq)));
    if (anchor) { const index = items.findIndex(item => item.msgId === anchor); items = index < 0 ? [] : items.slice(index); }
    return items.slice(0, count).map(item => normalizeMessage(item, peer)).filter(Boolean);
  }
  async call(service, method, ...args) {
    this.calls++;
    if (service === 'msg' && method === 'setDraft') { this.drafts.push(args); return; }
    throw new Error('sensitive-provider-error');
  }
}
export const response = (prefix = '') => ({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ replies: [
  { style: 'natural', intent: '表达理解', text: `${prefix}听起来确实有点难选。` },
  { style: 'interactive', intent: '询问偏好', text: `${prefix}你最在意的是哪一点？` },
  { style: 'creative', intent: '建议换个角度', text: `${prefix}要不先把最不想选的排除掉？` },
] }) } }] });
export const defer = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
