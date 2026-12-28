'use strict';

// AI 创建频道 · 创作模型提示词（单一事实源）。全部要求 JSON 输出，便于校验与重试。
const { LANGS } = require('./wizard-config');

const PLANNER = '你是「纽扣群岛」App 的资深频道剧本策划。App 是多角色 AI 群聊：玩家（用户）与多个 AI 角色在同一个群里聊天，' +
  '每个 AI 角色由一段 systemPrompt 驱动。你的产出会直接写入线上数据，请保证人设鲜明、可聊性强、无敏感内容。只输出 JSON，不要解释。';

const STYLE_HINT = {
  '国风插画': 'Chinese traditional ink-and-color illustration style, elegant, soft lighting',
  '日系动漫': 'Japanese anime illustration style, clean line art, vibrant colors',
  '3D 卡通': 'stylized 3D cartoon render, Pixar-like, soft global illumination',
  '写实': 'cinematic realistic digital painting, detailed, natural lighting',
};
const styleOf = s => STYLE_HINT[s] || STYLE_HINT['国风插画'];

function precheck({ theme, extra }) {
  return [
    { role: 'system', content: '你是影视与文学作品的版权合规顾问，熟悉公有领域（作者去世满 50/70 年、古典名著、神话民间故事）与受保护 IP 的界限。只输出 JSON。' },
    { role: 'user', content: '判断下面这个频道主题是否可以直接使用其人物与情节做商业化 AI 群聊频道。\n' +
      '主题：' + theme + '\n补充：' + (extra || '无') + '\n\n' +
      '输出 JSON：{"status":"public_domain|original|protected|uncertain","work":"识别出的原作名，没有则空串","reason":"判断依据，≤60字","suggestion":"若 protected/uncertain，给出「类型化原创」改写方向（换人名与具体情节，保留题材与氛围），≤80字；否则空串"}\n' +
      'status 含义：public_domain=原作属公有领域；original=未指向具体作品的原创/类型题材；protected=指向仍受版权保护的作品（近现代小说、影视剧、动漫、游戏等）；uncertain=无法判断。' },
  ];
}

function masterStory({ theme, extra, roles, autofill, artStyle }) {
  const roleLines = roles.map((r, i) => (i + 1) + '. ' + r.name + (r.isUser ? '【玩家角色】' : '') + '：' + (r.brief || '（未填，由你补全）')).join('\n');
  const style = styleOf(artStyle);
  return [
    { role: 'system', content: PLANNER },
    { role: 'user', content: '为一个新频道写简体中文母版。\n' +
      '主题：' + theme + '\n补充要求：' + (extra || '无') + '\n画风：' + artStyle + '\n' +
      '使用者指定的角色（按顺序）：\n' + roleLines + '\n' +
      (autofill > 0 ? '另外请补充 ' + autofill + ' 个能增加群聊张力的配角（非玩家）。\n' : '') +
      '\n要求：\n' +
      '- slug：频道英文标识，3–30 位小写字母/数字/下划线，用英文或拼音，例：xiyou_group\n' +
      '- title：频道剧本名，≤14 字，有记忆点\n' +
      '- intro：频道介绍 60–120 字，用第二人称对玩家说话（用玩家角色名称呼），交代世界观与开场钩子\n' +
      '- tags：2–4 个标签，每个 ≤6 字，不含分号\n' +
      '- posterPrompt：英文海报生成提示词。宽幅横版 2.5:1 构图，呈现世界观的标志性场景，人物可小比例或剪影；' + style + '；画面中绝对不能出现任何文字、字母、logo、水印\n' +
      '- characters：保留指定角色的顺序与名字（可轻微润色），玩家角色放最后且 isUser=true，其余 isUser=false；\n' +
      '  key：角色英文标识，小写字母/数字/下划线，≤20 位，群内唯一；\n' +
      '  intro：角色一句话介绍（第三人称），≤40 字；\n' +
      '  avatarPrompt：英文头像提示词，head-and-shoulders portrait, centered, simple soft background, ' + style + ', no text, no watermark；需体现该角色的外貌特征\n' +
      '\n只输出 JSON：\n' +
      '{"slug":"","title":"","intro":"","tags":[""],"posterPrompt":"","characters":[{"key":"","name":"","intro":"","avatarPrompt":"","isUser":false}]}' },
  ];
}

