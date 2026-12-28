'use strict';

const { playbooksEnabled, localePackName, regionsOf, characterKeyOf } = require('./schema');
const config = require('./config');

const LABELS = {
  R1: 'slug 唯一且合规、标题非空',
  R2: '恰好 1 个「我」角色',
  R3: '角色 name / key 群内唯一',
  R4: 'stage 从 1 连续无重复',
  R5: 'tags 至少 1 个，标签/关键词不含分号',
  R6: 'replyStrategy 在 5 个枚举内',
  R7: 'poster / 每个 avatar 为必填 http(s) URL',
  R8: 'number 为正整数（留空自动）',
  R9: '字段类型与 schema 映射一致',
  R10: '提示词长度 / 请求体尺寸',
  R11: '启用 Playbook 时 4 个字段全必填',
  R12: '外键自动关联，模板无手工 ID',
  R13: '写入目标仅限 Development',
  R14: '发布前置：已测试 + 二次确认',
  // P1 · 频道语言包绑定表
  R19: '内容语言 CD_locale 在白名单内',
  R20: '语言包外键服务端自动关联',
  R21: '(storyId, locale) 唯一 · CD_regions 为合法地区码',
  R22: '内容不做跨语言机翻校验',
  R23: '语言包草稿/定稿 + 一致性看板',
  // CD_characterKey：按频道独立的贴纸配置主键
  R24: '角色 key 为 ASCII 小写 slug',
  R25: 'CD_characterKey 模板内唯一、由 id + key 推导',
};
const STRATEGIES = ['defaultChain', 'roundRobin', 'randomOne', 'chengyuChain', 'translator'];
const isUrl = s => typeof s === 'string' && /^https?:\/\/\S+/.test(s.trim());
// 存量频道：早期写入的封面/头像可能是旧资源名（非 URL），允许原样保留；一旦改成 URL 仍按 URL 校验
const legacyMediaOk = s => typeof s === 'string' && s.trim().length > 0;
const nonEmpty = s => typeof s === 'string' && s.trim().length > 0;

