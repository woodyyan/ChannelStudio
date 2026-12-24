'use strict';

const crypto = require('crypto');
const config = require('./config');
const { parseCookies, json } = require('./http');

// 口令哈希格式：scrypt$<saltHex>$<hashHex>，用 scripts/hash-password.js 生成
function verifyPassword(password, stored) {
  const [kind, salt, expected] = String(stored || '').split('$');
  if (kind !== 'scrypt' || !salt || !expected) return false;
  const actual = crypto.scryptSync(String(password), Buffer.from(salt, 'hex'), 32).toString('hex');
  const a = Buffer.from(actual, 'hex'), b = Buffer.from(expected, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function hmac(secret, payload) {
  return crypto.createHmac('sha256', secret).update(payload).digest('base64url');
}

function sign(payload, secret, ttlSeconds) {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + ttlSeconds })).toString('base64url');
  return body + '.' + hmac(secret, body);
}

function verify(token, secret) {
  if (!token || typeof token !== 'string') return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const want = Buffer.from(hmac(secret, body));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
  let p;
  try { p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch (e) { return null; }
  if (!p.exp || p.exp < Math.floor(Date.now() / 1000)) return null;
  return p;
}

const secureFlag = () => process.env.VERCEL_ENV ? '; Secure' : ''; // 本地 vercel dev 走 http
function sessionCookie(token, maxAge) {
  return 'studio_session=' + encodeURIComponent(token) +
    '; Path=/; HttpOnly' + secureFlag() + '; SameSite=Lax; Max-Age=' + maxAge;
}
function clearCookie() {
  return 'studio_session=; Path=/; HttpOnly' + secureFlag() + '; SameSite=Lax; Max-Age=0';
}

function currentUser(req) {
  const p = verify(parseCookies(req).studio_session, config.sessionSecret);
  if (!p) return null;
  const m = config.members.find(x => x.user === p.user);
  if (!m) return null;
  return { user: m.user, name: m.name, role: m.role };
}

function requireUser(req, res) {
  const u = currentUser(req);
  if (!u) { json(res, 401, { error: '请先登录' }); return null; }
  return u;
}

function requirePublisher(req, res) {
  const u = requireUser(req, res);
  if (!u) return null;
  if (u.role !== 'publisher') { json(res, 403, { error: '仅发布者可执行此操作' }); return null; }
  return u;
}

// mode 绑定进令牌：beta 的确认令牌不能拿去执行 public（反之亦然），防误公开/误隐藏。
function issueConfirm(slug, user, devHash, mode) {
  return sign({ kind: 'publish', slug, user, devHash, mode }, config.confirmSecret, 300);
}

function verifyConfirm(token, slug, user, devHash, mode) {
  const p = verify(token, config.confirmSecret);
  if (!p || p.kind !== 'publish' || p.slug !== slug || p.user !== user || p.devHash !== devHash || p.mode !== mode) return null;
  return p;
}

module.exports = {
  verifyPassword, sign, verify, sessionCookie, clearCookie, currentUser,
  requireUser, requirePublisher, issueConfirm, verifyConfirm,
};
