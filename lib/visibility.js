'use strict';

// 环境可见性的单一事实源（纯函数，可离线自测）。
// 只回答「数据层是否隐藏」：CD_Story + CD_StoryLocalePack 的 CD_isDeleted 都在且为 0。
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
    count: 0, storySeen: false, packSeen: false, gateConflict: false,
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
      if (e.storySeen && e.storyHidden !== hidden) e.gateConflict = true;
      e.storySeen = true; e.storyHidden = hidden;
    }
    if (r.recordType === 'CD_StoryLocalePack') {
      if (e.packSeen && e.packHidden !== hidden) e.gateConflict = true;
      e.packSeen = true; e.packHidden = hidden;
      e.locale = String(ck.fieldValue(r, 'CD_locale') || '');
      e.regions = String(ck.fieldValue(r, 'CD_regions') || '');
    }
  }
  e.unknown = unknown;
  e.visible = !unknown && e.storySeen && e.packSeen &&
    e.storyHidden === false && e.packHidden === false;
  // 双门都在且都隐藏 = 已发布到该环境但仅测试可见（与 count=0 的未发布区分）。
  // dev 草稿同样双门隐藏，前端只在 prod 列把 betaVisible 解读为「测试可见」。
  e.betaVisible = !unknown && e.storySeen && e.packSeen &&
    e.storyHidden === true && e.packHidden === true;
  return e;
}

/// 三状态单一判定：以 Production 双门为准。
/// 未写入 Production = unpublished；双门隐藏 = beta（灰度中）；双门显示 = published（已发布）。
/// 存量 legacy 频道没有语言包，按 Story 单门兜底；其余缺门/混合/读取失败 = error，不硬塞三状态。
function releaseState(env, legacy) {
  if (!env || env.unknown || env.gateConflict) return 'error';
  if (!env.count && !env.storySeen && !env.packSeen) return 'unpublished';
  if (!env.storySeen) return 'error';
  if (!env.packSeen) {
    if (!legacy) return 'error';
    return env.storyHidden ? 'beta' : 'published';
  }
  if (env.storyHidden && env.packHidden) return 'beta';
  if (!env.storyHidden && !env.packHidden) return 'published';
  return 'error';
}

/// 只解释现有保护判定，不修改可见状态或自动维修线上数据。
function releaseIssue(env, legacy) {
  if (releaseState(env, legacy) !== 'error') return null;
  if (!env || env.unknown) {
    const q = env && env.queryFailure;
    const detail = q ? '（' + q.recordType + ' / ' + q.code + '）' : '';
    return { code: 'read_failed', message: 'Production 读取失败' + detail,
      advice: '先重新读取；若仍失败，检查 CloudKit 查询权限、索引或服务异常。读取不完整时不会开放发布。' };
  }
  if (env.gateConflict) return { code: 'gate_conflict', message: '同类可见性记录存在冲突',
    advice: '核对下方同类型记录的 CD_isDeleted 值及所属频道，不要直接覆盖或删除记录。' };
  if (!env.storySeen) return { code: 'missing_story', message: 'Production 缺少 CD_Story 主记录',
    advice: '云端存在部分记录但缺少频道主体，请先核对记录关联及此前发布是否部分失败。' };
  if (!env.packSeen) return { code: 'missing_locale_pack', message: 'Production 缺少 CD_StoryLocalePack 语言包',
    advice: '非存量频道需有语言包。确认该频道的语言包及 CD_storyId 是否正确，再选择修复。' };
  return { code: 'mixed_gates', message: 'Production 双门状态不一致：主记录' +
    (env.storyHidden ? '隐藏' : '公开') + '，语言包' + (env.packHidden ? '隐藏' : '公开'),
    advice: '核对预期是灰度还是正式发布，再修复两条记录；工作台不会擅自改变线上可见范围。' };
}

/// readByNames 已按存量模板的精确 recordName 取回数据；UUID 不能再次按新 slug 规则过滤。
function summarizeTemplate(records, slug, legacy) {
  return summarizeRecords(legacy ? records.map(r => ({ ...r, _slug: slug })) : records, slug);
}

module.exports = { slugOfRecord, slugFromCharacterId, summarizeRecords, summarizeTemplate, emptyEnv, releaseState, releaseIssue };
