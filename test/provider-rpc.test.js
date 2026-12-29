import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { setTimeout, setInterval } from 'node:timers';
import load from '../src/main.js';
import { ACCOUNT } from './helpers.js';

function host(t, initial = {}, safeStorage) {
  const handlers = new Map(), storage = new Map(); let data = structuredClone(initial);
  const ctx = {
    electron: { safeStorage },
    config(defaults = {}) { data = { ...structuredClone(defaults), ...data }; return { all: () => structuredClone(data), patch: next => { data = { ...data, ...structuredClone(next) }; } }; },
    storage: { get: (key, fallback) => storage.get(key) ?? fallback, set: (key, value) => storage.set(key, value), remove: key => storage.delete(key) },
    bridge: { handle(name, handler) { handlers.set(name, handler); }, createStream() {}, pushStream() {} },
    nt: { auth: { getSelfInfo: () => ({ ...ACCOUNT, online: true }) } },
    setTimeout, setInterval, onReady() {}, events: { on() {} },
  };
  const stop = load(ctx); t.after(stop); return { call: (name, ...args) => handlers.get(name)(...args), storage };
}
test('startup persists the budget migration and later explicit budget changes remain saved', async t => {
  const app = host(t, { ai: { maxTokens: 800, model: 'existing-model' } });
  const initial = await app.call('getState'); assert.equal(initial.config.ai.maxTokens, 4096); assert.equal(initial.config.configVersion, 1); assert.equal(initial.config.ai.model, 'existing-model');
  const saved = await app.call('patchConfig', { ai: { maxTokens: 800 } }); assert.equal(saved.config.ai.maxTokens, 800);
  assert.equal((await app.call('getState')).config.ai.maxTokens, 800);
});
test('provider RPC saves active settings and keeps all plaintext credentials out of returned state and disk storage', async t => {
  const app = host(t);
  const saved = await app.call('saveProvider', { ai: { name: 'My Relay', protocol: 'responses', baseUrl: 'https://example.com/v1', model: 'chosen-model', modelList: 'chosen-model,other-model' }, apiKey: 'sk-secret-test-value' });
  assert.equal(saved.ok, true); assert.equal(saved.config.ai.protocol, 'responses'); assert.equal(saved.config.ai.model, 'chosen-model'); assert.equal(saved.credential.sessionOnly, true);
  const state = await app.call('getState'); assert(!JSON.stringify(state).includes('sk-secret')); assert(!JSON.stringify([...app.storage]).includes('sk-secret'));
  const invalid = await app.call('saveProvider', { ai: { protocol: 'unknown' }, apiKey: 'should-not-be-saved' }); assert.equal(invalid.ok, false);
  assert.equal((await app.call('getState')).config.ai.protocol, 'responses');
});
test('only the explicit reveal RPC returns a saved key, and clearing the key removes it from reveal', async t => {
  const app = host(t); await app.call('setApiKey', 'saved-explicit-reveal-secret');
  const state = await app.call('getState'); assert(!JSON.stringify(state).includes('saved-explicit-reveal-secret'));
  assert.deepEqual(await app.call('revealApiKey'), { ok: true, apiKey: 'saved-explicit-reveal-secret' });
  const unchanged = await app.call('saveProvider', { ai: { name: 'Changed provider name' } }); assert.equal(unchanged.ok, true);
  assert.equal((await app.call('revealApiKey')).apiKey, 'saved-explicit-reveal-secret');
  await app.call('setApiKey', ''); assert.equal((await app.call('revealApiKey')).apiKey, '');
});
test('custom header RPC only reveals values on explicit edit and keeps them out of configuration, state and save results', async t => {
  const app = host(t), value = [{ name: 'X-Token', value: 'private-header-token' }];
  const saved = await app.call('saveProvider', { ai: { model: 'model' }, customHeaders: value, apiKey: 'existing-secret' });
  assert.equal(saved.ok, true); assert.equal(saved.headerCredential.count, 1); assert.equal(saved.headerCredential.sessionOnly, true);
  assert(!JSON.stringify(saved).includes('private-header-token')); assert(!JSON.stringify(await app.call('getState')).includes('private-header-token'));
  assert(!JSON.stringify([...app.storage]).includes('private-header-token'));
  assert.deepEqual((await app.call('revealCustomHeaders')).customHeaders, value);
  await app.call('saveProvider', { ai: { name: 'Renamed' } }); assert.deepEqual((await app.call('revealCustomHeaders')).customHeaders, value);
  const invalid = await app.call('saveProvider', { ai: { name: 'Invalid edit' }, customHeaders: [{ name: 'Host', value: 'private-header-token' }], apiKey: 'changed-secret' });
  assert.equal(invalid.ok, false); assert.equal((await app.call('getState')).config.ai.name, 'Renamed'); assert.equal((await app.call('revealApiKey')).apiKey, 'existing-secret');
  await app.call('saveProvider', { ai: {}, customHeaders: [] }); assert.deepEqual((await app.call('revealCustomHeaders')).customHeaders, []);
  assert.equal((await app.call('revealApiKey')).apiKey, 'existing-secret');
  const misplaced = await app.call('patchConfig', { ai: { customHeaders: value } }); assert.equal(misplaced.ok, false);
});
test('credential encryption failure does not partially save a new key or provider configuration', async t => {
  let broken = false;
  const safe = { isEncryptionAvailable: () => true, encryptString: text => { if (broken && text.includes('X-Token')) throw new Error('private crypto failure'); return Buffer.from(text); }, decryptString: bytes => bytes.toString() };
  const app = host(t, {}, safe); await app.call('setApiKey', 'original-api-key'); broken = true;
  const result = await app.call('saveProvider', { ai: { name: 'Should not save' }, apiKey: 'new-api-key', customHeaders: [{ name: 'X-Token', value: 'secret-value' }] });
  assert.equal(result.ok, false); assert.equal(result.error.code, 'SECRET'); assert(!JSON.stringify(result).includes('private'));
  assert.equal((await app.call('revealApiKey')).apiKey, 'original-api-key'); assert.notEqual((await app.call('getState')).config.ai.name, 'Should not save');
});
test('model list and test RPCs use current unsaved fields and stored key against a local service without saving that draft', async t => {
  const requests = [], server = createServer((request, result) => {
    let body = ''; request.on('data', chunk => { body += chunk; }); request.on('end', () => {
      requests.push({ method: request.method, url: request.url, authorization: request.headers.authorization, body: body ? JSON.parse(body) : null });
      result.setHeader('Content-Type', 'application/json'); result.end(JSON.stringify(request.method === 'GET' ? { data: [{ id: 'local-model' }] } : { model: 'local-model', choices: [{ message: { content: 'OK' } }], usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } }));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  const app = host(t); await app.call('setApiKey', 'stored-session-secret');
  const ai = { baseUrl: `http://127.0.0.1:${server.address().port}/v1`, model: 'local-model', protocol: 'openai' };
  const models = await app.call('listModels', { ai, requestId: 'models_rpc_test' }); assert.equal(models.ok, true); assert.deepEqual(models.models, ['local-model']);
  const tested = await app.call('testModel', { ai, requestId: 'test_rpc_request' }); assert.equal(tested.ok, true); assert.equal(tested.usage.totalTokens, 12); assert.equal(requests.length, 2);
  assert.equal(requests[0].method, 'GET'); assert.equal(requests[1].body.model, 'local-model'); assert(requests[1].body.messages[0].content.includes('connection test'));
  assert(requests.every(item => item.authorization === 'Bearer stored-session-secret'));
  const state = await app.call('getState'); assert.notEqual(state.config.ai.baseUrl, ai.baseUrl);
});
