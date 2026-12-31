'use strict';
const { json, readBody, method, wrap } = require('../lib/http');
const config = require('../lib/config');
const { requirePublisher } = require('../lib/auth');
const { validateTemplate } = require('../lib/validate');
const { slugId } = require('../lib/schema');
const gh = require('../lib/github');

module.exports = wrap(async (req, res) => {
  if (!method(req, res, ['POST'])) return;
  const actor = requirePublisher(req, res); if (!actor) return;
  const { template, sha, status } = await readBody(req);
  if (template && slugId(template) === config.sampleId) return json(res, 400, { error: config.sampleId + ' 是参考样例，禁止保存；请先修改模板 id' });
  const vr = validateTemplate(template);
  if (!vr.ok) return json(res, 400, { error: '校验未通过', errors: vr.errors, checks: vr.checks });
  const slug = slugId(template);
  // 新建/样例/导入填已有 slug 且无 sha 时禁止覆盖已有频道（防降级已发布）
  if (!sha && await gh.getTemplate(slug)) return json(res, 409, { error: '模板 ' + slug + ' 已存在，请从工作台打开它编辑，不要新建覆盖', conflict: true });
  // 新建 / 导入 / 载入样例后前端没有 sha；补读兜底已下沉到 gh.putFile，此处无需重复。
  let saved;
  try {
    saved = await gh.saveTemplate(slug, template, sha || null, actor);
  } catch (e) {
    if (e.status === 409 || e.githubStatus === 409 || e.githubStatus === 422)
      return json(res, 409, { error: '他人已更新该模板（sha 冲突），请刷新后重试', conflict: true });
    throw e;
  }
  // 每次保存都补写 meta.updatedAt，供工作台「更新时间 + 版本」显示；status 仅在传入时变更
  const m = await gh.getMeta(slug);
  const nowIso = new Date().toISOString();
  const nextMeta = { ...m.meta, updatedAt: nowIso, lastSavedAt: nowIso };
  if ((status === 'draft' || status === 'testing') && m.meta.status !== 'beta' && m.meta.status !== 'published') nextMeta.status = status;
  await gh.putMeta(slug, nextMeta, m.sha, actor);
  if (status === 'draft' || status === 'testing') {
    await gh.appendAudit({ action: 'status:' + status, slug, env: 'development', recordCount: 0 }, actor);
  }
  await gh.appendAudit({ action: 'save', slug, env: 'development', recordCount: 0, snapshotId: saved.commit }, actor);
  return json(res, 200, { ok: true, slug, sha: saved.sha, commit: saved.commit, checks: vr.checks });
});
