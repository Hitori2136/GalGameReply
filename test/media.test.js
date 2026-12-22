import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, isAbsolute } from 'node:path';
import { createMediaLoader, imageType } from '../src/lib/media.js';
import { normalizeConfig, patchConfig } from '../src/lib/config.js';
import { PEER } from './helpers.js';

const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
const config = () => patchConfig({}, { privacy: { uploadImages: true } });
async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'galreply-media-'));
  const inside = relative(tmpdir(), dir);
  if (isAbsolute(inside) || !/^galreply-media-[a-zA-Z0-9]+$/.test(inside)) throw new Error('Temporary test directory escaped its expected parent');
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'sample.png'); await writeFile(path, png);
  const calls = [];
  const reader = { async call(service, method, ...args) { calls.push([service, method, ...args]); return method === 'fetchSysEmojis' ? [{ emojiId: '14', pngPath: path }] : { path }; } };
  let encodes = 0;
  const native = { isEmpty: () => false, getSize: () => ({ width: 500, height: 300 }), toJPEG: () => { encodes++; return Buffer.from([255, 216, 255, 217]); } };
  const ctx = { electron: { nativeImage: { createFromBuffer: () => native } } };
  const message = { id: '100100', peer: PEER, segments: [{ type: 'image' }] };
  return { reader, calls, ctx, message, getEncodes: () => encodes, path };
}
test('disabled image upload performs no NT calls or file reads', async t => {
  const s = await setup(t); const result = await createMediaLoader(s.reader, s.ctx, normalizeConfig())(s.message, { type: 'image', id: 'abcdefgh' }, 1, 10000);
  assert.equal(result, null); assert.equal(s.calls.length, 0);
});
test('image loading uses SDK-returned paths and reencodes without forwarding original file metadata', async t => {
  const s = await setup(t); const result = await createMediaLoader(s.reader, s.ctx, config())(s.message, { type: 'image', id: 'abcdefgh', extra: { path: 'C:\\secret.txt' } }, 1, 10000);
  assert.equal(result.dataUrl, 'data:image/jpeg;base64,/9j/2Q=='); assert.equal(s.getEncodes(), 1);
  assert.deepEqual(s.calls[0], ['file', 'getImageInfo', 'abcdefgh']);
});
test('market stickers use the documented emoji resource API', async t => {
  const s = await setup(t); const result = await createMediaLoader(s.reader, s.ctx, config())(s.message, { type: 'marketFace', id: 'a'.repeat(32), md5: 'sdk-only-key', width: 12 }, 1, 10000);
  assert(result); assert.deepEqual(s.calls[0], ['emoji', 'fetchMarketFaceInfo', 'a'.repeat(32), 'sdk-only-key', 12]);
});
test('system emoji metadata is fetched once per context snapshot', async t => {
  const s = await setup(t), loader = createMediaLoader(s.reader, s.ctx, config());
  await loader(s.message, { type: 'face', id: '14' }, 1, 10000); await loader(s.message, { type: 'face', id: '14' }, 1, 10000);
  assert.equal(s.calls.filter(item => item[1] === 'fetchSysEmojis').length, 1);
});
test('untrusted media URLs are never fetched directly and unsupported formats are not uploaded', async t => {
  const s = await setup(t); s.message.segments = [{ type: 'file' }, { type: 'image' }];
  const result = await createMediaLoader(s.reader, s.ctx, config())(s.message, { type: 'image', id: 'https://attacker.invalid/file', url: 'https://attacker.invalid/file' }, 1, 10000);
  assert.equal(result, null); assert.equal(s.calls.length, 0);
  await writeFile(s.path, '<svg>not accepted</svg>');
  const invalid = await createMediaLoader(s.reader, s.ctx, config())(s.message, { type: 'image', id: 'abcdefgh' }, 1, 10000); assert.equal(invalid, null);
});
test('file size budgets reject oversized files before decoding', async t => {
  const s = await setup(t); await writeFile(s.path, Buffer.concat([png, Buffer.alloc(2000)]));
  const result = await createMediaLoader(s.reader, s.ctx, config())(s.message, { type: 'image', id: 'abcdefgh' }, 1, 1000);
  assert.equal(result, null); assert.equal(s.getEncodes(), 0); assert.equal(imageType(png), 'png'); assert.equal(imageType(Buffer.from('random data')), '');
});
