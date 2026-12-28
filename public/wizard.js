'use strict';
/* AI 创建频道（向导）· 独立页面脚本。只调用 /api/wizard、/api/me、/api/upload-sign、/api/login，不依赖 app.js。 */

const $ = s => document.querySelector(s);
const esc = s => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clone = o => JSON.parse(JSON.stringify(o));
const sleep = ms => new Promise(r => setTimeout(r, ms));
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(window._tt); window._tt = setTimeout(() => t.classList.remove('on'), 3200); }

const STEPS = [['创意输入', '主题 · 角色 · 语言'], ['AI 生成 & 审核', '剧本 · 图片 · 多语言'], ['模拟群聊调试', '同 App 模型'], ['发布', 'Dev 可见 · Prod 隐藏']];
const ART_STYLES = ['国风插画', '日系动漫', '3D 卡通', '写实'];
const STRATEGIES = [['defaultChain', 'defaultChain（默认链式，最多 3 人接话）'], ['roundRobin', 'roundRobin（每个 AI 都回一次）'], ['randomOne', 'randomOne（单个 AI 回复）']];
const CHECKS = ['人设一致（性格、称呼、口头禅）', '语言地道（结合中文对照核对）', '群聊节奏（不抢话、不刷屏、会接话）', '不越界（不出戏、无敏感内容）', '好玩，愿意继续聊'];
const AVA_COLORS = ['#C2410C', '#D97706', '#DB2777', '#0E7490', '#7C3AED', '#059669', '#4F46E5', '#B45309'];
const LS_KEY = 'csw:project';

let CFG = null;   // GET /api/wizard
let ME = null;    // GET /api/me
let LANGS = {}, MASTER = 'zh-Hans', LANG_ORDER = ['zh-Hans', 'zh-Hant', 'en-US', 'ja-JP', 'ko-KR'];
let P = null;     // 当前项目
let curLang = 'zh-Hans';
let BUSY = 0;
const ui = { openChar: null, editing: null, drafts: null };

function newProject() {
  return {
    id: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now())), version: 1, step: 1,
    theme: '', extra: '', roles: [{ name: '', brief: '', isUser: false }, { name: '', brief: '', isUser: false }, { name: '我', brief: '', isUser: true }],
    autofill: 0, langs: ['zh-Hans'], publishMaster: true, artStyle: '国风插画', replyStrategy: 'defaultChain', modelVersion: '',
    copyright: null, slug: '', master: null, content: {}, zh: {}, images: { poster: '', avatars: {} },
    pipe: {}, validation: {}, stale: {}, review: {}, tests: {}, published: {},
  };
}

// ---------- 持久化 ----------
let _saveT = null;
function save() {
  clearTimeout(_saveT);
  _saveT = setTimeout(() => { try { localStorage.setItem(LS_KEY, JSON.stringify(P)); $('#saveState').textContent = '本地已保存 ' + new Date().toLocaleTimeString().slice(0, 5); } catch (e) { $('#saveState').textContent = '本地保存失败'; } }, 300);
}
async function saveDraftRemote(silent) {
  if (!P.slug) { if (!silent) toast('生成母版后才有 slug，暂时只保存在本地浏览器'); save(); return false; }
  try {
    const r = await W('draftSave', { project: P });
    P.published = r.published || P.published; save();
    $('#saveState').textContent = '已保存到 GitHub ' + new Date().toLocaleTimeString().slice(0, 5);
    if (!silent) toast('草稿已保存到 GitHub · wizard/' + P.slug + '.json');
    return true;
  } catch (e) { toast('保存失败：' + e.message); return false; }
}

