import { randomUUID } from 'node:crypto';
import { setTimeout as startTimer, clearTimeout as stopTimer } from 'node:timers';
import { ContextBuilder } from './context.js';
import { adaptRequest, completionResponse } from './providers.js';
import { normalizeUsage, responseModel } from './usage.js';
import { formatReply } from './reply-format.js';
import { prepareSnapshot } from './privacy.js';
import { buildRequest, parseReplies } from './prompt.js';
import { PluginError, checkAbort, fail, publicError } from './errors.js';
import { messageKey, requestTarget } from './messages.js';

export class GenerationService {
  constructor({ getConfig, getSecret, getHeaders = () => [], makeReader, makeMediaLoader, complete, now = Date.now, setTimer = startTimer }) {
    Object.assign(this, { getConfig, getSecret, getHeaders, makeReader, makeMediaLoader, complete, now, setTimer });
    this.cache = new Map(); this.active = new Map(); this.nextAllowedAt = 0; this.epoch = 0; this.accountKey = ''; this.disposed = false;
  }
  prune() {
    const now = this.now();
    for (const [key, entry] of this.cache) if (entry.expiresAt <= now && !this.active.has(key)) this.cache.delete(key);
  }
  entryById(id) {
    this.prune();
    return [...this.cache.values()].find(entry => entry.snapshotId === id);
  }
  clear() {
    this.epoch++;
    for (const request of this.active.values()) request.controller.abort();
    this.cache.clear(); this.active.clear();
  }
  cancel(requestId) {
    for (const [key, request] of this.active) if (request.owners.delete(requestId) && request.owners.size === 0) {
      request.controller.abort(); this.active.delete(key);
    }
  }
  async generate(input) {
    const { peer, msgId } = requestTarget(input);
    if (this.disposed) fail('CANCELLED', '插件已卸载');
    if (typeof input.requestId !== 'string' || !/^[a-zA-Z0-9_-]{8,80}$/.test(input.requestId)) fail('INPUT', '请求标识无效');
    const action = input.action || 'open';
    if (!['open', 'refresh', 'rebuild'].includes(action) || (input.hint != null && (typeof input.hint !== 'string' || input.hint.length > 800))) fail('INPUT', '生成参数无效，建议最多 800 字');
    const config = this.getConfig();
    if (!config.enabled) fail('DISABLED', '插件当前已停用，请在设置中开启');
    if (!config.ai.model) fail('CONFIG', '请先在 CloverNT → GalGameReply 设置 API 地址、模型和密钥');
    const key = messageKey(peer, msgId), running = this.active.get(key);
    if (running) {
      // Identical duplicate requests share one call, including requests from other QQ windows.
      if (action === running.action && (input.hint || '') === running.hint) { running.owners.add(input.requestId); return running.promise; }
      fail('BUSY', '这条消息正在生成回复，请等待本次完成');
    }
    this.prune();
    let entry = this.cache.get(key);
    if (action === 'refresh' && (!entry || entry.snapshotId !== input.snapshotId)) fail('CACHE_EXPIRED', '上下文缓存已过期或已清理，点击“重试”将重新读取上下文');
    if (this.active.size) fail('BUSY', '已有一次生成正在进行，请稍后重试');
    if (!(action === 'open' && entry?.options) && this.now() < this.nextAllowedAt) fail('COOLDOWN', '请稍等片刻再生成', this.nextAllowedAt - this.now());
    const epoch = this.epoch, controller = new AbortController(), signal = controller.signal;
    const operation = { controller, action, hint: input.hint || '', owners: new Set([input.requestId]), promise: null };
    const deadline = this.setTimer(() => { operation.timedOut = true; controller.abort(); }, 180000);
    deadline?.unref?.();
    const run = async () => {
      let attemptUsage = null;
      try {
        const reader = this.makeReader(signal), account = await reader.identity();
        checkAbort(signal);
        const accountKey = account.uid || account.uin;
        if (this.accountKey && this.accountKey !== accountKey) { this.clear(); this.accountKey = accountKey; fail('ACCOUNT_CHANGED', '账号已切换，缓存已清理，请重新选择消息'); }
        this.accountKey = accountKey;
        if (epoch !== this.epoch) fail('CANCELLED', '设置或账号状态已变化，请重新生成');
        if (action === 'open' && entry?.options) return this.result(entry, true);
        this.nextAllowedAt = this.now() + config.cooldownSeconds * 1000;
        if (action === 'rebuild') { this.cache.delete(key); entry = null; }
        if (!entry) {
          const built = await new ContextBuilder(reader, config, account, signal, this.now()).build(peer, msgId);
          const snapshot = await prepareSnapshot(built, config, account, this.makeMediaLoader(reader, config, signal), signal);
          checkAbort(signal);
          if (epoch !== this.epoch) fail('CANCELLED', '设置或账号状态已变化，请重新生成');
          entry = { ...snapshot, snapshotId: randomUUID(), peer, msgId, accountKey, generation: 0, options: null, expiresAt: this.now() + config.cache.minutes * 60000 };
          while (this.cache.size >= config.cache.maxEntries) this.cache.delete(this.cache.keys().next().value);
          this.cache.set(key, entry);
        }
        const hint = entry.redactText(input.hint || '');
        const plan = adaptRequest(buildRequest(entry, config, hint, ++entry.generation, entry.options || []), config.ai);
        const requestOptions = { ...plan.options, customHeaders: this.getHeaders() };
        const startedAt = this.now();
        attemptUsage = { ...normalizeUsage(null), protocol: config.ai.protocol, model: entry.redactText(config.ai.model), generation: entry.generation, durationMs: 0, status: 'failed', completedAt: startedAt };
        let response;
        try {
          response = await this.complete(plan.url, this.getSecret(), plan.body, signal, config.ai.timeoutSeconds * 1000, requestOptions);
        } finally { attemptUsage.durationMs = Math.max(0, this.now() - startedAt); attemptUsage.completedAt = this.now(); }
        Object.assign(attemptUsage, normalizeUsage(response, config.ai.protocol), { model: entry.redactText(responseModel(response, config.ai.model)) });
        checkAbort(signal);
        if (epoch !== this.epoch) fail('CANCELLED', '设置或账号状态已变化，请重新生成');
        const options = parseReplies(completionResponse(response, config.ai.protocol)).map(option => ({ ...option, label: entry.redactText(config.styleNames[option.style]), text: formatReply(entry.redactText(option.text), config.reply), intent: entry.redactText(option.intent) }));
        if (new Set(options.map(option => option.text.toLowerCase().replace(/[\p{P}\p{Z}\s]/gu, ''))).size !== 3) fail('DUPLICATE', '脱敏后的候选发生重复，请刷新重试');
        entry.options = options;
        attemptUsage.status = 'success'; entry.usage = attemptUsage;
        this.cache.delete(key); this.cache.set(key, entry);
        return this.result(entry, false);
      } catch (error) {
        if (operation.timedOut) error = new PluginError('TIMEOUT', '上下文读取与生成总耗时过长，请减小读取范围后重试');
        else if (error?.code !== 'ACCOUNT_CHANGED' && (signal.aborted || epoch !== this.epoch)) error = new PluginError('CANCELLED', '本次操作已取消，设置或会话状态可能已变化');
        if (entry && epoch === this.epoch && attemptUsage && !signal.aborted) entry.usage = attemptUsage;
        return { ok: false, error: publicError(error), ...(entry && epoch === this.epoch ? { snapshotId: entry.snapshotId, stats: entry.stats, expiresAt: entry.expiresAt, ...(attemptUsage ? { usage: attemptUsage } : {}) } : {}) };
      } finally { stopTimer(deadline); if (this.active.get(key) === operation) this.active.delete(key); }
    };
    this.active.set(key, operation);
    operation.promise = run();
    return operation.promise;
  }
  result(entry, cached) {
    return { ok: true, snapshotId: entry.snapshotId, options: entry.options, stats: entry.stats, usage: entry.usage || null, expiresAt: entry.expiresAt, nextAllowedAt: this.nextAllowedAt, cached };
  }
  async draft(snapshotId, style, existingText) {
    if (this.disposed) fail('CANCELLED', '插件已卸载');
    const entry = this.entryById(snapshotId), option = entry?.options?.find(item => item.style === style);
    if (!entry || !option) fail('CACHE_EXPIRED', '候选缓存已过期，请重新生成');
    if (typeof existingText !== 'string' || existingText.length > 32000) fail('INPUT', '当前输入框内容过长，请手动整理草稿后重试');
    const epoch = this.epoch, reader = this.makeReader();
    const account = await reader.identity();
    if (epoch !== this.epoch || (account.uid || account.uin) !== entry.accountKey) fail('ACCOUNT_CHANGED', '账号状态已变化，请重新选择消息');
    const text = existingText ? `${existingText.replace(/\n+$/, '')}\n${option.text}` : option.text;
    // The documented draft API persists text and never sends a message.
    await reader.call('msg', 'setDraft', entry.peer, text);
    return { ok: true, text };
  }
  dispose() { this.disposed = true; this.clear(); }
}
