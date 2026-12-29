import { endpoint, providerBase, PROTOCOLS } from './config.js';
import { fail } from './errors.js';
import { withCustomHeaders } from './headers.js';

export function providerHeaders(protocol, key, custom = []) {
  const defaults = protocol === 'anthropic' ? { 'anthropic-version': '2023-06-01', ...(key ? { 'x-api-key': key } : {}) }
    : protocol === 'gemini' ? (key ? { 'x-goog-api-key': key } : {}) : (key ? { Authorization: `Bearer ${key}` } : {});
  return withCustomHeaders(defaults, custom);
}
function dataImage(value) {
  const match = /^data:(image\/(?:jpeg|png|gif|webp));base64,([a-zA-Z0-9+/=]+)$/.exec(value || '');
  if (!match) fail('IMAGE', '图片数据格式无效');
  return { mime: match[1], data: match[2] };
}
function contentParts(messages) {
  return messages.filter(item => item.role !== 'system').flatMap(item => typeof item.content === 'string' ? [{ type: 'text', text: item.content }] : item.content);
}
export function adaptRequest(chat, ai) {
  const protocol = ai.protocol || 'openai', system = chat.messages.filter(item => item.role === 'system').map(item => item.content).join('\n');
  const parts = contentParts(chat.messages);
  const max = chat.max_tokens ?? chat.max_completion_tokens ?? ai.maxTokens;
  const temperature = ai.sendTemperature === false ? {} : { temperature: chat.temperature ?? ai.temperature };
  let body;
  if (protocol === 'responses') {
    body = { model: chat.model, instructions: system, input: [{ role: 'user', content: parts.map(part => part.type === 'text' ? { type: 'input_text', text: part.text } : { type: 'input_image', image_url: part.image_url.url, detail: part.image_url.detail || 'low' }) }], max_output_tokens: max, ...temperature, stream: false, store: false };
    if (chat.response_format) body.text = { format: { type: 'json_object' } };
  } else if (protocol === 'anthropic') {
    body = { model: chat.model, system, messages: [{ role: 'user', content: parts.map(part => {
      if (part.type === 'text') return { type: 'text', text: part.text };
      const image = dataImage(part.image_url.url); return { type: 'image', source: { type: 'base64', media_type: image.mime, data: image.data } };
    }) }], max_tokens: max, ...temperature, stream: false };
  } else if (protocol === 'gemini') {
    body = { systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: parts.map(part => {
      if (part.type === 'text') return { text: part.text };
      const image = dataImage(part.image_url.url); return { inlineData: { mimeType: image.mime, data: image.data } };
    }) }], generationConfig: { maxOutputTokens: max, ...temperature, ...(chat.response_format ? { responseMimeType: 'application/json' } : {}) } };
  } else { body = { ...chat }; if (ai.sendTemperature === false) delete body.temperature; }
  return { url: endpoint(ai.baseUrl, protocol, chat.model), body, options: { protocol } };
}
export function modelsUrl(ai) {
  const url = providerBase(ai.baseUrl, ai.protocol); url.pathname += '/models';
  if (ai.protocol === 'gemini') url.searchParams.set('pageSize', '1000');
  if (ai.protocol === 'anthropic') url.searchParams.set('limit', '1000');
  return url.toString();
}
export function parseModels(result, protocol) {
  const list = protocol === 'gemini' ? result?.models : result?.data;
  if (!Array.isArray(list)) fail('MODELS', '服务未返回可识别的模型列表，可直接手动填写模型 ID');
  const models = []; const seen = new Set();
  for (const item of list.slice(0, 2000)) {
    if (protocol === 'gemini' && Array.isArray(item?.supportedGenerationMethods) && !item.supportedGenerationMethods.includes('generateContent')) continue;
    const id = protocol === 'gemini' ? item?.name?.replace(/^models\//, '') : item?.id;
    if (typeof id !== 'string' || !id.trim() || id.length > 160 || /[\u0000-\u001f\u007f]/u.test(id) || seen.has(id)) continue;
    seen.add(id); models.push(id); if (models.length >= 1000) break;
  }
  if (!models.length) fail('MODELS', '服务没有返回可用模型，可直接手动填写模型 ID');
  return models.sort((a, b) => a.localeCompare(b));
}
export function completionResponse(raw, protocol = 'openai') {
  if (protocol === 'openai') return raw;
  let content = '', refusal = false, length = false;
  if (protocol === 'responses') {
    if (raw?.status === 'failed' || raw?.error) fail('PROVIDER', '模型服务处理请求失败，请检查模型与参数');
    content = Array.isArray(raw?.output) ? raw.output.filter(item => item?.type === 'message').flatMap(item => item.content || []).filter(part => part?.type === 'output_text').map(part => part.text || '').join('') : String(raw?.output_text || '');
    refusal = raw?.output?.some(item => item?.content?.some(part => part?.type === 'refusal'));
    length = raw?.status === 'incomplete' && raw?.incomplete_details?.reason === 'max_output_tokens';
  } else if (protocol === 'anthropic') {
    content = Array.isArray(raw?.content) ? raw.content.filter(part => part?.type === 'text').map(part => part.text || '').join('') : '';
    length = raw?.stop_reason === 'max_tokens'; refusal = raw?.stop_reason === 'refusal';
  } else if (protocol === 'gemini') {
    const candidate = raw?.candidates?.[0];
    content = candidate?.content?.parts?.filter(part => typeof part?.text === 'string' && !part.thought).map(part => part.text).join('') || '';
    length = candidate?.finishReason === 'MAX_TOKENS';
    refusal = Boolean(raw?.promptFeedback?.blockReason || ['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT'].includes(candidate?.finishReason));
  }
  return { choices: [{ finish_reason: length ? 'length' : 'stop', message: { content, ...(refusal ? { refusal: 'refused' } : {}) } }] };
}
export const protocolLabel = protocol => PROTOCOLS[protocol] || PROTOCOLS.openai;