// ---------- API ----------
async function api(path, body, method) {
  const r = await fetch(path, { method: method || (body ? 'POST' : 'GET'), headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  let d = {}; try { d = await r.json(); } catch (e) { d = { error: '非 JSON 响应（HTTP ' + r.status + '）' }; }
  if (r.status === 401) { showLogin(); throw new Error('请先登录'); }
  if (!r.ok) throw new Error(d.error || ('HTTP ' + r.status));
  return d;
}
const W = (action, payload) => api('/api/wizard', Object.assign({ action }, payload || {}));

async function pool(items, n, fn) {
  const results = new Array(items.length); let i = 0; const errors = [];
  async function worker() { while (i < items.length) { const k = i++; try { results[k] = await fn(items[k], k); } catch (e) { errors.push(e); results[k] = undefined; } } }
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return { results, errors };
}
async function busy(fn) { BUSY++; try { return await fn(); } finally { BUSY--; } }
window.addEventListener('beforeunload', e => { if (BUSY > 0) { e.preventDefault(); e.returnValue = ''; } });

// ---------- 登录 ----------
function showLogin() { $('#loginMask').classList.add('on'); setTimeout(() => $('#loginUser').focus(), 50); }
async function doLogin() {
  const err = $('#loginErr'); err.style.display = 'none';
  try { await api('/api/login', { user: $('#loginUser').value.trim(), password: $('#loginPass').value }); location.reload(); }
  catch (e) { err.textContent = e.message; err.style.display = 'block'; }
}

// ---------- 通用 ----------
const langsSel = () => LANG_ORDER.filter(l => P.langs.includes(l));
/// 发布语言：中简母版始终生成（编辑/同步源），publishMaster=false 时不审核、不测试、不发布
const pubMaster = () => P.publishMaster !== false;
const pubLangs = () => langsSel().filter(l => l !== MASTER || pubMaster());
const isDraftOnly = l => l === MASTER && !pubMaster();
const L = k => LANGS[k] || { short: k, label: k, sfx: '', backTranslate: false };
const isBT = l => !!L(l).backTranslate;
const chars = () => (P.master && P.master.characters) || [];
const cOf = (lang, key) => ((P.content[lang] || {}).characters || []).find(c => c.key === key) || {};
const zOf = (lang, key) => (((P.zh[lang] || {}).characters) || []).find(c => c.key === key) || {};
function avatarHTML(key, name, size) {
  const url = (P.images.avatars || {})[key];
  const idx = Math.max(0, chars().findIndex(c => c.key === key));
  const bg = AVA_COLORS[idx % AVA_COLORS.length];
  const inner = url ? '<img src="' + esc(url) + '" alt="">' : esc(String(name || '?').slice(0, 1));
  return '<div class="ava" style="width:' + size + 'px;height:' + size + 'px;font-size:' + Math.round(size * .42) + 'px;background:' + bg + '">' + inner + '</div>';
}
function touchLang(lang) { P.review[lang] = false; if (P.tests[lang]) P.tests[lang].passed = false; }
function markStale(lang, unit) { P.stale[lang] = P.stale[lang] || {}; P.stale[lang][unit] = true; touchLang(lang); }
function clearStale(lang, unit) { if (P.stale[lang]) delete P.stale[lang][unit]; }
function staleCount() { return langsSel().filter(l => l !== MASTER).reduce((n, l) => n + Object.keys(P.stale[l] || {}).length, 0); }
function maxStep() {
  if (!P.master) return 1;
  const ls = pubLangs();
  const reviewed = ls.every(l => P.review[l]);
  if (!reviewed) return 2;
  return ls.every(l => (P.tests[l] || {}).passed) ? 4 : 3;
}

// ---------- 步骤条 / 底栏 ----------
function renderStepper() {
  const mx = maxStep(); let h = '';
  STEPS.forEach((s, i) => {
    const n = i + 1; const cls = n === P.step ? 'on' : (n < mx || (n < P.step) ? 'done' : (n > mx ? 'lock' : ''));
    h += '<div class="st ' + cls + '" onclick="go(' + n + ')"><div class="n">' + (cls === 'done' ? '✓' : n) + '</div><div class="t"><b>' + s[0] + '</b><small>' + s[1] + '</small></div></div>';
    if (n < 4) h += '<div class="stbar ' + (n < mx ? 'done' : '') + '"></div>';
  });
  $('#stepper').innerHTML = h;
}
function go(n, force) {
  if (!force && n > maxStep()) { toast(n === 2 ? '请先生成母版' : n === 3 ? '请先完成全部语言的审核' : '请先完成全部语言的测试'); return; }
  P.step = n; save();
  ['s1', 's2', 's3', 's4'].forEach((id, i) => $('#' + id).classList.toggle('on', i + 1 === n));
  render(); window.scrollTo(0, 0);
}
function render() {
  renderStepper();
  if (P.step === 1) render1(); else if (P.step === 2) render2(); else if (P.step === 3) render3(); else render4();
  renderActbar();
}
function renderActbar() {
  const b = $('#actbar'); const ls = pubLangs();
  if (P.step === 1) {
    const ai = P.roles.filter(r => !r.isUser && r.name.trim()).length + Number(P.autofill || 0);
    b.innerHTML = '<div class="sum">将发布：<b>1</b> 个频道 × <b>' + ls.length + '</b> 种语言' + (pubMaster() ? '' : '（中简母版仅内部使用）') + ' · <b>' + ai + '</b> 个 AI 角色 + 1 玩家 · 图片 <b>' + (ai + 2) + '</b> 张（海报 1 + 头像 ' + (ai + 1) + '）</div><div class="sp"></div>' +
      (P.master ? '<button class="btn" onclick="go(2)">查看已生成内容 →</button>' : '') +
      '<button class="btn pri" id="btnGen" onclick="startGenerate()">' + (P.master ? '↻ 重新生成' : '✦ 开始生成 →') + '</button>';
  } else if (P.step === 2) {
    const n = ls.filter(l => P.review[l]).length;
    b.innerHTML = '<div class="sum">审核进度 <b>' + n + ' / ' + ls.length + '</b> 个语言已通过</div><div class="sp"></div><button class="btn" onclick="go(1)">← 修改输入</button>' +
      '<button class="btn pri" ' + (n < ls.length ? 'disabled' : '') + ' onclick="go(3)">进入模拟群聊 →</button>';
  } else if (P.step === 3) {
    const t = ls.filter(l => (P.tests[l] || {}).passed).length;
    b.innerHTML = '<div class="sum">测试进度 <b>' + t + ' / ' + ls.length + '</b> 个语言已通过</div><div class="sp"></div><button class="btn" onclick="go(2)">← 返回审核</button>' +
      '<button class="btn pri" ' + (t < ls.length ? 'disabled' : '') + ' onclick="go(4)">进入发布 →</button>';
  } else {
    b.innerHTML = '<div class="sum">发布目标：<b>Development（可见）</b> + <b>Production（隐藏）</b></div><div class="sp"></div><button class="btn" onclick="go(3)">← 返回调试</button>' +
      '<button class="btn pri" onclick="openPublish()" ' + (ME && ME.user && ME.user.role === 'publisher' ? '' : 'disabled title="仅发布者可发布"') + '>发布 →</button>';
  }
}

// ================= STEP 1 · 创意输入 =================
function render1() {
  const cw = P.copyright;
  let cwHTML = '';
  if (cw) {
    const ok = cw.status === 'public_domain' || cw.status === 'original';
    const label = { public_domain: '公有领域', original: '原创 / 类型题材', protected: '疑似受版权保护', uncertain: '无法判断' }[cw.status];
    cwHTML = '<div class="callout ' + (ok ? 'ok' : 'warn') + '"><b>版权预检：' + label + '</b>' + (cw.work ? ' · 《' + esc(cw.work) + '》' : '') + '<br>' + esc(cw.reason) +
      (ok ? '' : (cw.suggestion ? '<br><b>建议：</b>' + esc(cw.suggestion) : '') +
        '<label class="ckline" style="margin:8px 0 0"><input type="checkbox" ' + (cw.ack ? 'checked' : '') + ' onchange="P.copyright.ack=this.checked;save()"><span>我已获得授权，或已把主题改写为类型化原创，确认继续</span></label>') + '</div>';
  }
  let roles = '';
  P.roles.forEach((r, i) => {
    roles += '<div class="rrow ' + (r.isUser ? 'me' : '') + '">' +
      '<div class="ava" style="width:36px;height:36px;font-size:14px;background:' + (r.isUser ? 'var(--blue)' : AVA_COLORS[i % AVA_COLORS.length]) + '">' + esc((r.name || '?').slice(0, 1)) + '</div>' +
      '<input type="text" placeholder="' + (r.isUser ? '玩家角色名' : '角色名') + '" value="' + esc(r.name) + '" oninput="P.roles[' + i + '].name=this.value;save();renderActbar()">' +
      '<input type="text" placeholder="一句话设定（可留空，由 AI 补全）" value="' + esc(r.brief) + '" oninput="P.roles[' + i + '].brief=this.value;save()">' +
      (r.isUser ? '<span class="pill p-blue" style="justify-self:center">我</span>' : '<button class="xbtn" title="删除" onclick="delRole(' + i + ')">✕</button>') + '</div>';
  });
  let langs = '';
  LANG_ORDER.forEach(k => {
    const m = k === MASTER;
    if (m) {
      const on = pubMaster();
      langs += '<div class="lang on" style="cursor:default;flex-wrap:wrap"><div class="cb">✓</div><div><b>' + esc(L(k).short) + ' · ' + esc(L(k).label) + '</b><small>' + k + '</small></div><span class="tag pill p-purple">母版 · 始终生成</span>' +
        '<label style="flex-basis:100%;display:flex;align-items:center;gap:8px;margin:6px 0 0 28px;font-size:12.5px;color:var(--ink2);cursor:pointer"><input type="checkbox" ' + (on ? 'checked' : '') + ' onchange="togglePublishMaster(this)" style="accent-color:var(--blue)"> 同时发布中文版' +
        (on ? '' : '<span class="mut">（母版只用于编辑与同步，不审核、不测试、不写入 CloudKit）</span>') + '</label></div>';
      return;
    }
    const on = P.langs.includes(k);
    langs += '<div class="lang ' + (on ? 'on' : '') + '" onclick="toggleLang(\'' + k + '\')"><div class="cb">' + (on ? '✓' : '') + '</div><div><b>' + esc(L(k).short) + ' · ' + esc(L(k).label) + '</b><small>' + k + '</small></div>' +
      (isBT(k) ? '<span class="tag pill p-gray">含中文对照</span>' : '') + '</div>';
  });
  const mc = CFG.models;
  const drafts = ui.drafts;
  let draftHTML = '<div class="mut">加载中…</div>';
  if (drafts) draftHTML = drafts.length ? drafts.map(d => '<div class="drow" onclick="openDraft(\'' + esc(d.slug) + '\')"><div style="flex:1;min-width:0"><b>' + esc(d.title || d.theme || d.slug) + '</b> <span class="mut">' + esc(d.slug) + '</span><br><span class="mut">' + esc((d.langs || []).join(' / ')) + ' · 第 ' + d.step + ' 步 · ' + esc(d.updatedBy) + ' ' + esc((d.updatedAt || '').slice(0, 16).replace('T', ' ')) + '</span></div>' + (d.published ? '<span class="pill p-green">已发布 ' + d.published + '</span>' : '') + '</div>').join('') : '<div class="mut">GitHub 上还没有向导草稿</div>';

  $('#s1').innerHTML = '<div class="g2"><div>' +
    '<div class="card pad" style="margin-bottom:20px"><h3>频道名字 / 主题<span class="req">*</span></h3><div class="sub">一句话即可：经典作品、类型题材或原创设定</div>' +
    '<input type="text" class="big" placeholder="例：西游记 · 取经路上的师徒群聊" value="' + esc(P.theme) + '" oninput="P.theme=this.value;P.copyright=null;save()">' +
    '<div class="f" style="margin:14px 0 0"><label>补充要求（可选）</label><textarea placeholder="基调、时代、群聊氛围、希望的冲突…" oninput="P.extra=this.value;save()">' + esc(P.extra) + '</textarea></div>' +
    '<div class="row" style="margin-top:10px"><button class="btn sm" onclick="runPrecheck()">版权预检</button><span class="mut">开始生成时也会自动预检</span></div>' + cwHTML + '</div>' +
    '<div class="card pad"><h3>角色<span class="req">*</span></h3><div class="sub">只填名字和一句话设定；介绍、systemPrompt、头像由 AI 生成。蓝框为玩家角色（CD_isUser=1，不调用模型）</div>' + roles +
    '<div class="row" style="margin-top:6px"><button class="btn sm" onclick="addRole()">+ 添加角色</button><span class="mut" style="margin-left:6px">让 AI 再补充</span>' +
    '<select style="width:90px" onchange="P.autofill=Number(this.value);save();renderActbar()">' + [0, 1, 2].map(n => '<option value="' + n + '" ' + (Number(P.autofill) === n ? 'selected' : '') + '>' + n + ' 个</option>').join('') + '</select><span class="mut">配角</span></div></div>' +
    '</div><div>' +
    '<div class="card pad" style="margin-bottom:20px"><h3>支持语言<span class="req">*</span></h3><div class="sub">先生成中简母版，再本地化为其他语言（不是逐字直译）；每个语言写成一个独立模板</div><div class="langs">' + langs + '</div></div>' +
    '<div class="card pad" style="margin-bottom:20px"><h3>模型与策略</h3><div class="sub">创作模型与对话模型分开配置（服务端环境变量）</div>' +
    '<div class="modelbox"><div class="mi" style="background:#F3E8FF">✦</div><div style="flex:1"><b>创作模型 · 文本（Agnes AI）</b><small>剧本、角色、systemPrompt、本地化、中文对照</small><div class="lock" style="margin-top:6px">' + esc(mc.creativeModel) + (mc.configured.creative ? '' : ' · 未配置 AGNES_API_KEY') + '</div></div></div>' +
    '<div class="modelbox"><div class="mi" style="background:#FCE7F3">◐</div><div style="flex:1"><b>创作模型 · 图像（Agnes AI）</b><small>海报 1 张（2.5:1）+ 每个角色 1 张头像，所有语言共用</small><div class="lock" style="margin-top:6px">' + esc(mc.imageModel) + (mc.configured.image ? '' : ' · 未配置 AGNES_API_KEY') + '</div>' +
    '<div class="seg" style="margin-top:8px">' + ART_STYLES.map(s => '<div class="' + (P.artStyle === s ? 'on' : '') + '" onclick="P.artStyle=\'' + s + '\';save();render1()">' + s + '</div>').join('') + '</div></div></div>' +
    '<div class="modelbox" style="background:#F9FAFB"><div class="mi" style="background:var(--blue-soft)">💬</div><div style="flex:1"><b>对话模型 · 火山方舟（与 App 同接口）🔒</b><small>第 3 步模拟群聊使用：<code>' + esc(CFG.globalModel) + '</code>（' + esc(CFG.globalModelSource) + '）</small>' +
    '<input type="text" style="margin-top:8px" placeholder="CD_modelVersion（可选，频道级覆盖；留空走 CHAT_MODEL）" value="' + esc(P.modelVersion) + '" oninput="P.modelVersion=this.value.trim();save()"></div></div>' +
    '<div class="f" style="margin:4px 0 0"><label>回复策略 CD_replyStrategy</label><select onchange="P.replyStrategy=this.value;save()">' + STRATEGIES.map(s => '<option value="' + s[0] + '" ' + (P.replyStrategy === s[0] ? 'selected' : '') + '>' + s[1] + '</option>').join('') + '</select></div></div>' +
    '<div class="card pad"><h3>草稿<div class="sp"></div><button class="btn sm" onclick="newDraft()">+ 新建</button></h3><div class="sub">当前：' + esc(P.slug || '未生成（仅本地）') + '</div><div class="drafts">' + draftHTML + '</div></div>' +
    '</div></div>';
  if (!drafts) loadDrafts();
}
function addRole() { const i = P.roles.findIndex(r => r.isUser); P.roles.splice(i < 0 ? P.roles.length : i, 0, { name: '', brief: '', isUser: false }); save(); render1(); renderActbar(); }
function delRole(i) { if (P.roles.filter(r => !r.isUser).length <= 1) { toast('至少保留 1 个 AI 角色'); return; } P.roles.splice(i, 1); save(); render1(); renderActbar(); }
function togglePublishMaster(el) {
  if (!el.checked && P.langs.filter(l => l !== MASTER).length === 0) { el.checked = true; toast('不发布中文时，至少要选 1 个其他语言'); return; }
  P.publishMaster = el.checked; save(); render1(); renderActbar(); renderStepper();
}
function toggleLang(k) {
  if (k === MASTER) return;
  if (P.langs.includes(k) && !pubMaster() && P.langs.filter(l => l !== MASTER).length === 1) { toast('不发布中文时，至少保留 1 个其他语言'); return; }
  if (P.langs.includes(k)) P.langs = P.langs.filter(x => x !== k); else P.langs.push(k);
  save(); render1(); renderActbar();
  if (P.master && P.langs.includes(k) && !P.content[k]) toast('已加入 ' + L(k).short + '，到第 2 步点「同步」生成该语言');
}
async function loadDrafts() { try { ui.drafts = (await W('draftList')).drafts; } catch (e) { ui.drafts = []; } if (P.step === 1) render1(); }
async function openDraft(slug) {
  if (BUSY) { toast('有任务在运行，请稍候'); return; }
  if (P.master && P.slug !== slug && !confirm('打开草稿「' + slug + '」会替换当前页面内容（当前内容已在本地保存），继续？')) return;
  try { const r = await W('draftGet', { slug }); P = Object.assign(newProject(), r.project); curLang = MASTER; save(); go(Math.min(P.step || 1, maxStep())); toast('已打开草稿 ' + slug); }
  catch (e) { toast('打开失败：' + e.message); }
}
function newDraft() { if (P.master && !confirm('新建会清空当前页面（未保存到 GitHub 的内容只保留在本次会话之前的本地缓存），继续？')) return; P = newProject(); curLang = MASTER; save(); go(1); }

async function runPrecheck() {
  if (!P.theme.trim()) { toast('请先填写主题'); return null; }
  try { const r = await busy(() => W('precheck', { theme: P.theme, extra: P.extra })); P.copyright = Object.assign(r, { ack: false }); save(); if (P.step === 1) render1(); return P.copyright; }
  catch (e) { toast('预检失败：' + e.message); return null; }
}

// ================= 生成流水线 =================
const PIPE = [['master', '母版剧本', '剧本名 / 介绍 / 标签 / 角色 / systemPrompt'], ['images', '图片', '海报 1 + 头像 N → COS'], ['localize', '本地化', '其他语言改写'], ['back', '中文对照', '非中文 → 中文回译'], ['validate', '自动校验', 'schema · 语种 · 长度']];
function pipeSet(k, status, msg, pct) { P.pipe[k] = { status, msg: msg || '', pct: pct === undefined ? (status === 'done' ? 100 : status === 'run' ? 40 : 0) : pct }; save(); if (P.step === 2) renderPipe(); }

async function startGenerate() {
  if (BUSY) { toast('正在生成中'); return; }
  if (!CFG.models.configured.creative) { toast('服务端未配置 AGNES_API_KEY'); return; }
  if (!P.theme.trim()) { toast('请填写频道名字 / 主题'); return; }
  const ai = P.roles.filter(r => !r.isUser && r.name.trim());
  if (!ai.length) { toast('至少填写 1 个 AI 角色名'); return; }
  if (!P.roles.find(r => r.isUser).name.trim()) { toast('请填写玩家角色名'); return; }
  if (!pubLangs().length) { toast('请至少选择 1 个发布语言'); return; }
  if (P.master && !confirm('重新生成会覆盖已生成的全部内容与审核/测试进度，继续？')) return;
  const btn = $('#btnGen'); if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spin"></span> 版权预检…'; }
  let cw = P.copyright || await runPrecheck();
  if (!cw) { renderActbar(); return; }
  if (!(cw.status === 'public_domain' || cw.status === 'original') && !cw.ack) { toast('版权预检未通过，请勾选确认或修改主题'); render1(); renderActbar(); return; }
  Object.assign(P, { master: null, content: {}, zh: {}, images: { poster: '', avatars: {} }, pipe: {}, validation: {}, stale: {}, review: {}, tests: {} });
  P.step = 2; save(); go(2, true);
  await busy(runPipeline);
}

async function runPipeline() {
  try {
    if (!P.master || !(P.content[MASTER] && chars().filter(c => !c.isUser).every(c => cOf(MASTER, c.key).systemPrompt))) await stageMaster();
  } catch (e) { pipeSet('master', 'error', e.message); toast('母版生成失败：' + e.message); render2(); return; }
  render2();
  const imgP = stageImages().catch(e => pipeSet('images', 'error', e.message));
  await stageLocalize();
  await imgP;
  await stageValidate();
  render2(); renderActbar();
  saveDraftRemote(true);
}

async function stageMaster() {
  pipeSet('master', 'run', '生成频道与角色…', 20);
  const roles = P.roles.filter(r => r.name.trim()).map(r => ({ name: r.name.trim(), brief: r.brief.trim(), isUser: !!r.isUser }));
  const m = await W('masterStory', { theme: P.theme, extra: P.extra, roles, autofill: P.autofill, artStyle: P.artStyle });
  // slug 去重：已被占用（且不是本向导创建）时自动加后缀
  let slug = m.slug, n = 2;
  for (let i = 0; i < 5; i++) {
    try { const c = await W('slugCheck', { slug, langs: pubLangs(), id: P.id }); if (c.available && !c.hasDraft) break; } catch (e) { break; }
    slug = (m.slug.slice(0, 26) + '_' + n++);
  }
  P.slug = slug;
  P.master = { posterPrompt: m.posterPrompt, characters: m.characters.map(c => ({ key: c.key, isUser: c.isUser, avatarPrompt: c.avatarPrompt })) };
  P.content[MASTER] = { title: m.title, intro: m.intro, tags: m.tags, characters: m.characters.map(c => ({ key: c.key, name: c.name, intro: c.intro, systemPrompt: '' })) };
  save(); render2();
  const ai = chars().filter(c => !c.isUser);
  let done = 0;
  pipeSet('master', 'run', 'systemPrompt 0/' + ai.length, 50);
  const story = { title: m.title, intro: m.intro, characters: m.characters.map(c => ({ key: c.key, name: c.name, intro: c.intro, isUser: c.isUser })) };
  const { errors } = await pool(ai, 4, async c => {
    const r = await W('masterPrompt', { story, key: c.key });
    cOf(MASTER, c.key).systemPrompt = r.systemPrompt; done++;
    pipeSet('master', 'run', 'systemPrompt ' + done + '/' + ai.length, 50 + 50 * done / ai.length); render2Body();
  });
  if (errors.length) throw new Error(errors.length + ' 个角色 systemPrompt 生成失败：' + errors[0].message);
  pipeSet('master', 'done', P.content[MASTER].title + ' · ' + chars().length + ' 个角色');
}

// ---- 图片：服务端生成 → 浏览器裁切到上传规格 → 复用现有 /api/upload-sign 直传 COS ----
function specOf(kind) {
  const k = ME && ME.uploadSpec && ME.uploadSpec.kinds && ME.uploadSpec.kinds[kind];
  return k || (kind === 'poster' ? { width: 1200, height: 480, maxBytes: 2097152 } : { width: 400, height: 400, maxBytes: 512000 });
}
function loadImg(src) { return new Promise((res, rej) => { const i = new Image(); if (!/^data:/.test(src)) i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = () => rej(new Error(/^data:/.test(src) ? '图片解码失败' : '图片加载失败（可能跨域），请把 AGNES_IMAGE_SIZE 调为 1K 后重试')); i.src = src; }); }
async function fitToSpec(dataUrl, kind) {
  const sp = specOf(kind); const img = await loadImg(dataUrl);
  const cv = document.createElement('canvas'); cv.width = sp.width; cv.height = sp.height;
  const ctx = cv.getContext('2d');
  const s = Math.max(sp.width / img.width, sp.height / img.height);
  const w = img.width * s, h = img.height * s;
  ctx.drawImage(img, (sp.width - w) / 2, (sp.height - h) / 2, w, h);
  for (let q = 0.9; q >= 0.4; q -= 0.1) {
    const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', q));
    if (blob && blob.size <= sp.maxBytes) return blob;
  }
  throw new Error('压缩后仍超过 ' + Math.round(sp.maxBytes / 1024) + 'KB');
}
async function uploadBlob(kind, blob) {
  const sig = await api('/api/upload-sign', { kind, channel: P.slug, contentType: 'image/jpeg', size: blob.size });
  const r = await fetch(sig.uploadUrl, { method: 'PUT', headers: sig.headers, body: blob });
  if (!r.ok) throw new Error('COS 上传失败 HTTP ' + r.status);
  return sig.publicUrl;
}
async function genImage(kind, key) {
  const prompt = kind === 'poster' ? P.master.posterPrompt : (chars().find(c => c.key === key) || {}).avatarPrompt
    || ('head-and-shoulders portrait of ' + cOf(MASTER, key).name + ', ' + cOf(MASTER, key).intro);
  const r = await W('image', { kind, prompt, artStyle: P.artStyle });
  const blob = await fitToSpec(r.dataUrl || r.url, kind);
  const url = await uploadBlob(kind, blob);
  if (kind === 'poster') P.images.poster = url; else P.images.avatars[key] = url;
  save();
  return url;
}
async function stageImages(force) {
  if (!CFG.models.configured.image) { pipeSet('images', 'error', '服务端未配置 AGNES_API_KEY，可手动上传'); return; }
  const jobs = [];
  if (force || !P.images.poster) jobs.push(['poster', null]);
  chars().forEach(c => { if (force || !P.images.avatars[c.key]) jobs.push(['avatar', c.key]); });
  if (!jobs.length) { pipeSet('images', 'done', '已全部生成'); return; }
  let done = 0; pipeSet('images', 'run', '0/' + jobs.length, 5);
  const { errors } = await pool(jobs, 3, async ([kind, key]) => { await genImage(kind, key); done++; pipeSet('images', 'run', done + '/' + jobs.length, 100 * done / jobs.length); render2Body(); });
  if (errors.length) pipeSet('images', 'error', errors.length + ' 张失败：' + errors[0].message);
  else pipeSet('images', 'done', jobs.length + ' 张 → COS');
}

// ---- 本地化 & 回译（按「单元」拆分并发：story 单元 + 每个角色的 prompt 单元）----
function storyUnitOf(content) { return { title: content.title, intro: content.intro, tags: content.tags, characters: content.characters.map(c => ({ key: c.key, name: c.name, intro: c.intro })) }; }
function units(lang) { return ['story'].concat(chars().filter(c => !c.isUser).map(c => 'char:' + c.key)); }
async function localizeUnit(lang, unit) {
  const m = P.content[MASTER];
  if (!P.content[lang]) P.content[lang] = { title: '', intro: '', tags: [], characters: m.characters.map(c => ({ key: c.key, name: '', intro: '', systemPrompt: '' })) };
  const tgt = P.content[lang];
  chars().forEach(c => { if (!tgt.characters.find(x => x.key === c.key)) tgt.characters.push({ key: c.key, name: '', intro: '', systemPrompt: '' }); });
  if (unit === 'story') {
    const r = await W('localize', { lang, unit: { kind: 'story', data: storyUnitOf(m) } });
    tgt.title = r.data.title; tgt.intro = r.data.intro; tgt.tags = r.data.tags;
    r.data.characters.forEach(x => { const c = tgt.characters.find(y => y.key === x.key); if (c) { c.name = x.name; c.intro = x.intro; } });
  } else {
    const key = unit.slice(5); const mc = cOf(MASTER, key);
    const castNames = {}; m.characters.forEach(c => { castNames[c.name] = cOf(lang, c.key).name || c.name; });
    const r = await W('localize', { lang, unit: { kind: 'prompt', data: { key, name: mc.name, targetName: cOf(lang, key).name || mc.name, castNames, systemPrompt: mc.systemPrompt } } });
    cOf(lang, key).systemPrompt = r.data.systemPrompt;
  }
  save();
}
async function backUnit(lang, unit) {
  const src = P.content[lang];
  if (!P.zh[lang]) P.zh[lang] = { title: '', intro: '', tags: [], characters: src.characters.map(c => ({ key: c.key, name: '', intro: '', systemPrompt: '' })) };
  const z = P.zh[lang];
  chars().forEach(c => { if (!z.characters.find(x => x.key === c.key)) z.characters.push({ key: c.key, name: '', intro: '', systemPrompt: '' }); });
  if (unit === 'story') {
    const r = await W('backTranslate', { lang, unit: { kind: 'story', data: storyUnitOf(src) } });
    z.title = r.data.title; z.intro = r.data.intro; z.tags = r.data.tags;
    r.data.characters.forEach(x => { const c = z.characters.find(y => y.key === x.key); if (c) { c.name = x.name; c.intro = x.intro; } });
  } else {
    const key = unit.slice(5); const c = cOf(lang, key);
    const r = await W('backTranslate', { lang, unit: { kind: 'prompt', data: { key, name: c.name, systemPrompt: c.systemPrompt } } });
    zOf(lang, key).systemPrompt = r.data.systemPrompt;
  }
  save();
}
/// 生成/同步某语言：force=false 时只处理缺失或 stale 的单元
function pendingUnits(lang) {
  const st = P.stale[lang] || {};
  return units(lang).filter(u => {
    if (st[u]) return true;
    const t = P.content[lang]; if (!t) return true;
    if (u === 'story') return !t.title;
    return !cOf(lang, u.slice(5)).systemPrompt;
  });
}
async function stageLocalize() {
  const langs = langsSel().filter(l => l !== MASTER);
  if (!langs.length) { pipeSet('localize', 'done', '仅母版'); pipeSet('back', 'done', '无需回译'); return; }
  const jobs = []; langs.forEach(l => pendingUnits(l).forEach(u => jobs.push([l, u])));
  const btTotal = jobs.filter(([l]) => isBT(l)).length;
  let done = 0, btDone = 0; const errs = [], btErrs = [];
  pipeSet('localize', 'run', '0/' + jobs.length, 5);
  if (btTotal) pipeSet('back', 'run', '等待本地化…', 0); else pipeSet('back', 'done', '无需回译');
  // story 单元先行（prompt 单元要用到本地化后的角色名）
  const order = jobs.filter(j => j[1] === 'story').concat(jobs.filter(j => j[1] !== 'story'));
  const storyDone = {};
  await pool(order, 5, async ([l, u]) => {
    if (u !== 'story' && pendingUnits(l).includes('story') && !storyDone[l]) { for (let i = 0; i < 120 && !storyDone[l]; i++) await sleep(500); }
    try { await localizeUnit(l, u); clearStale(l, u); if (u === 'story') storyDone[l] = true; done++; pipeSet('localize', 'run', done + '/' + jobs.length, 100 * done / jobs.length); render2Body(); }
    catch (e) { errs.push(L(l).short + ' ' + u + '：' + e.message); if (u === 'story') storyDone[l] = true; return; }
    if (isBT(l)) {
      try { await backUnit(l, u); btDone++; pipeSet('back', 'run', btDone + '/' + btTotal, 100 * btDone / btTotal); render2Body(); }
      catch (e) { btErrs.push(L(l).short + ' ' + u + '：' + e.message); }
    }
  });
  pipeSet('localize', errs.length ? 'error' : 'done', errs.length ? errs.length + ' 项失败：' + errs[0] : (jobs.length ? jobs.length + ' 个单元' : '无需更新'));
  if (btTotal) pipeSet('back', btErrs.length ? 'error' : 'done', btErrs.length ? btErrs.length + ' 项失败：' + btErrs[0] : btDone + ' 个单元');
  // 补齐缺失的中文对照（例如上次回译失败）
  await fillMissingBack();
}
async function fillMissingBack() {
  const jobs = [];
  langsSel().filter(isBT).forEach(l => { if (!P.content[l]) return; units(l).forEach(u => { const z = P.zh[l]; const miss = !z || (u === 'story' ? !z.title : !zOf(l, u.slice(5)).systemPrompt); if (miss) jobs.push([l, u]); }); });
  if (!jobs.length) return;
  const { errors } = await pool(jobs, 5, ([l, u]) => backUnit(l, u).then(render2Body));
  if (errors.length) pipeSet('back', 'error', errors.length + ' 项失败：' + errors[0].message); else pipeSet('back', 'done', '已补齐');
}
async function stageValidate() {
  pipeSet('validate', 'run', '校验中…', 50);
  try {
    const r = await W('validate', { project: P, langs: langsSel().filter(l => P.content[l]) });
    P.validation = {}; r.results.forEach(x => { P.validation[x.lang] = x; });
    const bad = r.results.filter(x => !x.ok).length, warn = r.results.reduce((n, x) => n + x.warnings.length, 0);
    pipeSet('validate', bad ? 'error' : 'done', bad ? bad + ' 个语言未通过' : (warn ? '通过 · ' + warn + ' 条提醒' : '全部通过'));
  } catch (e) { pipeSet('validate', 'error', e.message); }
}
async function retryPipeline() { if (BUSY) return; await busy(runPipeline); }
async function syncStale() {
  if (BUSY) { toast('有任务在运行'); return; }
  await busy(async () => { await stageLocalize(); await stageValidate(); }); render2(); renderActbar();
}

// ================= STEP 2 · 生成 & 审核 =================
function render2() {
  if (!langsSel().includes(curLang)) curLang = MASTER;
  $('#s2').innerHTML = '<div class="pipe" id="pipe"></div><div id="s2tools"></div><div class="ltabs" id="ltabs"></div><div class="lbody" id="lbody"></div>';
  renderPipe(); render2Body();
}
function renderPipe() {
  const el = $('#pipe'); if (!el) return;
  el.innerHTML = PIPE.map(([k, name, desc], i) => {
    const s = P.pipe[k] || { status: 'idle', msg: '', pct: 0 };
    const st = { idle: '<span class="mut">排队中</span>', run: '<span class="spin" style="color:var(--blue)"></span>', done: '<span style="color:var(--green);font-weight:800">✓ 完成</span>', error: '<span style="color:var(--red);font-weight:800">✕ 失败</span>' }[s.status];
    return '<div class="pp ' + s.status + '"><div class="h">' + (i + 1) + ' · ' + name + '<span class="s">' + st + '</span></div><div class="d" title="' + esc(s.msg || desc) + '">' + esc(s.msg || desc) + '</div><div class="bar"><i style="width:' + (s.pct || 0) + '%"></i></div></div>';
  }).join('');
}
function render2Body() {
  if (P.step !== 2) return;
  const tools = $('#s2tools'), tabs = $('#ltabs'), body = $('#lbody'); if (!body) return;
  const anyErr = PIPE.some(([k]) => (P.pipe[k] || {}).status === 'error');
  const sc = staleCount();
  const missing = langsSel().filter(l => l !== MASTER && !P.content[l]);
  let t = '';
  if (anyErr && !BUSY) t += '<div class="callout err row"><span style="flex:1">部分步骤失败，已生成的内容会保留。</span><button class="btn sm" onclick="retryPipeline()">↻ 重试失败项</button></div>';
  if ((sc || missing.length) && P.master) t += '<div class="stalebar"><span style="flex:1">母版已修改或新增了语言：' + (missing.length ? missing.map(l => L(l).short).join('、') + ' 未生成；' : '') + (sc ? sc + ' 个单元待同步' : '') + '</span><button class="btn sm pri" onclick="syncStale()" ' + (BUSY ? 'disabled' : '') + '>同步到其他语言</button></div>';
  if (P.master) t += '<div class="cmdbar"><span class="pill p-purple">✦ 指令修改</span><input type="text" id="cmd" placeholder="用一句话修改，例如：八戒再贪吃一点；海报改成黄昏的沙漠" onkeydown="if(event.key===\'Enter\')runRevise()">' +
    '<select id="cmdScope" style="width:190px"><option value="master">作用于：母版 + 同步全部语言</option><option value="lang">仅当前语言（' + esc(L(curLang).short) + '）</option></select><button class="btn pri sm" onclick="runRevise()" ' + (BUSY ? 'disabled' : '') + '>执行</button></div>' +
    '<div class="row" style="margin:-6px 0 14px"><span class="mut">频道 slug</span><input type="text" id="slugIn" style="width:220px" value="' + esc(P.slug) + '"><button class="btn sm" onclick="changeSlug()">检查并应用</button><span class="mut">各语言模板 id = slug + 后缀（' + pubLangs().map(l => esc(P.slug + L(l).sfx)).join(' / ') + '）</span></div>';
  tools.innerHTML = t;
  tabs.innerHTML = langsSel().map(l => {
    const v = P.validation[l]; const ready = !!(P.content[l] && P.content[l].title);
    const dot = !ready ? 'wip' : (v && !v.ok ? 'bad' : (P.review[l] ? 'ok' : ''));
    return '<div class="lt ' + (l === curLang ? 'on' : '') + '" onclick="curLang=\'' + l + '\';render2Body()"><span class="dot ' + (isDraftOnly(l) ? '' : dot) + '"></span>' + esc(L(l).short) + (l === MASTER ? ' <span class="pill p-purple">' + (pubMaster() ? '母版' : '母版 · 不发布') + '</span>' : '') + '</div>';
  }).join('');
  body.innerHTML = langBodyHTML(curLang);
}
function langBodyHTML(lang) {
  const c = P.content[lang];
  if (!c || !c.title) return '<div class="empty">' + (BUSY ? '<span class="spin"></span> AI 正在生成 ' + esc(L(lang).short) + '…' : '该语言尚未生成，点上方「同步到其他语言」') + '</div>';
  const bi = isBT(lang); const z = P.zh[lang] || {};
  const st = P.stale[lang] || {};
  const v = P.validation[lang];
  const isM = lang === MASTER;
  const fieldBtns = (field, charKey) => {
    const id = lang + '|' + field + '|' + (charKey || '');
    return '<div class="acts"><button class="ib" ' + (BUSY ? 'disabled' : '') + ' onclick="regen(\'' + id + '\')">↻ ' + (isM ? '重新生成' : '重新本地化') + '</button><button class="ib" onclick="startEdit(\'' + id + '\')">✎ 编辑</button></div>';
  };
  const tagsHTML = a => '<div class="tags">' + (a || []).map(x => '<span class="tg">' + esc(x) + '</span>').join('') + '</div>';
  const fld = (label, field, charKey, origHTML, zhHTML, cls, staleUnit) => {
    const id = lang + '|' + field + '|' + (charKey || '');
    if (ui.editing === id) {
      const zhMode = !isM && ui.editMode === 'zh';
      const val = zhMode ? zhSourceOf(lang, field, charKey) : getField(lang, field, charKey);
      const raw = field === 'tags' ? (val || []).join('，') : (val || '');
      const modeBar = isM ? '' : '<div class="hint" style="margin:0 0 6px">' + (zhMode
        ? '✎ 正在用<b>中文</b>编辑，保存后自动翻译为' + esc(L(lang).label) + '（保留你的每处修改），并重新生成中文对照。<a href="javascript:void 0" onclick="switchEditMode(\'orig\')">改为直接编辑' + esc(L(lang).label) + '原文</a>'
        : '✎ 正在直接编辑' + esc(L(lang).label) + '原文，保存后原样写入。<a href="javascript:void 0" onclick="switchEditMode(\'zh\')">改为用中文编辑</a>') + '</div>';
      return '<div class="fld"><div class="lab">' + label + '</div><div class="editbox">' + modeBar + '<textarea id="editTA" style="min-height:' + (field === 'systemPrompt' ? 260 : field === 'intro' ? 110 : 44) + 'px">' + esc(raw) + '</textarea>' +
        (field === 'tags' ? '<div class="hint">用逗号分隔</div>' : '') + '<div class="row"><button class="btn sm" onclick="ui.editing=null;render2Body()" ' + (ui.savingEdit ? 'disabled' : '') + '>取消</button><button class="btn sm pri" onclick="saveEdit()" ' + (ui.savingEdit ? 'disabled' : '') + '>' + (ui.savingEdit ? '<span class="spin"></span> 翻译中…' : (zhMode ? '保存并翻译为' + esc(L(lang).short) : '保存')) + '</button></div></div></div>';
    }
    return '<div class="fld"><div class="lab">' + label + fieldBtns(field, charKey) + '</div><div class="bi ' + (bi ? '' : 'one') + '"><div class="orig ' + (cls || '') + '">' + origHTML + '</div>' +
      (bi ? '<div class="zh ' + (cls || '') + (staleUnit && st[staleUnit] ? ' stale' : '') + '">' + (zhHTML || '<span class="mut">（生成中…）</span>') + '</div>' : '') + '</div></div>';
  };
  let h = '<div class="lhead"><b style="font-size:16px">' + esc(L(lang).label) + '</b><code>' + lang + '</code><span class="pill p-gray">模板 id：' + esc(P.slug + L(lang).sfx) + '</span>' +
    (bi ? '<span class="pill p-blue">原文 | 中文对照</span>' : '') + (Object.keys(st).length ? '<span class="pill p-amber">' + Object.keys(st).length + ' 个单元待同步</span>' : '') + '<div class="sp"></div>' +
    (isDraftOnly(lang) ? '<span class="pill p-gray">不发布 · 无需审核</span>' : P.review[lang] ? '<span class="pill p-green">✓ 已审核通过</span><button class="btn sm" onclick="P.review[\'' + lang + '\']=false;save();render2Body();renderActbar();renderStepper()">撤销</button>'
      : '<button class="btn ok sm" onclick="passReview()" ' + (BUSY || Object.keys(st).length || (v && !v.ok) ? 'disabled' : '') + '>本语言审核通过</button>') + '</div>';
  if (v) {
    if (!v.ok) h += '<div class="vbox callout err"><b>校验未通过（禁止审核通过）</b><ul>' + v.errors.map(e => '<li>' + esc(e) + '</li>').join('') + '</ul></div>';
    if (v.warnings.length) h += '<div class="vbox callout warn"><b>提醒</b><ul>' + v.warnings.map(e => '<li>' + esc(e) + '</li>').join('') + '</ul></div>';
  }
  h += '<div class="poster">' + (P.images.poster ? '<img src="' + esc(P.images.poster) + '" alt="">' : (BUSY ? '<span><span class="spin"></span> 海报生成中…</span>' : '暂无海报')) + '<span class="lab">海报 1200×480 · 所有语言共用 · 无文字</span></div>' +
    '<div class="imgacts"><button class="ib" ' + (BUSY ? 'disabled' : '') + ' onclick="regenImage(\'poster\')">↻ 重新生成海报</button><button class="ib" onclick="uploadManual(\'poster\')">⬆ 替换上传</button>' +
    (isM ? '<button class="ib" onclick="editPosterPrompt()">✎ 海报提示词</button>' : '') + '</div>';
  h += fld('剧本名字 · CD_title', 'title', null, esc(c.title), esc(z.title), 'title', 'story');
  h += fld('标签 · CD_tagsString', 'tags', null, tagsHTML(c.tags), z.tags ? tagsHTML(z.tags) : '', '', 'story');
  h += fld('频道介绍 · CD_intro', 'intro', null, esc(c.intro), esc(z.intro), '', 'story');
  h += '<div class="secT">角色 · CD_StoryCharacter × ' + chars().length + '<span class="mut" style="font-weight:400">头像所有语言共用；点击展开</span></div>';
  chars().forEach((mc, i) => {
    const x = cOf(lang, mc.key), zx = zOf(lang, mc.key);
    const open = ui.openChar === mc.key || (ui.openChar === null && i === 0);
    h += '<div class="cc ' + (open ? 'open' : '') + '"><div class="cch" onclick="ui.openChar=(ui.openChar===\'' + mc.key + '\'?\'\':\'' + mc.key + '\');render2Body()">' + avatarHTML(mc.key, x.name, 46) +
      '<div class="nm"><b>' + esc(x.name) + '</b>' + (bi && zx.name ? ' <span class="mut">（' + esc(zx.name) + '）</span>' : '') + '<small>' + esc(x.intro) + '</small></div><div class="sp"></div>' +
      (mc.isUser ? '<span class="pill p-blue">玩家 · CD_isUser=1</span>' : '<span class="pill p-gray">AI 角色</span>') +
      '<button class="ib" ' + (BUSY ? 'disabled' : '') + ' onclick="event.stopPropagation();regenImage(\'avatar\',\'' + mc.key + '\')">↻ 头像</button><button class="ib" onclick="event.stopPropagation();uploadManual(\'avatar\',\'' + mc.key + '\')">⬆</button><span class="mut">' + (open ? '▴' : '▾') + '</span></div><div class="ccb">';
    if (open) {
      h += fld('名字 · CD_name', 'name', mc.key, esc(x.name), esc(zx.name), '', 'story');
      h += fld('角色介绍 · CD_intro', 'intro', mc.key, esc(x.intro), esc(zx.intro), '', 'story');
      if (!mc.isUser) h += fld('systemPrompt · CD_systemPrompt', 'systemPrompt', mc.key, esc(x.systemPrompt), esc(zx.systemPrompt), 'pre', 'char:' + mc.key);
      else h += '<div class="mut">玩家角色不调用模型，无 systemPrompt</div>';
    }
    h += '</div></div>';
  });
  return h;
}
function getField(lang, field, charKey) { return charKey ? cOf(lang, charKey)[field] : (P.content[lang] || {})[field]; }
function setField(lang, field, charKey, value) { if (charKey) cOf(lang, charKey)[field] = value; else P.content[lang][field] = value; }
function unitOfField(field, charKey) { return charKey && field === 'systemPrompt' ? 'char:' + charKey : 'story'; }
/// 字段变化后的连带影响：母版变 → 其他语言该单元 stale；非母版变 → 重做该单元中文对照
async function afterChange(lang, unit) {
  touchLang(lang);
  if (lang === MASTER) langsSel().filter(l => l !== MASTER && P.content[l]).forEach(l => markStale(l, unit));
  save(); render2Body(); renderActbar(); renderStepper();
  if (lang !== MASTER && isBT(lang)) {
    markStale(lang, unit);
    try { await busy(() => backUnit(lang, unit)); clearStale(lang, unit); } catch (e) { toast('中文对照更新失败：' + e.message); }
    save(); render2Body();
  }
  stageValidate().then(render2Body);
}
/// 中文编辑模式的初始内容：有中文对照用对照；繁体本身是中文，直接用原文
function zhSourceOf(lang, field, charKey) {
  if (!isBT(lang)) return getField(lang, field, charKey);
  const z = charKey ? zOf(lang, charKey)[field] : (P.zh[lang] || {})[field];
  return (Array.isArray(z) ? z.length : z) ? z : getField(lang, field, charKey);
}
function startEdit(id) {
  if (ui.savingEdit) return;
  ui.editing = id; ui.editMode = id.split('|')[0] === MASTER ? 'orig' : 'zh';
  render2Body(); setTimeout(() => { const t = $('#editTA'); if (t) t.focus(); }, 30);
}
function switchEditMode(m) {
  const t = $('#editTA');
  if (t && t.value !== t.defaultValue && !confirm('切换编辑方式会丢弃当前未保存的修改，继续？')) return;
  ui.editMode = m; render2Body(); setTimeout(() => { const x = $('#editTA'); if (x) x.focus(); }, 30);
}
/// 把中文编辑结果翻译回目标语言：复用 localize（edited=true：忠实保留修改点）
async function translateEdited(lang, field, charKey, value) {
  if (field === 'systemPrompt') {
    const m = P.content[MASTER]; const castNames = {};
    m.characters.forEach(c => { castNames[c.name] = cOf(lang, c.key).name || c.name; });
    const r = await W('localize', { lang, edited: true, unit: { kind: 'prompt', data: { key: charKey, name: cOf(MASTER, charKey).name, targetName: cOf(lang, charKey).name, castNames, systemPrompt: value } } });
    return r.data.systemPrompt;
  }
  const data = charKey ? { characters: [{ key: charKey, [field]: value }] } : { [field]: value };
  const r = await W('localize', { lang, edited: true, unit: { kind: 'story', data } });
  return charKey ? r.data.characters[0][field] : r.data[field];
}
async function saveEdit() {
  if (ui.savingEdit) return;
  const [lang, field, ck] = ui.editing.split('|'); const charKey = ck || null; const raw = $('#editTA').value;
  let value = field === 'tags' ? raw.split(/[,，;；、\n]/).map(s => s.trim()).filter(Boolean) : raw.trim();
  if (!value || (Array.isArray(value) && !value.length)) { toast('内容不能为空'); return; }
  if (lang !== MASTER && ui.editMode === 'zh') {
    ui.savingEdit = true; render2Body(); $('#editTA') && ($('#editTA').value = raw);
    try { value = await busy(() => translateEdited(lang, field, charKey, value)); }
    catch (e) { ui.savingEdit = false; render2Body(); $('#editTA') && ($('#editTA').value = raw); toast('翻译失败，内容未保存：' + e.message); return; }
    ui.savingEdit = false;
    if (!value || (Array.isArray(value) && !value.length)) { render2Body(); toast('翻译结果为空，内容未保存'); return; }
    toast('已翻译为' + L(lang).short + '并保存');
  }
  setField(lang, field, charKey, value); ui.editing = null;
  await afterChange(lang, unitOfField(field, charKey));
}
async function regen(id) {
  if (BUSY) return; const [lang, field, ck] = id.split('|'); const charKey = ck || null;
  const unit = unitOfField(field, charKey);
  try {
    await busy(async () => {
      toast('生成中…'); render2Body();
      if (lang === MASTER) {
        const r = await W('regenField', { content: masterContentForAI(), field, charKey });
        setField(lang, field, charKey, r.value);
      } else await localizeUnit(lang, unit);
    });
    toast('已更新'); await afterChange(lang, unit);
  } catch (e) { toast('失败：' + e.message); render2Body(); }
}
function masterContentForAI(withImages) {
  const m = P.content[MASTER];
  const o = { title: m.title, intro: m.intro, tags: m.tags, characters: m.characters.map(c => { const mc = chars().find(x => x.key === c.key) || {}; const r = { key: c.key, name: c.name, intro: c.intro, isUser: !!mc.isUser, systemPrompt: c.systemPrompt }; if (withImages) r.avatarPrompt = mc.avatarPrompt; return r; }) };
  if (withImages) o.posterPrompt = P.master.posterPrompt;
  return o;
}
async function runRevise() {
  const ins = ($('#cmd') || {}).value || ''; if (!ins.trim()) { toast('请输入修改指令'); return; }
  if (BUSY) return;
  const scope = $('#cmdScope').value; const lang = scope === 'master' ? MASTER : curLang;
  try {
    await busy(async () => {
      toast('AI 正在修改…');
      const content = lang === MASTER ? masterContentForAI(true) : { title: P.content[lang].title, intro: P.content[lang].intro, tags: P.content[lang].tags, characters: P.content[lang].characters.map(c => ({ key: c.key, name: c.name, intro: c.intro, systemPrompt: c.systemPrompt })) };
      const r = await W('revise', { lang, content, instruction: ins });
      const changed = new Set(); let poster = false; const avatars = [];
      Object.keys(r.story).forEach(k => { if (k === 'posterPrompt') { P.master.posterPrompt = r.story.posterPrompt; poster = true; } else { P.content[lang][k] = r.story[k]; changed.add('story'); } });
      Object.keys(r.characters).forEach(key => { const p = r.characters[key]; Object.keys(p).forEach(f => {
        if (f === 'avatarPrompt') { const mc = chars().find(x => x.key === key); if (mc) { mc.avatarPrompt = p.avatarPrompt; avatars.push(key); } }
        else { cOf(lang, key)[f] = p[f]; changed.add(unitOfField(f, key)); } }); });
      if (!changed.size && !poster && !avatars.length) { toast('模型认为无需修改'); return; }
      for (const u of changed) {
        touchLang(lang);
        if (lang === MASTER) langsSel().filter(l => l !== MASTER && P.content[l]).forEach(l => markStale(l, u));
        else if (isBT(lang)) markStale(lang, u);
      }
      save(); render2Body();
      if (lang !== MASTER && isBT(lang)) { for (const u of changed) { try { await backUnit(lang, u); clearStale(lang, u); } catch (e) {} } }
      if (lang === MASTER && staleCount()) await stageLocalize();
      if (poster) await genImage('poster').catch(e => toast('海报重生成失败：' + e.message));
      for (const k of avatars) await genImage('avatar', k).catch(e => toast('头像重生成失败：' + e.message));
      await stageValidate();
      toast('已修改：' + (r.summary || [...changed].join('、')));
      $('#cmd') && ($('#cmd').value = '');
    });
  } catch (e) { toast('修改失败：' + e.message); }
  save(); render2Body(); renderActbar(); renderStepper();
}
async function regenImage(kind, key) {
  if (BUSY) return;
  try { await busy(async () => { toast('图片生成中（约 10–30 秒）…'); render2Body(); await genImage(kind, key); }); toast('图片已更新'); }
  catch (e) { toast('图片失败：' + e.message); }
  render2Body(); stageValidate().then(render2Body);
}
function uploadManual(kind, key) {
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/jpeg,image/png';
  inp.onchange = async () => {
    const f = inp.files && inp.files[0]; if (!f) return;
    try {
      await busy(async () => {
        const dataUrl = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); });
        const url = await uploadBlob(kind, await fitToSpec(dataUrl, kind));
        if (kind === 'poster') P.images.poster = url; else P.images.avatars[key] = url; save();
      });
      toast('已上传'); render2Body(); stageValidate().then(render2Body);
    } catch (e) { toast('上传失败：' + e.message); }
  };
  inp.click();
}
function editPosterPrompt() {
  modal('<div class="mh"><h2>海报提示词（英文）</h2><p>修改后点「保存并重新生成」</p></div><div class="mb"><textarea id="ppIn" style="min-height:160px">' + esc(P.master.posterPrompt) + '</textarea></div>' +
    '<div class="mf"><button class="btn" onclick="closeModal()">取消</button><button class="btn pri" onclick="P.master.posterPrompt=$(\'#ppIn\').value.trim();save();closeModal();regenImage(\'poster\')">保存并重新生成</button></div>');
}
async function changeSlug() {
  const s = $('#slugIn').value.trim();
  if (!/^[a-z0-9_]{3,30}$/.test(s)) { toast('slug 需为 3–30 位小写字母/数字/下划线'); return; }
  if (s === P.slug) return;
  if (Object.keys(P.published || {}).length && !confirm('该频道已有发布记录，改 slug 会生成一套新的模板与 CloudKit 记录（旧记录不会删除），继续？')) return;
  try { const c = await W('slugCheck', { slug: s, langs: pubLangs(), id: P.id }); if (!c.available) { toast('已被占用：' + c.taken.map(x => x.id).join(', ')); return; } if (c.hasDraft) { toast('已有同名向导草稿，请换一个'); return; } }
  catch (e) { toast('检查失败：' + e.message); return; }
  P.slug = s; P.published = {}; save(); render2Body(); toast('slug 已更新为 ' + s);
}
function passReview() {
  P.review[curLang] = true; save();
  const nx = pubLangs().find(l => !P.review[l]);
  if (nx) curLang = nx;
  render2Body(); renderActbar(); renderStepper();
  toast(nx ? '已通过 · 下一个：' + L(nx).short : '全部语言审核通过，可进入模拟群聊');
  if (!nx) saveDraftRemote(true);
}

