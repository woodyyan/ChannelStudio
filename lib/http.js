'use strict';

function json(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
}

async function readBody(req) {
  if (req.body !== undefined) return typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body;
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  try { return JSON.parse(raw); } catch (e) { throw Object.assign(new Error('请求体不是合法 JSON'), { status: 400 }); }
}

function method(req, res, allowed) {
  if (!allowed.includes(req.method)) { json(res, 405, { error: 'Method Not Allowed' }); return false; }
  return true;
}

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || '';
  raw.split(';').forEach(part => {
    const i = part.indexOf('=');
    if (i < 0) return;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

function wrap(handler) {
  return async (req, res) => {
    try {
      return await handler(req, res);
    } catch (e) {
      const status = e.status || (String(e.message).includes('环境变量') ? 500 : 400);
      console.error('[api] ' + (req.url || '') + ' -> ' + status + ': ' + e.message);
      if (!res.headersSent) json(res, status, { error: e.message || 'Unknown error' });
    }
  };
}

module.exports = { json, readBody, method, parseCookies, wrap };
