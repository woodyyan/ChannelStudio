'use strict';

const SAMPLE_ID = 'qiqi_world_reference'; // 与 lib/config.js 的 sampleId 保持一致
const LOCALE_LABELS = { 'zh-Hans': '简体中文', 'zh-Hant': '繁体中文（港/台/澳）', 'en-US': '英文（美国）', 'ja-JP': '日文', 'ko-KR': '韩文' };
const DEFAULT_LOCALES = ['zh-Hans', 'zh-Hant', 'en-US', 'ja-JP', 'ko-KR'];
const S = { user: null, container: '', uploadSpec: null, activeChar: 0, templates: [], cur: { slug: null, sha: null, meta: null }, preview: null, status: null, stage: null, savedSnapshot: null, publishMode: null };
const $ = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));
const val = id => (document.getElementById(id) || {}).value || '';
const esc = s => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(path, opts = {}) {
  const r = await fetch(path, {
    method: opts.method || (opts.body ? 'POST' : 'GET'),
    headers: opts.body ? { 'Content-Type': 'application/json' } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  let d = {};
  try { d = await r.json(); } catch (e) { d = { error: '非 JSON 响应' }; }
  if (r.status === 401) { showLogin(); throw new Error('请先登录'); }
  if (!r.ok) throw new Error(d.error || ('HTTP ' + r.status));
  return d;
}
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(window._tt); window._tt = setTimeout(() => t.classList.remove('on'), 3200); }
/// 常驻通知：写入成功/失败专用，不自动消失，手动关闭；支持复制完整文本。
function notice(kind, msg) {
  const box = $('#notices'); if (!box) { toast(msg); return; }
  const el = document.createElement('div');
  el.className = 'notice ' + (kind === 'error' ? 'notice-error' : 'notice-success');
  el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  const icon = document.createElement('span'); icon.className = 'notice-icon'; icon.textContent = kind === 'error' ? '✕' : '✓';
  const text = document.createElement('div'); text.className = 'notice-text'; text.textContent = msg;
  const copyBtn = document.createElement('button'); copyBtn.className = 'notice-btn'; copyBtn.textContent = '复制';
  copyBtn.onclick = async () => {
    try { await navigator.clipboard.writeText(msg); copyBtn.textContent = '已复制'; }
    catch (e) {
      const range = document.createRange(); range.selectNodeContents(text);
      const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
      let ok = false; try { ok = document.execCommand('copy'); } catch (e2) {}
      copyBtn.textContent = ok ? '已复制' : '已选中，请手动复制';
    }
    setTimeout(() => { copyBtn.textContent = '复制'; }, 2000);
  };
  const closeBtn = document.createElement('button'); closeBtn.className = 'notice-btn notice-close'; closeBtn.textContent = '关闭'; closeBtn.setAttribute('aria-label', '关闭通知');
  closeBtn.onclick = () => el.remove();
  el.append(icon, text, copyBtn, closeBtn);
  box.appendChild(el);
}
/* ---------- 进度显示：后端单请求完成，不做假百分比；显示阶段 + 已用时长 + 不定进度条 ---------- */
let _progressTimer = null, _progressStart = 0;
function showProgress(title, stage) {
  const box = $('#progressBox'); if (!box) return;
  $('#progressTitle').textContent = title;
  $('#progressStage').textContent = stage || '';
  box.style.display = '';
  _progressStart = Date.now();
  const tick = () => {
    const sec = Math.floor((Date.now() - _progressStart) / 1000);
    $('#progressElapsed').textContent = '已用 ' + (sec >= 60 ? Math.floor(sec / 60) + '分' + (sec % 60) + '秒' : sec + '秒');
  };
  tick(); clearInterval(_progressTimer); _progressTimer = setInterval(tick, 500);
}
function setProgressStage(stage) { const el = $('#progressStage'); if (el) el.textContent = stage; }
function hideProgress() {
  clearInterval(_progressTimer); _progressTimer = null;
  const box = $('#progressBox'); if (box) box.style.display = 'none';
}
function showLogin() { $('#loginMask').classList.add('on'); }
/* ---------- 导航：工作台 / 看板为平级页；编辑·校验与写入·发布是剧本工作区的三阶段 ---------- */
const STAGES = { edit: 2, check: 3, publish: 4 };
const STAGE_OF_SCREEN = { 2: 'edit', 3: 'check', 4: 'publish' };
let _hashGuard = false;
function setHash(h) {
  if (location.hash === h) return;
  _hashGuard = true; location.hash = h;
  setTimeout(() => { _hashGuard = false; }, 0);
}
function curTemplate() { return S.templates.find(t => t.slug === S.cur.slug) || null; }
function isDirty() {
  if (S.savedSnapshot === null) return false;
  try { return JSON.stringify(collectTemplate()) !== S.savedSnapshot; } catch (e) { return false; }
}
function markClean() { try { S.savedSnapshot = JSON.stringify(collectTemplate()); } catch (e) { S.savedSnapshot = null; } renderWsBar(); }
let _pendingNav = null;
function guardDirty(next) {
  if (!isDirty()) { next(); return; }
  _pendingNav = next;
  $('#dirtyMask').classList.add('on');
}
async function dirtyChoice(choice) {
  $('#dirtyMask').classList.remove('on');
  const next = _pendingNav; _pendingNav = null;
  if (choice === 'stay' || !next) return;
  if (choice === 'save') { if (!(await saveTemplate())) return; }
  if (choice === 'discard') markClean();
  next();
}
function showScreen(n) {
  $$('.screen').forEach(s => s.classList.remove('on'));
  $('#s' + n).classList.add('on');
  const inWs = n >= 2 && n <= 4;
  $('#wsBar').style.display = inWs ? '' : 'none';
  $$('.navi').forEach(x => x.classList.toggle('on', x.dataset.go === String(inWs ? 1 : n)));
  S.stage = STAGE_OF_SCREEN[n] || null;
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (inWs) { renderWsBar(); renderGuides(); }
}
function go(n, opts) {
  n = Number(n);
  const run = () => {
    showScreen(n);
    if (n === 1) { setHash('#/workbench'); loadTemplates().catch(e => toast(e.message)); }
    if (n === 5) { setHash('#/dashboard'); loadDashboard(); }
    if (n >= 2 && n <= 4) {
      setHash('#/story/' + encodeURIComponent(S.cur.slug || 'new') + '/' + S.stage);
      if (n === 4) loadStatus();
    }
  };
  // 离开工作区（回工作台/看板）时拦截未保存修改；阶段间切换 DOM 常驻不拦截
  if (!(opts && opts.force) && (n === 1 || n === 5) && S.stage) guardDirty(run);
  else run();
}
$$('.navi').forEach(el => el.addEventListener('click', () => go(el.dataset.go)));
function defaultStage(t) {
  const st = (t && t.meta.status) || 'draft';
  if (st === 'draft') return 'edit';
  if (st === 'beta' || st === 'published') return 'publish';
  const dev = t ? visEnv(t, 'dev') : null;
  return (dev && dev.visible) ? 'publish' : 'check';
}
async function openWorkspace(slug, stage, mode) {
  if (mode !== undefined) S.publishMode = mode;
  const enter = async () => {
    if (S.cur.slug !== slug || !S.savedSnapshot) {
      const ok = await openTemplate(slug, stage || undefined, true);
      if (!ok) return;
    } else {
      go(STAGES[stage || defaultStage(curTemplate())], { force: true });
    }
    if (S.stage === 'check' && (!S.preview || S.previewSlug !== slug)) doPreview();
  };
  if (S.cur.slug && S.cur.slug !== slug) guardDirty(enter);
  else enter();
}
function switchStage(stage) {
  if (!S.cur.slug && stage !== 'edit') { toast('请先保存模板，再进入下一步'); return; }
  go(STAGES[stage], { force: true });
  if (stage === 'check' && (!S.preview || S.previewSlug !== S.cur.slug)) doPreview();
}
function stageStates() {
  const t = curTemplate();
  const st = (t && t.meta.status) || (S.cur.meta && S.cur.meta.status) || 'draft';
  const dev = t ? visEnv(t, 'dev') : null, prod = t ? visEnv(t, 'prod') : null;
  const dirty = isDirty();
  const bad = localChecks(collectTemplate()).filter(c => !c.ok).length;
  const edit = dirty ? ['warn', '未保存'] : (st === 'draft' ? ['todo', '草稿'] : ['done', st === 'testing' ? '已定稿' : st === 'beta' ? '测试可见' : '已发布']);
  let check;
  if (bad) check = ['bad', '校验未过 ' + bad + ' 项'];
  else if (dev && dev.count > 0) check = dev.visible ? ['done', '已写入 · 可显示（数据层）'] : ['warn', '已写入 · 隐藏（草稿）'];
  else check = ['todo', '未写入'];
  let pub;
  if (S.status && S.status.betaHashMismatch && st === 'beta') pub = ['warn', '内容已变更，待重新发布'];
  else if (st === 'published') pub = ['done', '已公开'];
  else if (st === 'beta') pub = ['beta', '测试可见'];
  else if (prod && prod.count > 0) pub = ['warn', '隐藏'];
  else pub = ['todo', '未发布'];
  return { edit, check, publish: pub, bad, st, devVisible: !!(dev && dev.visible) };
}
function renderWsBar() {
  const bar = $('#wsBar'); if (!bar || bar.style.display === 'none') return;
  const t = curTemplate();
  $('#wsTitle').textContent = (t && t.title) || val('f_title') || '新建模板';
  $('#wsSlug').textContent = S.cur.slug || '未保存';
  $('#wsBadge').innerHTML = t ? stateBadge(t) : '<span class="pill p-gray">草稿</span>';
  const ss = stageStates();
  const defs = [['edit', '① 编辑'], ['check', '② 校验与写入'], ['publish', '③ 发布']];
  $('#wsStages').innerHTML = defs.map(([k, label], i) => {
    const [cls, txt] = ss[k];
    return (i ? '<span class="stage-arrow">→</span>' : '') +
      '<button class="stage-step ' + cls + (S.stage === k ? ' cur' : '') + '" onclick="switchStage(\'' + k + '\')">' +
      '<span class="stage-dot"></span><span class="stage-name">' + label + '</span><span class="stage-sub">' + esc(txt) + '</span></button>';
  }).join('');
}
function renderGuides() {
  const ss = stageStates();
  const g2 = $('#nextBar2'), g3 = $('#nextBar3');
  if (g2) g2.innerHTML = ss.bad
    ? '<span>校验还有 ' + ss.bad + ' 项未通过，修正后可进入下一步。</span><button class="btn" disabled>下一步：校验与写入 →</button>'
    : '<span>' + (isDirty() ? '有未保存修改，预览前会自动保存。' : '校验通过，可以预览将写入的内容。') + '</span><button class="btn pri" onclick="doPreview()">下一步：校验与写入 →</button>';
  if (g3) {
    if (ss.st === 'draft') g3.innerHTML = '<span>当前是草稿，写入后隐藏；定稿并写入后才能发布。</span><button class="btn" onclick="switchStage(\'edit\')">← 回编辑定稿</button>';
    else if (ss.devVisible) g3.innerHTML = '<span>Development 已可显示（数据层），可以发布。</span><button class="btn pri" onclick="switchStage(\'publish\')">下一步：发布 →</button>';
    else g3.innerHTML = '<span>先写入 Development 并确认可显示，再进入发布。</span><button class="btn" disabled>下一步：发布 →</button>';
  }
}
async function applyHash() {
  const h = location.hash || '#/workbench';
  const m = h.match(/^#\/story\/([^/]+)\/(edit|check|publish)$/);
  if (h === '#/dashboard') { go(5, { force: true }); return; }
  if (m) {
    const slug = decodeURIComponent(m[1]);
    if (slug === 'new') { if (!S.stage) newTemplate(); return; }
    await loadTemplates().catch(() => {});
    if (!S.templates.some(t => t.slug === slug)) { toast('剧本不存在：' + slug); go(1, { force: true }); return; }
    openWorkspace(slug, m[2]);
    return;
  }
  go(1, { force: true });
}
window.addEventListener('hashchange', () => { if (!_hashGuard) applyHash(); });

/* ---------- auth ---------- */
async function doLogin() {
  $('#loginErr').style.display = 'none';
  try {
    const d = await api('/api/login', { body: { user: val('loginUser'), password: val('loginPass') } });
    S.user = d.user; $('#who').textContent = d.user.name.slice(0, 1).toUpperCase();
    $('#loginMask').classList.remove('on');
    await bootstrap();
    toast('已登录：' + d.user.name + '（' + (d.user.role === 'publisher' ? '发布者' : '创作者') + '）');
  } catch (e) { $('#loginErr').textContent = e.message; $('#loginErr').style.display = 'block'; }
}
async function logout() { await api('/api/logout', { body: {} }); S.user = null; showLogin(); }
async function bootstrap() {
  const m = await api('/api/me');
  S.user = m.user; S.container = m.container; S.uploadSpec = m.uploadSpec || null;
  S.locales = (m.locales && m.locales.length) ? m.locales : DEFAULT_LOCALES;
  $('#f_locale').innerHTML = S.locales.map(l => '<option value="' + esc(l) + '">' + esc(l) + ' · ' + esc(LOCALE_LABELS[l] || l) + '</option>').join('');
  initImageFields();
  $('#containerName').textContent = m.container;
  $('#previewContainer').textContent = m.container;
  $('#who').textContent = (m.user && m.user.name || '–').slice(0, 1).toUpperCase();
  if (!m.user) { showLogin(); return; }
  await loadTemplates();
  localValidate();
  applyHash();
}

/* ---------- workbench · 三层事实：模板保存位置 / 环境写入 / 数据层可见性 ---------- */
function visEnv(t, key) {
  const v = S.visibility && S.visibility[t.slug];
  return v && v[key] ? v[key] : null;
}
function stateBadge(t) {
  const st = t.meta.status || 'draft';
  if (st === 'published') return '<span class="pill p-green">已发布</span>';
  if (st === 'beta') return '<span class="pill p-purple">测试可见</span>';
  if (st === 'testing') return '<span class="pill p-amber">已定稿 · 写入后可显示</span>';
  return '<span class="pill p-gray">草稿 · 写入后隐藏</span>';
}
function visBadge(env, key) {
  if (!env) return '<span class="pill p-gray">— · 非工作室模板</span>';
  if (env.unknown) return '<span class="pill p-gray">未知（读取失败）</span>';
  if (!env.count) return '<span class="pill p-gray">' + (key === 'prod' ? '未发布' : '未写入') + '</span>';
  if (env.visible) return '<span class="pill p-green">可显示（数据层）</span>';
  if (key === 'prod' && env.betaVisible) return '<span class="pill p-purple">测试可见</span>';
  return '<span class="pill p-amber">' + (key === 'prod' ? '隐藏' : '隐藏（草稿）') + '</span>';
}
/// 「保存到哪里」列：更新时间 + 版本。updatedAt 为保存/写入/发布时补写；
/// 存量模板无 updatedAt 时回退最近一次写入/发布时间，都没有只显示版本。
function updatedLine(t) {
  const v = 'v' + ((t.meta && t.meta.version) || 0);
  const times = [t.meta && t.meta.updatedAt, t.meta && t.meta.lastPublished, t.meta && t.meta.lastApplied]
    .map(x => x ? new Date(x).getTime() : NaN).filter(x => !isNaN(x));
  if (!times.length) return v;
  const d = new Date(Math.max(...times));
  const p = n => String(n).padStart(2, '0');
  return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ' · ' + v;
}
function envLine(env, t, key) {
  const hasMeta = key === 'prod' ? !!t.meta.lastPublished : !!t.meta.lastApplied;
  const v = t.meta.version || 0;
  let head;
  if (env && env.unknown) head = '读取失败';
  else if (env && env.count > 0) head = (key === 'prod' ? (env.betaVisible ? '已发布（测试可见）' : '已发布') : '已写入') + (hasMeta ? ' v' + v : '') + ' · ' + env.count + ' 条';
  else head = key === 'prod' ? '未发布' : '未写入';
  if (env && (env.locale || env.regions)) {
    head += '<div class="vis-note">' + esc(env.locale || '—') + (env.regions ? ' · ' + esc(env.regions) : '') + '</div>';
  }
  return head + '<div class="vis-note">' + visBadge(env, key) + '</div>';
}
function pipelineHTML(t) {
  const dev = visEnv(t, 'dev'), prod = visEnv(t, 'prod');
  const saved = !!t.sha;
  const written = !!(dev && dev.count > 0) || !!t.meta.lastApplied;
  const devVisible = !!(dev && dev.visible);
  const prodWritten = !!(prod && prod.count > 0) || !!t.meta.lastPublished;
  const prodVisible = !!(prod && prod.visible) || (prodWritten && !prod);
  const cls = [
    saved ? 'done' : 'todo',
    written ? (devVisible ? 'done' : 'warn') : 'todo',
    devVisible ? 'done' : 'todo',
    prodVisible ? 'live' : (prodWritten ? 'warn' : 'todo'),
  ];
  return '<div class="pipe" title="① 保存模板 ② 写入 Development ③ 定稿可显示 ④ 发布 Production">' +
    cls.map(c => '<i class="' + c + '"></i>').join('') + '</div>' +
    '<div class="vis-note">保存 / 写入 / 可显示 / 上线</div>';
}
function primaryAction(t) {
  const st = t.meta.status || 'draft';
  const dev = visEnv(t, 'dev');
  const devVisible = !!(dev && dev.visible);
  const s = esc(t.slug);
  if (t.needsApply && st !== 'draft') return { label: '重新写入 Development', act: "applyFromWorkbench('" + s + "')",
    secondary: st === 'published' ? { label: '重新发布', act: "goToPublish('" + s + "','public')" }
      : st === 'beta' ? { label: '转为公开', act: "goToPublish('" + s + "','public')" } : undefined };
  if (st === 'published') return { label: '重新发布', act: "goToPublish('" + s + "','public')" };
  if (st === 'beta') return { label: '转为公开', act: "goToPublish('" + s + "','public')",
    secondary: { label: '重新发布测试版', act: "goToPublish('" + s + "','beta')" } };
  if (st === 'draft') return { label: '定稿并写入 Development', act: "finalizeAndApply('" + s + "')" };
  if (!devVisible) return { label: '写入 Development（定稿）', act: "applyFromWorkbench('" + s + "')" };
  return { label: '发布为测试可见', act: "goToPublish('" + s + "','beta')" };
}
async function loadTemplates() {
  const [d, vis] = await Promise.all([
    api('/api/templates'),
    api('/api/templates?view=visibility').catch(e => { console.warn('[visibility] ' + e.message); return { items: {}, partial: true }; }),
  ]);
  S.templates = d.templates || [];
  S.visibility = vis.items || {};
  S.visibilityPartial = !!vis.partial;
  $('#cntTpl').textContent = S.templates.length;
  const notice = $('#visNotice');
  if (notice) {
    notice.style.display = S.visibilityPartial ? '' : 'none';
    notice.textContent = '云端可见性暂时无法读取，仅显示模板层状态；编辑、导出、写入与发布仍可用。';
  }
  const draft = S.templates.filter(t => (t.meta.status || 'draft') === 'draft').length;
  const devVisible = S.templates.filter(t => { const e = visEnv(t, 'dev'); return e && e.visible; }).length;
  const prodVisible = S.templates.filter(t => { const e = visEnv(t, 'prod'); return e && e.visible; }).length;
  $('#kpis').innerHTML = [
    [S.templates.length, '模板总数'], [draft, '草稿模板'],
    [devVisible, 'Development 可显示（数据层）'], [prodVisible, 'Production 可显示（数据层）'],
    [S.templates.filter(t => t.playbooks).length, '启用 Playbook'],
  ].map(([v, k]) => '<div class="card kpi"><div class="v">' + v + '</div><div class="k">' + k + '</div></div>').join('');
  renderTplTable();
  const sel = $('#dashSlug');
  if (sel) {
    const keep = sel.value || S.cur.slug;
    sel.innerHTML = S.templates.map(t => '<option value="' + esc(t.slug) + '">' + esc(t.title) + ' · ' + esc(t.slug) + '</option>').join('');
    if (keep && S.templates.some(t => t.slug === keep)) sel.value = keep;
  }
  renderWsBar(); renderGuides();
  loadLegacy();
}
let _legacyBusy = false;
async function loadLegacy() {
  const box = $('#legacyBox'); if (!box) return;
  try {
    const d = await api('/api/templates?view=legacy');
    const items = d.items || []; const todo = items.filter(x => !x.imported);
    if (!items.length) { box.style.display = 'none'; return; }
    box.style.display = '';
    box.innerHTML = '<div style="padding:16px 20px"><div class="sechd"><h3>CloudKit 存量频道</h3><span class="pill p-gray">' + items.length + ' 个 · 未导入 ' + todo.length + '</span><div class="sp"></div>' +
      (todo.length ? '<button class="btn sm pri" onclick="importLegacy(null)" ' + (_legacyBusy ? 'disabled' : '') + '>全部导入（' + todo.length + '）</button>' : '') + '</div>' +
      '<div class="hint" style="margin-bottom:10px">早期直接写入 CloudKit 的频道（记录名为 UUID），导入后出现在上方列表中可编辑；写入时原地更新原记录，不新建频道。Development 与 Production 都读，同一记录只算一个频道。</div>' +
      '<table><tr><th>频道</th><th>语言</th><th>角色 / 章节</th><th>所在环境</th><th></th></tr>' + items.map(x => '<tr><td><b>' + esc(x.title || x.storyName) + '</b> <span class="mono">' + esc(x.storyName) + '</span></td><td><span class="pill p-blue">' + esc(x.locale) + '</span></td><td>' + x.characters + ' / ' + x.playbooks + '</td><td>' + (x.envs || []).map(e => '<span class="pill ' + (e === 'production' ? 'p-green' : 'p-blue') + '">' + esc(e) + '</span>').join(' ') + '</td><td>' + (x.imported ? '<span class="pill p-green">✓ 已导入</span>' : '<button class="btn sm" onclick="importLegacy([\'' + esc(x.storyName) + '\'])"' + (_legacyBusy ? ' disabled' : '') + '>导入</button>') + '</td></tr>').join('') + '</table></div>';
  } catch (e) { box.style.display = ''; box.innerHTML = '<div style="padding:14px 20px" class="hint">CloudKit 存量频道读取失败：' + esc(e.message) + '</div>'; }
}
async function importLegacy(names) {
  if (_legacyBusy) return; _legacyBusy = true; loadLegacy();
  try { const r = await api('/api/templates', { body: { action: 'importLegacy', storyNames: names || undefined } }); toast('已导入 ' + r.imported.length + ' 个' + (r.skipped.length ? '，跳过已存在 ' + r.skipped.length + ' 个' : '')); await loadTemplates(); } catch (e) { toast('导入失败：' + e.message); }
  finally { _legacyBusy = false; loadLegacy(); }
}
// ---------- 工作台列表：按语言分组 / 状态筛选 / 搜索 / 排序（纯前端，偏好存 localStorage）----------
const TPL_VIEW_KEY = 'cs:tplView';
const TPL_STATUS = { draft: '草稿', testing: '已定稿', beta: '测试可见', published: '已发布' };
function tplView() {
  if (!S.tplView) { try { S.tplView = JSON.parse(localStorage.getItem(TPL_VIEW_KEY) || 'null'); } catch (e) {} }
  S.tplView = Object.assign({ lang: 'all', status: 'all', q: '', sort: 'updated' }, S.tplView || {});
  return S.tplView;
}
function setTplQuery(el) { const pos = el.selectionStart; setTplView({ q: el.value }); const n = $('#tplQ'); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) {} } }
function setTplView(patch) { Object.assign(tplView(), patch); try { localStorage.setItem(TPL_VIEW_KEY, JSON.stringify(S.tplView)); } catch (e) {} renderTplTable(); }
function tplLocaleOrder() {
  const base = (S.locales && S.locales.length ? S.locales : DEFAULT_LOCALES).slice();
  S.templates.forEach(t => { const l = t.locale || 'zh-Hans'; if (!base.includes(l)) base.push(l); });
  return base;
}
function tplUpdatedAt(t) {
  const m = t.meta || {};
  return Math.max(0, ...[m.updatedAt, m.lastPublished, m.lastApplied].map(x => x ? new Date(x).getTime() : 0).filter(x => !isNaN(x)));
}
function openTest(slug) { window.open('/test?slug=' + encodeURIComponent(slug), '_blank'); }
function tplRow(t) {
      const act = primaryAction(t);
      return '<tr><td><b class="rowlink" title="进入剧本工作区" onclick="openWorkspace(\'' + esc(t.slug) + '\')">' + esc(t.title) + '</b><br><span class="mono">' + esc(t.slug) + '</span>' +
        '<div class="vis-note"><span class="pill p-blue">' + esc(t.locale || 'zh-Hans') + '</span>' +
        (t.regions ? ' <span class="mono">' + esc(t.regions) + '</span>' : '') +
        (t.playbooks ? ' <span class="pill p-gray">Playbook</span>' : '') +
        (t.legacy ? ' <span class="pill p-amber" title="从 CloudKit 导入的存量频道，写入时原地更新原记录">存量 · CloudKit 导入</span>' : '') + '</div></td>' +
        '<td><span class="pill p-blue">✓ 已保存到 GitHub</span><div class="vis-note">' + stateBadge(t) + '</div>' +
        '<div class="vis-note mono" title="模板 sha ' + esc(String(t.sha || '').slice(0, 7)) + '">' + esc(updatedLine(t)) + '</div></td>' +
        '<td>' + envLine(visEnv(t, 'dev'), t, 'dev') + '</td>' +
        '<td>' + envLine(visEnv(t, 'prod'), t, 'prod') + '</td>' +
        '<td>' + pipelineHTML(t) + '</td>' +
        '<td><button class="btn sm pri" onclick="' + act.act + '">' + act.label + '</button>' +
        (act.secondary ? '<div class="vis-note"><button class="btn sm" onclick="' + act.secondary.act + '">' + act.secondary.label + '</button></div>' : '') +
        '<div class="vis-note">' +
        '<button class="btn sm" onclick="openTemplate(\'' + esc(t.slug) + '\')">编辑</button> ' +
        '<button class="btn sm" onclick="openTest(\'' + esc(t.slug) + '\')" title="用与 App 相同的大模型在线试聊（只读）">在线测试</button> ' +
        '<button class="btn sm" onclick="exportTemplate(\'' + esc(t.slug) + '\')">导出</button></div></td></tr>';
}
function renderTplTable() {
  const v = tplView();
  const all = S.templates || [];
  const order = tplLocaleOrder();
  const locOf = t => t.locale || 'zh-Hans';
  const stOf = t => t.meta.status || 'draft';
  const q = v.q.trim().toLowerCase();
  const matchQ = t => !q || [t.title, t.slug, t.regions].some(x => String(x || '').toLowerCase().includes(q));
  const matchSt = t => v.status === 'all' || stOf(t) === v.status;
  // 语言页签计数随状态/搜索联动；状态计数随语言/搜索联动
  const langCount = l => all.filter(t => (l === 'all' || locOf(t) === l) && matchSt(t) && matchQ(t)).length;
  const stCount = st => all.filter(t => (v.lang === 'all' || locOf(t) === v.lang) && (st === 'all' || stOf(t) === st) && matchQ(t)).length;
  const bar = $('#tplFilter');
  if (bar) {
    const tabs = ['all'].concat(order.filter(l => all.some(t => locOf(t) === l)));
    if (v.lang !== 'all' && !tabs.includes(v.lang)) v.lang = 'all';
    bar.innerHTML = '<div class="tpl-tabs">' + tabs.map(l => '<button class="tpl-tab' + (v.lang === l ? ' on' : '') + '" onclick="setTplView({lang:\'' + esc(l) + '\'})">' +
        (l === 'all' ? '全部语言' : esc(LOCALE_LABELS[l] || l)) + '<span>' + langCount(l) + '</span></button>').join('') + '</div>' +
      '<div class="tpl-tools"><input id="tplQ" type="search" placeholder="搜索标题 / slug / 地区" value="' + esc(v.q) + '" oninput="setTplQuery(this)">' +
      '<select onchange="setTplView({status:this.value})">' + ['all', 'draft', 'testing', 'beta', 'published'].map(st =>
        '<option value="' + st + '"' + (v.status === st ? ' selected' : '') + '>' + (st === 'all' ? '全部状态' : TPL_STATUS[st]) + '（' + stCount(st) + '）</option>').join('') + '</select>' +
      '<select onchange="setTplView({sort:this.value})">' + [['updated', '最近更新'], ['title', '标题'], ['slug', 'slug']].map(([k, n]) =>
        '<option value="' + k + '"' + (v.sort === k ? ' selected' : '') + '>排序：' + n + '</option>').join('') + '</select>' +
      (v.lang !== 'all' || v.status !== 'all' || v.q ? '<button class="btn sm" onclick="setTplView({lang:\'all\',status:\'all\',q:\'\'})">清除筛选</button>' : '') + '</div>';
  }
  const list = all.filter(t => (v.lang === 'all' || locOf(t) === v.lang) && matchSt(t) && matchQ(t));
  const cmp = v.sort === 'title' ? (a, b) => String(a.title).localeCompare(String(b.title), 'zh-Hans-CN')
    : v.sort === 'slug' ? (a, b) => String(a.slug).localeCompare(String(b.slug))
    : (a, b) => tplUpdatedAt(b) - tplUpdatedAt(a);
  list.sort(cmp);
  const head = '<tr><th>频道 / slug</th><th>保存到哪里</th><th>Development</th><th>Production</th><th>流水线</th><th></th></tr>';
  let body;
  if (!all.length) body = '<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:30px">还没有模板，点「新建模板」开始</td></tr>';
  else if (!list.length) body = '<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:30px">没有符合筛选条件的模板</td></tr>';
  else if (v.lang === 'all') {
    // 全部语言：按语言分组，组内按所选排序；组头显示该语言数量与 Production 公开数
    body = order.map(l => {
      const g = list.filter(t => locOf(t) === l); if (!g.length) return '';
      const live = g.filter(t => { const e = visEnv(t, 'prod'); return e && e.visible; }).length;
      return '<tr class="tpl-grp"><td colspan="6"><b>' + esc(LOCALE_LABELS[l] || l) + '</b> <span class="mono">' + esc(l) + '</span><span class="tpl-grp-n">' + g.length + ' 个频道 · Production 可显示 ' + live + '</span></td></tr>' + g.map(tplRow).join('');
    }).join('');
  } else body = list.map(tplRow).join('');
  $('#tplTable').innerHTML = head + body;
}
/// 一键组合：定稿（GitHub meta）+ 重新写入 Development。两次请求非事务，失败如实反馈。
async function finalizeAndApply(slug) {
  if (S.busy) { toast('正在处理中，请稍候'); return; }
  S.busy = true;
  showProgress('定稿并写入 Development', '读取模板…');
  try {
    const t = await api('/api/templates?slug=' + encodeURIComponent(slug));
    setProgressStage('保存定稿状态到 GitHub…');
    await api('/api/save', { body: { template: t.template, sha: t.sha, status: 'testing' } });
    try {
      setProgressStage('写入 Development：服务端校验、写 CloudKit 并回读核对…');
      const d = await api('/api/apply', { body: { slug } });
      setProgressStage('刷新列表…');
      await loadTemplates();
      hideProgress();
      notice('success', '已写入 Development：' + d.recordCount + ' 条（已定稿可显示）');
      return;
    } catch (e) {
      hideProgress();
      notice('error', '已定稿，但写入失败：' + e.message + '；请点「写入 Development（定稿）」重试');
    }
    await loadTemplates();
  } catch (e) { hideProgress(); notice('error', '定稿失败：' + e.message); }
  finally { S.busy = false; hideProgress(); }
}
async function applyFromWorkbench(slug) {
  if (S.busy) { toast('正在处理中，请稍候'); return; }
  S.busy = true;
  showProgress('写入 Development', '服务端校验、写 CloudKit 并回读核对…');
  try {
    const d = await api('/api/apply', { body: { slug } });
    setProgressStage('刷新列表…');
    await loadTemplates();
    hideProgress();
    notice('success', '已写入 Development：' + d.recordCount + ' 条' + (d.isDeleted ? '（草稿隐藏）' : '（已定稿可显示）'));
  } catch (e) { hideProgress(); notice('error', '写入失败：' + e.message); }
  finally { S.busy = false; hideProgress(); }
}

