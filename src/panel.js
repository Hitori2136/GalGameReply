import { element, button, icon } from './ui.js';
import { renderUsageCard } from './usage-card.js';

export const WARNING_LABELS = {
  'scan-limit': '已达消息扫描上限', 'style-scan-limit': '风格样本扫描已达上限', 'quote-unavailable': '部分引用未能读取',
  'style-unavailable': '风格样本暂不可用', 'images-unavailable': '部分图片未上传', 'context-trimmed': '较远上下文因预算省略', 'text-truncated': '长文本已截断',
};
function alignWithBubble(layout, bubble, row) {
  let frame = 0, alive = true;
  const align = () => {
    frame = 0;
    if (!alive || !layout.isConnected || !bubble?.isConnected) return;
    const target = bubble.getBoundingClientRect(), current = layout.getBoundingClientRect();
    if (!target.width) return;
    const css = getComputedStyle(layout), scale = current.width ? current.width / (parseFloat(css.width) || current.width) : 1;
    const offset = Math.round(((parseFloat(css.marginLeft) || 0) + (target.left - current.left) / scale) * 100) / 100;
    const available = Math.max(0, (document.documentElement.clientWidth - target.left - 16) / scale);
    const set = (name, value) => { if (layout.style.getPropertyValue(name) !== value) layout.style.setProperty(name, value); };
    set('--ggr-left-offset', offset + 'px'); set('--ggr-available-width', Math.floor(available) + 'px');
  };
  const schedule = () => { if (alive && !frame) frame = requestAnimationFrame(align); };
  const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
  for (const node of new Set([bubble, bubble?.parentElement, row, layout.parentElement, layout].filter(Boolean))) resize?.observe(node);
  const changes = new MutationObserver(records => { if (records.some(record => !layout.contains(record.target))) schedule(); });
  changes.observe(row, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
  window.addEventListener('resize', schedule);
  align();
  return () => { alive = false; cancelAnimationFrame(frame); resize?.disconnect(); changes.disconnect(); window.removeEventListener('resize', schedule); };
}
export class ReplyPanel {
  constructor({ onRefresh, onClose, onSelect }) {
    this.layout = element('div', 'ggr-reply-layout'); this.usageOpen = false; this.state = {};
    this.root = element('section', 'ggr-panel'); this.root.setAttribute('aria-label', 'Gal回复候选');
    this.usageCard = element('aside', 'ggr-usage-card'); this.usageCard.hidden = true; this.usageCard.setAttribute('aria-label', '本次生成用量'); this.usageCard.id = `ggr-usage-${crypto.randomUUID()}`;
    this.toggleUsage = () => { this.usageOpen = !this.usageOpen; this.usageCard.hidden = !this.usageOpen; this.usageButton.setAttribute('aria-expanded', String(this.usageOpen)); this.layout.dataset.usageOpen = String(this.usageOpen); renderUsageCard(this.usageCard, this.state, this.toggleUsage); };
    this.usageButton = button('ggr-usage-toggle', '查看本次用量', icon('usage'), this.toggleUsage); this.usageButton.setAttribute('aria-expanded', 'false'); this.usageButton.setAttribute('aria-controls', this.usageCard.id);
    this.close = button('ggr-close', '收起回复选项', icon('close'), onClose);
    this.choices = element('div', 'ggr-choices'); this.onSelect = onSelect;
    this.error = element('div', 'ggr-error'); this.error.hidden = true; this.error.setAttribute('role', 'alert');
    const footer = element('div', 'ggr-footer');
    this.refresh = button('ggr-refresh', '刷新三条回复，复用原始上下文', '', onRefresh);
    this.refresh.innerHTML = icon('refresh'); this.refreshLabel = element('span', '', '换一组'); this.refresh.append(this.refreshLabel);
    this.hint = element('input', 'ggr-hint'); this.hint.type = 'text'; this.hint.maxLength = 800; this.hint.autocomplete = 'off'; this.hint.placeholder = '给点建议，如：简短一点'; this.hint.setAttribute('aria-label', '本次生成的建议');
    this.hint.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); onRefresh(); } });
    footer.append(this.refresh, this.hint);
    this.status = element('div', 'ggr-status'); this.status.setAttribute('role', 'status'); this.status.setAttribute('aria-live', 'polite');
    this.root.append(this.usageButton, this.close, this.choices, this.error, footer, this.status); this.layout.append(this.root, this.usageCard);
    // Isolate editing/selection from QQ's message-level shortcuts and native menu handling.
    for (const name of ['click', 'dblclick', 'contextmenu', 'keydown']) this.layout.addEventListener(name, event => event.stopPropagation());
  }
  update(state) {
    this.state = state; renderUsageCard(this.usageCard, state, this.toggleUsage);
    this.root.setAttribute('aria-busy', String(state.busy));
    this.error.hidden = !state.error; this.error.textContent = state.error || '';
    this.choices.replaceChildren();
    if (state.options?.length) {
      for (const [index, option] of state.options.entries()) {
        const label = option.label || `选项 ${index + 1}`;
        const choice = element('button', `ggr-choice ggr-${option.style}`); choice.type = 'button'; choice.disabled = state.busy || state.choosing;
        const body = element('span', 'ggr-choice-body');
        body.append(element('span', 'ggr-choice-label', label), element('span', 'ggr-choice-text', option.text));
        const arrow = element('span', 'ggr-choice-arrow'); arrow.innerHTML = icon('arrow');
        choice.append(body, arrow); choice.title = `${option.intent} · 点击填入输入框`;
        choice.setAttribute('aria-label', `${label}：${option.text}`); choice.addEventListener('click', () => this.onSelect(option));
        this.choices.append(choice);
      }
    } else if (state.busy) {
      for (let index = 0; index < 3; index++) { const skeleton = element('div', 'ggr-skeleton'); skeleton.append(element('i'), element('i')); this.choices.append(skeleton); }
    } else if (!state.error) { this.choices.append(element('div', 'ggr-empty', '点击重试，生成三个回复选项')); }
    const stats = state.stats;
    this.status.classList.toggle('ggr-loading', state.busy);
    this.status.textContent = state.busy ? (stats ? '正在构思新的三个选项…' : '正在读取上下文并构思回复…')
      : state.selected ? '已填入输入框，由你决定何时发送'
      : state.error ? '可以稍后重试'
      : '选择一条，填入输入框';
    const warnings = (stats?.warnings || []).map(code => WARNING_LABELS[code]).filter(Boolean);
    this.status.title = [...(stats ? [`上下文 ${stats.messages} 条，语气样本 ${stats.styleSamples || 0} 条，图片 ${stats.images || 0} 张${stats.expanded ? '，已扩展' : ''}`] : []), ...warnings, '换一组会保留本次上下文；建议只用于本次生成。'].join('；');
    this.controls(state);
  }
  controls(state) {
    const remaining = Math.max(0, (state.nextAllowedAt || 0) - Date.now());
    this.refresh.disabled = state.busy || state.choosing || remaining > 0;
    this.refreshLabel.textContent = state.busy ? '生成中' : remaining > 0 ? `${Math.ceil(remaining / 1000)}s` : state.needsRebuild ? '重试' : state.error && !state.options?.length ? '重试' : '换一组';
    this.hint.disabled = Boolean(state.choosing);
  }
  mount(row) {
    this.detach();
    this.layout.style.removeProperty('--ggr-left-offset'); this.layout.style.removeProperty('--ggr-available-width');
    const candidate = row.contentEl, wrapper = candidate?.closest('.message-content__wrapper');
    const content = (wrapper && row.el.contains(wrapper) ? wrapper : null) || candidate?.querySelector('.message-content__wrapper') || row.el.querySelector('.message-content__wrapper') || candidate;
    // Put a block after the bubble, inside its message body; do not move Vue-owned nodes.
    if (!content || content === row.el) row.el.append(this.layout);
    else content.insertAdjacentElement('afterend', this.layout);
    if (content) this.stopAlign = alignWithBubble(this.layout, content, row.el);
  }
  detach() { this.stopAlign?.(); this.stopAlign = null; this.layout.remove(); }
  dispose() { this.detach(); }
}
