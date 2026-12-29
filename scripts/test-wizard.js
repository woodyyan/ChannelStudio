'use strict';
// AI 创建频道离线自测：不联网、不需要任何密钥。node scripts/test-wizard.js
const assert = require('assert');
const chat = require('../lib/wizard-chat');
const wizard = require('../lib/wizard');
const { validateTemplate } = require('../lib/validate');
let n = 0; const queue = []; const ok = (name, fn) => queue.push([name, fn]);

// ---- 1. 与 App ChatReplyStrategies.swift 对齐 ----
ok('removePrefix：去「（时间）名字说：」前缀', () => {
  assert.strictEqual(chat.removePrefix('（2026/12/28 11:15）孙悟空说：妖怪哪里跑！', '孙悟空'), '妖怪哪里跑！');
  assert.strictEqual(chat.removePrefix('孙悟空：俺老孙来也', '孙悟空'), '俺老孙来也');
  assert.strictEqual(chat.removePrefix('（笑）好吧', '八戒'), '好吧');
  assert.strictEqual(chat.removePrefix('  直接台词  ', 'x'), '直接台词');
});
ok('buildContext：最近 20 条 + 去噪（"OK" 因 Swift 大小写 bug 不被过滤）', () => {
  const msgs = Array.from({ length: 25 }, (_, i) => ({ name: 'a', text: 't' + i }));
  assert.strictEqual(chat.buildContext(msgs).length, 20);
  const c = chat.buildContext([{ name: 'a', text: '嗯' }, { name: 'a', text: '哈哈' }, { name: 'a', text: 'OK' }, { name: 'a', text: 'ok' }, { name: 'a', text: 'yes' }, { name: 'a', text: '好的呀' }]);
  assert.deepStrictEqual(c.map(x => x.text), ['OK', 'ok', 'yes', '好的呀']);
});
ok('buildRequest：system → 当前时间 → 历史（user/assistant + 名字说：）', () => {
  const ch = { name: '孙悟空', systemPrompt: '你是孙悟空', isTimeSensitive: true };
  const t = Date.UTC(2026, 11, 28, 3, 15);
  const req = chat.buildRequest({ character: ch, history: [{ name: '小白龙', text: '师兄好', createdAt: t }, { name: '孙悟空', text: '嗯哼', createdAt: t }],
    first: false, intl: 'zh-CN', tz: 'Asia/Shanghai', now: new Date(t) });
  assert.strictEqual(req[0].role, 'system'); assert.strictEqual(req[0].content, '你是孙悟空\n\n');
  assert.strictEqual(req[1].role, 'system'); assert.ok(req[1].content.startsWith('当前时间：2026年12月28日'), req[1].content);
  assert.deepStrictEqual(req[2], { role: 'user', content: '（2026/12/28 11:15）小白龙说：师兄好' });
  assert.strictEqual(req[3].role, 'assistant');
  const noTime = chat.buildRequest({ character: { ...ch, isTimeSensitive: false }, history: [], first: true, intl: 'zh-CN', tz: 'Asia/Shanghai' });
  assert.strictEqual(noTime.length, 1);
});

