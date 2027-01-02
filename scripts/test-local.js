'use strict';
// 不联网的本地自测：校验规则 + ID 自动关联 + operations 生成 + 可选 Playbook。
const assert = require('assert');
const { validateTemplate } = require('../lib/validate');
const { buildOperations, names, localePackName, characterKeyOf } = require('../lib/schema');
const sample = require('../examples/midnight_bakery.json');

const vr = validateTemplate(sample);
assert(vr.ok, '示例模板应通过校验: ' + JSON.stringify(vr.errors));
console.log('OK  R1-R14 · R19-R23 校验通过（' + vr.checks.length + ' 条）');

const n = names(sample);
assert.equal(n.story, 'story_midnight_bakery');
assert.equal(n.characters.owner, 'char_midnight_bakery_owner');
console.log('OK  recordName 推导: ' + n.story + ' / ' + n.characters.owner);

const ops = buildOperations(sample, { number: 9, isDeleted: 0, now: 1765785600000 });
const byType = {};
ops.forEach(o => { byType[o.record.recordType] = (byType[o.record.recordType] || 0) + 1; });
assert.deepStrictEqual(byType, { CD_Story: 1, CD_StoryCharacter: 2, CD_Playbook: 2, CD_EventAgent: 1, CD_StoryLocalePack: 1 }, '记录数不符: ' + JSON.stringify(byType));
const story = ops[0].record;
assert.equal(story.fields.CD_tagsString.value, '治愈;奇幻');
assert.equal(story.fields.CD_poster.value, sample.poster);
assert.equal(story.fields.CD_isDeleted.value, 0);
assert.equal(story.fields.CD_createdAt.value, 1765785600000);
console.log('OK  Story 字段（tagsString / poster / isDeleted / createdAt）');

const char = ops.find(o => o.record.recordType === 'CD_StoryCharacter');
assert.equal(char.record.fields.CD_storyId.value, n.story, 'CD_storyId 未自动关联');
const pb = ops.find(o => o.record.recordType === 'CD_Playbook');
assert.equal(pb.record.fields.CD_characterId.value, n.characters.owner, 'CD_characterId 未自动关联');
assert.equal(pb.record.fields.CD_keywordsString.value, '说出来了;我承认');
console.log('OK  外键自动关联 + keywordsString');

// CD_characterKey：按频道独立，模板 id 前缀保证跨语言不碰撞
const charOps = ops.filter(o => o.record.recordType === 'CD_StoryCharacter');
assert(charOps.length === 2 && charOps.every(o => o.record.fields.CD_characterKey), '每条角色记录都要写 CD_characterKey');
assert.equal(charOps[0].record.fields.CD_characterKey.value, characterKeyOf(sample, sample.characters[0]));
const sameKeyOtherSlug = JSON.parse(JSON.stringify(sample));
sameKeyOtherSlug.id = 'midnight_bakery_en';
assert.notEqual(characterKeyOf(sameKeyOtherSlug, sameKeyOtherSlug.characters[0]),
                characterKeyOf(sample, sample.characters[0]), '不同 slug 的同名角色 key 必须独立');
const badKey = JSON.parse(JSON.stringify(sample));
badKey.characters[0].key = 'Bad-Key';
assert(validateTemplate(badKey).errors.some(e => e.code === 'R24'), 'R24 应拦截非法 key 格式');
console.log('OK  CD_characterKey 按频道独立推导 + R24 格式校验');

const noPb = JSON.parse(JSON.stringify(sample));
noPb.playbooksEnabled = false;
const ops2 = buildOperations(noPb, { number: 9, isDeleted: 1 });
assert(!ops2.some(o => o.record.recordType === 'CD_Playbook'), '关闭 Playbook 后不应生成 CD_Playbook');
// CD_EventAgent 无 isDeleted 字段（App 侧也没有），隐藏由 Story 的 isDeleted 控制
assert(ops2.filter(o => o.record.fields.CD_isDeleted).every(o => o.record.fields.CD_isDeleted.value === 1), '草稿应全部 isDeleted=1');
console.log('OK  Playbook 整表可选 + 草稿 isDeleted=1');

