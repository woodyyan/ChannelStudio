'use strict';

// 腾讯云 COS 签名 v5 + 对象路径规范。零第三方依赖，只用 Node 原生 crypto。
const crypto = require('crypto');
const config = require('./config');

const PREFIX = 'stories';
const DRAFT_CHANNEL = '_draft';
const CHANNEL_RE = /^[a-z0-9_]{1,64}$/;
const SIGN_TTL = 300;
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

// 规格的单一事实源：api/me.js 把 SPECS 交给前端做指导条与前端校验。
const SPECS = {
  poster: {
    dir: 'poster', maxBytes: 2 * 1024 * 1024, maxLabel: '2 MB',
    accept: ['image/jpeg', 'image/png'], formatLabel: 'JPG / PNG',
    width: 1200, height: 480, ratio: 2.5, ratioLabel: '约 2.5:1', minLabel: '最低 1024×400',
  },
  avatar: {
    dir: 'avatar', maxBytes: 500 * 1024, maxLabel: '500 KB',
    accept: ['image/jpeg', 'image/png'], formatLabel: 'JPG / PNG',
    width: 400, height: 400, ratio: 1, ratioLabel: '必须 1:1', minLabel: '正方形',
  },
};

function extOf(contentType) {
  if (contentType === 'image/jpeg') return 'jpg';
  if (contentType === 'image/png') return 'png';
  return null;
}

// channel 取模板 id；白名单防路径穿越，未填 id 时统一落 _draft。
function channelOf(raw) {
  const s = String(raw === undefined || raw === null ? '' : raw).trim();
  if (!s) return DRAFT_CHANNEL;
  if (!CHANNEL_RE.test(s)) throw Object.assign(new Error('channel 非法：只允许小写字母、数字、下划线（1–64 位）'), { status: 400 });
  return s;
}

// 桶策略只放行 stories/*，前缀被改错会导致图片匿名不可读，签发前硬校验。
function prefix() {
  const p = config.cosKeyPrefix.replace(/^\/+|\/+$/g, '');
  if (p !== PREFIX) throw Object.assign(new Error('COS_KEY_PREFIX 必须为 stories（桶策略仅放行 stories/*）'), { status: 500 });
  return p;
}

function objectKey(channel, kind, ext) {
  return prefix() + '/' + channel + '/' + SPECS[kind].dir + '/' + crypto.randomUUID() + '.' + ext;
}

function cosHost() {
  return config.cosBucket + '.cos.' + config.cosRegion + '.myqcloud.com';
}

function publicUrlOf(key) {
  const base = config.cosPublicBaseUrl;
  return (base ? base.replace(/\/+$/, '') : 'https://' + cosHost()) + '/' + key;
}

function hmacSha1(key, msg) {
  return crypto.createHmac('sha1', key).update(msg, 'utf8').digest('hex');
}
function sha1(msg) {
  return crypto.createHash('sha1').update(msg, 'utf8').digest('hex');
}
function enc(s) {
  return encodeURIComponent(String(s)).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

// COS Signature v5：签名参数走 query，前端 PUT 时无需 Authorization 头。
function signPutUrl(key, contentType, nowSeconds) {
  const now = Number.isInteger(nowSeconds) ? nowSeconds : Math.floor(Date.now() / 1000);
  const keyTime = now + ';' + (now + SIGN_TTL);
  const signKey = hmacSha1(config.cosSecretKey, keyTime);
  const host = cosHost();
  const headerList = 'content-type;host';
  const httpHeaders = 'content-type=' + enc(contentType) + '&host=' + enc(host);
  const httpString = 'put\n/' + key + '\n\n' + httpHeaders + '\n';
  const stringToSign = 'sha1\n' + keyTime + '\n' + sha1(httpString) + '\n';
  const signature = hmacSha1(signKey, stringToSign);
  const q = [
    'q-sign-algorithm=sha1',
    'q-ak=' + enc(config.cosSecretId),
    'q-sign-time=' + enc(keyTime),
    'q-key-time=' + enc(keyTime),
    'q-header-list=' + enc(headerList),
    'q-url-param-list=',
    'q-signature=' + signature,
  ].join('&');
  return {
    uploadUrl: 'https://' + host + '/' + key + '?' + q,
    publicUrl: publicUrlOf(key),
    expiresAt: now + SIGN_TTL,
    headers: { 'Content-Type': contentType },
  };
}

function specPayload() {
  return {
    prefix: PREFIX,
    publicBaseUrl: config.cosPublicBaseUrl,
    maxUploadBytes: MAX_UPLOAD_BYTES,
    signTtl: SIGN_TTL,
    kinds: SPECS,
  };
}

module.exports = {
  PREFIX, DRAFT_CHANNEL, CHANNEL_RE, SIGN_TTL, MAX_UPLOAD_BYTES, SPECS,
  extOf, channelOf, objectKey, cosHost, publicUrlOf, signPutUrl, specPayload,
};
