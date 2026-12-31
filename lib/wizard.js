'use strict';

// AI 创建频道（向导）服务层。独立模块：只「调用」现有 studio / github / validate，不修改它们。
// 发布 = 现有「保存模板 → 写入 Development（定稿）→ 发布中心 beta 模式复制到 Production」三步串联，
// 因此 recordName 规则、幂等覆盖、回读比对、审计日志全部沿用现有实现。
const config = require('./config');
const gh = require('./github');
const ck = require('./cloudkit');
const studio = require('./studio');
const { validateTemplate } = require('./validate');
const llm = require('./llm');
const P = require('./wizard-prompts');
const chatLib = require('./wizard-chat');
const { wcfg, LANGS, MASTER } = require('./wizard-config');

const fail = (msg, status = 400) => { throw Object.assign(new Error(msg), { status }); };
const SLUG_RE = /^[a-z0-9_]{3,30}$/;
const KEY_RE = /^[a-z0-9_]{1,20}$/;
const str = (v, max) => String(v === undefined || v === null ? '' : v).slice(0, max || 20000);

function creative(messages, opts) {
  return llm.chatJSON({ base: wcfg.agnesBase, key: wcfg.agnesKey, model: wcfg.textModel,
    messages, temperature: (opts && opts.temperature) !== undefined ? opts.temperature : 0.8, maxTokens: wcfg.textMaxTokens });
}
function checkLang(lang) { if (!LANGS[lang]) fail('不支持的语言：' + lang); return lang; }

