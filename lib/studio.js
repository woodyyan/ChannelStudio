'use strict';

const crypto = require('crypto');
const config = require('./config');
const gh = require('./github');
const ck = require('./cloudkit');
const schema = require('./schema');
const announcements = require('./channel-announcements');
const { validateTemplate } = require('./validate');
const { issueConfirm, verifyConfirm } = require('./auth');
const { slugOfRecord, slugFromCharacterId, summarizeRecords, summarizeTemplate, emptyEnv, releaseState, releaseIssue, releaseWarning } = require('./visibility');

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

// ---- 模板 vs Development 漂移（防「保存≠写入」时发布旧版）----
// 期望记录 = apply() 将要写入的内容（buildOperations 同一事实源）；忽略每次写入都变的 CD_createdAt。
const DRIFT_IGNORE_FIELDS = new Set(['CD_createdAt']);
function driftFieldMap(record) {
  const out = {};
  Object.entries((record && record.fields) || {}).forEach(([k, raw]) => {
    if (DRIFT_IGNORE_FIELDS.has(k)) return;
    const val = raw && typeof raw === 'object' && 'value' in raw ? raw.value : raw;
    if (val === undefined || val === null) return;
    out[k] = typeof val === 'boolean' ? (val ? 1 : 0) : val;
  });
  return out;
}
function driftValueEq(a, b) {
  if (a === b) return true;
  if ((typeof a === 'number' || typeof a === 'string') && (typeof b === 'number' || typeof b === 'string'))
    return String(a) === String(b);
  return JSON.stringify(a) === JSON.stringify(b);
}
/// 返回 { drift, diff, extra, templateTitle, devTitle }。
/// drift 只由「期望记录在 dev 缺失或字段不一致」触发（重新写入可修复）；
/// dev 多出的记录（模板已删角色等）写入也删不掉，只列入 extra 提示、不拦截发布。
function templateDrift(template, meta, dev) {
  const existingStory = dev.byType['CD_Story'][0];
  const number = template.number ? Number(template.number) :
    (existingStory ? Number(ck.fieldValue(existingStory, 'CD_number')) || 1 : 1);
  const isDeleted = 0; // 发布链路中 Dev 双门恒显示，灰度隐藏只发生在 Production
  const ops = schema.buildOperations(template, { number, isDeleted, existingNames: dev.names });
  // 存量频道 playbook 的真实 recordName 在 legacy 名单里，buildOperations 生成的是新名，比对时对齐旧名避免误报
  if (schema.isLegacy(template)) {
    const legacyPbs = schema.names(template).playbooks;
    let i = 0;
    ops.forEach(o => { if (o.record.recordType === 'CD_Playbook' && legacyPbs[i]) o.record.recordName = legacyPbs[i++].name; });
  }
  const devMap = new Map(dev.all.map(r => [r.recordName, r]));
  const diff = [];
  const expectedNames = new Set();
  ops.forEach(o => {
    const exp = o.record;
    expectedNames.add(exp.recordName);
    const got = devMap.get(exp.recordName);
    if (!got) { diff.push({ recordName: exp.recordName, recordType: exp.recordType, kind: '未写入', fields: [] }); return; }
    const a = driftFieldMap(exp), b = driftFieldMap(got);
    const fields = [...new Set([...Object.keys(a), ...Object.keys(b)])]
      .filter(k => !driftValueEq(a[k], b[k]));
    if (fields.length) diff.push({ recordName: exp.recordName, recordType: exp.recordType, kind: '不一致', fields });
  });
  const extra = dev.all.filter(r => !expectedNames.has(r.recordName))
    .map(r => ({ recordName: r.recordName, recordType: r.recordType, kind: 'Development 多余记录' }));
  return {
    drift: diff.length > 0, diff, extra,
    templateTitle: template.title || '',
    devTitle: existingStory ? String(ck.fieldValue(existingStory, 'CD_title') || '') : '',
  };
}
function assertNoTemplateDrift(template, meta, dev) {
  const d = templateDrift(template, meta, dev);
  if (!d.drift) return d;
  const first = d.diff.slice(0, 3).map(x => x.recordName + (x.fields.length ? '（' + x.fields.join('、') + '）' : '（未写入）')).join('；');
  const titleNote = d.templateTitle !== d.devTitle
    ? '模板标题「' + d.templateTitle + '」≠ Development 标题「' + (d.devTitle || '（无）') + '」。' : '';
  fail('模板有未同步的修改（' + d.diff.length + ' 条记录不一致：' + first + '）。' + titleNote +
    '请先点「更新灰度版 / 更新已发布版」同步后再正式发布', 409);
}