// ---- 2. 模板构建 → 现有 validateTemplate 全部通过 ----
function sampleProject() {
  const langs = ['zh-Hans', 'zh-Hant', 'en-US', 'ja-JP', 'ko-KR'];
  const keys = [['tang', false], ['wukong', false], ['me', true]];
  const content = {}; langs.forEach(l => { content[l] = { title: '标题' + l, intro: '介绍', tags: ['神话', '喜剧'],
    characters: keys.map(([k, u]) => ({ key: k, name: k + '_' + l, intro: '介绍', systemPrompt: u ? '' : '你是' + k + '。'.repeat(30) })) }; });
  return { slug: 'xiyou_group', langs, replyStrategy: 'defaultChain', master: { posterPrompt: 'x', characters: keys.map(([k, u]) => ({ key: k, isUser: u })) },
    content, images: { poster: 'https://b.cos.ap-guangzhou.myqcloud.com/stories/xiyou_group/poster/a.jpg', avatars: { tang: 'https://x/a.jpg', wukong: 'https://x/b.jpg', me: 'https://x/c.jpg' } } };
}
ok('buildTemplate：5 个语言模板 id 后缀 + validateTemplate 通过', () => {
  const p = sampleProject();
  const ids = p.langs.map(l => { const t = wizard.buildTemplate(p, l); const vr = validateTemplate(t); assert.ok(vr.ok, l + ': ' + JSON.stringify(vr.errors)); return t.id; });
  assert.deepStrictEqual(ids, ['xiyou_group', 'xiyou_group_hant', 'xiyou_group_en', 'xiyou_group_ja', 'xiyou_group_ko']);
  const t = wizard.buildTemplate(p, 'ko-KR');
  assert.strictEqual(t.locale, 'ko-KR'); assert.strictEqual(t.playbooksEnabled, false);
  assert.strictEqual(t.characters.filter(c => c.isUser).length, 1); assert.strictEqual(t.characters.find(c => c.isUser).systemPrompt, '');
});
ok('buildTemplate：缺图片时 validateTemplate 拦截（R7）', () => {
  const p = sampleProject(); p.images.avatars = {};
  assert.ok(validateTemplate(wizard.buildTemplate(p, 'zh-Hans')).errors.some(e => e.code === 'R7'));
});

// ---- 3. 语种检查 / 规范化 ----
ok('scriptIssue：韩/日/英/繁/简', () => {
  assert.strictEqual(wizard.scriptIssue('ko-KR', '사부님, 앞산에 요기가 가득해요'), null);
  assert.ok(wizard.scriptIssue('ko-KR', '师父，前面山上妖气冲天'));
  assert.strictEqual(wizard.scriptIssue('ja-JP', 'お師匠様、前の山から妖気がします'), null);
  assert.ok(wizard.scriptIssue('ja-JP', '师父前面山上妖气冲天啊啊啊'));
  assert.ok(wizard.scriptIssue('en-US', 'Master 师父 is here'));
  assert.ok(wizard.scriptIssue('zh-Hant', '我们这里'));
  assert.ok(wizard.scriptIssue('zh-Hans', '我們這裡'));
});
ok('alignUnit：只保留输入键、key 原样、缺失回落原文', () => {
  const r = wizard.alignUnit({ title: 'a', characters: [{ key: 'k1', name: 'n' }] }, { title: 'A', extra: 1, characters: [{ key: 'HACK', name: 'N' }] });
  assert.deepStrictEqual(r, { title: 'A', characters: [{ key: 'k1', name: 'N' }] });
});
ok('normKey / normSlug / normTags', () => {
  const used = new Set(); assert.strictEqual(wizard.normKey('Sun Wukong!', used), 'sun_wukong'); assert.strictEqual(wizard.normKey('sun wukong', used), 'sun_wukong_2');
  assert.strictEqual(wizard.normSlug('Xi You-Group'), 'xi_you_group');
  assert.deepStrictEqual(wizard.normTags('神话；喜剧,冒险'), ['神话', '喜剧', '冒险']);
});

// ---- 4. /api/logout rewrite → login.js 行为不变 ----
ok('login.js：?action=logout 清 cookie，不读口令', () => {
  const handler = require('../api/login');
  const headers = {}; let body = '';
  const res = { setHeader: (k, v) => { headers[k] = v; }, end: s => { body = s; }, statusCode: 0, headersSent: false };
  return handler({ method: 'POST', url: '/api/login?action=logout', query: { action: 'logout' }, headers: {} }, res).then(() => {
    assert.strictEqual(res.statusCode, 200); assert.ok(/studio_session=;/.test(headers['Set-Cookie'])); assert.deepStrictEqual(JSON.parse(body), { ok: true });
  });
});

