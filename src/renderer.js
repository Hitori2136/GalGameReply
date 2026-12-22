import { normalizeConfig } from './lib/config.js';
import { messageKey, normalizePeer, peerKey, scalar, validId } from './lib/messages.js';
import { ReplyPanel } from './panel.js';
import { assertComposerPeer, findComposer, hasRichDraft, insertReply, readEditor, visible } from './composer.js';
import { registerSettings } from './settings.js';
import { icon } from './ui.js';
import { CSS } from './styles.js';
import { alignMenuItem } from './menu.js';

export default function load(ctx) {
  const raw = ctx.bridge.plugin('GalGameReply'), cleanup = [], rows = new Map(), pending = new Set();
  let config = normalizeConfig(), account = { uid: '', uin: '' }, disposed = false, active = null, stopStream = null;
  const toast = (text, kind = 'info') => { if (!disposed) ctx.ui.toast(text, kind); };
  const api = {
    call(name, ...args) {
      if (disposed) return Promise.reject(new Error('插件已卸载'));
      return new Promise((resolve, reject) => {
        let finished = false;
        const end = (fn, value) => { if (finished) return; finished = true; clearTimeout(timer); pending.delete(cancel); fn(value); };
        const cancel = () => end(reject, new Error('插件已卸载'));
        const timer = setTimeout(() => {
          if (name === 'generate') void raw.call('cancel', args[0]?.requestId).catch(() => {});
          end(reject, Object.assign(new Error('请求超时，请检查服务后重试'), { code: 'TIMEOUT' }));
        }, ['generate', 'testModel'].includes(name) ? 200000 : name === 'listModels' ? 30000 : 20000);
        pending.add(cancel);
        Promise.resolve().then(() => raw.call(name, ...args)).then(result => {
          if (!result?.ok) { const error = Object.assign(new Error(result?.error?.message || '操作失败，请重试'), result?.error, { snapshotId: result?.snapshotId, stats: result?.stats, expiresAt: result?.expiresAt, usage: result?.usage }); end(reject, error); }
          else end(resolve, result);
        }, () => end(reject, new Error('无法连接插件主进程，请重新加载插件')));
      });
    },
  };
  const supported = () => ['main', 'chat'].includes(ctx.page.info().kind) && ctx.page.info().route !== '/blank';
  function close() {
    const state = active; if (!state) return; active = null;
    clearTimeout(state.timer); state.panel.dispose();
    if (state.busy && state.requestId) void api.call('cancel', state.requestId).catch(() => {});
  }
  function tick(state) {
    clearTimeout(state.timer);
    if (active !== state || disposed) return; state.panel.controls(state);
    if (state.nextAllowedAt > Date.now()) state.timer = setTimeout(() => tick(state), 250);
  }
  function update(state) { if (active === state && !disposed) { state.panel.update(state); tick(state); } }
  async function run(state, action) {
    if (active !== state || state.busy || state.choosing || state.nextAllowedAt > Date.now()) return;
    if (action === 'rebuild') { state.options = []; state.snapshotId = null; state.stats = null; state.usage = null; state.needsRebuild = false; }
    state.busy = true; state.error = ''; state.selected = false; state.cached = false; state.noNewRequest = false;
    state.requestId = crypto.randomUUID();
    const hint = action === 'open' ? '' : state.panel.hint.value;
    update(state);
    try {
      const result = await api.call('generate', { peer: state.peer, msgId: state.msgId, requestId: state.requestId, action, snapshotId: state.snapshotId, hint });
      if (active !== state) return;
      Object.assign(state, { options: result.options, snapshotId: result.snapshotId, stats: result.stats, usage: result.usage, nextAllowedAt: result.nextAllowedAt, cached: result.cached, expiresAt: result.expiresAt });
    } catch (error) {
      if (active !== state) return;
      state.error = error.message;
      state.noNewRequest = !error.usage;
      if (error.code === 'CACHE_EXPIRED') state.needsRebuild = true;
      if (error.snapshotId) state.snapshotId = error.snapshotId;
      if (error.stats) state.stats = error.stats;
      if (error.usage) state.usage = error.usage;
      state.nextAllowedAt = Date.now() + Math.max(error.retryAfterMs || 0, config.cooldownSeconds * 1000);
    } finally { if (active === state) { state.busy = false; update(state); } }
  }
  async function select(state, option) {
    if (active !== state || state.busy || state.choosing) return;
    state.choosing = true; state.error = ''; update(state);
    try {
      const row = rows.get(state.key) || state.row;
      const live = ctx.chat.getMessage(row?.el);
      if (!live || messageKey(normalizePeer(live), scalar(live.msgId)) !== state.key) throw new Error('目标消息已更新，请重新选择消息');
      const { editor } = assertComposerPeer(ctx, row.el, state.peer);
      if (!insertReply(editor, option.text)) {
        if (hasRichDraft(editor)) throw new Error('QQ 当前输入框未接受文本，且草稿包含附件或提及，请先检查草稿');
        const before = readEditor(editor);
        await api.call('writeDraft', state.snapshotId, option.style, before);
        if (active !== state) return;
        // Native draft changes may be reflected asynchronously by QQ.
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        if (!readEditor(editor).trimEnd().endsWith(option.text.trimEnd())) {
          state.error = '已保存为当前会话草稿。QQ 未即时同步输入框，请切换会话后查看。';
          return;
        }
        editor.focus();
      }
      state.selected = true; toast('已填入输入框，等待你发送', 'success');
    } catch (error) { if (active === state) { state.error = error.message; toast(error.message, 'error'); } }
    finally { if (active === state) { state.choosing = false; update(state); } }
  }
  function open(row, peer, msgId) {
    if (active?.key === messageKey(peer, msgId)) { active.row = row; active.panel.mount(row); return; }
    close();
    const state = { peer, msgId, key: messageKey(peer, msgId), row, mountRoot: findComposer(row.el)?.root || row.el.closest('.aio, .aio-container, .chat-container, .chat-panel'), options: [], stats: null, busy: false, choosing: false, selected: false, error: '', snapshotId: null, nextAllowedAt: 0, requestId: null, timer: null };
    state.panel = new ReplyPanel({
      onRefresh: () => void run(state, state.snapshotId && !state.needsRebuild ? 'refresh' : 'rebuild'),
      onClose: close, onSelect: option => void select(state, option),
    });
    active = state; state.panel.mount(row); void run(state, 'open');
  }
  function applyState(result) {
    if (result.config) config = normalizeConfig(result.config);
    if (result.account) account = result.account;
  }
  cleanup.push(ctx.dom.injectStyle(CSS, { id: 'gal-game-reply-styles' }));
  cleanup.push(ctx.dom.observe('[data-clovernt-menu-item="GalGameReply:reply"]', alignMenuItem));
  cleanup.push(registerSettings(ctx, api));
  cleanup.push(ctx.chat.onMessage(row => {
    const peer = normalizePeer(row.message), id = scalar(row.message?.msgId);
    if (!peer || !validId(id)) return;
    const key = messageKey(peer, id); rows.set(key, row);
    if (active?.key === key) { active.row = row; active.panel.mount(row); }
    else if (active?.mountRoot?.contains(row.el) && peerKey(peer) !== peerKey(active.peer) && visible(row.el)) close();
    return () => {
      if (rows.get(key) === row) rows.delete(key);
      if (active?.row === row) active.panel.detach();
    };
  }));
  cleanup.push(ctx.chat.registerMenu('message', ({ el, message }) => {
    if (!supported() || !config.enabled) return null;
    const peer = normalizePeer(message), id = scalar(message?.msgId);
    if (!peer || !validId(id)) return null;
    const key = messageKey(peer, id), known = rows.get(key);
    const own = known?.isSelf === true || message.isSelf === true || (account.uid && scalar(message.senderUid) === account.uid) || (account.uin && scalar(message.senderUin) === account.uin);
    if (own || (!known && !account.uid && !account.uin && typeof message.isSelf !== 'boolean')) return null;
    return { id: 'GalGameReply:reply', label: 'Gal回复', icon: icon('spark'), onClick() {
      const row = rows.get(key) || { el: el.closest('.message-container, .ml-item') || el, contentEl: el.closest('.message-content__wrapper') || el.querySelector('.message-content__wrapper'), message, isSelf: false };
      open(row, peer, id);
    } };
  }));
  cleanup.push(ctx.page.onRouteChange(() => close(), { immediate: false }));
  void (async () => {
    try {
      const stop = await raw.subscribe('state', batch => {
        if (disposed) return;
        for (const event of batch) {
          applyState(event);
          if (['config', 'credential', 'reset', 'account'].includes(event.kind)) close();
          if (event.kind === 'account' || event.kind === 'ready') {
            account = { uid: '', uin: '' }; void api.call('getState').then(applyState).catch(() => {});
          }
        }
      });
      if (disposed) { stop(); return; } stopStream = stop;
      applyState(await api.call('getState'));
    } catch { toast('GalGameReply 初始化失败，请重新加载插件', 'error'); }
  })();
  return () => {
    if (disposed) return; close(); disposed = true; stopStream?.();
    for (const cancel of pending) cancel(); pending.clear();
    for (const stop of cleanup.reverse()) { try { stop?.(); } catch { /* All cleanups are idempotent. */ } }
    rows.clear();
  };
}