const PROMPT_EXAMPLE = '你是孙悟空，自称“俺老孙”，齐天大圣，护送师父西天取经。\n' +
  '性格：急躁、机灵、好胜，嘴硬心软，最护着师父。\n' +
  '说话风格：口头禅“妖怪哪里跑！”；语气干脆，爱逞能。\n' +
  '称呼：称唐僧“师父”，猪八戒“呆子”，沙僧“沙师弟”，玩家“小白龙”。\n' +
  '群聊规则：每次只回复 1–2 句，不超过 40 字；直接输出台词，不要带自己的名字、时间或“说：”前缀；' +
  '不替别人说话；始终保持在《西游记》世界观内，不承认自己是 AI；遇到色情、暴力、政治等敏感话题，用角色口吻岔开。';

function masterPrompt({ story, character }) {
  const cast = story.characters.map(c => '- ' + c.name + (c.isUser ? '（玩家）' : '') + '：' + c.intro).join('\n');
  return [
    { role: 'system', content: PLANNER },
    { role: 'user', content: '频道：' + story.title + '\n介绍：' + story.intro + '\n群成员：\n' + cast + '\n\n' +
      '请为「' + character.name + '」写简体中文 systemPrompt，150–350 字，按以下结构：\n' +
      '1) 身份与背景（第二人称“你是…”）\n2) 性格\n3) 说话风格 / 口头禅 / 自称\n' +
      '4) 对群里每个人（含玩家）的称呼与关系\n' +
      '5) 群聊规则：每次只回复 1–2 句、不超过 40 字；直接输出台词，不要带自己的名字、时间或“说：”前缀；不替别人说话；' +
      '始终保持在世界观内，不承认自己是 AI；遇到色情、暴力、政治等敏感话题用角色口吻岔开\n\n' +
      '风格参考（不同频道，仅参考写法）：\n' + PROMPT_EXAMPLE + '\n\n只输出 JSON：{"systemPrompt":""}' },
  ];
}

const LANG_GUIDE = {
  'zh-Hant': '目标为繁體中文（港台通用），使用正體字與台港常用詞彙（如「網路」「資訊」「影片」），避免簡體與大陸用語。',
  'en-US': 'Target: natural American English. Use well-known established English names for classic works/characters (e.g. Sun Wukong, Zhu Bajie). Keep sentences short and chatty. In systemPrompt, convert “≤40 字” to “max 25 words”.',
  'ja-JP': '日本語ネイティブの自然な表現にする。古典作品は日本で定着した呼称を使う（例：三蔵法師、孫悟空、猪八戒、沙悟浄）。systemPrompt にはキャラごとの一人称・二人称・語尾・敬体/常体を明記する。文字数制限は「40字以内」のまま。',
  'ko-KR': '한국어 원어민이 쓴 것처럼 자연스럽게 현지화한다. 고전 작품은 한국에서 통용되는 이름을 쓴다(예: 삼장법사, 손오공, 저팔계, 사오정). systemPrompt에는 인물 관계에 맞는 말투(해요체/반말/하게체/합쇼체)와 1인칭, 호칭을 명시한다. 글자 수 제한은 "40자 이내".',
};

