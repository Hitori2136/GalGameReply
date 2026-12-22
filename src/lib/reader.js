import { PluginError, fail, checkAbort } from './errors.js';
import { clearTimeout } from 'node:timers';
import { normalizeMessage, peerKey, scalar, validId } from './messages.js';

const REASONS = { TYPE: '参数类型不兼容', COMPAT: '接口不可用', READ_TIMEOUT: '超时', FORMAT: '返回格式不兼容', READ: '调用失败' };
const STAGES = { identity: '登录身份确认', target: '目标消息读取', sequence: '引用消息读取', before: '上文读取', after: '下文读取', history: '语气样本读取' };

// SDK versions return MessageRecord[], while wrapper services return a result envelope.
// Inspect only known container keys; never forward native errMsg or serialize raw records.
export function extractRecords(value, single = false, depth = 0) {
  if (depth > 4) fail('FORMAT', '聊天记录返回格式不兼容');
  if (value && typeof value === 'object' && value.result != null && /^-?\d+$/.test(String(value.result)) && Number(value.result) !== 0) fail('READ', '原生消息接口返回失败状态');
  if (Array.isArray(value)) return value;
  if (single && value == null) return [];
  if (value && typeof value === 'object') {
    if (single && value.msgId != null) return [value];
    for (const key of ['msgList', 'msgRecords', 'msgs', 'records']) if (Array.isArray(value[key])) return value[key];
    for (const key of ['data', 'msgRecord', 'message']) if (value[key] != null && value[key] !== value) return extractRecords(value[key], single, depth + 1);
  }
  fail('FORMAT', '聊天记录返回格式不兼容');
}

