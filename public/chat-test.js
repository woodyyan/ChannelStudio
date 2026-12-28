'use strict';
/* 模拟群聊调试模块（共享）：向导第 3 步 与 工作台「在线测试」页共用。
   调用的是 /api/wizard 的 chat / translate 动作（火山方舟，与 App 同模型、同 prompt 拼装）。 */
var ChatTest = (function () {
  var cfg = null, S = null;
  function esc(s) { return String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]); }); }
  function q(sel) { return cfg.el.querySelector(sel); }
  function api(action, payload) { return cfg.api(action, payload); }
  function toast(m) { cfg.toast(m); }

  function init(options) {
    cfg = options;
    S = { first: 'rand', pick: '', msgs: (options.messages || []).slice(), sel: -1, running: false, typing: '' };
    var ai = cfg.chars;
    if (!S.pick && ai[0]) S.pick = ai[0].key;
    if (options.first) S.first = options.first;
    cfg.el.innerHTML = '<div class="g3"><div id="ctLeft"></div>' +
      '<div class="card chat"><div class="chath"><div class="stack">' + cfg.stackHTML() + '</div><div><b style="font-size:14px">' + esc(cfg.title) + '</b><div class="mut" style="font-size:11.5px">' + esc(cfg.subtitle || (cfg.chars.length + 1) + ' 人 · 模拟环境 · 不写入任何数据') + '</div></div><div class="sp"></div>' + (cfg.headerPill || '<span class="pill p-amber">测试</span>') + '</div>' +
      '<div class="chatb" id="chatb"></div><div class="typing" id="typing"></div>' +
      '<div class="chatin"><input type="text" id="chatIn" placeholder="以「' + esc(cfg.user.name) + '」身份发言…" onkeydown="if(event.key===\'Enter\'&&!event.isComposing)ChatTest.send()"><button class="btn pri" id="ctSend" onclick="ChatTest.send()">发送</button></div></div>' +
      '<div><div class="card pad" style="padding:18px;margin-bottom:14px"><div class="secT">消息详情 <span class="mut" style="font-weight:400">点击 AI 消息</span></div><div id="insp" class="mut">尚未选择消息</div></div><div id="ctExtra"></div></div></div>';
    renderLeft(); renderChat(); renderExtra(); renderInsp();
  }

  // ---------- 左栏：谁先开口 / 模型 / 操作 ----------
  function renderLeft() {
    var ai = cfg.chars, fb = [['rand', '🎲 随机角色先说话'], ['pick', '指定角色先说话'], ['app', '同 App（第一个 AI 角色）'], ['me', '我先说']];
    var ls = cfg.languageSelect;
    q('#ctLeft').innerHTML = '<div class="card pad" style="padding:18px">' +
      (ls ? '<div class="secT">测试语言</div><select onchange="ChatTest.changeLang(this.value)">' + ls.options.map(function (o) { return '<option value="' + esc(o.value) + '"' + (o.value === ls.value ? ' selected' : '') + '>' + esc(o.label) + '</option>'; }).join('') + '</select>' : '') +
      '<div class="secT"' + (ls ? ' style="margin-top:16px"' : '') + '>谁先开口</div><div class="radio">' + fb.map(function (x) { return '<label class="' + (S.first === x[0] ? 'on' : '') + '"><input type="radio" name="ctfb" ' + (S.first === x[0] ? 'checked' : '') + ' onchange="ChatTest.setFirst(\'' + x[0] + '\')"> ' + x[1] + '</label>'; }).join('') + '</div>' +
      (S.first === 'pick' ? '<select style="margin-top:8px" onchange="ChatTest.setPick(this.value)">' + ai.map(function (c) { return '<option value="' + esc(c.key) + '"' + (S.pick === c.key ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('') + '</select>' : '') +
      '<div class="secT" style="margin-top:16px">对话模型（与 App 一致）</div><div class="lock">🔒 ' + esc(cfg.modelVersion || cfg.globalModel) + '</div><div class="lock" style="margin-top:6px">🔒 ' + esc(cfg.replyStrategy) + ' · temperature 0.7</div>' +
      (cfg.canTranslate ? '<label class="row" style="margin-top:14px;font-size:13px;cursor:pointer;gap:8px"><input type="checkbox" ' + (document.body.classList.contains('notr') ? '' : 'checked') + ' onchange="document.body.classList.toggle(\'notr\',!this.checked)" style="accent-color:var(--blue)"> 显示中文对照</label>' : '') +
      '<div class="row" style="margin-top:14px"><button class="btn pri" style="flex:1" id="ctStart" onclick="ChatTest.start()">▶ 开始新对话</button><button class="btn" id="ctReset" onclick="ChatTest.reset()">清空</button></div>' +
      '<div class="hint" style="margin-top:10px">' + (cfg.hint || '与 App 相同：同一 systemPrompt 拼装、最近 20 条上下文、时间感知、名字前缀清洗、endpoint 降级。未模拟：贴纸、50 条摘要、@ 定向回复。') + '</div></div>';
    syncBusy();
  }
  function syncBusy() { var a = q('#ctStart'), b = q('#ctReset'), s = q('#ctSend'); if (a) a.disabled = S.running; if (b) b.disabled = S.running; if (s) s.disabled = S.running; }
  function setFirst(v) { if (S.running) return; S.first = v; renderLeft(); }
  function setPick(v) { S.pick = v; }
  function changeLang(l) { if (S.running) return; if (cfg.onLangChange) cfg.onLangChange(l); }

  // ---------- 中栏：消息 ----------
  function renderChat() {
    var b = q('#chatb'); if (!b) return;
    var h = '<div class="sys">' + esc(cfg.sysNote || ('模拟环境 · ' + cfg.langLabel + ' · 与 App 相同的模型与 prompt 拼装')) + '</div>';
    S.msgs.forEach(function (m, i) {
      h += '<div class="msg ' + (m.isUser ? 'me' : '') + (S.sel === i ? ' sel' : '') + (m.error ? ' err' : '') + '">' + cfg.avatar(m.key, m.name, 34) + '<div class="bx"><div class="who">' + esc(m.name) + '</div>' +
        '<div class="bub" ' + (m.isUser ? '' : 'onclick="ChatTest.pick(' + i + ')"') + '>' + esc(m.text) + '</div>' + (m.zh ? '<div class="tr">' + esc(m.zh) + '</div>' : '') + '</div></div>';
    });
    b.innerHTML = h; b.scrollTop = b.scrollHeight;
    var t = q('#typing'); if (t) t.textContent = S.typing;
  }
  function changed() { if (cfg.onChange) cfg.onChange(S.msgs.map(strip)); }
  function strip(m) { var o = { name: m.name, key: m.key, text: m.text, isUser: m.isUser, createdAt: m.createdAt, zh: m.zh || '' }; if (m.meta) o.meta = { model: m.meta.model, ms: m.meta.ms, usage: m.meta.usage }; if (m.error) o.error = true; return o; }
  function reset() { if (S.running) return; S.msgs = []; S.sel = -1; renderChat(); renderInsp(); changed(); }

  async function aiSay(c, first, replaceIdx) {
    S.typing = c.name + ' 正在输入…'; renderChat();
    var hist = (replaceIdx !== undefined ? S.msgs.slice(0, replaceIdx) : S.msgs).filter(function (m) { return !m.error; });
    var msg;
    try {
      var r = await api('chat', { lang: cfg.lang, character: c, history: hist.map(function (m) { return { name: m.name, text: m.text, createdAt: m.createdAt }; }), first: !!first,
        modelVersion: cfg.modelVersion || '', tz: Intl.DateTimeFormat().resolvedOptions().timeZone });
      msg = { name: c.name, key: c.key, text: r.text, isUser: false, createdAt: Date.now(), meta: r, zh: '' };
    } catch (e) { msg = { name: c.name, key: c.key, text: '调用失败：' + e.message, isUser: false, createdAt: Date.now(), error: true }; }
    S.typing = '';
    if (replaceIdx !== undefined) S.msgs[replaceIdx] = msg; else S.msgs.push(msg);
    renderChat(); changed();
    if (!msg.error && cfg.canTranslate) translateMsg(msg);
    return msg;
  }
  async function translateMsg(msg) {
    try { var r = await api('translate', { lang: cfg.lang, text: msg.text }); msg.zh = r.text; renderChat(); changed(); } catch (e) {}
  }
  function shuffle(a) { a = a.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
  async function start() {
    if (S.running) return;
    var ai = cfg.chars; if (!ai.length) return;
    S.msgs = []; S.sel = -1; renderChat(); renderInsp(); changed();
    if (S.first === 'me') { toast('请以玩家身份先发言'); var inp = q('#chatIn'); if (inp) inp.focus(); return; }
    var c = S.first === 'pick' ? (ai.filter(function (x) { return x.key === S.pick; })[0] || ai[0]) : S.first === 'app' ? ai[0] : ai[Math.floor(Math.random() * ai.length)];
    S.running = true; syncBusy();
    try { await aiSay(c, true); } finally { S.running = false; syncBusy(); renderInsp(); }
  }
  /// 发言顺序：逐行对照 App ChatReplyStrategies.swift
  async function send() {
    var inp = q('#chatIn'); if (!inp) return;
    var text = inp.value.trim(); if (!text || S.running) return;
    var u = cfg.user, ai = cfg.chars, strat = cfg.replyStrategy || 'defaultChain';
    var me = { name: u.name, key: u.key, text: text, isUser: true, createdAt: Date.now(), zh: '' };
    S.msgs.push(me); inp.value = ''; renderChat(); changed();
    if (cfg.canTranslate) translateMsg(me);
    S.running = true; syncBusy();
    try {
      if (strat === 'roundRobin') {
        var rr = shuffle(ai);
        for (var i = 0; i < rr.length; i++) { var m = await aiSay(rr[i]); if (m.error) break; }
      } else if (strat === 'randomOne') {
        var pick = ai[0]; var hit = ai.filter(function (x) { return text.indexOf(x.name) >= 0; })[0]; if (hit) pick = hit;
        await aiSay(pick);
      } else {
        var ordered = shuffle(ai); var named = ordered.filter(function (x) { return text.indexOf(x.name) >= 0; })[0];
        if (named) ordered = [named].concat(ordered.filter(function (x) { return x !== named; }));
        var idx = 0, round = 1;
        while (round <= 3) { var mm = await aiSay(ordered[idx]); if (mm.error) break; if (round < 3 && Math.random() < 0.5) { idx = (idx + 1) % ordered.length; round++; } else break; }
      }
    } finally { S.running = false; syncBusy(); renderInsp(); }
  }

  // ---------- 右栏：消息详情 ----------
  function pick(i) {
    S.sel = i; renderChat(); renderInsp();
  }
  function renderInsp() {
    var e = q('#insp'); if (!e) return;
    var i = S.sel, m = i >= 0 ? S.msgs[i] : null;
    if (!m) { e.className = 'mut'; e.innerHTML = '尚未选择消息'; return; }
    e.className = '';
    if (!m.meta || !m.meta.request) {
      e.innerHTML = '<dl class="kv"><dt>角色</dt><dd>' + esc(m.name) + '</dd><dt>原文</dt><dd>' + esc(m.text) + '</dd>' + (m.zh ? '<dt>中文对照</dt><dd>' + esc(m.zh) + '</dd>' : '') + (m.meta ? '<dt>模型</dt><dd>' + esc(m.meta.model) + '</dd>' : '') + '</dl><div class="hint">历史记录不含完整 prompt</div>';
      return;
    }
    var u = m.meta.usage || {};
    e.innerHTML = '<dl class="kv"><dt>角色</dt><dd>' + esc(m.name) + '</dd><dt>原文</dt><dd>' + esc(m.text) + '</dd>' + (m.zh ? '<dt>中文对照</dt><dd>' + esc(m.zh) + '</dd>' : '') +
      '<dt>模型</dt><dd>' + esc(m.meta.model) + (m.meta.fellBack ? '（已降级）' : '') + '</dd><dt>来源</dt><dd>' + esc(m.meta.modelSource) + '</dd><dt>耗时</dt><dd>' + m.meta.ms + ' ms · tokens ' + (u.prompt_tokens || '-') + ' / ' + (u.completion_tokens || '-') + '</dd>' +
      (m.meta.raw !== m.text ? '<dt>原始输出</dt><dd>' + esc(m.meta.raw) + '</dd>' : '') + '</dl>' +
      '<button class="btn sm" style="margin-top:12px;width:100%" onclick="ChatTest.showRequest(' + i + ')">查看实际发送的 messages[]</button>' +
      '<button class="btn sm ghost" style="margin-top:4px;width:100%" onclick="ChatTest.retry(' + i + ')" ' + (S.running ? 'disabled' : '') + '>↻ 同上下文重试</button>';
  }
  function showRequest(i) {
    var m = S.msgs[i];
    cfg.modal('<div class="mh"><h2>实际发送的请求 · ' + esc(m.name) + '</h2><p>model=' + esc(m.meta.model) + ' · temperature=' + m.meta.temperature + ' · 与 App AIService 请求体一致</p></div><div class="mb"><pre class="code">' + esc(JSON.stringify(m.meta.request, null, 2)) + '</pre></div><div class="mf"><button class="btn" onclick="ChatTest.copyRequest(' + i + ')">复制</button><button class="btn pri" onclick="ChatTest.closeModal()">关闭</button></div>', true);
  }
  function copyRequest(i) { try { navigator.clipboard.writeText(JSON.stringify(S.msgs[i].meta.request, null, 2)); toast('已复制'); } catch (e) {} }
  async function retry(i) {
    if (S.running) return; var m = S.msgs[i]; var c = cfg.chars.filter(function (x) { return x.key === m.key; })[0]; if (!c) return;
    S.running = true; syncBusy();
    try { var first = !S.msgs.slice(0, i).some(function (x) { return !x.error; }); await aiSay(c, first, i); S.msgs = S.msgs.slice(0, i + 1); changed(); S.sel = i; } finally { S.running = false; syncBusy(); renderChat(); renderInsp(); }
  }
  function renderExtra() { var x = q('#ctExtra'); if (x) x.innerHTML = cfg.extraRight ? cfg.extraRight() : ''; }
  function refreshExtra() { renderExtra(); }

  return {
    init: init, setFirst: setFirst, setPick: setPick, changeLang: changeLang, start: start, send: send, reset: reset, pick: pick,
    showRequest: showRequest, copyRequest: copyRequest, retry: retry, closeModal: function () { cfg.closeModal(); }, refreshExtra: refreshExtra,
    isRunning: function () { return !!(S && S.running); }, hasAIMsg: function () { return !!(S && S.msgs.some(function (m) { return !m.isUser && !m.error; })); },
  };
})();