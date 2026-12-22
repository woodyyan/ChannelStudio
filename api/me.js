'use strict';
const { json, method, wrap } = require('../lib/http');
const { currentUser } = require('../lib/auth');
const config = require('../lib/config');
const cos = require('../lib/cos');

module.exports = wrap(async (req, res) => {
  if (!method(req, res, ['GET'])) return;
  return json(res, 200, {
    user: currentUser(req),
    container: config.container,
    writeEnvironment: 'development',
    readOnlyEnvironment: 'production',
    prodKeyIdConfigured: !!process.env.CK_KEY_ID_PROD, // 只回布尔，不回 Key ID 值
    uploadSpec: cos.specPayload(),
    locales: config.locales,
  });
});
