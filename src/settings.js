import { DEFAULT_CONFIG, REPLY_LENGTHS, STYLE_IDS } from './lib/config.js';
import { element } from './ui.js';
import { providerSettings } from './provider-settings.js';

const at = (config, path) => path.split('.').reduce((value, key) => value[key], config);
const patchAt = (path, value) => path.split('.').reduceRight((object, key) => ({ [key]: object }), value);
export function registerSettings(ctx, api) {
  const { group, row, input, numberInput, toggle, select, button } = ctx.ui.components;
  return ctx.ui.registerSettingsPage({
    id: 'GalGameReply:general', title: 'GalGameReply / 旮旯给木回复', placement: 'panel',
    async render(container) {
      let alive = true, queue = Promise.resolve();
      const initial = await api.call('getState'); let config = initial.config;
      const root = element('div', 'ggr-settings'), controls = new Map(); container.append(root);
      const save = patch => {
        queue = queue.then(async () => {
          try {
            const result = await api.call('patchConfig', patch); config = result.config;
            if (alive) {
              for (const [path, control] of controls) if (document.activeElement !== control) control.value = String(at(config, path));
              ctx.ui.toast('设置已保存', 'success');
            }
          } catch (error) { if (alive) ctx.ui.toast(error.message, 'error'); }
        });
      };
      const number = (path, title, min, max, tip = '', step = 1) => {
        const control = numberInput({ value: at(config, path), min, max, step, width: '96px', onChange: value => save(patchAt(path, value)) });
        control.setAttribute('aria-label', title); controls.set(path, control);
        const defaultValue = at(DEFAULT_CONFIG, path);
        const reset = button('重置', { onClick: () => save(patchAt(path, defaultValue)) });
        reset.type = 'button'; reset.title = '恢复默认值：' + defaultValue; reset.setAttribute('aria-label', '恢复“' + title + '”默认值'); reset.classList.add('ggr-number-reset');
        const tail = element('div', 'ggr-number-control'); tail.dataset.configPath = path; tail.append(control, reset);
        return row({ title, tip, wrapTip: true, tail });
      };
      const boolean = (path, title, tip) => { const control = toggle({ checked: at(config, path), title, onChange: value => save(patchAt(path, value)) }); control.setAttribute('aria-label', title); return row({ title, tip, wrapTip: true, tail: control }); };
      const text = (path, title, tip = '') => {
        const control = input({ value: at(config, path), width: '240px', onChange: value => save(patchAt(path, value)) }); control.maxLength = 32; control.setAttribute('aria-label', title); controls.set(path, control);
        return row({ title, tip, wrapTip: true, tail: control });
      };
      const textarea = (path, title, tip, maxLength = 1500) => {
        const control = element('textarea', 'clovernt-input'); control.value = at(config, path); control.maxLength = maxLength; control.setAttribute('aria-label', title); controls.set(path, control);
        control.addEventListener('change', () => save(patchAt(path, control.value)));
        return row({ title, tip, wrapTip: true, tail: control });
      };
      const provider = providerSettings(api, initial, next => { config = next; }, () => config, ctx.ui.components); root.append(provider.element);
      root.append(group('生成参数', [
        boolean('enabled', '启用 Gal回复', '只在你主动选择菜单或刷新时生成。'),
        boolean('ai.sendTemperature', '发送温度参数', '推理模型或不支持自定义温度的服务可关闭。'),
        number('ai.temperature', '生成温度', 0, 2, 'Anthropic 最高为 1；模型不支持自定义温度时可关闭上方开关。', 0.05),
        number('ai.maxTokens', '输出 Token 上限', 200, 32768, '三条回复共用，部分模型还包含推理 Token；通常按实际用量计费。'),
        row({ title: '输出上限参数', tip: '按服务商文档选择。', tail: select({ value: config.ai.tokenParameter, options: ['max_tokens', 'max_completion_tokens'].map(value => ({ value, label: value })), onChange: value => save({ ai: { tokenParameter: value } }) }) }),
        number('ai.timeoutSeconds', '请求超时（秒）', 10, 120),
        boolean('ai.jsonMode', '使用 JSON 输出模式', '部分兼容服务不支持 response_format 时可关闭；仍会校验三条候选的格式。'),
      ]));
      root.append(group('隐私与图片', [
        boolean('privacy.redact', '发送前进行文字脱敏', '隐藏成员昵称、号码、手机号、邮箱、密钥、链接与本地路径。成员始终使用匿名代号。'),
        textarea('privacy.customWords', '额外脱敏词', '每行一个，按字面替换，不使用正则表达式。', 4000),
        boolean('privacy.uploadImages', '允许上传图片和表情', '开启后，图像会随选中的上下文发送给 AI 服务。图像中的文字与人脸不会自动脱敏；未上传或无法识别时保留类型提示。'),
        number('privacy.maxImages', '每次最多上传图片数', 1, 8),
        number('privacy.maxImageMB', '单图大小上限（MB）', 0.25, 8, '超限保留类型提示；图片会重编码以移除元数据。', 0.25),
        number('privacy.maxTotalImageMB', '图片总大小上限（MB）', 0.5, 16, '', 0.5),
      ], { note: '聊天、风格样本、建议和图片缓存仅保存在内存；日志不保存其原文。脱敏属于尽力处理，请自行判断内容是否适合交给所配置的服务。' }));
      const context = kind => {
        const prefix = `contexts.${kind}`, label = kind === 'private' ? '私聊（含临时会话）' : '群聊';
        return group(label, [
          number(`${prefix}.before`, '目标之前的消息数', 0, 100),
          number(`${prefix}.after`, '目标之后的消息数', 0, 100),
          number(`${prefix}.senderBefore`, '目标发送者额外之前的消息数', 0, 100),
          number(`${prefix}.senderAfter`, '目标发送者额外之后的消息数', 0, 100),
          number(`${prefix}.windowMinutes`, '前后时间窗口（分钟）', 1, 1440),
          number(`${prefix}.expandedBefore`, '扩展后之前的消息数上限', 0, 100),
          number(`${prefix}.expandedAfter`, '扩展后之后的消息数上限', 0, 100),
          number(`${prefix}.expandedSenderBefore`, '扩展后发送者额外之前上限', 0, 100),
          number(`${prefix}.expandedSenderAfter`, '扩展后发送者额外之后上限', 0, 100),
          number(`${prefix}.expandedWindowMinutes`, '扩展后前后时间窗口上限（分钟）', 1, 1440),
          row({ title: '恢复默认范围', tail: button('重置本组', { onClick: () => save({ contexts: { [kind]: { ...DEFAULT_CONFIG.contexts[kind] } } }) }) }),
        ], { note: '数量与时间窗口同时生效，先到为止。额外发送者消息从普通上下文之外补充；去重后按原始时间排序。扩展上限会自动保持不小于普通范围。' });
      };
      const ranges = element('details'); ranges.open = true; ranges.append(element('summary', '', '上下文读取范围'), context('private'), context('group'), group('引用与扩展', [
        boolean('expansionEnabled', '信息不足时自动扩展', '短句、指代、引用或上下文稀少时，最多扩展一次。引用在单独的限制内补读。'),
        number('limits.maxScanMessages', '每次最多扫描普通消息数', 50, 2000, '包含为了寻找同发送者消息而经过的消息；达到上限后停止。'),
        number('limits.maxQuotedMessages', '最多额外读取的引用消息数', 0, 40),
        number('limits.quoteDepth', '引用递归深度', 0, 4),
        number('limits.quoteMaxHours', '引用距目标的最长时间（小时）', 1, 720, '窗口之外的引用也受此时间、深度和数量限制；失败时保留引用提示。'),
      ])); root.append(ranges);
      root.append(group('学习我的说话方式', [
        boolean('learning.enabled', '参考当前会话中我的语气', '仅参考自己的纯文字消息，只学表达特征，增加输入消耗。样本与上下文去重并一起缓存。'),
        number('learning.privateCount', '私聊样本数上限', 0, 100),
        number('learning.groupCount', '群聊样本数上限', 0, 100),
        number('learning.days', '最近多少天', 1, 30),
        number('limits.maxStyleScanMessages', '查找样本时最多扫描消息数', 50, 3000),
        number('limits.maxStyleChars', '风格样本文字预算', 200, 12000),
      ], { note: '条数与时间窗口同时生效。语气只是参考，小输入框的本次建议可临时调整语气。' }));
      const styleGroup = group('回复风格', [
        boolean('reply.stripTrailingPeriod', '去除末尾句号', '默认开启，只处理回复末尾的句号；中间标点、问号、感叹号和省略号会保留。'),
        row({ title: '回复长度', tip: '按所选长度自然表达，不会机械截断句子；字数为生成参考。', wrapTip: true, tail: select({ value: config.reply.length, title: '回复长度', options: Object.entries(REPLY_LENGTHS).map(([value, preset]) => ({ value, label: preset.label })), onChange: value => save({ reply: { length: value } }) }) }),
        ...STYLE_IDS.flatMap((id, index) => [text(`styleNames.${id}`, `选项 ${index + 1} 名称`, '显示在对应回复选项上，可自行命名。'), textarea(`styles.${id}`, `选项 ${index + 1} 风格说明`, '描述这条选项的语气、表达方式或意图，生成时按此配置执行。')]),
        row({ title: '恢复默认风格', tip: '恢复三个选项的默认名称和说明。', tail: button('恢复', { onClick: () => save({ styles: { ...DEFAULT_CONFIG.styles }, styleNames: { ...DEFAULT_CONFIG.styleNames } }) }) }),
      ], { note: '三个选项的名称与风格说明均可独立修改；默认值只是初始配置。回复仍须符合语境、不编造事实，并体现不同的对话意图。' }); styleGroup.classList.add('ggr-style-settings'); root.append(styleGroup);
      root.append(group('预算与缓存', [
        number('limits.maxContextChars', '上下文总文字预算', 2000, 64000, '预算不足时优先保留目标与较近消息；可在候选底部提示中查看是否发生截断。'),
        number('limits.maxMessageChars', '每条消息文字预算', 200, 8000),
        number('cache.minutes', '上下文缓存时长（分钟）', 1, 120),
        number('cache.maxEntries', '最多缓存的目标消息数', 1, 16),
        number('cooldownSeconds', '生成冷却（秒）', 1, 60, '并发点击会合并或被阻止，不自动重试付费请求。', 0.5),
        row({ title: '清理内存缓存', tip: '同时取消进行中的生成。设置变更、账号变化和插件卸载也会清理缓存。', wrapTip: true, tail: button('清理缓存', { onClick: () => { void api.call('clearCache').then(() => { if (alive) ctx.ui.toast('内存缓存已清理', 'success'); }).catch(error => { if (alive) ctx.ui.toast(error.message, 'error'); }); } }) }),
      ], { note: '“换一组”只替换本次建议并重新生成。缓存过期时先提示，再点击底部“重试”读取新上下文；如需提前重读，可在这里清理缓存后重新选择消息。' }));
      return () => { alive = false; provider.dispose(); };
    },
  });
}
