'use strict';
const config = require('../lib/config');
const auth = require('../lib/auth');
const { json, readBody, method, wrap } = require('../lib/http');

// /api/logout 经 vercel.json rewrite 到 /api/login?action=logout（为 /api/wizard 腾出 Vercel Hobby 第 12 个函数名额），行为不变。
function isLogout(req) {
  const q = req.query || Object.fromEntries(new URL(req.url, 'http://x').searchParams);
  return q.action === 'logout' || /^\/api\/logout(\?|$)/.test(req.url || '');
}

module.exports = wrap(async (req, res) => {
  if (!method(req, res, ['POST'])) return;
  if (isLogout(req)) {
    res.setHeader('Set-Cookie', auth.clearCookie());
    return json(res, 200, { ok: true });
  }
  const { user, password } = await readBody(req);
  const m = config.members.find(x => x.user === user);
  if (!m || !auth.verifyPassword(password || '', m.hash)) return json(res, 401, { error: '账号或口令不正确' });
  const token = auth.sign({ user: m.user }, config.sessionSecret, 7 * 24 * 3600);
  res.setHeader('Set-Cookie', auth.sessionCookie(token, 7 * 24 * 3600));
  return json(res, 200, { user: { user: m.user, name: m.name, role: m.role } });
});
