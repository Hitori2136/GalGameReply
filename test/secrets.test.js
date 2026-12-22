import test from 'node:test';
import assert from 'node:assert/strict';
import { SecretStore } from '../src/lib/secrets.js';
function setup(available) {
  const data = new Map(), storage = { get: (key, fallback) => data.get(key) ?? fallback, set: (key, value) => data.set(key, value), remove: key => data.delete(key) };
  const safe = { isEncryptionAvailable: () => available, encryptString: value => Buffer.from(`encrypted:${value}`), decryptString: value => value.toString().replace(/^encrypted:/, '') };
  return { data, secret: new SecretStore(storage, safe), safe };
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
