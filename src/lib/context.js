import { checkAbort, fail } from './errors.js';
import { contextPolicy } from './config.js';
import { compareMessages, isSelf, selectContext, selectSide, textOf, uniqueSorted } from './messages.js';

export function needsExpansion(target, context) {
  const text = textOf(target).trim();
  const unresolvedQuote = target.quotes.some(quote => !context.some(message => message.id === quote.id || (quote.seq && quote.seq !== '0' && message.seq === quote.seq)));
  return context.length < 4 || text.length < 14 || /(?:这个|那个|这件事|那件事|刚才|之前说|他|她|它|咋办|怎么办|啥意思|什么意思|that|this|they|it\b)/i.test(text) || unresolvedQuote;
}
export class ContextBuilder {
  constructor(reader, config, account, signal, now = Date.now()) {
    this.reader = reader; this.config = config; this.account = account; this.signal = signal; this.now = Math.floor(now / 1000);
    this.warnings = new Set(); this.scanned = 0; this.styleScanned = 0;
  }
  async build(peer, msgId) {
    const target = await this.reader.message(peer, msgId);
    if (!target || target.seq === '0') fail('TARGET', '未找到可读取的目标消息，请换一条消息重试');
    if (isSelf(target, this.account)) fail('SELF', 'Gal回复仅适用于其他人发送的消息');
    if (!target.senderUid && (!target.senderUin || target.senderUin === '0')) fail('TARGET', '无法确认目标发送者，请选择普通聊天消息');
    const candidates = new Map([[target.id, target]]);
    const states = { before: { cursor: target, exhausted: false }, after: { cursor: target, exhausted: false } };
    const basePolicy = contextPolicy(this.config, peer), maxPolicy = contextPolicy(this.config, peer, this.config.expansionEnabled);
    const ensure = async (policy, side, scanCap = this.config.limits.maxScanMessages) => {
      const state = states[side], after = side === 'after';
      while (!selectSide([...candidates.values()], target, policy, side).complete && !state.exhausted) {
        checkAbort(this.signal);
        if (Math.abs(state.cursor.time - target.time) > policy.windowMinutes * 60) break;
        const remaining = scanCap - this.scanned;
        if (remaining <= 0) { if (this.scanned >= this.config.limits.maxScanMessages) this.warnings.add('scan-limit'); break; }
        // One extra entry compensates SDKs that include the anchor in their page.
        const page = await this.reader.directional(peer, state.cursor.seq, Math.min(50, remaining + 1), after);
        const beyond = page.filter(item => after ? BigInt(item.seq) > BigInt(state.cursor.seq) : BigInt(item.seq) < BigInt(state.cursor.seq));
        beyond.sort((a, b) => BigInt(a.seq) < BigInt(b.seq) ? -1 : BigInt(a.seq) > BigInt(b.seq) ? 1 : compareMessages(a, b));
        if (!after) beyond.reverse();
        if (!beyond.length) { state.exhausted = true; break; }
        for (const item of beyond.slice(0, remaining)) {
          this.scanned++;
          state.cursor = item;
          if (Math.abs(item.time - target.time) <= maxPolicy.windowMinutes * 60) candidates.set(item.id, item);
          if (Math.abs(item.time - target.time) > maxPolicy.windowMinutes * 60) { state.exhausted = true; break; }
        }
      }
    };
    // Alternate directions so a busy side cannot consume the entire scan allowance.
    // Half the allowance is initially reserved for each side; unused capacity is shared below.
    const originalCap = this.config.limits.maxScanMessages;
    await ensure(basePolicy, 'before', Math.ceil(originalCap / 2));
    await ensure(basePolicy, 'after', Math.min(originalCap, this.scanned + Math.ceil(originalCap / 2)));
    let messages = selectContext([...candidates.values()], target, basePolicy), expanded = false;
    if (this.config.expansionEnabled && needsExpansion(target, messages)) {
      expanded = true;
      await ensure(maxPolicy, 'before'); await ensure(maxPolicy, 'after');
      messages = selectContext([...candidates.values()], target, maxPolicy);
    } else {
      await ensure(basePolicy, 'before'); await ensure(basePolicy, 'after');
      messages = selectContext([...candidates.values()], target, basePolicy);
    }
    const quoted = await this.readQuotes(peer, target, messages);
    messages = uniqueSorted([...messages, ...quoted.messages]);
    const styles = this.config.learning.enabled ? await this.readStyle(peer, messages) : [];
    checkAbort(this.signal);
    return { peer, target, messages, styles, quoteLinks: quoted.links, expanded, warnings: [...this.warnings], scanned: this.scanned, styleScanned: this.styleScanned, readCalls: this.reader.calls, builtAt: this.now };
  }
  async readQuotes(peer, target, messages) {
    const { maxQuotedMessages, quoteDepth, quoteMaxHours } = this.config.limits;
    const byId = new Map(messages.map(item => [item.id, item])), added = [], links = new Map(), attempts = new Map();
    let frontier = messages, reads = 0;
    for (let depth = 0; depth <= quoteDepth && frontier.length; depth++) {
      const next = [];
      for (const origin of frontier) {
        if (!origin.quotes.length) continue;
        const references = [];
        for (const quote of origin.quotes.slice(0, 4)) {
          checkAbort(this.signal);
          let source = byId.get(quote.id);
          const token = quote.seq && quote.seq !== '0' ? `seq:${quote.seq}` : `id:${quote.id}`;
          if (!source && attempts.has(token)) source = attempts.get(token);
          const allowedAge = !quote.time || Math.abs(target.time - quote.time) <= quoteMaxHours * 3600;
          if (!source && !attempts.has(token) && depth < quoteDepth && reads < maxQuotedMessages && allowedAge && (quote.id || (quote.seq && quote.seq !== '0'))) {
            reads++;
            try { source = quote.seq && quote.seq !== '0' ? await this.reader.sequence(peer, quote.seq) : await this.reader.message(peer, quote.id); }
            catch { checkAbort(this.signal); this.warnings.add('quote-unavailable'); }
            if (source && (Math.abs(source.time - target.time) > quoteMaxHours * 3600 || source.time > origin.time + 60)) source = null;
            attempts.set(token, source || null);
          }
          if (source) {
            references.push({ id: source.id, status: 'read' });
            if (!byId.has(source.id)) { byId.set(source.id, source); added.push(source); next.push(source); }
          } else {
            references.push({ status: 'unavailable', summary: quote.text || '' });
            this.warnings.add('quote-unavailable');
          }
        }
        links.set(origin.id, references);
      }
      frontier = next;
    }
    return { messages: added, links };
  }
  async readStyle(peer, messages) {
    const count = this.config.learning[peer.chatType === 2 ? 'groupCount' : 'privateCount'];
    if (!count) return [];
    const cutoff = this.now - this.config.learning.days * 86400, excluded = new Set(messages.map(item => item.id));
    const samples = [], seen = new Set(); let anchor = '', ownTextCount = 0;
    while (ownTextCount < count && this.styleScanned < this.config.limits.maxStyleScanMessages) {
      checkAbort(this.signal);
      let page;
      try { page = await this.reader.history(peer, anchor, Math.min(50, this.config.limits.maxStyleScanMessages - this.styleScanned + (anchor ? 1 : 0))); }
      catch { checkAbort(this.signal); this.warnings.add('style-unavailable'); break; }
      const fresh = uniqueSorted(page).filter(item => item.id !== anchor && !seen.has(item.id)).reverse();
      if (!fresh.length) break;
      for (const item of fresh) {
        if (this.styleScanned >= this.config.limits.maxStyleScanMessages) break;
        this.styleScanned++; seen.add(item.id);
        if (item.time < cutoff) continue;
        if (item.time > this.now || !isSelf(item, this.account) || !item.textOnly || !textOf(item).trim()) continue;
        // A message already in context still counts among the latest N own messages.
        // Do not compensate duplicates with older samples and extra token consumption.
        ownTextCount++;
        if (!excluded.has(item.id)) samples.push(item);
        if (ownTextCount >= count) break;
      }
      if (fresh.every(item => item.time < cutoff)) break;
      // Page by sequence, even when a delayed/synced message carries an unusual timestamp.
      const oldest = fresh.reduce((a, b) => BigInt(a.seq) < BigInt(b.seq) ? a : b);
      if (anchor === oldest.id) break;
      anchor = oldest.id;
    }
    if (this.styleScanned >= this.config.limits.maxStyleScanMessages && ownTextCount < count) this.warnings.add('style-scan-limit');
    return uniqueSorted(samples);
  }
}
