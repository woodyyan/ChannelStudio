'use strict';
// 不联网的本地自测：校验规则 + ID 自动关联 + operations 生成 + 可选 Playbook。
const assert = require('assert');
const { validateTemplate } = require('../lib/validate');
const { buildOperations, names } = require('../lib/schema');
const sample = require('../examples/midnight_bakery.json');

const vr = validateTemplate(sample);
assert(vr.ok, '示例模板应通过校验: ' + JSON.stringify(vr.errors));
console.log('OK  R1-R14 校验通过（' + vr.checks.length + ' 条）');

const n = names(sample);
assert.equal(n.story, 'story_midnight_bakery');
assert.equal(n.characters.owner, 'char_midnight_bakery_owner');
console.log('OK  recordName 推导: ' + n.story + ' / ' + n.characters.owner);

const ops = buildOperations(sample, { number: 9, isDeleted: 0, now: 1765785600000 });
const byType = {};
ops.forEach(o => { byType[o.record.recordType] = (byType[o.record.recordType] || 0) + 1; });
assert.deepStrictEqual(byType, { CD_Story: 1, CD_StoryCharacter: 2, CD_Playbook: 2, CD_EventAgent: 1 }, '记录数不符: ' + JSON.stringify(byType));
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

const noPb = JSON.parse(JSON.stringify(sample));
noPb.playbooksEnabled = false;
const ops2 = buildOperations(noPb, { number: 9, isDeleted: 1 });
assert(!ops2.some(o => o.record.recordType === 'CD_Playbook'), '关闭 Playbook 后不应生成 CD_Playbook');
// CD_EventAgent 无 isDeleted 字段（App 侧也没有），隐藏由 Story 的 isDeleted 控制
assert(ops2.filter(o => o.record.fields.CD_isDeleted).every(o => o.record.fields.CD_isDeleted.value === 1), '草稿应全部 isDeleted=1');
console.log('OK  Playbook 整表可选 + 草稿 isDeleted=1');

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

console.log('\n全部本地自测通过');
