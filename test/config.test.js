import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CONFIG, endpoint, migrateConfig, normalizeConfig, patchConfig } from '../src/lib/config.js';

test('defaults match the requested private/group context and style limits', () => {
  const cfg = normalizeConfig();
  assert.deepEqual([cfg.contexts.private.before, cfg.contexts.private.after, cfg.contexts.private.senderBefore, cfg.contexts.private.senderAfter, cfg.contexts.private.windowMinutes], [15, 15, 6, 6, 120]);
  assert.deepEqual([cfg.contexts.group.before, cfg.contexts.group.after, cfg.contexts.group.senderBefore, cfg.contexts.group.senderAfter, cfg.contexts.group.windowMinutes], [10, 10, 5, 5, 60]);
  assert.deepEqual(cfg.learning, { enabled: false, privateCount: 20, groupCount: 12, days: 3 });
  assert.equal(cfg.privacy.uploadImages, false); assert.equal(cfg.privacy.redact, true);
});
test('partial updates preserve nested defaults and never mutate default config', () => {
  const cfg = patchConfig({}, { contexts: { private: { before: 60 } } });
  assert.equal(cfg.contexts.private.expandedBefore, 60); assert.equal(cfg.contexts.group.before, 10); assert.equal(DEFAULT_CONFIG.contexts.private.before, 15);
});
test('output budget upgrades the legacy default once while preserving customized and subsequently saved limits', () => {
  const legacy = { ai: { model: 'existing-model', maxTokens: 800 }, styles: { natural: '保留自定义风格' } };
  const upgraded = migrateConfig(legacy);
  assert.equal(upgraded.ai.maxTokens, 4096); assert.equal(upgraded.ai.model, 'existing-model'); assert.equal(upgraded.styles.natural, '保留自定义风格'); assert.equal(legacy.ai.maxTokens, 800);
  assert.equal(migrateConfig({ ai: { maxTokens: 2048 } }).ai.maxTokens, 2048);
  assert.equal(migrateConfig(patchConfig(upgraded, { ai: { maxTokens: 800 } })).ai.maxTokens, 800);
  assert.equal(patchConfig({}, { ai: { maxTokens: 32768 } }).ai.maxTokens, 32768);
  assert.throws(() => patchConfig({}, { ai: { maxTokens: 32769 } }));
});
test('rejects invalid, unknown and prototype configuration properties', () => {
  for (const patch of [{ cooldownSeconds: 0 }, { privacy: { redact: 'false' } }, { ai: { maxTokens: NaN } }, { apiKey: 'secret' }, JSON.parse('{"__proto__":{"polluted":true}}')]) assert.throws(() => patchConfig({}, patch));
  assert.equal({}.polluted, undefined);
});
test('endpoint accepts HTTPS and loopback HTTP and does not duplicate the completion path', () => {
  assert.equal(endpoint('https://example.com/v1/'), 'https://example.com/v1/chat/completions');
  assert.equal(endpoint('http://127.0.0.1:1234/v1/chat/completions'), 'http://127.0.0.1:1234/v1/chat/completions');
  assert.equal(endpoint('http://[::1]:1234/v1'), 'http://[::1]:1234/v1/chat/completions');
  for (const url of ['http://example.com/v1', 'https://user:pass@example.com', 'https://example.com?key=secret', 'https://example.com/#frag', 'file:///x']) assert.throws(() => endpoint(url));
});