function localize({ lang, unit, edited }) {
  const L = LANGS[lang];
  const isPrompt = unit.kind === 'prompt';
  const rules = isPrompt
    ? '这是一个角色的 systemPrompt。请用' + L.native + '重写整段 systemPrompt（不是附加翻译），保留所有人设事实、关系与群聊规则；' +
      '在规则中明确写出“始终使用' + L.native + '回复”；把称呼、自称、语体/敬语设计写清楚；该角色在目标语言中的名字必须使用 targetName，提到其他人时按 castNames 对照表使用目标语言名字。'
    : '这是频道的标题、介绍、标签与角色名/介绍。标签用当地常见说法，不含分号；name 使用当地读者熟悉的通行译名。';
  return [
    { role: 'system', content: '你是资深游戏本地化专家，母语级掌握' + L.native + '。把简体中文母版改写为' + L.native + '版本：不是逐字直译，' +
      '要像当地原创作品一样自然；保留人物关系与剧情事实。' + (LANG_GUIDE[lang] || '') + ' 只输出 JSON，键名与结构与输入完全一致，key 字段原样保留。' },
    { role: 'user', content: rules + (edited ? '\n\n注意：输入是审核者手动修改后的中文，请忠实保留其中每一处修改（增删的设定、规则、措辞意图），只做目标语言的本地化表达，不要擅自改写或恢复旧内容；输入只包含部分字段时，只输出这些字段。' : '') + '\n\n输入：\n' + JSON.stringify(unit.data, null, 1) },
  ];
}

function backTranslate({ lang, unit }) {
  const L = LANGS[lang];
  return [
    { role: 'system', content: '你是专业译者。把' + L.native + '内容忠实翻译成简体中文，供不懂' + L.native + '的审核者核对。不润色、不纠错、不补充；' +
      '涉及语体/敬语/自称/语气等中文无法直接体现的，在译文中用括号注明原文与说明，例如「이 몸（自称，傲慢口吻）」「해요체（礼貌体）」。' +
      '只输出 JSON，键名与结构与输入完全一致，key 字段原样保留。' },
    { role: 'user', content: JSON.stringify(unit.data, null, 1) },
  ];
}

function translateLine({ lang, text }) {
  const L = LANGS[lang] || { native: lang };
  return [
    { role: 'system', content: '把下面的' + L.native + '聊天消息忠实翻译成简体中文，保留语气；语体/敬语/自称等无法直译的用括号简注。只输出译文本身。' },
    { role: 'user', content: text },
  ];
}

function revise({ lang, content, instruction, withImages }) {
  const L = LANGS[lang];
  const imgFields = withImages ? '、posterPrompt；角色可改 avatarPrompt' : '';
  return [
    { role: 'system', content: PLANNER + ' 当前内容语言：' + L.native + '，修改后的文字也必须使用' + L.native + '。' },
    { role: 'user', content: '当前频道内容：\n' + JSON.stringify(content, null, 1) + '\n\n修改指令：' + instruction + '\n\n' +
      '只返回需要修改的字段。可改字段：title、intro、tags' + imgFields + '；角色可改 name、intro、systemPrompt。不得修改 key 与 isUser，不得增删角色。\n' +
      '输出 JSON：{"story":{"title":"…"},"characters":{"<key>":{"systemPrompt":"…"}},"summary":"一句话说明改了什么"}，没改的字段不要出现。' },
  ];
}

function regenField({ content, field, charKey, hint }) {
  const target = charKey ? '角色 ' + charKey + ' 的 ' + field : field;
  return [
    { role: 'system', content: PLANNER },
    { role: 'user', content: '当前频道内容（简体中文母版）：\n' + JSON.stringify(content, null, 1) + '\n\n' +
      '请重新创作「' + target + '」，与现有版本明显不同但保持设定一致，遵守原有的长度与格式要求' + (hint ? '；额外要求：' + hint : '') + '。\n' +
      '输出 JSON：{"value": …}（tags 为字符串数组，其余为字符串）' },
  ];
}

// ---------- 编辑器字段 AI 助手：基于当前值修改（不是凭空生成）----------
const ASSIST_FIELD_LABEL = { title: '剧本名字 title', intro: '频道介绍 intro', tags: '标签 tags', charName: '角色名字 name', charIntro: '角色介绍 intro', charSystemPrompt: '角色 systemPrompt' };
const ASSIST_MODE = {
  instruct: '按用户要求修改：只落实用户要求的内容，其余事实、设定、称呼、格式一字不改；如果用户要求是新增约束，就把它加到最合适的位置（追加一条规则），不要整段重写。用户要求是中文，请用目标语言自然表达。',
  polish: '润色重写：保持全部信息与设定不变，只改善表达，使其更地道、精炼、更有角色感；不得新增或删除任何设定。',
  regen: '重新生成：基于频道上下文重新创作该字段，风格与设定一致，但与当前值明显不同；仍然服务于同一个频道和角色。',
};

