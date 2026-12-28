'use strict';
/* 编辑器字段 AI 助手：基于当前值修改 / 润色 / 重生成，先预览后采用。只调用 /api/wizard 的只读动作 assistField / assistImage / backTranslate。 */
(function () {
  var LOCALE_NATIVE = { 'zh-Hans': '简体中文', 'zh-Hant': '繁體中文', 'en-US': 'English (US)', 'ja-JP': '日本語', 'ko-KR': '한국어' };
  var FIELDS = {
    title: { label: '剧本名字', chips: ['更有悬念', '更简短', '更有画面感', '更口语'] },
    intro: { label: '频道介绍', chips: ['更吸引人', '更简短', '增加开场钩子', '更口语'] },
    tags: { label: '标签', chips: ['更贴合题材', '增加 1 个情绪标签', '换一组标签'] },
    charName: { label: '角色名字', chips: ['更有特色', '更符合设定', '更好记'] },
    charIntro: { label: '角色介绍', chips: ['更生动', '更简短', '突出性格'] },
    charSystemPrompt: { label: '角色 systemPrompt', chips: ['称呼与语气', '回复长度限制', '加口头禅', '禁止出戏 / 不承认是 AI', '对玩家的态度', '禁止事项'] },
  };
  var AI = null;
  function esc(s) { return String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]); }); }
  function el(id) { return document.getElementById(id); }
  function W(action, payload) { return api('/api/wizard', { body: Object.assign({ action: action }, payload || {}) }); }
  function isChinese(l) { return l === 'zh-Hans' || l === 'zh-Hant'; }

  function contextOf(charIdx) {
    var t = collectTemplate();
    var ctx = { title: t.title || '', intro: t.intro || '', tags: t.tags || [],
      characters: (t.characters || []).map(function (c) { return { key: c.key, name: c.name, intro: c.intro, systemPrompt: c.systemPrompt }; }) };
    var ch = (charIdx !== undefined && charIdx !== null) ? (t.characters || [])[charIdx] : null;
    return { tpl: t, ctx: ctx, ch: ch };
  }
  function fieldState(field, charIdx) {
    var t = collectTemplate(), ch = charIdx !== undefined && charIdx !== null ? (t.characters || [])[charIdx] : null;
    if (field === 'title') return { current: t.title || '', charName: '' };
    if (field === 'intro') return { current: t.intro || '', charName: '' };
    if (field === 'tags') return { current: t.tags || [], charName: '' };
    if (field === 'charName') return { current: (ch && ch.name) || '', charName: (ch && ch.name) || '' };
    if (field === 'charIntro') return { current: (ch && ch.intro) || '', charName: (ch && ch.name) || '' };
    if (field === 'charSystemPrompt') return { current: (ch && ch.systemPrompt) || '', charName: (ch && ch.name) || '' };
    return null;
  }

  // ---------- 打开：字段 AI 弹窗 ----------
  window.openAiField = function (field, charIdx) {
    var locale = val('f_locale') || 'zh-Hans';
    var st = fieldState(field, charIdx);
    AI = { kind: 'field', field: field, charIdx: charIdx, locale: locale, native: LOCALE_NATIVE[locale] || locale,
      current: st.current, charName: st.charName, instruction: '', mode: '', result: null, loading: false, error: '', zh: '', zhLoading: false, zhDone: false, zhKey: '' };
    renderAi();
    el('aiMask').classList.add('on');
    if (!isChinese(locale)) loadZh();
  };
  function curText(v) { return Array.isArray(v) ? v.join('、') : (v || ''); }
  function zhKeyOf(s) { return s; }
  function loadZh() {
    var text = curText(AI.current);
    if (!text.trim() || isChinese(AI.locale)) return;
    if (AI.zhKey === 'cur:' + text) return;
    AI.zhLoading = true; AI.zh = ''; renderAi();
    W('backTranslate', { lang: AI.locale, unit: { kind: 'story', data: { text: text } } }).then(function (r) {
      if (!AI) return;
      AI.zh = (r.data && r.data.text) || ''; AI.zhKey = 'cur:' + text; AI.zhLoading = false; renderAi();
    }).catch(function (e) { if (AI) { AI.zhLoading = false; renderAi(); } });
  }

  // ---------- 渲染 ----------
  function renderAi() {
    var box = el('aiModal'); if (!box || !AI) return;
    var f = AI.kind === 'field' ? FIELDS[AI.field] : null;
    var title = AI.kind === 'field' ? (f.label + (AI.charName ? ' · ' + AI.charName : '')) : (AI.kind === 'poster' ? '封面图' : '角色头像' + (AI.charName ? ' · ' + AI.charName : ''));
    var h = '<div class="mh"><h2>✦ AI 修改 · ' + esc(title) + '</h2><p>基于当前内容修改：' + esc(AI.native) + (AI.kind === 'field' ? ' · 非中文会附中文对照' : '') + '</p></div><div class="mb">';
    if (AI.kind === 'field') {
      h += '<div class="f"><label>当前内容</label><div class="ai-cur">' + esc(curText(AI.current)) + '</div>' +
        (isChinese(AI.locale) ? '' : '<div class="ai-zh" style="border-style:solid;border-color:#E5E7EB;background:#fff">' + (AI.zh ? esc(AI.zh) : (AI.zhLoading ? '翻译中…' : '（中文对照暂不可用）')) + '</div>') + '</div>';
    }
    h += '<div class="f"><label>你的要求 <span class="hint">用中文写，可留空</span></label><textarea id="aiIns" style="min-height:70px" placeholder="' + esc(AI.kind === 'field' ? '例：加上「不主动透露真实身份」的约束，并限制每次回复不超过 30 字' : '例：黄昏的沙漠，师徒四人走在沙丘上，远处有座城') + '" oninput="window._aiIns(this.value)">' + esc(AI.instruction) + '</textarea>' +
      '<div class="ai-chips">' + (f ? f.chips : (AI.kind === 'poster' ? ['更有电影感', '黄昏光线', '更有神秘感'] : ['更精致', '表情更生动', '更符合角色'])).map(function (c) { return '<span class="ai-chip" onclick="window._aiChip(\'' + esc(c).replace(/'/g, '') + '\')">+ ' + esc(c) + '</span>'; }).join('') + '</div></div>';
    if (AI.kind === 'field') {
      h += '<div class="row" style="flex-wrap:wrap;gap:8px;margin-top:6px">' +
        '<button class="btn pri sm" id="aiGoInstruct" onclick="window._aiRun(\'instruct\')" ' + (AI.loading || !AI.instruction.trim() ? 'disabled' : '') + '>按我的要求修改</button>' +
        '<button class="btn sm" onclick="window._aiRun(\'polish\')" ' + (AI.loading ? 'disabled' : '') + '>润色重写</button>' +
        '<button class="btn sm" onclick="window._aiRun(\'regen\')" ' + (AI.loading ? 'disabled' : '') + '>重新生成</button>' +
        (AI.loading ? '<span class="hint" style="margin-left:4px"><span class="spin"></span> AI 生成中…</span>' : '') + '</div>' +
        '<div class="hint" style="margin-top:6px">「按我的要求修改」只改你提到的部分，其余不动；「润色重写」保留原意换表达；「重新生成」基于频道设定重写。</div>';
    } else {
      h += '<div class="row" style="margin-top:6px"><button class="btn pri sm" onclick="window._aiRun(\'\')" ' + (AI.loading ? 'disabled' : '') + '>' + (AI.result ? '再生成一张' : '✦ 生成图片') + '</button>' +
        (AI.loading ? '<span class="hint" style="margin-left:4px"><span class="spin"></span> 正在写提示词并生成图片（约 10–40 秒）…</span>' : '') + '</div>';
    }
    if (AI.error) h += '<div class="ai-err">✕ ' + esc(AI.error) + '</div>';
    if (AI.result) {
      h += '<div class="ai-res"><div class="t">' + (AI.kind === 'field' ? '修改结果' : '生成结果') + '</div>';
      if (AI.kind === 'field') {
        var nv = curText(AI.result.value);
        h += '<div class="ai-new">' + esc(nv) + '</div>';
        if (!isChinese(AI.locale)) h += '<div class="ai-zh">' + (AI.zhNew ? esc(AI.zhNew) : (AI.zhNewLoading ? '翻译中…' : '')) + '</div>';
        if (AI.result.change) h += '<div class="ai-change">改动说明：' + esc(AI.result.change) + '</div>';
        if (AI.result.warning) h += '<div class="ai-err">语言检查提醒：' + esc(AI.result.warning) + '（可再生成一次）</div>';
      } else {
        h += '<img class="ai-imgnew" src="' + esc(AI.result.image.dataUrl || AI.result.image.url) + '" alt=""><div class="ai-change">提示词：' + esc(AI.result.prompt) + '</div>';
      }
      h += '</div>';
    }
    h += '</div><div class="mf">' +
      (AI.result ? '<button class="btn sm" onclick="window._aiAgain()" ' + (AI.loading ? 'disabled' : '') + '>↻ 再生成一次</button>' : '') +
      '<div class="sp"></div><button class="btn" onclick="closeAi()" ' + (AI.loading ? 'disabled' : '') + '>取消</button>' +
      (AI.result ? '<button class="btn pri" id="aiAdopt" onclick="window._aiAdopt()" ' + (AI.loading ? 'disabled' : '') + '>' + (AI.kind === 'field' ? '采用' : '采用并上传') + '</button>' : '') + '</div>';
    box.innerHTML = h;
  }
  window._aiIns = function (v) { if (!AI) return; AI.instruction = v; var b = el('aiGoInstruct'); if (b) b.disabled = AI.loading || !v.trim(); };
  window._aiChip = function (c) { if (!AI) return; var ta = el('aiIns'); if (!ta) return; var v = ta.value.trim(); AI.instruction = v ? v + (AI.field === 'charSystemPrompt' ? '；' : '，') + c : c; ta.value = AI.instruction; ta.focus(); var b = el('aiGoInstruct'); if (b) b.disabled = AI.loading || !AI.instruction.trim(); };
  window.closeAi = function () { AI = null; el('aiMask').classList.remove('on'); };

  // ---------- 字段：运行 ----------
  window._aiRun = function (mode) {
    if (!AI || AI.loading) return;
    if (AI.kind !== 'field') { runImage(); return; }
    if (mode === 'instruct' && !AI.instruction.trim()) { toast('请先写修改要求'); return; }
    var cs = contextOf(AI.charIdx);
    AI.loading = true; AI.error = ''; AI.result = null; AI.zhNew = ''; AI.zhNewDone = false; renderAi();
    W('assistField', { field: AI.field, locale: AI.locale, current: AI.current, instruction: AI.instruction, mode: mode, charName: AI.charName, context: cs.ctx })
      .then(function (r) {
        if (!AI) return;
        AI.loading = false; AI.result = r; AI.mode = mode; renderAi();
        if (!isChinese(AI.locale)) {
          AI.zhNewLoading = true; renderAi();
          W('backTranslate', { lang: AI.locale, unit: { kind: 'story', data: { text: curText(r.value) } } }).then(function (b) {
            if (!AI) return; AI.zhNew = (b.data && b.data.text) || ''; AI.zhNewLoading = false; renderAi();
          }).catch(function () { if (AI) { AI.zhNewLoading = false; renderAi(); } });
        }
      })
      .catch(function (e) { if (!AI) return; AI.loading = false; AI.error = e.message || String(e); renderAi(); });
  };
  window._aiAgain = function () { if (!AI || AI.loading) return; window._aiRun(AI.mode || 'polish'); };

  // ---------- 采用 ----------
  window._aiAdopt = function () {
    if (!AI || !AI.result || AI.loading) return;
    if (AI.kind !== 'field') { adoptImage(); return; }
    var v = AI.result.value, f = AI.field;
    if (f === 'title') { el('f_title').value = curText(v); }
    else if (f === 'intro') { el('f_intro').value = curText(v); }
    else if (f === 'tags') { setChips('#tagchips', Array.isArray(v) ? v : []); }
    else {
      var card = document.querySelectorAll('#charList .charcard')[AI.charIdx]; if (!card) { toast('找不到角色'); return; }
      if (f === 'charName') { card.querySelector('.c-name').value = curText(v); if (typeof renderCharTabs === 'function') { S.activeChar = AI.charIdx; renderCharTabs(); } }
      else if (f === 'charIntro') { card.querySelector('.c-intro').value = curText(v); }
      else if (f === 'charSystemPrompt') { card.querySelector('.c-prompt').value = curText(v); }
    }
    if (typeof localValidate === 'function') localValidate();
    toast('已填入编辑器，记得点「保存模板」');
    closeAi();
  };

  // ---------- 图片：打开 / 运行 / 采用 ----------
  window.openAiImage = function (btn) {
    var f = btn.closest('.imgfield'); if (!f) return;
    var kind = f.dataset.kind, card = btn.closest('.charcard');
    var idx = card ? Array.prototype.indexOf.call(document.querySelectorAll('#charList .charcard'), card) : null;
    var t = collectTemplate();
    var ch = idx !== null ? (t.characters || [])[idx] : null;
    var locale = val('f_locale') || 'zh-Hans';
    AI = { kind: kind, imgField: f, charIdx: idx, charName: ch ? ch.name : '', locale: locale, native: LOCALE_NATIVE[locale] || locale,
      instruction: '', result: null, loading: false, error: '' };
    renderAi(); el('aiMask').classList.add('on');
  };
  function runImage() {
    var cs = contextOf(AI.charIdx);
    var art = (typeof val === 'function' && el('aiArtStyle')) ? '' : '';
    AI.loading = true; AI.error = ''; AI.result = null; renderAi();
    W('assistImage', { kind: AI.kind, locale: AI.locale, instruction: AI.instruction, artStyle: '国风插画', charKey: cs.ch ? cs.ch.key : '', context: cs.ctx })
      .then(function (r) { if (!AI) return; AI.loading = false; AI.result = r; renderAi(); })
      .catch(function (e) { if (!AI) return; AI.loading = false; AI.error = e.message || String(e); renderAi(); });
  }
  // 裁切压缩到上传规格（与向导同一规则：cover 裁切 → JPEG 逐步降质 ≤ 上限）
  function loadImg(src) { return new Promise(function (res, rej) { var i = new Image(); if (!/^data:/.test(src)) i.crossOrigin = 'anonymous'; i.onload = function () { res(i); }; i.onerror = function () { rej(new Error('图片加载失败')); }; i.src = src; }); }
  async function fitToSpec(src, kind) {
    var sp = specOf(kind), img = await loadImg(src);
    var cv = document.createElement('canvas'); cv.width = sp.width; cv.height = sp.height;
    var ctx = cv.getContext('2d'), s = Math.max(sp.width / img.width, sp.height / img.height), w = img.width * s, h = img.height * s;
    ctx.drawImage(img, (sp.width - w) / 2, (sp.height - h) / 2, w, h);
    for (var q = 0.9; q >= 0.4; q -= 0.1) {
      var blob = await new Promise(function (r) { cv.toBlob(r, 'image/jpeg', q); });
      if (blob && blob.size <= sp.maxBytes) return blob;
    }
    throw new Error('压缩后仍超过 ' + Math.round(sp.maxBytes / 1024) + 'KB');
  }
  async function adoptImage() {
    var f = AI.imgField, kind = AI.kind; var btn = el('aiAdopt'); if (btn) { btn.disabled = true; btn.textContent = '上传中…'; }
    try {
      var src = AI.result.image.dataUrl || AI.result.image.url;
      var blob = await fitToSpec(src, kind);
      var sig = await api('/api/upload-sign', { body: { kind: kind, channel: channelName(), contentType: 'image/jpeg', size: blob.size } });
      var r = await fetch(sig.uploadUrl, { method: 'PUT', headers: sig.headers, body: blob });
      if (!r.ok) throw new Error('COS 上传失败 HTTP ' + r.status);
      var input = f.querySelector('.urlinput');
      input.value = sig.publicUrl; f.dataset.lastUrl = '';
      showPreview(f, sig.publicUrl, 'AI 生成 · ' + sig.key.split('/').pop());
      upState(f, 'ok', '<span class="sp"><b>AI 生成并上传成功 · URL 已自动填入</b><br><span class="mono">' + esc(sig.key) + '</span></span><span class="pill p-green">R7 ✓</span>');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      if (typeof localValidate === 'function') localValidate();
      toast('已填入编辑器，记得点「保存模板」'); closeAi();
    } catch (e) {
      if (AI) { AI.error = '上传失败：' + (e.message || e); AI.loading = false; }
      renderAi(); if (btn) { btn.disabled = false; btn.textContent = '采用并上传'; }
    }
  }
  // 点遮罩关闭
  document.addEventListener('click', function (e) { if (e.target && e.target.id === 'aiMask' && AI && !AI.loading) closeAi(); });
})();