/* ---------- sample ---------- */
function syncSampleBanner() {
  const b = $('#sampleBanner');
  if (b) b.style.display = (val('f_id').trim() === SAMPLE_ID) ? 'block' : 'none';
}
function sampleGuard(t) {
  if (String((t && t.id) || '').trim() === SAMPLE_ID) {
    toast('这是参考样例：请先修改模板 id，再保存或写入');
    return false;
  }
  return true;
}
async function loadSample() {
  const cur = collectTemplate();
  if ((cur.id || cur.title || (cur.characters || []).length) &&
      !confirm('载入样例会覆盖当前编辑器内容，未保存的修改将丢失。继续？')) return;
  try {
    const r = await fetch('/examples/qiqi_world.json', { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const sample = await r.json();
    S.cur = { slug: null, sha: null, meta: { status: 'draft' } };
    renderEditor(sample);
    $('#edStatus').textContent = '样例 · 未保存';
    $('#edSub').textContent = '琪琪的世界 · 参考剧本 · 请先改 id 与图片 URL';
    markClean(); go(2, { force: true });
    toast('已载入样例，仅供参照；请改 id 与图片 URL 后再保存');
  } catch (e) { toast('载入样例失败：' + e.message); }
}

/* ---------- 图片上传（COS 预签名 PUT 直传） ---------- */
// 与 lib/cos.js SPECS 完全一致；登录前 /api/me 未返回时用这份兜底，登录后以服务端为准。
const DEFAULT_UPLOAD_SPEC = {
  prefix: 'stories', publicBaseUrl: '', maxUploadBytes: 5 * 1024 * 1024, signTtl: 300,
  kinds: {
    poster: { dir: 'poster', maxBytes: 2 * 1024 * 1024, maxLabel: '2 MB', accept: ['image/jpeg', 'image/png'], formatLabel: 'JPG / PNG', width: 1200, height: 480, ratio: 2.5, ratioLabel: '约 2.5:1', minLabel: '最低 1024×400' },
    avatar: { dir: 'avatar', maxBytes: 500 * 1024, maxLabel: '500 KB', accept: ['image/jpeg', 'image/png'], formatLabel: 'JPG / PNG', width: 400, height: 400, ratio: 1, ratioLabel: '必须 1:1', minLabel: '正方形' },
  },
};
const CHANNEL_RE = /^[a-z0-9_]{1,64}$/;
const uspec = () => (S.uploadSpec && S.uploadSpec.kinds ? S.uploadSpec : DEFAULT_UPLOAD_SPEC);
const specOf = kind => uspec().kinds[kind] || DEFAULT_UPLOAD_SPEC.kinds[kind];
// 目录名恒等于模板 id；本期不允许与 id 不同。未填/非法 id 落 _draft。
const channelName = () => { const v = val('f_id').trim(); return CHANNEL_RE.test(v) ? v : '_draft'; };
const sizeLabel = n => n >= 1024 * 1024 ? (n / 1024 / 1024).toFixed(1) + ' MB' : Math.round(n / 1024) + ' KB';

function imageFieldHTML(kind, value, inputClass) {
  const p = kind === 'poster';
  return '<div class="imgfield" data-kind="' + kind + '">' +
    '<label>' + (p ? '封面 URL CD_poster' : '头像 URL CD_avatar') + '<span class="req">*</span><button type="button" class="ai-btn" onclick="openAiImage(this)">✦ AI 生成</button></label>' +
    '<div class="imgrow"><input ' + (p ? 'id="f_poster"' : '') + ' class="urlinput ' + (inputClass || '') + '" type="url" value="' + esc(value || '') + '" placeholder="上传后自动填入，或手动粘贴 https://…">' +
    '<button type="button" class="upbtn" onclick="pickImage(this)"><span class="ic"></span>上传图片</button></div>' +
    '<div class="imghint" data-hint="' + kind + '"></div>' +
    '<div class="dir">上传目标目录 <span class="mono dirval"></span><span class="hint"> · ' +
    (p ? '目录名取模板 id；未填 id 时落 ' + uspec().prefix + '/_draft/' : '与封面共用同一个频道文件夹') + '</span></div>' +
    '<div class="upstate"><span class="sp uptxt"></span></div>' +
    '<div class="preview">' +
      '<div class="pv-frame ' + kind + '"><img class="pv-img" alt="' + kind + ' 预览"></div>' +
      '<div class="pv-thumb"><img class="pv-thumb-img" alt="64px 缩略图"></div>' +
      '<div class="pv-info"><span class="t">' + (p ? '封面预览 · App 列表卡片效果' : '头像预览 · App 气泡效果') + '</span>' +
      '<span class="s pvmeta">—</span><span class="tags"><span>' + (p ? '240×96 裁切预览' : '64px 圆形预览') +
      '</span><span>64px 缩略图</span><span class="g">R7 ✓</span></span>' +
      '<span class="pverr">图片不可访问，检查公有读 / URL</span></div>' +
    '</div></div>';
}
function hintHTML(kind) {
  const s = specOf(kind), p = kind === 'poster';
  const kv = ['推荐 ' + s.width + '×' + s.height, s.minLabel, s.ratioLabel, s.formatLabel, '≤ ' + s.maxLabel];
  const note = p
    ? 'App 用 <code>scaledToFill</code> 裁切填满卡片，重要主体放中央，避免四角放文字。格式与大小超限会被拦截；尺寸偏离只提示、可继续。'
    : 'App 裁成 40pt 圆形显示，主体居中、脸部占画面 60% 以上、不留透明边。新增角色卡片会自动带上同一组件与指导。';
  return '<div class="row"><b>' + (p ? '封面' : '头像') + '规格指导</b>' +
    kv.map(x => '<span class="kv">' + esc(x) + '</span>').join('') + '</div><div class="note">' + note + '</div>';
}
function syncDirs() {
  const c = channelName(), p = uspec().prefix;
  $$('.imgfield').forEach(f => {
    const d = f.querySelector('.dirval');
    if (d) d.textContent = p + '/' + c + '/' + specOf(f.dataset.kind).dir + '/';
  });
}
function initImageFields() {
  $$('.imgfield').forEach(f => {
    const h = f.querySelector('.imghint'); if (h) h.innerHTML = hintHTML(f.dataset.kind);
    const input = f.querySelector('.urlinput');
    if (input && !f.dataset.bound) {
      f.dataset.bound = '1';
      let t;
      input.addEventListener('input', () => {
        clearTimeout(t);
        t = setTimeout(() => {
          const u = input.value.trim();
          if (u === (f.dataset.lastUrl || '')) return; // 上传回填不重复触发
          f.dataset.lastUrl = '';
          if (/^https?:\/\/\S+/.test(u)) showPreview(f, u, '手动粘贴 URL');
          else hidePreview(f);
        }, 400);
      });
    }
  });
  syncDirs();
}
function upState(f, cls, html) {
  const el = f.querySelector('.upstate');
  el.className = 'upstate' + (cls ? ' show ' + cls : '');
  f.querySelector('.uptxt').innerHTML = html || '';
}
function showPreview(f, url, meta) {
  const pv = f.querySelector('.preview'), main = f.querySelector('.pv-img'), thumb = f.querySelector('.pv-thumb-img');
  f.dataset.lastUrl = url;
  pv.classList.remove('imgerr');
  main.onerror = () => pv.classList.add('imgerr');
  main.onload = () => {
    pv.classList.remove('imgerr');
    const m = f.querySelector('.pvmeta');
    if (main.naturalWidth && m && m.dataset.meta) m.textContent = m.dataset.meta + ' · ' + main.naturalWidth + '×' + main.naturalHeight;
  };
  thumb.onerror = () => {};
  const m = f.querySelector('.pvmeta'); m.textContent = meta || '—'; m.dataset.meta = meta || '';
  main.src = url; thumb.src = url; pv.classList.add('show');
}
function hidePreview(f) {
  f.querySelector('.preview').classList.remove('show', 'imgerr');
  f.dataset.lastUrl = '';
}
function pickImage(btn) {
  const f = btn.closest('.imgfield'); if (!f) return;
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = specOf(f.dataset.kind).accept.join(','); inp.style.display = 'none';
  document.body.appendChild(inp);
  inp.addEventListener('change', () => { const file = inp.files && inp.files[0]; inp.remove(); if (file) onImageChosen(file, f); });
  inp.click();
}
function readDims(file) {
  return new Promise(resolve => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve({ w: img.naturalWidth, h: img.naturalHeight }); };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
    img.src = url;
  });
}
function dimWarn(kind, d) {
  const s = specOf(kind);
  if (!d || !d.h) return '';
  const r = d.w / d.h;
  const off = kind === 'avatar' ? Math.abs(r - 1) > 0.02 : Math.abs(r - s.ratio) > 0.35;
  const small = d.w < (kind === 'poster' ? 1024 : 200) || d.h < (kind === 'poster' ? 400 : 200);
  if (!off && !small) return '';
  return '尺寸提示：当前 ' + d.w + '×' + d.h + '，建议 ' + s.width + '×' + s.height + '（' + s.ratioLabel + '）；仅警示，不拦截上传。';
}
async function onImageChosen(file, f) {
  const kind = f.dataset.kind, s = specOf(kind), us = uspec();
  const fail = msg => { upState(f, 'err', '<span class="sp"><b>已拦截：' + esc(msg) + '</b><br>输入框与原预览保持不变。</span><span class="pill p-red">已拦截</span>'); };
  if (!s.accept.includes(file.type)) return fail('格式仅支持 ' + s.formatLabel + '，当前 ' + (file.type || '未知类型'));
  if (file.size > s.maxBytes) return fail('文件 ' + sizeLabel(file.size) + ' 超过' + (kind === 'poster' ? '封面' : '头像') + ' ' + s.maxLabel + ' 上限');
  if (file.size > us.maxUploadBytes) return fail('文件超过全局 ' + sizeLabel(us.maxUploadBytes) + ' 上传闸门');
  const d = await readDims(file);
  const warn = dimWarn(kind, d);
  const bar = '<span class="bar"><i></i></span>';
  upState(f, 'busy', '<span>正在校验并上传到 COS…</span>' + bar);
  try {
    const sig = await api('/api/upload-sign', { body: { kind, channel: channelName(), contentType: file.type, size: file.size } });
    const b = f.querySelector('.bar i'); if (b) b.style.width = '35%';
    const r = await fetch(sig.uploadUrl, { method: 'PUT', headers: sig.headers, body: file });
    if (!r.ok) {
      let why = ''; try { why = (await r.text()).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160); } catch (e) {}
      throw new Error('COS 返回 HTTP ' + r.status + (why ? ' · ' + why : '') + '（检查 CORS / 桶策略 / 密钥）');
    }
    const bf = f.querySelector('.bar i'); if (bf) bf.style.width = '100%';
    const input = f.querySelector('.urlinput');
    input.value = sig.publicUrl;
    const meta = sig.key.split('/').pop() + ' · ' + (d ? d.w + '×' + d.h + ' · ' : '') + sizeLabel(file.size);
    upState(f, 'ok', '<span class="sp"><b>上传成功 · URL 已自动填入</b><br><span class="mono">' + esc(sig.key) + '</span>' +
      (warn ? '<br><span class="wnote">' + esc(warn) + '</span>' : '') + '</span><span class="pill p-green">R7 ✓</span>');
    showPreview(f, sig.publicUrl, meta);
    input.dispatchEvent(new Event('input', { bubbles: true })); // 触发 R1–R14 实时校验
  } catch (e) { upState(f, 'err', '<span class="sp"><b>上传失败：' + esc(e.message) + '</b><br>输入框与原预览保持不变。</span><span class="pill p-red">已拦截</span>'); }
}

