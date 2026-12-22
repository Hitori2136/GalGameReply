import { element, button, icon } from './ui.js';
import { protocolLabel } from './lib/providers.js';

const amount = value => value == null ? '未提供' : value.toLocaleString('zh-CN');
export function renderUsageCard(card, state, onClose) {
  const header = element('div', 'ggr-usage-header');
  header.append(element('span', '', '本次用量'), button('ggr-usage-close', '关闭用量卡片', icon('close'), onClose));
  card.replaceChildren(header);
  if (state.busy) { card.append(element('p', 'ggr-usage-note', '正在生成，完成后更新本次请求用量。')); return; }
  const usage = state.usage;
  if (!usage) { card.append(element('p', 'ggr-usage-note', '暂无请求用量。生成回复后可在这里查看。')); return; }
  if (state.cached) card.append(element('p', 'ggr-usage-notice', '已复用本地候选，本次未调用 AI。以下为原请求用量。'));
  else if (state.noNewRequest) card.append(element('p', 'ggr-usage-notice', '本次操作未发起新的 AI 请求，以下为上次请求用量。'));
  else if (usage.status === 'failed') card.append(element('p', 'ggr-usage-notice', '本次请求未成功生成候选；服务返回的用量仍记录在这里。'));
  const total = element('div', 'ggr-usage-total'); total.append(element('strong', '', amount(usage.totalTokens)), element('span', '', '总 Token')); card.append(total);
  const tokens = element('dl', 'ggr-usage-rows');
  const add = (list, label, value) => { const row = element('div'); row.append(element('dt', '', label), element('dd', '', value)); list.append(row); };
  add(tokens, '输入', amount(usage.inputTokens)); add(tokens, '输出', amount(usage.outputTokens));
  if (usage.cachedInputTokens != null) add(tokens, '其中缓存命中', amount(usage.cachedInputTokens));
  if (usage.cacheWriteTokens != null) add(tokens, '其中缓存写入', amount(usage.cacheWriteTokens));
  if (usage.reasoningTokens != null) add(tokens, '其中推理', amount(usage.reasoningTokens));
  card.append(tokens);
  if (!usage.available) card.append(element('p', 'ggr-usage-note', '服务未返回 Token 用量。'));
  const meta = element('dl', 'ggr-usage-rows ggr-usage-meta');
  add(meta, '模型', usage.model || '未提供'); add(meta, '接口', protocolLabel(usage.protocol));
  add(meta, '请求耗时', `${(usage.durationMs / 1000).toFixed(2)} 秒`); add(meta, '生成轮次', `第 ${usage.generation} 次`); card.append(meta);
  if (state.stats) card.append(element('p', 'ggr-usage-note', `上下文 ${state.stats.messages} 条 · 语气样本 ${state.stats.styleSamples || 0} 条 · 图片 ${state.stats.images || 0} 张`));
  card.append(element('p', 'ggr-usage-note', 'Token 按服务返回值展示；缓存属于输入，推理属于输出。'));
}
