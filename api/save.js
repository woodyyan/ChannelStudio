'use strict';
const { json, readBody, method, wrap } = require('../lib/http');
const config = require('../lib/config');
const { requireUser } = require('../lib/auth');
const { validateTemplate } = require('../lib/validate');
const { slugId } = require('../lib/schema');
const gh = require('../lib/github');

module.exports = wrap(async (req, res) => {
  if (!method(req, res, ['POST'])) return;
  const actor = requireUser(req, res); if (!actor) return;
  const { template, sha, status } = await readBody(req);
  if (template && slugId(template) === config.sampleId) return json(res, 400, { error: config.sampleId + ' 是参考样例，禁止保存；请先修改模板 id' });
  const vr = validateTemplate(template);
  if (!vr.ok) return json(res, 400, { error: '校验未通过', errors: vr.errors, checks: vr.checks });
  const slug = slugId(template);
  // 新建 / 导入 / 载入样例后前端没有 sha；若远端同名文件已存在，Contents API 更新必带 blob sha。
  // 服务端补读一次，避免 GitHub 422 "sha" wasn't supplied；仍以刚读到的 sha 作乐观锁基准。
  let effectiveSha = sha || null;
  if (!effectiveSha) {
    const existing = await gh.getFile('templates/' + slug + '.json');
    if (existing) effectiveSha = existing.sha;
  }
  let saved;
  try {
    saved = await gh.saveTemplate(slug, template, effectiveSha, actor);
  } catch (e) {
    if (e.status === 409 || e.githubStatus === 409 || e.githubStatus === 422)
      return json(res, 409, { error: '他人已更新该模板（sha 冲突），请刷新后重试', conflict: true });
    throw e;
  }
  if (status === 'draft' || status === 'testing') {
    const m = await gh.getMeta(slug);
    await gh.putMeta(slug, { ...m.meta, status }, m.sha, actor);
    await gh.appendAudit({ action: 'status:' + status, slug, env: 'development', recordCount: 0 }, actor);
  }
  await gh.appendAudit({ action: 'save', slug, env: 'development', recordCount: 0, snapshotId: saved.commit }, actor);
  return json(res, 200, { ok: true, slug, sha: saved.sha, commit: saved.commit, checks: vr.checks });
});
