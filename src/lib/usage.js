const count = value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
const plus = (base, ...optional) => base == null ? null : base + optional.reduce((sum, value) => sum + (value ?? 0), 0);

export function normalizeUsage(raw, protocol = 'openai') {
  let input = null, output = null, total = null, cached = null, cacheWrite = null, reasoning = null;
  const usage = protocol === 'gemini' ? raw?.usageMetadata : raw?.usage;
  if (usage && typeof usage === 'object') {
    if (protocol === 'anthropic') {
      cached = count(usage.cache_read_input_tokens); cacheWrite = count(usage.cache_creation_input_tokens);
      input = plus(count(usage.input_tokens), cached, cacheWrite); output = count(usage.output_tokens);
    } else if (protocol === 'gemini') {
      input = count(usage.promptTokenCount); reasoning = count(usage.thoughtsTokenCount);
      output = plus(count(usage.candidatesTokenCount), reasoning); total = count(usage.totalTokenCount); cached = count(usage.cachedContentTokenCount);
    } else if (protocol === 'responses') {
      input = count(usage.input_tokens); output = count(usage.output_tokens); total = count(usage.total_tokens);
      cached = count(usage.input_tokens_details?.cached_tokens); reasoning = count(usage.output_tokens_details?.reasoning_tokens);
    } else {
      input = count(usage.prompt_tokens); output = count(usage.completion_tokens); total = count(usage.total_tokens);
      cached = count(usage.prompt_tokens_details?.cached_tokens); reasoning = count(usage.completion_tokens_details?.reasoning_tokens);
    }
  }
  if (total == null && input != null && output != null) total = input + output;
  return { available: [input, output, total].some(value => value != null), inputTokens: input, outputTokens: output, totalTokens: total, cachedInputTokens: cached, cacheWriteTokens: cacheWrite, reasoningTokens: reasoning };
}
export function responseModel(raw, fallback) {
  const model = raw?.model || raw?.modelVersion;
  return typeof model === 'string' && model.length <= 160 ? model : fallback;
}