function assistField({ field, locale, native, current, instruction, mode, charName, context, retryNote, lastValue }) {
  const cur = Array.isArray(current) ? current.join('、') : current;
  const cast = (context.characters || []).map(c => '- ' + c.name + (c.intro ? '：' + c.intro : '')).join('\n') || '（无）';
  return [
    { role: 'system', content: '你是「纽扣群岛」App 的频道剧本编辑助手。用户正在编辑器里修改一个已存在的频道字段，你要在“当前值”的基础上修改，不是凭空重写。' +
      '目标语言是 ' + native + '（' + locale + '）：value 必须使用' + native + '，即使用户的要求是中文。只输出 JSON。' },
    { role: 'user', content: '字段：' + (ASSIST_FIELD_LABEL[field] || field) + (charName ? '（角色：' + charName + '）' : '') + '\n' +
      '目标语言：' + native + '（' + locale + '）\n\n' +
      '当前值：\n"""\n' + cur + '\n"""\n\n' +
      '频道上下文：\n标题：' + (context.title || '') + '\n介绍：' + (context.intro || '') + '\n标签：' + (context.tags || []).join('、') + '\n角色：\n' + cast + '\n\n' +
      '修改方式：' + ASSIST_MODE[mode] + '\n' +
      '用户要求：' + (instruction || '（无，按修改方式执行）') + '\n\n' +
      '规则：\n' +
      '- value 必须使用' + native + '；不得输出简体中文（目标语言本身是中文时除外）\n' +
      (field === 'tags' ? '- value 必须是字符串数组，2–4 个标签，每个 ≤8 个词，不含分号\n' : '- value 必须是字符串\n') +
      (field === 'charSystemPrompt' ? '- 保持原提示词的分段结构（身份/性格/说话风格/称呼/群聊规则等）；没有要求改的规则原样保留；改动只落在用户要求的地方\n' : '') +
      '- change 用简体中文逐条说明你改了什么（≤120 字）\n' +
      (retryNote ? '\n注意：' + retryNote + '\n上一次输出：' + lastValue + '\n' : '') +
      '\n只输出 JSON：{"value": ' + (field === 'tags' ? '[""]' : '""') + ', "change": ""}' },
  ];
}

function imagePromptFor({ kind, native, artStyle, instruction, context }) {
  const style = styleOf(artStyle);
  const cast = (context.characters || []).map(c => '- ' + c.name + (c.intro ? '：' + c.intro : '')).join('\n') || '（无）';
  return [
    { role: 'system', content: '你是游戏美术提示词专家。根据频道设定写英文的图像生成提示词（给图像模型用），只输出 JSON。' },
    { role: 'user', content: (kind === 'poster'
      ? '写一段频道海报的英文生成提示词。宽幅横版 2.5:1 构图，呈现世界观的标志性场景，人物可小比例或剪影；画面中绝对不能出现任何文字、字母、logo、水印。\n'
      : '写一段角色头像的英文生成提示词。head-and-shoulders portrait, centered, simple soft background, 体现该角色的外貌与气质；不能出现任何文字、水印。\n') +
      '画风：' + artStyle + '（' + style + '）\n' +
      '频道标题：' + (context.title || '') + '\n介绍：' + (context.intro || '') + '\n标签：' + (context.tags || []).join('、') + '\n角色：\n' + cast + '\n' +
      (kind === 'avatar' && context.charName ? '目标角色：' + context.charName + '\n角色介绍：' + (context.charIntro || '') + '\n角色设定：' + String(context.charSystemPrompt || '').slice(0, 600) + '\n' : '') +
      (instruction ? '额外画面要求：' + instruction + '\n' : '') +
      '只输出 JSON：{"prompt": "英文提示词"}' },
  ];
}

module.exports = { precheck, masterStory, masterPrompt, localize, backTranslate, translateLine, revise, regenField, styleOf, STYLE_HINT , assistField, imagePromptFor };