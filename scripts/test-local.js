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

console.log('\n全部本地自测通过');
