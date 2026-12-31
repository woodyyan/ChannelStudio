'use strict';
const { json, readBody, method, wrap } = require('../lib/http');
const { requirePublisher } = require('../lib/auth');
const studio = require('../lib/studio');

// 唯一写 development 的入口；生产环境没有对应方法
module.exports = wrap(async (req, res) => {
  if (!method(req, res, ['POST'])) return;
  const actor = requirePublisher(req, res); if (!actor) return;
  const { slug } = await readBody(req);
  if (!slug) return json(res, 400, { error: '缺 slug' });
  return json(res, 200, await studio.apply(slug, actor));
});
