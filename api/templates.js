'use strict';
const { json, method, wrap } = require('../lib/http');
const { requireUser } = require('../lib/auth');
const gh = require('../lib/github');
const studio = require('../lib/studio');

module.exports = wrap(async (req, res) => {
  if (!method(req, res, ['GET'])) return;
  if (!requireUser(req, res)) return;
  const slug = (req.query && req.query.slug) || new URL(req.url, 'http://x').searchParams.get('slug');
  if (slug) {
    const t = await gh.getTemplate(slug);
    if (!t) return json(res, 404, { error: '模板不存在: ' + slug });
    const m = await gh.getMeta(slug);
    return json(res, 200, { slug, template: t.template, sha: t.sha, meta: m.meta });
  }
  return json(res, 200, { templates: await studio.templates() });
});
