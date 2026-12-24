'use strict';
const { json, method, wrap } = require('../lib/http');
const { requireUser } = require('../lib/auth');
const studio = require('../lib/studio');

// 工作台批量只读：每个模板在 development / production 的写入与「数据层可见性」。
// 查询失败由 studio.visibilityMap 标记 partial，前端降级为「未知」，不阻塞模板列表。
module.exports = wrap(async (req, res) => {
  if (!method(req, res, ['GET'])) return;
  if (!requireUser(req, res)) return;
  const slugs = (await studio.templates()).map(t => t.slug);
  return json(res, 200, await studio.visibilityMap(slugs));
});
