import test from 'node:test';
import assert from 'node:assert/strict';
import { patchConfig } from '../src/lib/config.js';
import { GenerationService } from '../src/lib/service.js';
import { PluginError } from '../src/lib/errors.js';
import { ACCOUNT, defer, FakeReader, NOW, PEER, record, response } from './helpers.js';

function setup(options = {}) {
  let clock = NOW * 1000, account = { ...ACCOUNT };
  const config = patchConfig({}, { ai: { model: 'test-model' }, expansionEnabled: false, ...options.config });
  const data = Array.from({ length: 200 }, (_, i) => record(i + 1)), readers = [], requests = [];
  const service = new GenerationService({ getConfig: () => config, getSecret: () => 'sk-test-credential', now: () => clock,
    makeReader: () => { const reader = new FakeReader(data, account); readers.push(reader); return reader; },
    makeMediaLoader: () => async () => null,
    complete: async (...args) => { requests.push(args); return options.complete ? options.complete(...args) : response(`第${requests.length}次 `); },
    ...(options.setTimer ? { setTimer: options.setTimer } : {}),
  });
  const input = { peer: PEER, msgId: '100100', requestId: 'request_000001', action: 'open' };
  return { service, config, data, readers, requests, input, advance: (ms = 4000) => { clock += ms; }, switchAccount: () => { account = { uid: 'u_another', uin: '999999' }; } };
}
test('one API call produces all three choices; reopening uses cached replies without history reads', async t => {
  const s = setup(); t.after(() => s.service.dispose());
  const initial = await s.service.generate(s.input); assert.equal(initial.ok, true); assert.equal(initial.options.length, 3); assert.equal(s.requests.length, 1);
  const again = await s.service.generate(s.input); assert.equal(again.cached, true); assert.equal(again.snapshotId, initial.snapshotId);
  assert.equal(s.requests.length, 1); assert.equal(s.readers.at(-1).calls, 1);
});
test('each generation returns the provider usage and cached reopening preserves that original usage', async t => {
  const s = setup({ complete: async () => ({ ...response(), model: 'actual-model', usage: { prompt_tokens: 321, completion_tokens: 45, total_tokens: 366, prompt_tokens_details: { cached_tokens: 100 } } }) }); t.after(() => s.service.dispose());
  const result = await s.service.generate(s.input); assert.equal(result.ok, true); assert.equal(result.usage.totalTokens, 366); assert.equal(result.usage.model, 'actual-model'); assert.equal(result.usage.status, 'success');
  const cached = await s.service.generate(s.input); assert.equal(cached.cached, true); assert.deepEqual(cached.usage, result.usage); assert.equal(s.requests.length, 1);
});
test('invalid model output still reports real usage and marks the attempt failed', async t => {
  const s = setup({ complete: async () => ({ choices: [{ message: { content: 'invalid json' } }], usage: { prompt_tokens: 25, completion_tokens: 5, total_tokens: 30 } }) }); t.after(() => s.service.dispose());
  const result = await s.service.generate(s.input); assert.equal(result.ok, false); assert.equal(result.usage.totalTokens, 30); assert.equal(result.usage.status, 'failed');
});
test('a failed refresh does not mislabel the previous successful usage as the new request consumption', async t => {
  let calls = 0; const s = setup({ complete: async () => { if (++calls > 1) throw new PluginError('NETWORK', '网络中断'); return { ...response(), usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 } }; } }); t.after(() => s.service.dispose());
  const first = await s.service.generate(s.input); s.advance();
  const failed = await s.service.generate({ ...s.input, action: 'refresh', snapshotId: first.snapshotId });
  assert.equal(failed.ok, false); assert.equal(failed.usage.status, 'failed'); assert.equal(failed.usage.available, false); assert.equal(failed.usage.totalTokens, null); assert.equal(failed.usage.generation, 2);
  assert.equal(s.service.entryById(first.snapshotId).options.length, 3);
});
test('Responses generation uses the configured route and retains the existing three-choice contract', async t => {
  const s = setup({ config: { ai: { model: 'response-model', protocol: 'responses' } }, complete: async () => ({ status: 'completed', model: 'response-model', output: [{ type: 'message', content: [{ type: 'output_text', text: response().choices[0].message.content }] }], usage: { input_tokens: 44, output_tokens: 66, total_tokens: 110 } }) }); t.after(() => s.service.dispose());
  const result = await s.service.generate(s.input); assert.equal(result.ok, true); assert(s.requests[0][0].endsWith('/responses')); assert.equal(s.requests[0][2].store, false); assert.equal(result.usage.totalTokens, 110); assert.equal(result.options.length, 3);
});
test('refresh reuses the identical snapshot and tone samples and only applies the current hint', async t => {
  const s = setup({ config: { learning: { enabled: true } } }); t.after(() => s.service.dispose());
  const first = await s.service.generate(s.input); const original = JSON.parse(s.requests[0][2].messages[1].content);
  s.data.push(record(205)); s.advance();
  const refresh = { ...s.input, action: 'refresh', snapshotId: first.snapshotId, hint: '请简短 测试朋友 13812345678' };
  const second = await s.service.generate(refresh);
  assert.equal(second.ok, true); assert.equal(second.snapshotId, first.snapshotId); assert.equal(s.readers.at(-1).calls, 1);
  const refreshed = JSON.parse(s.requests[1][2].messages[1].content); delete original.generation_index; delete refreshed.generation_index; assert.deepEqual(refreshed, original);
  assert(!s.requests[1][2].messages.at(-1).content.includes('13812345678'));
  assert(!s.requests[1][2].messages.at(-1).content.includes('测试朋友'));
  assert.deepEqual(JSON.parse(s.requests[1][2].messages.at(-1).content).previous_candidates_reference.map(item => item.text), first.options.map(item => item.text));
  s.advance(); await s.service.generate({ ...refresh, hint: '' });
  assert.equal(s.requests[2][2].messages.length, 2); assert(!JSON.stringify(s.requests[2][2]).includes('请简短'));
});
test('a genuinely truncated refresh reports its own paid usage, retains old options and never retries automatically', async t => {
  let count = 0;
  const s = setup({ complete: async () => {
    const result = response(); result.choices[0].finish_reason = 'length';
    if (++count > 1) result.choices[0].message.content = result.choices[0].message.content.slice(0, -10);
    return { ...result, usage: { prompt_tokens: 300, completion_tokens: 800, total_tokens: 1100 } };
  } }); t.after(() => s.service.dispose());
  const first = await s.service.generate(s.input); assert.equal(first.ok, true); s.advance();
  const failed = await s.service.generate({ ...s.input, action: 'refresh', snapshotId: first.snapshotId, hint: '生成反向观点' });
  assert.equal(failed.ok, false); assert.equal(failed.error.code, 'TRUNCATED'); assert.equal(failed.usage.totalTokens, 1100); assert.equal(failed.usage.status, 'failed');
  assert.deepEqual(s.service.entryById(first.snapshotId).options, first.options); assert.equal(s.requests.length, 2);
});
test('cooldown and global in-flight limits prevent extra paid requests', async t => {
  const entered = defer(), pending = defer();
  const s = setup({ complete: async () => { entered.resolve(); return pending.promise; } }); t.after(() => s.service.dispose());
  const initial = s.service.generate(s.input); await entered.promise;
  await assert.rejects(s.service.generate({ ...s.input, msgId: '100101' }), error => error.code === 'BUSY');
  await assert.rejects(s.service.generate({ ...s.input, action: 'rebuild', hint: 'other' }), error => error.code === 'BUSY');
  pending.resolve(response()); const result = await initial;
  await assert.rejects(s.service.generate({ ...s.input, action: 'refresh', snapshotId: result.snapshotId }), error => error.code === 'COOLDOWN');
  assert.equal(s.requests.length, 1);
});
test('identical concurrent opens coalesce and cancelling one owner does not cancel another', async t => {
  const entered = defer(), pending = defer(); let signal;
  const s = setup({ complete: async (url, key, body, abort) => { signal = abort; entered.resolve(); return pending.promise; } }); t.after(() => s.service.dispose());
  const first = s.service.generate(s.input); await entered.promise;
  const second = s.service.generate({ ...s.input, requestId: 'request_000002' });
  s.service.cancel('request_000001'); assert.equal(signal.aborted, false);
  pending.resolve(response()); const [a, b] = await Promise.all([first, second]);
  assert.equal(a.ok, true); assert.equal(b.snapshotId, a.snapshotId); assert.equal(s.requests.length, 1);
});
test('cancelling every owner aborts the operation and discards late provider results', async t => {
  const entered = defer(), pending = defer(); let signal;
  const s = setup({ complete: async (url, key, body, abort) => { signal = abort; entered.resolve(); return pending.promise; } }); t.after(() => s.service.dispose());
  const first = s.service.generate(s.input); await entered.promise; s.service.cancel(s.input.requestId); assert.equal(signal.aborted, true);
  pending.resolve(response()); const result = await first; assert.equal(result.ok, false); assert.equal(result.error.code, 'CANCELLED');
});
test('refresh expiration fails explicitly and never silently rebuilds a context snapshot', async t => {
  const s = setup({ config: { cache: { minutes: 1 } } }); t.after(() => s.service.dispose());
  const initial = await s.service.generate(s.input); s.advance(60001);
  await assert.rejects(s.service.generate({ ...s.input, action: 'refresh', snapshotId: initial.snapshotId }), error => error.code === 'CACHE_EXPIRED');
  assert.equal(s.requests.length, 1); assert.equal(s.service.cache.size, 0);
});
test('explicit context rebuild creates a new snapshot that includes new chat state', async t => {
  const s = setup(); t.after(() => s.service.dispose());
  const initial = await s.service.generate(s.input); s.data[99].segments[0].text = '更改后的目标消息内容，应该被重新读取。'; s.advance();
  const rebuilt = await s.service.generate({ ...s.input, action: 'rebuild' });
  assert.notEqual(rebuilt.snapshotId, initial.snapshotId); assert(JSON.stringify(s.requests[1][2]).includes('更改后的目标消息内容'));
});
test('clearing settings/cache invalidates in-flight work and prevents stale results from reappearing', async t => {
  const entered = defer(), pending = defer();
  const s = setup({ complete: async () => { entered.resolve(); return pending.promise; } }); t.after(() => s.service.dispose());
  const request = s.service.generate(s.input); await entered.promise; s.service.clear(); pending.resolve(response());
  const result = await request; assert.equal(result.ok, false); assert.equal(result.snapshotId, undefined); assert.equal(s.service.cache.size, 0);
});
test('switching accounts discards cache and refuses a cached result from the previous account', async t => {
  const s = setup(); t.after(() => s.service.dispose());
  await s.service.generate(s.input); s.switchAccount(); const result = await s.service.generate(s.input);
  assert.equal(result.ok, false); assert.equal(result.error.code, 'ACCOUNT_CHANGED'); assert.equal(s.service.cache.size, 0); assert.equal(s.requests.length, 1);
});
test('raw provider failures never reach the UI; retrying reuses a built snapshot', async t => {
  let fail = true;
  const s = setup({ complete: async () => { if (fail) throw new Error('private-chat-text sk-real-secret'); return response(); } }); t.after(() => s.service.dispose());
  const result = await s.service.generate(s.input); assert.equal(result.ok, false); assert(result.snapshotId); assert(!JSON.stringify(result).includes('private-chat'));
  fail = false; s.advance(); const retried = await s.service.generate({ ...s.input, action: 'refresh', snapshotId: result.snapshotId });
  assert.equal(retried.ok, true); assert.equal(s.readers.at(-1).calls, 1);
});
test('own target messages are rejected without an AI request', async t => {
  const s = setup(); t.after(() => s.service.dispose());
  const result = await s.service.generate({ ...s.input, msgId: '100099' }); assert.equal(result.error.code, 'SELF'); assert.equal(s.requests.length, 0);
});
test('draft fallback preserves prior text and invokes only the documented draft method', async t => {
  const s = setup(); t.after(() => s.service.dispose());
  const result = await s.service.generate(s.input); const written = await s.service.draft(result.snapshotId, 'interactive', '还没发出的内容');
  assert.equal(written.text, `还没发出的内容\n${result.options[1].text}`);
  assert.deepEqual(s.readers.at(-1).drafts, [[PEER, written.text]]);
});
test('overall deadline aborts long running generation', async t => {
  const entered = defer(), pending = defer(); let deadline;
  const s = setup({ setTimer: fn => { deadline = fn; return undefined; }, complete: async () => { entered.resolve(); return pending.promise; } }); t.after(() => s.service.dispose());
  const request = s.service.generate(s.input); await entered.promise; deadline(); pending.resolve(response());
  const result = await request; assert.equal(result.error.code, 'TIMEOUT'); assert.equal(s.service.active.size, 0);
});
