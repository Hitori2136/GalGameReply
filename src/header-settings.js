import { element } from './ui.js';
import { MAX_CUSTOM_HEADERS, normalizeCustomHeaders } from './lib/headers.js';

export function headerSettings(api, initial, components, onError) {
  let credential = initial || {}, entries = [], dirty = false, loaded = false, shown = false, loading = false, busy = false, alive = true;
  const root = element('div', 'ggr-header-settings'), rows = element('div', 'ggr-header-rows'), actions = element('div', 'ggr-settings-actions');
  const status = element('div', 'ggr-provider-note'), description = element('div', 'ggr-provider-note', '用于获取模型、测试和生成；同名项覆盖默认请求头。');
  root.setAttribute('aria-label', '自定义请求头设置');
  const makeButton = (text, label, onClick) => { const node = components.button(text, { onClick }); node.type = 'button'; node.setAttribute('aria-label', label); return node; };
  const add = makeButton('添加', '添加请求头', () => { if (busy || loading || entries.length >= MAX_CUSTOM_HEADERS) return; entries.push({ name: '', value: '' }); dirty = true; render(); rows.lastElementChild?.querySelector('input')?.focus(); });
  const edit = makeButton('编辑', '编辑已保存的请求头', async () => {
    if (busy || loading) return; loading = true; sync();
    try {
      const result = await api.call('revealCustomHeaders');
      if (!alive) return; entries = normalizeCustomHeaders(result.customHeaders); loaded = true; render();
    } catch (error) { if (alive) onError(error.message); } finally { loading = false; if (alive) sync(); }
  });
  const reveal = makeButton('显示值', '显示请求头值', () => {
    shown = !shown;
    for (const input of rows.querySelectorAll('.ggr-header-value')) input.type = shown ? 'text' : 'password';
    sync();
  });
  const clear = makeButton('清空', '清空自定义请求头', () => { entries = []; dirty = true; loaded = true; shown = false; render(); });
  actions.append(add, edit, reveal, clear); root.append(rows, actions, status, description);
  function sync() {
    const locked = !loaded && !dirty && Boolean(credential.configured || credential.unreadable);
    add.hidden = locked; edit.hidden = !locked; reveal.hidden = !entries.length; clear.hidden = !entries.length && !locked && !dirty;
    reveal.textContent = shown ? '隐藏值' : '显示值'; reveal.setAttribute('aria-label', shown ? '隐藏请求头值' : '显示请求头值');
    for (const node of root.querySelectorAll('input, button')) node.disabled = busy || loading;
    add.disabled = busy || loading || entries.length >= MAX_CUSTOM_HEADERS;
    status.textContent = loading ? '正在读取请求头…' : dirty ? '已修改，保存配置后生效'
      : credential.unreadable ? '已保存的请求头无法读取，可清空后重新填写'
      : credential.configured ? '已保存 ' + credential.count + ' 个请求头' + (credential.sessionOnly ? '，仅本次运行有效' : '') : '未添加自定义请求头';
  }
  function render() {
    rows.replaceChildren();
    entries.forEach((entry, index) => {
      const row = element('div', 'ggr-header-row');
      const name = element('input', 'clovernt-input ggr-provider-input ggr-header-name'), value = element('input', 'clovernt-input ggr-provider-input ggr-header-value');
      name.type = 'text'; name.value = entry.name; name.placeholder = '名称，如 X-Api-Key'; name.maxLength = 128;
      value.type = shown ? 'text' : 'password'; value.value = entry.value; value.placeholder = '值'; value.maxLength = 4096;
      for (const [control, label] of [[name, '名称'], [value, '值']]) { control.autocomplete = 'off'; control.spellcheck = false; control.setAttribute('aria-label', '请求头 ' + (index + 1) + ' ' + label); }
      name.addEventListener('input', () => { entry.name = name.value; dirty = true; sync(); });
      value.addEventListener('input', () => { entry.value = value.value; dirty = true; sync(); });
      const remove = makeButton('移除', '移除请求头 ' + (index + 1), () => { entries.splice(index, 1); dirty = true; render(); });
      row.append(name, value, remove); rows.append(row);
    });
    sync();
  }
  render();
  return {
    element: root,
    payload() { if (loading) throw new Error('正在读取请求头，请稍后操作'); return dirty ? { customHeaders: normalizeCustomHeaders(entries) } : {}; },
    saved(next) { credential = next || {}; entries = []; dirty = false; loaded = false; shown = false; render(); },
    setBusy(value) { busy = value; sync(); },
    dispose() { alive = false; for (const input of rows.querySelectorAll('input')) input.value = ''; entries = []; rows.replaceChildren(); },
  };
}