// ---------- 规范化 ----------
function normKey(raw, used) {
  let k = String(raw || '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 20) || 'role';
  let base = k, i = 2;
  while (used.has(k)) { k = (base.slice(0, 17) + '_' + i++); }
  used.add(k);
  return k;
}
function normSlug(raw) {
  const s = String(raw || '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30);
  return s.length >= 3 ? s : ('channel_' + Date.now().toString(36)).slice(0, 30);
}
const normTags = a => (Array.isArray(a) ? a : String(a || '').split(/[,，;；、]/))
  .map(t => String(t).replace(/;/g, '').trim()).filter(Boolean).slice(0, 6);

// ---------- 模板构建（单一事实源：发布与校验都用它）----------
function templateSlug(slug, lang) { return slug + LANGS[lang].sfx; }

function buildTemplate(project, lang) {
  const m = project.master || {};
  const c = (project.content || {})[lang] || {};
  const imgs = project.images || {};
  const byKey = {};
  (c.characters || []).forEach(x => { byKey[x.key] = x; });
  const t = {
    id: templateSlug(project.slug, lang),
    title: str(c.title, 200),
    intro: str(c.intro, 2000),
    poster: imgs.poster || '',
    tags: normTags(c.tags),
    replyStrategy: project.replyStrategy || 'defaultChain',
    locale: lang,
    regions: '',
    playbooksEnabled: false,
    characters: (m.characters || []).map(mc => {
      const x = byKey[mc.key] || {};
      const out = { key: mc.key, name: str(x.name, 100), avatar: (imgs.avatars || {})[mc.key] || '', intro: str(x.intro, 1000),
        systemPrompt: mc.isUser ? '' : str(x.systemPrompt, 8000), isTimeSensitive: true };
      if (mc.isUser) out.isUser = true;
      return out;
    }),
  };
  if (project.modelVersion) t.modelVersion = String(project.modelVersion).trim();
  return t;
}

// ---------- 自动校验（schema + 语种 + 长度）----------
const SIMPLIFIED_ONLY = '们这说话会对时国过来还让给发关见开长门问间东车边认语学样么为与请经';
const TRADITIONAL_ONLY = '們這說話會對時國過來還讓給發關見開長門問間東車邊認語學樣麼為與請經';
function scriptIssue(lang, text) {
  const s = String(text || '');
  if (!s.trim()) return null;
  const han = (s.match(/[\u4e00-\u9fff]/g) || []).length;
  const hangul = (s.match(/[\uac00-\ud7af]/g) || []).length;
  const kana = (s.match(/[\u3040-\u30ff]/g) || []).length;
  const latin = (s.match(/[A-Za-z]/g) || []).length;
  const total = han + hangul + kana + latin || 1;
  if (lang === 'ko-KR' && hangul / total < 0.4) return '韩文占比过低，可能未完成本地化';
  if (lang === 'ja-JP' && kana === 0 && s.length > 12) return '未检测到假名，可能是中文而非日文';
  if (lang === 'en-US' && (han + hangul + kana) / total > 0.08) return '英文中混入了 CJK 字符';
  if (lang === 'zh-Hant') { const bad = [...s].filter(ch => SIMPLIFIED_ONLY.includes(ch)); if (bad.length) return '繁体中混入简体字：' + [...new Set(bad)].join(''); }
  if (lang === 'zh-Hans') { const bad = [...s].filter(ch => TRADITIONAL_ONLY.includes(ch)); if (bad.length) return '简体中混入繁体字：' + [...new Set(bad)].join(''); }
  if ((lang === 'zh-Hans' || lang === 'zh-Hant') && (hangul + kana) > 0) return '中文中混入了韩文/日文';
  return null;
}

function validateLang(project, lang) {
  const t = buildTemplate(project, lang);
  const vr = validateTemplate(t);
  const errors = vr.errors.map(e => e.code + ' ' + e.msg);
  const warnings = [];
  const fields = [['标题', t.title], ['介绍', t.intro], ['标签', t.tags.join(' ')]];
  t.characters.forEach(c => { fields.push([c.name + '·名字', c.name], [c.name + '·介绍', c.intro]); if (!c.isUser) fields.push([c.name + '·systemPrompt', c.systemPrompt]); });
  fields.forEach(([label, text]) => { const w = scriptIssue(lang, text); if (w) warnings.push(label + '：' + w); });
  if (t.title.length > 30) warnings.push('标题超过 30 字符，列表中可能被截断');
  if (t.intro.length > 400) warnings.push('介绍超过 400 字符');
  t.characters.forEach(c => { if (!c.isUser && c.systemPrompt.length < 60) warnings.push(c.name + ' 的 systemPrompt 过短'); });
  return { lang, slug: t.id, ok: errors.length === 0, errors, warnings, checks: vr.checks };
}

// ---------- 对话模型（火山方舟，模型 ID 由 Vercel 环境变量 CHAT_MODEL 配置）----------
async function globalModel() {
  return { value: wcfg.chatModel, source: wcfg.chatModelSource };
}

// ---------- 创作动作 ----------
async function precheck(b) {
  const theme = str(b.theme, 200).trim(); if (!theme) fail('请填写频道名字 / 主题');
  const r = await creative(P.precheck({ theme, extra: str(b.extra, 1000) }), { temperature: 0.2 });
  const s = ['public_domain', 'original', 'protected', 'uncertain'].includes(r.json.status) ? r.json.status : 'uncertain';
  return { status: s, work: str(r.json.work, 100), reason: str(r.json.reason, 200), suggestion: str(r.json.suggestion, 300) };
}

async function masterStory(b) {
  const theme = str(b.theme, 200).trim(); if (!theme) fail('请填写频道名字 / 主题');
  const roles = (Array.isArray(b.roles) ? b.roles : []).filter(r => r && str(r.name).trim()).slice(0, 10)
    .map(r => ({ name: str(r.name, 40).trim(), brief: str(r.brief, 200).trim(), isUser: r.isUser === true }));
  if (roles.filter(r => r.isUser).length !== 1) fail('需要恰好 1 个玩家角色');
  if (roles.filter(r => !r.isUser).length < 1) fail('至少需要 1 个 AI 角色');
  const autofill = Math.max(0, Math.min(2, Number(b.autofill) || 0));
  const r = await creative(P.masterStory({ theme, extra: str(b.extra, 1000), roles, autofill, artStyle: str(b.artStyle, 20) }));
  const j = r.json || {};
  const used = new Set();
  let chars = (Array.isArray(j.characters) ? j.characters : []).map(c => ({
    key: normKey(c.key || c.name, used), name: str(c.name, 40).trim(), intro: str(c.intro, 200).trim(),
    avatarPrompt: str(c.avatarPrompt, 1000).trim(), isUser: c.isUser === true,
  })).filter(c => c.name);
  // 兜底：保证恰好 1 个玩家角色且在最后
  const userName = roles.find(x => x.isUser).name;
  if (chars.filter(c => c.isUser).length !== 1) {
    chars.forEach(c => { c.isUser = c.name === userName; });
    if (!chars.some(c => c.isUser)) chars.push({ key: normKey('me', used), name: userName, intro: roles.find(x => x.isUser).brief || userName, avatarPrompt: '', isUser: true });
  }
  chars = chars.filter(c => !c.isUser).concat(chars.filter(c => c.isUser));
  if (chars.length < 2) fail('模型未返回足够的角色，请重试');
  return {
    slug: normSlug(j.slug), title: str(j.title, 60).trim(), intro: str(j.intro, 600).trim(), tags: normTags(j.tags),
    posterPrompt: str(j.posterPrompt, 1500).trim(), characters: chars,
  };
}

async function masterPrompt(b) {
  const story = b.story || {};
  const character = (story.characters || []).find(c => c.key === b.key);
  if (!character) fail('角色不存在：' + b.key);
  if (character.isUser) return { systemPrompt: '' };
  const r = await creative(P.masterPrompt({ story, character }));
  const sp = str(r.json.systemPrompt, 6000).trim();
  if (sp.length < 30) fail('systemPrompt 生成过短，请重试');
  return { systemPrompt: sp };
}

function checkUnit(unit) {
  if (!unit || !['story', 'prompt'].includes(unit.kind) || !unit.data) fail('unit 非法');
  return unit;
}
/// 把模型输出与输入对齐：只取输入里存在的键，key 字段强制原样
function alignUnit(input, output) {
  if (Array.isArray(input)) return input.map((x, i) => alignUnit(x, Array.isArray(output) ? output[i] : undefined));
  if (input && typeof input === 'object') {
    const o = {};
    Object.keys(input).forEach(k => { o[k] = k === 'key' ? input[k] : alignUnit(input[k], output && typeof output === 'object' ? output[k] : undefined); });
    return o;
  }
  if (typeof input === 'string') return typeof output === 'string' && output.trim() ? output.trim() : input;
  return input;
}
async function localize(b) {
  const lang = checkLang(b.lang); if (lang === MASTER) fail('母版无需本地化');
  const unit = checkUnit(b.unit);
  const edited = b.edited === true;
  const r = await creative(P.localize({ lang, unit, edited }), { temperature: edited ? 0.3 : 0.5 });
  const data = alignUnit(unit.data, r.json);
  if (data.tags) data.tags = normTags(data.tags);
  return { data };
}
async function backTranslate(b) {
  const lang = checkLang(b.lang); if (!LANGS[lang].backTranslate) fail('该语言无需回译');
  const unit = checkUnit(b.unit);
  const r = await creative(P.backTranslate({ lang, unit }), { temperature: 0.1 });
  return { data: alignUnit(unit.data, r.json) };
}
async function translate(b) {
  const lang = checkLang(b.lang);
  const text = str(b.text, 2000); if (!text.trim()) return { text: '' };
  const r = await llm.chat({ base: wcfg.agnesBase, key: wcfg.agnesKey, model: wcfg.textModel,
    messages: P.translateLine({ lang, text }), temperature: 0.1, maxTokens: 600, timeoutMs: 30000 });
  return { text: r.text.trim() };
}
async function revise(b) {
  const lang = checkLang(b.lang);
  const instruction = str(b.instruction, 500).trim(); if (!instruction) fail('请输入修改指令');
  const r = await creative(P.revise({ lang, content: b.content || {}, instruction, withImages: lang === MASTER }), { temperature: 0.6 });
  const j = r.json || {};
  const story = {}; const s = j.story || {};
  ['title', 'intro', 'posterPrompt'].forEach(k => { if (typeof s[k] === 'string' && s[k].trim()) story[k] = s[k].trim(); });
  if (s.tags) story.tags = normTags(s.tags);
  const keys = new Set(((b.content || {}).characters || []).map(c => c.key));
  const characters = {};
  Object.keys(j.characters || {}).forEach(k => {
    if (!keys.has(k)) return;
    const c = j.characters[k] || {}; const o = {};
    ['name', 'intro', 'systemPrompt', 'avatarPrompt'].forEach(f => { if (typeof c[f] === 'string' && c[f].trim()) o[f] = c[f].trim(); });
    if (Object.keys(o).length) characters[k] = o;
  });
  return { story, characters, summary: str(j.summary, 200) };
}
async function regenField(b) {
  const field = str(b.field, 40);
  if (!['title', 'intro', 'tags', 'name', 'systemPrompt'].includes(field)) fail('该字段不支持重新生成：' + field);
  const r = await creative(P.regenField({ content: b.content || {}, field, charKey: b.charKey || null, hint: str(b.hint, 300) }), { temperature: 0.95 });
  let v = r.json.value;
  if (field === 'tags') v = normTags(v); else v = str(v, 6000).trim();
  if (!v || (Array.isArray(v) && !v.length)) fail('模型返回为空，请重试');
  return { value: v };
}
async function image(b) {
  const kind = b.kind === 'poster' ? 'poster' : 'avatar';
  const prompt = str(b.prompt, 2000).trim(); if (!prompt) fail('缺少图片提示词');
  const style = P.styleOf(str(b.artStyle, 20));
  const full = prompt + (prompt.includes(style) ? '' : ', ' + style) + ', no text, no letters, no watermark';
  return llm.image({ base: wcfg.agnesBase, key: wcfg.agnesKey, model: wcfg.imageModel, prompt: full,
    size: wcfg.imageSize, ratio: kind === 'poster' ? wcfg.posterRatio : wcfg.avatarRatio, timeoutMs: 55000 });
}

// ---------- 模拟群聊（对话模型 = App）----------
async function chat(b) {
  const lang = checkLang(b.lang);
  const ch = b.character || {};
  if (!str(ch.name).trim() || !str(ch.systemPrompt).trim()) fail('角色缺少 name / systemPrompt');
  const history = (Array.isArray(b.history) ? b.history : []).slice(-80).map(m => ({
    name: str(m.name, 100), text: str(m.text, 2000), createdAt: Number(m.createdAt) || Date.now(),
  }));
  const tz = chatLib.safeTz(str(b.tz, 64), wcfg.timezone);
  const messages = chatLib.buildRequest({ character: { name: str(ch.name, 100), systemPrompt: str(ch.systemPrompt, 8000), isTimeSensitive: ch.isTimeSensitive !== false },
    history, first: b.first === true, intl: LANGS[lang].intl, tz });
  const gm = await globalModel();
  let model = str(b.modelVersion, 100).trim() || gm.value;
  let fellBack = false, r;
  try {
    r = await llm.chat({ base: wcfg.chatBase, key: wcfg.chatKey, model, messages, temperature: wcfg.chatTemperature, timeoutMs: 50000 });
  } catch (e) {
    // 与 AIService 一致：endpoint 下线 / 不存在时降级到全局模型重试一次
    if (['InvalidEndpoint.ClosedEndpoint', 'InvalidEndpointOrModel.NotFound'].includes(e.code) && model !== gm.value) {
      model = gm.value; fellBack = true;
      r = await llm.chat({ base: wcfg.chatBase, key: wcfg.chatKey, model, messages, temperature: wcfg.chatTemperature, timeoutMs: 50000 });
    } else throw e;
  }
  return { text: chatLib.removePrefix(r.text, ch.name), raw: r.text, model, modelSource: str(b.modelVersion).trim() ? 'CD_modelVersion' : gm.source,
    fellBack, ms: r.ms, usage: r.usage, temperature: wcfg.chatTemperature, request: messages };
}

// ---------- 草稿（GitHub wizard/<slug>.json，含中文对照；不写 CloudKit）----------
const draftPath = slug => 'wizard/' + slug + '.json';
function checkSlug(slug) { if (!SLUG_RE.test(String(slug || ''))) fail('slug 需为 3–30 位小写字母/数字/下划线'); return slug; }

async function slugCheck(b) {
  const slug = checkSlug(b.slug);
  const langs = (Array.isArray(b.langs) ? b.langs : Object.keys(LANGS)).filter(l => LANGS[l]);
  const taken = [];
  for (const l of langs) {
    const id = templateSlug(slug, l);
    const t = await gh.getFile('templates/' + id + '.json');
    if (t) {
      const m = await gh.getMeta(id);
      taken.push({ id, wizard: m.meta.source === 'wizard' && m.meta.wizardSlug === slug });
    }
  }
  // 同一个向导项目（id 相同）重新生成时，自己的草稿不算冲突
  const draft = await gh.getFile(draftPath(slug));
  let hasDraft = false;
  if (draft) { try { hasDraft = !b.id || JSON.parse(draft.text).id !== b.id; } catch (e) { hasDraft = true; } }
  return { slug, available: taken.every(x => x.wizard), taken, hasDraft };
}

function sanitizeProject(p) {
  if (!p || typeof p !== 'object') fail('project 非法');
  checkSlug(p.slug);
  const raw = JSON.stringify(p);
  if (raw.length > 900 * 1024) fail('草稿超过 900KB');
  return p;
}
async function draftSave(b, actor) {
  const p = sanitizeProject(b.project);
  const prev = await gh.getFile(draftPath(p.slug));
  if (prev) {
    const old = JSON.parse(prev.text);
    if (old.createdBy && old.id && p.id && old.id !== p.id) fail('slug「' + p.slug + '」已被另一个向导草稿占用，请换一个 slug', 409);
  }
  const now = new Date().toISOString();
  const next = { ...p, updatedAt: now, updatedBy: actor.name, createdBy: p.createdBy || actor.name, createdAt: p.createdAt || now };
  // 发布进度只由服务端写入，前端传入的 published 字段一律以服务端已存为准
  next.published = prev ? (JSON.parse(prev.text).published || {}) : {};
  await gh.putFile(draftPath(p.slug), JSON.stringify(next, null, 2) + '\n', prev ? prev.sha : null, 'wizard(' + p.slug + '): ' + actor.name, actor);
  return { ok: true, slug: p.slug, updatedAt: now, published: next.published };
}
async function draftGet(b) {
  const slug = checkSlug(b.slug);
  const f = await gh.getFile(draftPath(slug)); if (!f) fail('草稿不存在：' + slug, 404);
  return { project: JSON.parse(f.text) };
}
async function draftList() {
  let items = [];
  try { items = await gh.gh('/repos/' + config.ghOwner + '/' + config.ghRepo + '/contents/wizard?ref=' + encodeURIComponent(config.ghBranch)); }
  catch (e) { if (e.githubStatus === 404) return { drafts: [] }; throw e; }
  const slugs = (Array.isArray(items) ? items : []).filter(x => x.type === 'file' && x.name.endsWith('.json')).map(x => x.name.replace(/\.json$/, ''));
  const drafts = await Promise.all(slugs.slice(0, 40).map(async slug => {
    try { const p = JSON.parse((await gh.getFile(draftPath(slug))).text);
      return { slug, theme: p.theme || '', title: ((p.content || {})[MASTER] || {}).title || '', langs: p.langs || [], step: p.step || 1,
        updatedAt: p.updatedAt || '', updatedBy: p.updatedBy || '', published: Object.values(p.published || {}).filter(x => x && x.prod).length };
    } catch (e) { return null; }
  }));
  return { drafts: drafts.filter(Boolean).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))) };
}