/* ---------- editor ---------- */
function chips(container) { return $$(container + ' .chip').map(c => c.childNodes[0].textContent.trim()).filter(Boolean); }
function chipHTML(text) { return '<span class="chip">' + esc(text) + '<b>×</b></span>'; }
function setChips(container, list) {
  const el = $(container); const input = el.querySelector('input');
  el.querySelectorAll('.chip').forEach(c => c.remove());
  const holder = document.createElement('div');
  holder.innerHTML = (list || []).map(chipHTML).join('');
  Array.from(holder.children).forEach(c => el.insertBefore(c, input));
}
function charCardHTML(c, i) {
  c = c || {};
  const pbs = c.playbooks || [];
  return '<div class="charcard" data-i="' + i + '">' +
    '<div class="charhd"><div class="ava">' + esc((c.name || '角').slice(0, 1)) + '</div>' +
    '<div><b>' + esc(c.name || '新角色') + '</b><br><span class="mono ckey-preview">CD_characterKey: &lt;id&gt;_&lt;key&gt;</span></div><div class="sp"></div>' +
    '<button class="btn sm" onclick="removeCharacter(this)">删除角色</button></div>' +
    '<div class="form reqmark">' +
    '<div class="f"><label>角色 key（贴纸配置主键）</label><input class="c-key" value="' + esc(c.key || '') + '" placeholder="owner"></div>' +
    '<div class="f"><label>名字 CD_name<span class="req">*</span><button type="button" class="ai-btn" onclick="openAiField(\'charName\',' + i + ')">✦ AI</button></label><input class="c-name" value="' + esc(c.name || '') + '"></div>' +
    imageFieldHTML('avatar', c.avatar, 'c-avatar') +
    '<div class="f"><label>是否「我」CD_isUser</label><select class="c-isuser"><option value="0"' + (!c.isUser ? ' selected' : '') + '>否（0）</option><option value="1"' + (c.isUser ? ' selected' : '') + '>是（1）· 恰好一个</option></select></div>' +
    '<div class="f"><label>是否已删除 CD_isDeleted</label><select class="c-isdeleted"><option value="0"' + (c.isDeleted !== true ? ' selected' : '') + '>否（0）· 正常显示</option><option value="1"' + (c.isDeleted === true ? ' selected' : '') + '>是（1）· App 隐藏该角色</option></select></div>' +
    '<div class="f"><label>是否时效敏感 CD_isTimeSensitive</label><select class="c-istimesensitive"><option value="1"' + (c.isTimeSensitive !== false ? ' selected' : '') + '>是（1）· 内容与时事相关</option><option value="0"' + (c.isTimeSensitive === false ? ' selected' : '') + '>否（0）· 与时事无关</option></select></div>' +
    '<div class="f full"><label>角色介绍 CD_intro<span class="req">*</span><button type="button" class="ai-btn" onclick="openAiField(\'charIntro\',' + i + ')">✦ AI</button></label><input class="c-intro" value="' + esc(c.intro || '') + '"></div>' +
    '<div class="f full"><label>角色提示词 CD_systemPrompt<span class="req">*</span><button type="button" class="ai-btn" onclick="openAiField(\'charSystemPrompt\',' + i + ')">✦ AI</button></label><textarea class="c-prompt">' + esc(c.systemPrompt || '') + '</textarea></div>' +
    '</div><div class="pbList">' + pbs.map((p, j) => pbHTML(p, j)).join('') + '</div>' +
    '<button class="btn sm pbAdd" onclick="addPlaybook(this)">+ 添加章节</button></div>';
}
function pbHTML(p, j) {
  p = p || {};
  return '<div class="pb"><div class="pbhd"><span class="pill p-blue">stage <span class="stage-no">' + (j + 1) + '</span></span>' +
    '<span class="mono">pb_&lt;id&gt;_&lt;key&gt;_s' + (j + 1) + '</span><div class="sp"></div>' +
    '<button class="btn sm" onclick="removeEl(this,\'.pb\');renderStages()">删除</button></div><div class="form">' +
    '<div class="f full"><label>故事线 CD_storyline<span class="req">*</span></label><input class="p-line" value="' + esc(p.storyline || '') + '"></div>' +
    '<div class="f full"><label>章节提示词 CD_storylinePrompt<span class="req">*</span></label><textarea class="p-prompt" style="min-height:58px">' + esc(p.storylinePrompt || '') + '</textarea></div>' +
    '<div class="f full"><label>关键词 CD_keywordsString<span class="req">*</span></label><div class="chips p-chips">' +
    (p.keywords || []).map(chipHTML).join('') + '<input type="text" placeholder="输入后回车添加…"></div></div></div></div>';
}
function renderStages() {
  $$('#charList .charcard').forEach(c => c.querySelectorAll('.pb').forEach((p, j) => {
    p.querySelector('.stage-no').textContent = j + 1;
    p.querySelector('.mono').textContent = 'pb_<id>_<key>_s' + (j + 1);
  }));
  localValidate();
}
function removeEl(btn, sel) { const el = btn.closest(sel); if (el) el.remove(); }