// 存量频道模板：按导入时记下的原 recordName 读取 CloudKit（不新建记录）
function ckOpts(template) {
  if (!template || !template.legacy || !template.legacy.recordNames) return undefined;
  const n = schema.names(template);
  const names = new Set([n.story, ...Object.values(n.characters), ...n.playbooks.map(p => p.name)]);
  if (n.localePack) names.add(n.localePack);
  if (n.agent) names.add(n.agent);
  return { storyName: n.story, names };
}

// 发布到 Production 时仅这两类记录的 CD_isDeleted 随目标可见性变更，其余原样复制。
const GATE_TYPES = new Set(['CD_Story', 'CD_StoryLocalePack']);
const PUBLISHABLE = ['testing', 'beta', 'published'];
function normMode(mode) {
  if (!['beta', 'public', 'hide'].includes(mode)) fail('发布模式无效，应为灰度、正式发布或明确下架');
  return mode;
}
/// 只允许可声明的 0/1 值。公开时双门强制为 0；灰度/下架主记录为 1，语言包可选。
function normPackHidden(mode, value) {
  if (value === undefined || value === null) return mode === 'public' ? 0 : 1;
  if (value !== 0 && value !== 1) fail('语言包可见状态只允许数字 0 或 1');
  if (mode === 'public' && value !== 0) fail('正式发布时语言包必须为 0（公开）');
  return value;
}
/// 默认模式兼容既有令牌及向导；自定义灰度语言包 0 必须单独绑定到确认令牌。
function confirmMode(mode, packHidden) {
  return mode !== 'public' && packHidden === 0 ? mode + ':pack0' : mode;
}
function prodFields(record, mode, packHidden) {
  if (!GATE_TYPES.has(record.recordType)) return record.fields;
  const value = record.recordType === 'CD_Story' ? (mode === 'public' ? 0 : 1) : packHidden;
  return { ...record.fields, CD_isDeleted: { value } };
}
/// 转公开时与 betaHash 比对：不一致只警告不拦截（操作者可能有意带新内容公开），警告随返回值带出。
function betaHashWarning(meta, mode, devHash) {
  if (mode !== 'public' || meta.status !== 'beta' || !meta.betaHash || meta.betaHash === devHash) return null;
  return 'Development 内容已变更，与测试版（betaHash ' + meta.betaHash + '）不同，本次公开的不是测过的那一版';
}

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
  const dev = await ck.readTemplate(config.dev, slug, ckOpts(template));
  const existingStory = dev.byType['CD_Story'][0];
  const number = template.number ? Number(template.number) :
    (existingStory ? Number(ck.fieldValue(existingStory, 'CD_number')) || 1 : await ck.maxStoryNumber(config.dev) + 1);
  const operations = schema.buildOperations(template, { number, isDeleted: 0, existingNames: dev.names });
  return { ...result, operations, target: 'development', number, slug, legacy: schema.isLegacy(template) };
}

