'use strict';
// 本地自检：只检查环境变量名是否存在与私钥格式，不联网、不打印任何值。
const crypto = require('crypto');
const names = [
  'CK_CONTAINER', 'CK_KEY_ID', 'CK_KEY_ID_PROD', 'CK_PRIVATE_KEY_PEM',
  'GH_TOKEN', 'GH_OWNER', 'GH_REPO',
  'SESSION_SECRET', 'CONFIRM_SECRET', 'STUDIO_MEMBERS',
  'COS_SECRET_ID', 'COS_SECRET_KEY', 'COS_BUCKET', 'COS_REGION', 'COS_KEY_PREFIX',
];
let bad = 0;
for (const n of names) {
  const ok = !!process.env[n];
  if (!ok) bad++;
  console.log((ok ? 'OK   ' : 'MISS ') + n);
}
if (process.env.CK_PRIVATE_KEY_PEM) {
  try {
    const key = process.env.CK_PRIVATE_KEY_PEM.replace(/\\n/g, '\n');
    const sig = crypto.sign('sha256', Buffer.from('test'), { key, dsaEncoding: 'der' });
    console.log('OK    CK_PRIVATE_KEY_PEM 可用于 ECDSA 签名（' + sig.length + ' bytes DER）');
  } catch (e) { bad++; console.log('FAIL  CK_PRIVATE_KEY_PEM: ' + e.message); }
}
if (process.env.STUDIO_MEMBERS) {
  try {
    const m = JSON.parse(process.env.STUDIO_MEMBERS);
    console.log('OK    STUDIO_MEMBERS ' + m.length + ' 人: ' + m.map(x => x.user + '(' + x.role + ')').join(', '));
  } catch (e) { bad++; console.log('FAIL  STUDIO_MEMBERS 不是合法 JSON'); }
}
const cosPrefix = (process.env.COS_KEY_PREFIX || 'stories').replace(/^\/+|\/+$/g, '');
if (cosPrefix !== 'stories') { bad++; console.log('FAIL  COS_KEY_PREFIX 必须为 stories（桶策略只放行 stories/* 匿名读）'); }
else console.log('OK    COS_KEY_PREFIX = stories');
console.log('NOTE  COS_PUBLIC_BASE_URL 本期留空（无 CDN / 无自定义域名）');
if (process.env.CK_KEY_ID_PROD && process.env.CK_KEY_ID_PROD === process.env.CK_KEY_ID)
  console.log('WARN  CK_KEY_ID_PROD 与 CK_KEY_ID 相同：S2S key 按环境注册，两个环境的 Key ID 应当不同');
console.log(bad ? '\n有 ' + bad + ' 项未通过' : '\n环境变量齐全');
process.exit(bad ? 1 : 0);
