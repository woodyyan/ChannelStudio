'use strict';
// AI 创建频道（向导）唯一入口：POST /api/wizard { action, ... }
// 合并为单个函数以符合 Vercel Hobby 12 个函数上限；发布动作复用 studio.apply / confirm / publish。
const { json, readBody, method, wrap } = require('../lib/http');
const { requireUser, requirePublisher } = require('../lib/auth');
const wizard = require('../lib/wizard');
const { wcfg, LANGS, MASTER } = require('../lib/wizard-config');

const USER_ACTIONS = {
  precheck: b => wizard.precheck(b),
  masterStory: b => wizard.masterStory(b),
  masterPrompt: b => wizard.masterPrompt(b),
  localize: b => wizard.localize(b),
  backTranslate: b => wizard.backTranslate(b),
  translate: b => wizard.translate(b),
  revise: b => wizard.revise(b),
  regenField: b => wizard.regenField(b),
  image: b => wizard.image(b),
  chat: b => wizard.chat(b),
  validate: b => ({ results: (b.langs || []).filter(l => LANGS[l]).map(l => wizard.validateLang(b.project, l)) }),
  slugCheck: b => wizard.slugCheck(b),
  draftSave: (b, u) => wizard.draftSave(b, u),
  draftGet: b => wizard.draftGet(b),
  draftList: () => wizard.draftList(),
  inspect: b => wizard.inspect(b),
  assistField: b => wizard.assistField(b),
  assistImage: b => wizard.assistImage(b),
};
const PUBLISHER_ACTIONS = {
  publishSave: (b, u) => wizard.publishSave(b, u),
  publishDev: (b, u) => wizard.publishDev(b, u),
  publishProd: (b, u) => wizard.publishProd(b, u),
};

module.exports = wrap(async (req, res) => {
  if (!method(req, res, ['GET', 'POST'])) return;
  if (req.method === 'GET') {
    const u = requireUser(req, res); if (!u) return;
    const gm = await wizard.globalModel();
    return json(res, 200, { user: u, models: wcfg.publicInfo(), globalModel: gm.value, globalModelSource: gm.source,
      langs: LANGS, master: MASTER });
  }
  const body = await readBody(req);
  const action = String(body.action || '');
  if (PUBLISHER_ACTIONS[action]) {
    const u = requirePublisher(req, res); if (!u) return;
    return json(res, 200, await PUBLISHER_ACTIONS[action](body, u));
  }
  if (!USER_ACTIONS[action]) return json(res, 400, { error: '未知 action：' + action });
  const u = requireUser(req, res); if (!u) return;
  return json(res, 200, await USER_ACTIONS[action](body, u));
});