// ---------- 发布（逐语言 3 步，每步一个请求，避免 60s 超时）----------
async function loadForPublish(b) {
  const slug = checkSlug(b.slug); const lang = checkLang(b.lang);
  if (b.confirmSlug !== slug) fail('确认 slug 不匹配');
  const f = await gh.getFile(draftPath(slug)); if (!f) fail('请先保存草稿再发布', 404);
  const project = JSON.parse(f.text);
  if (!(project.langs || []).includes(lang)) fail('该草稿未选择语言 ' + lang);
  if (lang === MASTER && project.publishMaster === false) fail('该频道设置为不发布中文版，中简母版仅用于编辑与同步');
  if (!(project.review || {})[lang]) fail(LANGS[lang].short + ' 尚未审核通过（以 GitHub 已保存草稿为准）');
  if (!((project.tests || {})[lang] || {}).passed) fail(LANGS[lang].short + ' 尚未通过模拟群聊测试（以 GitHub 已保存草稿为准）');
  return { slug, lang, project, sha: f.sha, id: templateSlug(slug, lang) };
}
async function markPublished(slug, lang, patch, actor) {
  const f = await gh.getFile(draftPath(slug));
  const p = JSON.parse(f.text);
  p.published = p.published || {};
  p.published[lang] = { ...(p.published[lang] || {}), ...patch };
  await gh.putFile(draftPath(slug), JSON.stringify(p, null, 2) + '\n', f.sha, 'wizard(' + slug + '): publish ' + lang + ' · ' + actor.name, actor);
  return p.published[lang];
}

