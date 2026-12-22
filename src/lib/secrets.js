import { Buffer } from 'node:buffer';
import { fail } from './errors.js';

export function cleanApiKey(value) {
  if (typeof value !== 'string' || value.length > 4096 || /[\r\n\u0000]/.test(value)) fail('INPUT', 'API 密钥格式无效');
  return value.trim();
}

export class SecretStore {
  constructor(storage, safeStorage) { this.storage = storage; this.safeStorage = safeStorage; this.sessionKey = ''; }
  encryptionAvailable() {
    try { return Boolean(this.safeStorage?.isEncryptionAvailable() && this.safeStorage.getSelectedStorageBackend?.() !== 'basic_text'); } catch { return false; }
  }
  get() {
    if (this.sessionKey) return this.sessionKey;
    const encrypted = this.storage.get('apiKeyEncrypted', '');
    if (typeof encrypted !== 'string' || !encrypted || !this.encryptionAvailable()) return '';
    try { return this.safeStorage.decryptString(Buffer.from(encrypted, 'base64')); } catch { return ''; }
  }
  status() {
    const available = this.encryptionAvailable(), hasEncrypted = Boolean(this.storage.get('apiKeyEncrypted', ''));
    return { configured: Boolean(this.get()), encrypted: available && hasEncrypted && !this.sessionKey, sessionOnly: Boolean(this.sessionKey), unreadable: hasEncrypted && !this.get(), encryptionAvailable: available };
  }
  set(value) {
    const key = cleanApiKey(value);
    if (!key) { this.storage.remove('apiKeyEncrypted'); this.sessionKey = ''; return this.status(); }
    if (this.encryptionAvailable()) {
      let encrypted; try { encrypted = this.safeStorage.encryptString(key).toString('base64'); } catch { fail('SECRET', '系统加密失败，密钥未保存'); }
      this.storage.set('apiKeyEncrypted', encrypted); this.sessionKey = '';
    } else {
      this.storage.remove('apiKeyEncrypted'); this.sessionKey = key;
    }
    return this.status();
  }
  dispose() { this.sessionKey = ''; }
}
