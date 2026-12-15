'use strict';
const { json, readBody, method, wrap } = require('../lib/http');
const { requireUser } = require('../lib/auth');
const studio = require('../lib/studio');

module.exports = wrap(async (req, res) => {
  if (!method(req, res, ['POST'])) return;
  if (!requireUser(req, res)) return;
  const { template } = await readBody(req);
  return json(res, 200, await studio.preview(template)); // 纯计算 + 云端只读，绝不写入
});
