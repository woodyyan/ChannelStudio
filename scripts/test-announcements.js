'use strict';
const assert = require('node:assert/strict');
const { audienceForLocale, planAnnouncement, shouldQueueAnnouncement, createOnce } = require('../lib/channel-announcements');
const { fieldValue } = require('../lib/cloudkit');

const v = value => ({ value });
const snapshot = (locale = 'ja-JP', hidden = 0, packHidden = 0) => ({
  byType: {
    CD_Story: [{ recordType: 'CD_Story', recordName: 'story_new_jp', fields: { CD_title: v('新しい物語'), CD_isDeleted: v(hidden) } }],
    CD_StoryLocalePack: [{ recordType: 'CD_StoryLocalePack', recordName: 'loc_new_jp', fields: {
      CD_storyId: v('story_new_jp'), CD_locale: v(locale), CD_regions: v('US,JP'), CD_isDeleted: v(packHidden)
    } }],
  }
});

assert.equal(audienceForLocale('zh-Hans'), 'zh');
assert.equal(audienceForLocale('zh-Hant'), 'zh');
for (const locale of ['en-US', 'ja-JP', 'ko-KR']) assert.equal(audienceForLocale(locale), locale);
assert.equal(audienceForLocale('fr-FR'), null);
assert.equal(planAnnouncement(snapshot()).fields.CD_audience.value, 'ja-JP');
assert.equal(planAnnouncement(snapshot()).fields.CD_storyId.value, 'story_new_jp');
assert.equal(planAnnouncement(snapshot()).fields.CD_title.value, '新しい物語');
assert.equal(planAnnouncement(snapshot(), 1).recordName, planAnnouncement(snapshot(), 2).recordName);
assert.throws(() => planAnnouncement(snapshot('ja-JP', 1)), /尚未公开/);
assert.throws(() => planAnnouncement(snapshot('ja-JP', 0, 1)), /取消发送/);
assert.throws(() => planAnnouncement(snapshot('fr-FR')), /取消发送/);
const mixed = snapshot();
mixed.byType.CD_StoryLocalePack.push(snapshot('en-US').byType.CD_StoryLocalePack[0]);
assert.throws(() => planAnnouncement(mixed), /冲突/);
const base = { enabled: true, mode: 'public', releaseState: 'beta', isLegacy: false };
assert.equal(shouldQueueAnnouncement(base), true);
assert.equal(shouldQueueAnnouncement({...base, mode: 'beta'}), false);
assert.equal(shouldQueueAnnouncement({...base, enabled: false}), false);
assert.equal(shouldQueueAnnouncement({...base, releaseState: 'published'}), false);
assert.equal(shouldQueueAnnouncement({...base, releaseState: 'published', pending: true}), true);
assert.equal(shouldQueueAnnouncement({...base, isLegacy: true}), false);