/* ---------- 角色 tab（一次只显示一个角色，避免长页平铺串图） ---------- */
const charCards = () => $$('#charList .charcard');
function charIssues(c) {
  const ne = s => typeof s === 'string' && s.trim().length > 0;
  const out = [];
  const cvKey = c.querySelector('.c-key').value.trim();
  if (!ne(cvKey)) out.push('key');
  else if (!/^[a-z0-9_]+$/.test(cvKey)) out.push('key 格式（小写字母/数字/下划线）');
  if (!ne(c.querySelector('.c-name').value)) out.push('名字');
  if (!/^https?:\/\/\S+/.test(c.querySelector('.c-avatar').value.trim())) out.push('头像 URL');
  if (!ne(c.querySelector('.c-intro').value)) out.push('介绍');
  if (c.querySelector('.c-isuser').value !== '1' && !ne(c.querySelector('.c-prompt').value)) out.push('提示词');
  if ($('#pbsw').classList.contains('on')) {
    c.querySelectorAll('.pb').forEach((p, j) => {
      if (!ne(p.querySelector('.p-line').value) || !ne(p.querySelector('.p-prompt').value) || !p.querySelectorAll('.p-chips .chip').length)
        out.push('stage ' + (j + 1) + ' 四字段');
    });
  }
  return out;
}
function renderCharTabs() {
  const cards = charCards(), tabs = $('#charTabs');
  if (S.activeChar >= cards.length) S.activeChar = Math.max(0, cards.length - 1);
  $('#charCount').textContent = 'CD_StoryCharacter × ' + cards.length;
  tabs.innerHTML = cards.length ? cards.map((c, i) => {
    const name = c.querySelector('.c-name').value.trim(), key = c.querySelector('.c-key').value.trim();
    const ava = c.querySelector('.c-avatar').value.trim();
    return '<button type="button" class="chartab' + (i === S.activeChar ? ' on' : '') + '" data-ci="' + i + '" onclick="switchChar(' + i + ')">' +
      '<span class="tabava">' + (/^https?:\/\/\S+/.test(ava) ? '<img src="' + esc(ava) + '" alt="">' : esc((name || '角').slice(0, 1))) + '</span>' +
      '<span class="tabtxt"><b>' + esc(name || '未命名角色') + '</b><small>' + esc(key || 'key 未填') + '</small></span>' +
      '<span class="tabdot"></span></button>';
  }).join('') : '<div class="chartabempty">还没有角色，点「+ 添加角色」开始</div>';
  cards.forEach((c, i) => c.classList.toggle('on', i === S.activeChar));
  syncCharTabs();
}
/* 卡片头预览 CD_characterKey = <模板 id>_<角色 key>，随输入联动 */
function syncCharacterKeyPreviews() {
  const id = (val('f_id') || '').trim();
  $$('#charList .charcard').forEach(c => {
    const el = c.querySelector('.ckey-preview'); if (!el) return;
    const key = (c.querySelector('.c-key').value || '').trim();
    el.textContent = 'CD_characterKey: ' + (id || '<id>') + '_' + (key || '<key>');
  });
}
function syncCharTabs() {
  const cards = charCards();
  $$('#charTabs .chartab').forEach((tab, i) => {
    const c = cards[i]; if (!c) return;
    const name = c.querySelector('.c-name').value.trim(), key = c.querySelector('.c-key').value.trim();
    const ava = c.querySelector('.c-avatar').value.trim();
    tab.querySelector('.tabtxt b').textContent = name || '未命名角色';
    tab.querySelector('.tabtxt small').textContent = (key || 'key 未填') + (c.querySelector('.c-isdeleted').value === '1' ? ' · 已删除' : '');
    const issues = charIssues(c);
    tab.classList.toggle('bad', issues.length > 0);
    tab.title = issues.length ? '待补：' + issues.join(' / ') : (name || '角色') + ' · 字段完整';
    const holder = tab.querySelector('.tabava'), img = holder.querySelector('img');
    if (/^https?:\/\/\S+/.test(ava)) {
      if (img) { if (img.getAttribute('src') !== ava) img.src = ava; }
      else holder.innerHTML = '<img src="' + esc(ava) + '" alt="">';
    } else {
      const initial = (name || '角').slice(0, 1);
      if (img || holder.textContent !== initial) holder.textContent = initial;
    }
  });
  syncCharacterKeyPreviews();
}
function switchChar(i) {
  S.activeChar = i;
  $$('#charTabs .chartab').forEach((t, j) => t.classList.toggle('on', j === i));
  charCards().forEach((c, j) => c.classList.toggle('on', j === i));
}
function removeCharacter(btn) {
  const el = btn.closest('.charcard'); if (!el) return;
  const cards = charCards(), i = cards.indexOf(el);
  if (!confirm('删除该角色？其章节与已填内容会从模板中移除（COS 上已上传的图片对象不删除）。')) return;
  el.remove();
  const left = charCards(); left.forEach((c, j) => c.dataset.i = j);
  S.activeChar = Math.max(0, Math.min(i, left.length - 1));
  renderCharTabs(); renderStages(); syncSwitches();
}
function addCharacter() {
  const n = charCards().length;
  $('#charList').insertAdjacentHTML('beforeend', charCardHTML({}, n));
  initImageFields();
  S.activeChar = n;
  renderCharTabs();
  syncSwitches(); // 新增卡片也要遵循 Playbook 开关
  localValidate();
  const tabs = $('#charTabs'); tabs.scrollLeft = tabs.scrollWidth;
}
function addPlaybook(btn) { const c = btn.closest('.charcard'); c.querySelector('.pbList').insertAdjacentHTML('beforeend', pbHTML({}, c.querySelectorAll('.pb').length)); renderStages(); }
function togglePB() { $('#pbsw').classList.toggle('on'); syncSwitches(); }
function toggleEA() { $('#easw').classList.toggle('on'); syncSwitches(); }
function syncSwitches() {
  const on = $('#pbsw').classList.contains('on');
  $('#pbTag').textContent = on ? '启用' : '未启用';
  $('#pbTag').className = 'pill ' + (on ? 'p-blue' : 'p-gray');
  $$('#charList .pbList, #charList .pbAdd').forEach(e => e.classList.toggle('hidden', !on));
  $('#pbHint').classList.toggle('hidden', !on);
  $('#eaForm').classList.toggle('hidden', !$('#easw').classList.contains('on'));
  localValidate();
}
function collectTemplate() {
  const pbOn = $('#pbsw').classList.contains('on');
  const t = {
    id: val('f_id').trim(), title: val('f_title'), intro: val('f_intro'), poster: val('f_poster').trim(),
    tags: chips('#tagchips'), replyStrategy: val('f_strategy'), playbooksEnabled: pbOn,
    locale: val('f_locale') || 'zh-Hans', regions: val('f_regions').trim(),
    characters: $$('#charList .charcard').map(c => ({
      key: c.querySelector('.c-key').value.trim(), name: c.querySelector('.c-name').value,
      avatar: c.querySelector('.c-avatar').value.trim(), intro: c.querySelector('.c-intro').value,
      systemPrompt: c.querySelector('.c-prompt').value,
      isUser: c.querySelector('.c-isuser').value === '1',
      isDeleted: c.querySelector('.c-isdeleted').value === '1',
      isTimeSensitive: c.querySelector('.c-istimesensitive').value === '1',
      playbooks: pbOn ? Array.from(c.querySelectorAll('.pb')).map((p, j) => ({
        stage: j + 1, storyline: p.querySelector('.p-line').value,
        storylinePrompt: p.querySelector('.p-prompt').value,
        keywords: Array.from(p.querySelectorAll('.p-chips .chip')).map(x => x.childNodes[0].textContent.trim()).filter(Boolean),
      })) : [],
    })),
  };
  if (val('f_number').trim()) t.number = Number(val('f_number').trim());
  if (val('f_model').trim()) t.modelVersion = val('f_model').trim();
  if ($('#easw').classList.contains('on')) t.eventAgent = { name: val('f_eaName') || '事件导演', systemPrompt: val('f_eaPrompt'), enabled: true };
  return t;
}
function renderEditor(t) {
  t = t || {};
  $('#f_id').value = t.id || ''; $('#f_title').value = t.title || ''; $('#f_intro').value = t.intro || '';
  $('#f_poster').value = t.poster || ''; $('#f_model').value = t.modelVersion || '';
  $('#f_strategy').value = t.replyStrategy || 'defaultChain'; $('#f_number').value = t.number || '';
  $('#f_locale').value = t.locale || 'zh-Hans';
  $('#f_regions').value = Array.isArray(t.regions) ? t.regions.join(',') : (t.regions || '');
  setChips('#tagchips', t.tags || []);
  $('#charList').innerHTML = (t.characters || []).map((c, i) => charCardHTML(c, i)).join('');
  initImageFields();
  S.activeChar = 0; renderCharTabs();
  $$('.imgfield').forEach(f => {
    const u = f.querySelector('.urlinput').value.trim();
    if (/^https?:\/\/\S+/.test(u)) showPreview(f, u, '已保存的 URL'); else hidePreview(f);
    upState(f, '', '');
  });
  $('#pbsw').classList.toggle('on', t.playbooksEnabled !== false && (t.characters || []).some(c => (c.playbooks || []).length));
  $('#easw').classList.toggle('on', !!(t.eventAgent && t.eventAgent.enabled !== false));
  $('#f_eaName').value = (t.eventAgent && t.eventAgent.name) || '事件导演';
  $('#f_eaPrompt').value = (t.eventAgent && t.eventAgent.systemPrompt) || '';
  syncSwitches();
  syncSampleBanner();
}
function newTemplate() {
  S.cur = { slug: null, sha: null, meta: { status: 'draft' } };
  renderEditor({ id: '', tags: [], characters: [] });
  if ($('#f_tplStatus')) $('#f_tplStatus').value = 'draft';
  syncStatusHint();
  $('#edStatus').textContent = '新建'; $('#edSub').textContent = '填写内容后保存；id 即文件名'; S.preview = null; markClean(); go(2, { force: true });
}
async function openTemplate(slug, stage, fromWorkspace) {
  try {
    const d = await api('/api/templates?slug=' + encodeURIComponent(slug));
    S.cur = { slug, sha: d.sha, meta: d.meta };
    S.preview = null; S.previewSlug = null; S.status = null;
    renderEditor(d.template);
    if ($('#f_tplStatus')) $('#f_tplStatus').value = d.meta.status === 'draft' ? 'draft' : 'testing';
    syncStatusHint();
    $('#edStatus').textContent = (d.meta.status === 'draft' ? '草稿' : d.meta.status === 'testing' ? '已定稿' : d.meta.status === 'beta' ? '测试可见' : '已发布') + ' · v' + (d.meta.version || 0);
    $('#edSub').textContent = d.template.title + ' · ' + slug + '.json · sha ' + String(d.sha || '').slice(0, 7);
    markClean();
    const t = curTemplate() || { slug, meta: d.meta };
    go(STAGES[stage || (fromWorkspace ? defaultStage(t) : 'edit')], { force: true });
    return true;
  } catch (e) { toast('打开剧本失败：' + e.message); return false; }
}
function currentEditorStatus() { return val('f_tplStatus') || 'draft'; }
function syncStatusHint() {
  const cur = S.cur.meta && S.cur.meta.status;
  const isPublished = cur === 'published' || cur === 'beta';
  const st = isPublished ? cur : currentEditorStatus();
  const hint = $('#edStateHint');
  if (!hint) return;
  hint.textContent = isPublished
    ? (cur === 'beta' ? '测试可见模板：保存不会改状态，改完需先重新写入 Development，再重新发布测试版或转为公开' : '已发布模板：保存不会改状态，改完需先重新写入 Development 再重新发布')
    : (st === 'testing'
      ? '下次写入 Development：CD_isDeleted=0，数据层可显示'
      : '下次写入 Development：CD_isDeleted=1，App 列表隐藏');
}
async function saveTemplate(status, silent) {
  const t = collectTemplate();
  if (!sampleGuard(t)) return false;
  if (!t.id) { toast('请先填写模板 id'); return false; }
  // status===null 来自 doApply：只保存模板，不改 meta.status；beta 与 published 一样防降级
  const isPublished = !!(S.cur.meta && (S.cur.meta.status === 'published' || S.cur.meta.status === 'beta'));
  const st = status === undefined ? (isPublished ? null : currentEditorStatus()) : status;
  try {
    const d = await api('/api/save', { body: { template: t, sha: S.cur.sha, status: st || undefined } });
    S.cur = { slug: d.slug, sha: d.sha, meta: { ...(S.cur.meta || {}), status: st || (S.cur.meta || {}).status } };
    $('#edStatus').textContent = (S.cur.meta.status === 'draft' ? '草稿' : S.cur.meta.status === 'published' ? '已发布' : S.cur.meta.status === 'beta' ? '测试可见' : '已定稿');
    syncStatusHint();
    markClean();
    if (S.stage) setHash('#/story/' + encodeURIComponent(d.slug) + '/' + S.stage);
    if (!silent) toast('已保存到 GitHub：' + d.slug + '.json');
    await loadTemplates();
    return true;
  } catch (e) { notice('error', '保存失败：' + e.message); return false; }
}
function localChecks(t) {
  const bad = {};
  const ok = (c, cond) => { if (!cond) bad[c] = 1; };
  const url = s => typeof s === 'string' && /^https?:\/\/\S+/.test(s.trim());
  const ne = s => typeof s === 'string' && s.trim().length > 0;
  ok('R1', /^[a-z0-9_]+$/.test(t.id || '') && ne(t.title) && ne(t.intro));
  ok('R2', (t.characters || []).filter(c => c.isUser && !c.isDeleted).length === 1 && (t.characters || []).filter(c => c.isUser).length === 1 && (t.characters || []).length > 0);
  const names = new Set(), keys = new Set(); let dup = false, req = true;
  (t.characters || []).forEach(c => {
    if (names.has(c.name) || keys.has(c.key) || !ne(c.key) || !ne(c.name)) dup = true;
    names.add(c.name); keys.add(c.key);
    if (!url(c.avatar)) bad.R7 = 1;
    if (!ne(c.intro) || (!c.isUser && !ne(c.systemPrompt))) req = false;
    let stageOK = true;
    (c.playbooks || []).forEach((p, j) => {
      if (p.stage !== j + 1) stageOK = false;
      if (t.playbooksEnabled && (!ne(p.storyline) || !ne(p.storylinePrompt) || !p.keywords || !p.keywords.length || p.keywords.some(k => String(k).includes(';')))) bad.R11 = 1;
      if ((p.keywords || []).some(k => String(k).includes(';'))) bad.R5 = 1;
    });
    if (!stageOK) bad.R4 = 1;
  });
  ok('R3', !dup); if (!req) bad.R1 = 1;
  if (!url(t.poster)) bad.R7 = 1;
  if (!(t.tags || []).length || (t.tags || []).some(x => !ne(x) || String(x).includes(';'))) bad.R5 = 1;
  if (!['defaultChain', 'roundRobin', 'randomOne', 'chengyuChain', 'translator'].includes(t.replyStrategy)) bad.R6 = 1;
  if (t.number && (!Number.isInteger(t.number) || t.number <= 0)) bad.R8 = 1;
  const raw = JSON.stringify(t);
  ['CD_storyId', 'CD_characterId', 'recordName'].forEach(k => { if (raw.includes('"' + k + '"')) bad.R12 = 1; });
  if (raw.length > 200 * 1024) bad.R10 = 1;
  // P1 · 内容语言与地区白名单
  if (!(S.locales || DEFAULT_LOCALES).includes(t.locale)) bad.R19 = 1;
  ['CD_locale', 'CD_regions', 'CD_version', 'CD_isDeleted', 'localePack'].forEach(k => { if (raw.includes('"' + k + '"')) bad.R20 = 1; });
  const codes = String(t.regions || '').split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
  if (codes.some(c => !/^[A-Z]{2}$/.test(c)) || new Set(codes).size !== codes.length) bad.R21 = 1;
  return Object.keys({ R1: 1, R2: 1, R3: 1, R4: 1, R5: 1, R6: 1, R7: 1, R8: 1, R9: 1, R10: 1, R11: 1, R12: 1, R13: 1, R14: 1,
    R19: 1, R20: 1, R21: 1, R22: 1, R23: 1 })
    .map(id => ({ id, ok: !bad[id] }));
}
function renderChecks(checks) {
  const labels = { R1: 'slug / 标题 / 介绍', R2: '恰好 1 个「我」角色', R3: '角色 name / key 唯一', R4: 'stage 从 1 连续', R5: 'tags / 关键词分号规范', R6: 'replyStrategy 枚举', R7: 'poster / avatar 必填 URL', R8: 'number 正整数', R9: '字段类型映射', R10: '提示词长度', R11: 'Playbook 4 字段必填', R12: '外键自动关联', R13: '仅 Development 可写', R14: '发布前置二次确认',
    R19: '内容语言 CD_locale 白名单', R20: '语言包外键自动关联', R21: 'CD_regions 合法地区码', R22: '不做跨语言机翻', R23: '语言包草稿/定稿与看板' };
  const list = checks && checks.length ? checks.map(c => ({ id: c.id, ok: c.ok, label: c.label || labels[c.id] })) : localChecks(collectTemplate()).map(c => ({ ...c, label: labels[c.id] }));
  $('#checkList').innerHTML = list.map(c => '<div class="vr' + (c.ok ? '' : ' bad') + '"><span class="s">' + (c.ok ? '✓' : '!') + '</span><span class="id">' + c.id + '</span><span>' + esc(c.label) + '</span></div>').join('');
  const bad = list.filter(c => !c.ok).length;
  const sum = $('#vsum'); sum.textContent = (list.length - bad) + ' / ' + list.length + ' 通过 · ' + (bad ? '请先修正' : '可进入预览');
  sum.className = 'vsum' + (bad ? ' bad' : '');
}
let _vt;
function localValidate() { clearTimeout(_vt); _vt = setTimeout(() => { renderChecks(null); syncSampleBanner(); syncDirs(); syncCharTabs(); renderWsBar(); renderGuides(); }, 250); }

