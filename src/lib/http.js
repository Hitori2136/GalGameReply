import { request as requestHttps } from 'node:https';
import { request as requestHttp } from 'node:http';
import { Buffer } from 'node:buffer';
import { setTimeout, clearTimeout } from 'node:timers';
import { PluginError, checkAbort } from './errors.js';
import { providerHeaders } from './providers.js';

export function postCompletion(urlString, apiKey, body, signal, timeoutMs, options = {}) {
  return requestJson(urlString, { method: 'POST', body, signal, timeoutMs, headers: providerHeaders(options.protocol || 'openai', apiKey, options.customHeaders || []) });
}
export function requestJson(urlString, { method = 'GET', body, signal, timeoutMs = 30000, headers = {} } = {}) {
  checkAbort(signal);
  const url = new URL(urlString), bytes = body == null ? null : Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    let completed = false, timer;
    const finish = (fn, value) => {
      if (completed) return; completed = true; clearTimeout(timer); signal?.removeEventListener('abort', cancel); fn(value);
    };
    const request = (url.protocol === 'https:' ? requestHttps : requestHttp)(url, {
      method, headers: { Accept: 'application/json', ...(bytes ? { 'Content-Type': 'application/json', 'Content-Length': bytes.length } : {}), ...headers },
    }, response => {
      const status = response.statusCode || 0;
      if (status < 200 || status >= 300) {
        // Do not follow redirects or include provider response bodies in errors/logs.
        const retry = Number(response.headers['retry-after']);
        const delay = Number.isFinite(retry) ? Math.min(Math.max(0, retry * 1000), 300000) : 0;
        const error = status === 401 || status === 403 ? new PluginError('AUTH', 'AI 鉴权失败，请检查 API 密钥和模型权限')
          : status === 429 ? new PluginError('RATE_LIMIT', 'AI 服务限流或额度不足，请稍后重试', delay)
          : new PluginError('HTTP', `AI 服务返回 HTTP ${status}，请检查 API 地址、模型和参数配置`);
        finish(reject, error); response.destroy(); return;
      }
      const chunks = []; let size = 0;
      response.on('data', chunk => {
        size += chunk.length;
        if (size > 2 * 1024 * 1024) { finish(reject, new PluginError('SIZE', 'AI 返回内容过大，请更换模型或减小输出上限')); response.destroy(); }
        else chunks.push(chunk);
      });
      response.on('end', () => {
        if (completed) return;
        try { finish(resolve, JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch { finish(reject, new PluginError('FORMAT', 'AI 服务返回了无效 JSON，请检查地址与所选接口类型')); }
      });
      response.on('error', () => finish(reject, new PluginError('NETWORK', 'AI 响应中断，请重试')));
      response.on('aborted', () => finish(reject, new PluginError('NETWORK', 'AI 响应中断，请重试')));
    });
    const cancel = () => { finish(reject, new PluginError('CANCELLED', '本次操作已取消')); request.destroy(); };
    signal?.addEventListener('abort', cancel, { once: true });
    timer = setTimeout(() => { finish(reject, new PluginError('TIMEOUT', 'AI 请求超时，请稍后重试或调整超时时间')); request.destroy(); }, timeoutMs);
    timer.unref?.();
    request.on('error', () => finish(reject, new PluginError('NETWORK', '无法连接 AI 服务，请检查地址、网络和代理设置')));
    request.end(bytes);
    if (signal?.aborted) cancel();
  });
}
