import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout } from 'node:timers';
import { CloverReader, extractRecords } from '../src/lib/reader.js';
import { normalizeConfig, patchConfig } from '../src/lib/config.js';
import { GenerationService } from '../src/lib/service.js';
import { ACCOUNT, NOW, PEER, record, response } from './helpers.js';

const context = nt => ({ nt, setTimeout });
const raw = index => {
  const item = record(index), { timestamp, segments, ...native } = item;
  return { ...native, timestamp: 0, msgTime: String(timestamp), elements: segments.map(segment => ({ textElement: { content: segment.text } })) };
};
test('identity lookup falls back to trusted login state if profile lookup fails', async () => {
  const reader = new CloverReader(context({ auth: { getSelfInfo() { throw new Error('private profile failure'); }, getLoginState: () => ({ ...ACCOUNT, loggedIn: true, online: true }) } }));
  assert.deepEqual(await reader.identity(), ACCOUNT);
});
test('an explicitly offline account is rejected without trying another identity', async () => {
  let fallback = 0; const reader = new CloverReader(context({ auth: { getSelfInfo: () => ({ ...ACCOUNT, online: false }), getLoginState() { fallback++; return ACCOUNT; } } }));
  await assert.rejects(reader.identity(), error => error.code === 'ACCOUNT'); assert.equal(fallback, 0);
});
test('SDK sequence APIs receive bigint values, including values beyond Number precision', async () => {
  const calls = [], seq = '9223372036854775000';
  const reader = new CloverReader(context({ msg: {
    getMessagesBySeqAndCount(peer, value, count, after, deleted) { calls.push([peer, value, count, after, deleted]); if (typeof value !== 'bigint') throw new TypeError('expected int64'); return [record(100, { msgSeq: seq })]; },
    getSingleMessageBySeq(peer, value) { assert.equal(typeof value, 'bigint'); return record(100, { msgSeq: seq }); },
  } }));
  assert.equal((await reader.directional(PEER, seq, 20, true))[0].seq, seq);
  assert.deepEqual(calls, [[PEER, BigInt(seq), 20, true, false]]);
  assert.equal((await reader.sequence(PEER, seq)).seq, seq);
});
test('target reading falls back from a failed SDK call to the raw wrapper record envelope', async () => {
  const calls = []; const reader = new CloverReader(context({
    msg: { getMessage() { throw new Error('private chat and credentials must never escape'); } },
    callWrapperService(service, method, args) { calls.push([service, method, args]); return { result: 0, errMsg: '', msgList: [raw(100)] }; },
  }));
  const message = await reader.message(PEER, '100100');
  assert.equal(message.time, NOW - 1000); assert.equal(message.id, '100100'); assert.equal(message.segments[0].type, 'text');
  assert.deepEqual(calls, [['getMsgService', 'getMsgsByMsgId', [PEER, ['100100']]]]);
});
test('native sequence pagination retains its string contract and reuses the working route', async () => {
  let sdkCalls = 0; const nativeCalls = []; const reader = new CloverReader(context({
    msg: { getMessagesBySeqAndCount() { sdkCalls++; throw new Error('unsupported SDK adapter'); } },
    callWrapperService(service, method, args) { nativeCalls.push([method, args]); return { result: 0, data: { msgRecords: [raw(Number(args[1]))] } }; },
  }));
  await reader.directional(PEER, '100', 20, false); await reader.directional(PEER, '80', 20, false);
  assert.equal(sdkCalls, 1); assert.deepEqual(nativeCalls[0], ['getMsgsBySeqAndCount', [PEER, '100', 20, false, false]]);
});
test('anchor pagination works for both sides when SDK and native sequence methods are unavailable', async () => {
  const calls = []; const reader = new CloverReader(context({
    msg: { getMessage: () => record(100) },
    callWrapperService(service, method, args) {
      calls.push([method, args]); if (method === 'getMsgsBySeqAndCount') throw new TypeError('method missing');
      return { result: 0, msgList: [raw(100), raw(args[3] ? 99 : 101)] };
    },
  }));
  await reader.message(PEER, '100100');
  assert.deepEqual((await reader.directional(PEER, '100', 3, false)).map(item => item.seq), ['100', '99']);
  assert.deepEqual((await reader.directional(PEER, '100', 3, true)).map(item => item.seq), ['100', '101']);
  const anchors = calls.filter(([method]) => method === 'getMsgsIncludeSelf');
  assert.deepEqual(anchors.map(([, args]) => args), [[PEER, '100100', 3, true], [PEER, '100100', 3, false]]);
});
test('rejects wrong-direction fallback pages and never invents an empty success after a failed read', async () => {
  const reader = new CloverReader(context({ msg: { getMessage: () => record(100) }, callWrapperService(service, method) { if (method === 'getMsgsBySeqAndCount') throw new Error('fail'); return { result: 0, msgList: [raw(99)] }; } }));
  await reader.message(PEER, '100100');
  await assert.rejects(reader.directional(PEER, '100', 3, true), error => error.code === 'READ_AFTER' && error.message.includes('返回格式不兼容'));
});
test('latest-history fallback uses the current peer and the documented anchor, and preserves empty pages', async () => {
  const calls = []; const reader = new CloverReader(context({ callWrapperService(service, method, args) { calls.push(args); return { result: 0, msgs: [] }; } }));
  assert.deepEqual(await reader.history(PEER, '', 20), []); assert.deepEqual(calls, [[PEER, '0', 20, true]]);
});
test('all failed paths produce stage-specific sanitized errors without message text or errMsg', async () => {
  const reader = new CloverReader(context({
    msg: { getMessage() { throw new TypeError('secret input chat content'); } },
    callWrapperService() { return { result: 5, errMsg: 'sk-secret api-key private message' }; },
  }));
  await assert.rejects(reader.message(PEER, '100100'), error => {
    assert.equal(error.code, 'READ_TARGET'); assert(error.message.includes('SDK getMessage：参数类型不兼容')); assert(error.message.includes('原生 getMsgsByMsgId：调用失败'));
    assert(!/secret|private|api-key/.test(error.message)); return true;
  });
});
test('cancellation never starts another compatibility attempt', async () => {
  const abort = new AbortController(); let native = 0; const reader = new CloverReader(context({
    msg: { getMessage() { abort.abort(); throw new Error('cancelled'); } },
    callWrapperService() { native++; return { msgList: [raw(100)] }; },
  }), abort.signal);
  await assert.rejects(reader.message(PEER, '100100'), error => error.code === 'CANCELLED'); assert.equal(native, 0);
});
test('normalization rejects a different peer and treats malformed nonempty responses as errors', async () => {
  const reader = new CloverReader(context({ msg: { getMessage: () => record(100, { peerUid: 'u_another' }) } }));
  await assert.rejects(reader.message(PEER, '100100'), error => error.code === 'READ_TARGET');
  for (const envelope of [{ result: 1, errMsg: 'private' }, { unexpected: [] }, { data: { data: { unknown: true } } }]) assert.throws(() => extractRecords(envelope));
});
test('standard short message IDs resolve only the corresponding record', async () => {
  const reader = new CloverReader(context({ msg: { getMessage: () => record(100, { messageId: 12 }) } }));
  assert.equal((await reader.message(PEER, '12')).id, '100100');
});
test('generation succeeds through the actual reader when target SDK is broken and int64 typing is enforced', async t => {
  const data = Array.from({ length: 200 }, (_, index) => raw(index + 1)); let aiCalls = 0, nativeTargets = 0;
  const ctx = context({ auth: { getSelfInfo: () => ({ ...ACCOUNT, online: true }) }, msg: {
    getMessage() { throw new Error('SDK getMessage failed in host'); },
    getMessagesBySeqAndCount(peer, seq, count, down) {
      if (typeof seq !== 'bigint') throw new TypeError('requires bigint');
      const records = data.filter(item => down ? BigInt(item.msgSeq) >= seq : BigInt(item.msgSeq) <= seq); if (!down) records.reverse(); return records.slice(0, count);
    },
  }, callWrapperService(service, method, args) { assert.equal(method, 'getMsgsByMsgId'); nativeTargets++; return { result: 0, msgList: data.filter(item => args[1].includes(item.msgId)) }; } });
  const config = patchConfig(normalizeConfig(), { ai: { model: 'test-model' }, expansionEnabled: false });
  const service = new GenerationService({ getConfig: () => config, getSecret: () => '', makeReader: signal => new CloverReader(ctx, signal), makeMediaLoader: () => async () => null, complete: async () => { aiCalls++; return response(); }, now: () => NOW * 1000 });
  t.after(() => service.dispose());
  const result = await service.generate({ peer: PEER, msgId: '100100', action: 'open', requestId: 'reader_regression' });
  assert.equal(result.ok, true, JSON.stringify(result.error)); assert.equal(result.stats.messages, 43); assert.equal(result.options.length, 3); assert.equal(nativeTargets, 1); assert.equal(aiCalls, 1);
});
