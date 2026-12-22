import { fail } from './errors.js';

export const STYLE_IDS = ['natural', 'interactive', 'creative'];
export const REPLY_LENGTHS = {
  short: { label: '极简（5–15 字）', instruction: '每条尽量用一句很短的话表达，中文约 5–15 字；其他语言使用相当的信息量。' },
  balanced: { label: '适当（较为简短）', instruction: '每条以一句自然的简短回复为主，必要时两句短话，中文约 10–35 字；其他语言使用相当的信息量。' },
  detailed: { label: '较详细（35–80 字）', instruction: '每条可用两三句说明，中文约 35–80 字；其他语言使用相当的信息量，避免无依据地扩写。' },
};
export const PROTOCOLS = { openai: 'OpenAI 兼容', responses: 'OpenAI Responses', anthropic: 'Anthropic 兼容', gemini: 'Gemini 兼容' };
export const PROVIDER_URLS = { openai: 'https://api.openai.com/v1', responses: 'https://api.openai.com/v1', anthropic: 'https://api.anthropic.com/v1', gemini: 'https://generativelanguage.googleapis.com/v1beta' };
export const DEFAULT_CONFIG = {
  configVersion: 1,
  enabled: true,
  ai: { name: '自定义供应商', protocol: 'openai', baseUrl: 'https://api.openai.com/v1', model: '', modelList: '', temperature: 0.85, sendTemperature: true, maxTokens: 4096, timeoutSeconds: 60, jsonMode: true, tokenParameter: 'max_tokens' },
  contexts: {
    private: { before: 15, after: 15, senderBefore: 6, senderAfter: 6, windowMinutes: 120, expandedBefore: 45, expandedAfter: 45, expandedSenderBefore: 12, expandedSenderAfter: 12, expandedWindowMinutes: 360 },
    group: { before: 10, after: 10, senderBefore: 5, senderAfter: 5, windowMinutes: 60, expandedBefore: 30, expandedAfter: 30, expandedSenderBefore: 10, expandedSenderAfter: 10, expandedWindowMinutes: 180 },
  },
  expansionEnabled: true,
  learning: { enabled: false, privateCount: 20, groupCount: 12, days: 3 },
  styles: { natural: '自然地回应对方，直接表达理解或自己的态度。', interactive: '提出有依据的追问，或给出能继续交流的具体邀请。', creative: '从另一个合理角度回应，可以轻松或有趣，但不捏造经历、承诺或事实。' },
  styleNames: { natural: '常规', interactive: '互动', creative: '特殊' },
  reply: { stripTrailingPeriod: true, length: 'balanced' },
  privacy: { redact: true, customWords: '', uploadImages: false, maxImages: 4, maxImageMB: 2, maxTotalImageMB: 5 },
  limits: { maxScanMessages: 600, maxStyleScanMessages: 1000, maxQuotedMessages: 12, quoteDepth: 2, quoteMaxHours: 168, maxContextChars: 18000, maxStyleChars: 3000, maxMessageChars: 1800 },
  cache: { minutes: 15, maxEntries: 8 },
  cooldownSeconds: 3,
};
const clone = value => JSON.parse(JSON.stringify(value));
const isObject = value => value && typeof value === 'object' && !Array.isArray(value);
const ranges = {
  configVersion: [1, 1], 'ai.temperature': [0, 2, false], 'ai.maxTokens': [200, 32768], 'ai.timeoutSeconds': [10, 120],
  'learning.privateCount': [0, 100], 'learning.groupCount': [0, 100], 'learning.days': [1, 30],
  'privacy.maxImages': [1, 8], 'privacy.maxImageMB': [0.25, 8, false], 'privacy.maxTotalImageMB': [0.5, 16, false],
  'limits.maxScanMessages': [50, 2000], 'limits.maxStyleScanMessages': [50, 3000],
  'limits.maxQuotedMessages': [0, 40], 'limits.quoteDepth': [0, 4], 'limits.quoteMaxHours': [1, 720],
  'limits.maxContextChars': [2000, 64000], 'limits.maxStyleChars': [200, 12000], 'limits.maxMessageChars': [200, 8000],
  'cache.minutes': [1, 120], 'cache.maxEntries': [1, 16], 'cooldownSeconds': [1, 60, false],
};
for (const kind of ['private', 'group']) for (const field of Object.keys(DEFAULT_CONFIG.contexts[kind])) {
  ranges[`contexts.${kind}.${field}`] = field.includes('Minutes') ? [1, 1440] : [0, 100];
}
const stringLimits = { 'ai.name': 80, 'ai.protocol': 32, 'ai.baseUrl': 600, 'ai.model': 160, 'ai.modelList': 16000, 'ai.tokenParameter': 32, 'privacy.customWords': 4000, 'styles.natural': 1500, 'styles.interactive': 1500, 'styles.creative': 1500, 'styleNames.natural': 32, 'styleNames.interactive': 32, 'styleNames.creative': 32, 'reply.length': 24 };
function merge(base, patch, strict, prefix = '') {
  const result = clone(base);
  if (!isObject(patch)) { if (strict) fail('CONFIG', '设置格式无效'); return result; }
  for (const [key, value] of Object.entries(patch)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (!Object.hasOwn(base, key)) { if (strict) fail('CONFIG', '包含不支持的设置项'); continue; }
    if (isObject(base[key])) { result[key] = merge(base[key], value, strict, path); continue; }
    let valid = true, next = value;
    if (typeof base[key] === 'boolean') valid = typeof value === 'boolean';
    else if (typeof base[key] === 'number') {
      const [min, max, integer = true] = ranges[path];
      valid = typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max && (!integer || Number.isInteger(value));
    } else {
      valid = typeof value === 'string' && value.length <= stringLimits[path] && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(value);
      if (valid) next = value.trim();
    }
    if (!valid) { if (strict) fail('CONFIG', `设置 ${path} 的值无效`); continue; }
    result[key] = next;
  }
  return result;
}
export function validatedBaseUrl(baseUrl) {
  let url;
  try { url = new URL(baseUrl); } catch { fail('CONFIG', 'API 地址格式无效'); }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) || url.username || url.password || url.search || url.hash) {
    fail('CONFIG', 'API 地址需为 HTTPS；本机服务可使用 HTTP。地址不能包含密钥、查询参数或片段。');
  }
  url.pathname = url.pathname.replace(/\/+$/, '');
  return url;
}
export function providerBase(baseUrl, protocol = 'openai') {
  const url = validatedBaseUrl(baseUrl);
  url.pathname = url.pathname.replace(/\/(?:chat\/completions|responses|messages|models(?:\/[^/]+:generateContent)?)$/, '');
  if (!url.pathname || url.pathname === '/') url.pathname = protocol === 'gemini' ? '/v1beta' : '/v1';
  return url;
}
export function endpoint(baseUrl, protocol = 'openai', model = '') {
  const url = providerBase(baseUrl, protocol);
  url.pathname += protocol === 'responses' ? '/responses' : protocol === 'anthropic' ? '/messages' : protocol === 'gemini' ? `/models/${encodeURIComponent(model.replace(/^models\//, ''))}:generateContent` : '/chat/completions';
  return url.toString();
}
export function modelIds(value) {
  return [...new Set(String(value || '').split(/[,，\n]/u).map(item => item.trim()).filter(item => item && item.length <= 160 && !/[\u0000-\u001f\u007f]/u.test(item)))].slice(0, 100);
}
function finalize(config, strict) {
  try { validatedBaseUrl(config.ai.baseUrl); } catch (error) { if (strict) throw error; config.ai.baseUrl = DEFAULT_CONFIG.ai.baseUrl; }
  if (!Object.hasOwn(PROTOCOLS, config.ai.protocol)) { if (strict) fail('CONFIG', '接口类型无效'); config.ai.protocol = 'openai'; }
  if (!Object.hasOwn(REPLY_LENGTHS, config.reply.length)) { if (strict) fail('CONFIG', '回复长度选项无效'); config.reply.length = 'balanced'; }
  for (const id of STYLE_IDS) if (!config.styleNames[id] || /[\r\n]/u.test(config.styleNames[id])) { if (strict) fail('CONFIG', '选项名称不能为空或包含换行'); config.styleNames[id] = DEFAULT_CONFIG.styleNames[id]; }
  if (/[,，\r\n]/u.test(config.ai.model)) { if (strict) fail('CONFIG', '当前使用的模型需为单个模型 ID，请在模型列表中选择一个'); config.ai.model = modelIds(config.ai.model)[0] || ''; }
  if (config.ai.protocol === 'anthropic' && config.ai.sendTemperature && config.ai.temperature > 1) { if (strict) fail('CONFIG', 'Anthropic 的温度范围是 0–1，也可以关闭温度参数'); config.ai.temperature = 1; }
  if (!['max_tokens', 'max_completion_tokens'].includes(config.ai.tokenParameter)) {
    if (strict) fail('CONFIG', '输出 Token 参数无效');
    config.ai.tokenParameter = 'max_tokens';
  }
  for (const scope of Object.values(config.contexts)) {
    for (const [extra, basic] of [['expandedBefore', 'before'], ['expandedAfter', 'after'], ['expandedSenderBefore', 'senderBefore'], ['expandedSenderAfter', 'senderAfter'], ['expandedWindowMinutes', 'windowMinutes']]) {
      scope[extra] = Math.max(scope[extra], scope[basic]);
    }
  }
  return config;
}
export const normalizeConfig = value => finalize(merge(DEFAULT_CONFIG, value || {}, false), false);
// Upgrade only the legacy default once. Explicit limits saved after this upgrade stay intact.
export function migrateConfig(value) {
  const config = normalizeConfig(value);
  if (value?.configVersion == null && value?.ai?.maxTokens === 800) config.ai.maxTokens = DEFAULT_CONFIG.ai.maxTokens;
  return config;
}
export const patchConfig = (current, patch) => finalize(merge(normalizeConfig(current), patch, true), true);
export const contextPolicy = (config, peer, expanded = false) => {
  const scope = config.contexts[peer.chatType === 2 ? 'group' : 'private'];
  return expanded ? { before: scope.expandedBefore, after: scope.expandedAfter, senderBefore: scope.expandedSenderBefore, senderAfter: scope.expandedSenderAfter, windowMinutes: scope.expandedWindowMinutes } : { ...scope };
};