async function apply(slug, actor) {
  if (slug === config.sampleId) fail(config.sampleId + ' 是参考样例，禁止写入 Development；请先修改模板 id');
  const { template, meta } = await load(slug);
  const vr = validateTemplate(template);
  if (!vr.ok) fail('校验未通过，无法写入: ' + vr.errors.map(e => e.code + ' ' + e.msg).join('; '));
  if (schema.slugId(template) !== slug) fail('模板 id 与文件名不一致');

  const opt = ckOpts(template);
  const dev = await ck.readTemplate(config.dev, slug, opt);
  const existingStory = dev.byType['CD_Story'][0];
  const number = template.number ? Number(template.number) :
    (existingStory ? Number(ck.fieldValue(existingStory, 'CD_number')) || 1 : await ck.maxStoryNumber(config.dev) + 1);
  const isDeleted = 0;
  const operations = schema.buildOperations(template, { number, isDeleted, existingNames: dev.names });

  // 顺序刻意：先落 GitHub 快照（可重放），再写不可回滚的 CloudKit development
  const version = (meta.version || 0) + 1;
  await gh.putFile('snapshots/' + slug + '/v' + version + '.json', JSON.stringify(template, null, 2) + '\n', null,
    'snapshot(' + slug + '): v' + version + ' · ' + actor.name, actor);
  const saved = await ck.modify(operations, config.dev);
  const after = await ck.readTemplate(config.dev, slug, opt);

  const now = new Date().toISOString();
  const next = { ...meta, version, lastApplied: now, appliedBy: actor.name, updatedAt: now };
  await gh.putMeta(slug, next, (await gh.getMeta(slug)).sha, actor);
  await gh.appendAudit({ action: 'apply', slug, env: 'development', recordCount: saved.length, isDeleted, snapshotId: 'v' + version }, actor);
  return { slug, env: 'development', isDeleted, number, recordCount: saved.length, hash: hashOf(after.all), version };
}

/// 服务端按 Production 当前三状态校验 mode，防过期页面降级已发布 / 跳过灰度直接公开。
function assertReleaseMode(template, prod, mode) {
  const legacy = schema.isLegacy(template);
  const env = summarizeTemplate(prod.all, schema.slugId(template), legacy);
  const state = releaseState(env, legacy);
  if (state === 'error') {
    const issue = releaseIssue(env, legacy);
    fail(issue.message + '。' + issue.advice, 409);
  }
  if (mode === 'beta' && state === 'published') fail('该频道已正式发布，不能降回灰度；请点「更新已发布版」', 409);
  if (mode === 'public' && state === 'unpublished') fail('该频道尚未灰度，不能直接正式发布；请先开始灰度', 409);
  if (mode === 'hide' && state !== 'published') fail('只能明确下架当前已公开的频道；状态已变化，请刷新', 409);
  return state;
}
async function confirm(slug, actor, input) {
  const mode = normMode(input && input.mode);
  const packHidden = normPackHidden(mode, input && input.packHidden);
  const { template, meta } = await load(slug);
  const vr = validateTemplate(template);
  if (!vr.ok) fail('模板校验未通过，不能发布');
  if (input.checked !== true) fail('请确认发布');
  if (mode === 'hide' && input.confirmHide !== true) fail('请明确确认下架已发布频道');
  const dev = await ck.readTemplate(config.dev, slug, ckOpts(template));
  if (!dev.all.length) fail('Development 中没有该频道的记录，请先开始灰度');
  // 角色级 CD_isDeleted=1 是编辑器里主动下线单个角色，允许随发布复制；其余记录隐藏仍拦截
  if (dev.all.some(r => r.recordType !== 'CD_StoryCharacter' && Number(ck.fieldValue(r, 'CD_isDeleted')) === 1)) fail('存在隐藏记录，请先更新灰度版');
  const prod = await ck.readTemplate(config.prod, slug, ckOpts(template));
  const state = assertReleaseMode(template, prod, mode);
  if (!PUBLISHABLE.includes(meta.status) && state === 'unpublished') fail('尚未开始灰度，不能正式发布');
  const drift = assertNoTemplateDrift(template, meta, dev);
  const hash = hashOf(dev.all);
  const devEnv = summarizeTemplate(dev.all, slug, schema.isLegacy(template));
  return { token: issueConfirm(slug, actor.user, hash, confirmMode(mode, packHidden)), devHash: hash, recordCount: dev.all.length, packHidden,
    devVisible: devEnv.visible, mode, warning: betaHashWarning(meta, mode, hash),
    templateTitle: drift.templateTitle, devTitle: drift.devTitle };
}