// ---- 5. 模型配置：Agnes 创作 + 方舟对话 ----
ok('wizard-config：默认值与环境变量覆盖', () => {
  const { wcfg } = require('../lib/wizard-config');
  const keep = { ...process.env };
  delete process.env.CHAT_MODEL; delete process.env.AGNES_TEXT_MODEL;
  assert.strictEqual(wcfg.chatModel, 'deepseek-v4-1-flash-economy-261214');
  assert.strictEqual(wcfg.agnesBase, 'https://apihub.agnes-ai.com/v1');
  assert.strictEqual(wcfg.textModel, 'agnes-3.0-flash');
  assert.strictEqual(wcfg.imageModel, 'agnes-image-2.1-flash');
  assert.strictEqual(wcfg.chatBase, 'https://ark.cn-beijing.volces.com/api/v3');
  process.env.CHAT_MODEL = 'my-ark-model'; assert.strictEqual(wcfg.chatModel, 'my-ark-model');
  process.env.AGNES_POSTER_RATIO = '2.5:1'; assert.throws(() => wcfg.posterRatio);
  delete process.env.AGNES_API_KEY; assert.throws(() => wcfg.agnesKey, /AGNES_API_KEY/);
  Object.keys(process.env).forEach(k => { if (!(k in keep)) delete process.env[k]; }); Object.assign(process.env, keep);
});
ok('llm.image：Agnes 请求体 size+ratio+return_base64，解析 data[0].b64_json', async () => {
  const llm = require('../lib/llm');
  const orig = global.fetch; let sent;
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  global.fetch = async (url, init) => { sent = { url, body: JSON.parse(init.body), auth: init.headers.Authorization };
    return { ok: true, status: 200, text: async () => JSON.stringify({ data: [{ b64_json: png.toString('base64') }] }) }; };
  try {
    const r = await llm.image({ base: 'https://apihub.agnes-ai.com/v1', key: 'k', model: 'agnes-image-2.1-flash', prompt: 'p', size: '1K', ratio: '21:9' });
    assert.strictEqual(sent.url, 'https://apihub.agnes-ai.com/v1/images/generations');
    assert.deepStrictEqual(sent.body, { model: 'agnes-image-2.1-flash', prompt: 'p', size: '1K', return_base64: true, ratio: '21:9' });
    assert.strictEqual(sent.auth, 'Bearer k');
    assert.ok(r.dataUrl.startsWith('data:image/png;base64,'));
  } finally { global.fetch = orig; }
});

ok('publishSave：publishMaster=false 时拒绝发布中简母版', async () => {
  const gh = require('../lib/github');
  const orig = gh.getFile;
  gh.getFile = async () => ({ sha: 'x', text: JSON.stringify({ slug: 'xiyou_group', langs: ['zh-Hans', 'ja-JP'], publishMaster: false,
    review: { 'zh-Hans': true, 'ja-JP': true }, tests: { 'zh-Hans': { passed: true }, 'ja-JP': { passed: true } } }) });
  try {
    await assert.rejects(() => wizard.publishSave({ slug: 'xiyou_group', lang: 'zh-Hans', confirmSlug: 'xiyou_group' }, { name: 't' }), /不发布中文版/);
  } finally { gh.getFile = orig; }
});

ok('inspect：Development 有记录时用回读内容，否则退回 GitHub 模板', async () => {
  const gh = require('../lib/github'); const ck = require('../lib/cloudkit');
  const og = gh.getFile, ot = gh.getTemplate, om = gh.getMeta, or = ck.readTemplate;
  gh.getTemplate = async () => ({ sha: 'x', template: { title: 'GH 标题', locale: 'ja-JP', characters: [{ key: 'a', name: 'GH名', isUser: false }] } });
  gh.getMeta = async () => ({ meta: { status: 'testing' }, sha: 'm' });
  try {
    ck.readTemplate = async () => ({ all: [], byType: {} });
    const r1 = await wizard.inspect({ slug: 'demo_slug' });
    assert.strictEqual(r1.records, null); assert.strictEqual(r1.template.title, 'GH 标题');
    const v = x => ({ value: x });
    const rec = o => ({ fields: o });
    ck.readTemplate = async () => ({ all: [1, 2], byType: {
      CD_Story: [rec({ CD_title: v('云上标题'), CD_isDeleted: v(0), CD_replyStrategy: v('randomOne') })],
      CD_StoryLocalePack: [rec({ CD_locale: v('ko-KR'), CD_regions: v('KR'), CD_isDeleted: v(0) })],
      CD_StoryCharacter: [rec({ CD_name: v('悟空'), CD_isUser: v(0), CD_systemPrompt: v('sp'), CD_isDeleted: v(0), CD_characterKey: v('demo_slug_wk') }),
        rec({ CD_name: v('已下线'), CD_isUser: v(0), CD_isDeleted: v(1), CD_characterKey: v('demo_slug_old') })] } });
    const r2 = await wizard.inspect({ slug: 'demo_slug' });
    assert.strictEqual(r2.records.env, 'development'); assert.strictEqual(r2.records.visible, true); assert.strictEqual(r2.records.locale, 'ko-KR');
    assert.strictEqual(r2.records.characters.length, 1); assert.strictEqual(r2.records.template.fields.CD_title.value, '云上标题');
  } finally { gh.getFile = og; gh.getTemplate = ot; gh.getMeta = om; ck.readTemplate = or; }
});