async function publishSave(b, actor) {
  const { slug, lang, project, id } = await loadForPublish(b);
  const t = buildTemplate(project, lang);
  const vr = validateTemplate(t);
  if (!vr.ok) fail('模板校验未通过：' + vr.errors.map(e => e.code + ' ' + e.msg).join('; '));
  const existing = await gh.getTemplate(id);
  const m = await gh.getMeta(id);
  if (existing && (m.meta.status === 'published' || (await studio.status(id)).releaseState === 'published'))
    fail(id + ' 已正式发布，向导不会把它改回灰度；请回工作台点「更新已发布版」', 409);
  if (existing && !(m.meta.source === 'wizard' && m.meta.wizardSlug === slug)) fail('模板 ' + id + ' 已存在且不是本向导创建的，禁止覆盖；请更换 slug', 409);
  await gh.saveTemplate(id, t, existing ? existing.sha : null, actor);
  const nowIso = new Date().toISOString();
  const meta = { ...m.meta, source: 'wizard', wizardSlug: slug, updatedAt: nowIso, lastSavedAt: nowIso };
  // 只把草稿/新建提升为「已定稿」；已 beta / published 的保持原状态，避免降级
  if (!meta.status || meta.status === 'draft') meta.status = 'testing';
  await gh.putMeta(id, meta, (await gh.getMeta(id)).sha, actor);
  await gh.appendAudit({ action: 'wizard:save', slug: id, env: 'development', recordCount: 0 }, actor);
  const pub = await markPublished(slug, lang, { saved: new Date().toISOString(), templateId: id }, actor);
  return { id, status: meta.status, published: pub };
}
async function publishDev(b, actor) {
  const { slug, lang, id } = await loadForPublish(b);
  const r = await studio.apply(id, actor);
  const pub = await markPublished(slug, lang, { dev: { at: new Date().toISOString(), recordCount: r.recordCount, hash: r.hash, isDeleted: r.isDeleted } }, actor);
  return { id, ...r, published: pub };
}
async function publishProd(b, actor) {
  const { slug, lang, id } = await loadForPublish(b);
  const { meta } = await gh.getMeta(id);
  if (meta.status === 'published') fail(id + ' 已正式发布，向导不会把它改回灰度；请回工作台点「更新已发布版」', 409);
  const c = await studio.confirm(id, actor, { checked: true, mode: 'beta' });
  const r = await studio.publish(id, actor, c.token, 'beta');
  const pub = await markPublished(slug, lang, { prod: { at: new Date().toISOString(), recordCount: r.recordCount, consistent: r.consistent, hidden: true } }, actor);
  return { id, ...r, published: pub };
}