/* ---------- preview / apply ---------- */
async function doPreview() {
  try {
    const d = await api('/api/preview', { body: { template: collectTemplate() } });
    S.preview = d; S.previewSlug = collectTemplate().id; renderChecks(d.checks);
    $('#previewChecks').textContent = d.ok ? 'R1–R14 · R19–R23 全通过' : '校验未通过';
    $('#previewChecks').className = 'pill ' + (d.ok ? 'p-green' : 'p-red');
    $('#previewCount').textContent = (d.operations || []).length + ' 条 operations';
    $('#opList').innerHTML = (d.operations || []).length ? (d.operations || []).map((o, i) =>
      '<div class="op" onclick="this.classList.toggle(\'open\')"><div class="oph"><div class="ic">' + esc(o.record.recordType.replace('CD_', '').slice(0, 1)) + '</div>' +
      '<div><b>' + esc(o.operationType) + ' · ' + esc(o.record.recordType) + '</b><div class="meta">' + esc(o.record.recordName) + '</div></div>' +
      '<div class="sp"></div><span class="pill p-green">' + esc(o.operationType) + '</span><span class="meta">▾</span></div>' +
      '<div class="opb"><pre>' + esc(JSON.stringify(o, null, 2)) + '</pre></div></div>').join('')
      : '<div class="callout warn">校验未通过，未生成 operations。请回到编辑器修正。</div>';
    go(3, { force: true });
  } catch (e) { toast('预览失败：' + e.message); }
}
async function doApply() {
  if (S.busy) { toast('正在处理中，请稍候'); return; }
  if (!sampleGuard(collectTemplate())) return;
  if (!S.preview || !S.preview.ok) { toast('请先通过校验并预览'); return; }
  S.busy = true;
  showProgress('写入 Development', '保存模板到 GitHub…');
  try {
    if (!(await saveTemplate(null, true))) return;
    const n = (S.preview.operations || []).length;
    setProgressStage('写入 Development' + (n ? '：' + n + ' 条记录' : '') + '，服务端校验、写 CloudKit 并回读核对…');
    const d = await api('/api/apply', { body: { slug: S.cur.slug } });
    setProgressStage('刷新列表…');
    await loadTemplates();
    hideProgress();
    notice('success', '已写入 Development：' + d.recordCount + ' 条记录' + (d.isDeleted ? '（草稿隐藏）' : '（已定稿可见）'));
  } catch (e) { hideProgress(); notice('error', '写入失败：' + e.message); }
  finally { S.busy = false; hideProgress(); }
}

