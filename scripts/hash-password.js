'use strict';
// 用法: node scripts/hash-password.js "你的口令"
// 输出填到 STUDIO_MEMBERS 的 hash 字段。
const crypto = require('crypto');
const pw = process.argv[2];
if (!pw) { console.error('用法: node scripts/hash-password.js "口令"'); process.exit(1); }
const salt = crypto.randomBytes(16);
const hash = crypto.scryptSync(pw, salt, 32).toString('hex');
console.log('scrypt$' + salt.toString('hex') + '$' + hash);
