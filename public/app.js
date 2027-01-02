'use strict';

const SAMPLE_ID = 'qiqi_world_reference'; // 与 lib/config.js 的 sampleId 保持一致
const LOCALE_LABELS = { 'zh-Hans': '简体中文', 'zh-Hant': '繁体中文（港/台/澳）', 'en-US': '英文（美国）', 'ja-JP': '日文', 'ko-KR': '韩文' };
const DEFAULT_LOCALES = ['zh-Hans', 'zh-Hant', 'en-US', 'ja-JP', 'ko-KR'];
const S = { user: null, container: '', uploadSpec: null, activeChar: 0, templates: [], cur: { slug: null, sha: null, meta: null }, status: null, stage: null, savedSnapshot: null, formalSlug: null };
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
  if (!r.ok) throw Object.assign(new Error(d.error || ('HTTP ' + r.status)), { httpStatus: r.status });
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
/* ---------- 导航：工作台 / 编辑 / 看板（无三阶段流水线） ---------- */
let _hashGuard = false;
function setHash(h) {
  if (location.hash === h) return;
  _hashGuard = true; location.hash = h;
  setTimeout(() => { _hashGuard = false; }, 0);
}
function curTemplate() { return S.templates.find(t => t.slug === S.cur.slug) || null; }
function isDirty() {
  if (S.savedSnapshot === null) return false;
  try { return JSON.stringify(collectTemplate()) !== S.savedSnapshot || JSON.stringify(S.releaseChoice) !== S.savedReleaseChoice; } catch (e) { return false; }
}
function markClean() { try { S.savedSnapshot = JSON.stringify(collectTemplate()); S.savedReleaseChoice = JSON.stringify(S.releaseChoice); } catch (e) { S.savedSnapshot = null; } renderWsBar(); }
let _pendingNav = null;
function guardDirty(next) {
  if (!isDirty()) { next(); return; }
  _pendingNav = next;
  $('#dirtyMask').classList.add('on');
}
function dirtyChoice(choice) {
  $('#dirtyMask').classList.remove('on');
  const next = _pendingNav; _pendingNav = null;
  if (choice === 'stay' || !next) { if (S.cur.slug) setHash('#/story/' + encodeURIComponent(S.cur.slug) + '/edit'); return; }
  if (choice === 'discard') { S.savedSnapshot = null; S.cur = { slug: null, sha: null, meta: null }; }
  next();
}
function showScreen(n) {
  if (n === 3 || n === 4) n = 2; // 旧校验/发布页已移除
  $$('.screen').forEach(x => x.classList.remove('on'));
  $('#s' + n).classList.add('on');
  const inWs = n === 2;
  $('#wsBar').style.display = inWs ? '' : 'none';
  $$('.navi').forEach(x => x.classList.toggle('on', x.dataset.go === String(inWs ? 1 : n)));
  S.stage = inWs ? 'edit' : null;
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (inWs) { renderWsBar(); renderGuides(); }
}
function go(n, opts) {
  n = Number(n); if (n === 3 || n === 4) n = 2;
  const run = () => {
    showScreen(n);
    if (n === 1) { setHash('#/workbench'); loadTemplates().catch(e => toast(e.message)); }
    if (n === 5) { setHash('#/dashboard'); loadDashboard(); }
    if (n === 2) setHash('#/story/' + encodeURIComponent(S.cur.slug || 'new') + '/edit');
  };
  if (!(opts && opts.force) && (n === 1 || n === 5) && S.stage) guardDirty(run);
  else run();
}
$$('.navi').forEach(el => el.addEventListener('click', () => go(el.dataset.go)));
async function openWorkspace(slug) {
  const enter = async () => {
    if (S.cur.slug !== slug || !S.savedSnapshot) await openTemplate(slug);
    else go(2, { force: true });
  };
  if (S.cur.slug && S.cur.slug !== slug) guardDirty(enter);
  else enter();
}
function renderWsBar() {
  const bar = $('#wsBar'); if (!bar || bar.style.display === 'none') return;
  const t = curTemplate();
  $('#wsTitle').textContent = (t && t.title) || val('f_title') || '新建模板';
  $('#wsSlug').textContent = S.cur.slug || '未发布';
  $('#wsBadge').innerHTML = t ? stateBadge(t) : '<span class="pill p-gray">未发布</span>';
  const bad = localChecks(collectTemplate()).filter(c => !c.ok).length;
  $('#wsStages').innerHTML = '<span class="stage-step ' + (bad ? 'bad' : isDirty() ? 'warn' : 'done') + '"><span class="stage-dot"></span><span class="stage-name">编辑</span><span class="stage-sub">' +
    esc(bad ? '校验未过 ' + bad + ' 项' : isDirty() ? '有未同步修改' : '校验通过') + '</span></span>';
  syncReleaseButtons();
}
function renderGuides() {
  const g2 = $('#nextBar2'); if (!g2) return;
  const bad = localChecks(collectTemplate()).filter(c => !c.ok).length;
  const act = editorAction();
  g2.innerHTML = bad
    ? '<span>校验还有 ' + bad + ' 项未通过，修正后可' + act.label + '。</span><button class="btn" disabled>' + act.label + '</button>'
    : '<span>' + esc(act.hint) + '</span><button class="btn pri" onclick="doRelease()" ' + (act.disabled ? 'disabled title="' + esc(act.label === '暂不可发布' ? act.hint : '仅发布者可灰度/发布') + '"' : '') + '>' + act.label + '</button>';
  syncReleaseButtons();
}
async function applyHash() {
  const h = location.hash || '#/workbench';
  const m = h.match(/^#\/story\/([^/]+)\/(edit|check|publish)$/);
  if (h === '#/dashboard') { go(5); return; }
  if (m) {
    const slug = decodeURIComponent(m[1]);
    if (slug === 'new') { if (!S.stage) newTemplate(); return; }
    await loadTemplates().catch(() => {});
    if (!S.templates.some(t => t.slug === slug)) { toast('剧本不存在：' + slug); go(1, { force: true }); return; }
    openWorkspace(slug); // 旧 check/publish 路由一律落到编辑页
    return;
  }
  go(1);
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
/// 生命周期只按主记录判断；语言包是否公开是独立提示。
function channelState(t) {
  const env = visEnv(t, 'prod');
  if (!env || env.unknown || env.storyConflict) return 'error';
  if (!env.count && !env.storySeen && !env.packSeen) return 'unpublished';
  if (!env.storySeen) return 'error';
  return env.storyHidden ? 'beta' : 'published';
}
function channelWarning(t) {
  const env = visEnv(t, 'prod');
  return env && env.releaseWarning || null;
}
const STATE_LABEL = { unpublished: '未发布', beta: '灰度中', published: '已发布', error: '状态异常' };
function channelIssue(t) {
  if (channelState(t) !== 'error') return null;
  const env = visEnv(t, 'prod');
  if (env && env.releaseIssue) return env.releaseIssue;
  if (!env || env.unknown) return { code: 'read_failed', message: 'Production 状态尚未成功读取',
    advice: '重新读取云端状态；未取得完整数据前不会开放发布。' };
  return { code: 'unknown', message: 'Production 记录不完整或可见性冲突',
    advice: '查看详情，重新读取该频道的 Production 状态。' };
}
function issueText(issue) { return issue ? issue.message + '。' + issue.advice : ''; }
function showChannelDiagnosis(slug) {
  const open = () => {
    const sel = $('#dashSlug');
    if (sel) sel.value = slug;
    go(5, { force: true });
  };
  if (S.stage) guardDirty(open); else open();
}
async function refreshChannelStates() {
  try { await loadTemplates(); toast(S.visibilityPartial ? '已重试，仍有云端状态读取失败' : '已重新读取频道状态'); }
  catch (e) { notice('error', '重新读取频道状态失败：' + e.message); }
}
function stateBadge(t) {
  const st = channelState(t);
  const cls = st === 'published' ? 'p-green' : st === 'beta' ? 'p-purple' : st === 'error' ? 'p-red' : 'p-gray';
  const env = visEnv(t, 'prod');
  const label = st === 'error' && (!env || env.unknown) ? '读取失败' : STATE_LABEL[st];
  return '<span class="pill ' + cls + '">' + label + '</span>';
}
/// 有未同步修改：模板保存晚于上次写入，或写入晚于上次发布。
function hasUnsynced(t) {
  if (t.needsApply) return true;
  if (channelState(t) === 'beta' && !(t.meta && t.meta.lastPublished)) return true;
  const applied = Date.parse((t.meta && t.meta.lastApplied) || '');
  const published = Date.parse((t.meta && t.meta.lastPublished) || '');
  return !isNaN(applied) && !isNaN(published) && applied > published;
}
function updatedLine(t) {
  const v = 'v' + ((t.meta && t.meta.version) || 0);
  const times = [t.meta && t.meta.updatedAt, t.meta && t.meta.lastPublished, t.meta && t.meta.lastApplied]
    .map(x => x ? new Date(x).getTime() : NaN).filter(x => !isNaN(x));
  if (!times.length) return v;
  const d = new Date(Math.max(...times));
  const p = n => String(n).padStart(2, '0');
  return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ' · ' + v;
}
function isPublisher() { return !!(S.user && S.user.role === 'publisher'); }
function primaryAction(t) {
  const st = channelState(t);
  const s = esc(t.slug);
  const dis = isPublisher() ? '' : ' disabled title="仅发布者可灰度/发布"';
  if (st === 'error') return { label: '暂不可发布', act: '', disabled: ' disabled title="' + esc(issueText(channelIssue(t))) + '"' };
  if (st === 'unpublished') return { label: '开始灰度', act: "startGray('" + s + "')", disabled: dis };
  if (st === 'beta') return hasUnsynced(t)
    ? { label: '更新灰度版', act: "updateChannel('" + s + "','beta')", disabled: dis }
    : { label: '正式发布', act: "openFormalPublish('" + s + "')", disabled: dis };
  return { label: '更新已发布版', act: "updateChannel('" + s + "','public')", disabled: dis };
}
async function loadTemplates() {
  const [d, vis] = await Promise.all([
    api('/api/templates'),
    api('/api/templates?view=visibility').catch(e => { console.warn('[visibility] ' + e.message); return { items: {}, partial: true, loadError: e.httpStatus ? 'HTTP ' + e.httpStatus : '网络或响应异常' }; }),
  ]);
  S.templates = d.templates || [];
  S.visibility = vis.items || {};
  S.visibilityPartial = !!vis.partial;
  $('#cntTpl').textContent = S.templates.length;
  const notice = $('#visNotice');
  if (notice) {
    notice.style.display = S.visibilityPartial ? '' : 'none';
    const failures = Object.entries(vis.failures || {}).map(([env, f]) => (env === 'prod' ? 'Production' : 'Development') + '：' + f.recordType + ' / ' + f.code);
    notice.textContent = (vis.loadError ? '云端状态接口读取失败（' + vis.loadError + '）' : '部分云端状态读取失败') +
      (failures.length ? '（' + failures.join('；') + '）' : '') + '。相关频道暂不可发布，编辑、导出仍可用。';
    const retry = document.createElement('button'); retry.className = 'btn sm'; retry.textContent = '重新读取';
    retry.onclick = refreshChannelStates; notice.appendChild(retry);
  }
  const countState = st => S.templates.filter(t => channelState(t) === st).length;
  $('#kpis').innerHTML = [
    [S.templates.length, '频道总数'], [countState('unpublished'), '未发布'],
    [countState('beta'), '灰度中'], [countState('published'), '已发布'],
    [countState('error'), '状态异常'],
  ].map(([v, k]) => '<div class="card kpi"><div class="v">' + v + '</div><div class="k">' + k + '</div></div>').join('');
  renderTplTable();
  const sel = $('#dashSlug');
  if (sel) {
    const keep = sel.value || S.cur.slug;
    sel.innerHTML = S.templates.map(t => '<option value="' + esc(t.slug) + '">' + esc(t.title) + ' · ' + esc(t.slug) + '</option>').join('');
    if (keep && S.templates.some(t => t.slug === keep)) sel.value = keep;
  }
  renderWsBar(); renderGuides();
  const cur = curTemplate();
  if (cur) { $('#edStatus').textContent = STATE_LABEL[channelState(cur)] + ' · v' + ((cur.meta && cur.meta.version) || 0); syncStatusHint(); }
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
      '<div class="hint" style="margin-bottom:10px">早期直接写入 CloudKit 的频道（记录名为 UUID），导入后出现在上方列表中可编辑；灰度/发布时原地更新原记录，不新建频道。状态按 Production 记录判定（存量无语言包时按 Story 单门）。</div>' +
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
const TPL_STATUS = { unpublished: '未发布', beta: '灰度中', published: '已发布', error: '状态异常' };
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
  const issue = channelIssue(t);
  const warning = channelWarning(t);
  return '<tr><td><b class="rowlink" title="进入编辑" onclick="openWorkspace(\'' + esc(t.slug) + '\')">' + esc(t.title) + '</b><br><span class="mono">' + esc(t.slug) + '</span>' +
    '<div class="vis-note"><span class="pill p-blue">' + esc(t.locale || 'zh-Hans') + '</span>' +
    (t.regions ? ' <span class="mono">' + esc(t.regions) + '</span>' : '') +
    (t.playbooks ? ' <span class="pill p-gray">Playbook</span>' : '') +
    (t.legacy ? ' <span class="pill p-amber" title="从 CloudKit 导入的存量频道，灰度/发布时原地更新原记录">存量 · CloudKit 导入</span>' : '') + '</div></td>' +
    '<td>' + stateBadge(t) +
    (issue ? '<div class="vis-note" style="color:var(--ink2)">' + esc(issue.message) + '</div>' : '') +
    (warning ? '<div class="vis-note" style="color:var(--amber)">' + esc(warning.message) + '</div>' : '') +
    (hasUnsynced(t) && channelState(t) !== 'unpublished' ? '<div class="vis-note"><span class="pill p-amber">有未同步修改</span></div>' : '') +
    '<div class="vis-note mono">' + esc(updatedLine(t)) + '</div></td>' +
    '<td><button class="btn sm pri" onclick="' + act.act + '"' + (act.disabled || '') + '>' + act.label + '</button>' +
    '<div class="vis-note">' +
    (issue || warning ? '<button class="btn sm" onclick="showChannelDiagnosis(\'' + esc(t.slug) + '\')">查看原因</button> ' : '') +
    '<button class="btn sm" onclick="openTemplate(\'' + esc(t.slug) + '\')">编辑</button> ' +
    '<button class="btn sm" onclick="openTest(\'' + esc(t.slug) + '\')" title="用与 App 相同的大模型在线试聊（只读）">在线测试</button> ' +
    '<button class="btn sm" onclick="exportTemplate(\'' + esc(t.slug) + '\')">导出</button></div></td></tr>';
}
function renderTplTable() {
  const v = tplView();
  if (!['all', 'unpublished', 'beta', 'published', 'error'].includes(v.status)) v.status = 'all';
  const all = S.templates || [];
  const order = tplLocaleOrder();
  const locOf = t => t.locale || 'zh-Hans';
  const stOf = t => channelState(t);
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
      '<select onchange="setTplView({status:this.value})">' + ['all', 'unpublished', 'beta', 'published', 'error'].map(st =>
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
  const head = '<tr><th>频道 / slug</th><th>状态</th><th></th></tr>';
  let body;
  if (!all.length) body = '<tr><td colspan="3" style="text-align:center;color:var(--muted);padding:30px">还没有模板，点「新建模板」开始</td></tr>';
  else if (!list.length) body = '<tr><td colspan="3" style="text-align:center;color:var(--muted);padding:30px">没有符合筛选条件的模板</td></tr>';
  else if (v.lang === 'all') {
    // 全部语言：按语言分组，组内按所选排序；组头显示该语言数量与 Production 公开数
    body = order.map(l => {
      const g = list.filter(t => locOf(t) === l); if (!g.length) return '';
      const live = g.filter(t => channelState(t) === 'published').length;
      const gray = g.filter(t => channelState(t) === 'beta').length;
      return '<tr class="tpl-grp"><td colspan="3"><b>' + esc(LOCALE_LABELS[l] || l) + '</b> <span class="mono">' + esc(l) + '</span><span class="tpl-grp-n">' + g.length + ' 个频道 · 已发布 ' + live + ' · 灰度中 ' + gray + '</span></td></tr>' + g.map(tplRow).join('');
    }).join('');
  } else body = list.map(tplRow).join('');
  $('#tplTable').innerHTML = head + body;
}
/* ---------- 灰度 / 正式发布 / 更新（合并动作） ---------- */
/// 一次完成：(保存 GitHub) → 写入 Development → confirm 令牌 → 写入 Production。
/// mode: beta=灰度隐藏，public=正式发布/更新已发布版。
function announcementResultText(result) {
  const status = result.announcement && result.announcement.status;
  if (status === 'created') return '。已创建上新通知';
  if (status === 'already-created') return '。上新通知已存在（没有重复发送）';
  if (status === 'pending') return '。上新通知待重试';
  return '';
}
async function runRelease(slug, mode, saveStep, label, packHidden) {
  if (S.busy) { toast('正在处理中，请稍候'); return false; }
  if (!isPublisher()) { toast('仅发布者可灰度/发布'); return false; }
  S.busy = true;
  if (S.stage === 'edit') syncReleaseButtons();
  const title = label || (mode === 'beta' ? '开始灰度' : '更新已发布版');
  showProgress(title, saveStep ? '保存到 GitHub…' : '写入 Development…');
  try {
    if (saveStep && (await saveStep()) === false) { hideProgress(); return false; }
    setProgressStage('写入 Development：服务端校验、写 CloudKit 并回读核对…');
    await api('/api/apply', { body: { slug } });
    setProgressStage('写入 Production' + (mode === 'public' ? '（按语言和地区公开）…' : '（灰度隐藏，仅测试模式可见）…'));
    const c = await api('/api/confirm', { body: { slug, checked: true, mode, packHidden, confirmHide: mode === 'hide' } });
    const d = await api('/api/publish', { body: { slug, token: c.token, mode, packHidden } });
    setProgressStage('刷新列表…');
    await loadTemplates();
    hideProgress();
    notice('success', (mode === 'hide' ? '已下架至灰度（仅测试模式可见）' : mode === 'beta' ? '灰度已更新（仅测试模式可见）' : '已发布（按语言和地区可见）') + '：' + d.recordCount + ' 条记录' +
      (d.consistent ? '' : '，回读存在差异，请查看一致性看板') + announcementResultText(d) + (d.warning ? '。⚠ ' + d.warning : ''));
    return true;
  } catch (e) {
    hideProgress();
    notice('error', title + '失败：' + e.message + '。已完成的步骤已生效，修复后可重试（幂等覆盖）。');
    await loadTemplates().catch(() => {});
    return false;
  } finally { S.busy = false; hideProgress(); if (S.stage === 'edit') syncReleaseButtons(); }
}
/// 工作台「开始灰度」：模板已在 GitHub，先置为可发布状态再走合并动作。
async function startGray(slug) {
  const t = S.templates.find(x => x.slug === slug);
  if (!t || channelState(t) !== 'unpublished') { toast('状态已变化，请刷新列表'); loadTemplates(); return; }
  await runRelease(slug, 'beta', async () => {
    const d = await api('/api/templates?slug=' + encodeURIComponent(slug));
    await api('/api/save', { body: { template: d.template, sha: d.sha, status: 'testing' } });
  });
}
/// 工作台「更新灰度版 / 更新已发布版」：模板已保存，直接同步到 Production 对应状态。
async function updateChannel(slug, mode) {
  const t = S.templates.find(x => x.slug === slug);
  const want = mode === 'beta' ? 'beta' : 'published';
  if (!t || channelState(t) !== want) { toast('状态已变化，请刷新列表'); loadTemplates(); return; }
  const env = visEnv(t, 'prod');
  const packHidden = mode === 'public' ? 0 : env && env.packSeen && !env.packConflict && env.packHidden === false ? 0 : 1;
  await runRelease(slug, mode, null, mode === 'beta' ? '更新灰度版' : '更新已发布版', packHidden);
}
/// 灰度中且已同步 → 正式发布：只弹简短确认，不再看 diff / 勾已测试。
function openFormalPublish(slug) {
  if (!isPublisher()) { toast('仅发布者可正式发布'); return; }
  const t = S.templates.find(x => x.slug === slug);
  if (!t || channelState(t) !== 'beta') { toast('状态已变化，请刷新列表'); loadTemplates(); return; }
  if (hasUnsynced(t)) { toast('有未同步修改，请先点「更新灰度版」再正式发布'); return; }
  S.formalSlug = slug;
  $('#formalText').textContent = '「' + t.title + '」（' + slug + '）正式发布后所有用户可见；若已开启推送，将向订阅该内容语言的用户发送上新提醒。';
  $('#confirmMask').classList.add('on');
}
function closeConfirm() { $('#confirmMask').classList.remove('on'); S.formalSlug = null; }
async function doFormalPublish() {
  const slug = S.formalSlug; if (!slug) return;
  closeConfirm();
  if (S.busy) { toast('正在处理中，请稍候'); return; }
  S.busy = true;
  showProgress('正式发布', '写入 Production（所有用户可见）…');
  try {
    const c = await api('/api/confirm', { body: { slug, checked: true, mode: 'public' } });
    const d = await api('/api/publish', { body: { slug, token: c.token, mode: 'public' } });
    setProgressStage('刷新列表…');
    await loadTemplates();
    hideProgress();
    notice('success', '已正式发布（所有用户可见）：' + d.recordCount + ' 条记录' + (d.consistent ? '' : '，回读存在差异，请查看一致性看板') + announcementResultText(d) + (d.warning ? '。⚠ ' + d.warning : ''));
  } catch (e) { hideProgress(); notice('error', '正式发布失败：' + e.message); await loadTemplates().catch(() => {}); }
  finally { S.busy = false; hideProgress(); }
}

/* ---------- sample ---------- */
function syncSampleBanner() {
  const b = $('#sampleBanner');
  if (b) b.style.display = (val('f_id').trim() === SAMPLE_ID) ? 'block' : 'none';
}
function sampleGuard(t) {
  if (String((t && t.id) || '').trim() === SAMPLE_ID) {
    toast('这是参考样例：请先修改模板 id，再开始灰度');
    return false;
  }
  return true;
}
async function loadSample() {
  const cur = collectTemplate();
  if ((cur.id || cur.title || (cur.characters || []).length) &&
      !confirm('载入样例会覆盖当前编辑器内容，未同步的修改将丢失。继续？')) return;
  try {
    const r = await fetch('/examples/qiqi_world.json', { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const sample = await r.json();
    S.cur = { slug: null, sha: null, meta: { status: 'draft' } };
    resetReleaseChoice(); renderEditor(sample);
    $('#edStatus').textContent = '样例 · 未发布';
    $('#edSub').textContent = '琪琪的世界 · 参考剧本 · 请先改 id 与图片 URL';
    markClean(); go(2, { force: true });
    toast('已载入样例，仅供参照；请改 id 与图片 URL 后再开始灰度');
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
  resetReleaseChoice(); renderEditor({ id: '', tags: [], characters: [] });
  syncStatusHint();
  $('#edStatus').textContent = '未发布'; $('#edSub').textContent = '填写内容后点「开始灰度」；id 即文件名'; markClean(); go(2, { force: true });
}
async function openTemplate(slug) {
  try {
    const d = await api('/api/templates?slug=' + encodeURIComponent(slug));
    S.cur = { slug, sha: d.sha, meta: d.meta };
    S.status = null;
    resetReleaseChoice(); renderEditor(d.template);
    const t = curTemplate();
    $('#edStatus').textContent = (t ? STATE_LABEL[channelState(t)] : '未发布') + ' · v' + (d.meta.version || 0);
    $('#edSub').textContent = d.template.title + ' · ' + slug + '.json';
    syncStatusHint();
    markClean();
    go(2, { force: true });
    return true;
  } catch (e) { toast('打开剧本失败：' + e.message); return false; }
}
/// 编辑页展示真实 Production 值与下一次提交的目标值；选择不直接写 CloudKit。
function resetReleaseChoice() {
  const t = curTemplate(), env = t && visEnv(t, 'prod');
  const published = t && channelState(t) === 'published';
  S.releaseChoice = { story: published ? 0 : 1,
    pack: published ? 0 : env && env.packSeen && !env.packConflict && env.packHidden === false ? 0 : 1 };
}
function releaseChoice() {
  if (!S.releaseChoice) resetReleaseChoice();
  return S.releaseChoice;
}
function chooseReleaseVisibility() {
  const story = Number($('#f_storyReleaseHidden').value);
  const pack = story === 0 ? 0 : Number($('#f_packReleaseHidden').value);
  S.releaseChoice = { story, pack };
  syncStatusHint(); renderWsBar(); renderGuides();
}
function syncVisibilityControls() {
  const main = $('#f_storyReleaseHidden'), pack = $('#f_packReleaseHidden'), note = $('#releaseCurrent');
  if (!main || !pack || !note) return;
  const t = curTemplate(), env = t && visEnv(t, 'prod'), st = t ? channelState(t) : 'unpublished';
  const choice = releaseChoice();
  const disabled = !isPublisher() || st === 'error' || !!S.busy;
  if (st === 'unpublished' && choice.story === 0) { choice.story = 1; choice.pack = 1; }
  if (choice.story === 0) choice.pack = 0;
  main.value = String(choice.story);
  main.disabled = disabled || st === 'unpublished';
  pack.value = String(choice.pack);
  const lacksLegacyPack = t && t.legacy && env && !env.packSeen;
  pack.disabled = disabled || choice.story === 0 || !!lacksLegacyPack;
  const gate = (seen, hidden, conflict) => conflict ? '冲突' : seen ? hidden ? '1 隐藏' : '0 公开' : '无记录';
  note.textContent = (env && !env.unknown ? '当前 Production：主记录 ' + gate(env.storySeen, env.storyHidden, env.storyConflict) +
    '；语言包 ' + gate(env.packSeen, env.packHidden, env.packConflict) :
    st === 'unpublished' ? '当前未发布；需先进入灰度。' : '当前 Production 状态尚未读取') +
    (lacksLegacyPack ? '。此存量频道无语言包，不新增。' : '') +
    (t && channelWarning(t) ? '。' + channelWarning(t).message : '');
}
function editorAction() {
  const t = curTemplate();
  const st = t ? channelState(t) : 'unpublished';
  const choice = releaseChoice();
  const disabled = !isPublisher() || st === 'error' || !!S.busy;
  if (st === 'error') return { label: '暂不可发布', mode: 'beta', disabled: true, hint: issueText(channelIssue(t)) };
  if (st === 'unpublished') return { label: '开始灰度', mode: 'beta', packHidden: choice.pack, disabled, hint: '未发布：先开始灰度，主记录保持隐藏。' };
  if (choice.story === 0) return { label: st === 'beta' ? '正式发布' : '更新已发布版', mode: 'public', packHidden: 0,
    requireConfirm: st === 'beta', disabled, hint: '正式发布会将主记录及语言包设为 0，按频道语言和地区对普通用户公开。' };
  if (st === 'published') return { label: '下架至灰度', mode: 'hide', packHidden: choice.pack, requireConfirm: true, disabled,
    hint: '下架后普通用户不再看到此频道，仅测试模式可见。提交前会再次确认。' };
  return { label: '更新灰度版', mode: 'beta', packHidden: choice.pack, disabled, hint: '灰度中：主记录为 1，普通用户不可见；语言包可设为 0 或 1。' };
}
function syncReleaseButtons() {
  syncVisibilityControls();
  const act = editorAction();
  $$('.releaseBtn').forEach(b => {
    b.textContent = act.label;
    b.disabled = act.disabled;
    b.title = act.label === '暂不可发布' ? act.hint : act.disabled ? '仅发布者可灰度/发布' : '';
  });
}
function syncStatusHint() {
  const hint = $('#edStateHint');
  if (hint) hint.textContent = editorAction().hint + (isPublisher() ? '' : ' 当前账号为创作者，仅发布者可灰度/发布。');
  syncReleaseButtons();
}
/// 保存到 GitHub（合并动作的第一步，不再单独暴露按钮）。
/// meta 为 draft/testing 时置 testing 使其可发布；beta/published 保持不降级。
async function saveTemplateInternal() {
  const t = collectTemplate();
  if (!sampleGuard(t)) return false;
  if (!t.id) { toast('请先填写模板 id'); return false; }
  const cur = S.cur.meta && S.cur.meta.status;
  const st = (cur === 'beta' || cur === 'published') ? undefined : 'testing';
  const d = await api('/api/save', { body: { template: t, sha: S.cur.sha, status: st } });
  S.cur = { slug: d.slug, sha: d.sha, meta: { ...(S.cur.meta || {}), status: st || cur } };
  setHash('#/story/' + encodeURIComponent(d.slug) + '/edit');
  return true;
}
/// 编辑页主动作：校验 → 保存 GitHub → 写入 Development → 写入 Production。
async function doRelease() {
  const act = editorAction();
  if (act.disabled) { notice('error', act.label === '暂不可发布' ? act.hint : '仅发布者可灰度/发布'); return; }
  const bad = localChecks(collectTemplate()).filter(c => !c.ok);
  if (bad.length) {
    renderChecks(null);
    toast('校验还有 ' + bad.length + ' 项未通过，请看右侧实时校验');
    const el = $('#checkList'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }
  if (act.requireConfirm && !window.confirm(act.mode === 'hide'
    ? '确认将此已发布频道下架至灰度？普通用户将无法看到它。'
    : '确认正式发布此频道？普通用户将按频道语言和地区看到它；如已启用通知，可能发送上新提醒。')) return;
  const snapshotAtStart = JSON.stringify(collectTemplate());
  const ok = await runRelease(collectTemplate().id.trim(), act.mode, saveTemplateInternal, act.label, act.packHidden);
  if (ok) {
    const t = curTemplate();
    if (t) { S.cur.meta = { ...(S.cur.meta || {}), status: act.mode === 'public' ? 'published' : 'beta' }; $('#edStatus').textContent = STATE_LABEL[channelState(t)]; }
    resetReleaseChoice();
    if (JSON.stringify(collectTemplate()) === snapshotAtStart) markClean(); else { S.savedSnapshot = snapshotAtStart; S.savedReleaseChoice = JSON.stringify(S.releaseChoice); }
    syncStatusHint(); renderGuides();
  }
}
function localChecks(t) {
  const bad = {};
  const ok = (c, cond) => { if (!cond) bad[c] = 1; };
  const existing = curTemplate();
  const url = s => typeof s === 'string' && (existing && existing.legacy ? s.trim().length > 0 : /^https?:\/\/\S+/.test(s.trim()));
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
    R19: '内容语言 CD_locale 白名单', R20: '语言包外键自动关联', R21: 'CD_regions 合法地区码', R22: '不做跨语言机翻', R23: '语言包灰度/发布与看板' };
  const list = checks && checks.length ? checks.map(c => ({ id: c.id, ok: c.ok, label: c.label || labels[c.id] })) : localChecks(collectTemplate()).map(c => ({ ...c, label: labels[c.id] }));
  $('#checkList').innerHTML = list.map(c => '<div class="vr' + (c.ok ? '' : ' bad') + '"><span class="s">' + (c.ok ? '✓' : '!') + '</span><span class="id">' + c.id + '</span><span>' + esc(c.label) + '</span></div>').join('');
  const bad = list.filter(c => !c.ok).length;
  const sum = $('#vsum'); sum.textContent = (list.length - bad) + ' / ' + list.length + ' 通过 · ' + (bad ? '请先修正' : '可开始灰度/发布');
  sum.className = 'vsum' + (bad ? ' bad' : '');
}
let _vt;
function localValidate() { clearTimeout(_vt); _vt = setTimeout(() => { renderChecks(null); syncSampleBanner(); syncDirs(); syncCharTabs(); renderWsBar(); renderGuides(); }, 250); }

async function fixFromDashboard(slug) {
  await loadTemplates().catch(() => {});
  const t = S.templates.find(x => x.slug === slug);
  if (!t) { toast('频道不存在'); return; }
  const st = channelState(t);
  if (st === 'unpublished') await startGray(slug);
  else if (st === 'beta') await updateChannel(slug, 'beta');
  else if (st === 'published') await updateChannel(slug, 'public');
  else { notice('error', issueText(channelIssue(t))); return; }
  loadDashboard();
}
/* ---------- dashboard ---------- */
async function loadDashboard() {
  const slug = ($('#dashSlug') && $('#dashSlug').value) || S.cur.slug;
  const diagnosis = $('#dashDiagnosis');
  if (diagnosis) { diagnosis.style.display = ''; diagnosis.textContent = '正在读取所选频道的云端状态…'; }
  try {
    const [st, au] = await Promise.all([slug ? api('/api/status?slug=' + encodeURIComponent(slug)) : Promise.resolve(null), api('/api/audit').catch(() => ({ logs: [] }))]);
    if ((($('#dashSlug') && $('#dashSlug').value) || S.cur.slug) !== slug) return;
    if (diagnosis) {
      const issue = st && (st.releaseIssue || st.releaseWarning);
      const gates = st && st.prodEnv && st.prodEnv.gateRecords || [];
      diagnosis.style.display = st ? '' : 'none';
      diagnosis.innerHTML = st ? '<b>Production：' + esc(STATE_LABEL[st.releaseState] || '未知') + '</b>' +
        (issue ? '<p>' + esc(issueText(issue)) + '</p>' : '') +
        (gates.length ? '<table><tr><th>类型</th><th>Record Name</th><th>CD_isDeleted</th></tr>' +
          gates.map(g => '<tr><td>' + esc(g.recordType) + '</td><td class="mono">' + esc(g.recordName) +
            '</td><td>' + esc(g.isDeleted === null ? '字段缺失' : g.isDeleted) + '</td></tr>').join('') + '</table>' : '<p>没有读到主记录或语言包。</p>') : '';
    }
    const diff = st ? st.diff.filter(x => !x.expected) : [], drift = st ? st.drift : [];
    $('#dashKpis').innerHTML = [[st ? st.prodCount : 0, 'Production 记录'], [diff.length, '待发布差异'], [drift.length, '异常漂移'], [(au.logs || []).length, '近期操作']]
      .map(([v, k]) => '<div class="card kpi"><div class="v">' + v + '</div><div class="k">' + k + '</div></div>').join('');
    const t = S.templates.find(x => x.slug === slug);
    const fixLabel = t && channelState(t) === 'published' ? '更新已发布版' : t && channelState(t) === 'beta' ? '更新灰度版' : '开始灰度';
    const canFix = isPublisher() && t && st && st.releaseState !== 'error' && channelState(t) !== 'error';
    const tplRows = st && st.templateDrift ? [{ recordName: slug, kind: '模板未同步', field: (st.templateDiff || []).length + ' 条记录', fix: fixLabel }] : [];
    const rows = tplRows.concat(diff.map(x => ({ ...x, fix: fixLabel })))
      .concat(drift.map(x => ({ ...x, fix: '需人工处理', manual: true })));
    $('#driftTable').innerHTML = '<tr><th>recordName</th><th>类型</th><th>字段</th><th>处理</th></tr>' +
      (rows.length ? rows.map(x => '<tr><td class="mono">' + esc(x.recordName) + '</td><td>' + esc(x.kind) + '</td><td>' + esc(x.field || '整条记录') + '</td>' +
        '<td>' + (x.manual ? '<span class="pill p-amber">需人工处理</span>' : '<button class="btn sm pri" onclick="fixFromDashboard(\'' + esc(slug) + '\')"' + (canFix ? '' : ' disabled') + '>' + esc(x.fix) + '</button>') + '</td></tr>').join('')
        : '<tr><td colspan="4" style="text-align:center;color:var(--muted);padding:24px">' + (st && st.releaseState === 'error' ? '无其他差异；仍需处理上方 Production 状态异常' : '两端一致，无差异') + '</td></tr>');
    $('#logTable').innerHTML = '<tr><th>时间</th><th>操作者</th><th>动作</th><th>模板</th><th>环境</th><th>记录数</th><th>快照</th></tr>' +
      ((au.logs || []).length ? au.logs.map(l => '<tr><td>' + esc(String(l.at).slice(0, 16).replace('T', ' ')) + '</td><td>' + esc(l.who) + '</td><td>' + esc(l.action) + '</td>' +
        '<td class="mono">' + esc(l.slug || '-') + '</td><td><span class="pill ' + (l.env === 'production' ? 'p-gray' : 'p-blue') + '">' + esc(l.env || '-') + '</span></td>' +
        '<td>' + (l.recordCount || 0) + '</td><td class="mono">' + esc(l.snapshotId || '-') + '</td></tr>').join('')
        : '<tr><td colspan="7" style="text-align:center;color:var(--muted);padding:24px">暂无操作日志</td></tr>');
  } catch (e) {
    if ((($('#dashSlug') && $('#dashSlug').value) || S.cur.slug) !== slug) return;
    if (diagnosis) { diagnosis.style.display = ''; diagnosis.textContent = '所选频道的云端状态读取失败：' + e.message + '。请点击刷新重试；未取得完整数据前不可发布。'; }
    $('#dashKpis').innerHTML = ''; $('#driftTable').innerHTML = ''; $('#logTable').innerHTML = '';
    notice('error', '加载看板失败：' + e.message);
  }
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
  toast(isDirty() ? '已导入并覆盖已有字段，请检查后点主按钮同步' : '已导入，内容与已保存版本一致');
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
    // 不整体替换，避免误用工作台入口把已有字段清空。
    const importedId = String((data && (data.id != null ? data.id : data.slug)) || '').trim();
    if (importedId && S.templates.some(t => t.slug === importedId)) {
      openTemplate(importedId, 'edit').then(ok => { if (ok) importIntoEditor(data); });
      return;
    }
    S.cur = { slug: null, sha: null, meta: { status: 'draft' } }; resetReleaseChoice(); renderEditor(data); markClean(); go(2, { force: true }); toast('已导入，请检查后保存');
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