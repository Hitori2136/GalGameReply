import { patchConfig } from './config.js';
import { adaptRequest, completionResponse, modelsUrl, parseModels, providerHeaders } from './providers.js';
import { normalizeUsage, responseModel } from './usage.js';
import { cleanApiKey } from './secrets.js';
import { normalizeCustomHeaders } from './headers.js';
import { checkAbort, fail } from './errors.js';
import { postCompletion, requestJson } from './http.js';

function hasModelResponse(raw, protocol) {
  if (!raw || typeof raw !== 'object' || raw.error) return false;
  if (protocol === 'responses') return Array.isArray(raw.output) || typeof raw.output_text === 'string';
  if (protocol === 'anthropic') return Array.isArray(raw.content);
  if (protocol === 'gemini') return Array.isArray(raw.candidates?.[0]?.content?.parts);
  const message = raw.choices?.[0]?.message;
  return Boolean(message && typeof message === 'object' && !Array.isArray(message));
}

export class ProviderTools {
  constructor({ getConfig, getSecret, getHeaders = () => [], request = requestJson, complete = postCompletion, now = Date.now }) {
    Object.assign(this, { getConfig, getSecret, getHeaders, request, complete, now }); this.active = null; this.disposed = false;
  }
  candidate(input) {
    if (!input || typeof input !== 'object' || !input.ai || typeof input.ai !== 'object') fail('INPUT', 'AI 服务设置格式无效');
    const config = patchConfig(this.getConfig(), { ai: input.ai });
    const apiKey = Object.hasOwn(input, 'apiKey') ? cleanApiKey(input.apiKey) : this.getSecret();
    const customHeaders = normalizeCustomHeaders(Object.hasOwn(input, 'customHeaders') ? input.customHeaders : this.getHeaders());
    return { config, apiKey, customHeaders };
  }
  async run(kind, input) {
    if (this.disposed) fail('CANCELLED', '插件已卸载');
    if (this.active) fail('BUSY', '正在访问模型服务，请等待当前操作完成');
    if (!['models', 'test'].includes(kind) || typeof input?.requestId !== 'string' || !/^[a-zA-Z0-9_-]{8,80}$/.test(input.requestId)) fail('INPUT', '服务请求参数无效');
    const { config, apiKey, customHeaders } = this.candidate(input), ai = config.ai;
    if (kind === 'test' && !ai.model) fail('CONFIG', '请先填写或选择一个要测试的模型');
    const operation = { id: input.requestId, controller: new AbortController() }; this.active = operation;
    const signal = operation.controller.signal, start = this.now();
    try {
      if (kind === 'models') {
        const result = await this.request(modelsUrl(ai), { method: 'GET', headers: providerHeaders(ai.protocol, apiKey, customHeaders), signal, timeoutMs: 20000 });
        checkAbort(signal); return { ok: true, models: parseModels(result, ai.protocol) };
      }
      // A fixed text probe never reads QQ context or exceeds the configured output limit.
      const probeTokens = Math.min(ai.maxTokens, 1024);
      const plan = adaptRequest({ model: ai.model, messages: [{ role: 'system', content: 'This is a connection test. Reply only with OK.' }, { role: 'user', content: 'Reply OK.' }], [ai.tokenParameter]: probeTokens, stream: false, ...(ai.sendTemperature ? { temperature: ai.temperature } : {}) }, ai);
      const raw = await this.complete(plan.url, apiKey, plan.body, signal, ai.timeoutSeconds * 1000, { ...plan.options, customHeaders });
      checkAbort(signal);
      const response = completionResponse(raw, ai.protocol), choice = response?.choices?.[0];
      const content = choice?.message?.content;
      const text = typeof content === 'string' ? content : Array.isArray(content) ? content.filter(item => item?.type === 'text').map(item => item.text || '').join('') : '';
      if (choice?.message?.refusal || choice?.finish_reason === 'content_filter') fail('TEST', '模型拒绝了测试请求，请检查模型和参数');
      if (!hasModelResponse(raw, ai.protocol) || !choice) fail('TEST', '模型服务未返回可识别的模型响应，请检查地址和接口类型');
      const textAvailable = Boolean(text.trim()), truncated = choice.finish_reason === 'length';
      if (!textAvailable && !truncated) fail('TEST', '模型已响应但没有返回测试文本，请检查模型和参数');
      return { ok: true, model: responseModel(raw, ai.model), durationMs: Math.max(0, this.now() - start), textAvailable, truncated, usage: normalizeUsage(raw, ai.protocol) };
    } finally { if (this.active === operation) this.active = null; }
  }
  cancel(id) { if (this.active && (id == null || id === this.active.id)) this.active.controller.abort(); }
  dispose() { this.disposed = true; this.cancel(); }
}
