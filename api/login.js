'use strict';
const config = require('../lib/config');
const auth = require('../lib/auth');
const { json, readBody, method, wrap } = require('../lib/http');

module.exports = wrap(async (req, res) => {
  if (!method(req, res, ['POST'])) return;
  const { user, password } = await readBody(req);
  const m = config.members.find(x => x.user === user);
  if (!m || !auth.verifyPassword(password || '', m.hash)) return json(res, 401, { error: '账号或口令不正确' });
  const token = auth.sign({ user: m.user }, config.sessionSecret, 7 * 24 * 3600);
  res.setHeader('Set-Cookie', auth.sessionCookie(token, 7 * 24 * 3600));
  return json(res, 200, { user: { user: m.user, name: m.name, role: m.role } });
});
