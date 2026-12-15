'use strict';
// 本地自检：只检查环境变量名是否存在与私钥格式，不联网、不打印任何值。
const crypto = require('crypto');
const names = ['CK_CONTAINER', 'CK_KEY_ID', 'CK_PRIVATE_KEY_PEM', 'GH_TOKEN', 'GH_OWNER', 'GH_REPO', 'SESSION_SECRET', 'CONFIRM_SECRET', 'STUDIO_MEMBERS'];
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
console.log(bad ? '\n有 ' + bad + ' 项未通过' : '\n环境变量齐全');
process.exit(bad ? 1 : 0);