async function publish(slug, actor, token, mode, requestedPackHidden) {
  mode = normMode(mode);
  const packHidden = normPackHidden(mode, requestedPackHidden);
  if (slug === config.sampleId) fail(config.sampleId + ' 是参考样例，禁止发布到 Production；请先修改模板 id');
  const loaded = await load(slug);
  let meta = loaded.meta;

  // payload 100% 来自 development 回读，不接受前端任何字段值
  const { template } = loaded;
  const opt = ckOpts(template);
  const dev = await ck.readTemplate(config.dev, slug, opt);
  if (!dev.all.length) fail('Development 中没有该频道的记录');
  assertNoTemplateDrift(template, meta, dev);
  const devHash = hashOf(dev.all);
  if (!verifyConfirm(token, slug, actor.user, devHash, confirmMode(mode, packHidden))) fail('二次确认令牌无效或已过期，请重新确认', 403);

  const prod = await ck.readTemplate(config.prod, slug, opt);
  const release = assertReleaseMode(template, prod, mode);
  const queueAnnouncement = announcements.shouldQueueAnnouncement({
    enabled: config.channelAnnouncementsEnabled, mode, releaseState: release,
    isLegacy: schema.isLegacy(template), pending: meta.channelAnnouncementPending,
  });
  // 首次正式公开前持久化待发状态；若写入中途故障，下次正式发布可安全重试。
  if (queueAnnouncement && meta.channelAnnouncementPending !== true) {
    meta = { ...meta, channelAnnouncementPending: true };
    await gh.putMeta(slug, meta, loaded.metaSha, actor);
  }
  const prodNames = prod.names;
  const operations = [];
  config.recordTypes.forEach(rt => {
    dev.byType[rt].forEach(r => operations.push({
      operationType: prodNames.has(r.recordName) ? 'forceReplace' : 'create',
      record: { recordType: rt, recordName: r.recordName, fields: prodFields(r, mode, packHidden) },
    }));
  });
  if (!operations.length) fail('没有可发布的记录');

  const saved = await ck.modify(operations, config.prod);
  const after = await ck.readTemplate(config.prod, slug, opt);
  // 灰度时主记录必为 1，语言包按确认值；一致性与变换后的期望记录比较。
  const expected = dev.all.map(r => ({ ...r, fields: prodFields(r, mode, packHidden) }));
  const consistent = hashOf(after.all) === hashOf(expected);

  const warnings = [betaHashWarning(meta, mode, devHash)].filter(Boolean);
  const now = new Date().toISOString();
  const next = { ...meta, status: mode === 'public' ? 'published' : 'beta',
    lastPublished: now, publishedBy: actor.name, updatedAt: now };
  if (mode !== 'public') { next.betaHash = devHash; next.lastBetaPublished = next.lastPublished; }
  let announcement = { status: 'not-requested' };
  if (queueAnnouncement) {
    if (!consistent) {
      announcement = { status: 'pending' };
      warnings.push('频道回读不一致，未发送上新通知；修复后再次正式发布可重试');
    } else {
      try {
        const record = announcements.planAnnouncement(after);
        announcement = await announcements.createOnce(record, config.prod);
        next.channelAnnouncementPending = false;
        next.channelAnnouncementRecordName = announcement.recordName;
      } catch (error) {
        announcement = { status: 'pending' };
        // 正文已发布，不回滚或谎报发布失败；保留待发状态并明确提示。
        console.error('[channel-announcement] ' + slug + ': ' + error.message);
        warnings.push('频道已公开，但上新通知未确认：' + error.message + '。再次正式发布可安全重试。');
      }
    }
  }
  await gh.putMeta(slug, next, (await gh.getMeta(slug)).sha, actor);
  await gh.appendAudit({ action: mode === 'hide' ? 'hide-public' : mode === 'beta' ? 'publish-beta' : 'publish-public', slug, env: 'production',
    recordCount: saved.length, consistent, hash: devHash, mode, packHidden, announcement: announcement.status }, actor);
  return { slug, env: 'production', recordCount: saved.length, consistent, hash: devHash,
    mode, packHidden, status: next.status, warning: warnings.join('；') || null, announcement };
}

