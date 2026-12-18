'use strict';
// 唯一签发入口：只收发几百字节 JSON，图片字节由浏览器直传 COS，绕开 Vercel 4.5MB 请求体上限。
const { json, readBody, method, wrap } = require('../lib/http');
const { requireUser } = require('../lib/auth');
const cos = require('../lib/cos');

module.exports = wrap(async (req, res) => {
  if (!method(req, res, ['POST'])) return;
  const actor = requireUser(req, res); if (!actor) return;
  const { kind, channel, contentType, size } = await readBody(req);
  const spec = cos.SPECS[kind];
  if (!spec) return json(res, 400, { error: 'kind 非法，只允许 poster / avatar' });
  if (!spec.accept.includes(contentType)) return json(res, 400, { error: '格式仅支持 ' + spec.formatLabel + '（' + spec.accept.join(' / ')+ '）' });
  const bytes = Number(size);
  if (!Number.isFinite(bytes) || bytes <= 0) return json(res, 400, { error: '缺文件大小' });
  if (bytes > spec.maxBytes) return json(res, 400, { error: '文件超过 ' + kind + ' 的 ' + spec.maxLabel + ' 上限' });
  if (bytes > cos.MAX_UPLOAD_BYTES) return json(res, 400, { error: '文件超过全局 5 MB 上传闸门' });
  const ext = cos.extOf(contentType);
  const ch = cos.channelOf(channel);
  const key = cos.objectKey(ch, kind, ext);
  const signed = cos.signPutUrl(key, contentType);
  return json(res, 200, {
    ok: true,
    uploadUrl: signed.uploadUrl,
    publicUrl: signed.publicUrl,
    headers: signed.headers,
    key,
    channel: ch,
    expiresAt: signed.expiresAt,
    signTtl: cos.SIGN_TTL,
  });
});
