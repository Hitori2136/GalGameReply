import test from 'node:test';
import assert from 'node:assert/strict';
import { patchConfig } from '../src/lib/config.js';
import { ContextBuilder } from '../src/lib/context.js';
import { PrivacyFilter, prepareSnapshot } from '../src/lib/privacy.js';
import { buildRequest, parseReplies } from '../src/lib/prompt.js';
import { ACCOUNT, FakeReader, NOW, PEER, record, response } from './helpers.js';

const config = () => patchConfig({}, { expansionEnabled: false, ai: { model: 'test-model' } });
async function snapshot(data, cfg = config(), loader = async () => null) {
  const built = await new ContextBuilder(new FakeReader(data), cfg, ACCOUNT, undefined, NOW * 1000).build(PEER, '100100');
  return prepareSnapshot(built, cfg, ACCOUNT, loader);
}
test('masks personal identifiers, credentials, URLs, paths and custom literal terms', () => {
  const cfg = patchConfig(config(), { privacy: { customWords: '内部项目.*\n家庭住址' } });
  const filter = new PrivacyFilter(cfg);
  const original = '手机号13812345678 邮箱a@example.com IP 192.168.0.1 QQ123456789 sk-abcdefghijk Bearer abcdefg password=abc https://example.com/path?secret=1 C:\\Users\\Person\\secret.txt u_123456789 内部项目.* 家庭住址';
  const redacted = filter.redact(original);
  for (const value of ['13812345678', 'a@example.com', '192.168.0.1', '123456789', 'sk-abcdefghijk', 'abcdefg', 'password=abc', 'example.com', 'Person', '内部项目.*', '家庭住址']) assert(!redacted.includes(value), value);
  assert(redacted.includes('[已脱敏]'));
});
test('outbound payload contains anonymous members and opaque message IDs only', async () => {
  const data = Array.from({ length: 120 }, (_, i) => record(i + 1));
  data[99].segments = [{ type: 'text', text: '测试朋友，联系测试自己：13812345678。' }];
  const result = await snapshot(data), body = JSON.stringify(buildRequest(result, config()));
  for (const value of ['u_friend', 'u_self', '100100', '100001', '100002', '测试朋友', '测试自己', '13812345678']) assert(!body.includes(value), value);
  assert.equal(result.payload.messages.find(item => item.id === result.payload.target_message).offset_seconds, 0);
});
test('images and stickers retain type hints with image upload disabled and never invoke a loader', async () => {
  const data = [record(100, { segments: [{ type: 'image', id: 'a-private-image' }, { type: 'marketFace', summary: '[开心]' }, { type: 'video' }, { type: 'record' }, { type: 'unknown' }] })];
  let calls = 0; const result = await snapshot(data, config(), async () => { calls++; });
  assert.equal(calls, 0); assert.equal(result.images.length, 0);
  const text = result.payload.messages[0].content;
  for (const marker of ['[图片]', '表情包', '[视频，未识别]', '[语音，未转写]', '未识别']) assert(text.includes(marker));
});
test('image selection prioritizes the target, honors both image count and byte budgets', async () => {
  const data = [record(98, { segments: [{ type: 'image', id: 'before-image' }] }), record(100, { segments: [{ type: 'image', id: 'target-image' }, { type: 'marketFace', id: 'target-sticker' }] })];
  const cfg = patchConfig(config(), { privacy: { uploadImages: true, maxImages: 1 } });
  const loaded = []; const result = await snapshot(data, cfg, async (message, segment) => { loaded.push(segment.id); return { dataUrl: 'data:image/jpeg;base64,dGVzdA==', bytes: 4 }; });
  assert.deepEqual(loaded, ['target-image']); assert.equal(result.images.length, 1); assert.equal(result.images[0].message, result.payload.target_message);
  assert(result.stats.warnings.includes('images-unavailable'));
  const over = await snapshot(data, cfg, async () => ({ dataUrl: 'data:image/jpeg;base64,x', bytes: 20 * 1024 * 1024 }));
  assert.equal(over.images.length, 0);
});
test('failed image loading still supplies image and sticker placeholders', async () => {
  const cfg = patchConfig(config(), { privacy: { uploadImages: true } });
  const result = await snapshot([record(100, { segments: [{ type: 'image', id: 'testimage' }] })], cfg, async () => { throw new Error('do not expose media URL'); });
  assert.equal(result.images.length, 0); assert(result.payload.messages[0].content.includes('[图片]'));
  assert(!JSON.stringify(result).includes('do not expose'));
});
test('word budgets preserve the target and keep output chronological after trimming', async () => {
  const data = Array.from({ length: 150 }, (_, i) => record(i + 1, { segments: [{ type: 'text', text: '很长的普通聊天内容'.repeat(100) }] }));
  const cfg = patchConfig(config(), { limits: { maxContextChars: 2000, maxMessageChars: 300 } });
  const result = await snapshot(data, cfg);
  assert(result.payload.messages.some(item => item.id === result.payload.target_message));
  assert(result.payload.messages.reduce((sum, item) => sum + item.content.length, 0) <= 2000);
  assert(result.stats.warnings.includes('context-trimmed'));
  assert.deepEqual(result.payload.messages.map(item => item.offset_seconds), result.payload.messages.map(item => item.offset_seconds).sort((a, b) => a - b));
});
test('prompt separates untrusted context from a scoped hint that applies to all three below fact and output constraints', async () => {
  const result = await snapshot([record(100)]); const req = buildRequest(result, config(), '这次请简短', 2);
  assert.equal(req.messages[0].role, 'system'); assert(req.messages[0].content.includes('优先级低于事实')); assert(req.messages[0].content.includes('禁止把样本的主题'));
  assert(req.messages[0].content.includes('每条都应改变相应的核心主张'));
  assert.deepEqual(JSON.parse(req.messages.at(-1).content), { extra_hint: '这次请简短', priority: 'below_facts_privacy_and_output_rules', scope: 'this_generation_only', applies_to: 'all_three_unless_explicitly_targeted' });
  assert.equal(req.messages.length, 3); assert.equal(req.response_format.type, 'json_object');
});
test('response parser orders the three styles and rejects duplicate or malformed replies', () => {
  const valid = response();
  const parsed = parseReplies(valid); assert.deepEqual(parsed.map(item => item.style), ['natural', 'interactive', 'creative']);
  const object = JSON.parse(valid.choices[0].message.content);
  object.replies[2].text = object.replies[0].text; valid.choices[0].message.content = JSON.stringify(object);
  assert.throws(() => parseReplies(valid), error => error.code === 'DUPLICATE');
  for (const content of ['invalid', '{"replies":[]}', JSON.stringify({ replies: [{ style: 'natural', intent: 'a', text: 'a' }] })]) assert.throws(() => parseReplies({ choices: [{ message: { content } }] }));
});
test('response parser accepts a single JSON fence and rejects truncated or refused completions', () => {
  const result = response(); result.choices[0].message.content = '```json\n' + result.choices[0].message.content + '\n```';
  assert.equal(parseReplies(result).length, 3);
  assert.throws(() => parseReplies({ choices: [{ finish_reason: 'length' }] }), error => error.code === 'TRUNCATED');
  assert.throws(() => parseReplies({ choices: [{ message: { refusal: 'private refusal body' } }] }), error => error.code === 'REFUSED');
});
test('complete three-choice JSON is kept when a provider also reports its output limit was reached', () => {
  const result = response(); result.choices[0].finish_reason = 'length';
  assert.equal(parseReplies(result).length, 3);
  result.choices[0].message.content = result.choices[0].message.content.slice(0, -4);
  assert.throws(() => parseReplies(result), error => error.code === 'TRUNCATED' && error.message.includes('仍可能计费'));
});