ok('assistField：基于当前值修改、tags 规范化、非中文语种检查重试', async () => {
  const llm = require('../lib/llm');
  const keep = { ...process.env }; process.env.AGNES_API_KEY = 'k'; process.env.AGNES_TEXT_MODEL = 'm';
  const orig = llm.chatJSON; const calls = []; let n = 0;
  llm.chatJSON = async opts => { calls.push(opts.messages[1].content); n++;
    if (calls.length === 2) return { json: { value: '孙悟空', change: 'x' } };          // 第一次给了中文 → 触发重试
    if (calls.length === 3) return { json: { value: ['신화', '코미디', '모험'], change: '换了一组标签' } };
    return { json: { value: '你是孙悟空，每次回复不超过四十字，要听师父的话。', change: 'x' } }; };
  try {
    const r = await wizard.assistField({ field: 'charSystemPrompt', locale: 'ja-JP', current: 'あなたは孫悟空', mode: 'instruct', instruction: '加上不透露身份的约束', charName: '孫悟空',
      context: { title: '西遊', intro: 'i', tags: ['神話'], characters: [{ name: '孫悟空', intro: 'i' }] } });
    assert.ok(calls[0].includes('当前值') && calls[0].includes('あなたは孫悟空') && calls[0].includes('加上不透露身份的约束') && calls[0].includes('日本語'));
    assert.strictEqual(calls.length, 2); assert.ok(calls[1].includes('上一次输出'));   // 中文输出被语种检查拦下并重试
    assert.strictEqual(r.warning, null);
    const r2 = await wizard.assistField({ field: 'tags', locale: 'ko-KR', current: '神话；喜剧', mode: 'regen', context: {} });
    assert.deepStrictEqual(r2.value, ['신화', '코미디', '모험']);
    await assert.rejects(() => wizard.assistField({ field: 'charName', locale: 'zh-Hans', current: '孙悟空', mode: 'instruct', instruction: '' }), /修改要求/);
  } finally { llm.chatJSON = orig; Object.keys(process.env).forEach(k => { if (!(k in keep)) delete process.env[k]; }); Object.assign(process.env, keep); }
});

