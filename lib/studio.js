'use strict';

const crypto = require('crypto');
const config = require('./config');
const gh = require('./github');
const ck = require('./cloudkit');
const schema = require('./schema');
const { validateTemplate } = require('./validate');
const { issueConfirm, verifyConfirm } = require('./auth');
const { slugOfRecord, slugFromCharacterId, summarizeRecords, emptyEnv } = require('./visibility');

function normFields(r) {
  const fields = r.fields || {};
  return Object.keys(fields).sort().map(k => [k, fields[k] && typeof fields[k] === 'object' && 'value' in fields[k] ? fields[k].value : fields[k]]);
}
function hashOf(records) {
  const payload = records.slice().sort((a, b) => String(a.recordName).localeCompare(String(b.recordName)))
    .map(r => ({ recordName: r.recordName, recordType: r.recordType, fields: normFields(r) }));
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, 16);
}
function fail(msg, status = 400) { throw Object.assign(new Error(msg), { status }); }

async function load(slug) {
  const t = await gh.getTemplate(slug);
  if (!t) fail('模板不存在: ' + slug, 404);
  const m = await gh.getMeta(slug);
  return { template: t.template, sha: t.sha, meta: m.meta, metaSha: m.sha };
}

async function preview(template) {
  const result = validateTemplate(template);
  if (!result.ok) return { ...result, operations: [], target: 'development' };
  const slug = schema.slugId(template);
  const dev = await ck.readTemplate(config.dev, slug);
  const existingStory = dev.byType['CD_Story'][0];
  const number = template.number ? Number(template.number) :
    (existingStory ? Number(ck.fieldValue(existingStory, 'CD_number')) || 1 : await ck.maxStoryNumber(config.dev) + 1);
  const operations = schema.buildOperations(template, { number, isDeleted: 0, existingNames: dev.names });
  return { ...result, operations, target: 'development', number, slug };
}

async function apply(slug, actor) {
  if (slug === config.sampleId) fail(config.sampleId + ' 是参考样例，禁止写入 Development；请先修改模板 id');
  const { template, meta } = await load(slug);
  const vr = validateTemplate(template);
  if (!vr.ok) fail('校验未通过，无法写入: ' + vr.errors.map(e => e.code + ' ' + e.msg).join('; '));
  if (schema.slugId(template) !== slug) fail('模板 id 与文件名不一致');

  const dev = await ck.readTemplate(config.dev, slug);
  const existingStory = dev.byType['CD_Story'][0];
  const number = template.number ? Number(template.number) :
    (existingStory ? Number(ck.fieldValue(existingStory, 'CD_number')) || 1 : await ck.maxStoryNumber(config.dev) + 1);
  const isDeleted = meta.status === 'draft' ? 1 : 0;
  const operations = schema.buildOperations(template, { number, isDeleted, existingNames: dev.names });

  // 顺序刻意：先落 GitHub 快照（可重放），再写不可回滚的 CloudKit development
  const version = (meta.version || 0) + 1;
  await gh.putFile('snapshots/' + slug + '/v' + version + '.json', JSON.stringify(template, null, 2) + '\n', null,
    'snapshot(' + slug + '): v' + version + ' · ' + actor.name, actor);
  const saved = await ck.modify(operations, config.dev);
  const after = await ck.readTemplate(config.dev, slug);

  const next = { ...meta, version, lastApplied: new Date().toISOString(), appliedBy: actor.name };
  await gh.putMeta(slug, next, (await gh.getMeta(slug)).sha, actor);
  await gh.appendAudit({ action: 'apply', slug, env: 'development', recordCount: saved.length, isDeleted, snapshotId: 'v' + version }, actor);
  return { slug, env: 'development', isDeleted, number, recordCount: saved.length, hash: hashOf(after.all), version };
}

async function confirm(slug, actor, input) {
  const { template, meta } = await load(slug);
  const vr = validateTemplate(template);
  if (!vr.ok) fail('模板校验未通过，不能发布');
  if (meta.status === 'draft') fail('草稿不允许发布，请先定稿');
  if (meta.status !== 'testing' && meta.status !== 'published') fail('请先在 Development 标记为「已测试」');
  if (input.checked !== true) fail('请勾选已测试确认');
  if (String(input.typedSlug || '').trim() !== slug) fail('输入的 slug 不匹配');
  const dev = await ck.readTemplate(config.dev, slug);
  if (!dev.all.length) fail('Development 中没有该频道的记录，请先写入 Development');
  // 角色级 CD_isDeleted=1 是编辑器里主动下线单个角色，允许随发布复制；其余记录隐藏仍拦截
  if (dev.all.some(r => r.recordType !== 'CD_StoryCharacter' && Number(ck.fieldValue(r, 'CD_isDeleted')) === 1)) fail('存在隐藏记录，请先定稿并重新写入 Development');
  const hash = hashOf(dev.all);
  const devEnv = summarizeRecords(dev.all, slug);
  return { token: issueConfirm(slug, actor.user, hash), devHash: hash, recordCount: dev.all.length, devVisible: devEnv.visible };
}

