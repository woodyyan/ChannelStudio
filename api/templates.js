'use strict';
const { json, readBody, method, wrap } = require('../lib/http');
const { requireUser } = require('../lib/auth');
const gh = require('../lib/github');
const studio = require('../lib/studio');
const legacy = require('../lib/legacy');

module.exports = wrap(async (req, res) => {
  if (!['GET', 'POST'].includes(req.method)) { json(res, 405, { error: 'Method Not Allowed' }); return; }
  const actor = requireUser(req, res); if (!actor) return;
  if (req.method === 'POST') {
    const body = await readBody(req);
    if (body.action !== 'importLegacy') return json(res, 400, { error: '未知 action' });
    const r = await legacy.importMany(body.storyNames, actor);
    return json(res, 200, r);
  }
  const query = req.query || Object.fromEntries(new URL(req.url, 'http://x').searchParams);
  // 原 /api/visibility 已并入此处（Vercel Hobby 函数数上限 12）：
  // 工作台批量只读，每个模板在 development / production 的写入与「数据层可见性」。
  if (query.view === 'legacy') {
    return json(res, 200, { items: await legacy.list() });
  }
  if (query.view === 'visibility') {
    const list = await studio.templates();
    const slugs = list.map(t => t.slug);
    const legacyMap = {};
    list.forEach(t => (t.recordNames || []).forEach(n => { legacyMap[n] = t.slug; }));
    return json(res, 200, await studio.visibilityMap(slugs, legacyMap, list.filter(t => t.legacy).map(t => t.slug)));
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