// ---- P1 · CD_StoryLocalePack 绑定表 ----
const pack = ops.find(o => o.record.recordType === 'CD_StoryLocalePack');
assert.equal(pack.record.recordName, 'loc_midnight_bakery_zh-Hans');
assert.equal(pack.record.fields.CD_storyId.value, n.story, '语言包 CD_storyId 未自动关联');
assert.equal(pack.record.fields.CD_locale.value, 'zh-Hans');
assert.equal(pack.record.fields.CD_regions.value, 'CN');
assert.equal(pack.record.fields.CD_version.value, 1);
assert.equal(pack.record.fields.CD_isDeleted.value, 0);
assert.equal(pack.record.fields.CD_payload, undefined, 'CD_payload 不启用、不保留');
console.log('OK  语言包稳定 recordName / 自动外键 / 无 CD_payload');

const enT = Object.assign({}, sample, { id: 'midnight_bakery_en', locale: 'en-US', regions: 'US,CA,GB' });
assert.equal(localePackName(enT), 'loc_midnight_bakery_en_en-US');
const enPack = buildOperations(enT, { number: 10, isDeleted: 1 }).find(o => o.record.recordType === 'CD_StoryLocalePack');
assert.equal(enPack.record.fields.CD_storyId.value, 'story_midnight_bakery_en');
assert.equal(enPack.record.fields.CD_regions.value, 'US,CA,GB');
assert.equal(enPack.record.fields.CD_isDeleted.value, 1, '草稿语言包 isDeleted=1');
console.log('OK  独立英文模板 = 独立语言包记录；草稿/定稿同步');

const badLocale = Object.assign({}, sample, { locale: 'fr-FR' });
assert(validateTemplate(badLocale).errors.some(e => e.code === 'R19'), 'R19 应拦截白名单外语言');
const badRegions = Object.assign({}, sample, { regions: '../escape' });
assert(validateTemplate(badRegions).errors.some(e => e.code === 'R21'), 'R21 应拦截非法地区/路径穿越');
const manual = Object.assign({}, sample, { CD_locale: 'en-US' });
assert(validateTemplate(manual).errors.some(e => e.code === 'R20'), 'R20 应拦截手工语言包字段');
console.log('OK  R19 / R20 / R21 拦截生效');

const config = require('../lib/config');
const { isMissingRecordType } = require('../lib/cloudkit');
assert(config.recordTypes.includes('CD_StoryLocalePack'), '新 recordType 需纳入 apply/publish/status');
assert.equal(config.locales.length, 5);
assert(isMissingRecordType({ serverErrorCode: 'UNKNOWN_RECORD_TYPE' }));
assert(isMissingRecordType({ message: 'CloudKit 400: unknown record type CD_StoryLocalePack' }));
assert(!isMissingRecordType({ serverErrorCode: 'BAD_REQUEST', message: 'invalid query' }), '真实查询错误不得被吞');
console.log('OK  recordTypes / locales / development 首次建 schema 的容错判断');

const bad = JSON.parse(JSON.stringify(sample));
bad.characters[0].avatar = '';
assert(!validateTemplate(bad).ok, 'avatar 为空应校验失败');
const bad2 = JSON.parse(JSON.stringify(sample));
bad2.characters[0].playbooks[0].storylinePrompt = '';
assert(!validateTemplate(bad2).ok, 'storylinePrompt 为空应校验失败');
const bad3 = JSON.parse(JSON.stringify(sample));
bad3.CD_storyId = 'manual';
assert(!validateTemplate(bad3).ok, '手工外键应校验失败');
console.log('OK  必填与 R12 拦截生效');

const existing = new Set([n.story]);
const ops3 = buildOperations(sample, { number: 9, isDeleted: 0, existingNames: existing });
assert.equal(ops3[0].operationType, 'forceReplace');
assert.equal(ops3[1].operationType, 'create');
console.log('OK  已存在用 forceReplace（幂等），新记录用 create');