ok('legacy：存量频道转模板 + 原 recordName 写入 + 校验放宽旧资源名', () => {
  const legacy = require('../lib/legacy');
  const schema = require('../lib/schema');
  const { validateTemplate } = require('../lib/validate');
  const v = x => ({ value: x });
  const rec = o => ({ fields: o });
  const ch = { storyName: 'AAAA-BBBB-CCCC', envs: ['production', 'development'],
    story: { recordName: 'AAAA-BBBB-CCCC', fields: { CD_title: v('旧频道'), CD_intro: v('旧介绍'), CD_poster: v('OldPosterName'), CD_tagsString: v('治愈;奇幻'), CD_number: v(3), CD_replyStrategy: v('defaultChain'), CD_isDeleted: v(0) } },
    characters: [
      { recordName: 'C-1', fields: { CD_storyId: v('AAAA-BBBB-CCCC'), CD_name: v('阿麦'), CD_avatar: v('OldAvatar'), CD_intro: v('老板'), CD_systemPrompt: v('你是阿麦'), CD_isUser: v(0), CD_isDeleted: v(0) } },
      { recordName: 'C-2', fields: { CD_storyId: v('AAAA-BBBB-CCCC'), CD_name: v('我'), CD_avatar: v('OldAvatar2'), CD_intro: v('客人'), CD_systemPrompt: v(''), CD_isUser: v(1), CD_isDeleted: v(0) } } ],
    playbooks: [{ recordName: 'P-1', fields: { CD_characterId: v('C-1'), CD_stage: v(1), CD_storyline: v('第一幕'), CD_storylinePrompt: v('提示'), CD_keywordsString: v('面包;秘密'), CD_isDeleted: v(0) } }],
    eventAgents: [], localePacks: [] };
  const tpl = legacy.toTemplate(ch);
  assert.strictEqual(tpl.id, legacy.legacySlug('AAAA-BBBB-CCCC')); assert.strictEqual(tpl.legacy.recordNames.story, 'AAAA-BBBB-CCCC');
  assert.strictEqual(tpl.legacy.recordNames.characters.c1, 'C-1'); assert.strictEqual(tpl.playbooksEnabled, true);
  const n = schema.names(tpl);
  assert.strictEqual(n.story, 'AAAA-BBBB-CCCC'); assert.strictEqual(n.characters.c1, 'C-1'); assert.strictEqual(n.playbooks[0].name, 'P-1'); assert.strictEqual(n.localePack, '');
  const vr = validateTemplate(tpl); assert.ok(vr.ok, JSON.stringify(vr.errors));     // 旧资源名（非 URL）放行
  const ops = schema.buildOperations(tpl, { number: 3, isDeleted: 0, existingNames: new Set(['AAAA-BBBB-CCCC', 'C-1']) });
  assert.ok(ops.every(o => o.operationType === 'forceReplace' || o.record.recordName !== 'AAAA-BBBB-CCCC'));
  assert.ok(!ops.some(o => o.record.recordType === 'CD_StoryLocalePack'));              // 无语言包不新建
  const bad = JSON.parse(JSON.stringify(tpl)); bad.poster = ''; assert.ok(!validateTemplate(bad).ok);
  const modern = { id: 'x', title: 't', intro: 'i', poster: 'OldPoster', tags: ['a'], locale: 'zh-Hans', characters: [{ key: 'k', name: 'n', avatar: 'Old', intro: 'i', systemPrompt: 's' }] };
  assert.ok(!validateTemplate(modern).ok);                                            // 非存量仍要求 URL
});

ok('cloudkit.queryAll：按 continuationMarker 翻页取全量', async () => {
  const ck = require('../lib/cloudkit');
  const orig = global.fetch; const bodies = [];
  const keep = { ...process.env };
  const crypto = require('crypto');
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  Object.assign(process.env, { CK_CONTAINER: 'iCloud.test', CK_KEY_ID: 'k', CK_PRIVATE_KEY_PEM: privateKey.export({ type: 'sec1', format: 'pem' }) });
  const page = (n, from, marker) => ({ records: Array.from({ length: n }, (_, i) => ({ recordName: 'r' + (from + i), fields: { a: { value: 1 } } })), ...(marker ? { continuationMarker: marker } : {}) });
  global.fetch = async (url, init) => { const b = JSON.parse(init.body); bodies.push(b);
    const d = !b.continuationMarker ? page(100, 0, 'm1') : b.continuationMarker === 'm1' ? page(100, 100, 'm2') : page(37, 200);
    return { ok: true, status: 200, text: async () => JSON.stringify(d) }; };
  try {
    const rows = await ck.queryAll('CD_StoryCharacter', 'development');
    assert.strictEqual(rows.length, 237); assert.strictEqual(bodies.length, 3);
    assert.strictEqual(bodies[1].continuationMarker, 'm1'); assert.strictEqual(bodies[2].continuationMarker, 'm2');
    assert.strictEqual(new Set(rows.map(r => r.recordName)).size, 237);
  } finally { global.fetch = orig; Object.keys(process.env).forEach(k => { if (!(k in keep)) delete process.env[k]; }); Object.assign(process.env, keep); }
});

(async () => { for (const [name, fn] of queue) { await fn(); n++; console.log('OK   ' + name); } console.log('\n' + n + ' 项通过'); })().catch(e => { console.error('FAIL', e); process.exit(1); });