(async () => {
  const record = planAnnouncement(snapshot());
  let saved = null, sends = 0;
  const mock = {
    fieldValue,
    lookup: async () => saved ? [saved] : [],
    modify: async ops => {
      sends++;
      assert.equal(ops[0].operationType, 'create');
      saved = ops[0].record;
      return [saved];
    }
  };
  assert.equal((await createOnce(record, 'production', mock)).status, 'created');
  assert.equal((await createOnce(record, 'production', mock)).status, 'already-created');
  assert.equal(sends, 1);
  saved = null;
  const uncertain = {...mock, modify: async ops => { saved = ops[0].record; throw Error('timeout'); }};
  assert.equal((await createOnce(record, 'production', uncertain)).status, 'already-created');
  saved = null;
  await assert.rejects(createOnce(record, 'production', {...mock, modify: async () => { throw Error('schema missing'); }}), /schema missing/);
  saved = {...record, fields: {...record.fields, CD_audience: v('en-US')}};
  await assert.rejects(createOnce(record, 'production', mock), /不同内容/);
  console.log('OK  语言分组 / 双门 / 首次公开 / 禁用开关 / 幂等创建 / 失败重试，全部离线通过');
  // 实际 publish 函数的离线集成检查。所有外部写入均模拟。
  const studio = require('../lib/studio');
  const gh = require('../lib/github');
  const ck = require('../lib/cloudkit');
  const schema = require('../lib/schema');
  const { issueConfirm } = require('../lib/auth');
  const template = {...require('../examples/midnight_bakery.json'), locale: 'ja-JP', regions: 'JP'};
  const actor = { user: 'test-publisher', name: 'Test Publisher', role: 'publisher' };
  process.env.CONFIRM_SECRET = 'local-test-secret-not-production';
  process.env.CHANNEL_ANNOUNCEMENTS_ENABLED = 'true';
  const slug = template.id;
  const devRecords = schema.buildOperations(template, { number: 1, isDeleted: 0, now: 1 }).map(x => x.record);
  function bundle(records) {
    const byType = Object.fromEntries(require('../lib/config').recordTypes.map(rt => [rt, []]));
    for (const r of records) byType[r.recordType].push(r);
    return { all: records, byType, names: new Set(records.map(r => r.recordName)) };
  }
  const dev = bundle(devRecords);
  const betaRecords = devRecords.map(r => ['CD_Story', 'CD_StoryLocalePack'].includes(r.recordType)
    ? {...r, fields: {...r.fields, CD_isDeleted: v(1)}} : r);
  let meta = { status: 'beta' }, prod = bundle(betaRecords), announcementRecord = null;
  let announcementAttempts = 0, failAnnouncement = false, mismatch = false;
  gh.getTemplate = async () => ({ template, sha: 'template-sha' });
  gh.getMeta = async () => ({ meta: {...meta}, sha: 'meta-sha' });
  gh.putMeta = async (_slug, next) => { meta = {...next}; };
  gh.appendAudit = async () => {};
  ck.readTemplate = async env => env === 'development' ? dev : prod;
  ck.lookup = async () => announcementRecord ? [announcementRecord] : [];
  ck.modify = async (ops, env) => {
    assert.equal(env, 'production');
    if (ops[0].record.recordType === 'CD_ChannelAnnouncement') {
      announcementAttempts++;
      assert.equal(ops[0].operationType, 'create');
      if (failAnnouncement) throw new Error('mock schema unavailable');
      announcementRecord = ops[0].record;
      return [announcementRecord];
    }
    const records = ops.map(o => o.record);
    prod = bundle(mismatch ? records.map((r, i) => i === 0 ? {...r, fields: {...r.fields, CD_title: v('mismatch')}} : r) : records);
    return records;
  };
  function publish(mode) {
    const token = issueConfirm(slug, actor.user, studio.hashOf(dev.all), mode);
    return studio.publish(slug, actor, token, mode);
  }
  // 灰度不能推，首次正式公开推一次，正常更新不再推。
  assert.equal((await publish('beta')).announcement.status, 'not-requested');
  assert.equal(announcementAttempts, 0);
  failAnnouncement = true;
  let result = await publish('public');
  assert.equal(result.consistent, true);
  assert.equal(result.announcement.status, 'pending');
  assert.equal(meta.status, 'published');
  assert.equal(meta.channelAnnouncementPending, true);
  failAnnouncement = false;
  result = await publish('public');
  assert.equal(result.announcement.status, 'created');
  assert.equal(announcementRecord.fields.CD_audience.value, 'ja-JP');
  assert.equal(meta.channelAnnouncementPending, false);
  assert.equal((await publish('public')).announcement.status, 'not-requested');
  assert.equal(announcementAttempts, 2);
  // 禁用开关与回读不一致均不会触发通知。
  meta = { status: 'beta' }; prod = bundle(betaRecords); announcementAttempts = 0; announcementRecord = null;
  process.env.CHANNEL_ANNOUNCEMENTS_ENABLED = 'false';
  assert.equal((await publish('public')).announcement.status, 'not-requested');
  assert.equal(announcementAttempts, 0);
  process.env.CHANNEL_ANNOUNCEMENTS_ENABLED = 'true';
  meta = { status: 'beta' }; prod = bundle(betaRecords); mismatch = true;
  result = await publish('public');
  assert.equal(result.consistent, false);
  assert.equal(result.announcement.status, 'pending');
  assert.equal(announcementAttempts, 0);
  console.log('OK  publish 集成：灰度 / 首次公开 / 通知失败重试 / 更新 / 禁用 / 回读不一致均符合预期');
  // Reproduce the user's actual Production data: hidden Story, public LocalePack.
  mismatch = false; meta = { status: 'beta' }; announcementAttempts = 0; announcementRecord = null;
  process.env.CHANNEL_ANNOUNCEMENTS_ENABLED = 'false';
  prod = bundle(betaRecords.map(r => r.recordType === 'CD_StoryLocalePack' ? {...r, fields:{...r.fields, CD_isDeleted:v(0)}} : r));
  const flags = () => ['CD_Story','CD_StoryLocalePack'].map(t=>prod.byType[t][0].fields.CD_isDeleted.value);
  assert.deepStrictEqual(flags(),[1,0]);
  let confirmation = await studio.confirm(slug, actor, {checked:true,mode:'beta',packHidden:0});
  await assert.rejects(()=>studio.publish(slug,actor,confirmation.token,'beta',1), /令牌无效/);
  result = await studio.publish(slug,actor,confirmation.token,'beta',0);
  assert(result.consistent);assert.deepStrictEqual(flags(),[1,0]);assert.equal(meta.status,'beta');
  await assert.rejects(()=>studio.confirm(slug,actor,{checked:true,mode:'public',packHidden:1}),/必须为 0/);
  confirmation = await studio.confirm(slug,actor,{checked:true,mode:'public',packHidden:0});
  result = await studio.publish(slug,actor,confirmation.token,'public',0);
  assert(result.consistent);assert.deepStrictEqual(flags(),[0,0]);assert.equal(meta.status,'published');
  await assert.rejects(()=>studio.confirm(slug,actor,{checked:true,mode:'beta'}),/不能降回灰度/);
  await assert.rejects(()=>studio.confirm(slug,actor,{checked:true,mode:'hide',packHidden:1}),/明确确认下架/);
  confirmation = await studio.confirm(slug,actor,{checked:true,mode:'hide',packHidden:1,confirmHide:true});
  result = await studio.publish(slug,actor,confirmation.token,'hide',1);
  assert(result.consistent);assert.deepStrictEqual(flags(),[1,1]);assert.equal(meta.status,'beta');assert.equal(result.announcement.status,'not-requested');
  await assert.rejects(()=>studio.publish(slug,actor,confirmation.token,'hide',1),/只能明确下架/);
  confirmation = await studio.confirm(slug,actor,{checked:true,mode:'public',packHidden:0});
  await studio.publish(slug,actor,confirmation.token,'public',0);
  assert.deepStrictEqual(flags(),[0,0]);
  console.log('OK  主记录隐藏 / 语言包公开可灰度、可发布；正式双 0；语言包绑定令牌；显式下架有确认');


})().catch(error => { console.error(error); process.exitCode = 1; });
