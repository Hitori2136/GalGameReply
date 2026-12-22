export class PluginError extends Error {
  constructor(code, message, retryAfterMs = 0) {
    super(message); this.name = 'PluginError'; this.code = code; this.retryAfterMs = retryAfterMs;
  }
}
export const fail = (code, message, delay = 0) => { throw new PluginError(code, message, delay); };
export function publicError(error) {
  // Provider / NT errors can echo chat content, URLs or credentials. Never forward them.
  return error instanceof PluginError
    ? { code: error.code, message: error.message, retryAfterMs: error.retryAfterMs || 0 }
    : { code: 'INTERNAL', message: '操作失败，请稍后重试。若持续出现，请检查框架版本与模型配置。', retryAfterMs: 0 };
}
export function checkAbort(signal) {
  if (signal?.aborted) fail('CANCELLED', '本次操作已取消');
}
