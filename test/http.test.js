import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { postCompletion } from '../src/lib/http.js';
import { parseReplies } from '../src/lib/prompt.js';
import { defer, response } from './helpers.js';

async function server(t, handler) {
  const server = createServer(handler); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  return `http://127.0.0.1:${server.address().port}/v1/chat/completions`;
}
test('HTTP adapter performs one authenticated JSON request and parses a full completion', async t => {
  let calls = 0, headers, body, method;
  const url = await server(t, (request, result) => {
    calls++; headers = request.headers; method = request.method; let bytes = '';
    request.on('data', part => { bytes += part; }); request.on('end', () => { body = JSON.parse(bytes); result.writeHead(200, { 'Content-Type': 'application/json' }); result.end(JSON.stringify(response())); });
  });
  const completed = await postCompletion(url, 'api-secret', { model: 'unit-test', stream: false }, undefined, 1000);
  assert.equal(calls, 1); assert.equal(headers.authorization, 'Bearer api-secret'); assert.equal(method, 'POST'); assert.equal(body.model, 'unit-test'); assert.equal(parseReplies(completed).length, 3);
});
test('HTTP error handling never exposes response bodies and honors bounded retry-after values', async t => {
  const url = await server(t, (request, result) => { result.writeHead(429, { 'Retry-After': '9999' }); result.end('sensitive-chat-data sk-real-key'); });
  await assert.rejects(postCompletion(url, '', {}, undefined, 1000), error => error.code === 'RATE_LIMIT' && error.retryAfterMs === 300000 && !error.message.includes('sensitive'));
});
test('redirects are rejected without forwarding the API key or performing a second call', async t => {
  let calls = 0; const url = await server(t, (request, result) => { calls++; result.writeHead(302, { Location: '/unexpected' }); result.end(); });
  await assert.rejects(postCompletion(url, 'never-forward', {}, undefined, 1000, { customHeaders: [{ name: 'X-Private', value: 'never-forward-custom' }] }), error => error.code === 'HTTP'); assert.equal(calls, 1);
});
test('HTTP cancellation and absolute request timeout terminate stalled requests', async t => {
  const entered = defer(), url = await server(t, () => { entered.resolve(); });
  const controller = new AbortController(), promise = postCompletion(url, '', {}, controller.signal, 2000);
  await entered.promise; controller.abort(); await assert.rejects(promise, error => error.code === 'CANCELLED');
  await assert.rejects(postCompletion(url, '', {}, undefined, 30), error => error.code === 'TIMEOUT');
});
test('invalid and oversized response data is rejected before reaching the renderer', async t => {
  let large = false; const url = await server(t, (request, result) => result.end(large ? 'x'.repeat(2 * 1024 * 1024 + 1) : 'not json'));
  await assert.rejects(postCompletion(url, '', {}, undefined, 1000), error => error.code === 'FORMAT');
  large = true; await assert.rejects(postCompletion(url, '', {}, undefined, 1000), error => error.code === 'SIZE');
});