export class CloverReader {
  constructor(ctx, signal) { this.ctx = ctx; this.signal = signal; this.calls = 0; this.routes = new Map(); this.anchors = new Map(); }
  async execute(task) {
    checkAbort(this.signal); this.calls++;
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (fn, value) => {
        if (settled) return; settled = true; clearTimeout(timer); this.signal?.removeEventListener('abort', cancel); fn(value);
      };
      const cancel = () => finish(reject, new PluginError('CANCELLED', '本次操作已取消'));
      const timer = this.ctx.setTimeout(() => finish(reject, new PluginError('READ_TIMEOUT', 'QQ 消息接口响应超时，请稍后重试')), 12000);
      this.signal?.addEventListener('abort', cancel, { once: true });
      Promise.resolve().then(() => { checkAbort(this.signal); return task(); }).then(value => finish(resolve, value), error => {
        // Exception messages can contain chat text or local paths. Expose only a fixed category.
        finish(reject, error instanceof PluginError ? error : new PluginError(error instanceof TypeError ? 'TYPE' : 'READ', 'QQ 消息接口调用失败'));
      });
      if (this.signal?.aborted) cancel();
    });
  }
  async call(service, method, ...args) {
    checkAbort(this.signal);
    const target = this.ctx.nt?.[service], fn = target?.[method];
    if (typeof fn !== 'function') fail('COMPAT', '当前 CloverCore 缺少所需业务接口');
    return this.execute(() => fn.apply(target, args));
  }
  async native(method, args) {
    if (typeof this.ctx.nt?.callWrapperService !== 'function') fail('COMPAT', '当前 CloverCore 缺少原生消息接口');
    return this.execute(() => this.ctx.nt.callWrapperService('getMsgService', method, args));
  }
  normalize(value, peer, single = false, count = 100) {
    const raw = extractRecords(value, single).slice(0, count + 1), messages = raw.map(item => normalizeMessage(item, peer)).filter(Boolean);
    if (raw.length && !messages.length) fail('FORMAT', '消息记录字段不兼容或会话不匹配');
    for (const item of messages) this.anchors.set(`${peerKey(peer)}:${item.seq}`, item.id);
    return messages;
  }
  async compatible(stage, operations) {
    const remembered = this.routes.get(stage), failures = [];
    const ordered = [...operations].sort((a, b) => Number(b.route === remembered) - Number(a.route === remembered));
    for (const operation of ordered) {
      checkAbort(this.signal);
      try {
        const result = await operation.run(); checkAbort(this.signal);
        this.routes.set(stage, operation.route); return result;
      } catch (error) {
        checkAbort(this.signal);
        if (error?.code === 'CANCELLED' || error?.code === 'ACCOUNT') throw error;
        failures.push(`${operation.label}：${REASONS[error?.code] || REASONS.READ}`);
      }
    }
    fail(`READ_${stage.toUpperCase()}`, `${STAGES[stage]}失败（${failures.join('；')}）。请稍后重试，或检查 CloverCore 与当前 QQ 版本的兼容性。`);
  }
  async identity() {
    const validate = info => {
      if (info?.online === false || info?.loggedIn === false) fail('ACCOUNT', '请先登录 QQ，再使用 Gal回复');
      const account = { uid: scalar(info?.uid), uin: scalar(info?.uin) };
      if (!account.uid && (!account.uin || account.uin === '0')) fail('FORMAT', '未取得当前登录身份');
      return account;
    };
    return this.compatible('identity', [
      { route: 'profile', label: 'SDK getSelfInfo', run: async () => validate(await this.call('auth', 'getSelfInfo')) },
      { route: 'login', label: 'SDK getLoginState', run: async () => validate(await this.call('auth', 'getLoginState')) },
    ]);
  }
  async message(peer, id) {
    if (!validId(id)) fail('INPUT', '消息标识无效');
    const select = value => {
      const raw = extractRecords(value, true).find(item => scalar(item?.msgId) === id || scalar(item?.messageId) === id);
      return raw ? this.normalize(raw, peer, true)[0] : null;
    };
    return this.compatible('target', [
      { route: 'sdk', label: 'SDK getMessage', run: async () => { const result = select(await this.call('msg', 'getMessage', peer, id)); if (!result) fail('READ', '未找到目标消息'); return result; } },
      { route: 'native', label: '原生 getMsgsByMsgId', run: async () => { const result = select(await this.native('getMsgsByMsgId', [peer, [id]])); if (!result) fail('READ', '未找到目标消息'); return result; } },
    ]);
  }
  async sequence(peer, seq) {
    const sequence = sequenceValue(seq);
    return this.compatible('sequence', [
      { route: 'sdk', label: 'SDK getSingleMessageBySeq', run: async () => {
        const result = this.normalize(await this.call('msg', 'getSingleMessageBySeq', peer, sequence), peer, true).find(item => item.seq === String(sequence));
        if (!result) fail('READ', '未找到引用消息'); return result;
      } },
      { route: 'native', label: '原生 getMsgsBySeqAndCount', run: async () => {
        const result = this.normalize(await this.native('getMsgsBySeqAndCount', [peer, String(sequence), 1, true, false]), peer).find(item => item.seq === String(sequence));
        if (!result) fail('READ', '未找到引用消息'); return result;
      } },
    ]);
  }
  async directional(peer, seq, count, after) {
    const sequence = sequenceValue(seq), stage = after ? 'after' : 'before';
    return this.compatible(stage, [
      { route: 'sdk', label: 'SDK getMessagesBySeqAndCount', run: async () => this.normalize(await this.call('msg', 'getMessagesBySeqAndCount', peer, sequence, count, after, false), peer, false, count) },
      { route: 'native-seq', label: '原生 getMsgsBySeqAndCount', run: async () => this.normalize(await this.native('getMsgsBySeqAndCount', [peer, String(sequence), count, after, false]), peer, false, count) },
      { route: 'native-anchor', label: '原生 getMsgsIncludeSelf', run: async () => {
        const anchor = this.anchors.get(`${peerKey(peer)}:${sequence}`);
        if (!anchor) fail('COMPAT', '当前序列号没有对应消息锚点');
        const messages = this.normalize(await this.native('getMsgsIncludeSelf', [peer, anchor, count, !after]), peer, false, count);
        if (messages.some(item => after ? BigInt(item.seq) < sequence : BigInt(item.seq) > sequence)) fail('FORMAT', '原生消息分页方向不兼容');
        return messages;
      } },
    ]);
  }
  async history(peer, anchor, count) {
    return this.compatible('history', [
      { route: 'sdk', label: 'SDK getHistoryMessages', run: async () => this.normalize(await this.call('msg', 'getHistoryMessages', peer, anchor, count), peer, false, count) },
      { route: 'native', label: '原生 getMsgsIncludeSelf', run: async () => this.normalize(await this.native('getMsgsIncludeSelf', [peer, anchor || '0', count, true]), peer, false, count) },
    ]);
  }
}
function sequenceValue(value) {
  if (!/^\d{1,40}$/.test(String(value))) fail('INPUT', '消息序列号无效');
  return BigInt(value);
}
