'use strict';
const { json, method, wrap } = require('../lib/http');
const { clearCookie } = require('../lib/auth');

module.exports = wrap(async (req, res) => {
  if (!method(req, res, ['POST'])) return;
  res.setHeader('Set-Cookie', clearCookie());
  return json(res, 200, { ok: true });
});