/* ---------- publish ---------- */
function goToPublish(slug, mode) { openWorkspace(slug, 'publish', mode || null); }
function confirmMode() { const r = document.querySelector('input[name="pubMode"]:checked'); return r ? r.value : 'beta'; }
function syncConfirmMode() {
  const mode = confirmMode();
  const label = $('#ckokLabel');
  if (label) label.innerHTML = mode === 'beta'
    ? '我已确认该频道已在 <b>Development</b> 环境测试通过，现发布为<b>测试可见</b>（仅开启测试模式的用户可见，普通用户隐藏）。'
    : '我已确认该频道已在 <b>Development</b> 环境测试通过，现<b>公开</b>发布，<b>所有用户可见</b>。';
  const warn = $('#betaHashWarn');
  if (warn) {
    const show = mode === 'public' && !!(S.status && S.status.betaHashMismatch);
    warn.style.display = show ? '' : 'none';
    if (show) warn.textContent = '⚠ Development 内容已变更，与测试版不同，本次公开的不是测过的那一版。建议先重新发布测试版再测一轮。';
  }
  const btn = $('#pubbtn');
  if (btn) btn.textContent = mode === 'beta' ? '确认发布为测试可见' : '确认公开（所有用户可见）';
  checkConfirm();
}
async function loadStatus() {
  const slug = S.cur.slug; if (!slug) { toast('请先从工作台选择剧本'); return; }
  try {
    const d = await api('/api/status?slug=' + encodeURIComponent(slug));
    S.status = d;
    const t = S.templates.find(x => x.slug === slug);
    $('#pubTitle').textContent = (t ? t.title : slug) + ' · ' + slug;
    const devVis = d.devVisible === true ? '可显示（数据层）' : '隐藏 / 待定稿';
    const realDiff = d.diff.filter(x => !x.expected).length;
    const betaProd = !!(d.prodEnv && d.prodEnv.betaVisible);
    $('#pubSummary').textContent = '内容语言 ' + (t ? t.locale : 'zh-Hans') + ' · Development ' + d.devCount + ' 条（' + devVis + '） · Production ' + d.prodCount + ' 条' +
      (betaProd ? '（测试可见）' : '') + ' · 差异 ' + realDiff + ' 处' + (d.diff.length > realDiff ? '（另有 ' + (d.diff.length - realDiff) + ' 处预期差异：测试隐藏）' : '');
    $('#pubState').textContent = d.needsApply ? '待写入 Development' : (d.consistent ? (betaProd ? '测试可见 · 两端一致' : '两端一致') : '待发布');
    $('#pubState').className = 'pill ' + (d.needsApply ? 'p-amber' : d.consistent ? (betaProd ? 'p-purple' : 'p-green') : 'p-amber');
    const tplDiffHTML = (d.templateDiff && d.templateDiff.length)
      ? '<div class="diffrow mod"><div class="t"><span class="pill p-amber">待写入</span> 模板有未写入 Development 的修改（' + d.templateDiff.length + ' 条记录）</div>' +
        '<div class="d">发布复制的是 Development 已写入版，请先重新写入 Development。' +
        (d.templateTitle !== d.devTitle ? '模板标题「' + esc(d.templateTitle) + '」≠ Development 标题「' + esc(d.devTitle || '（无）') + '」。' : '') +
        d.templateDiff.slice(0, 5).map(x => esc(x.recordName) + (x.fields && x.fields.length ? '（' + esc(x.fields.join('、')) + '）' : '')).join('；') + '</div></div>'
      : '';
    $('#diffList').innerHTML = tplDiffHTML + (d.diff.length ? d.diff.map(x =>
      '<div class="diffrow ' + (x.kind === '新增' ? 'add' : 'mod') + '"><div class="t"><span class="pill ' + (x.expected ? 'p-purple' : x.kind === '新增' ? 'p-green' : 'p-amber') + '">' + x.kind + '</span> ' + esc(x.recordName) + '</div>' +
      '<div class="d">' + esc(x.field) + ' · dev: ' + esc(x.dev) + ' / prod: ' + esc(x.prod) + '</div></div>').join('')
      : (tplDiffHTML ? '' : '<div class="diffrow lock"><div class="t">两端一致，无差异</div><div class="d">无需发布</div></div>'));
  } catch (e) { notice('error', '读取状态失败：' + e.message); }
}
function openConfirm() {
  const slug = S.cur.slug; if (!slug) { toast('请先从工作台选择剧本'); return; }
  if (S.user && S.user.role !== 'publisher') { toast('仅发布者可确认发布'); return; }
  $('#confirmInfo').innerHTML = '<tr><td style="padding:7px 0;border:0">模板 slug</td><td style="padding:7px 0;border:0"><b class="mono">' + esc(slug) + '</b></td></tr>' +
    '<tr><td style="padding:7px 0;border:0">写入记录数</td><td style="padding:7px 0;border:0"><b>' + ((S.status && S.status.devCount) || 0) + '</b>（' + ((S.status && S.status.diff && S.status.diff.length) || 0) + ' 处差异）</td></tr>' +
    '<tr><td style="padding:7px 0;border:0">Development 可见性</td><td style="padding:7px 0;border:0">' +
      (S.status && S.status.devVisible === true ? '<span class="pill p-green">可显示（数据层）</span>'
        : (S.status && S.status.devVisible === false ? '<span class="pill p-amber">隐藏（草稿）· 请先定稿并写入 Development</span>'
          : '<span class="pill p-gray">未知 · 请刷新 diff</span>')) + '</td></tr>' +
    '<tr><td style="padding:7px 0;border:0">将发布的标题</td><td style="padding:7px 0;border:0"><b>' + esc((S.status && S.status.devTitle) || '（Development 无记录）') + '</b>' +
      (S.status && S.status.templateTitle && S.status.templateTitle !== S.status.devTitle
        ? ' <span class="pill p-amber">模板标题「' + esc(S.status.templateTitle) + '」尚未写入</span>' : '') + '</td></tr>' +
    (S.status && S.status.needsApply
      ? '<tr><td colspan="2" style="padding:7px 0;border:0"><span class="pill p-amber">⚠ 模板有未写入 Development 的修改，发布会被服务端拦截，请先重新写入 Development</span></td></tr>' : '') +
    '<tr><td style="padding:7px 0;border:0">数据来源</td><td style="padding:7px 0;border:0">服务端从 Development 回读</td></tr>';
  // 模式预选：入口按钮带 mode 时用入口的；否则默认 beta，已公开的默认 public 防误隐藏线上频道。
  const t = S.templates.find(x => x.slug === slug);
  const st = (t && t.meta.status) || (S.status && S.status.metaStatus) || 'testing';
  const mode = S.publishMode || (st === 'published' ? 'public' : 'beta');
  document.querySelectorAll('input[name="pubMode"]').forEach(r => { r.checked = r.value === mode; });
  $('#ckok').checked = false; $('#pubbtn').disabled = true;
  syncConfirmMode();
  $('#confirmMask').classList.add('on');
}
function closeConfirm() { $('#confirmMask').classList.remove('on'); }
function checkConfirm() {
  const devVisible = !!(S.status && S.status.devVisible === true);
  const needsApply = !!(S.status && S.status.needsApply);
  $('#pubbtn').disabled = !($('#ckok').checked && devVisible && !needsApply);
  if (needsApply) $('#pubbtn').textContent = '请先重新写入 Development';
}
async function doPublish() {
  if (S.busy) { toast('正在处理中，请稍候'); return; }
  const slug = S.cur.slug;
  const mode = confirmMode();
  S.busy = true;
  const lock = ['#pubbtn', '#pubCancel', '#ckok'];
  lock.forEach(sel => { const el = $(sel); if (el) el.disabled = true; });
  document.querySelectorAll('input[name="pubMode"]').forEach(r => { r.disabled = true; });
  showProgress(mode === 'beta' ? '发布为测试可见' : '公开到 Production', '① 服务端二次校验并签发确认令牌…');
  try {
    const c = await api('/api/confirm', { body: { slug, checked: $('#ckok').checked, mode } });
    setProgressStage('② 复制 ' + (c.recordCount || '') + ' 条记录到 Production 并回读比对…');
    const d = await api('/api/publish', { body: { slug, token: c.token, mode } });
    setProgressStage('③ 刷新状态与列表…');
    S.publishMode = null;
    await loadStatus(); await loadTemplates(); renderWsBar(); renderGuides();
    hideProgress();
    closeConfirm();
    notice('success', (mode === 'beta' ? '已发布为测试可见' : '已公开（所有用户可见）') + '：' + d.recordCount + ' 条记录，' +
      (d.consistent ? '两端一致' : '存在差异，请查看看板') + (d.warning ? '。⚠ ' + d.warning : ''));
  } catch (e) { hideProgress(); notice('error', '发布失败：' + e.message); }
  finally {
    S.busy = false; hideProgress();
    lock.forEach(sel => { const el = $(sel); if (el) el.disabled = false; });
    document.querySelectorAll('input[name="pubMode"]').forEach(r => { r.disabled = false; });
    checkConfirm();
  }
}

