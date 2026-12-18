'use strict';

const SAMPLE_ID = 'qiqi_world_reference'; // 与 lib/config.js 的 sampleId 保持一致
const S = { user: null, container: '', templates: [], cur: { slug: null, sha: null, meta: null }, preview: null, status: null };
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
function showLogin() { $('#loginMask').classList.add('on'); }
function go(n) {
  $$('.screen').forEach(s => s.classList.remove('on'));
  $('#s' + n).classList.add('on');
  $$('.navi').forEach(x => x.classList.toggle('on', x.dataset.go === String(n)));
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (n === 1) loadTemplates().catch(e => toast(e.message));
  if (n === 4) loadStatus();
  if (n === 5) loadDashboard();
}
$$('.navi').forEach(el => el.addEventListener('click', () => go(el.dataset.go)));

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
  S.user = m.user; S.container = m.container;
  $('#containerName').textContent = m.container;
  $('#previewContainer').textContent = m.container;
  $('#who').textContent = (m.user && m.user.name || '–').slice(0, 1).toUpperCase();
  if (!m.user) { showLogin(); return; }
  await loadTemplates();
  localValidate();
}

/* ---------- workbench ---------- */
async function loadTemplates() {
  const d = await api('/api/templates');
  S.templates = d.templates || [];
  $('#cntTpl').textContent = S.templates.length;
  const draft = S.templates.filter(t => t.meta.status === 'draft').length;
  const testing = S.templates.filter(t => t.meta.status === 'testing').length;
  const published = S.templates.filter(t => t.meta.status === 'published').length;
  $('#kpis').innerHTML = [
    [S.templates.length, '模板总数'], [draft, '草稿（isDeleted=1）'], [testing, '已测试 / 待发布'],
    [published, '已发布 Production'], [S.templates.filter(t => t.playbooks).length, '启用 Playbook'],
  ].map(([v, k]) => '<div class="card kpi"><div class="v">' + v + '</div><div class="k">' + k + '</div></div>').join('');
  $('#tplTable').innerHTML = '<tr><th>模板 / slug</th><th>状态</th><th>Development</th><th>Production</th><th>Playbook</th><th>版本</th><th></th></tr>' +
    (S.templates.length ? S.templates.map(t => {
      const st = t.meta.status || 'draft';
      const pill = st === 'published' ? 'p-green' : st === 'testing' ? 'p-amber' : 'p-gray';
      const label = st === 'published' ? '已发布' : st === 'testing' ? '已测试 / 待发布' : '草稿';
      return '<tr><td><b>' + esc(t.title) + '</b><br><span class="mono">' + esc(t.slug) + '</span></td>' +
        '<td><span class="pill ' + pill + '">' + label + '</span></td><td>v' + (t.meta.version || 0) + (t.meta.lastApplied ? ' · 已写入' : ' · 未写入') + '</td>' +
        '<td>' + (t.meta.lastPublished ? 'v' + (t.meta.version || 0) + ' · 已发布' : '—') + '</td>' +
        '<td><span class="pill ' + (t.playbooks ? 'p-blue' : 'p-gray') + '">' + (t.playbooks ? '启用' : '未启用') + '</span></td>' +
        '<td>' + (t.meta.version || 0) + '</td>' +
        '<td><button class="btn sm" onclick="openTemplate(\'' + esc(t.slug) + '\')">编辑</button> ' +
        '<button class="btn sm" onclick="exportTemplate(\'' + esc(t.slug) + '\')">导出</button> ' +
        '<button class="btn sm pri" onclick="goToPublish(\'' + esc(t.slug) + '\')">发布</button></td></tr>';
    }).join('') : '<tr><td colspan="7" style="text-align:center;color:var(--muted);padding:30px">还没有模板，点「新建模板」开始</td></tr>');
  const sel = $('#pubSlug');
  sel.innerHTML = S.templates.map(t => '<option value="' + esc(t.slug) + '">' + esc(t.title) + ' · ' + esc(t.slug) + '</option>').join('');
  if (S.cur.slug) sel.value = S.cur.slug;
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
    go(2);
    toast('已载入样例，仅供参照；请改 id 与图片 URL 后再保存');
  } catch (e) { toast('载入样例失败：' + e.message); }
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
    '<div><b>' + esc(c.name || '新角色') + '</b><br><span class="mono">char_&lt;id&gt;_&lt;key&gt;</span></div><div class="sp"></div>' +
    '<button class="btn sm" onclick="removeEl(this,\'.charcard\');renderStages()">删除</button></div>' +
    '<div class="form reqmark">' +
    '<div class="f"><label>key（仅用于 ID）</label><input class="c-key" value="' + esc(c.key || '') + '" placeholder="owner"></div>' +
    '<div class="f"><label>名字 CD_name<span class="req">*</span></label><input class="c-name" value="' + esc(c.name || '') + '"></div>' +
    '<div class="f"><label>头像 URL CD_avatar<span class="req">*</span></label><input class="c-avatar" type="url" value="' + esc(c.avatar || '') + '" placeholder="https://…"></div>' +
    '<div class="f"><label>是否「我」CD_isUser</label><select class="c-isuser"><option value="0"' + (!c.isUser ? ' selected' : '') + '>否（0）</option><option value="1"' + (c.isUser ? ' selected' : '') + '>是（1）· 恰好一个</option></select></div>' +
    '<div class="f full"><label>角色介绍 CD_intro<span class="req">*</span></label><input class="c-intro" value="' + esc(c.intro || '') + '"></div>' +
    '<div class="f full"><label>角色提示词 CD_systemPrompt<span class="req">*</span></label><textarea class="c-prompt">' + esc(c.systemPrompt || '') + '</textarea></div>' +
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
function addCharacter() { $('#charList').insertAdjacentHTML('beforeend', charCardHTML({}, $$('#charList .charcard').length)); localValidate(); }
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
    characters: $$('#charList .charcard').map(c => ({
      key: c.querySelector('.c-key').value.trim(), name: c.querySelector('.c-name').value,
      avatar: c.querySelector('.c-avatar').value.trim(), intro: c.querySelector('.c-intro').value,
      systemPrompt: c.querySelector('.c-prompt').value,
      isUser: c.querySelector('.c-isuser').value === '1',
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
  setChips('#tagchips', t.tags || []);
  $('#charList').innerHTML = (t.characters || []).map((c, i) => charCardHTML(c, i)).join('');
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
  $('#edStatus').textContent = '新建'; $('#edSub').textContent = '填写内容后保存；id 即文件名'; go(2);
}
async function openTemplate(slug) {
  const d = await api('/api/templates?slug=' + encodeURIComponent(slug));
  S.cur = { slug, sha: d.sha, meta: d.meta };
  renderEditor(d.template);
  $('#edStatus').textContent = (d.meta.status === 'draft' ? '草稿' : d.meta.status === 'testing' ? '已测试' : '已发布') + ' · v' + (d.meta.version || 0);
  $('#edSub').textContent = d.template.title + ' · ' + slug + '.json · sha ' + String(d.sha || '').slice(0, 7);
  go(2);
}
async function saveTemplate(status, silent) {
  const t = collectTemplate();
  if (!sampleGuard(t)) return false;
  if (!t.id) { toast('请先填写模板 id'); return false; }
  try {
    const d = await api('/api/save', { body: { template: t, sha: S.cur.sha, status: status || undefined } });
    S.cur = { slug: d.slug, sha: d.sha, meta: { ...(S.cur.meta || {}), status: status || (S.cur.meta || {}).status } };
    $('#edStatus').textContent = (S.cur.meta.status === 'draft' ? '草稿' : '已测试');
    if (!silent) toast('已保存到 GitHub：' + d.slug + '.json');
    await loadTemplates();
    return true;
  } catch (e) { toast('保存失败：' + e.message); return false; }
}
function localChecks(t) {
  const bad = {};
  const ok = (c, cond) => { if (!cond) bad[c] = 1; };
  const url = s => typeof s === 'string' && /^https?:\/\/\S+/.test(s.trim());
  const ne = s => typeof s === 'string' && s.trim().length > 0;
  ok('R1', /^[a-z0-9_]+$/.test(t.id || '') && ne(t.title) && ne(t.intro));
  ok('R2', (t.characters || []).filter(c => c.isUser).length === 1 && (t.characters || []).length > 0);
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
  return Object.keys({ R1: 1, R2: 1, R3: 1, R4: 1, R5: 1, R6: 1, R7: 1, R8: 1, R9: 1, R10: 1, R11: 1, R12: 1, R13: 1, R14: 1 })
    .map(id => ({ id, ok: !bad[id] }));
}
function renderChecks(checks) {
  const labels = { R1: 'slug / 标题 / 介绍', R2: '恰好 1 个「我」角色', R3: '角色 name / key 唯一', R4: 'stage 从 1 连续', R5: 'tags / 关键词分号规范', R6: 'replyStrategy 枚举', R7: 'poster / avatar 必填 URL', R8: 'number 正整数', R9: '字段类型映射', R10: '提示词长度', R11: 'Playbook 4 字段必填', R12: '外键自动关联', R13: '仅 Development 可写', R14: '发布前置二次确认' };
  const list = checks && checks.length ? checks.map(c => ({ id: c.id, ok: c.ok, label: c.label || labels[c.id] })) : localChecks(collectTemplate()).map(c => ({ ...c, label: labels[c.id] }));
  $('#checkList').innerHTML = list.map(c => '<div class="vr' + (c.ok ? '' : ' bad') + '"><span class="s">' + (c.ok ? '✓' : '!') + '</span><span class="id">' + c.id + '</span><span>' + esc(c.label) + '</span></div>').join('');
  const bad = list.filter(c => !c.ok).length;
  const sum = $('#vsum'); sum.textContent = (list.length - bad) + ' / ' + list.length + ' 通过 · ' + (bad ? '请先修正' : '可进入预览');
  sum.className = 'vsum' + (bad ? ' bad' : '');
}
let _vt;
function localValidate() { clearTimeout(_vt); _vt = setTimeout(() => { renderChecks(null); syncSampleBanner(); }, 250); }

/* ---------- preview / apply ---------- */
async function doPreview() {
  try {
    const d = await api('/api/preview', { body: { template: collectTemplate() } });
    S.preview = d; renderChecks(d.checks);
    $('#previewChecks').textContent = d.ok ? 'R1–R14 全通过' : '校验未通过';
    $('#previewChecks').className = 'pill ' + (d.ok ? 'p-green' : 'p-red');
    $('#previewCount').textContent = (d.operations || []).length + ' 条 operations';
    $('#opList').innerHTML = (d.operations || []).length ? (d.operations || []).map((o, i) =>
      '<div class="op" onclick="this.classList.toggle(\'open\')"><div class="oph"><div class="ic">' + esc(o.record.recordType.replace('CD_', '').slice(0, 1)) + '</div>' +
      '<div><b>' + esc(o.operationType) + ' · ' + esc(o.record.recordType) + '</b><div class="meta">' + esc(o.record.recordName) + '</div></div>' +
      '<div class="sp"></div><span class="pill p-green">' + esc(o.operationType) + '</span><span class="meta">▾</span></div>' +
      '<div class="opb"><pre>' + esc(JSON.stringify(o, null, 2)) + '</pre></div></div>').join('')
      : '<div class="callout warn">校验未通过，未生成 operations。请回到编辑器修正。</div>';
    go(3);
  } catch (e) { toast('预览失败：' + e.message); }
}
async function doApply() {
  if (!sampleGuard(collectTemplate())) return;
  if (!S.preview || !S.preview.ok) { toast('请先通过校验并预览'); return; }
  if (!(await saveTemplate(null, true))) return;
  try {
    const d = await api('/api/apply', { body: { slug: S.cur.slug } });
    toast('已写入 Development：' + d.recordCount + ' 条记录' + (d.isDeleted ? '（草稿隐藏）' : '（已定稿可见）'));
    await loadTemplates();
  } catch (e) { toast('写入失败：' + e.message); }
}

/* ---------- publish ---------- */
function goToPublish(slug) { $('#pubSlug').value = slug; go(4); }
async function loadStatus() {
  const slug = $('#pubSlug').value; if (!slug) return;
  try {
    const d = await api('/api/status?slug=' + encodeURIComponent(slug));
    S.status = d;
    const t = S.templates.find(x => x.slug === slug);
    $('#pubTitle').textContent = (t ? t.title : slug) + ' · ' + slug;
    $('#pubSummary').textContent = 'Development ' + d.devCount + ' 条 · Production ' + d.prodCount + ' 条 · 差异 ' + d.diff.length + ' 处';
    $('#pubState').textContent = d.consistent ? '两端一致' : '待发布';
    $('#pubState').className = 'pill ' + (d.consistent ? 'p-green' : 'p-amber');
    $('#diffList').innerHTML = d.diff.length ? d.diff.map(x =>
      '<div class="diffrow ' + (x.kind === '新增' ? 'add' : 'mod') + '"><div class="t"><span class="pill ' + (x.kind === '新增' ? 'p-green' : 'p-amber') + '">' + x.kind + '</span> ' + esc(x.recordName) + '</div>' +
      '<div class="d">' + esc(x.field) + ' · dev: ' + esc(x.dev) + ' / prod: ' + esc(x.prod) + '</div></div>').join('')
      : '<div class="diffrow lock"><div class="t">两端一致，无差异</div><div class="d">无需发布</div></div>';
  } catch (e) { toast('读取状态失败：' + e.message); }
}
function openConfirm() {
  const slug = $('#pubSlug').value; if (!slug) { toast('请先选择模板'); return; }
  if (S.user && S.user.role !== 'publisher') { toast('仅发布者可确认发布'); return; }
  $('#confirmInfo').innerHTML = '<tr><td style="padding:7px 0;border:0">模板 slug</td><td style="padding:7px 0;border:0"><b class="mono">' + esc(slug) + '</b></td></tr>' +
    '<tr><td style="padding:7px 0;border:0">写入记录数</td><td style="padding:7px 0;border:0"><b>' + ((S.status && S.status.devCount) || 0) + '</b>（' + ((S.status && S.status.diff && S.status.diff.length) || 0) + ' 处差异）</td></tr>' +
    '<tr><td style="padding:7px 0;border:0">数据来源</td><td style="padding:7px 0;border:0">服务端从 Development 回读</td></tr>';
  $('#ckok').checked = false; $('#ckslug').value = ''; $('#pubbtn').disabled = true;
  $('#confirmMask').classList.add('on');
}
function closeConfirm() { $('#confirmMask').classList.remove('on'); }
function checkConfirm() { $('#pubbtn').disabled = !($('#ckok').checked && $('#ckslug').value.trim() === $('#pubSlug').value); }
async function doPublish() {
  const slug = $('#pubSlug').value;
  try {
    const c = await api('/api/confirm', { body: { slug, checked: $('#ckok').checked, typedSlug: $('#ckslug').value.trim() } });
    const d = await api('/api/publish', { body: { slug, token: c.token } });
    closeConfirm(); toast('发布完成：' + d.recordCount + ' 条记录，' + (d.consistent ? '两端一致' : '存在差异，请查看看板'));
    await loadStatus(); await loadTemplates();
  } catch (e) { toast('发布失败：' + e.message); }
}

/* ---------- dashboard ---------- */
async function loadDashboard() {
  const slug = $('#pubSlug').value;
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
function importJSON() { $('#fileInput').click(); }
$('#fileInput').addEventListener('change', e => {
  const f = e.target.files[0]; if (!f) return;
  const r = new FileReader();
  r.onload = () => {
    try { S.cur = { slug: null, sha: null, meta: { status: 'draft' } }; renderEditor(JSON.parse(r.result)); go(2); toast('已导入，请检查后保存'); }
    catch (err) { toast('JSON 解析失败：' + err.message); }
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
function exportJSON() {
  if ($('#s2').classList.contains('on')) { const t = collectTemplate(); downloadJSON(t, t.id); return; }
  if (S.cur.slug) { exportTemplate(S.cur.slug); return; }
  toast('请在模板行点「导出」，或进入编辑器后导出');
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
bootstrap().catch(e => { console.error(e); $('#loginErr').textContent = e.message; $('#loginErr').style.display = 'block'; showLogin(); });
