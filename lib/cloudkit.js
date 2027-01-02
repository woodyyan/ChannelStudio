'use strict';

const crypto = require('crypto');
const config = require('./config');

const HOST = 'https://api.apple-cloudkit.com';

// S2S key 按环境注册，两个环境各有独立 Key ID。
function keyIdFor(env) {
  return env === 'production' ? config.keyIdProd : config.keyId;
}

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
      'X-Apple-CloudKit-Request-KeyID': keyIdFor(env),
      'X-Apple-CloudKit-Request-ISO8601Date': date,
      'X-Apple-CloudKit-Request-SignatureV1': signature,
    },
    body,
  });
  const text = await r.text();
  let data;
  try { data = JSON.parse(text); } catch (e) { throw new Error('CloudKit 返回非 JSON (' + r.status + '): ' + text.slice(0, 200)); }
  if (!r.ok) {
    const err = new Error('CloudKit [' + env + '] ' + r.status + ': ' + (data.serverErrorCode || data.reason || data.message || text.slice(0, 160)));
    err.status = 502;
    err.serverErrorCode = data.serverErrorCode;
    err.reason = data.reason;
    throw err;
  }
  return data;
}

// development 首次写入前 CD_StoryLocalePack 还不存在，query 会报未知 recordType。
// 只对该可容忍的 recordType 放行，其他错误照常抛出，避免吞掉真实故障。
function isMissingRecordType(e) {
  const code = String(e && e.serverErrorCode || '').toUpperCase();
  const text = String((e && e.message || '') + ' ' + (e && e.reason || ''));
  if (code === 'UNKNOWN_RECORD_TYPE' || code === 'NOT_FOUND') return true;
  return /unknown record type|recordType.*(not found|unknown)|does not exist/i.test(text);
}

// CloudKit records/query 单次最多返回一批（默认约 100 条），超出部分必须带 continuationMarker 续查；
// 只取第一页会导致记录多的类型（如 CD_StoryCharacter）漏读，进而把已存在记录误判为 create。
const MAX_QUERY_PAGES = 200;
async function queryAll(recordType, env, opts) {
  const all = [];
  let marker = null;
  for (let page = 0; page < MAX_QUERY_PAGES; page++) {
    const payload = { query: { recordType }, zoneID: { zoneName: '_defaultZone' }, resultsLimit: 200 };
    if (marker) payload.continuationMarker = marker;
    let d;
    try {
      d = await ck(env, 'records/query', payload);
    } catch (e) {
      if (page === 0 && opts && opts.tolerateMissing && isMissingRecordType(e)) return [];
      e.message = '查询 ' + recordType + ' 失败：' + e.message;
      throw e;
    }
    (d.records || []).forEach(r => { if (r && r.fields) all.push(r); });
    marker = d.continuationMarker || null;
    if (!marker) return all;
  }
  throw Object.assign(new Error('CloudKit ' + recordType + ' 分页超过 ' + MAX_QUERY_PAGES + ' 页，已中止'), { status: 502 });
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
    // serverErrorCode 只是大类（如 BAD_REQUEST），具体原因在 reason 里，必须一并透传否则无法定位
    const err = new Error('CloudKit 写入部分失败: ' + failed.map(f =>
      f.recordName + ' ' + [f.serverErrorCode, f.reason].filter(Boolean).join(': ')).join('; '));
    err.status = 502;
    err.failed = failed;
    throw err;
  }
  return results;
}

/// opts（可选）：{ storyName, names:Set } —— 存量频道用显式原 recordName 读取，不走 story_<slug> 规则
async function readTemplate(env, slug, opts) {
  if (opts && opts.storyName) return readByNames(env, opts);
  const storyName = 'story_' + slug;
  const charPrefix = 'char_' + slug + '_';
  const pbPrefix = 'pb_' + slug + '_';
  const locPrefix = 'loc_' + slug + '_';
  const agentName = 'agent_' + slug;
  const byType = {};
  const all = [];
  for (const rt of config.recordTypes) {
    const rows = (await queryAll(rt, env, { tolerateMissing: rt === 'CD_StoryLocalePack' })).filter(r => {
      const n = r.recordName || '';
      if (rt === 'CD_Story') return n === storyName;
      if (rt === 'CD_EventAgent') return n === agentName || fieldValue(r, 'CD_storyId') === storyName;
      if (rt === 'CD_StoryCharacter') return fieldValue(r, 'CD_storyId') === storyName || n.startsWith(charPrefix);
      if (rt === 'CD_Playbook') return n.startsWith(pbPrefix) || String(fieldValue(r, 'CD_characterId') || '').startsWith(charPrefix);
      if (rt === 'CD_StoryLocalePack') return fieldValue(r, 'CD_storyId') === storyName || n.startsWith(locPrefix);
      return false;
    });
    byType[rt] = rows;
    all.push(...rows);
  }
  return { byType, all, names: new Set(all.map(r => r.recordName)) };
}

async function readByNames(env, opts) {
  const names = opts.names || new Set();
  const byType = {}; const all = [];
  for (const rt of config.recordTypes) {
    const rows = (await queryAll(rt, env, { tolerateMissing: rt === 'CD_StoryLocalePack' })).filter(r => names.has(r.recordName));
    byType[rt] = rows; all.push(...rows);
  }
  return { byType, all, names: new Set(all.map(r => r.recordName)) };
}

async function maxStoryNumber(env) {
  const rows = await queryAll('CD_Story', env);
  return rows.reduce((m, r) => Math.max(m, Number(fieldValue(r, 'CD_number')) || 0), 0);
}

module.exports = {
  ck, subpath, keyIdFor, fieldValue, queryAll, lookup, modify, readTemplate, maxStoryNumber, isMissingRecordType,
  dev: config.dev, prod: config.prod,
};