// ---------- 编辑器字段 AI 助手（只读：只返回建议，不写任何数据）----------
const ASSIST_FIELDS = ['title', 'intro', 'tags', 'charName', 'charIntro', 'charSystemPrompt'];
async function assistField(b) {
  const lang = checkLang(b.locale);
  const field = str(b.field, 40);
  if (!ASSIST_FIELDS.includes(field)) fail('该字段不支持 AI 修改：' + field);
  const mode = ['instruct', 'polish', 'regen'].includes(b.mode) ? b.mode : 'polish';
  const instruction = str(b.instruction, 600).trim();
  if (mode === 'instruct' && !instruction) fail('请填写修改要求');
  const current = field === 'tags' ? normTags(b.current) : str(b.current, 8000).trim();
  if ((field === 'tags' ? !current.length : !current)) fail('当前字段为空，请先填写内容再让 AI 修改');
  const ctx = b.context || {};
  const base = {
    field, locale: lang, native: LANGS[lang].native, current, instruction, mode, charName: str(b.charName, 80),
    context: { title: str(ctx.title, 120), intro: str(ctx.intro, 1200), tags: normTags(ctx.tags),
      characters: (Array.isArray(ctx.characters) ? ctx.characters : []).slice(0, 12).map(c => ({ name: str(c.name, 60), intro: str(c.intro, 240) })) },
  };
  const take = r => field === 'tags' ? normTags(r.json.value) : str(r.json.value, 8000).trim();
  let r = await creative(P.assistField(base), { temperature: mode === 'regen' ? 0.9 : mode === 'polish' ? 0.5 : 0.4 });
  let value = take(r); let change = str(r.json.change, 300);
  if (field === 'tags' ? !value.length : !value) fail('模型未返回内容，请重试');
  let warning = null;
  if (lang !== 'zh-Hans' && lang !== 'zh-Hant') {
    const issue = scriptIssue(lang, Array.isArray(value) ? value.join(' ') : value);
    if (issue) {
      r = await creative(P.assistField({ ...base, retryNote: '上一次输出未通过语言检查（' + issue + '），请确保 value 完全使用' + LANGS[lang].native + '。', lastValue: Array.isArray(value) ? value.join('、') : value }), { temperature: 0.3 });
      value = take(r); change = str(r.json.change, 300);
      if (field === 'tags' ? !value.length : !value) fail('模型未返回内容，请重试');
      warning = scriptIssue(lang, Array.isArray(value) ? value.join(' ') : value);
    }
  }
  return { field, locale: lang, value, change, warning };
}

