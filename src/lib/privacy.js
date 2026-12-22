import { isSelf, scalar, textOf, uniqueSorted } from './messages.js';
import { checkAbort } from './errors.js';

const replaceAll = (text, needle, value) => needle ? text.split(needle).join(value) : text;
export class PrivacyFilter {
  constructor(config, messages = [], account = {}) {
    this.enabled = config.privacy.redact; this.replacements = new Map(); this.participants = new Map();
    this.customWords = config.privacy.customWords.split(/\r?\n/).map(word => word.trim()).filter(Boolean).slice(0, 100);
    let next = 1;
    for (const message of messages) {
      const key = message.senderUid || message.senderUin || 'unknown';
      const alias = isSelf(message, account) ? '我' : this.participants.get(key) || `对方${next++}`;
      this.participants.set(key, alias);
      if (message.senderUid) this.replacements.set(message.senderUid, `[${alias}]`);
      if (message.senderUin && message.senderUin !== '0') this.replacements.set(message.senderUin, `[${alias}]`);
      if (message.senderName.length >= 2) this.replacements.set(message.senderName, `[${alias}]`);
    }
    this.replacements = [...this.replacements].sort((a, b) => b[0].length - a[0].length);
  }
  speaker(message) { return this.participants.get(message.senderUid || message.senderUin || 'unknown') || '未知成员'; }
  redact(value) {
    let text = scalar(value);
    if (!this.enabled) return text;
    for (const [original, alias] of this.replacements) text = replaceAll(text, original, alias);
    for (const word of this.customWords) text = replaceAll(text, word, '[已脱敏]');
    return text
      .replace(/\b(?:sk-[a-zA-Z0-9_-]{8,}|gh[pousr]_[a-zA-Z0-9]{10,})\b/g, '[密钥]')
      .replace(/\bBearer\s+[^\s"',;]+/gi, 'Bearer [密钥]')
      .replace(/((?:api[_-]?key|access[_-]?token|password|secret|密码|密钥)\s*[=:：]\s*)[^\s,，;；]+/gi, '$1[已脱敏]')
      .replace(/https?:\/\/[^\s<>"）)]+/gi, '[链接]')
      .replace(/(?:[A-Za-z]:[\\/]|\\\\)[^\s<>"|]+/g, '[本地路径]')
      .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[邮箱]')
      .replace(/\bu_[A-Za-z0-9_-]{5,}\b/g, '[用户标识]')
      .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[IP地址]')
      .replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g, '[手机号]')
      .replace(/(?<!\d)\d{17}[0-9Xx](?!\d)/g, '[证件号]')
      .replace(/(?<!\d)\d{6,}(?!\d)/g, '[数字标识]');
  }
}
function describe(message, privacy) {
  return message.segments.map(segment => {
    if (!segment || typeof segment !== 'object') return '[未知消息]';
    switch (segment.type) {
      case 'text': case 'markdown': return scalar(segment.text);
      case 'reply': return '';
      case 'at': return `[提及${privacy.participants.get(scalar(segment.uid || segment.uin)) || '成员'}]`;
      case 'atAll': return '[@全体成员]';
      case 'face': return `[表情：${scalar(segment.name || segment.id || '未知')}]`;
      case 'image': return `[${segment.subType === 1 ? '图片表情' : '图片'}${segment.summary ? `：${scalar(segment.summary)}` : ''}]`;
      case 'marketFace': return `[表情包${segment.summary ? `：${scalar(segment.summary)}` : ''}]`;
      case 'record': return '[语音，未转写]';
      case 'video': return '[视频，未识别]';
      case 'file': return '[文件，未读取正文]';
      case 'forward': return '[合并转发记录，未展开]';
      case 'json': case 'xml': return '[卡片，未读取正文]';
      case 'location': return '[位置消息，位置未上传]';
      case 'system': return '[系统提示]';
      default: return '[其他类型消息，未识别]';
    }
  }).join('') || '[消息正文不可用]';
}
export async function prepareSnapshot(built, config, account, mediaLoader, signal) {
  const privacy = new PrivacyFilter(config, [...built.messages, ...built.styles], account);
  const warnings = new Set(built.warnings), content = new Map();
  const perMessage = config.limits.maxMessageChars;
  for (const message of built.messages) {
    const text = privacy.redact(describe(message, privacy));
    if (text.length > perMessage) warnings.add('text-truncated');
    content.set(message.id, text.slice(0, perMessage) + (text.length > perMessage ? ' [正文已截断]' : ''));
  }
  const prioritized = [...built.messages].sort((a, b) => (a.id === built.target.id ? -1 : b.id === built.target.id ? 1 : Math.abs(a.time - built.target.time) - Math.abs(b.time - built.target.time)));
  const selected = []; let remaining = config.limits.maxContextChars;
  for (const message of prioritized) {
    const cost = content.get(message.id).length + 150;
    if (cost > remaining && selected.length) { warnings.add('context-trimmed'); continue; }
    selected.push(message); remaining -= cost;
  }
  const ordered = uniqueSorted(selected), ids = new Map(ordered.map((item, index) => [item.id, `m${index + 1}`]));
  const messages = ordered.map(item => ({
    id: ids.get(item.id), speaker: privacy.speaker(item), offset_seconds: item.time - built.target.time, content: content.get(item.id),
    quotes: (built.quoteLinks.get(item.id) || []).map(link => ids.has(link.id) ? { message: ids.get(link.id) } : { status: '引用正文不可用', summary: privacy.redact(link.summary || '').slice(0, 400) }),
  }));
  const styles = []; remaining = config.limits.maxStyleChars;
  for (const item of [...built.styles].reverse()) {
    const text = privacy.redact(textOf(item)).slice(0, Math.min(perMessage, remaining));
    if (!text) break;
    styles.unshift(text); remaining -= text.length;
  }
  const images = []; let imageCount = 0, totalBytes = 0, unavailable = 0;
  // Target attachments are considered first. The prompt still keeps chronological text order.
  for (const item of prioritized.filter(item => ids.has(item.id))) {
    const rich = item.segments.filter(segment => ['image', 'marketFace', 'face'].includes(segment?.type));
    for (const segment of rich) {
      checkAbort(signal); imageCount++;
      if (!config.privacy.uploadImages || images.length >= config.privacy.maxImages) { unavailable++; continue; }
      try {
        const image = await mediaLoader(item, segment, rich.length, config.privacy.maxTotalImageMB * 1024 * 1024 - totalBytes);
        checkAbort(signal);
        if (!image || !image.dataUrl || image.bytes + totalBytes > config.privacy.maxTotalImageMB * 1024 * 1024) { unavailable++; continue; }
        images.push({ message: ids.get(item.id), dataUrl: image.dataUrl }); totalBytes += image.bytes;
      } catch { checkAbort(signal); unavailable++; }
    }
  }
  if (unavailable && config.privacy.uploadImages) warnings.add('images-unavailable');
  return {
    redactText: privacy.redact.bind(privacy),
    payload: { chat_type: built.peer.chatType === 2 ? 'group' : 'private', target_message: ids.get(built.target.id), messages, tone_samples_only: styles,
      limitations: [...warnings], media: { enabled: config.privacy.uploadImages, found: imageCount, attached: images.length, unavailable, note: '未附加图像的图片/表情不能凭描述猜测内容；动画仅参考首帧。' } },
    images,
    stats: { messages: messages.length, styleSamples: styles.length, images: images.length, imageCount, expanded: built.expanded, scanned: built.scanned, styleScanned: built.styleScanned, readCalls: built.readCalls, warnings: [...warnings], builtAt: built.builtAt },
  };
}
