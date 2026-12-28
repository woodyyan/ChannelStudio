'use strict';

// 字段映射的单一事实源。字段值用 {"value": ...} 简写，类型由 CloudKit 现有 schema 推断。
// 实施前请用 xcrun cktool export-schema 核对真实类型（布尔位为 INT64 0/1，时间为 TIMESTAMP）。
const config = require('./config');
const v = x => ({ value: x });

function slugId(t) { return String(t.id || '').trim(); }

// CD_characterKey 单一事实源：按频道独立，模板 id 自带语言/版本区分。
function characterKeyOf(t, c) {
  return slugId(t) + '_' + String((c && c.key) || '').trim();
}

// P1：模板的内容语言与地区白名单。regions 允许字符串或数组，统一规范化为大写逗号串。
function localeOf(t) { return String(t.locale || config.defaultLocale).trim(); }
function regionsOf(t) {
  const raw = Array.isArray(t.regions) ? t.regions.join(',') : String(t.regions || '');
  return raw.split(',').map(s => s.trim().toUpperCase()).filter(Boolean).join(',');
}
function localePackName(t) { return 'loc_' + slugId(t) + '_' + localeOf(t); }

function isLegacy(t) { return !!(t && t.legacy && t.legacy.recordNames); }
function legacyNames(t) { return (t && t.legacy && t.legacy.recordNames) || {}; }
function names(t) {
  const id = slugId(t);
  const lg = legacyNames(t);
  if (isLegacy(t)) {
    // 存量频道：用导入时记下的原 recordName，写入即原地覆盖，不新建记录
    const out = { story: lg.story || ('story_' + id), agent: lg.agent || ('agent_' + id), localePack: lg.localePack || '', characters: {}, playbooks: [] };
    (t.characters || []).forEach(c => {
      const key = String(c.key || '').trim();
      out.characters[key] = (lg.characters && lg.characters[key]) || ('char_' + id + '_' + key);
      (c.playbooks || []).forEach(p => {
        out.playbooks.push({ name: (lg.playbooks && lg.playbooks[key + ':' + p.stage]) || ('pb_' + id + '_' + key + '_s' + p.stage), characterName: out.characters[key] });
      });
    });
    return out;
  }
  const out = {
    story: 'story_' + id,
    agent: 'agent_' + id,
    localePack: localePackName(t),
    characters: {},
    playbooks: [],
  };
  (t.characters || []).forEach(c => {
    const key = String(c.key || '').trim();
    out.characters[key] = 'char_' + id + '_' + key;
    (c.playbooks || []).forEach(p => {
      out.playbooks.push({ name: 'pb_' + id + '_' + key + '_s' + p.stage, characterName: out.characters[key] });
    });
  });
  return out;
}

function playbooksEnabled(t) {
  return t.playbooksEnabled !== false && (t.characters || []).some(c => (c.playbooks || []).length > 0);
}

function eventAgentEnabled(t) {
  return !!(t.eventAgent && t.eventAgent.enabled !== false);
}

// 生成有序 operations。existingNames 来自 development 回读，决定 create / forceReplace。
function buildOperations(t, opts) {
  const { number, isDeleted, now = Date.now(), existingNames = new Set() } = opts || {};
  const n = names(t);
  const ops = [];
  const add = (recordType, recordName, fields) => ops.push({
    operationType: existingNames.has(recordName) ? 'forceReplace' : 'create',
    record: { recordType, recordName, fields },
  });

  // 1) CD_Story
  const storyFields = {
    CD_number: v(number),
    CD_version: v(1),
    CD_title: v(t.title),
    CD_intro: v(t.intro),
    CD_poster: v(t.poster),
    CD_tagsString: v((t.tags || []).join(';')),
    CD_replyStrategy: v(t.replyStrategy || 'defaultChain'),
    CD_createdAt: v(now),
    CD_isDeleted: v(isDeleted),
  };
  if (t.modelVersion) storyFields.CD_modelVersion = v(t.modelVersion);
  if (t.number) storyFields.CD_number = v(Number(t.number));
  add('CD_Story', n.story, storyFields);

  // 2) CD_StoryCharacter（CD_storyId 自动关联）
  (t.characters || []).forEach(c => {
    const recName = n.characters[c.key];
    add('CD_StoryCharacter', recName, {
      CD_storyId: v(n.story),
      CD_characterKey: v(characterKeyOf(t, c)),
      CD_name: v(c.name),
      CD_avatar: v(c.avatar),
      CD_intro: v(c.intro),
      CD_systemPrompt: v(c.systemPrompt || ''),
      CD_isUser: v(c.isUser ? 1 : 0),
      // 角色级 CD_isDeleted：草稿期整频道隐藏（isDeleted=1）优先；定稿后由角色自身 isDeleted 决定
      CD_isDeleted: v(isDeleted || c.isDeleted === true ? 1 : 0),
      CD_isTimeSensitive: v(c.isTimeSensitive === false ? 0 : 1),
    });
  });

  // 3) CD_Playbook（可选整表；CD_characterId 自动关联）
  if (playbooksEnabled(t)) {
    (t.characters || []).forEach(c => {
      (c.playbooks || []).forEach(p => {
        add('CD_Playbook', 'pb_' + slugId(t) + '_' + c.key + '_s' + p.stage, {
          CD_characterId: v(n.characters[c.key]),
          CD_stage: v(Number(p.stage)),
          CD_storyline: v(p.storyline),
          CD_storylinePrompt: v(p.storylinePrompt),
          CD_keywordsString: v((p.keywords || []).join(';')),
          CD_isDeleted: v(isDeleted),
        });
      });
    });
  }

  // 4) CD_EventAgent（可选）
  if (eventAgentEnabled(t)) {
    add('CD_EventAgent', n.agent, {
      CD_storyId: v(n.story),
      CD_name: v(t.eventAgent.name || '事件导演'),
      CD_systemPrompt: v(t.eventAgent.systemPrompt || ''),
      CD_enabled: v(1),
    });
  }

  // 5) CD_StoryLocalePack（每个模板恰 1 条；稳定 recordName + forceReplace 幂等）
  // 存量频道：原频道没有语言包的不新建（App 对无语言包的旧频道默认 zh-Hans 可见，补了反而可能缩小可见范围）
  if (n.localePack) {
    const loc = { CD_storyId: v(n.story), CD_locale: v(localeOf(t)), CD_regions: v(regionsOf(t)), CD_version: v(1), CD_isDeleted: v(isDeleted) };
    if (isLegacy(t)) delete loc.CD_version;
    add('CD_StoryLocalePack', n.localePack, loc);
  }
  return ops;
}

module.exports = {
  v, names, isLegacy, legacyNames, slugId, characterKeyOf, playbooksEnabled, eventAgentEnabled, buildOperations,
  localeOf, regionsOf, localePackName,
};