import { fail } from './errors.js';

export const MAX_CUSTOM_HEADERS = 20;
const protectedHeaders = new Set(['host', 'content-length', 'content-type', 'transfer-encoding', 'connection', 'keep-alive', 'upgrade', 'trailer', 'te', 'expect', 'accept-encoding']);

export function normalizeCustomHeaders(value) {
  if (!Array.isArray(value) || value.length > MAX_CUSTOM_HEADERS) fail('HEADERS', '自定义请求头最多 20 项，格式需为名称和值');
  const names = new Set(), headers = []; let size = 0;
  for (const row of value) {
    if (!row || typeof row !== 'object' || Array.isArray(row) || typeof row.name !== 'string' || typeof row.value !== 'string') fail('HEADERS', '自定义请求头格式无效');
    // Check controls before trimming so pasted CR/LF cannot turn into a valid header.
    if (/[\u0000-\u001f\u007f]/u.test(row.name) || /[^\t\u0020-\u007e\u0080-\u00ff]/u.test(row.value)) fail('HEADERS', '请求头不能包含换行、控制字符或不支持的字符');
    const name = row.name.trim(), text = row.value.trim(), lower = name.toLowerCase();
    if (!name && !text) continue;
    if (!name || name.length > 128 || /[^!#$%&'*+.^_`|~0-9a-z-]/i.test(name)) fail('HEADERS', '请求头名称需为有效的 HTTP 字段名');
    if (protectedHeaders.has(lower) || lower.startsWith('proxy-')) fail('HEADERS', '连接、代理、压缩和 JSON 格式相关请求头由插件管理');
    if (names.has(lower)) fail('HEADERS', '请求头名称不能重复（不区分大小写）');
    if (text.length > 4096) fail('HEADERS', '单个请求头的值最多 4096 字符');
    size += name.length + text.length;
    if (size > 16384) fail('HEADERS', '自定义请求头总长度最多 16384 字符');
    names.add(lower); headers.push({ name, value: text });
  }
  return headers;
}

export function withCustomHeaders(defaults, custom = []) {
  const headers = new Map(Object.entries(defaults).map(([name, value]) => [name.toLowerCase(), { name, value }]));
  for (const row of normalizeCustomHeaders(custom)) headers.set(row.name.toLowerCase(), row);
  return Object.fromEntries([...headers.values()].map(row => [row.name, row.value]));
}
