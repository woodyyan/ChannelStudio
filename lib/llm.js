'use strict';

// OpenAI 兼容的最小客户端（零依赖）：chat/completions + images/generations。
const DEFAULT_TIMEOUT = 55000; // Vercel maxDuration 60s，留 5s 余量

async function post(url, key, body, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs || DEFAULT_TIMEOUT);
  let r, text;
  try {
    r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    text = await r.text();
  } catch (e) {
    if (e.name === 'AbortError') throw Object.assign(new Error('模型请求超时（>' + Math.round((timeoutMs || DEFAULT_TIMEOUT) / 1000) + 's），请重试'), { status: 504 });
    throw Object.assign(new Error('模型请求失败：' + e.message), { status: 502 });
  } finally { clearTimeout(timer); }
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
  if (!r.ok) {
    const eb = (data && data.error) || {};
    const err = new Error('模型 HTTP ' + r.status + (eb.code ? ' [' + eb.code + ']' : '') + ': ' + String(eb.message || text || '').slice(0, 300));
    err.status = 502; err.code = eb.code || null;
    throw err;
  }
  if (!data) throw Object.assign(new Error('模型返回非 JSON：' + String(text).slice(0, 200)), { status: 502 });
  return data;
}

/// 与 AIService.parseContent 一致：content 字符串 / 数组 / reasoning_content 兜底
function contentOf(data) {
  const m = data && data.choices && data.choices[0] && data.choices[0].message;
  if (!m) return '';
  if (typeof m.content === 'string' && m.content) return m.content;
  if (Array.isArray(m.content)) {
    const t = m.content.map(p => p && p.text).filter(Boolean).join('');
    if (t) return t;
  }
  if (typeof m.reasoning_content === 'string') return m.reasoning_content;
  return '';
}

async function chat({ base, key, model, messages, temperature, maxTokens, timeoutMs }) {
  const t0 = Date.now();
  const body = { model, messages };
  if (temperature !== undefined) body.temperature = temperature;
  if (maxTokens) body.max_tokens = maxTokens;
  const data = await post(base + '/chat/completions', key, body, timeoutMs);
  const text = contentOf(data);
  if (!text) throw Object.assign(new Error('模型返回空内容'), { status: 502 });
  return { text, usage: data.usage || null, model: data.model || model, ms: Date.now() - t0 };
}

/// 宽松解析模型输出的 JSON：去 markdown 围栏、截取首个 { 到末个 }
function parseJSON(text) {
  let s = String(text || '').trim();
  s = s.replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '');
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('输出中没有 JSON 对象');
  return JSON.parse(s.slice(a, b + 1));
}

/// 要求 JSON 输出的任务：解析失败自动追问一次
async function chatJSON(opts) {
  const first = await chat(opts);
  try { return { json: parseJSON(first.text), usage: first.usage, ms: first.ms, model: first.model }; }
  catch (e) {
    const retry = await chat({ ...opts, messages: opts.messages.concat([
      { role: 'assistant', content: first.text },
      { role: 'user', content: '上一条输出不是合法 JSON。请只输出一个合法 JSON 对象，不要任何解释或 markdown 围栏。' },
    ]) });
    try { return { json: parseJSON(retry.text), usage: retry.usage, ms: first.ms + retry.ms, model: retry.model }; }
    catch (e2) { throw Object.assign(new Error('模型连续两次未返回合法 JSON：' + e2.message), { status: 502 }); }
  }
}

function sniffMime(buf) {
  if (buf[0] === 0x89 && buf[1] === 0x50) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[8] === 0x57) return 'image/webp';
  return 'image/jpeg';
}

/// Agnes 图像生成（POST /images/generations）：size=1K/2K…，ratio=16:9 等；文生图 return_base64=true → data[0].b64_json。
/// 返回体 ≤ 3.2MB 时回 data URL（浏览器直接裁切，无跨域问题）；更大时回 url 由浏览器加载，避免超出 Vercel 4.5MB 响应上限。
const MAX_INLINE = 3.2 * 1024 * 1024;
async function image({ base, key, model, prompt, size, ratio, timeoutMs }) {
  const t0 = Date.now();
  const body = { model, prompt, size, return_base64: true };
  if (ratio) body.ratio = ratio;
  const data = await post(base + '/images/generations', key, body, timeoutMs);
  const item = data && Array.isArray(data.data) && data.data[0];
  if (!item) throw Object.assign(new Error('图像模型未返回图片：' + JSON.stringify(data).slice(0, 200)), { status: 502 });
  let buf = null;
  if (item.b64_json) buf = Buffer.from(String(item.b64_json).replace(/^data:[^,]+,/, ''), 'base64');
  else if (item.url) {
    const r = await fetch(item.url);
    if (!r.ok) throw Object.assign(new Error('下载生成图片失败 HTTP ' + r.status), { status: 502 });
    buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > MAX_INLINE) return { url: item.url, bytes: buf.length, ms: Date.now() - t0 };
  } else throw Object.assign(new Error('图像模型返回格式无法识别'), { status: 502 });
  if (buf.length > MAX_INLINE) {
    if (item.url) return { url: item.url, bytes: buf.length, ms: Date.now() - t0 };
    throw Object.assign(new Error('生成图片 ' + Math.round(buf.length / 1024) + 'KB 超过 Vercel 响应上限，请把 AGNES_IMAGE_SIZE 调为 1K'), { status: 502 });
  }
  return { dataUrl: 'data:' + sniffMime(buf) + ';base64,' + buf.toString('base64'), bytes: buf.length, ms: Date.now() - t0 };
}

module.exports = { chat, chatJSON, parseJSON, image, contentOf };