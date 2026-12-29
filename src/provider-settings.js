import { PROTOCOLS, PROVIDER_URLS, endpoint, modelIds } from './lib/config.js';
import { element } from './ui.js';
import { headerSettings } from './header-settings.js';

export function providerSettings(api, initial, onSaved, getConfig, components) {
  let ai = { ...initial.config.ai }, credential = initial.credential, alive = true, busy = false, requestId = null, remoteModels = [], keyMode = 'empty', keyRevision = 0, revealing = false;
  const root = components.group('添加供应商', []); root.classList.add('ggr-provider-section'); root.setAttribute('aria-label', 'AI 服务配置');
  const card = root.querySelector('.clovernt-card'); card.classList.add('ggr-provider-card');
  const button = (className, title, unused, onClick) => { const node = components.button(title, { variant: className.includes('ggr-provider-save') ? 'primary' : 'secondary', onClick }); node.classList.add(...className.split(' ')); node.setAttribute('aria-label', title); return node; };
  const form = element('div', 'ggr-provider-form'); card.append(form);
  const controls = [], tabs = [];
  const input = (label, value, placeholder) => {
    const node = element('input', 'clovernt-input ggr-provider-input'); node.value = value; node.placeholder = placeholder; node.autocomplete = 'off'; node.setAttribute('aria-label', label); controls.push(node); return node;
  };
  const field = (label, control) => { const row = element('div', 'ggr-provider-row'), title = element('div', 'ggr-provider-label', label), body = element('div', 'ggr-provider-field'); body.append(control); row.append(title, body); form.append(row); return body; };
  const name = input('供应商名称', ai.name, '例如 My Relay'); name.maxLength = 80; field('名称', name);
  const addressGroup = element('div', 'ggr-provider-address');
  const protocols = element('div', 'ggr-protocols'); protocols.setAttribute('role', 'tablist'); protocols.setAttribute('aria-label', 'API 接口类型');
  const address = input('API 地址', ai.baseUrl, 'https://…/v1'); address.maxLength = 600;
  const endpointHint = element('div', 'ggr-provider-note');
  const refreshAddress = () => {
    for (const tab of tabs) tab.setAttribute('aria-selected', String(tab.dataset.protocol === ai.protocol));
    try { endpointHint.textContent = `请求地址：${endpoint(address.value, ai.protocol, ai.model || 'MODEL_ID')}`; }
    catch { endpointHint.textContent = '填写 HTTPS 服务基址；本机服务支持 HTTP。'; }
  };
  for (const [value, label] of Object.entries(PROTOCOLS)) {
    const tab = button('ggr-protocol', label, '', () => {
      if (busy) return;
      if (Object.values(PROVIDER_URLS).includes(address.value.trim())) address.value = PROVIDER_URLS[value];
      ai.protocol = value; refreshAddress(); feedback.textContent = '';
    });
    tab.textContent = label; tab.dataset.protocol = value; tab.setAttribute('role', 'tab'); tabs.push(tab); controls.push(tab); protocols.append(tab);
  }
  addressGroup.append(protocols, address, endpointHint); field('Base URL', addressGroup);
  const secretGroup = element('div', 'ggr-provider-secret'), secretLine = element('div', 'ggr-provider-inline');
  const key = input('API 密钥', '', '粘贴 API 密钥'); key.type = 'password'; key.maxLength = 4096; key.spellcheck = false;
  function concealKey() {
    key.type = 'password'; if (keyMode === 'stored') { key.value = ''; keyMode = 'empty'; }
    reveal.textContent = '显示'; reveal.setAttribute('aria-label', '显示 API 密钥'); reveal.disabled = busy || revealing;
  }
  function showKey() { key.type = 'text'; reveal.textContent = '隐藏'; reveal.setAttribute('aria-label', '隐藏 API 密钥'); }
  key.addEventListener('input', () => { keyRevision++; keyMode = key.value ? 'draft' : 'empty'; });
  const reveal = button('ggr-provider-link', '显示 API 密钥', '', async () => {
    if (key.type === 'text') { concealKey(); return; }
    if (busy || revealing) return;
    if (keyMode === 'draft' || !credential.configured) { showKey(); return; }
    const revision = keyRevision; revealing = true; reveal.disabled = true;
    try {
      const result = await api.call('revealApiKey');
      if (!alive || revision !== keyRevision || keyMode === 'draft') return;
      if (!result.apiKey) { showFeedback('当前密钥无法读取，请重新输入', true); return; }
      key.value = result.apiKey; keyMode = 'stored'; showKey();
    } catch (error) { if (alive) showFeedback(error.message, true); }
    finally { revealing = false; if (alive) reveal.disabled = busy && key.type === 'password'; }
  }); reveal.textContent = '显示';
  const updateCredential = () => {
    key.placeholder = credential.configured ? '••••••••••••••••' : '粘贴 API 密钥';
  };
  const clearKey = button('ggr-provider-link', '清除已保存的 API 密钥', '', async () => {
    if (busy) return; setBusy(true);
    try { const result = await api.call('setApiKey', ''); credential = result.credential; if (alive) { keyRevision++; keyMode = 'empty'; key.value = ''; concealKey(); updateCredential(); showFeedback('密钥已清除'); } }
    catch (error) { if (alive) showFeedback(error.message, true); } finally { if (alive) setBusy(false); }
  }); clearKey.textContent = '清除密钥'; controls.push(clearKey);
  secretLine.append(key, reveal, clearKey); secretGroup.append(secretLine); field('API 密钥', secretGroup); updateCredential();
  const headers = headerSettings(api, initial.headerCredential, components, message => showFeedback(message, true));
  field('自定义请求头', headers.element);
  const modelGroup = element('div', 'ggr-provider-model-group'), modelLine = element('div', 'ggr-provider-inline');
  const models = input('模型名称', ai.modelList || ai.model, '模型 ID，多个用逗号分隔'); models.maxLength = 16000;
  const modelChoice = element('select', 'clovernt-input ggr-provider-input'); modelChoice.setAttribute('aria-label', '当前使用的模型'); controls.push(modelChoice);
  const choiceLine = element('div', 'ggr-provider-model-choice'); choiceLine.append(element('span', 'ggr-provider-note', '本次使用'), modelChoice);
  function refreshModels() {
    const ids = modelIds(models.value), available = [...new Set([...ids, ...remoteModels])];
    if (ids.length && !ids.includes(ai.model)) ai.model = ids[0];
    if (!ids.length && !remoteModels.includes(ai.model)) ai.model = '';
    modelChoice.replaceChildren();
    if (!ai.model) { const option = element('option', '', '选择一个模型'); option.value = ''; modelChoice.append(option); }
    for (const id of available) { const option = element('option', '', id); option.value = id; modelChoice.append(option); }
    modelChoice.value = ai.model; choiceLine.hidden = available.length < 2 && !remoteModels.length; refreshAddress();
  }
  modelChoice.addEventListener('change', () => {
    ai.model = modelChoice.value; const ids = modelIds(models.value);
    if (!ids.includes(ai.model)) models.value = ids.length > 1 ? [...ids, ai.model].slice(0, 100).join(', ') : ai.model;
    refreshAddress();
  });
  models.addEventListener('input', refreshModels); address.addEventListener('input', refreshAddress);
  const feedback = element('div', 'ggr-provider-feedback'); feedback.setAttribute('role', 'status'); feedback.setAttribute('aria-live', 'polite');
  function showFeedback(text, failed = false) { feedback.textContent = text; feedback.dataset.state = failed ? 'error' : 'success'; }
  function setBusy(value) { busy = value; for (const control of controls) control.disabled = value; headers.setBusy(value); reveal.disabled = revealing || (value && key.type === 'password'); root.setAttribute('aria-busy', String(value)); }
  function payload() {
    refreshModels();
    const candidate = { ...getConfig().ai, name: name.value.trim(), protocol: ai.protocol, baseUrl: address.value.trim(), model: ai.model, modelList: modelIds(models.value).join(', ') };
    return { ai: candidate, ...(keyMode === 'draft' && key.value.trim() ? { apiKey: key.value } : {}), ...headers.payload() };
  }
  async function probe(kind) {
    if (busy || !alive) return;
    let candidate; try { candidate = payload(); } catch (error) { showFeedback(error.message, true); return; }
    requestId = crypto.randomUUID(); setBusy(true);
    feedback.dataset.state = ''; feedback.textContent = kind === 'models' ? '正在获取模型…' : '正在测试模型…';
    try {
      const result = await api.call(kind === 'models' ? 'listModels' : 'testModel', { ...candidate, requestId });
      if (!alive) return;
      if (kind === 'models') { remoteModels = result.models; refreshModels(); showFeedback(`已获取 ${remoteModels.length} 个模型，请选择要使用的模型。`); }
      else {
        const amount = result.usage?.totalTokens;
        const responseLabel = result.truncated ? '模型已响应 · 测试输出达到上限，尚未验证完整文本' : '模型连接成功';
        showFeedback(`${responseLabel} · ${(result.durationMs / 1000).toFixed(2)} 秒${amount == null ? ' · 服务未返回 Token 用量' : ` · ${amount.toLocaleString()} Token`}`);
      }
    } catch (error) { if (alive) showFeedback(error.message, true); } finally { requestId = null; if (alive) setBusy(false); }
  }
  const fetchModels = button('ggr-provider-button', '获取模型', '', () => void probe('models')); fetchModels.textContent = '获取模型';
  const testModel = button('ggr-provider-button', '测试模型', '', () => void probe('test')); testModel.textContent = '测试模型'; controls.push(fetchModels, testModel);
  modelLine.append(models, fetchModels, testModel);
  modelGroup.append(modelLine, choiceLine); field('模型', modelGroup);
  const footer = element('div', 'ggr-provider-bottom');
  const save = button('ggr-provider-button ggr-provider-save', '保存 AI 服务配置', '', async () => {
    if (busy) return; let candidate; try { candidate = payload(); } catch (error) { showFeedback(error.message, true); return; }
    setBusy(true); feedback.textContent = '正在保存…';
    try {
      const result = await api.call('saveProvider', candidate);
      if (!alive) return; ai = { ...result.config.ai }; credential = result.credential; headers.saved(result.headerCredential); keyRevision++; keyMode = 'empty'; key.value = ''; concealKey(); updateCredential(); onSaved(result.config); showFeedback('AI 服务配置已保存');
    } catch (error) { if (alive) showFeedback(error.message, true); } finally { if (alive) setBusy(false); }
  }); save.textContent = '保存配置'; controls.push(save); footer.append(feedback, save); card.append(footer); refreshModels();
  return { element: root, dispose() { alive = false; headers.dispose(); keyRevision++; keyMode = 'empty'; key.value = ''; key.type = 'password'; if (requestId) void api.call('cancelProvider', requestId).catch(() => {}); } };
}