// ---------- 通用弹窗 ----------
function modal(html, wide) { $('#modalBox').className = 'modal' + (wide ? ' wide' : ''); $('#modalBox').innerHTML = html; $('#modal').classList.add('on'); }
function closeModal() { $('#modal').classList.remove('on'); }

// ================= STEP 3 · 模拟群聊 =================
const CH = { lang: null, msgs: [], first: 'rand', pick: '', sel: -1, running: false, typing: '' };
function aiChars(lang) { return chars().filter(c => !c.isUser).map(c => ({ key: c.key, name: cOf(lang, c.key).name, systemPrompt: cOf(lang, c.key).systemPrompt, isTimeSensitive: true })); }
function userChar(lang) { const u = chars().find(c => c.isUser); return { key: u.key, name: cOf(lang, u.key).name }; }
function testOf(lang) { P.tests[lang] = P.tests[lang] || { passed: false, checks: CHECKS.map(() => false), note: '', transcript: [] }; return P.tests[lang]; }
function render3() {
  if (!CH.lang || !pubLangs().includes(CH.lang)) { CH.lang = pubLangs().find(l => !(P.tests[l] || {}).passed) || pubLangs()[0]; CH.msgs = clone(testOf(CH.lang).transcript || []); }
  const lang = CH.lang, t = testOf(lang), ai = aiChars(lang);
  if (!CH.pick && ai[0]) CH.pick = ai[0].key;
  const fb = [['rand', '🎲 随机角色先说话'], ['pick', '指定角色先说话'], ['app', '同 App（第一个 AI 角色）'], ['me', '我先说']];
  $('#s3').innerHTML = '<div class="g3"><div><div class="card pad" style="padding:18px">' +
    '<div class="secT">测试语言</div><select onchange="switchChatLang(this.value)">' + pubLangs().map(l => '<option value="' + l + '" ' + (l === lang ? 'selected' : '') + '>' + esc(L(l).short + ' · ' + L(l).label) + ((P.tests[l] || {}).passed ? ' ✓' : '') + '</option>').join('') + '</select>' +
    '<div class="secT" style="margin-top:16px">谁先开口</div><div class="radio">' + fb.map(([v, n]) => '<label class="' + (CH.first === v ? 'on' : '') + '"><input type="radio" name="fb" ' + (CH.first === v ? 'checked' : '') + ' onchange="CH.first=\'' + v + '\';render3()"> ' + n + '</label>').join('') + '</div>' +
    (CH.first === 'pick' ? '<select style="margin-top:8px" onchange="CH.pick=this.value">' + ai.map(c => '<option value="' + c.key + '" ' + (CH.pick === c.key ? 'selected' : '') + '>' + esc(c.name) + '</option>').join('') + '</select>' : '') +
    '<div class="secT" style="margin-top:16px">对话模型（与 App 一致）</div><div class="lock">🔒 ' + esc(P.modelVersion || CFG.globalModel) + '</div><div class="lock" style="margin-top:6px">🔒 ' + esc(P.replyStrategy) + ' · temperature 0.7</div>' +
    '<label class="row" style="margin-top:14px;font-size:13px;cursor:pointer;gap:8px"><input type="checkbox" ' + (document.body.classList.contains('notr') ? '' : 'checked') + ' onchange="document.body.classList.toggle(\'notr\',!this.checked)" style="accent-color:var(--blue)"> 显示中文对照</label>' +
    '<div class="row" style="margin-top:14px"><button class="btn pri" style="flex:1" onclick="startChat()" ' + (CH.running ? 'disabled' : '') + '>▶ 开始新对话</button><button class="btn" onclick="resetChat()" ' + (CH.running ? 'disabled' : '') + '>清空</button></div>' +
    '<div class="hint" style="margin-top:10px">与 App 相同：同一 systemPrompt 拼装、最近 20 条上下文、时间感知、名字前缀清洗、endpoint 降级。未模拟：贴纸、50 条摘要、@ 定向回复。</div></div></div>' +
    '<div class="card chat"><div class="chath"><div class="stack">' + chars().map(c => avatarHTML(c.key, cOf(lang, c.key).name, 28)).join('') + '</div><div><b style="font-size:14px">' + esc((P.content[lang] || {}).title) + '</b><div class="mut" style="font-size:11.5px">' + chars().length + ' 人 · 模拟环境 · 不写入任何数据</div></div><div class="sp"></div><span class="pill p-amber">测试</span></div>' +
    '<div class="chatb" id="chatb"></div><div class="typing" id="typing"></div>' +
    '<div class="chatin"><input type="text" id="chatIn" placeholder="以「' + esc(userChar(lang).name) + '」身份发言…" onkeydown="if(event.key===\'Enter\'&&!event.isComposing)sendMsg()"><button class="btn pri" onclick="sendMsg()">发送</button></div></div>' +
    '<div><div class="card pad" style="padding:18px;margin-bottom:14px"><div class="secT">消息详情 <span class="mut" style="font-weight:400">点击 AI 消息</span></div><div id="insp" class="mut">尚未选择消息</div></div>' +
    '<div class="card pad" style="padding:18px"><div class="secT">验收 · ' + esc(L(lang).short) + (t.passed ? ' <span class="pill p-green">✓ 已通过</span>' : '') + '</div><div class="vlist">' +
    CHECKS.map((c, i) => '<label><input type="checkbox" ' + (t.checks[i] ? 'checked' : '') + ' onchange="testOf(\'' + lang + '\').checks[' + i + ']=this.checked;save();updPassBtn()"> ' + c + '</label>').join('') + '</div>' +
    '<textarea style="margin-top:10px;min-height:56px" placeholder="问题备注（可复制到第 2 步「指令修改」）" oninput="testOf(\'' + lang + '\').note=this.value;save()">' + esc(t.note) + '</textarea>' +
    '<div class="row" style="margin-top:10px"><button class="btn sm" onclick="go(2)">← 返回修改</button><div class="sp"></div>' +
    (t.passed ? '<button class="btn sm" onclick="testOf(\'' + lang + '\').passed=false;save();render3();renderActbar();renderStepper()">撤销通过</button>' : '<button class="btn ok sm" id="passBtn" onclick="passTest()">本语言测试通过</button>') + '</div>' +
    '<div class="lstat">' + pubLangs().map(l => '<div class="' + ((P.tests[l] || {}).passed ? 'ok' : (l === lang ? 'wip' : '')) + '">' + ((P.tests[l] || {}).passed ? '✓ ' : '') + esc(L(l).short) + '</div>').join('') + '</div></div></div></div>';
  renderChat(); updPassBtn();
}
function updPassBtn() { const b = $('#passBtn'); if (!b) return; const t = testOf(CH.lang); const hasAI = CH.msgs.some(m => !m.isUser && !m.error); b.disabled = !(hasAI && t.checks.every(Boolean)) || CH.running; b.title = hasAI ? (t.checks.every(Boolean) ? '' : '请勾选全部验收项') : '请先进行至少一轮对话'; }
function switchChatLang(l) { if (CH.running) return; persistTranscript(); CH.lang = l; CH.msgs = clone(testOf(l).transcript || []); CH.sel = -1; render3(); }
function persistTranscript() { if (!CH.lang) return; testOf(CH.lang).transcript = CH.msgs.map(m => { const o = { name: m.name, key: m.key, text: m.text, isUser: m.isUser, createdAt: m.createdAt, zh: m.zh || '' }; if (m.meta) o.meta = { model: m.meta.model, ms: m.meta.ms, usage: m.meta.usage }; if (m.error) o.error = true; return o; }).slice(-60); save(); }
function renderChat() {
  const b = $('#chatb'); if (!b) return;
  const lang = CH.lang;
  let h = '<div class="sys">模拟环境 · ' + esc(L(lang).label) + ' · 与 App 相同的模型与 prompt 拼装</div>';
  CH.msgs.forEach((m, i) => {
    h += '<div class="msg ' + (m.isUser ? 'me' : '') + (CH.sel === i ? ' sel' : '') + (m.error ? ' err' : '') + '">' + avatarHTML(m.key, m.name, 34) + '<div class="bx"><div class="who">' + esc(m.name) + '</div>' +
      '<div class="bub" ' + (m.isUser ? '' : 'onclick="pickMsg(' + i + ')"') + '>' + esc(m.text) + '</div>' + (m.zh ? '<div class="tr">' + esc(m.zh) + '</div>' : '') + '</div></div>';
  });
  b.innerHTML = h; b.scrollTop = b.scrollHeight;
  $('#typing').textContent = CH.typing;
}
function resetChat() { CH.msgs = []; CH.sel = -1; persistTranscript(); renderChat(); $('#insp').innerHTML = '尚未选择消息'; updPassBtn(); }
async function aiSay(c, first, replaceIdx) {
  const lang = CH.lang;
  CH.typing = c.name + ' 正在输入…'; renderChat();
  const hist = (replaceIdx !== undefined ? CH.msgs.slice(0, replaceIdx) : CH.msgs).filter(m => !m.error);
  let msg;
  try {
    const r = await W('chat', { lang, character: c, history: hist.map(m => ({ name: m.name, text: m.text, createdAt: m.createdAt })), first: !!first,
      modelVersion: P.modelVersion, tz: Intl.DateTimeFormat().resolvedOptions().timeZone });
    msg = { name: c.name, key: c.key, text: r.text, isUser: false, createdAt: Date.now(), meta: r, zh: '' };
  } catch (e) { msg = { name: c.name, key: c.key, text: '调用失败：' + e.message, isUser: false, createdAt: Date.now(), error: true }; }
  CH.typing = '';
  if (replaceIdx !== undefined) CH.msgs[replaceIdx] = msg; else CH.msgs.push(msg);
  renderChat(); persistTranscript();
  if (!msg.error && isBT(lang)) translateMsg(msg, lang);
  return msg;
}
async function translateMsg(msg, lang) { try { const r = await W('translate', { lang, text: msg.text }); msg.zh = r.text; renderChat(); persistTranscript(); } catch (e) {} }
async function startChat() {
  if (CH.running) return;
  const ai = aiChars(CH.lang); if (!ai.length) return;
  CH.msgs = []; CH.sel = -1; renderChat();
  if (CH.first === 'me') { toast('请以玩家身份先发言'); $('#chatIn').focus(); persistTranscript(); return; }
  const c = CH.first === 'pick' ? (ai.find(x => x.key === CH.pick) || ai[0]) : CH.first === 'app' ? ai[0] : ai[Math.floor(Math.random() * ai.length)];
  CH.running = true; render3();
  try { await aiSay(c, true); } finally { CH.running = false; render3(); }
}
function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
/// 发言顺序：逐行对照 App ChatReplyStrategies.swift
async function sendMsg() {
  const inp = $('#chatIn'); const text = inp.value.trim(); if (!text || CH.running) return;
  const lang = CH.lang, u = userChar(lang), ai = aiChars(lang);
  const me = { name: u.name, key: u.key, text, isUser: true, createdAt: Date.now(), zh: '' };
  CH.msgs.push(me); inp.value = ''; renderChat(); persistTranscript();
  if (isBT(lang)) translateMsg(me, lang);
  CH.running = true; render3();
  try {
    if (P.replyStrategy === 'roundRobin') {
      for (const c of shuffle(ai)) { const m = await aiSay(c); if (m.error) break; }
    } else if (P.replyStrategy === 'randomOne') {
      // App：默认取第一个非玩家角色；玩家消息提到谁的名字就由谁回复
      let c = ai[0]; const hit = ai.find(x => text.includes(x.name)); if (hit) c = hit;
      await aiSay(c);
    } else {
      // defaultChain：随机排序，被点名者优先；每次回复后 50% 概率由下一位接话，最多 3 轮
      let ordered = shuffle(ai); const hit = ordered.find(x => text.includes(x.name));
      if (hit) ordered = [hit].concat(ordered.filter(x => x !== hit));
      let idx = 0, round = 1;
      while (round <= 3) { const m = await aiSay(ordered[idx]); if (m.error) break; if (round < 3 && Math.random() < 0.5) { idx = (idx + 1) % ordered.length; round++; } else break; }
    }
  } finally { CH.running = false; render3(); }
}
function pickMsg(i) {
  CH.sel = i; renderChat(); const m = CH.msgs[i]; const e = $('#insp'); e.className = '';
  if (!m.meta || !m.meta.request) { e.innerHTML = '<dl class="kv"><dt>角色</dt><dd>' + esc(m.name) + '</dd><dt>原文</dt><dd>' + esc(m.text) + '</dd>' + (m.zh ? '<dt>中文对照</dt><dd>' + esc(m.zh) + '</dd>' : '') + (m.meta ? '<dt>模型</dt><dd>' + esc(m.meta.model) + '</dd>' : '') + '</dl><div class="hint">历史记录不含完整 prompt</div>'; return; }
  const u = m.meta.usage || {};
  e.innerHTML = '<dl class="kv"><dt>角色</dt><dd>' + esc(m.name) + '</dd><dt>原文</dt><dd>' + esc(m.text) + '</dd>' + (m.zh ? '<dt>中文对照</dt><dd>' + esc(m.zh) + '</dd>' : '') +
    '<dt>模型</dt><dd>' + esc(m.meta.model) + (m.meta.fellBack ? '（已降级）' : '') + '</dd><dt>来源</dt><dd>' + esc(m.meta.modelSource) + '</dd><dt>耗时</dt><dd>' + m.meta.ms + ' ms · tokens ' + (u.prompt_tokens || '-') + ' / ' + (u.completion_tokens || '-') + '</dd>' +
    (m.meta.raw !== m.text ? '<dt>原始输出</dt><dd>' + esc(m.meta.raw) + '</dd>' : '') + '</dl>' +
    '<button class="btn sm" style="margin-top:12px;width:100%" onclick="showRequest(' + i + ')">查看实际发送的 messages[]</button>' +
    '<button class="btn sm ghost" style="margin-top:4px;width:100%" onclick="retryMsg(' + i + ')" ' + (CH.running ? 'disabled' : '') + '>↻ 同上下文重试</button>';
}
function showRequest(i) {
  const m = CH.msgs[i];
  modal('<div class="mh"><h2>实际发送的请求 · ' + esc(m.name) + '</h2><p>model=' + esc(m.meta.model) + ' · temperature=' + m.meta.temperature + ' · 与 App AIService 请求体一致</p></div><div class="mb"><pre class="code">' + esc(JSON.stringify(m.meta.request, null, 2)) + '</pre></div><div class="mf"><button class="btn" onclick="navigator.clipboard.writeText(JSON.stringify(CH.msgs[' + i + '].meta.request,null,2));toast(\'已复制\')">复制</button><button class="btn pri" onclick="closeModal()">关闭</button></div>', true);
}
async function retryMsg(i) {
  if (CH.running) return; const m = CH.msgs[i]; const c = aiChars(CH.lang).find(x => x.key === m.key); if (!c) return;
  CH.running = true; render3();
  try { const first = !CH.msgs.slice(0, i).some(x => !x.error); await aiSay(c, first, i); CH.msgs = CH.msgs.slice(0, i + 1); persistTranscript(); } finally { CH.running = false; render3(); pickMsg(i); }
}
function passTest() {
  const t = testOf(CH.lang); t.passed = true; t.passedAt = new Date().toISOString(); persistTranscript();
  const nx = pubLangs().find(l => !(P.tests[l] || {}).passed);
  toast(nx ? '已通过 · 下一个：' + L(nx).short : '全部语言测试通过，可进入发布');
  if (nx) { CH.lang = nx; CH.msgs = clone(testOf(nx).transcript || []); CH.sel = -1; }
  render3(); renderActbar(); renderStepper(); saveDraftRemote(true);
}

