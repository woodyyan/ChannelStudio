'use strict';

// AI 创建频道（向导）专用配置。独立于 lib/config.js，未配置时只影响向导，不影响现有功能。
// 两类模型：
//   1) 创作模型（文本 + 图像）：Agnes AI（OpenAI 兼容，https://www.agnes-ai.com/zh-Hans/docs/overview）
//   2) 对话模型：火山方舟，与 App AIService 同 endpoint、同 temperature；模型 ID 由 CHAT_MODEL 配置
const ARK_BASE = 'https://ark.cn-beijing.volces.com/api/v3';
const AGNES_BASE = 'https://apihub.agnes-ai.com/v1';
const DEFAULT_CHAT_MODEL = 'deepseek-v4-1-flash-economy-261214';

function env(name, fallback) {
  const v = process.env[name];
  return v === undefined || String(v).trim() === '' ? fallback : String(v).trim();
}
function need(name, value) {
  if (!value) throw Object.assign(new Error('AI 向导缺少环境变量 ' + name + '，请在 Vercel → Environment Variables 配置'), { status: 500 });
  return value;
}
const trimBase = s => String(s || '').replace(/\/+$/, '');
const AGNES_RATIOS = ['1:1', '3:4', '4:3', '16:9', '9:16', '2:3', '3:2', '21:9'];
function ratioEnv(name, fallback) {
  const v = env(name, fallback);
  if (!AGNES_RATIOS.includes(v)) throw Object.assign(new Error(name + ' 只能是 ' + AGNES_RATIOS.join(' / ')), { status: 500 });
  return v;
}

const wcfg = {
  // ---- 对话模型（火山方舟 = App AIService）----
  get chatBase() { return trimBase(env('ARK_API_BASE', ARK_BASE)); },
  get chatKey() { return need('ARK_API_KEY', env('ARK_API_KEY', '')); },
  get chatModel() { return env('CHAT_MODEL', DEFAULT_CHAT_MODEL); },
  get chatModelSource() { return process.env.CHAT_MODEL ? 'Vercel 环境变量 CHAT_MODEL' : '代码默认值（未配置 CHAT_MODEL）'; },
  chatTemperature: 0.7, // 与 AIService.swift 一致

  // ---- 创作模型（Agnes AI）----
  get agnesBase() { return trimBase(env('AGNES_API_BASE', AGNES_BASE)); },
  get agnesKey() { return need('AGNES_API_KEY', env('AGNES_API_KEY', '')); },
  get textModel() { return env('AGNES_TEXT_MODEL', 'agnes-3.0-flash'); },
  get textMaxTokens() { return Number(env('AGNES_TEXT_MAX_TOKENS', 8000)) || 8000; },
  get imageModel() { return env('AGNES_IMAGE_MODEL', 'agnes-image-2.1-flash'); },
  // Agnes 档位式尺寸：size=1K/2K/3K/4K + ratio。21:9@1K = 1568×672，1:1@1K = 1024×1024，
  // 都不小于上传规格（海报 1200×480、头像 400×400），浏览器端再裁切压缩；档位越高返回体越大（Vercel 响应上限 4.5MB）
  get imageSize() { return env('AGNES_IMAGE_SIZE', '1K'); },
  get posterRatio() { return ratioEnv('AGNES_POSTER_RATIO', '21:9'); },
  get avatarRatio() { return ratioEnv('AGNES_AVATAR_RATIO', '1:1'); },

  get timezone() { return env('WIZARD_TIMEZONE', 'Asia/Shanghai'); },

  /// 给前端展示用：只回模型名与是否已配置，不回任何密钥
  publicInfo() {
    return {
      creativeModel: this.textModel,
      imageModel: this.imageModel,
      chatModel: this.chatModel,
      chatModelSource: this.chatModelSource,
      configured: { chat: !!process.env.ARK_API_KEY, creative: !!process.env.AGNES_API_KEY, image: !!process.env.AGNES_API_KEY },
    };
  },
};

// 语言元数据：模板 id 后缀与现有「每语言独立模板」约定一致
const LANGS = {
  'zh-Hans': { sfx: '', label: '简体中文', short: '中简', native: '简体中文', intl: 'zh-CN', backTranslate: false },
  'zh-Hant': { sfx: '_hant', label: '繁體中文', short: '中繁', native: '繁體中文', intl: 'zh-TW', backTranslate: false },
  'en-US': { sfx: '_en', label: 'English', short: '英文', native: 'English (US)', intl: 'en-US', backTranslate: true },
  'ja-JP': { sfx: '_ja', label: '日本語', short: '日语', native: '日本語', intl: 'ja-JP', backTranslate: true },
  'ko-KR': { sfx: '_ko', label: '한국어', short: '韩语', native: '한국어', intl: 'ko-KR', backTranslate: true },
};
const MASTER = 'zh-Hans';

module.exports = { wcfg, LANGS, MASTER, ARK_BASE, AGNES_BASE, DEFAULT_CHAT_MODEL };
