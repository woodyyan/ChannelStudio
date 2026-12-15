'use strict';
const { json, method, wrap } = require('../lib/http');
const { requireUser } = require('../lib/auth');
const studio = require('../lib/studio');

module.exports = wrap(async (req, res) => {
  if (!method(req, res, ['GET'])) return;
  if (!requireUser(req, res)) return;
  const slug = (req.query && req.query.slug) || new URL(req.url, 'http://x').searchParams.get('slug');
  if (!slug) return json(res, 400, { error: '缺 slug' });
  return json(res, 200, await studio.status(slug));
});