async function assistImage(b) {
  const kind = b.kind === 'poster' ? 'poster' : 'avatar';
  const lang = checkLang(b.locale || 'zh-Hans');
  const ctx = b.context || {};
  const artStyle = str(b.artStyle, 20) || '国风插画';
  const instruction = str(b.instruction, 500).trim();
  const charKey = str(b.charKey, 60);
  const chars = Array.isArray(ctx.characters) ? ctx.characters.slice(0, 12) : [];
  const target = kind === 'avatar' ? (chars.find(c => c.key === charKey) || {}) : {};
  const r = await creative(P.imagePromptFor({ kind, native: LANGS[lang].native, artStyle, instruction,
    context: { title: str(ctx.title, 120), intro: str(ctx.intro, 1200), tags: normTags(ctx.tags),
      characters: chars.map(c => ({ name: str(c.name, 60), intro: str(c.intro, 240) })),
      charName: str(target.name, 60), charIntro: str(target.intro, 300), charSystemPrompt: str(target.systemPrompt, 800) } }), { temperature: 0.7 });
  const prompt = str(r.json.prompt, 2000).trim();
  if (!prompt) fail('模型未返回图像提示词，请重试');
  const img = await llm.image({ base: wcfg.agnesBase, key: wcfg.agnesKey, model: wcfg.imageModel,
    prompt: prompt + ', no text, no letters, no watermark', size: wcfg.imageSize, ratio: kind === 'poster' ? wcfg.posterRatio : wcfg.avatarRatio, timeoutMs: 55000 });
  return { kind, prompt, image: img };
}

