'use strict';

// StorageAdapter：唯一状态层的实现。将来切 Cloudflare R2 只需替换本文件导出的接口。
const config = require('./config');

const API = 'https://api.github.com';

async function gh(path, init = {}) {
  const url = path.startsWith('http') ? path : API + path;
  const r = await fetch(url, {
    method: init.method || 'GET',
    headers: {
      'Authorization': 'Bearer ' + config.ghToken,
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'buttonislands-channel-studio',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = { message: text }; }
  if (!r.ok) {
    const err = new Error('GitHub ' + r.status + ': ' + (data && data.message ? data.message : text.slice(0, 200)));
    // 422 常见于「更新已存在文件但没带 sha」/ 冲突，按冲突处理，别暴露成 502 原始错误
    err.status = (r.status === 409 || r.status === 422) ? 409 : r.status === 404 ? 404 : 502;
    err.githubStatus = r.status;
    throw err;
  }
  return data;
}

function repoPath(p) {
  return '/repos/' + config.ghOwner + '/' + config.ghRepo + '/contents/' + p;
}

function encode(str) { return Buffer.from(str, 'utf8').toString('base64'); }
function decode(b64) { return Buffer.from(String(b64 || '').replace(/\n/g, ''), 'base64').toString('utf8'); }

async function getFile(path) {
  try {
    const d = await gh(repoPath(path) + '?ref=' + encodeURIComponent(config.ghBranch));
    if (Array.isArray(d)) return null;
    return { text: decode(d.content), sha: d.sha, raw: d };
  } catch (e) {
    if (e.githubStatus === 404) return null;
    throw e;
  }
}

async function putFile(path, text, sha, message, actor) {
  // 更新已存在文件时 Contents API 必带 blob sha，否则 422 "sha" wasn't supplied。
  // 缺 sha 时统一在此补读一次，覆盖模板 / 快照 / meta / audit 所有写入路径。
  // 仍以刚读到的 sha 作乐观锁基准；真并发冲突由 GitHub 返回 409。
  let effectiveSha = sha || null;
  if (!effectiveSha) {
    const current = await getFile(path);
    if (current) effectiveSha = current.sha;
  }
  const body = {
    message,
    content: encode(text),
    branch: config.ghBranch,
    committer: { name: actor.name || actor.user || 'Channel Studio', email: 'studio@channel.local' },
  };
  if (effectiveSha) body.sha = effectiveSha;
  const d = await gh(repoPath(path), { method: 'PUT', body });
  return { commit: d.commit && d.commit.sha, sha: d.content && d.content.sha };
}

async function listTemplates() {
  try { return await gh(repoPath('templates') + '?ref=' + encodeURIComponent(config.ghBranch)); }
  catch (e) { if (e.githubStatus === 404) return []; throw e; }
}

async function getTemplate(slug) {
  const f = await getFile('templates/' + slug + '.json');
  if (!f) return null;
  return { template: JSON.parse(f.text), sha: f.sha };
}

async function saveTemplate(slug, template, sha, actor) {
  return putFile('templates/' + slug + '.json', JSON.stringify(template, null, 2) + '\n', sha,
    'template(' + slug + '): ' + actor.name + ' · ' + new Date().toISOString(), actor);
}

async function getMeta(slug) {
  const f = await getFile('meta/' + slug + '.json');
  const fallback = { status: 'draft', version: 0, testedAt: null, lastApplied: null, lastPublished: null };
  if (!f) return { meta: fallback, sha: null };
  return { meta: { ...fallback, ...JSON.parse(f.text) }, sha: f.sha };
}

async function putMeta(slug, meta, sha, actor) {
  return putFile('meta/' + slug + '.json', JSON.stringify(meta, null, 2) + '\n', sha,
    'meta(' + slug + '): ' + (meta.status || '') + ' · ' + actor.name, actor);
}

async function appendAudit(entry, actor) {
  const d = new Date();
  const path = 'audit/' + d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '.jsonl';
  const f = await getFile(path);
  const line = JSON.stringify({ at: d.toISOString(), who: actor.name, user: actor.user, ...entry }) + '\n';
  return putFile(path, (f ? f.text : '') + line, f ? f.sha : null,
    'audit: ' + entry.action + ' · ' + (entry.slug || '-') + ' · ' + actor.name, actor);
}

async function readAudit(limit = 60) {
  const d = new Date();
  const path = 'audit/' + d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '.jsonl';
  const f = await getFile(path);
  if (!f) return [];
  return f.text.trim().split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch (e) { return null; } })
    .filter(Boolean).reverse().slice(0, limit);
}

async function commits(slug) {
  const q = '/repos/' + config.ghOwner + '/' + config.ghRepo + '/commits?path=' +
    encodeURIComponent('templates/' + slug + '.json') + '&per_page=20';
  try { return await gh(q); } catch (e) { if (e.githubStatus === 404 || e.githubStatus === 409) return []; throw e; }
}

module.exports = {
  gh, getFile, putFile, listTemplates, getTemplate, saveTemplate,
  getMeta, putMeta, appendAudit, readAudit, commits,
};
