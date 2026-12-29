import test from 'node:test';
import assert from 'node:assert/strict';
import { SecretStore, CustomHeaderStore } from '../src/lib/secrets.js';
function setup(available) {
  const data = new Map(), storage = { get: (key, fallback) => data.get(key) ?? fallback, set: (key, value) => data.set(key, value), remove: key => data.delete(key) };
  const safe = { isEncryptionAvailable: () => available, encryptString: value => Buffer.from(`encrypted:${value}`), decryptString: value => value.toString().replace(/^encrypted:/, '') };
  return { data, storage, secret: new SecretStore(storage, safe), safe };
}
test('persists only system-encrypted ciphertext and exposes no key in credential status', () => {
  const { data, secret } = setup(true); secret.set('sk-private-value');
  assert.equal(secret.get(), 'sk-private-value'); assert(!JSON.stringify([...data]).includes('sk-private-value'));
  assert.deepEqual(secret.status(), { configured: true, encrypted: true, sessionOnly: false, unreadable: false, encryptionAvailable: true });
  secret.set(''); assert.equal(data.size, 0); assert.equal(secret.get(), '');
});
test('without OS encryption, key is session-only and never persists in plaintext', () => {
  const { data, secret } = setup(false); secret.set('sk-private-value');
  assert.equal(data.size, 0); assert.equal(secret.status().sessionOnly, true); assert.equal(secret.get(), 'sk-private-value');
  secret.dispose(); assert.equal(secret.get(), '');
});
test('Linux basic_text storage is treated as unavailable encryption', () => {
  const { data, secret, safe } = setup(true); safe.getSelectedStorageBackend = () => 'basic_text';
  secret.set('sensitive'); assert.equal(data.size, 0); assert.equal(secret.status().sessionOnly, true);
});
test('rejects header injection and handles an undecryptable key safely', () => {
  const { secret, safe } = setup(true); assert.throws(() => secret.set('secret\r\nInjected: header'));
  secret.set('secret'); safe.decryptString = () => { throw new Error('sensitive detail'); };
  assert.equal(secret.get(), ''); assert.equal(secret.status().unreadable, true);
});
test('custom headers persist as separate encrypted credentials, restore after reload and never enter status', () => {
  const { data, storage, secret, safe } = setup(true), headers = new CustomHeaderStore(storage, safe);
  const value = [{ name: 'X-Relay-Token', value: 'sensitive-header-value' }];
  secret.set('saved-api-key'); headers.set(value);
  assert.deepEqual(headers.get(), value); assert.equal(headers.status().count, 1); assert.equal(headers.status().encrypted, true);
  assert(!JSON.stringify([...data]).includes('sensitive-header-value')); assert(!JSON.stringify(headers.status()).includes('X-Relay'));
  assert.deepEqual(new CustomHeaderStore(storage, safe).get(), value);
  headers.set([]); assert.equal(headers.status().configured, false); assert.equal(data.has('customHeadersEncrypted'), false); assert.equal(secret.get(), 'saved-api-key');
});
test('custom headers without system encryption stay in memory and disappear on disposal', () => {
  const { data, storage, safe } = setup(false), headers = new CustomHeaderStore(storage, safe);
  headers.set([{ name: 'Authorization', value: 'private value' }]);
  assert.equal(data.size, 0); assert.equal(headers.status().sessionOnly, true); assert.equal(headers.get().length, 1);
  headers.dispose(); assert.deepEqual(headers.get(), []);
});
test('unreadable custom headers fail closed and invalid edits preserve the saved credentials', () => {
  const { storage, safe } = setup(true), headers = new CustomHeaderStore(storage, safe);
  headers.set([{ name: 'X-Token', value: 'original value' }]);
  assert.throws(() => headers.set([{ name: 'X-Token', value: 'private\r\nInjected: text' }]), error => error.code === 'HEADERS' && !error.message.includes('private'));
  assert.equal(headers.get()[0].value, 'original value');
  safe.decryptString = () => { throw new Error('private error'); };
  assert.equal(headers.status().unreadable, true); assert.throws(() => headers.get(), error => error.code === 'SECRET' && !error.message.includes('private'));
  headers.set([]); assert.deepEqual(headers.get(), []);
});
