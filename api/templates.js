'use strict';
const { json, method, wrap } = require('../lib/http');
const { requireUser } = require('../lib/auth');
const gh = require('../lib/github');
const studio = require('../lib/studio');

module.exports = wrap(async (req, res) => {
  if (!method(req, res, ['GET'])) return;
  if (!requireUser(req, res)) return;
  const query = req.query || Object.fromEntries(new URL(req.url, 'http://x').searchParams);
  // 原 /api/visibility 已并入此处（Vercel Hobby 函数数上限 12）：
  // 工作台批量只读，每个模板在 development / production 的写入与「数据层可见性」。
  if (query.view === 'visibility') {
    const slugs = (await studio.templates()).map(t => t.slug);
    return json(res, 200, await studio.visibilityMap(slugs));
  }
  const slug = query.slug;
  if (slug) {
    const t = await gh.getTemplate(slug);
    if (!t) return json(res, 404, { error: '模板不存在: ' + slug });
    const m = await gh.getMeta(slug);
    return json(res, 200, { slug, template: t.template, sha: t.sha, meta: m.meta });
  }
  return json(res, 200, { templates: await studio.templates() });
});