// ---- COS 签发层（不联网，用假密钥做可复现断言）----
process.env.COS_SECRET_ID = process.env.COS_SECRET_ID || 'AKIDTEST';
process.env.COS_SECRET_KEY = process.env.COS_SECRET_KEY || 'TESTKEY';
process.env.COS_BUCKET = process.env.COS_BUCKET || 'testbucket-1250000000';
process.env.COS_REGION = process.env.COS_REGION || 'ap-guangzhou';
process.env.COS_KEY_PREFIX = 'stories';
const crypto = require('crypto');
const cos = require('../lib/cos');

assert.equal(cos.channelOf('qiqiworld'), 'qiqiworld');
assert.equal(cos.channelOf(''), '_draft');
assert.throws(() => cos.channelOf('../escape'), /channel 非法/);
console.log('OK  channel 白名单 = 模板 id，未填落 _draft，路径穿越被拦');

const k1 = cos.objectKey('qiqiworld', 'poster', 'jpg');
const k2 = cos.objectKey('qiqiworld', 'poster', 'png');
assert(/^stories\/qiqiworld\/poster\/[0-9a-f-]{36}\.jpg$/.test(k1), '对象路径不规范: ' + k1);
assert.notStrictEqual(k1, k2, '对象 key 必须唯一');
assert(/^stories\/qiqiworld\/avatar\//.test(cos.objectKey('qiqiworld', 'avatar', 'png')));
console.log('OK  每频道独立目录 + 封面/头像子目录 + UUID 唯一 key');

const now = 1765785600;
const a = cos.signPutUrl(k1, 'image/jpeg', now);
const b = cos.signPutUrl(k1, 'image/jpeg', now);
assert.strictEqual(a.uploadUrl, b.uploadUrl, '同一 now/key/type 的签名必须可复现');
assert.equal(a.expiresAt - now, cos.SIGN_TTL);
assert(a.uploadUrl.startsWith('https://' + cos.cosHost() + '/' + k1 + '?'));
assert(a.uploadUrl.includes('q-sign-algorithm=sha1') && a.uploadUrl.includes('q-signature='));
assert.equal(a.publicUrl, cos.publicUrlOf(k1));
assert.equal(a.headers['Content-Type'], 'image/jpeg');
// 独立复算签名，防止 HttpString / StringToSign 结构与 COS v5 不一致
const keyTime = now + ';' + (now + cos.SIGN_TTL);
const enc = s => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
const signKey = crypto.createHmac('sha1', process.env.COS_SECRET_KEY).update(keyTime).digest('hex');
const httpString = 'put\n/' + k1 + '\n\ncontent-type=' + enc('image/jpeg') + '&host=' + enc(cos.cosHost()) + '\n';
const sts = 'sha1\n' + keyTime + '\n' + crypto.createHash('sha1').update(httpString).digest('hex') + '\n';
const sig = crypto.createHmac('sha1', signKey).update(sts).digest('hex');
assert(a.uploadUrl.includes('q-signature=' + sig), 'COS v5 签名不匹配');
assert.notStrictEqual(cos.signPutUrl(k1, 'image/jpeg', now + 1).uploadUrl, a.uploadUrl, 'TTL 起点变化应改变签名');
console.log('OK  COS Signature v5 预签名 PUT URL 可复现 · 300s TTL · 绑定 PUT + key + content-type');

assert.equal(cos.specPayload().prefix, 'stories');
assert.equal(cos.specPayload().kinds.poster.maxBytes, 2 * 1024 * 1024);
assert.equal(cos.specPayload().kinds.avatar.maxBytes, 500 * 1024);
process.env.COS_KEY_PREFIX = 'media';
assert.throws(() => cos.objectKey('qiqiworld', 'poster', 'jpg'), /COS_KEY_PREFIX 必须为 stories/);
process.env.COS_KEY_PREFIX = 'stories';
console.log('OK  规格单一事实源 + 前缀硬校验（桶策略 stories/*）');

// ---- 按环境选 S2S Key ID ----
process.env.CK_KEY_ID = 'DEV_KEY_ID_FOR_TEST';
process.env.CK_KEY_ID_PROD = 'PROD_KEY_ID_FOR_TEST';
const cloudkit = require('../lib/cloudkit');
assert.equal(cloudkit.keyIdFor('development'), 'DEV_KEY_ID_FOR_TEST');
assert.equal(cloudkit.keyIdFor('production'), 'PROD_KEY_ID_FOR_TEST');
assert.notEqual(cloudkit.keyIdFor('development'), cloudkit.keyIdFor('production'));
delete process.env.CK_KEY_ID_PROD;
assert.equal(cloudkit.keyIdFor('production'), 'DEV_KEY_ID_FOR_TEST', '未配 prod key 应回落 dev key');
console.log('OK  按环境选 Key ID：development / production 独立，未配时回落');

// ---- 环境可见性纯函数（不联网）----
const { slugOfRecord, slugFromCharacterId, summarizeRecords, releaseState } = require('../lib/visibility');
const rec = (recordType, recordName, fields) => ({ recordType, recordName, fields });
const fv = v => ({ value: v });
const aStory = (deleted, extra) => rec('CD_Story', 'story_alice_wonderland', Object.assign({ CD_isDeleted: fv(deleted) }, extra || {}));
const aPack = deleted => rec('CD_StoryLocalePack', 'loc_alice_wonderland_en-US',
  { CD_storyId: fv('story_alice_wonderland'), CD_isDeleted: fv(deleted), CD_locale: fv('en-US'), CD_regions: fv('') });

assert.equal(slugOfRecord(aStory(0), 'CD_Story'), 'alice_wonderland');
assert.equal(slugOfRecord(aPack(0), 'CD_StoryLocalePack'), 'alice_wonderland');
assert.equal(slugOfRecord(rec('CD_StoryLocalePack', 'loc_midnight_bakery_en_en-US', {}), 'CD_StoryLocalePack'), 'midnight_bakery_en');
assert.equal(slugOfRecord(rec('CD_Story', '8F3C1A2E-0000-0000-0000-000000000000', {}), 'CD_Story'), null,
  '存量 UUID recordName 频道不得误归到模板');
assert.equal(slugFromCharacterId(rec('CD_Playbook', 'pb_alice_wonderland_en_alice_s1',
  { CD_characterId: fv('char_alice_wonderland_en_alice') }), ['alice_wonderland', 'alice_wonderland_en']), 'alice_wonderland_en');
assert.equal(slugFromCharacterId(rec('CD_Playbook', 'pb_x', { CD_characterId: fv('char_unknown_key') }), ['alice_wonderland']), null);
assert.equal(summarizeRecords([{ ...rec('CD_Playbook', 'pb_alice_wonderland_alice_s1', {}), _slug: 'alice_wonderland' }],
  'alice_wonderland').count, 1, '_slug 预置记录应被计入');
console.log('OK  可见性归组：CD_storyId 优先 / loc_<slug>_<locale> 回退 / Playbook 最长前缀 / UUID 不误判');

const hidden = summarizeRecords([aStory(1), aPack(1)], 'alice_wonderland');
assert.equal(hidden.count, 2);
assert.equal(hidden.storyHidden, true); assert.equal(hidden.packHidden, true);
assert.equal(hidden.visible, false); assert.equal(hidden.locale, 'en-US');
const visible = summarizeRecords([aStory(0), aPack(0)], 'alice_wonderland');
assert.equal(visible.visible, true);
assert.equal(summarizeRecords([aStory(0), aPack(1)], 'alice_wonderland').visible, false, '语言包仍隐藏不得判可见');
assert.equal(summarizeRecords([aStory(1), aPack(0)], 'alice_wonderland').visible, false, 'Story 仍隐藏不得判可见');
assert.equal(summarizeRecords([aStory(0)], 'alice_wonderland').visible, false, '缺语言包不得判可见');
assert.equal(summarizeRecords([], 'alice_wonderland').count, 0);
assert.equal(releaseState(summarizeRecords([], 'alice_wonderland')), 'unpublished', '未写入 Production 应为未发布');
assert.equal(releaseState(hidden), 'beta', '双门隐藏应为灰度中');
assert.equal(releaseState(visible), 'published', '双门显示应为已发布');
assert.equal(releaseState(summarizeRecords([aStory(0), aPack(1)], 'alice_wonderland')), 'published', '主记录公开仍是已发布');
assert.equal(releaseState(summarizeRecords([aStory(1), aPack(0)], 'alice_wonderland')), 'beta', '主记录隐藏语言包公开仍是灰度');
assert.equal(releaseState(summarizeRecords([aStory(1)], 'alice_wonderland')), 'beta', '缺语言包只提示');
assert.equal(releaseState(summarizeRecords([aStory(1)], 'alice_wonderland'), true), 'beta', '存量单门隐藏应为灰度中');
assert.equal(releaseState(summarizeRecords([aStory(0)], 'alice_wonderland'), true), 'published', '存量单门显示应为已发布');
assert.equal(releaseState(summarizeRecords([aStory(0), aPack(0)], 'alice_wonderland', true)), 'error', '读取失败应为状态异常');
console.log('OK  三状态判定（未发布 / 灰度中 / 已发布 / 异常 / 存量单门）');
const partial = summarizeRecords([aStory(0), aPack(0)], 'alice_wonderland', true);
assert.equal(partial.unknown, true); assert.equal(partial.visible, false, '查询失败不得误判可显示');
console.log('OK  双记录可见性判定 / 缺记录 / partial 降级');
const { releaseIssue, releaseWarning, summarizeTemplate } = require('../lib/visibility');
assert.equal(releaseIssue(hidden), null);
assert.equal(releaseIssue(visible), null);
assert.equal(releaseIssue(summarizeRecords([], 'alice_wonderland')), null);
const missingPack = summarizeRecords([aStory(0)], 'alice_wonderland');
assert.equal(releaseIssue(missingPack), null);
assert.equal(releaseWarning(missingPack).code, 'missing_locale_pack');
assert.equal(releaseWarning(missingPack,true), null);
assert.equal(releaseIssue(missingPack, true), null, '合法存量频道不能误报');
assert.equal(releaseIssue(summarizeRecords([aPack(1)], 'alice_wonderland')).code, 'missing_story');
const mixed = summarizeRecords([aStory(0), aPack(1)], 'alice_wonderland');
assert.equal(releaseIssue(mixed), null);
assert.equal(releaseWarning(mixed).code, 'public_pack_hidden');
const userCase = summarizeRecords([aStory(1), aPack(0)], 'alice_wonderland');
assert.equal(releaseIssue(userCase), null);
assert.equal(releaseWarning(userCase).code, 'gray_pack_public');
assert.equal(userCase.betaVisible,true); assert.equal(userCase.visible,false);
assert.deepStrictEqual(mixed.gateRecords.map(r => r.isDeleted), ['0','1']);
const conflict = summarizeRecords([aStory(0), aPack(1), aPack(0)], 'alice_wonderland');
assert.equal(releaseIssue(conflict), null);
assert.equal(releaseWarning(conflict).code, 'pack_conflict');
const storyConflict = summarizeRecords([aStory(0),aStory(1),aPack(0)], 'alice_wonderland');
assert.equal(releaseIssue(storyConflict).code,'story_conflict');
assert.equal(releaseIssue(partial).code, 'read_failed');
partial.queryFailure = {recordType:'CD_Playbook', code:'NOT_AUTHENTICATED'};
assert(releaseIssue(partial).message.includes('CD_Playbook / NOT_AUTHENTICATED'));
const uuid = rec('CD_Story', 'uuid-01', {CD_isDeleted:fv(0)});
const legacySummary = summarizeTemplate([uuid], 'legacy_alice', true);
assert.equal(releaseState(legacySummary, true), 'published', '存量 UUID 回读不能错误归成未发布');
assert.equal(legacySummary.gateRecords[0].recordName, 'uuid-01');
console.log('OK  异常原因 / 双门实际字段 / 存量 UUID 精确归组');


// ---- 模板 vs Development 漂移（防保存未写入就发布旧版）----
const { templateDrift } = require('../lib/studio');
function devFromOps(ops, mutate) {
  const all = ops.map(o => JSON.parse(JSON.stringify(o.record)));
  if (mutate) mutate(all);
  const byType = {}; all.forEach(r => { (byType[r.recordType] = byType[r.recordType] || []).push(r); });
  ['CD_Story','CD_StoryCharacter','CD_Playbook','CD_EventAgent','CD_StoryLocalePack'].forEach(t => { byType[t] = byType[t] || []; });
  return { all, byType, names: new Set(all.map(r => r.recordName)) };
}
const driftOps = buildOperations(sample, { number: 9, isDeleted: 0, now: 111 });
assert.equal(templateDrift(sample, { status: 'testing' }, devFromOps(driftOps)).drift, false, '已写入版不应报漂移（CD_createdAt 忽略）');
const renamed = JSON.parse(JSON.stringify(sample)); renamed.title = '新标题';
const dRenamed = templateDrift(renamed, { status: 'testing' }, devFromOps(driftOps));
assert.equal(dRenamed.drift, true, '改名未写入应报漂移');
assert.equal(dRenamed.templateTitle, '新标题');
assert(dRenamed.diff.some(x => x.fields.includes('CD_title')), '漂移应指出 CD_title');
const dMissing = templateDrift(sample, { status: 'testing' }, devFromOps(driftOps.slice(1)));
assert.equal(dMissing.drift, true, 'dev 缺记录应报漂移');
const dExtra = templateDrift(sample, { status: 'testing' }, devFromOps(driftOps, all =>
  all.push({ recordType: 'CD_StoryCharacter', recordName: 'char_old', fields: {} })));
assert.equal(dExtra.drift, false, 'dev 多余记录只提示不拦截');
assert.equal(dExtra.extra.length, 1);
console.log('OK  模板漂移比对：一致不报 / 改名未写入拦截 / 缺记录拦截 / 多余记录不拦截');


console.log('\n全部本地自测通过');

// Offline integration: bulk read failure must remain non-publishable and report the specific type.
(async () => {
  const { visibilityMap } = require('../lib/studio');
  const orig = cloudkit.queryAll;
  try {
    cloudkit.queryAll = async (type, env) => {
      if (type === 'CD_Story') return [aStory(0), uuid];
      if (type === 'CD_StoryLocalePack') return [aPack(1)];
      return [];
    };
    const list = await visibilityMap(['alice_wonderland','legacy_alice'], {'uuid-01':'legacy_alice'}, ['legacy_alice']);
    assert.equal(list.items.alice_wonderland.prod.releaseIssue, null);
    assert.equal(list.items.alice_wonderland.prod.releaseWarning.code, 'public_pack_hidden');
    assert.equal(list.items.legacy_alice.prod.releaseIssue, null);
    cloudkit.queryAll = async (type, env) => {
      if (env === 'production' && type === 'CD_Playbook') throw Object.assign(Error('mock read error'), {serverErrorCode:'NOT_AUTHENTICATED'});
      return type === 'CD_Story' ? [aStory(0)] : [];
    };
    const failed = await visibilityMap(['alice_wonderland'], {});
    assert.equal(failed.partial, true);
    assert.equal(failed.items.alice_wonderland.prod.releaseIssue.code, 'read_failed');
    assert.deepStrictEqual(failed.failures.prod, {recordType:'CD_Playbook',code:'NOT_AUTHENTICATED'});
    assert.equal(releaseState(failed.items.alice_wonderland.prod), 'error');
    console.log('OK  批量可见性 API：双门冲突、合法存量、Production 读取失败（具体类型 / 错误码）');
  } finally { cloudkit.queryAll = orig; }
})().catch(e => { console.error(e); process.exitCode = 1; });
