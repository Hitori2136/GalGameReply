import { migrateConfig, patchConfig } from './lib/config.js';
import { CloverReader } from './lib/reader.js';
import { SecretStore, CustomHeaderStore } from './lib/secrets.js';
import { createMediaLoader } from './lib/media.js';
import { GenerationService } from './lib/service.js';
import { postCompletion } from './lib/http.js';
import { publicError } from './lib/errors.js';
import { ProviderTools } from './lib/provider-tools.js';
import { clearInterval } from 'node:timers';

export default function load(ctx) {
  const config = ctx.config(), secrets = new SecretStore(ctx.storage, ctx.electron?.safeStorage), headers = new CustomHeaderStore(ctx.storage, ctx.electron?.safeStorage);
  const stored = config.all();
  let settings = migrateConfig(stored), disposed = false;
  if (JSON.stringify(stored) !== JSON.stringify(settings)) config.patch(settings);
  const background = new AbortController();
  const providerTools = new ProviderTools({ getConfig: () => settings, getSecret: () => secrets.get(), getHeaders: () => headers.get() });
  const service = new GenerationService({
    getConfig: () => settings, getSecret: () => secrets.get(), getHeaders: () => headers.get(), makeReader: signal => new CloverReader(ctx, signal || background.signal),
    makeMediaLoader: (reader, cfg, signal) => createMediaLoader(reader, ctx, cfg, signal), complete: postCompletion, setTimer: ctx.setTimeout.bind(ctx),
  });
  const rpc = { exposure: 'renderer' };
  ctx.bridge.createStream('state', { ...rpc, capacity: 8, maxBatchSize: 1, overflow: 'coalesceLatest' });
  const credentialState = () => ({ credential: secrets.status(), headerCredential: headers.status() });
  const emit = kind => { if (!disposed) ctx.bridge.pushStream('state', { kind, config: settings, ...credentialState() }); };
  const handle = (name, handler) => ctx.bridge.handle(name, async (...args) => {
    try { if (disposed) return { ok: false, error: { code: 'CANCELLED', message: '插件已卸载' } }; return await handler(...args); }
    catch (error) { return { ok: false, error: publicError(error) }; }
  }, rpc);
  handle('getState', async () => {
    let account = { uid: '', uin: '' };
    try { account = await new CloverReader(ctx, background.signal).identity(); } catch { /* Not logged in yet. */ }
    return { ok: true, config: settings, ...credentialState(), account };
  });
  handle('patchConfig', patch => {
    const next = patchConfig(settings, patch); config.patch(next); settings = next; service.clear(); providerTools.cancel(); emit('config');
    return { ok: true, config: settings, ...credentialState() };
  });
  handle('setApiKey', key => { const credential = secrets.set(key); service.clear(); emit('credential'); return { ok: true, credential }; });
  // Plaintext is returned only for the user's explicit “显示” action, never in state/config.
  handle('revealApiKey', () => ({ ok: true, apiKey: secrets.get() }));
  handle('revealCustomHeaders', () => ({ ok: true, customHeaders: headers.get() }));
  handle('saveProvider', input => {
    const { config: next } = providerTools.candidate(input);
    // Validate and encrypt every changed credential before writing either one.
    const keyChange = Object.hasOwn(input, 'apiKey') ? secrets.prepare(input.apiKey) : null;
    const headerChange = Object.hasOwn(input, 'customHeaders') ? headers.prepare(input.customHeaders) : null;
    if (keyChange) secrets.apply(keyChange);
    if (headerChange) headers.apply(headerChange);
    config.patch(next); settings = next; service.clear(); providerTools.cancel(); emit('config');
    return { ok: true, config: settings, ...credentialState() };
  });
  handle('listModels', input => providerTools.run('models', input));
  handle('testModel', input => providerTools.run('test', input));
  handle('cancelProvider', id => { if (typeof id === 'string') providerTools.cancel(id); return { ok: true }; });
  handle('generate', input => service.generate(input));
  handle('cancel', id => { if (typeof id === 'string') service.cancel(id); return { ok: true }; });
  handle('clearCache', () => { service.clear(); emit('reset'); return { ok: true }; });
  handle('writeDraft', (snapshotId, style, existingText = '') => service.draft(snapshotId, style, existingText));
  const reset = () => { service.clear(); emit('account'); };
  ctx.events.on('clovernt:kicked-offline', reset);
  ctx.events.on('clovernt:ready', reset);
  ctx.onReady(() => emit('ready'));
  const pruneTimer = ctx.setInterval(() => service.prune(), 15000);
  // No chat text, media, suggestions, provider response bodies or credentials enter logs.
  return () => { disposed = true; clearInterval(pruneTimer); background.abort(); service.dispose(); providerTools.dispose(); secrets.dispose(); headers.dispose(); };
}
