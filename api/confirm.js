'use strict';
const { json, readBody, method, wrap } = require('../lib/http');
const { requirePublisher } = require('../lib/auth');
const studio = require('../lib/studio');

module.exports = wrap(async (req, res) => {
  if (!method(req, res, ['POST'])) return;
  const actor = requirePublisher(req, res); if (!actor) return;
  const { slug, checked, mode, packHidden, confirmHide } = await readBody(req);
  return json(res, 200, await studio.confirm(slug, actor, { checked, mode, packHidden, confirmHide }));
});
