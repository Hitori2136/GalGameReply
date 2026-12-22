// Only touch a single sentence-ending period. Internal punctuation, ellipses,
// decimal values, abbreviations and quoted/code endings keep their original form.
export function formatReply(value, preferences) {
  const text = value.trim();
  if (!preferences.stripTrailingPeriod || text.length < 2) return text;
  if (text.endsWith('。') || text.endsWith('．')) {
    if (/[。．]$/u.test(text.at(-2))) return text;
    return text.slice(0, -1).trimEnd() || text;
  }
  if (!text.endsWith('.') || text.endsWith('..')) return text;
  if (/(?:\b[A-Za-z]\.){2,}$/u.test(text) || /\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc)\.$/iu.test(text)) return text;
  if (/(?:https?:\/\/|www\.)\S+\.$/iu.test(text) || /^\d+\.$/u.test(text)) return text;
  return text.slice(0, -1).trimEnd() || text;
}
