'use strict';

// 存量频道（早期直接写入 CloudKit、recordName 为 UUID 的 CD_Story）导入为可编辑模板。
// 导入后的模板带 template.legacy.recordNames，写入时按原 recordName 覆盖，不新建记录。
const crypto = require('crypto');
const config = require('./config');
const gh = require('./github');
const ck = require('./cloudkit');
const schema = require('./schema');

const fv = (r, k) => ck.fieldValue(r, k);
const s = (r, k, d) => { const v = fv(r, k); return v === undefined || v === null ? (d || '') : String(v); };
const num = (r, k) => { const v = fv(r, k); return v === undefined || v === null ? 0 : Number(v); };
const b = (r, k) => { const v = fv(r, k); return v === true || Number(v) === 1; };

/// 合并两个环境的存量记录：同一 recordName 视为同一个频道/记录（Production 优先）
async function scan() {
  const byEnv = {};
  for (const env of [config.dev, config.prod]) {
    const rows = {};
    for (const rt of config.recordTypes) {
      rows[rt] = await ck.queryAll(rt, env, { tolerateMissing: rt === 'CD_StoryLocalePack' });
    }
    byEnv[env] = rows;
  }
  const stories = new Map(); // recordName -> story record
  for (const env of [config.prod, config.dev]) {
    for (const st of byEnv[env]['CD_Story']) {
      const name = st.recordName || '';
      if (!name || name.startsWith('story_')) continue; // 工作室模板频道不走存量路径
      if (!stories.has(name)) stories.set(name, { record: st, envs: [] });
      stories.get(name).envs.push(env);
    }
  }
  const out = [];
  for (const [storyName, info] of stories) {
    const rec = { story: info.record, characters: [], playbooks: [], eventAgents: [], localePacks: [] };
    const seen = { char: new Set(), pb: new Set(), ea: new Set(), lp: new Set() };
    for (const env of [config.prod, config.dev]) {
      const rows = byEnv[env];
      for (const c of rows['CD_StoryCharacter']) {
        if (s(c, 'CD_storyId') !== storyName) continue;
        if (seen.char.has(c.recordName)) continue; seen.char.add(c.recordName); rec.characters.push(c);
      }
      for (const p of rows['CD_Playbook']) {
        const cid = s(p, 'CD_characterId');
        if (!seen.char.has(cid)) continue;
        if (seen.pb.has(p.recordName)) continue; seen.pb.add(p.recordName); rec.playbooks.push(p);
      }
      for (const a of rows['CD_EventAgent']) {
        if (s(a, 'CD_storyId') !== storyName) continue;
        if (seen.ea.has(a.recordName)) continue; seen.ea.add(a.recordName); rec.eventAgents.push(a);
      }
      for (const lp of rows['CD_StoryLocalePack']) {
        if (s(lp, 'CD_storyId') !== storyName) continue;
        if (seen.lp.has(lp.recordName)) continue; seen.lp.add(lp.recordName); rec.localePacks.push(lp);
      }
    }
    out.push({ storyName, envs: info.envs, ...rec });
  }
  return out;
}

