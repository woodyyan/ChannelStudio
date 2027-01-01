'use strict';

// 只写发布公告，不进 config.recordTypes（避免参与频道 drift / 灰度复制）。
const crypto = require('crypto');
const ck = require('./cloudkit');
const RECORD_TYPE = 'CD_ChannelAnnouncement';
const AUDIENCES = new Set(['zh', 'en-US', 'ja-JP', 'ko-KR']);

function audienceForLocale(locale) {
  if (locale === 'zh-Hans' || locale === 'zh-Hant') return 'zh';
  return AUDIENCES.has(locale) && locale !== 'zh' ? locale : null;
}

// 严格按内容语言。地区旁路允许阅读，不扩大上新推送人群。
// 只使用正式发布后回读的数据；未知、隐藏或多语言冲突一律不发送。
function planAnnouncement(after, now = Date.now()) {
  const stories = after.byType['CD_Story'] || [];
  if (stories.length !== 1) throw new Error('公告需要唯一的频道记录');
  const story = stories[0];
  const storyID = String(story.recordName || '');
  const title = String(ck.fieldValue(story, 'CD_title') || '').trim();
  if (!storyID || !title || Number(ck.fieldValue(story, 'CD_isDeleted')) !== 0) {
    throw new Error('频道尚未公开或标题缺失');
  }
  const packs = (after.byType['CD_StoryLocalePack'] || []).filter(p =>
    String(ck.fieldValue(p, 'CD_storyId') || '') === storyID && Number(ck.fieldValue(p, 'CD_isDeleted')) === 0);
  const audiences = packs.map(p => audienceForLocale(String(ck.fieldValue(p, 'CD_locale') || '')));
  const unique = [...new Set(audiences)];
  if (!packs.length || unique.length !== 1 || !unique[0]) {
    throw new Error('公开语言包缺失、未知或存在冲突；为避免误推送取消发送');
  }
  return {
    recordType: RECORD_TYPE,
    // 每个频道仅一次首次公开通知；稳定 ID + create 保证重试不再触发。
    recordName: 'channel_announcement_' + crypto.createHash('sha256').update(storyID).digest('hex'),
    fields: {
      CD_audience: { value: unique[0] },
      CD_storyId: { value: storyID },
      CD_title: { value: title },
      CD_publishedAt: { value: now },
    },
  };
}

function shouldQueueAnnouncement({ enabled, mode, releaseState, isLegacy, pending }) {
  return enabled && mode === 'public' && !isLegacy && (releaseState === 'beta' || pending === true);
}

async function createOnce(record, env, client = ck) {
  const same = r => r.recordName === record.recordName && r.recordType === RECORD_TYPE &&
    client.fieldValue(r, 'CD_storyId') === record.fields.CD_storyId.value &&
    client.fieldValue(r, 'CD_audience') === record.fields.CD_audience.value;
  const existing = await client.lookup([record.recordName], env);
  if (existing.length) {
    if (!existing.some(same)) throw new Error('已存在不同内容的公告 ID，已停止发送');
    return { status: 'already-created', recordName: record.recordName };
  }
  try {
    const saved = await client.modify([{ operationType: 'create', record }], env);
    if (!saved.some(same)) throw new Error('公告写入结果未确认');
    return { status: 'created', recordName: record.recordName };
  } catch (error) {
    // 并发或请求超时：只有回读确认同一条公告才算成功；不 forceReplace。
    const readback = await client.lookup([record.recordName], env);
    if (readback.some(same)) return { status: 'already-created', recordName: record.recordName };
    throw error;
  }
}

module.exports = { RECORD_TYPE, audienceForLocale, planAnnouncement, shouldQueueAnnouncement, createOnce };