function validateTemplate(t) {
  const errors = [];
  const add = (code, msg) => errors.push({ code, msg });
  if (!t || typeof t !== 'object' || Array.isArray(t)) return { ok: false, errors: [{ code: 'R1', msg: '模板不是对象' }], checks: [] };

  if (!/^[a-z0-9_]+$/.test(String(t.id || ''))) add('R1', 'id 只能含小写字母、数字、下划线');
  if (!nonEmpty(t.title)) add('R1', 'title 必填');
  if (!nonEmpty(t.intro)) add('R1', 'intro 必填');
  const legacy = !!(t.legacy && t.legacy.recordNames);
  const okMedia = s => legacy ? legacyMediaOk(s) : isUrl(s);
  if (!okMedia(t.poster)) add('R7', 'CD_poster 必填且为 http(s) URL');
  if (!Array.isArray(t.tags) || t.tags.length === 0 || t.tags.some(x => !nonEmpty(x) || String(x).includes(';'))) add('R5', 'tags 至少 1 个且不得含分号');
  if (t.replyStrategy && !STRATEGIES.includes(t.replyStrategy)) add('R6', 'replyStrategy 非法：' + t.replyStrategy);
  if (t.number !== undefined && t.number !== null && t.number !== '' && (!Number.isInteger(Number(t.number)) || Number(t.number) <= 0)) add('R8', 'number 必须是正整数');

  const chars = Array.isArray(t.characters) ? t.characters : [];
  if (!chars.length) add('R2', '至少要有 1 个角色');
  const userCount = chars.filter(c => c.isUser === true).length;
  if (userCount !== 1) add('R2', 'CD_isUser=1 的角色必须恰好 1 个，当前 ' + userCount);
  const cnames = new Set(), ckeys = new Set();
  chars.forEach((c, i) => {
    const label = '角色[' + (c.name || i) + ']';
    if (!nonEmpty(c.key)) add('R3', label + ' 缺 key');
    if (nonEmpty(c.key) && !/^[a-z0-9_]+$/.test(String(c.key).trim())) add('R24', label + ' key 只能含小写字母、数字、下划线');
    if (cnames.has(c.name) || ckeys.has(c.key)) add('R3', label + ' name 或 key 重复');
    cnames.add(c.name); ckeys.add(c.key);
    if (!nonEmpty(c.name)) add('R3', label + ' name 必填');
    if (!okMedia(c.avatar)) add('R7', label + ' CD_avatar 必填且为 http(s) URL');
    if (!nonEmpty(c.intro)) add('R1', label + ' intro 必填');
    if (!c.isUser && !nonEmpty(c.systemPrompt)) add('R1', label + ' systemPrompt 必填');
    if (c.isDeleted !== undefined && typeof c.isDeleted !== 'boolean') add('R9', label + ' isDeleted 必须是布尔值（映射 CD_isDeleted 0/1）');
    if (c.isTimeSensitive !== undefined && typeof c.isTimeSensitive !== 'boolean') add('R9', label + ' isTimeSensitive 必须是布尔值（映射 CD_isTimeSensitive 0/1）');
    if (c.isUser && c.isDeleted === true) add('R2', label + ' 是「我」角色，不能标记已删除（CD_isDeleted=1），否则 App 无法发言');
  });

  // CD_characterKey 由模板 id + 角色 key 推导，天然跨频道/跨语言独立；只校验模板内唯一
  const derivedKeys = chars.map(c => characterKeyOf(t, c));
  if (new Set(derivedKeys).size !== derivedKeys.length
      || derivedKeys.some(k => !/^[a-z0-9_]+_[a-z0-9_]+$/.test(k))) {
    add('R25', 'CD_characterKey 模板内重复或推导失败：' + derivedKeys.join(','));
  }

  const enabled = playbooksEnabled(t);
  if (enabled) {
    chars.forEach((c, i) => {
      const pbs = c.playbooks || [];
      const stages = pbs.map(p => Number(p.stage));
      stages.forEach((s, j) => { if (s !== j + 1) add('R4', '角色[' + (c.name || i) + '] stage 必须从 1 连续，第 ' + (j + 1) + ' 条为 ' + s); });
      pbs.forEach((p, j) => {
        const label = '角色[' + (c.name || i) + '] stage ' + p.stage;
        if (!nonEmpty(p.storyline)) add('R11', label + ' storyline 必填');
        if (!nonEmpty(p.storylinePrompt)) add('R11', label + ' storylinePrompt 必填');
        if (!Array.isArray(p.keywords) || !p.keywords.length || p.keywords.some(k => !nonEmpty(k) || String(k).includes(';'))) add('R11', label + ' keywordsString 至少 1 个且不得含分号');
        if (!Number.isInteger(Number(p.stage)) || Number(p.stage) < 1) add('R4', label + ' stage 非法');
        if (p.keywords && p.keywords.some(k => String(k).includes(';'))) add('R5', label + ' 关键词含分号');
      });
    });
  }

  const raw = JSON.stringify(legacy ? { ...t, legacy: undefined } : t);
  ['CD_storyId', 'CD_characterId', 'CD_characterKey', 'recordName'].forEach(k => {
    if (raw.includes('"' + k + '"')) add('R12', '模板不得手工填写 ' + k + '，由服务端自动关联');
  });
  if (raw.length > 200 * 1024) add('R10', '模板超过 200KB，请缩短提示词');
  if (t.eventAgent && t.eventAgent.enabled !== false && !nonEmpty(t.eventAgent.systemPrompt)) add('R1', '事件导演 systemPrompt 必填');

  // ---- P1 语言包：模板只填 locale / regions，服务端物化为 CD_StoryLocalePack ----
  const locale = String(t.locale || '').trim();
  if (!locale || !config.locales.includes(locale)) {
    add('R19', 'locale 必填且在白名单内：' + config.locales.join(' / '));
  }
  ['CD_locale', 'CD_regions', 'CD_version', 'CD_isDeleted', 'localePack'].forEach(k => {
    if (raw.includes('"' + k + '"')) add('R20', '模板不得手工填写 ' + k + '，语言包由服务端物化');
  });
  if (!/^loc_[a-z0-9_]+_[A-Za-z-]+$/.test(localePackName(t))) {
    add('R20', '语言包 recordName 推导失败：' + localePackName(t));
  }
  const regions = regionsOf(t);
  const codes = regions ? regions.split(',') : [];
  if (codes.some(c => !/^[A-Z]{2}$/.test(c)) || new Set(codes).size !== codes.length) {
    add('R21', 'regions 需为不重复的 ISO 3166-1 大写两位码，逗号分隔；留空 = 仅按语言匹配');
  }

  const bad = new Set(errors.map(e => e.code));
  const checks = Object.keys(LABELS).map(id => ({ id, label: LABELS[id], ok: !bad.has(id) }));
  return { ok: errors.length === 0, errors, checks, playbooksEnabled: enabled };
}

module.exports = { validateTemplate, LABELS };