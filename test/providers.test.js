import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { normalizeConfig, patchConfig, endpoint } from '../src/lib/config.js';
import { adaptRequest, completionResponse, modelsUrl, parseModels, providerHeaders } from '../src/lib/providers.js';
import { buildRequest, parseReplies } from '../src/lib/prompt.js';
import { normalizeUsage } from '../src/lib/usage.js';
import { ProviderTools } from '../src/lib/provider-tools.js';
import { postCompletion } from '../src/lib/http.js';
import { defer, response } from './helpers.js';

const json = () => response().choices[0].message.content;
const chat = () => ({ model: 'test-model', messages: [{ role: 'system', content: 'trusted system' }, { role: 'user', content: [{ type: 'text', text: 'untrusted chat data' }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,YWJj', detail: 'low' } }] }, { role: 'user', content: '{"extra_hint":"short"}' }], max_tokens: 800, temperature: .85, response_format: { type: 'json_object' }, stream: false });
const ai = protocol => ({ ...normalizeConfig().ai, model: 'test-model', protocol, baseUrl: 'https://example.com/v1' });
test('old AI configuration retains the same model and defaults to the compatible protocol', () => {
  const config = normalizeConfig({ ai: { baseUrl: 'https://example.com/v1', model: 'existing-model' } });
  assert.equal(config.ai.model, 'existing-model'); assert.equal(config.ai.protocol, 'openai');
  assert.throws(() => patchConfig({}, { ai: { protocol: 'unimplemented' } }));
  assert.throws(() => patchConfig({}, { ai: { protocol: 'anthropic', temperature: 1.5 } }));
  assert.throws(() => patchConfig({}, { ai: { model: 'model-a,model-b' } }));
});
test('endpoint adaptation preserves relay prefixes and replaces complete endpoints without duplicating suffixes', () => {
  assert.equal(endpoint('https://example.com/relay/v1/chat/completions', 'responses'), 'https://example.com/relay/v1/responses');
  assert.equal(endpoint('https://example.com/v1/responses', 'anthropic'), 'https://example.com/v1/messages');
  assert.equal(endpoint('https://example.com/v1beta', 'gemini', 'models/gemini-test'), 'https://example.com/v1beta/models/gemini-test:generateContent');
  assert.equal(modelsUrl(ai('openai')), 'https://example.com/v1/models');
  assert.equal(modelsUrl({ ...ai('gemini'), baseUrl: 'https://example.com/v1beta' }), 'https://example.com/v1beta/models?pageSize=1000');
});
test('Responses requests carry instructions, multimodal input, current hint and a nonpersistent response setting', () => {
  const plan = adaptRequest(chat(), ai('responses'));
  assert.equal(plan.body.instructions, 'trusted system'); assert.equal(plan.body.store, false); assert.equal(plan.body.max_output_tokens, 800);
  assert.equal(plan.body.text.format.type, 'json_object'); assert.equal(plan.body.input[0].content[1].type, 'input_image');
  assert(plan.body.input[0].content[2].text.includes('extra_hint')); assert.equal(plan.body.messages, undefined); assert.equal(plan.body.max_tokens, undefined);
});
test('Anthropic requests use messages, system and base64 image blocks without OpenAI-only parameters', () => {
  const body = adaptRequest(chat(), ai('anthropic')).body;
  assert.equal(body.system, 'trusted system'); assert.equal(body.max_tokens, 800); assert.equal(body.response_format, undefined);
  assert.deepEqual(body.messages[0].content[1], { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'YWJj' } });
});
test('Gemini requests use systemInstruction, inlineData and generationConfig', () => {
  const body = adaptRequest(chat(), ai('gemini')).body;
  assert.equal(body.systemInstruction.parts[0].text, 'trusted system'); assert.equal(body.generationConfig.responseMimeType, 'application/json');
  assert.deepEqual(body.contents[0].parts[1], { inlineData: { mimeType: 'image/jpeg', data: 'YWJj' } }); assert.equal(body.model, undefined);
});
test('temperature can be omitted for reasoning models across all supported protocols', () => {
  for (const protocol of ['openai', 'responses', 'anthropic', 'gemini']) {
    const body = adaptRequest(chat(), { ...ai(protocol), sendTemperature: false }).body; assert.equal(body.temperature, undefined); assert.equal(body.generationConfig?.temperature, undefined);
  }
});
test('all protocols preserve the scoped all-option hint, previous candidate references and the raised output budget', () => {
  const snapshot = { payload: { target_message: 'm1', messages: [{ id: 'm1', content: '我觉得这个安排很好' }] }, images: [] };
  const previous = ['natural', 'interactive', 'creative'].map((style, index) => ({ style, text: '上一组选项' + index }));
  for (const protocol of ['openai', 'responses', 'anthropic', 'gemini']) {
    const config = normalizeConfig({ ai: { model: 'test-model', protocol } });
    const body = adaptRequest(buildRequest(snapshot, config, '生成反向观点', 2, previous), config.ai).body;
    const parts = protocol === 'openai' ? body.messages.filter(item => item.role === 'user').map(item => ({ text: item.content })) : protocol === 'responses' ? body.input[0].content : protocol === 'anthropic' ? body.messages[0].content : body.contents[0].parts;
    const request = JSON.parse(parts.at(-1).text);
    assert.equal(request.extra_hint, '生成反向观点'); assert.equal(request.applies_to, 'all_three_unless_explicitly_targeted');
    assert.deepEqual(request.previous_candidates_reference.map(item => item.text), previous.map(item => item.text));
    assert.equal(body.max_tokens ?? body.max_output_tokens ?? body.generationConfig?.maxOutputTokens, 4096);
    const cleared = JSON.stringify(adaptRequest(buildRequest(snapshot, config, '', 3, previous), config.ai).body);
    assert(!cleared.includes('上一组选项')); assert(!cleared.includes('生成反向观点'));
  }
});
test('all response formats normalize into the existing strict three-choice parser', () => {
  const cases = [
    ['openai', response()],
    ['responses', { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: json() }] }] }],
    ['anthropic', { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: 'not user output' }, { type: 'text', text: json() }] }],
    ['gemini', { candidates: [{ finishReason: 'STOP', content: { parts: [{ thought: true, text: 'not user output' }, { text: json() }] } }] }],
  ];
  for (const [protocol, raw] of cases) assert.equal(parseReplies(completionResponse(raw, protocol)).length, 3);
});
test('provider refusals and truncated outputs stay explicit rather than becoming malformed suggestions', () => {
  assert.throws(() => parseReplies(completionResponse({ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } }, 'responses')), error => error.code === 'TRUNCATED');
  assert.throws(() => parseReplies(completionResponse({ promptFeedback: { blockReason: 'SAFETY' } }, 'gemini')), error => error.code === 'REFUSED');
  assert.throws(() => parseReplies(completionResponse({ stop_reason: 'max_tokens' }, 'anthropic')), error => error.code === 'TRUNCATED');
});
test('model lists support standard data and Gemini models, and exclude embedding-only models', () => {
  assert.deepEqual(parseModels({ data: [{ id: 'b' }, { id: 'a' }, { id: 'a' }, { id: null }] }, 'openai'), ['a', 'b']);
  assert.deepEqual(parseModels({ models: [{ name: 'models/gemini-test', supportedGenerationMethods: ['generateContent'] }, { name: 'models/embedding', supportedGenerationMethods: ['embedContent'] }] }, 'gemini'), ['gemini-test']);
  assert.throws(() => parseModels({ private_error: 'not exposed' }, 'anthropic'), error => error.code === 'MODELS' && !error.message.includes('private_error'));
});
test('usage normalizes each protocol without double counting cached or reasoning tokens', () => {
  const chat = normalizeUsage({ usage: { prompt_tokens: 100, completion_tokens: 30, total_tokens: 130, prompt_tokens_details: { cached_tokens: 60 }, completion_tokens_details: { reasoning_tokens: 10 } } });
  assert.equal(chat.totalTokens, 130); assert.equal(chat.inputTokens, 100); assert.equal(chat.outputTokens, 30); assert.equal(chat.cachedInputTokens, 60);
  const responses = normalizeUsage({ usage: { input_tokens: 100, output_tokens: 30, total_tokens: 130, output_tokens_details: { reasoning_tokens: 10 } } }, 'responses');
  assert.equal(responses.totalTokens, 130); assert.equal(responses.reasoningTokens, 10);
  const anthropic = normalizeUsage({ usage: { input_tokens: 40, output_tokens: 30, cache_read_input_tokens: 50, cache_creation_input_tokens: 10 } }, 'anthropic');
  assert.equal(anthropic.inputTokens, 100); assert.equal(anthropic.totalTokens, 130);
  const gemini = normalizeUsage({ usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20, thoughtsTokenCount: 10, cachedContentTokenCount: 60, totalTokenCount: 130 } }, 'gemini');
  assert.equal(gemini.outputTokens, 30); assert.equal(gemini.totalTokens, 130); assert.equal(gemini.inputTokens, 100);
});
test('missing and invalid usage stays unknown while actual zero usage remains valid', () => {
  for (const raw of [null, {}, { usage: { prompt_tokens: -1, completion_tokens: '30', total_tokens: Infinity } }]) { const result = normalizeUsage(raw); assert.equal(result.available, false); assert.equal(result.totalTokens, null); }
  const zero = normalizeUsage({ usage: { prompt_tokens: 0, completion_tokens: 0 } }); assert.equal(zero.available, true); assert.equal(zero.totalTokens, 0);
});
test('provider probes use the unsaved candidate and temporary key without mutating stored configuration', async t => {
  const config = normalizeConfig(), original = JSON.stringify(config), requests = [];
  const tool = new ProviderTools({ getConfig: () => config, getSecret: () => 'stored-secret', request: async (url, options) => { requests.push([url, options]); return { data: [{ id: 'model-a' }] }; } }); t.after(() => tool.dispose());
  const result = await tool.run('models', { ai: { baseUrl: 'https://relay.example/v1', protocol: 'responses' }, apiKey: 'temporary-secret', requestId: 'models_request' });
  assert.deepEqual(result.models, ['model-a']); assert.equal(requests[0][0], 'https://relay.example/v1/models'); assert.equal(requests[0][1].headers.Authorization, 'Bearer temporary-secret'); assert.equal(JSON.stringify(config), original); assert(!JSON.stringify(result).includes('secret'));
});
test('model test performs one synthetic request and reports only timing, model and token counts', async t => {
  let call, requests = 0; const tool = new ProviderTools({ getConfig: normalizeConfig, getSecret: () => '', complete: async (...args) => { requests++; call = args; return { choices: [{ message: { content: 'OK synthetic' } }], model: 'actual-model', usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 } }; } }); t.after(() => tool.dispose());
  const result = await tool.run('test', { ai: { model: 'chosen-model' }, requestId: 'model_test_request' });
  assert.equal(requests, 1); assert.equal(call[2].model, 'chosen-model'); assert(call[2].messages[0].content.includes('connection test'));
  assert.equal(result.usage.totalTokens, 15); assert.equal(result.model, 'actual-model'); assert(!JSON.stringify(result).includes('OK synthetic'));
  assert.equal(result.textAvailable, true); assert.equal(result.truncated, false);
});
test('model test accepts a successful reasoning response without visible text and gives it enough probe budget', async t => {
  let sentLimit;
  const tool = new ProviderTools({ getConfig: normalizeConfig, getSecret: () => '', complete: async (...args) => {
    sentLimit = args[2].max_tokens;
    return { choices: [{ finish_reason: 'length', message: { content: '' } }], usage: { prompt_tokens: 12, completion_tokens: sentLimit, total_tokens: 12 + sentLimit } };
  } }); t.after(() => tool.dispose());
  const result = await tool.run('test', { ai: { model: 'reasoning-model', maxTokens: 4096 }, requestId: 'reasoning_probe_test' });
  assert.equal(sentLimit, 1024); assert.equal(result.ok, true); assert.equal(result.textAvailable, false); assert.equal(result.truncated, true); assert.equal(result.usage.totalTokens, 1036);
});
test('reasoning-only cutoff responses are recognized in all four protocols without an extra model request', async () => {
  const cases = [
    ['openai', { choices: [{ finish_reason: 'length', message: { content: '', reasoning_content: 'private model reasoning' } }], usage: { prompt_tokens: 12, completion_tokens: 1024, total_tokens: 1036 } }],
    ['responses', { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [{ type: 'reasoning', summary: [{ type: 'summary_text', text: 'private model reasoning' }] }], usage: { input_tokens: 12, output_tokens: 1024, total_tokens: 1036 } }],
    ['anthropic', { stop_reason: 'max_tokens', content: [{ type: 'thinking', thinking: 'private model reasoning' }], usage: { input_tokens: 12, output_tokens: 1024 } }],
    ['gemini', { candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ thought: true, text: 'private model reasoning' }] } }], usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 0, thoughtsTokenCount: 1024, totalTokenCount: 1036 } }],
  ];
  for (const [protocol, raw] of cases) {
    let calls = 0;
    const tool = new ProviderTools({ getConfig: normalizeConfig, getSecret: () => '', complete: async (_url, _key, body) => {
      calls++; assert.equal(body.max_tokens ?? body.max_output_tokens ?? body.generationConfig?.maxOutputTokens, 1024);
      return raw;
    } });
    try {
      const result = await tool.run('test', { ai: { model: 'reasoning-model', protocol }, requestId: 'reasoning_protocol_test' });
      assert.equal(result.ok, true); assert.equal(result.truncated, true); assert.equal(result.textAvailable, false); assert.equal(result.usage.totalTokens, 1036); assert.equal(calls, 1);
      assert(!JSON.stringify(result).includes('private model reasoning'));
    } finally { tool.dispose(); }
  }
});
test('model probes respect smaller configured budgets and cap larger ones without changing configuration', async () => {
  for (const maxTokens of [200, 512, 800, 4096, 32768]) {
    const config = normalizeConfig({ ai: { model: 'test-model', maxTokens, tokenParameter: 'max_completion_tokens', sendTemperature: false } }), original = JSON.stringify(config);
    let calls = 0;
    const tool = new ProviderTools({ getConfig: () => config, getSecret: () => '', complete: async (_url, _key, body) => {
      calls++; assert.equal(body.max_completion_tokens, Math.min(maxTokens, 1024)); assert.equal(body.temperature, undefined); return { choices: [{ message: { content: 'OK' } }] };
    } });
    try { await tool.run('test', { ai: {}, requestId: 'probe_budget_test' }); assert.equal(calls, 1); assert.equal(JSON.stringify(config), original); }
    finally { tool.dispose(); }
  }
});
test('probes reject malformed responses, empty completed output, refusals and provider errors', async () => {
  const emptyResponses = {
    openai: { choices: [{ finish_reason: 'stop', message: { content: '' } }] },
    responses: { status: 'completed', output: [] },
    anthropic: { stop_reason: 'end_turn', content: [] },
    gemini: { candidates: [{ finishReason: 'STOP', content: { parts: [] } }] },
  };
  const refusals = {
    openai: { choices: [{ finish_reason: 'stop', message: { refusal: 'private refusal' } }] },
    responses: { status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'private refusal' }] }] },
    anthropic: { stop_reason: 'refusal', content: [{ type: 'text', text: 'private refusal' }] },
    gemini: { promptFeedback: { blockReason: 'SAFETY' } },
  };
  for (const protocol of ['openai', 'responses', 'anthropic', 'gemini']) for (const raw of [{}, { error: { message: 'private provider error' } }, emptyResponses[protocol], refusals[protocol]]) {
    const tool = new ProviderTools({ getConfig: normalizeConfig, getSecret: () => '', complete: async () => raw });
    try {
      await assert.rejects(tool.run('test', { ai: { model: 'test-model', protocol }, requestId: 'invalid_probe_test' }), error => ['TEST', 'PROVIDER'].includes(error.code) && !error.message.includes('private'));
    } finally { tool.dispose(); }
  }
});
test('provider tools reject concurrent requests, cancel on close and reject unsafe candidates before the network', async t => {
  const started = defer(), pending = defer(); let signal, calls = 0;
  const tool = new ProviderTools({ getConfig: normalizeConfig, getSecret: () => '', request: async (url, options) => { calls++; signal = options.signal; started.resolve(); return pending.promise; } }); t.after(() => tool.dispose());
  const job = tool.run('models', { ai: {}, requestId: 'first_request' }); await started.promise;
  await assert.rejects(tool.run('models', { ai: {}, requestId: 'second_request' }), error => error.code === 'BUSY');
  tool.cancel('first_request'); assert.equal(signal.aborted, true); pending.resolve({ data: [{ id: 'a' }] });
  await assert.rejects(job, error => error.code === 'CANCELLED');
  await assert.rejects(tool.run('models', { ai: { baseUrl: 'http://untrusted.example' }, requestId: 'third_request' }));
  await assert.rejects(tool.run('models', { ai: {}, apiKey: 'key\nInjected: yes', requestId: 'fourth_request' })); assert.equal(calls, 1);
});
test('protocol authentication headers work against a real local HTTP server without putting keys into URLs', async t => {
  const requests = [], server = createServer((request, result) => { requests.push({ headers: request.headers, url: request.url }); request.resume(); result.setHeader('Content-Type', 'application/json'); result.end(JSON.stringify({ ok: true })); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  for (const protocol of ['openai', 'responses', 'anthropic', 'gemini']) await postCompletion(`http://127.0.0.1:${server.address().port}/test`, 'test-secret', {}, undefined, 1000, { protocol });
  assert.equal(requests[0].headers.authorization, 'Bearer test-secret'); assert.equal(requests[1].headers.authorization, 'Bearer test-secret');
  assert.equal(requests[2].headers['x-api-key'], 'test-secret'); assert.equal(requests[2].headers['anthropic-version'], '2023-06-01'); assert.equal(requests[2].headers.authorization, undefined);
  assert.equal(requests[3].headers['x-goog-api-key'], 'test-secret'); assert(requests.every(item => !item.url.includes('secret')));
  assert.deepEqual(providerHeaders('gemini', ''), {});
});