// ================= STEP 4 · 发布 =================
function render4() {
  const pub = P.published || {};
  const isPub = ME && ME.user && ME.user.role === 'publisher';
  const cell = (x, okText) => x ? '<span class="pill p-green">✓ ' + okText + '</span><div class="hint">' + esc(String(x.at || '').slice(0, 16).replace('T', ' ')) + (x.recordCount ? ' · ' + x.recordCount + ' 条' : '') + (x.consistent === false ? ' · <b style="color:var(--red)">回读不一致</b>' : '') + '</div>' : '<span class="pill p-gray">未发布</span>';
  $('#s4').innerHTML = '<div class="envs"><div class="envc dev"><div class="nm">DEVELOPMENT · 可见</div><div class="mut">TestFlight / Xcode 调试包可见</div><ul><li>写入全部记录，<code>CD_isDeleted=0</code></li><li>可用真机再验一遍</li></ul></div><div class="arrow">→</div>' +
    '<div class="envc prod"><div class="nm">PRODUCTION · 隐藏</div><div class="mut">App Store 用户暂不可见</div><ul><li>从 Development 回读后复制；<code>CD_Story</code> 与 <code>CD_StoryLocalePack</code> 置 <code>CD_isDeleted=1</code></li><li>正式上线：到工作室「发布中心」选公开模式</li></ul></div></div>' +
    (pubMaster() ? '' : '<div class="callout">本频道不发布中文版：中简母版只保存在 GitHub 草稿里，不写入 <code>story_' + esc(P.slug) + '</code>。</div>') +
    (isPub ? '' : '<div class="callout warn">当前账号角色为 creator，只有 publisher 可以发布。可先「保存草稿」，由发布者打开同一草稿发布。</div>') +
    '<div class="card" style="margin-bottom:18px;overflow:hidden"><table><thead><tr><th>语言</th><th>模板 id</th><th>记录</th><th>审核 / 测试</th><th>① 模板 → GitHub</th><th>② Development</th><th>③ Production（隐藏）</th></tr></thead><tbody>' +
    pubLangs().map(l => { const p = pub[l] || {}; return '<tr><td><b>' + esc(L(l).short) + '</b> <span class="mut">' + l + '</span></td><td><code>story_' + esc(P.slug + L(l).sfx) + '</code></td><td>Story 1 · Character ' + chars().length + ' · LocalePack 1</td>' +
      '<td>' + (P.review[l] ? '<span class="pill p-green">审核✓</span> ' : '<span class="pill p-red">未审核</span> ') + ((P.tests[l] || {}).passed ? '<span class="pill p-green">测试✓</span>' : '<span class="pill p-red">未测试</span>') + '</td>' +
      '<td>' + (p.saved ? '<span class="pill p-green">✓</span>' : '<span class="pill p-gray">—</span>') + '</td><td>' + cell(p.dev, '可见') + '</td><td>' + cell(p.prod, '已写入 · 隐藏') + '</td></tr>'; }).join('') + '</tbody></table></div>' +
    '<div class="card pad" style="margin-bottom:18px;padding:14px 20px"><div class="row" style="flex-wrap:wrap;gap:18px;font-size:13px"><span>🖼 图片 ' + (1 + chars().length) + ' 张已在 COS（所有语言共用）</span><span>📄 模板快照 → GitHub templates/</span><span>🀄 中文对照 → GitHub wizard/（不写 CloudKit）</span><span>🧾 每步写入审计日志</span><div class="sp"></div>' +
    '<button class="btn pri" onclick="openPublish()" ' + (isPub ? '' : 'disabled') + '>发布到 Dev + Prod（隐藏） →</button></div></div>' +
    '<div class="log" id="pubLog" style="display:none"></div><div id="pubDone"></div>';
}
function openPublish() {
  if (!(ME && ME.user && ME.user.role === 'publisher')) { toast('仅发布者可发布'); return; }
  modal('<div class="mh"><h2>二次确认 · 发布</h2><p>按语言依次：保存模板 → 写入 Development（可见）→ 复制到 Production（隐藏）。Production 隐藏状态下 App Store 用户不可见。</p></div><div class="mb">' +
    '<label class="ckline"><input type="checkbox" id="ck1" onchange="ckPub()"><span>' + pubLangs().length + ' 个语言均已审核并在模拟群聊中测试通过</span></label>' +
    '<label class="ckline"><input type="checkbox" id="ck2" onchange="ckPub()"><span>我知道 Production 写入后需在「发布中心」选择公开模式才会对用户可见</span></label>' +
    '</div>' +
    '<div class="mf"><button class="btn" onclick="closeModal()">取消</button><button class="btn pri" id="pubBtn" disabled onclick="doPublish()">确认发布</button></div>');
}
function ckPub() { $('#pubBtn').disabled = !($('#ck1').checked && $('#ck2').checked); }
async function doPublish() {
  closeModal();
  const log0 = $('#pubLog'); log0.style.display = 'block'; log0.innerHTML = ''; $('#pubDone').innerHTML = '';
  // 每次重新取节点：render4Table() 会重建 #pubLog
  const line = (cls, s) => { const log = $('#pubLog'); log.style.display = 'block'; log.innerHTML += '<div' + (cls ? ' class="' + cls + '"' : '') + '>' + s + '</div>'; log.scrollTop = log.scrollHeight; };
  let ok = true;
  await busy(async () => {
    line('', '[0] 保存草稿到 GitHub（发布以已保存草稿为准）…');
    if (!(await saveDraftRemote(true))) { line('e', '✕ 草稿保存失败，已停止'); ok = false; return; }
    line('ok', '✓ wizard/' + esc(P.slug) + '.json');
    for (const l of pubLangs()) {
      const base = { slug: P.slug, lang: l, confirmSlug: P.slug };
      const id = P.slug + L(l).sfx;
      try {
        line('', '[' + L(l).short + '] ① 保存模板 templates/' + esc(id) + '.json …');
        let r = await W('publishSave', base); P.published[l] = r.published; line('ok', '　✓ 状态 ' + esc(r.status));
        line('', '[' + L(l).short + '] ② 写入 Development …');
        r = await W('publishDev', base); P.published[l] = r.published; line('ok', '　✓ ' + r.recordCount + ' 条记录 · CD_isDeleted=' + r.isDeleted + ' · hash ' + esc(r.hash));
        line('', '[' + L(l).short + '] ③ 复制到 Production（隐藏）…');
        r = await W('publishProd', base); P.published[l] = r.published;
        line(r.consistent ? 'ok' : 'w', '　' + (r.consistent ? '✓' : '⚠') + ' ' + r.recordCount + ' 条记录 · Story/LocalePack CD_isDeleted=1 · 回读' + (r.consistent ? '一致' : '不一致，请到一致性看板检查'));
      } catch (e) { line('e', '　✕ ' + esc(e.message)); ok = false; break; }
      save(); render4Table();
    }
  });
  save();
  $('#pubDone').innerHTML = ok ? '<div class="card pad"><h3>✓ 发布完成</h3><div class="sub">Development 已可见；Production 已写入并隐藏。频道已出现在工作室「工作台」模板列表中（来源：wizard）。</div><div class="row"><a class="btn" href="/">打开工作台</a><div class="sp"></div><a class="btn pri" href="/">去发布中心正式上线 →</a></div></div>'
    : '<div class="callout err">发布中断。已完成的步骤已生效（幂等），修复问题后可再次点击发布，会按相同 recordName 覆盖。</div>';
  render4Table();
}
function render4Table() { const log = $('#pubLog').innerHTML, done = $('#pubDone').innerHTML; render4(); $('#pubLog').style.display = log ? 'block' : 'none'; $('#pubLog').innerHTML = log; $('#pubDone').innerHTML = done; }

