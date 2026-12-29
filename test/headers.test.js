import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { normalizeCustomHeaders, withCustomHeaders } from '../src/lib/headers.js';
import { patchConfig } from '../src/lib/config.js';
import { providerHeaders } from '../src/lib/providers.js';
import { ProviderTools } from '../src/lib/provider-tools.js';
import { GenerationService } from '../src/lib/service.js';
import { postCompletion } from '../src/lib/http.js';
import { FakeReader, PEER, NOW, record, response } from './helpers.js';

test('custom header normalization trims fields, ignores blank rows and preserves values and input', () => {
  const input = [{ name: ' X-Token ', value: ' value:with=characters é 	' }, { name: '', value: '' }];
  assert.deepEqual(normalizeCustomHeaders(input), [{ name: 'X-Token', value: 'value:with=characters é' }]);
  assert.equal(input[0].name, ' X-Token '); assert.deepEqual(normalizeCustomHeaders([{ name: 'X-Empty', value: '' }]), [{ name: 'X-Empty', value: '' }]);
});
test('header validation rejects duplicate names, injection, unsupported characters and oversized fields without echoing values', () => {
  const bad = [null, {}, [null], [{ name: 'bad name', value: 'private-value' }], [{ name: '', value: 'private-value' }],
    [{ name: 'X-Token\n', value: 'private-value' }], [{ name: 'X-Token', value: 'private-value\r\nAnother: yes' }], [{ name: 'X-Token', value: '中文' }],
    [{ name: 'X-Token', value: 'a' }, { name: 'x-token', value: 'b' }], [{ name: 'X'.repeat(129), value: 'v' }], [{ name: 'X-Token', value: 'v'.repeat(4097) }],
    Array.from({ length: 21 }, (_, index) => ({ name: 'X-' + index, value: 'v' })), Array.from({ length: 5 }, (_, index) => ({ name: 'X-' + index, value: 'v'.repeat(4096) }))];
  for (const value of bad) assert.throws(() => normalizeCustomHeaders(value), error => error.code === 'HEADERS' && !error.message.includes('private-value'));
});
test('transport and JSON framing headers are managed by the adapter', () => {
  for (const name of ['Host', 'Content-Length', 'Content-Type', 'Transfer-Encoding', 'Connection', 'Upgrade', 'TE', 'Trailer', 'Expect', 'Proxy-Authorization', 'Accept-Encoding']) {
    assert.throws(() => normalizeCustomHeaders([{ name, value: 'value' }]), error => error.code === 'HEADERS');
  }
});
test('custom fields override same-name provider defaults without case-dependent duplicates', () => {
  const value = withCustomHeaders({ Authorization: 'Bearer default', 'X-Other': 'keep' }, [{ name: 'authorization', value: 'Custom value' }]);
  assert.deepEqual(value, { authorization: 'Custom value', 'X-Other': 'keep' });
  assert.equal({}.polluted, undefined);
});
test('invalid draft headers stop provider calls before network access', async t => {
  let calls = 0; const tools = new ProviderTools({ getConfig: () => patchConfig({}, { ai: { model: 'test' } }), getSecret: () => '', request: async () => { calls++; }, complete: async () => { calls++; } });
  t.after(() => tools.dispose());
  for (const kind of ['models', 'test']) await assert.rejects(tools.run(kind, { ai: {}, customHeaders: [{ name: 'Content-Length', value: '2' }], requestId: 'invalid_headers_test' }), error => error.code === 'HEADERS');
  assert.equal(calls, 0);
});

for (const protocol of ['openai', 'responses', 'anthropic', 'gemini']) test(protocol + ' sends custom headers for models, tests and generation using one request each', async t => {
  const seen = [], authName = protocol === 'anthropic' ? 'x-api-key' : protocol === 'gemini' ? 'x-goog-api-key' : 'authorization';
  const custom = [{ name: authName, value: 'custom-credential' }, { name: 'X-Relay', value: 'relay-value' }, { name: 'User-Agent', value: 'GalReplyTest' }];
  const json = response().choices[0].message.content;
  const completion = protocol === 'responses' ? { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: json }] }] }
    : protocol === 'anthropic' ? { stop_reason: 'end_turn', content: [{ type: 'text', text: json }] }
    : protocol === 'gemini' ? { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: json }] } }] } : response();
  const server = createServer((request, result) => {
    let body = ''; request.on('data', bytes => { body += bytes; }); request.on('end', () => {
      seen.push({ headers: request.headers, rawHeaders: request.rawHeaders, method: request.method, body });
      result.setHeader('Content-Type', 'application/json'); result.end(JSON.stringify(request.method === 'GET' ? protocol === 'gemini' ? { models: [{ name: 'models/test-model' }] } : { data: [{ id: 'test-model' }] } : completion));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  const config = patchConfig({}, { ai: { model: 'test-model', protocol, baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1' }, expansionEnabled: false });
  const tools = new ProviderTools({ getConfig: () => config, getSecret: () => 'default-key', getHeaders: () => custom }); t.after(() => tools.dispose());
  assert.deepEqual((await tools.run('models', { ai: {}, requestId: 'custom_models_test' })).models, ['test-model']);
  assert.equal((await tools.run('test', { ai: {}, requestId: 'custom_probe_test' })).ok, true);
  const service = new GenerationService({ getConfig: () => config, getSecret: () => 'default-key', getHeaders: () => custom, makeReader: () => new FakeReader([record(100)]), makeMediaLoader: () => async () => null, complete: postCompletion, now: () => NOW * 1000 });
  t.after(() => service.dispose());
  const generated = await service.generate({ peer: PEER, msgId: '100100', requestId: 'custom_generate_test' });
  assert.equal(generated.ok, true); assert.equal(generated.options.length, 3); assert.equal(seen.length, 3);
  for (const call of seen) {
    assert.equal(call.headers[authName], 'custom-credential'); assert.equal(call.headers['x-relay'], 'relay-value'); assert.equal(call.headers['user-agent'], 'GalReplyTest');
    assert.equal(call.rawHeaders.filter((value, index) => index % 2 === 0 && value.toLowerCase() === authName).length, 1);
    assert(!call.body.includes('custom-credential')); assert(!call.body.includes('relay-value'));
  }
  assert(!JSON.stringify(generated).includes('custom-credential'));
  assert.deepEqual(providerHeaders(protocol, 'default-key', []), providerHeaders(protocol, 'default-key'));
});