async function status(slug) {
  const tplRes = await gh.getTemplate(slug);
  if (!tplRes || !tplRes.template) fail('模板不存在: ' + slug, 404);
  const opt = ckOpts(tplRes.template);
  const [dev, prod, metaRes] = await Promise.all([
    ck.readTemplate(config.dev, slug, opt), ck.readTemplate(config.prod, slug, opt),
    gh.getMeta(slug).catch(() => ({ meta: {} })),
  ]);
  const meta = metaRes.meta || {};
  const tpl = tplRes.template;
  const legacy = schema.isLegacy(tpl);
  const devEnv = summarizeTemplate(dev.all, slug, legacy);
  const prodEnv = summarizeTemplate(prod.all, slug, legacy);
  const devMap = new Map(dev.all.map(r => [r.recordName, r]));
  const prodMap = new Map(prod.all.map(r => [r.recordName, r]));
  const diff = [];
  devMap.forEach((r, name) => {
    const p = prodMap.get(name);
    if (!p) diff.push({ recordName: name, kind: '新增', field: '整条记录', dev: '存在', prod: '缺失' });
    else {
      const a = JSON.stringify(normFields(r)), b = JSON.stringify(normFields(p));
      if (a !== b) {
        // beta 双门：仅 CD_isDeleted dev=0/prod=1 且其余字段全等 = 预期差异（测试隐藏），不算不一致。
        const strip = rec => JSON.stringify(normFields(rec).filter(([k]) => k !== 'CD_isDeleted'));
        const betaGate = releaseState(prodEnv, legacy) === 'beta' && GATE_TYPES.has(r.recordType) && strip(r) === strip(p) &&
          Number(ck.fieldValue(r, 'CD_isDeleted')) === 0 && Number(ck.fieldValue(p, 'CD_isDeleted')) === 1;
        if (betaGate) diff.push({ recordName: name, kind: '预期差异', expected: true, field: 'CD_isDeleted（测试隐藏）', dev: '0', prod: '1' });
        else diff.push({ recordName: name, kind: '变更', field: 'fields', dev: a, prod: b });
      }
    }
  });
  const drift = [];
  prodMap.forEach((r, name) => { if (!devMap.has(name)) drift.push({ recordName: name, kind: '异常漂移' }); });
  const devHash = hashOf(dev.all);
  const tDrift = tpl ? templateDrift(tpl, meta, dev)
    : { drift: false, diff: [], extra: [], templateTitle: '', devTitle: '' };
  return {
    templateDrift: tDrift.drift, needsApply: tDrift.drift,
    templateDiff: tDrift.diff, templateExtra: tDrift.extra,
    templateTitle: tDrift.templateTitle, devTitle: tDrift.devTitle,
    slug, devCount: dev.all.length, prodCount: prod.all.length,
    devHash, prodHash: hashOf(prod.all),
    devVisible: devEnv.visible, prodVisible: prodEnv.visible,
    releaseState: releaseState(prodEnv, legacy), releaseIssue: releaseIssue(prodEnv, legacy), releaseWarning: releaseWarning(prodEnv, legacy),
    devEnv, prodEnv,
    metaStatus: meta.status || 'draft', betaHash: meta.betaHash || null,
    betaHashMismatch: meta.status === 'beta' && !!meta.betaHash && meta.betaHash !== devHash,
    consistent: diff.every(x => x.expected) && drift.length === 0,
    diff, drift,
  };
}