/* ---------- dashboard ---------- */
async function loadDashboard() {
  const slug = ($('#dashSlug') && $('#dashSlug').value) || S.cur.slug;
  try {
    const [st, au] = await Promise.all([slug ? api('/api/status?slug=' + encodeURIComponent(slug)) : Promise.resolve(null), api('/api/audit')]);
    const diff = st ? st.diff : [], drift = st ? st.drift : [];
    $('#dashKpis').innerHTML = [[st ? st.prodCount : 0, 'Production 记录'], [diff.length, '待发布差异'], [drift.length, '异常漂移'], [(au.logs || []).length, '近期操作']]
      .map(([v, k]) => '<div class="card kpi"><div class="v">' + v + '</div><div class="k">' + k + '</div></div>').join('');
    const rows = diff.map(x => ({ ...x, fix: '重新发布' })).concat(drift.map(x => ({ ...x, fix: '在 dev 补回后重新发布' })));
    $('#driftTable').innerHTML = '<tr><th>recordName</th><th>类型</th><th>字段</th><th>处理</th></tr>' +
      (rows.length ? rows.map(x => '<tr><td class="mono">' + esc(x.recordName) + '</td><td>' + esc(x.kind) + '</td><td>' + esc(x.field || '整条记录') + '</td>' +
        '<td><button class="btn sm pri" onclick="goToPublish(\'' + esc(slug) + '\')">' + esc(x.fix) + '</button></td></tr>').join('')
        : '<tr><td colspan="4" style="text-align:center;color:var(--muted);padding:24px">两端一致，无差异</td></tr>');
    $('#logTable').innerHTML = '<tr><th>时间</th><th>操作者</th><th>动作</th><th>模板</th><th>环境</th><th>记录数</th><th>快照</th></tr>' +
      ((au.logs || []).length ? au.logs.map(l => '<tr><td>' + esc(String(l.at).slice(0, 16).replace('T', ' ')) + '</td><td>' + esc(l.who) + '</td><td>' + esc(l.action) + '</td>' +
        '<td class="mono">' + esc(l.slug || '-') + '</td><td><span class="pill ' + (l.env === 'production' ? 'p-gray' : 'p-blue') + '">' + esc(l.env || '-') + '</span></td>' +
        '<td>' + (l.recordCount || 0) + '</td><td class="mono">' + esc(l.snapshotId || '-') + '</td></tr>').join('')
        : '<tr><td colspan="7" style="text-align:center;color:var(--muted);padding:24px">暂无操作日志</td></tr>');
  } catch (e) { toast('加载看板失败：' + e.message); }
}