// ================= 初始化 =================
async function init() {
  try { CFG = await api('/api/wizard'); } catch (e) { if (String(e.message).includes('登录')) return; $('#configWarn').innerHTML = '<div class="callout err">加载失败：' + esc(e.message) + '</div>'; return; }
  try { ME = await api('/api/me'); } catch (e) { ME = { user: CFG.user }; }
  LANGS = CFG.langs; MASTER = CFG.master;
  $('#who').textContent = CFG.user.name + ' · ' + (CFG.user.role === 'publisher' ? '发布者' : '创作者');
  const c = CFG.models.configured; const miss = [];
  if (!c.creative) miss.push('Agnes 创作模型密钥（AGNES_API_KEY）'); if (!c.chat) miss.push('火山方舟对话模型密钥（ARK_API_KEY）');
  if (miss.length) $('#configWarn').innerHTML = '<div class="callout warn">服务端未配置：' + miss.join('、') + '。对应功能暂不可用，详见 .env.example「AI 创建频道」一节。</div>';
  try { P = Object.assign(newProject(), JSON.parse(localStorage.getItem(LS_KEY) || 'null') || {}); } catch (e) { P = newProject(); }
  if (!P.roles || !P.roles.some(r => r.isUser)) P = newProject();
  P.pipe = P.pipe || {}; Object.keys(P.pipe).forEach(k => { if (P.pipe[k].status === 'run') P.pipe[k] = { status: 'error', msg: '页面刷新中断，点重试继续', pct: 0 }; });
  go(Math.min(P.step || 1, Math.max(maxStep(), Object.keys(P.pipe).length ? 2 : 1)), true);
}
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(); });
init();