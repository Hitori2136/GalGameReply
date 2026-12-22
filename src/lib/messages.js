import { fail } from './errors.js';

export function normalizePeer(input) {
  const type = Number(input?.chatType), uid = String(input?.peerUid || '');
  if (![1, 2, 100].includes(type) || (type === 2 ? !/^\d{1,20}$/.test(uid) : !/^u_[a-zA-Z0-9_-]{1,100}$/.test(uid))) return null;
  return { chatType: type, peerUid: uid, guildId: '' };
}
export const peerKey = peer => `${peer?.chatType}:${peer?.peerUid}`;
export const messageKey = (peer, id) => `${peerKey(peer)}:${id}`;
export const validId = id => typeof id === 'string' && /^\d{1,40}$/.test(id) && id !== '0';
export function requestTarget(input) {
  const peer = normalizePeer(input?.peer);
  if (!peer || !validId(input?.msgId)) fail('INPUT', '消息或会话标识无效');
  return { peer, msgId: input.msgId };
}
export const scalar = value => value == null ? '' : String(value);
export function seconds(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number > 1e12 ? number / 1000 : number) : 0;
}
export function compareMessages(a, b) {
  if (a.time !== b.time) return a.time - b.time;
  if (a.seq && b.seq && a.seq !== b.seq) return BigInt(a.seq) < BigInt(b.seq) ? -1 : 1;
  return a.id.length - b.id.length || a.id.localeCompare(b.id);
}
export const uniqueSorted = messages => [...new Map(messages.filter(Boolean).map(item => [item.id, item])).values()].sort(compareMessages);
export const isSelf = (message, account) => Boolean((message.senderUid && account.uid && message.senderUid === account.uid) || (message.senderUin && account.uin && message.senderUin === account.uin));
export const sameSender = (a, b) => Boolean((a.senderUid && b.senderUid && a.senderUid === b.senderUid) || (a.senderUin && a.senderUin !== '0' && b.senderUin && a.senderUin === b.senderUin));

function nativeSegments(elements = []) {
  return elements.slice(0, 128).map(item => {
    const elementId = scalar(item.elementId);
    if (item.textElement) {
      const text = item.textElement;
      return Number(text.atType) ? { type: Number(text.atType) === 1 ? 'atAll' : 'at', uid: text.atUid, uin: text.atNtUin, name: text.content } : { type: 'text', text: text.content || '' };
    }
    if (item.picElement) { const p = item.picElement; return { type: 'image', id: p.fileUuid, md5: p.md5HexStr, summary: p.summary, subType: p.picSubType, extra: { path: p.sourcePath, elementId } }; }
    if (item.faceElement) return { type: 'face', id: item.faceElement.faceIndex, name: item.faceElement.faceName };
    if (item.marketFaceElement) return { type: 'marketFace', id: item.marketFaceElement.emojiId, md5: item.marketFaceElement.key, width: item.marketFaceElement.emojiPackageId, summary: item.marketFaceElement.faceName, extra: { elementId } };
    if (item.replyElement) return { type: 'reply', id: scalar(item.replyElement.replayMsgId || item.replyElement.replyMsgId || item.replyElement.sourceMsgIdInRecords), size: scalar(item.replyElement.replayMsgSeq || item.replyElement.replyMsgSeq) };
    const known = [['pttElement', 'record'], ['fileElement', 'file'], ['videoElement', 'video'], ['arkElement', 'json'], ['multiForwardMsgElement', 'forward'], ['grayTipElement', 'system']].find(([key]) => item[key]);
    return { type: known?.[1] || 'unknown' };
  });
}
export function normalizeMessage(raw, peer) {
  if (!raw || typeof raw !== 'object') return null;
  const actualPeer = normalizePeer(raw) || peer;
  if (peerKey(actualPeer) !== peerKey(peer)) return null;
  const id = scalar(raw.msgId), seq = scalar(raw.msgSeq), time = seconds(raw.timestamp) || seconds(raw.msgTime);
  if (!validId(id) || !/^\d{1,40}$/.test(seq) || !time) return null;
  const source = Array.isArray(raw.segments) ? raw.segments.slice(0, 128) : nativeSegments(raw.elements);
  const segments = source.length ? source : [{ type: 'text', text: scalar(raw.rawText).slice(0, 64000) || '[未知消息]' }];
  const quote = raw.quote && typeof raw.quote === 'object' ? { id: scalar(raw.quote.msgId || raw.quote.messageId), seq: scalar(raw.quote.msgSeq), text: scalar(raw.quote.rawText).slice(0, 4000), time: seconds(raw.quote.timestamp) } : null;
  const replies = segments.filter(item => item?.type === 'reply').map(item => ({ id: scalar(item.extra?.msgId || item.id), seq: scalar(item.size), text: '', time: 0 }));
  return { id, seq, time, peer, senderUid: scalar(raw.senderUid), senderUin: scalar(raw.senderUin), senderName: scalar(raw.senderCard || raw.senderName || raw.sendMemberName || raw.sendNickName).slice(0, 100), segments, quotes: quote ? [quote] : replies, textOnly: segments.length > 0 && segments.every(item => item?.type === 'text') };
}
export const textOf = message => message.segments.filter(item => item?.type === 'text' || item?.type === 'markdown').map(item => scalar(item.text)).join('');
export function selectSide(candidates, target, policy, direction) {
  const down = direction === 'after', count = policy[direction], extra = policy[down ? 'senderAfter' : 'senderBefore'];
  const ordered = uniqueSorted(candidates).filter(item => item.id !== target.id && (down ? compareMessages(item, target) > 0 : compareMessages(item, target) < 0) && Math.abs(item.time - target.time) <= policy.windowMinutes * 60);
  if (!down) ordered.reverse();
  const general = ordered.slice(0, count), ids = new Set(general.map(item => item.id));
  const sender = ordered.filter(item => !ids.has(item.id) && sameSender(item, target)).slice(0, extra);
  return { messages: [...general, ...sender], complete: general.length >= count && sender.length >= extra };
}
export const selectContext = (candidates, target, policy) => uniqueSorted([target, ...selectSide(candidates, target, policy, 'before').messages, ...selectSide(candidates, target, policy, 'after').messages]);