// ---------- 在线测试：读取一个已保存模板的当前内容（只读，不写任何数据）----------
// 优先回读 Development 已写入的 CloudKit 记录（= App 真正拿到的内容，含线上手改）；未写入时退回 GitHub 模板。
async function inspect(b) {
  const slug = checkSlug(b.slug);
  const t = await gh.getTemplate(slug);
  if (!t) fail('模板不存在：' + slug, 404);
  const m = await gh.getMeta(slug);
  let records = null, drift = null;
  try {
    const tpl = t.template;
    const opt = (tpl && tpl.legacy && tpl.legacy.recordNames) ? ckOptsForLegacy(tpl) : undefined;
    const dev = await ck.readTemplate(config.dev, slug, opt);
    if (dev.all.length) {
      const story = dev.byType['CD_Story'][0];
      const pack = dev.byType['CD_StoryLocalePack'][0];
      const chars = dev.byType['CD_StoryCharacter'].filter(c => Number(ck.fieldValue(c, 'CD_isDeleted')) !== 1 || Number(ck.fieldValue(c, 'CD_isUser')) === 1);
      const packHidden = pack ? Number(ck.fieldValue(pack, 'CD_isDeleted')) === 1 : true;
      const storyHidden = story ? Number(ck.fieldValue(story, 'CD_isDeleted')) === 1 : true;
      records = { env: 'development', template: story || null, characters: chars, localePacks: pack ? [pack] : [],
        locale: pack ? String(ck.fieldValue(pack, 'CD_locale') || '') : schemaLocale(tpl), regions: pack ? String(ck.fieldValue(pack, 'CD_regions') || '') : '',
        // 存量频道没有语言包：App 对无语言包的旧频道默认中文可见（StoryLocaleResolver），所以有 story 即可测试
        visible: !!(story && (pack ? (!storyHidden && !packHidden) : !storyHidden)) };
      const d = studio.templateDrift(tpl, m.meta, dev);
      drift = { drift: d.drift, diffCount: d.diff.length, templateTitle: d.templateTitle, devTitle: d.devTitle };
    }
  } catch (e) { console.error('[wizard] inspect 回读 Development 失败，退回 GitHub 模板: ' + e.message); }
  return { slug, template: t.template, meta: m.meta, records, drift };
}
function ckOptsForLegacy(tpl) {
  const n = schemaNames(tpl);
  return { storyName: n.story, names: n.names };
}
function schemaNames(tpl) {
  const schema = require('./schema');
  const n = schema.names(tpl);
  const names = new Set([n.story, ...Object.values(n.characters), ...n.playbooks.map(p => p.name)]);
  if (n.localePack) names.add(n.localePack);
  if (n.agent) names.add(n.agent);
  return { story: n.story, names };
}
function schemaLocale(tpl) { return String((tpl && tpl.locale) || 'zh-Hans'); }

module.exports = {
  buildTemplate, templateSlug, validateLang, scriptIssue, alignUnit, normKey, normSlug, normTags, globalModel,
  precheck, masterStory, masterPrompt, localize, backTranslate, translate, revise, regenField, image, chat,
  slugCheck, draftSave, draftGet, draftList, publishSave, publishDev, publishProd, inspect, assistField, assistImage,
};