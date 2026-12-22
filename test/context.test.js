import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeConfig, patchConfig } from '../src/lib/config.js';
import { ContextBuilder } from '../src/lib/context.js';
import { compareMessages, isSelf, normalizeMessage, sameSender, selectSide } from '../src/lib/messages.js';
import { ACCOUNT, FakeReader, NOW, PEER, record } from './helpers.js';
const records = () => Array.from({ length: 200 }, (_, i) => record(i + 1));
const basicConfig = () => patchConfig({}, { expansionEnabled: false });
const build = (data, cfg = basicConfig(), id = '100100', reader = new FakeReader(data)) => new ContextBuilder(reader, cfg, ACCOUNT, undefined, NOW * 1000).build(PEER, id);

test('adds sender extras outside ordinary context, de-duplicates and sorts chronologically', async () => {
  const result = await build(records());
  assert.equal(result.messages.length, 1 + 15 + 15 + 6 + 6);
  assert.equal(new Set(result.messages.map(item => item.id)).size, result.messages.length);
  assert.deepEqual(result.messages, [...result.messages].sort(compareMessages));
  const before = result.messages.filter(item => item.time < result.target.time);
  assert.equal(before.length, 21); assert(before.slice(0, 6).every(item => sameSender(item, result.target)));
});
test('time window and message quotas both apply, including messages on the exact boundary', async () => {
  const cfg = patchConfig(basicConfig(), { contexts: { private: { windowMinutes: 1 } } });
  const result = await build(records(), cfg);
  assert.equal(result.messages.length, 13); assert(result.messages.every(item => Math.abs(item.time - result.target.time) <= 60));
});
test('group policy uses 10 + 5 independently on both sides', async () => {
  const peer = { chatType: 2, peerUid: '123456', guildId: '' }, data = records().map(item => ({ ...item, ...peer }));
  const result = await new ContextBuilder(new FakeReader(data), basicConfig(), ACCOUNT, undefined, NOW * 1000).build(peer, '100100');
  assert.equal(result.messages.length, 31);
});
test('zero message and sender limits produce only the target without directional reads', async () => {
  const cfg = patchConfig(basicConfig(), { contexts: { private: { before: 0, after: 0, senderBefore: 0, senderAfter: 0 } } }), reader = new FakeReader(records());
  const result = await build(records(), cfg, '100100', reader);
  assert.equal(result.messages.length, 1); assert.equal(reader.directionCalls.length, 0);
});
test('short targets expand once, using configured hard bounds', async () => {
  const data = records(); data[99].segments = [{ type: 'text', text: '那个呢？' }];
  const result = await build(data, normalizeConfig());
  assert.equal(result.expanded, true); assert.equal(result.messages.length, 115);
  assert(result.scanned <= normalizeConfig().limits.maxScanMessages);
});
test('disabling expansion keeps the configured base limits for short targets', async () => {
  const data = records(); data[99].segments = [{ type: 'text', text: '那个呢？' }];
  const result = await build(data); assert.equal(result.expanded, false); assert.equal(result.messages.length, 43);
});
test('scan limit caps reads even when the target sender is sparse', async () => {
  const data = records().map(item => ({ ...item, senderUid: 'u_other', senderUin: '999999' })); data[99] = record(100);
  const cfg = patchConfig(basicConfig(), { limits: { maxScanMessages: 50 } });
  const result = await build(data, cfg); assert(result.scanned <= 50); assert(result.warnings.includes('scan-limit'));
  assert(result.messages.some(item => item.time < result.target.time)); assert(result.messages.some(item => item.time > result.target.time));
});
test('reads window-external quoted originals with depth, age, and count caps', async () => {
  const data = records(); data[99].quote = { msgId: '100001', msgSeq: '1', rawText: '引用摘要' };
  data[0].timestamp = NOW - 86400;
  const result = await build(data); assert(result.messages.some(item => item.id === '100001'));
  assert.deepEqual(result.quoteLinks.get('100100'), [{ id: '100001', status: 'read' }]);
  const noQuotes = await build(data, patchConfig(basicConfig(), { limits: { maxQuotedMessages: 0 } }));
  assert(!noQuotes.messages.some(item => item.id === '100001')); assert.equal(noQuotes.quoteLinks.get('100100')[0].status, 'unavailable');
  data[0].timestamp = NOW - 40 * 86400;
  const old = await build(data); assert(!old.messages.some(item => item.id === '100001'));
});
test('quote failures retain a type/summary marker instead of dropping the reference', async () => {
  const data = records(); data[99].quote = { msgId: '999999999', msgSeq: '999999999', rawText: '无法读取的引用' };
  const result = await build(data);
  assert.equal(result.quoteLinks.get('100100')[0].summary, '无法读取的引用'); assert(result.warnings.includes('quote-unavailable'));
});
test('only recent own plain text messages become tone samples, without context duplicates', async () => {
  const data = records(); data.push(record(201, { timestamp: NOW + 1 }), record(202, { timestamp: NOW - 4 * 86400, senderUid: 'u_self', senderUin: '100001' }));
  data[197].segments = [{ type: 'image', id: 'image12345' }];
  const cfg = patchConfig(basicConfig(), { learning: { enabled: true, privateCount: 20 } });
  const result = await build(data, cfg);
  assert.equal(result.styles.length, 20);
  const ids = new Set(result.messages.map(item => item.id));
  for (const item of result.styles) { assert(isSelf(item, ACCOUNT)); assert(item.textOnly); assert(item.time >= NOW - 3 * 86400 && item.time <= NOW); assert(!ids.has(item.id)); }
});
test('learning disabled never requests latest-history scans', async () => {
  const reader = new FakeReader(records()); await build(records(), basicConfig(), '100100', reader); assert.equal(reader.historyCalls, 0);
});
test('context duplicates count toward the latest own-message quota without pulling older substitutes', async () => {
  const data = records(), cfg = patchConfig(basicConfig(), { learning: { enabled: true } });
  const result = await build(data, cfg, '100200');
  const contextIds = new Set(result.messages.map(item => item.id));
  const latestOwnIds = data.filter(item => item.senderUid === ACCOUNT.uid).reverse().slice(0, 20).map(item => item.msgId);
  const expected = latestOwnIds.filter(id => !contextIds.has(id)).reverse();
  assert(expected.length < 20); assert.deepEqual(result.styles.map(item => item.id), expected);
});
test('self messages and invalid targets are rejected before collecting context', async () => {
  const reader = new FakeReader(records());
  await assert.rejects(build(records(), basicConfig(), '100099', reader), error => error.code === 'SELF');
  assert.equal(reader.directionCalls.length, 0);
  await assert.rejects(build(records(), basicConfig(), '99999999'), error => error.code === 'TARGET');
});
test('side selection preserves bigint IDs and time ordering without lossy numeric coercion', () => {
  const a = normalizeMessage(record(1, { msgId: '9223372036854775000', msgSeq: '9223372036854775000' }), PEER);
  const b = normalizeMessage(record(2, { msgId: '9223372036854775001', msgSeq: '9223372036854775001', timestamp: a.time }), PEER);
  assert(compareMessages(a, b) < 0); assert.equal(selectSide([a, b], b, { before: 1, senderBefore: 0, windowMinutes: 1 }, 'before').messages[0].id, a.id);
});
test('cancelled context building stops instead of returning a partial snapshot', async () => {
  const controller = new AbortController(); controller.abort();
  await assert.rejects(new ContextBuilder(new FakeReader(records()), basicConfig(), ACCOUNT, controller.signal).build(PEER, '100100'), error => error.code === 'CANCELLED');
});