async function publish(slug, actor, token) {
  if (slug === config.sampleId) fail(config.sampleId + ' 是参考样例，禁止发布到 Production；请先修改模板 id');
  const { meta } = await load(slug);
  if (meta.status === 'draft') fail('草稿不允许发布');
  if (meta.status !== 'testing' && meta.status !== 'published') fail('请先标记为「已测试」');

  // payload 100% 来自 development 回读，不接受前端任何字段值
  const dev = await ck.readTemplate(config.dev, slug);
  if (!dev.all.length) fail('Development 中没有该频道的记录');
  const devHash = hashOf(dev.all);
  if (!verifyConfirm(token, slug, actor.user, devHash)) fail('二次确认令牌无效或已过期，请重新确认', 403);

  const prod = await ck.readTemplate(config.prod, slug);
  const prodNames = prod.names;
  const operations = [];
  config.recordTypes.forEach(rt => {
    dev.byType[rt].forEach(r => operations.push({
      operationType: prodNames.has(r.recordName) ? 'forceReplace' : 'create',
      record: { recordType: rt, recordName: r.recordName, fields: r.fields },
    }));
  });
  if (!operations.length) fail('没有可发布的记录');

  const saved = await ck.modify(operations, config.prod);
  const after = await ck.readTemplate(config.prod, slug);
  const consistent = hashOf(after.all) === devHash;

  const next = { ...meta, status: 'published', lastPublished: new Date().toISOString(), publishedBy: actor.name };
  await gh.putMeta(slug, next, (await gh.getMeta(slug)).sha, actor);
  await gh.appendAudit({ action: 'publish', slug, env: 'production', recordCount: saved.length, consistent, hash: devHash }, actor);
  return { slug, env: 'production', recordCount: saved.length, consistent, hash: devHash };
}

async function status(slug) {
  const [dev, prod] = await Promise.all([
    ck.readTemplate(config.dev, slug), ck.readTemplate(config.prod, slug),
  ]);
  const devMap = new Map(dev.all.map(r => [r.recordName, r]));
  const prodMap = new Map(prod.all.map(r => [r.recordName, r]));
  const diff = [];
  devMap.forEach((r, name) => {
    const p = prodMap.get(name);
    if (!p) diff.push({ recordName: name, kind: '新增', field: '整条记录', dev: '存在', prod: '缺失' });
    else {
      const a = JSON.stringify(normFields(r)), b = JSON.stringify(normFields(p));
      if (a !== b) diff.push({ recordName: name, kind: '变更', field: 'fields', dev: a, prod: b });
    }
  });
  const drift = [];
  prodMap.forEach((r, name) => { if (!devMap.has(name)) drift.push({ recordName: name, kind: '异常漂移' }); });
  const devEnv = summarizeRecords(dev.all, slug);
  const prodEnv = summarizeRecords(prod.all, slug);
  return {
    slug, devCount: dev.all.length, prodCount: prod.all.length,
    devHash: hashOf(dev.all), prodHash: hashOf(prod.all),
    devVisible: devEnv.visible, prodVisible: prodEnv.visible,
    devEnv, prodEnv,
    consistent: diff.length === 0 && drift.length === 0,
    diff, drift,
  };
}

/// 工作台批量可见性：固定 5 recordType × 2 环境次查询，按 slug 归组，失败只标记 partial。
async function visibilityMap(slugs) {
  const items = {};
  slugs.forEach(s => { items[s] = { dev: emptyEnv(), prod: emptyEnv() }; });
  let partial = false;
  const failed = new Set();
  for (const env of [config.dev, config.prod]) {
    const key = env === config.prod ? 'prod' : 'dev';
    const bucket = {};
    try {
      for (const rt of config.recordTypes) {
        const rows = await ck.queryAll(rt, env, { tolerateMissing: rt === 'CD_StoryLocalePack' });
        for (const r of rows) {
          const slug = slugOfRecord(r, rt) || slugFromCharacterId(r, slugs);
          if (!slug || !items[slug]) continue;
          (bucket[slug] = bucket[slug] || []).push({ ...r, _slug: slug });
        }
      }
    } catch (e) {
      console.error('[visibility] ' + env + ' 查询失败: ' + e.message);
      partial = true;
      failed.add(key);
    }
    const unknown = failed.has(key);
    for (const slug of slugs) items[slug][key] = summarizeRecords(bucket[slug] || [], slug, unknown);
  }
  return { items, partial };
}

async function templates() {
  const files = await gh.listTemplates();
  const slugs = files.filter(x => x.type === 'file' && x.name.endsWith('.json')).map(f => f.name.replace(/\.json$/, ''));
  const list = await Promise.all(slugs.map(async slug => {
    const [t, m] = await Promise.all([gh.getTemplate(slug), gh.getMeta(slug)]);
    if (!t) return null;
    return { slug, title: t.template.title || slug, sha: t.sha, meta: m.meta,
      locale: schema.localeOf(t.template), regions: schema.regionsOf(t.template),
      playbooks: schema.playbooksEnabled(t.template), characters: (t.template.characters || []).length };
  }));
  return list.filter(Boolean);
}

module.exports = { load, preview, apply, confirm, publish, status, templates, visibilityMap, hashOf };