/* ---------- import / export + global events ---------- */
let _importMode = 'workbench';
function importJSON() { _importMode = 'workbench'; $('#fileInput').click(); }
function importJSONToEditor() { _importMode = 'editor'; $('#fileInput').click(); }
// 编辑页导入：只允许与当前 slug 相同的剧本；只覆盖有值的字段，空值保留原有内容。
// 空值 = undefined / null / 空白字符串 / 空数组 / 全为空值的对象（如头像 URL 为 "" 不清空已有头像）。
// false、0 是有值，正常覆盖。对象深度合并；对象数组按 key/id/stage/name 匹配逐项合并，
// 未匹配的导入项追加、现有项保留（删除角色/章节请在编辑页操作，导入不做删除）；
// 字符串数组（tags / keywords / regions）有值时整体覆盖，空数组保留原有。
// 不重置 S.cur / 状态、不 markClean，导入后按脏状态走正常保存流程。
const _isPlainObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
function _isEmptyImportValue(v) {
  if (v === undefined || v === null) return true;
  if (typeof v === 'string') return v.trim() === '';
  if (Array.isArray(v)) return v.length === 0 || v.every(_isEmptyImportValue);
  if (_isPlainObj(v)) return Object.values(v).every(_isEmptyImportValue);
  return false;
}
function _mergeImportValue(cur, imp) {
  if (_isEmptyImportValue(imp)) return cur;
  if (_isPlainObj(cur) && _isPlainObj(imp)) {
    const out = { ...cur };
    for (const k of Object.keys(imp)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      out[k] = _mergeImportValue(cur[k], imp[k]);
    }
    return out;
  }
  if (Array.isArray(cur) && Array.isArray(imp) && imp.some(_isPlainObj)) {
    const out = cur.slice();
    const used = new Set();
    // 依次按 key / id / stage / name 匹配：key 对不上时回退 name，避免同名角色被当新角色追加、
    // 原角色（含头像）看似丢失。比较忽略大小写与首尾空白。
    const findMatch = item => {
      if (!_isPlainObj(item)) return -1;
      for (const f of ['key', 'id', 'stage', 'name']) {
        if (_isEmptyImportValue(item[f])) continue;
        const want = String(item[f]).trim().toLowerCase();
        const idx = out.findIndex((c, j) => !used.has(j) && _isPlainObj(c) &&
          !_isEmptyImportValue(c[f]) && String(c[f]).trim().toLowerCase() === want);
        if (idx >= 0) return idx;
      }
      return -1;
    };
    imp.forEach((item, i) => {
      let idx = findMatch(item);
      if (idx < 0 && _isPlainObj(item) && i < out.length && _isPlainObj(out[i]) && !used.has(i)) idx = i;
      if (idx >= 0) { used.add(idx); out[idx] = _mergeImportValue(out[idx], item); }
      else if (!_isEmptyImportValue(item)) out.push(item);
    });
    return out;
  }
  return imp;
}
function importIntoEditor(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) { toast('导入失败：JSON 顶层必须是剧本对象'); return; }
  const importedId = String(data.id != null ? data.id : (data.slug != null ? data.slug : '')).trim();
  const currentSlug = String(S.cur.slug || val('f_id') || '').trim();
  if (!importedId) { toast('导入失败：JSON 缺少模板 id（slug），无法确认与当前剧本一致'); return; }
  if (currentSlug && importedId !== currentSlug) {
    toast('导入失败：JSON 的 slug「' + importedId + '」与当前剧本「' + currentSlug + '」不一致，已禁止导入');
    return;
  }
  if (('characters' in data && !Array.isArray(data.characters)) || ('tags' in data && !Array.isArray(data.tags)) ||
      ('eventAgent' in data && data.eventAgent !== null && typeof data.eventAgent !== 'object')) {
    toast('导入失败：characters / tags 必须是数组，eventAgent 必须是对象');
    return;
  }
  const merged = { ..._mergeImportValue(collectTemplate(), data), id: currentSlug || importedId };
  delete merged.slug;
  renderEditor(merged);
  renderWsBar(); renderGuides(); localValidate();
  toast(isDirty() ? '已导入并覆盖已有字段，尚未保存，请检查后点「保存模板」' : '已导入，内容与已保存版本一致');
}
$('#fileInput').addEventListener('change', e => {
  const f = e.target.files[0]; if (!f) return;
  const r = new FileReader();
  r.onload = () => {
    let data;
    try { data = JSON.parse(r.result); }
    catch (err) { toast('JSON 解析失败：' + err.message); return; }
    if (_importMode === 'editor') { importIntoEditor(data); return; }
    // 工作台导入：若 slug 与已有剧本相同，按编辑页规则合并（空值保留已有头像/封面），
    // 不整体替换、不重置为草稿，避免误用工作台入口把已有字段清空。
    const importedId = String((data && (data.id != null ? data.id : data.slug)) || '').trim();
    if (importedId && S.templates.some(t => t.slug === importedId)) {
      openTemplate(importedId, 'edit').then(ok => { if (ok) importIntoEditor(data); });
      return;
    }
    S.cur = { slug: null, sha: null, meta: { status: 'draft' } }; renderEditor(data); markClean(); go(2, { force: true }); toast('已导入，请检查后保存');
  };
  r.readAsText(f); e.target.value = '';
});
function downloadJSON(data, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  a.download = (data.id || name || 'template') + '.json';
  a.click(); URL.revokeObjectURL(a.href);
}
async function exportTemplate(slug) {
  try {
    const d = await api('/api/templates?slug=' + encodeURIComponent(slug));
    downloadJSON(d.template, slug);
    toast('已导出：' + slug + '.json');
  } catch (e) { toast('导出失败：' + e.message); }
}
document.addEventListener('input', localValidate);
document.addEventListener('change', localValidate);
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.matches('.chips input')) {
    e.preventDefault(); const text = e.target.value.trim();
    if (text) { e.target.insertAdjacentHTML('beforebegin', chipHTML(text)); e.target.value = ''; localValidate(); }
  }
});
document.addEventListener('click', e => {
  if (e.target.matches('.chip b')) { e.target.parentNode.remove(); localValidate(); }
});
// 同步挂载封面组件，保证登录前 / 登录后 DOM 结构一致；角色头像走同一个 imageFieldHTML()。
$('#posterSlot').innerHTML = imageFieldHTML('poster', '');
initImageFields();
bootstrap().catch(e => { console.error(e); $('#loginErr').textContent = e.message; $('#loginErr').style.display = 'block'; showLogin(); });