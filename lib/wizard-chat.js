'use strict';

// 模拟群聊的 prompt 拼装：逐行对照 App 的 ChatReplyStrategies.swift / Story.swift / AIService.swift 移植，
// 保证「工作室里测出来的」= 「App 里聊出来的」。修改 App 侧逻辑时必须同步本文件。
//
// 未移植（测试环境不触发或不影响首轮体验）：贴纸装饰器、50 条剧情摘要、@/引用定向回复、Playbook stage 提示（向导 v1 不生成 Playbook）。

const RECENT_WINDOW = 20; // PromptBudget.recentWindow
// Swift: noiseSet 含 "OK"，但比较的是 lowercased()，所以 "OK" 实际永远不会命中——按原样保留以保持一致
const NOISE = new Set(['嗯', '哦', '好', '哈哈', 'OK', '收到', '行', 'yes', 'no']);

const graphemes = s => Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s)).length;

/// buildContextMessages：取最近 20 条，再过滤 ≤2 字的无信息短语
function buildContext(messages) {
  return messages.slice(-RECENT_WINDOW).filter(m => {
    const t = String(m.text || '').trim();
    return !(graphemes(t) <= 2 && NOISE.has(t.toLowerCase()));
  });
}

function safeTz(tz, fallback) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz; } catch (e) { return fallback; }
}

/// message.createdAt.formatted(date: .numeric, time: .shortened)
function fmtNumeric(date, intl, tz) {
  return new Intl.DateTimeFormat(intl, { year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: tz }).format(date);
}
/// DateFormatter dateStyle=.medium, timeStyle=.short
function fmtMedium(date, intl, tz) {
  return new Intl.DateTimeFormat(intl, { dateStyle: 'medium', timeStyle: 'short', timeZone: tz }).format(date);
}

/// convertMessagesToAIMessages（文本消息分支）
function toAIMessages(messages, currentRole, intl, tz) {
  return messages.map(m => {
    const d = fmtNumeric(new Date(m.createdAt || Date.now()), intl, tz);
    return { role: m.name !== currentRole ? 'user' : 'assistant', content: '（' + d + '）' + m.name + '说：' + m.text };
  });
}

/// StoryCharacter.generateSystemPrompt(stage:)：systemPrompt + 空行 + storylinePrompt（无 Playbook 时为空）
function systemPromptOf(character, storylinePrompt) {
  return String(character.systemPrompt || '') + '\n\n' + String(storylinePrompt || '');
}

/// 组装一次发言请求的完整 messages[]（= AIService 实际发送的 body.messages）
/// first=true 对应 replyFirstMessage：不做上下文裁剪/去噪
function buildRequest({ character, history, first, intl, tz, now }) {
  const ctx = first ? history : buildContext(history);
  const msgs = toAIMessages(ctx, character.name, intl, tz);
  if (character.isTimeSensitive !== false) {
    msgs.unshift({ role: 'system', content: '当前时间：' + fmtMedium(now || new Date(), intl, tz) });
  }
  msgs.unshift({ role: 'system', content: systemPromptOf(character) });
  return msgs;
}

/// removePrefix(from:with:)
function removePrefix(reply, name) {
  let s = String(reply);
  const i = s.indexOf('说：');
  if (i >= 0) s = s.slice(i + 2);
  if (s.startsWith('（')) {
    const j = s.indexOf('）');
    if (j >= 0) s = s.slice(j + 1);
  }
  const np = name + '：';
  if (s.startsWith(np)) s = s.slice(np.length);
  return s.trim();
}

module.exports = { buildContext, buildRequest, removePrefix, systemPromptOf, toAIMessages, fmtNumeric, fmtMedium, safeTz, RECENT_WINDOW };
