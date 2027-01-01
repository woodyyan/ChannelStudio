'use strict';

// 所有密钥只在服务端环境变量里读取，永不进入前端或仓库。
function need(name) {
  const v = process.env[name];
  if (!v) throw new Error('缺少环境变量 ' + name + '，请在 Vercel Project Settings → Environment Variables 中配置');
  return v;
}

function optional(name, fallback) {
  return process.env[name] || fallback;
}

function privateKey() {
  // 支持在 Vercel 里粘贴带 \n 转义的单行 PEM
  return need('CK_PRIVATE_KEY_PEM').replace(/\\n/g, '\n');
}

function members() {
  let raw = need('STUDIO_MEMBERS');
  let list;
  try { list = JSON.parse(raw); } catch (e) { throw new Error('STUDIO_MEMBERS 不是合法 JSON'); }
  if (!Array.isArray(list) || !list.length) throw new Error('STUDIO_MEMBERS 至少要有 1 个成员');
  return list.map(m => ({
    user: String(m.user),
    name: String(m.name || m.user),
    role: m.role === 'publisher' ? 'publisher' : 'creator',
    hash: String(m.hash || ''),
  }));
}

const config = {
  get container() { return need('CK_CONTAINER'); },
  get keyId() { return need('CK_KEY_ID'); },
  // CloudKit S2S key 绑定「容器 + 环境」：Production 环境需要单独注册公钥、单独拿 Key ID。
  // 未配时回落 development，保证旧部署不崩（production 请求会返回 401，verify-env 会报缺项）。
  get keyIdProd() { return optional('CK_KEY_ID_PROD', need('CK_KEY_ID')); },
  get privateKey() { return privateKey(); },
  get ghToken() { return need('GH_TOKEN'); },
  get ghOwner() { return need('GH_OWNER'); },
  get ghRepo() { return need('GH_REPO'); },
  get ghBranch() { return optional('GH_BRANCH', 'main'); },
  get sessionSecret() { return need('SESSION_SECRET'); },
  get confirmSecret() { return need('CONFIRM_SECRET'); },
  get members() { return members(); },
  // ---- 腾讯云 COS（图片直传）----
  get cosSecretId() { return need('COS_SECRET_ID'); },
  get cosSecretKey() { return need('COS_SECRET_KEY'); },
  get cosBucket() { return need('COS_BUCKET'); },
  get cosRegion() { return need('COS_REGION'); },
  get cosKeyPrefix() { return optional('COS_KEY_PREFIX', 'stories'); },
  get cosPublicBaseUrl() { return optional('COS_PUBLIC_BASE_URL', '').trim(); },
  dev: 'development',
  prod: 'production',
  sampleId: 'qiqi_world_reference', // 只读参考样例，禁止保存与写入（与 public/app.js 的 SAMPLE_ID 一致）
  // P1：CD_StoryLocalePack 为频道-语言/地区绑定表（可见性索引），不是译文覆盖层。
  // 顺序即 apply / publish 的 operations 顺序；development 首次写入时动态建 schema。
  recordTypes: ['CD_Story', 'CD_StoryCharacter', 'CD_Playbook', 'CD_EventAgent', 'CD_StoryLocalePack'],
  // 内容语言白名单，与 App LocalizationEnvironment.supportedLocales 一致。
  // 可用 STUDIO_LOCALES 逗号分隔覆盖，新增语言无需改代码（CloudKit schema 不用变）。
  get locales() {
    return optional('STUDIO_LOCALES', 'zh-Hans,zh-Hant,en-US,ja-JP,ko-KR')
      .split(',').map(s => s.trim()).filter(Boolean);
  },
  // 安全开关：先建 CloudKit schema、完成真机验证，再开启生产上新通知。
  get channelAnnouncementsEnabled() { return optional('CHANNEL_ANNOUNCEMENTS_ENABLED', 'false') === 'true'; },
  defaultLocale: 'zh-Hans',
};

module.exports = config;
