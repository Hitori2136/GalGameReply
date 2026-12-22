import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CONFIG, STYLE_IDS, normalizeConfig, patchConfig } from '../src/lib/config.js';
import { formatReply } from '../src/lib/reply-format.js';
import { buildRequest } from '../src/lib/prompt.js';
import { GenerationService } from '../src/lib/service.js';
import { FakeReader, NOW, PEER, record, response } from './helpers.js';

const snapshot = { payload: { target_message: 'm1', messages: [{ id: 'm1', content: '测试上下文' }] }, images: [] };
test('new reply preferences default to a short natural length with final period removal enabled', () => {
  const config = normalizeConfig(); assert.deepEqual(config.reply, { stripTrailingPeriod: true, length: 'balanced' });
  assert.deepEqual(config.styleNames, { natural: '常规', interactive: '互动', creative: '特殊' });
});
test('legacy customized style instructions are preserved while names and reply preferences are added', () => {
  const config = normalizeConfig({ styles: { natural: '只做简短解释', interactive: '用反问回应', creative: '给出另一个建议' } });
  assert.equal(config.styles.natural, '只做简短解释'); assert.equal(config.styles.interactive, '用反问回应'); assert.equal(config.reply.length, 'balanced');
});
test('all option names and instructions can change independently without mutating defaults', () => {
  const config = patchConfig({}, { styleNames: { natural: '认真解释', interactive: '友善拒绝', creative: '轻松接梗' }, styles: { natural: '先说明理由', interactive: '明确说不', creative: '用轻松的比喻回应' } });
  const body = JSON.parse(buildRequest(snapshot, config).messages[1].content);
  assert.deepEqual(body.reply_styles.natural, { name: '认真解释', instruction: '先说明理由' });
  assert.deepEqual(body.reply_styles.interactive, { name: '友善拒绝', instruction: '明确说不' });
  assert.deepEqual(body.reply_styles.creative, { name: '轻松接梗', instruction: '用轻松的比喻回应' });
  assert(!JSON.stringify(body.reply_styles).includes('常规')); assert.equal(DEFAULT_CONFIG.styleNames.natural, '常规');
});
test('invalid style names, reply lengths and nonboolean switches are rejected', () => {
  for (const patch of [{ styleNames: { natural: '' } }, { styleNames: { interactive: '换\n行' } }, { styleNames: { creative: '字'.repeat(33) } }, { reply: { length: 'unbounded' } }, { reply: { stripTrailingPeriod: 'true' } }]) assert.throws(() => patchConfig({}, patch));
});
test('selected reply length and punctuation preference reach the model prompt as explicit settings', () => {
  for (const [length, target] of [['short', '5–15'], ['balanced', '10–35'], ['detailed', '35–80']]) {
    const config = patchConfig({}, { reply: { length, stripTrailingPeriod: false } }); const body = JSON.parse(buildRequest(snapshot, config).messages[1].content);
    assert.equal(body.reply_preferences.length.mode, length); assert(body.reply_preferences.length.instruction.includes(target)); assert.equal(body.reply_preferences.strip_trailing_period, false);
  }
});
test('removes only a single final sentence period, preserving punctuation inside the text', () => {
  for (const [original, expected] of [['好的。', '好的'], ['Sure.', 'Sure'], ['好．', '好'], ['第一句。第二句。', '第一句。第二句'], ['第一行。\n第二行。', '第一行。\n第二行'], ['这个版本是 3.14。', '这个版本是 3.14']]) assert.equal(formatReply(original, DEFAULT_CONFIG.reply), expected);
});
test('keeps questions, exclamations, ellipses, numeric values, abbreviations and quoted/code content', () => {
  for (const original of ['可以吗？', '当然！', 'Why?', 'Yes!', '好……', 'Maybe...', '好。。。', '价格 3.14', '来自 U.S.', '例如 e.g.', '称呼 Dr.', '“收到。”', '`object.`', 'https://example.com.', '1.']) assert.equal(formatReply(original, DEFAULT_CONFIG.reply), original);
});
test('turning off the period option preserves the original final period and never truncates a long reply', () => {
  const original = '这是需要完整表达的文字。'.repeat(20);
  assert.equal(formatReply(original, { stripTrailingPeriod: false }), original);
  assert.equal(formatReply(original, DEFAULT_CONFIG.reply), original.slice(0, -1));
});
test('generation and cached replies use configured labels and formatted text without a second AI call', async t => {
  const config = patchConfig({}, { ai: { model: 'style-test-model' }, expansionEnabled: false, styleNames: { natural: '解释', interactive: '追问', creative: '建议' }, reply: { length: 'short' } });
  let calls = 0, request; const service = new GenerationService({ getConfig: () => config, getSecret: () => '', makeReader: () => new FakeReader(Array.from({ length: 200 }, (_, index) => record(index + 1))), makeMediaLoader: () => async () => null, complete: async (url, key, body) => { calls++; request = body; return response(); }, now: () => NOW * 1000 }); t.after(() => service.dispose());
  const input = { peer: PEER, msgId: '100100', requestId: 'custom_styles_request', action: 'open' };
  const result = await service.generate(input); assert.equal(result.ok, true); assert.deepEqual(result.options.map(option => option.label), ['解释', '追问', '建议']);
  assert.equal(result.options[0].text, '听起来确实有点难选'); assert(result.options[1].text.endsWith('？'));
  assert.equal(JSON.parse(request.messages[1].content).reply_preferences.length.mode, 'short');
  const cached = await service.generate(input); assert.deepEqual(cached.options, result.options); assert.equal(calls, 1); assert.deepEqual(result.options.map(option => option.style), STYLE_IDS);
});
test('disabling final period removal also preserves it in the generated result', async t => {
  const config = patchConfig({}, { ai: { model: 'style-test-model' }, expansionEnabled: false, reply: { stripTrailingPeriod: false } });
  const service = new GenerationService({ getConfig: () => config, getSecret: () => '', makeReader: () => new FakeReader([record(100)]), makeMediaLoader: () => async () => null, complete: async () => response(), now: () => NOW * 1000 }); t.after(() => service.dispose());
  const result = await service.generate({ peer: PEER, msgId: '100100', requestId: 'keep_period_request', action: 'open' });
  assert.equal(result.ok, true); assert(result.options[0].text.endsWith('。'));
});
