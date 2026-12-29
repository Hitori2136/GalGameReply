import { Buffer } from 'node:buffer';
import { fail } from './errors.js';
import { normalizeCustomHeaders } from './headers.js';

export function cleanApiKey(value) {
  if (typeof value !== 'string' || value.length > 4096 || /[\r\n\u0000]/.test(value)) fail('INPUT', 'API 密钥格式无效');
  return value.trim();
}

export class SecretStore {
  constructor(storage, safeStorage, storageKey = 'apiKeyEncrypted', validate = cleanApiKey) { this.storage = storage; this.safeStorage = safeStorage; this.storageKey = storageKey; this.validate = validate; this.sessionKey = ''; }
  encryptionAvailable() {
    try { return Boolean(this.safeStorage?.isEncryptionAvailable() && this.safeStorage.getSelectedStorageBackend?.() !== 'basic_text'); } catch { return false; }
  }
  get() {
    if (this.sessionKey) return this.sessionKey;
    const encrypted = this.storage.get(this.storageKey, '');
    if (typeof encrypted !== 'string' || !encrypted || !this.encryptionAvailable()) return '';
    try { return this.safeStorage.decryptString(Buffer.from(encrypted, 'base64')); } catch { return ''; }
  }
  status() {
    const available = this.encryptionAvailable(), hasEncrypted = Boolean(this.storage.get(this.storageKey, ''));
    return { configured: Boolean(this.get()), encrypted: available && hasEncrypted && !this.sessionKey, sessionOnly: Boolean(this.sessionKey), unreadable: hasEncrypted && !this.get(), encryptionAvailable: available };
  }
  prepare(value) {
    const key = this.validate(value);
    if (!key) return { encrypted: '', sessionKey: '' };
    if (this.encryptionAvailable()) {
      try { return { encrypted: this.safeStorage.encryptString(key).toString('base64'), sessionKey: '' }; } catch { fail('SECRET', '系统加密失败，凭据未保存'); }
    }
    return { encrypted: '', sessionKey: key };
  }
  apply(prepared) {
    if (prepared.encrypted) this.storage.set(this.storageKey, prepared.encrypted); else this.storage.remove(this.storageKey);
    this.sessionKey = prepared.sessionKey;
    return this.status();
  }
  set(value) { return this.apply(this.prepare(value)); }
  dispose() { this.sessionKey = ''; }
}

export class CustomHeaderStore {
  constructor(storage, safeStorage) {
    this.secret = new SecretStore(storage, safeStorage, 'customHeadersEncrypted', value => {
      const headers = normalizeCustomHeaders(value); return headers.length ? JSON.stringify(headers) : '';
    });
  }
  status() {
    const status = this.secret.status();
    try { return { ...status, count: normalizeCustomHeaders(JSON.parse(this.secret.get() || '[]')).length }; }
    catch { return { ...status, configured: false, unreadable: true, count: 0 }; }
  }
  get() {
    if (this.status().unreadable) fail('SECRET', '自定义请求头无法解密，请重新填写或清除后再试');
    return normalizeCustomHeaders(JSON.parse(this.secret.get() || '[]'));
  }
  prepare(value) { return this.secret.prepare(value); }
  apply(value) { this.secret.apply(value); return this.status(); }
  set(value) { return this.apply(this.prepare(value)); }
  dispose() { this.secret.dispose(); }
}