function keyOf(raw, used, i) {
  let k = String(raw || '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 20);
  if (!k) k = 'c' + (i + 1);
  let base = k, n = 2; while (used.has(k)) k = (base.slice(0, 17) + '_' + n++);
  used.add(k); return k;
}
const legacySlug = storyName => 'legacy_' + crypto.createHash('sha1').update(String(storyName)).digest('hex').slice(0, 8);

/// 把一条存量频道的记录转成模板（带 legacy.recordNames）
function toTemplate(ch) {
  const t = ch.story, used = new Set();
  const charByRecord = {};
  const names = { story: ch.storyName, characters: {}, playbooks: {}, agent: '', localePack: '' };
  const chars = ch.characters.map((c, i) => {
    const key = keyOf(s(c, 'CD_characterKey') || s(c, 'CD_name'), used, i);
    charByRecord[c.recordName] = key; names.characters[key] = c.recordName;
    return {
      key, name: s(c, 'CD_name', key), avatar: s(c, 'CD_avatar'), intro: s(c, 'CD_intro'),
      systemPrompt: s(c, 'CD_systemPrompt'), isUser: b(c, 'CD_isUser'), isTimeSensitive: fv(c, 'CD_isTimeSensitive') === undefined ? true : b(c, 'CD_isTimeSensitive'),
      isDeleted: Number(fv(c, 'CD_isDeleted')) === 1 ? true : undefined,
      playbooks: [],
    };
  });
  for (const p of ch.playbooks) {
    const key = charByRecord[s(p, 'CD_characterId')]; if (!key) continue;
    const c = chars.find(x => x.key === key); if (!c) continue;
    const stage = num(p, 'CD_stage') || (c.playbooks.length + 1);
    names.playbooks[key + ':' + stage] = p.recordName;
    c.playbooks.push({ stage, storyline: s(p, 'CD_storyline'), storylinePrompt: s(p, 'CD_storylinePrompt'),
      keywords: s(p, 'CD_keywordsString').split(';').map(x => x.trim()).filter(Boolean) });
  }
  chars.forEach(c => { if (!c.playbooks.length) delete c.playbooks; if (c.isDeleted === undefined) delete c.isDeleted; });
  // 同一角色的章节按 stage 再排一次
  chars.forEach(c => { if (c.playbooks) c.playbooks.sort((a, b) => a.stage - b.stage); });

  const pack = ch.localePacks[0] || null;
  if (pack) names.localePack = pack.recordName;
  const agent = ch.eventAgents[0] || null;
  if (agent) names.agent = agent.recordName;

  const tags = s(t, 'CD_tagsString').split(';').map(x => x.trim()).filter(Boolean);
  const tpl = {
    id: legacySlug(ch.storyName), title: s(t, 'CD_title'), intro: s(t, 'CD_intro'), poster: s(t, 'CD_poster'), tags,
    replyStrategy: s(t, 'CD_replyStrategy', 'defaultChain') || 'defaultChain',
    playbooksEnabled: chars.some(c => c.playbooks && c.playbooks.length),
    locale: pack ? (s(pack, 'CD_locale') || 'zh-Hans') : 'zh-Hans',
    regions: pack ? s(pack, 'CD_regions') : '',
    characters: chars,
  };
  if (fv(t, 'CD_number') !== undefined) tpl.number = num(t, 'CD_number');
  if (s(t, 'CD_modelVersion')) tpl.modelVersion = s(t, 'CD_modelVersion');
  if (agent) tpl.eventAgent = { name: s(agent, 'CD_name', '事件导演'), systemPrompt: s(agent, 'CD_systemPrompt'), enabled: fv(agent, 'CD_enabled') === undefined ? true : b(agent, 'CD_enabled') };
  tpl.legacy = { story: ch.storyName, importedFrom: ch.envs.slice(), recordNames: names, localePack: !!pack };
  return tpl;
}

/// 列出可导入的存量频道（已导入的标记 imported）
async function list() {
  const items = await scan();
  const res = [];
  for (const ch of items) {
    const slug = legacySlug(ch.storyName);
    const exists = !!(await gh.getTemplate(slug));
    res.push({ storyName: ch.storyName, slug, imported: exists, title: s(ch.story, 'CD_title'), locale: (ch.localePacks[0] && s(ch.localePacks[0], 'CD_locale')) || 'zh-Hans',
      envs: ch.envs, characters: ch.characters.length, playbooks: ch.playbooks.length,
      hiddenDev: ch.envs.includes('development') ? Number(fv(ch.story, 'CD_isDeleted')) === 1 : null });
  }
  return res.sort((a, b) => String(a.title).localeCompare(String(b.title), 'zh-Hans-CN'));
}

/// 导入一个或全部存量频道为模板（已存在的跳过）
async function importMany(storyNames, actor) {
  const items = await scan();
  const want = Array.isArray(storyNames) && storyNames.length ? new Set(storyNames) : null;
  const done = [], skipped = [];
  for (const ch of items) {
    if (want && !want.has(ch.storyName)) continue;
    const tpl = toTemplate(ch);
    const exists = await gh.getTemplate(tpl.id);
    if (exists) { skipped.push(tpl.id); continue; }
    await gh.saveTemplate(tpl.id, tpl, null, actor);
    const m = await gh.getMeta(tpl.id);
    const nowIso = new Date().toISOString();
    await gh.putMeta(tpl.id, { ...m.meta, status: 'published', source: 'legacy', legacyStory: ch.storyName, updatedAt: nowIso, lastSavedAt: nowIso, lastApplied: nowIso }, m.sha, actor);
    await gh.appendAudit({ action: 'legacy:import', slug: tpl.id, env: 'cloudkit', recordCount: 1 + ch.characters.length + ch.playbooks.length, legacyStory: ch.storyName }, actor);
    done.push({ slug: tpl.id, title: tpl.title });
  }
  return { imported: done, skipped };
}

/// recordName → 模板 slug 的映射（供工作台可见性归组）
function legacyRecordMap(templates) {
  const map = {};
  (templates || []).forEach(t => {
    const L = t.recordNames || [];
    L.forEach(n => { if (n) map[n] = t.slug; });
  });
  return map;
}

module.exports = { scan, list, toTemplate, importMany, legacySlug, legacyRecordMap };
