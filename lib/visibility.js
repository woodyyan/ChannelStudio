'use strict';

// 环境可见性的单一事实源（纯函数，可离线自测）。
// 发布生命周期由 CD_Story 控制；数据层普通用户可见性仍需 CD_StoryLocalePack 公开（存量例外）。
// 实际设备是否显示还取决于 App 的 resolvedContentLocale() 与 CD_regions，这里不承诺。
const ck = require('./cloudkit');
const config = require('./config');

const STORY_PREFIX = 'story_';
const PACK_PREFIX = 'loc_';

/// 把一条 CloudKit 记录归到模板 slug；归不到返回 null（存量 UUID recordName 频道）。
function slugOfRecord(record, recordType) {
  const sid = ck.fieldValue(record, 'CD_storyId');
  if (typeof sid === 'string' && sid.startsWith(STORY_PREFIX)) return sid.slice(STORY_PREFIX.length);
  const name = String((record && record.recordName) || '');
  if (recordType === 'CD_Story' && name.startsWith(STORY_PREFIX)) return name.slice(STORY_PREFIX.length);
  if (recordType === 'CD_StoryLocalePack' && name.startsWith(PACK_PREFIX)) {
    for (const locale of config.locales) {
      const suffix = '_' + locale;
      if (name.endsWith(suffix)) return name.slice(PACK_PREFIX.length, -suffix.length);
    }
  }
  return null;
}

/// CD_Playbook 只有 CD_characterId（char_<slug>_<key>），slug 与 key 都含下划线，
/// 需用已知模板 slug 列表做最长前缀匹配才能归组，保证工作台记录数与发布中心一致。
function slugFromCharacterId(record, slugs) {
  const cid = String(ck.fieldValue(record, 'CD_characterId') || '');
  if (!cid.startsWith('char_') || !Array.isArray(slugs)) return null;
  let best = null;
  for (const s of slugs) {
    if (cid.startsWith('char_' + s + '_') && (!best || s.length > best.length)) best = s;
  }
  return best;
}

function emptyEnv() {
  return {
    count: 0, storySeen: false, packSeen: false, gateConflict: false, storyConflict: false, packConflict: false,
    storyHidden: null, packHidden: null,
    visible: false, betaVisible: false, unknown: false,
    locale: '', regions: '', gateRecords: [],
  };
}

/// 汇总某个 slug 在某个环境的全部记录；unknown=true 表示查询失败，不得据此判定可见性。
function summarizeRecords(records, slug, unknown = false) {
  const e = emptyEnv();
  for (const r of records || []) {
    // _slug 由 visibilityMap 分桶时预置，避免 Playbook 二次归组丢失
    const owner = r._slug !== undefined ? r._slug : slugOfRecord(r, r.recordType);
    if (owner !== slug) continue;
    e.count++;
    const hidden = Number(ck.fieldValue(r, 'CD_isDeleted')) === 1;
    if (r.recordType === 'CD_Story' || r.recordType === 'CD_StoryLocalePack') {
      const raw = ck.fieldValue(r, 'CD_isDeleted');
      e.gateRecords.push({ recordType: r.recordType, recordName: r.recordName,
        isDeleted: raw === undefined || raw === null ? null : String(raw) });
    }
    if (r.recordType === 'CD_Story') {
      if (e.storySeen && e.storyHidden !== hidden) e.storyConflict = e.gateConflict = true;
      e.storySeen = true; e.storyHidden = hidden;
    }
    if (r.recordType === 'CD_StoryLocalePack') {
      if (e.packSeen && e.packHidden !== hidden) e.packConflict = e.gateConflict = true;
      e.packSeen = true; e.packHidden = hidden;
      e.locale = String(ck.fieldValue(r, 'CD_locale') || '');
      e.regions = String(ck.fieldValue(r, 'CD_regions') || '');
    }
  }
  e.unknown = unknown;
  e.visible = !unknown && !e.storyConflict && !e.packConflict && e.storySeen && e.packSeen &&
    e.storyHidden === false && e.packHidden === false;
  // 主记录隐藏即测试可见；语言包 0/1 不影响灰度频道对普通用户的屏蔽。
  e.betaVisible = !unknown && e.storySeen && !e.storyConflict && e.storyHidden === true;
  return e;
}

/// 发布生命周期只看 Production CD_Story；语言包用于受众可见性，不决定发布状态。
function releaseState(env, legacy) {
  if (!env || env.unknown || env.storyConflict) return 'error';
  if (!env.count && !env.storySeen && !env.packSeen) return 'unpublished';
  if (!env.storySeen) return 'error'; // 孤立记录不能冒充从未发布，仍须人工核对
  return env.storyHidden ? 'beta' : 'published';
}
function releaseIssue(env, legacy) {
  if (releaseState(env, legacy) !== 'error') return null;
  if (!env || env.unknown) {
    const q = env && env.queryFailure;
    const detail = q ? '（' + q.recordType + ' / ' + q.code + '）' : '';
    return { code: 'read_failed', message: 'Production 读取失败' + detail,
      advice: '先重新读取；若仍失败，检查 CloudKit 查询权限、索引或服务异常。读取不完整时不会开放发布。' };
  }
  if (env.storyConflict) return { code: 'story_conflict', message: 'CD_Story 主记录可见状态冲突',
    advice: '核对重复主记录的 CD_isDeleted 值，不能安全判断是否已经发布。' };
  return { code: 'missing_story', message: 'Production 缺少 CD_Story 主记录',
    advice: '云端存在部分记录但缺少频道主体，请先核对记录关联及此前发布是否部分失败。' };
}
/// 非阻塞提示。灰度主记录隐藏时，语言包 0/1 均不会让普通用户看到频道。
function releaseWarning(env, legacy) {
  const state = releaseState(env, legacy);
  if (state !== 'beta' && state !== 'published') return null;
  if (env.packConflict) return { code: 'pack_conflict', message: '语言包存在不同可见状态',
    advice: '可更新频道；正式发布会将模板内语言包设为 0，请核对多余记录。' };
  if (!env.packSeen && !legacy) return { code: 'missing_locale_pack', message: '缺少 Production 语言包',
    advice: '更新频道将从 Development 同步语言包。' };
  if (state === 'published' && env.packSeen && env.packHidden) return { code: 'public_pack_hidden',
    message: '主记录公开，但语言包隐藏，普通用户可能看不到频道',
    advice: '点「更新已发布版」或在编辑页设为公开，将两条记录同步为 0。' };
  if (state === 'beta' && env.packSeen && !env.packHidden) return { code: 'gray_pack_public',
    message: '语言包公开，主记录隐藏（灰度正常）',
    advice: '普通用户仍看不到此频道；可以直接正式发布或继续更新灰度。' };
  return null;
}

/// readByNames 已按存量模板的精确 recordName 取回数据；UUID 不能再次按新 slug 规则过滤。
function summarizeTemplate(records, slug, legacy) {
  return summarizeRecords(legacy ? records.map(r => ({ ...r, _slug: slug })) : records, slug);
}

module.exports = { slugOfRecord, slugFromCharacterId, summarizeRecords, summarizeTemplate, emptyEnv, releaseState, releaseIssue, releaseWarning };
