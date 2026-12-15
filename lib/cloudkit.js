'use strict';

const crypto = require('crypto');
const config = require('./config');

const HOST = 'https://api.apple-cloudkit.com';

function subpath(env, operation) {
  // env 只能是 development / production
  if (env !== 'development' && env !== 'production') throw new Error('非法 CloudKit 环境: ' + env);
  return '/database/1/' + config.container + '/' + env + '/public/' + operation;
}

function fieldValue(record, key) {
  const f = record && record.fields && record.fields[key];
  if (f === undefined || f === null) return undefined;
  return f && typeof f === 'object' && 'value' in f ? f.value : f;
}

async function ck(env, operation, payload) {
  const body = JSON.stringify(payload); // 签名与发送必须复用同一字符串
  const date = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const bodyHash = crypto.createHash('sha256').update(body, 'utf8').digest('base64');
  const sp = subpath(env, operation);
  const signature = crypto.sign('sha256', Buffer.from(date + ':' + bodyHash + ':' + sp, 'utf8'), {
    key: config.privateKey,
    dsaEncoding: 'der',
  }).toString('base64');

  const r = await fetch(HOST + sp, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Apple-CloudKit-Request-KeyID': config.keyId,
      'X-Apple-CloudKit-Request-ISO8601Date': date,
      'X-Apple-CloudKit-Request-SignatureV1': signature,
    },
    body,
  });
  const text = await r.text();
  let data;
  try { data = JSON.parse(text); } catch (e) { throw new Error('CloudKit 返回非 JSON (' + r.status + '): ' + text.slice(0, 200)); }
  if (!r.ok) {
    const err = new Error('CloudKit ' + r.status + ': ' + (data.serverErrorCode || data.reason || data.message || text.slice(0, 160)));
    err.status = 502;
    throw err;
  }
  return data;
}

async function queryAll(recordType, env) {
  const d = await ck(env, 'records/query', {
    query: { recordType },
    zoneID: { zoneName: '_defaultZone' },
  });
  return (d.records || []).filter(r => r && r.fields);
}

async function lookup(names, env) {
  if (!names.length) return [];
  const d = await ck(env, 'records/lookup', {
    records: names.map(recordName => ({ recordName })),
    zoneID: { zoneName: '_defaultZone' },
  });
  return (d.records || []).filter(r => r && r.fields);
}

async function modify(operations, env) {
  if (!operations.length) return [];
  // 默认 zone 不保证 atomic；靠稳定 recordName + forceReplace 让重放安全
  const d = await ck(env, 'records/modify', { operations });
  const results = d.records || [];
  const failed = results.filter(r => r && (r.reason || r.serverErrorCode));
  if (failed.length) {
    const err = new Error('CloudKit 写入部分失败: ' + failed.map(f => f.recordName + ' ' + (f.serverErrorCode || f.reason)).join('; '));
    err.status = 502;
    err.failed = failed;
    throw err;
  }
  return results;
}

async function readTemplate(env, slug) {
  const storyName = 'story_' + slug;
  const charPrefix = 'char_' + slug + '_';
  const pbPrefix = 'pb_' + slug + '_';
  const agentName = 'agent_' + slug;
  const byType = {};
  const all = [];
  for (const rt of config.recordTypes) {
    const rows = (await queryAll(rt, env)).filter(r => {
      const n = r.recordName || '';
      if (rt === 'CD_Story') return n === storyName;
      if (rt === 'CD_EventAgent') return n === agentName || fieldValue(r, 'CD_storyId') === storyName;
      if (rt === 'CD_StoryCharacter') return fieldValue(r, 'CD_storyId') === storyName || n.startsWith(charPrefix);
      if (rt === 'CD_Playbook') return n.startsWith(pbPrefix) || String(fieldValue(r, 'CD_characterId') || '').startsWith(charPrefix);
      return false;
    });
    byType[rt] = rows;
    all.push(...rows);
  }
  return { byType, all, names: new Set(all.map(r => r.recordName)) };
}

async function maxStoryNumber(env) {
  const rows = await queryAll('CD_Story', env);
  return rows.reduce((m, r) => Math.max(m, Number(fieldValue(r, 'CD_number')) || 0), 0);
}

module.exports = {
  ck, subpath, fieldValue, queryAll, lookup, modify, readTemplate, maxStoryNumber,
  dev: config.dev, prod: config.prod,
};
