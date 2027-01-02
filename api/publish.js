'use strict';
const { json, readBody, method, wrap } = require('../lib/http');
const { requirePublisher } = require('../lib/auth');
const studio = require('../lib/studio');

// 唯一写 production 的入口。只接受 slug + 确认令牌 + mode，不接受任何字段值。
module.exports = wrap(async (req, res) => {
  if (!method(req, res, ['POST'])) return;
  const actor = requirePublisher(req, res); if (!actor) return;
  const { slug, token, mode, packHidden } = await readBody(req);
  if (!slug || !token) return json(res, 400, { error: '缺 slug 或确认令牌' });
  return json(res, 200, await studio.publish(slug, actor, token, mode, packHidden));
});