/// 工作台批量可见性：固定 5 recordType × 2 环境次查询，按 slug 归组，失败只标记 partial。
async function visibilityMap(slugs, legacyMap, legacySlugs = []) {
  const items = {};
  slugs.forEach(s => { items[s] = { dev: emptyEnv(), prod: emptyEnv() }; });
  const legacyNames = legacyMap || {}; // recordName → slug（存量频道）
  let partial = false;
  const failed = {};
  const legacySet = new Set(legacySlugs);
  for (const env of [config.dev, config.prod]) {
    const key = env === config.prod ? 'prod' : 'dev';
    const bucket = {};
    let recordType = '';
    try {
      for (const rt of config.recordTypes) {
        recordType = rt;
        const rows = await ck.queryAll(rt, env, { tolerateMissing: rt === 'CD_StoryLocalePack' });
        for (const r of rows) {
          const slug = legacyNames[r.recordName] || slugOfRecord(r, rt) || slugFromCharacterId(r, slugs);
          if (!slug || !items[slug]) continue;
          (bucket[slug] = bucket[slug] || []).push({ ...r, _slug: slug });
        }
      }
    } catch (e) {
      console.error('[visibility] ' + env + ' 查询失败: ' + e.message);
      partial = true;
      // 只返回受控类型与错误码，不向前端泄露请求头、密钥或原始响应。
      const rawCode = String(e.serverErrorCode || e.code || e.status || 'QUERY_FAILED');
      failed[key] = { recordType, code: /^[A-Za-z0-9_-]{1,64}$/.test(rawCode) ? rawCode : 'QUERY_FAILED' };
    }
    const unknown = !!failed[key];
    for (const slug of slugs) {
      const summary = summarizeRecords(bucket[slug] || [], slug, unknown);
      if (unknown) summary.queryFailure = failed[key];
      if (key === 'prod') {
        summary.releaseIssue = releaseIssue(summary, legacySet.has(slug));
        summary.releaseWarning = releaseWarning(summary, legacySet.has(slug));
      }
      items[slug][key] = summary;
    }
  }
  return { items, partial, failures: failed };
}

function legacyRecordNames(t) {
  if (!schema.isLegacy(t)) return null;
  const n = schema.names(t);
  return [n.story, ...Object.values(n.characters), ...n.playbooks.map(p => p.name), n.localePack, n.agent].filter(Boolean);
}

async function templates() {
  const files = await gh.listTemplates();
  const slugs = files.filter(x => x.type === 'file' && x.name.endsWith('.json')).map(f => f.name.replace(/\.json$/, ''));
  const list = await Promise.all(slugs.map(async slug => {
    const [t, m] = await Promise.all([gh.getTemplate(slug), gh.getMeta(slug)]);
    if (!t) return null;
    const savedAt = Date.parse((m.meta && m.meta.lastSavedAt) || '');
    const appliedAt = Date.parse((m.meta && m.meta.lastApplied) || '');
    return { slug, title: t.template.title || slug, sha: t.sha, meta: m.meta,
      needsApply: !isNaN(savedAt) && (isNaN(appliedAt) || savedAt > appliedAt),
      locale: schema.localeOf(t.template), regions: schema.regionsOf(t.template),
      playbooks: schema.playbooksEnabled(t.template), characters: (t.template.characters || []).length,
      legacy: schema.isLegacy(t.template), recordNames: legacyRecordNames(t.template) };
  }));
  return list.filter(Boolean);
}

module.exports = { load, preview, apply, confirm, publish, status, templates, visibilityMap, hashOf, templateDrift, releaseState };