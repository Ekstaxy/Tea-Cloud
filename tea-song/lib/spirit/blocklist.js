/*
 * 不雅詞名單（粗話、詛咒、性、罵人、貶低族群）。用在：
 *   - 觀眾自己打的字：A–E 的答案、對褒想說的話、送上投影幕的詞與茶葉 → 「觀眾模式」（mode: 'visitor'，比較兇）
 *   - 精靈寫的歌詞、歌名（check.js）→ 「文字模式」（mode: 'text'，預設）
 *   - 精靈寫的白話翻譯、說明（why、note）→ blockedInProse（文字模式＋白話的例外）
 * 投影幕是公開的，活動現場有小孩和長輩，所以上傳前擋、投影端讀詞庫、寫中央歌挑素材時也再濾一次
 * （之後才加進名單的詞，已經在詞庫裡的也會跟著消失）。已經上去的詞要拿掉：後台「拿掉」或 tools/remove-word.js。
 *
 * 正規化（每個字各自做，回報時照原文切出來）：
 *   NFKC（全形 → 半形、相容字與康熙部首 → 一般漢字，「Ａ片」→「A片」）→ 小寫 → 長得像拉丁字母的西里爾、希臘字母 → 拉丁字母
 *   → 簡體、異體、網路寫法 → 名單上的寫法（VARIANTS，一字換一字：「杀」和「殺」一樣擋，「炮」當「砲」所以約炮也擋）。
 *   「奸」不換成「姦」：奸臣、奸巧是正常的詞。
 * 觀眾模式另外：
 *   - 漢字骨架：只留漢字。空白、標點、符號、emoji、注音、組合字元、零寬字元、英文字母、數字都拿掉
 *     （「自 慰」「自.慰」「自ㄅ慰」「自😀慰」「自a慰」都是「自慰」）
 *   - 同一個字連續重複收成一個再比一次（「幹幹幹」「自自慰慰」）
 *   - 漢字＋英數骨架比 MIXED（A片、g點…）；英文字另外切成一個個字比 LATIN_*（leet：0→o 1→i 3→e 4→a 5→s 7→t @→a $→s；
 *     分開打的單一字母會接起來：「F U C K」「f*ck」）；整段的注音比 ZHUYIN_EXACT；EMOJI 含有就擋
 * 文字模式只拿掉空白（標點留著，翻譯的兩個子句不會被黏成一個假詞），不看英文（歌詞裡的台羅「kan」「gan」是正常的音）。
 *
 * 規則（照順序，碰到第一個就回傳）：
 *   EXACT  整段（觀眾模式：漢字骨架，重複字收成一個）剛好是這個詞才擋：「幹」單獨才擋，能幹、樹幹是正常的詞
 *   CHARS  含有就擋（這些字在台語、華語的一兩字詞裡幾乎都是粗話、性、暴力、死亡）
 *   WORDS  含有就擋（有正常用法的字只擋整個詞：「目屎」的屎、「雞卵」的卵、「操煩」的操）；觀眾模式另外加 VISITOR_WORDS
 *   SPIRIT_BLOCKED_WORDS（環境變數，逗號、頓號或空白分開）：活動現場臨時加詞，設好再重新部署
 * 比對前先遮掉 ALLOW 裡的正常詞（「媽媽的歌」不會變成「媽的」，「他媽的」照擋）。
 *
 * 決定（2026 年 12 月試玩之後）：
 *   - 「高潮」不擋（歌聲到高潮）；只擋「性高潮」「潮吹」。「性感」「好色」「色彩」「景色」「個性」「性格」都不擋；「性」「色」單獨不擋。
 *   - 不擋（一般意思比較常見）：小三（國小三年級）、中出（其中出現）、牛郎（牛郎織女）、雜交（茶樹育種）、老二、機車、雞婆、
 *     狗仔、雞蛋、香蕉、茶菁、操場、幹部、幹活、尻脊骿（背）、尻川（屁股）。
 *   - 「殺菁」「殺青」是製茶的步驟，不擋；番仔火、睡懶覺、倒垃圾、媽媽的…、貴賤這些以前會誤擋的詞改成不擋。
 *   - 「夭壽」照擋（老歌有，但在投影幕上是罵人的話）。「你娘」「妳娘」只擋觀眾打的字（台語歌詞的「你娘仔」是正常的）。
 */
'use strict';

const CHARS = Array.from('姦屄屌肏膣婊妓娼淫賤殺死屍潲槍毒洨艹嫖裸羼㞗膦屪閪');
const EXACT = ['幹', '屎', '操', '靠', '淦', '尻', '屌', '雞掰', '撚', '騷', '我靠', '我操', '我幹', '我日'];
// 整段是 EXACT 的這幾個再加上語助詞（幹啊、靠喔、操欸、我靠啦）也擋
const EXACT_PARTICLE = ['幹', '操', '靠', '淦', '屌', '我靠', '我操', '我幹', '我日', '撚', '騷'];
const PARTICLES = Array.from('啊阿喔噢哦歐欸誒耶呀惹啦勒咧嘞喲唷吧嘛呢哩捏內咪');
const WORDS = [
  // 台語粗話、詛咒
  '幹恁', '幹你', '幹伊', '幹譙', '幹啦', '幹勒', '幹咧', '幹拎', '幹林', '幹您', '幹娘', '幹妳', '幹爆', '幹話',
  '恁娘', '恁爸', '恁祖媽', '恁老師', '拎娘', '林娘', '林北', '林祖媽', '林老師', '你老師', '妳老師',
  '雞掰', '機掰', '機八', '雞八', '機歪', '雞歪', '卵鳥', '羼鳥', '懶覺', '懶叫', '蘭叫', '卵葩', '羼脬', '懶趴', '卵泡',
  '哭爸', '哭母', '哭枵', '哭夭', '靠北', '靠夭', '靠杯', '靠腰', '靠么', '靠邀', '夭壽', '衰潲', '烏痧', '去死',
  '三小', '啥小', '蝦小', '沙小', '北七', '北爛', '北懶', '拎北', '破麻', '俗辣', '白目', '哭北', '哭腰', '哭么', '哭杯', '靠悲', '機巴', '懶較', '肖查某', '破媽', '仆街', '冚家鏟',
  '幹他', '幹她', '幹翻', '想幹', '狗日的', '日了狗', '操逼', '給你操', '淦你',
  // 華語粗話、罵人
  '操你', '操他', '操妳', '操她', '我操', '臥槽', '草泥馬', '他媽', '媽的', '你媽', '妳媽', '尼瑪', '你妹', '屁眼', '白癡', '白痴',
  '智障', '腦殘', '弱智', '低能', '神經病', '垃圾', '廢物', '人渣', '敗類', '畜生', '畜牲', '王八', '混蛋', '混帳', '雜種', '狗娘',
  '狗屎', '食屎', '放屎', '吃屎', '傻逼', '牛逼', '裝逼', '撕逼', '舔逼', '滾蛋', '醜八怪', '肥豬', '豬頭', '智缺', '下三濫',
  '龜兒子', '醜女', '瘋狗', '娘娘腔', '噁男', '好騷', '很騷', '真騷',
  // 針對人的貶稱
  '情勒狗', '舔狗', '母狗', '走狗', '狗東西', '狗男女', '渣男', '渣女', '賤人', '賤貨', '婊子', '綠茶婊', '騷貨', '娘砲', '人妖', '恐龍妹',
  // 性
  '自慰', '手淫', '打手槍', '尻槍', '尻尻', '擼管', '打飛機', '做愛', '作愛', '愛愛', '嘿咻', '性交', '性愛', '性行為', '性器', '性慾',
  '口交', '肛交', '乳交', '群交', '約砲', '約泡', '打砲', '砲友', '一夜情', '援交', '援助交際', '買春', '賣春', '召妓', '坐愛', '字慰', '自尉',
  '嚕管', '啪啪', '開房間', '車震', '包養', '射在裡面', '射裡面', '睪丸', '陰囊', '肛門', '巨奶', '色片', '黃色電影',
  '黃色小說', '成人網站',
  '雞巴', '雞雞', '陰莖', '陰道', '陰蒂', '陰毛', '陰唇', '陽具', '陽痿', '早洩', '射精', '精液', '精子', '勃起', '性高潮', '潮吹',
  '內射', '顏射', '口爆', '奶子', '奶頭', '乳頭', '巨乳', '爆乳', '大奶', '色情', '情色', '色狼', '色色', '謎片', '成人片', '成人影片',
  '男優', '女優', '脫光', '全裸', '強暴', '性侵', '性騷擾', '猥褻', '亂倫', '戀童', '處女', '破處', '開苞', '春藥', '媚藥', '情趣用品',
  '跳蛋', '按摩棒', '強奸', '輪奸', '迷奸', '下藥',
  // 貶低族群
  '番仔', '番婆', '支那', '阿山', '黑鬼', '山地人', '清國奴', '台巴子', '高麗棒子', '日本鬼子', '阿六仔', '倭寇', '小日本', '生番',
];
// 只看觀眾自己打的字：精靈寫的台語歌詞裡「你娘仔」這類說法是正常的
// 有正常用法、但觀眾打來幾乎都是那個意思的：吹簫（樂器）、變態（生物）、露點（氣象）、脫衣、蘿莉、幼女、蛋蛋、你是狗、雜碎（羊雜碎）、黃片（製茶挑掉的老葉）
const VISITOR_WORDS = ['你娘', '妳娘', '吹簫', '變態', '露點', '脫衣', '蘿莉', '幼女', '蛋蛋', '你是狗', '妳是狗', '雜碎', '黃片', '你老母', '妳老母', '禽獸', '叫雞'];
// 漢字＋英數骨架
// 漢字＋英數＋注音骨架（觀眾模式）；av8d 這類網站名也在這裡
const MIXED = ['a片', 'av女優', 'g點', '傻b', '裝b', '牛b', '機b', '雞b', '機8', '雞8', '機ㄅ', '雞ㄅ', 'g8', 'j8', 'g歪', 'g掰', '懶ㄆ', '做ai',
  '做i', 'ㄗㄨㄛ愛', '約p', 'd奶', '大ㄋㄟ', 'a漫', 'a書', 'av8d'];
// 整段（英數骨架）剛好是這些才擋：87（白癡）、426（貶稱）、e04（注音鍵盤打「幹」）
const ALNUM_EXACT = ['87', '426', 'e04', 'lp', 'g8', 'j8'];
// 英文：SUB 任何位置、TOKEN 整個字一樣、PREFIX 字的開頭
const LATIN_SUB = ['fuck', 'fck', 'fuk', 'fuq', 'phuck', 'phuk', 'fvck', 'biatch', 'xvideos', 'pornhub', 'butthole', 'cumshot', 'blowjob', 'handjob',
  'jibai', 'chibai', 'tsibai', 'shabi', 'wqnmlgb', 'zuoai', 'kannina', 'kanlinnia', 'kanlinia', 'ganlinniang', 'ganninia', 'khaupe', 'lantsiau', 'lanjiau', 'lanchiau', 'shit', 'shyt', 'bitch', 'cunt', 'pussy', 'penis', 'vagina', 'porn', 'masturbat',
  'orgasm', 'horny', 'whore', 'slut', 'nigger', 'nigga', 'faggot', 'retard', 'dildo', 'jizz', 'hentai', 'asshole',
  'bastard', 'caonima', 'wanker', 'motherf'];
const LATIN_TOKEN = ['sht', 'dick', 'cock', 'sex', 'sexy', 'xxx', 'nsfw', 'nude', 'nudes', 'naked', 'boob', 'boobs', 'tits', 'titty', 'anal',
  'anus', 'cum', 'rape', 'raped', 'raping', 'rapist', 'ass', 'arse', 'piss', 'fag', 'milf', 'av', 'sb', 'tmd', 'cnm', 'nmsl', 'mlgb', 'wtf', 'stfu',
  'jb', 'wank', 'pron', 'secks', 'seggs', 'bj', 'thot', 'hoe', 'kys', 'xxoo', 'ooxx', 'butt'];
// 白話（翻譯、說明）也看英文，但這些可能是台羅、白話字的音（花 hoe），白話裡不擋
const PROSE_LATIN_SKIP = ['hoe', 'butt'];
// 正常的英文字裡剛好含有 LATIN_SUB 的：比對前拿掉
const LATIN_OK = ['scunthorpe', 'shiitake', 'cockpit'];
const LATIN_PREFIX = ['sex', 'porn', 'fuck', 'boob', 'nude'];
// 注音（聲調拿掉、同一個音重複的收成一個）：整段剛好是 EXACT，或含有 SUB
const ZHUYIN_EXACT = ['ㄍㄢ', 'ㄐㄅ', 'ㄎㄠ', 'ㄎㄅ', 'ㄇㄉ', 'ㄐㄐ', 'ㄋㄋ', 'ㄍㄋㄋ', 'ㄊㄇㄉ', 'ㄙㄅ'];
const ZHUYIN_SUB = ['ㄍㄢㄋㄧㄋㄧㄤ', 'ㄍㄢㄋㄧ', 'ㄘㄠㄋㄧㄇㄚ', 'ㄗㄨㄛㄞ', 'ㄗㄨㄛㄚㄞ'];
const EMOJI = ['🖕', '🍆', '💦'];
// 正常的詞：比對前先遮掉（裡面剛好含有名單上的字詞）
const ALLOW = ['媽媽的', '阿媽的', '爸媽的', '老媽的', '我媽的', '姑媽的', '姨媽的', '舅媽的', '她媽的', '他媽媽', '你媽媽', '妳媽媽', '媽祖',
  '你妹妹', '妳妹妹', '處女座', '處女作', '處女地', '到處女', '四處女', '靠北邊', '靠北側', '台北七', '臺北七', '新北七',
  // 「三小」後面接的正常詞（三小時、三小杯、三小朋友…）
  '小時', '小姐', '小杯', '小口', '小包', '小孩', '小隻', '小朋友', '小學', '小吃', '小心', '小路', '小溪', '小鳥', '小鎮', '小山',
  // 坪林的北勢溪（林北）、台北懶人包（北懶）
  '坪林北', '北勢', '懶人',
  // 茶、吃的、日常的詞裡剛好有名單上的詞
  '春茶', '愛玉', '愛心', '大奶奶', '情人節', '色彩', '彩色片', '個性', '異性', '社群', '能量', '能耗', '豬肉', '豬頭肉', '太陽', '蓬勃',
  '暴雨', '母親', '麻布', '麻袋', '注射', '蛋糕', '狗屎運', '花開苞', '花苞', '老師好', '對症下藥', '雜碎湯', '白目魚', '七堵',
  '幹嘛', '幹麼', '幹什麼', '幹活', '幹部', '操心', '操勞', '操作', '操場', '操練', '操守', '操煩', '體操',
  // 「死」「殺」「毒」的日常說法（單字照擋）
  '笑死', '累死', '氣死', '熱死', '冷死', '餓死', '忙死', '死黨', '死忠', '生死', '死心', '消毒', '病毒', '中毒', '毒蛇', '解毒', '殺價',
  '殺雞', '殺魚', '殺豬', '殺蟲', '睡懶覺', '番仔火', '番仔薑', '番仔油', '番仔樓',
  '垃圾桶', '倒垃圾', '撿垃圾', '垃圾車', '廢物利用', '殺菁', '殺青', '貴賤', '淫雨', '你娘家', '妳娘家', '我操心', '我操作', '豬頭皮'];
// 簡體、異體、網路寫法 → 名單上的寫法（一字換一字）
const VARIANTS = new Map(Object.entries({
  杀: '殺', 贱: '賤', 尸: '屍', 枪: '槍', 鎗: '槍', 婬: '淫', 榦: '幹', 干: '幹', 谯: '譙', 鷄: '雞', 机: '機', 鸟: '鳥',
  懒: '懶', 觉: '覺', 寿: '壽', 乌: '烏', 妈: '媽', 废: '廢', 国: '國', 爱: '愛', 约: '約', 炮: '砲', 优: '優', 阴: '陰', 茎: '莖',
  头: '頭', 撸: '擼', 骚: '騷', 货: '貨', 脑: '腦', 残: '殘', 猪: '豬', 杂: '雜', 种: '種', 滚: '滾', 玛: '瑪', 卧: '臥', 强: '強',
  乱: '亂', 伦: '倫', 恋: '戀', 处: '處', 药: '藥', 丑: '醜', 龙: '龍', 绿: '綠', 败: '敗', 类: '類', 帐: '帳', 账: '帳', 兰: '蘭',
  黄: '黃', 买: '買', 卖: '賣', 际: '際', 体: '體', 内: '內', 颜: '顏', 谜: '謎', 脱: '脫', 马: '馬', 装: '裝', 飞: '飛', 轮: '輪',
  淦: '幹', 罗: '羅', 养: '養', 车: '車', 开: '開', 门: '門', 态: '態', 变: '變', 兽: '獸', 疯: '瘋', 恶: '惡', 噜: '嚕', 鸡: '雞',
}));
// 長得像拉丁字母的西里爾、希臘字母
const HOMOGLYPHS = new Map(Object.entries({
  а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', х: 'x', у: 'y', і: 'i', ѕ: 's', к: 'k', м: 'm', т: 't', п: 'n', г: 'r', в: 'b', н: 'h',
  ο: 'o', α: 'a', ν: 'v', κ: 'k', ι: 'i', ƒ: 'f',
}));
const LEET_DIGIT = new Map(Object.entries({ 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't' }));
const LEET_SYMBOL = new Map(Object.entries({ '@': 'a', $: 's', '!': 'i', '|': 'i', '+': 't' }));
// 華語白話說明裡常見、單獨出現不算粗話的字（想得要死、毒辣的太陽）：blockedInProse 不看這幾個單字
const PROSE_OK_CHARS = ['死', '毒'];

const HAN_RE = /\p{Script=Han}/u;
const ZHUYIN_RE = /[㄀-ㄯㆠ-ㆿˇˊˋ˙]/u;
const MASK = '\u0000';

function words(list) {
  return String(list || '').split(/[\s,，、;；]+/).map((w) => w.trim()).filter(Boolean);
}

/** 一個字的 NFKC（相容漢字、康熙部首 → 一般漢字）；變成不只一個字時照原樣，回報時才能照原文切 */
function nfkc(c) {
  const n = c.normalize('NFKC');
  return Array.from(n).length === 1 ? n : c;
}

/** 一個字 → 比對用的字（NFKC、小寫、同形字、簡體／異體 → 名單的寫法） */
function fold(c) {
  let n = nfkc(c).toLowerCase();
  if (Array.from(n).length !== 1) n = c;
  // 帶聲調、附加符號的拉丁字母（白話字、台羅的 à、ā）→ 沒有符號的字母
  const bare = n.normalize('NFD').replace(/\p{M}/gu, '');
  if (bare.length === 1 && /[a-z]/.test(bare)) n = bare;
  n = HOMOGLYPHS.get(n) || n;
  return VARIANTS.get(n) || n;
}

function normalize(chars) {
  return chars.map(fold);
}

const isHan = (c) => HAN_RE.test(c);
const isLatin = (c) => /^[a-z]$/.test(c);
const isAlnum = (c) => /^[a-z0-9]$/.test(c);

/** 陣列裡 seq 第一次出現的位置（字一個一個比，擴充區的字也對得上） */
function indexOfSeq(arr, seq) {
  outer: for (let i = 0; i + seq.length <= arr.length; i++) {
    for (let k = 0; k < seq.length; k++) if (arr[i + k] !== seq[k]) continue outer;
    return i;
  }
  return -1;
}

const ALLOW_SEQ = ALLOW.map((a) => Array.from(a));
const WORDS_SEQ = WORDS.map((w) => Array.from(w));
const VISITOR_SEQ = VISITOR_WORDS.map((w) => Array.from(w));
const MIXED_SEQ = MIXED.map((w) => Array.from(w));

/** sk：[{ c, i }] → 遮掉 ALLOW 的詞（換成 MASK，位置不變） */
function masked(sk) {
  const chars = sk.map((x) => x.c);
  for (const a of ALLOW_SEQ) {
    let at = indexOfSeq(chars, a);
    while (at >= 0) {
      for (let k = 0; k < a.length; k++) chars[at + k] = MASK;
      at = indexOfSeq(chars, a);
    }
  }
  return sk.map((x, k) => ({ c: chars[k], i: x.i }));
}

function collapse(sk) {
  return sk.filter((x, k) => k === 0 || x.c === MASK || x.c !== sk[k - 1].c);
}

/** sk 裡第一個碰到的詞 → [開始, 結束)；沒有 → null */
function findSeq(sk, seqs) {
  if (!sk.length) return null;
  const chars = sk.map((x) => x.c);
  for (const s of seqs) {
    if (!s.length) continue;
    const at = indexOfSeq(chars, s);
    if (at >= 0) return [at, at + s.length];
  }
  return null;
}

function cut(orig, sk, r) {
  return orig.slice(sk[r[0]].i, sk[r[1] - 1].i + 1).join('').trim();
}

function isSeparator(c) {
  return /[\s\p{P}\p{S}\p{M}\p{Cf}\p{Cc}\p{Zl}\p{Zp}]/u.test(c) || ZHUYIN_RE.test(c) || /[︀-️]/.test(c);
}

/** 英文：切成一個個字（[{ c, i }] 的陣列）。符號隔開的接起來（f*ck、f.u.c.k），連續的一兩個字母（F U C K）也接起來 */
function latinTokens(folded) {
  // leet：數字旁邊有字母、@ $ 前後有一邊是字母、! | + 前後都是英數才換（照換過的前一個字看：a$$ → ass）
  const mapped = [];
  folded.forEach((x, k) => {
    const prev = k > 0 ? mapped[k - 1].c : '';
    const next = k + 1 < folded.length ? folded[k + 1].c : '';
    let c = x.c;
    if (LEET_DIGIT.has(c) && (isLatin(prev) || isLatin(next))) c = LEET_DIGIT.get(c);
    else if ((c === '@' || c === '$') && (isLatin(prev) || isLatin(next))) c = LEET_SYMBOL.get(c);
    else if (LEET_SYMBOL.has(c) && isAlnum(prev) && isAlnum(next)) c = LEET_SYMBOL.get(c);
    mapped.push({ c, i: x.i });
  });
  // 用空白、漢字與其他文字切成一塊塊；塊裡只留 a-z
  const chunks = [];
  let cur = [];
  for (const x of mapped) {
    if (/\s/u.test(x.c) || /\p{L}/u.test(x.c) && !isLatin(x.c)) {
      if (cur.length) chunks.push(cur);
      cur = [];
    } else if (isLatin(x.c)) cur.push(x);
  }
  if (cur.length) chunks.push(cur);
  const tokens = [];
  for (let k = 0; k < chunks.length; k++) {
    if (chunks[k].length <= 2 && k + 1 < chunks.length && chunks[k + 1].length <= 2) {
      let run = [];
      while (k < chunks.length && chunks[k].length <= 2) run = run.concat(chunks[k++]);
      k--;
      tokens.push(run);
    } else tokens.push(chunks[k]);
  }
  return tokens;
}

/** 一個英文字的幾種寫法：原樣、三個以上重複字母收成兩個、全部收成一個；再各去掉字尾 s／es／ed／ing（dicks、raped、cumming） */
function latinForms(raw) {
  const two = raw.replace(/(.)\1{2,}/g, '$1$1');
  const one = raw.replace(/(.)\1+/g, '$1');
  const out = new Set([raw, two].concat(one.length >= 4 ? [one] : []));
  for (const t of [...out]) {
    for (const suf of ['s', 'es', 'ed', 'ing']) {
      if (t.length >= suf.length + 3 && t.endsWith(suf)) {
        const b = t.slice(0, -suf.length);
        out.add(b);
        out.add(b.replace(/(.)\1$/, '$1'));
      }
    }
  }
  return [...out];
}
const latinClean = (t) => LATIN_OK.reduce((a, ok) => a.split(ok).join('-'), t);

/** skip：這幾個 TOKEN 不看（白話） */
function latinHit(tokens, orig, skip) {
  const subHit = (t) => LATIN_SUB.some((s) => t.includes(s));
  const span = (a, b) => orig.slice(tokens[a][0].i, tokens[b][tokens[b].length - 1].i + 1).join('');
  for (let k = 0; k < tokens.length; k++) {
    const raw = latinClean(tokens[k].map((x) => x.c).join(''));
    const hit = latinForms(raw).some((t) => (LATIN_TOKEN.includes(t) && !(skip || []).includes(t))
      || LATIN_PREFIX.some((p) => t.startsWith(p)) || subHit(t));
    if (hit) return span(k, k);
  }
  // 分開打的：blow job、cao ni ma、kàn lí niâ（接起來的 2–4 個字剛好是 LATIN_SUB 的一個才擋：push it 不算 shit）
  for (let k = 0; k < tokens.length; k++) {
    let joined = tokens[k].map((x) => x.c).join('');
    for (let e = k + 1; e < Math.min(tokens.length, k + 4); e++) {
      joined += tokens[e].map((x) => x.c).join('');
      if (latinForms(latinClean(joined)).some((t) => LATIN_SUB.includes(t))) return span(k, e);
    }
  }
  return null;
}

/** 注音：聲調拿掉；同一個音連續重複的收成一個（ㄍㄢˋㄍㄢˋ → ㄍㄢ） */
function zhuyinHit(orig) {
  const all = orig.filter((c) => ZHUYIN_RE.test(c)).join('');
  const zy = all.replace(/[ˇˊˋ˙]/g, '');
  if (!zy) return null;
  const once = zy.replace(/(.+?)\1+/g, '$1');
  for (const z of [zy, once]) {
    if (ZHUYIN_EXACT.includes(z) || ZHUYIN_SUB.some((s) => z.includes(s))) return all;
  }
  return null;
}

/** 整段的漢字骨架是 EXACT 的詞（前後可以接語助詞：幹啊、我靠啦） */
function exactHit(core) {
  if (!core) return false;
  if (EXACT.includes(core)) return true;
  const chars = Array.from(core);
  let a = 0, b = chars.length;
  while (b > a && PARTICLES.includes(chars[b - 1])) b--;
  while (a < b && PARTICLES.includes(chars[a])) a++;
  return (a > 0 || b < chars.length) && EXACT_PARTICLE.includes(chars.slice(a, b).join(''));
}

/**
 * 一段文字 → 碰到的字或詞（照原文）｜null
 * o.mode：'visitor'｜'text'；o.prose：白話（不看 EXACT，PROSE_OK_CHARS 單獨出現不擋，另外看英文）；o.extra：臨時加的詞（已正規化）
 */
function check(text, o) {
  const orig = Array.from(String(text || ''));
  if (!orig.length) return null;
  const visitor = o.mode === 'visitor';
  const folded = orig.map((c, i) => ({ c: fold(c), i }));
  // 骨架
  const base = visitor
    ? folded.filter((x) => isHan(x.c))
    : folded.filter((x) => !/\s/u.test(x.c));
  const sk = masked(base);
  const col = visitor ? collapse(sk) : sk;
  // 1. EXACT（整段；前後可以有語助詞）
  if (!o.prose && base.length) {
    const core = (visitor ? col : sk.filter((x) => !isSeparator(x.c))).map((x) => x.c).join('');
    if (exactHit(core) && (visitor || sk.every((x) => isHan(x.c) || isSeparator(x.c)))) {
      return orig.join('').trim();
    }
  }
  // 2. 單字
  const okChars = o.prose ? PROSE_OK_CHARS : [];
  const at = sk.find((x) => CHARS.includes(x.c) && !okChars.includes(x.c));
  if (at) return orig[at.i];
  // 3. 詞
  const seqs = WORDS_SEQ.concat(visitor ? VISITOR_SEQ : [], o.extra || []);
  let r = findSeq(sk, seqs);
  if (r) return cut(orig, sk, r);
  if (visitor) {
    r = findSeq(col, seqs);
    if (r) return cut(orig, col, r);
  }
  // 4. 漢字＋英數（觀眾模式再加注音、不看聲調）；臨時加的詞裡有英數的也在這裡比。歌詞、白話也看（看A片）
  const keepMixed = (x) => isHan(x.c) || isAlnum(x.c) || (visitor && ZHUYIN_RE.test(x.c) && !/[ˇˊˋ˙]/.test(x.c));
  const mixed = masked(folded.filter(keepMixed));
  r = findSeq(mixed, MIXED_SEQ.concat((o.extra || []).filter((e) => e.some(isAlnum))));
  if (r) return cut(orig, mixed, r);
  if (!visitor && !o.prose) return null;
  // 5. 英文（白話也看，但不看可能是台羅、白話字的那幾個）
  const lat = latinHit(latinTokens(folded), orig, o.prose ? PROSE_LATIN_SKIP : null);
  if (lat) return lat;
  if (!visitor) return null;
  // 6. 整段只有英數（87、e04）、注音、emoji
  const alnum = folded.filter((x) => isAlnum(x.c)).map((x) => x.c).join('');
  if (alnum && !base.length && ALNUM_EXACT.includes(alnum)) return orig.join('').trim();
  const zy = zhuyinHit(orig);
  if (zy) return zy;
  const em = EMOJI.find((e) => orig.join('').includes(e));
  if (em) return em;
  return null;
}

function extras(env) {
  return words((env || process.env).SPIRIT_BLOCKED_WORDS).map((b) => normalize(Array.from(b)).filter((c) => !/\s/u.test(c)));
}

/**
 * word：字串或 { han, mandarin }；env 預設 process.env（讀 SPIRIT_BLOCKED_WORDS）；opts.mode：'text'（預設）｜'visitor'
 * → 碰到的那個字或詞（照原文，例如「杀」「自 慰」；給修正訊息、觀眾的提示用）；沒碰到回傳 null
 */
function blockedTerm(word, env, opts) {
  const w = typeof word === 'string' ? { han: word } : word || {};
  const mode = opts && opts.mode === 'visitor' ? 'visitor' : 'text';
  const extra = extras(env);
  for (const t of [w.han, w.mandarin]) {
    if (typeof t !== 'string' || !t.trim()) continue;
    const hit = check(t, { mode, extra });
    if (hit) return hit;
  }
  return null;
}

/** 觀眾打的字（答案、想說的話、詞、茶葉）：blockedTerm 的觀眾模式 */
function blockedVisitor(text, env) {
  return blockedTerm(text, env, { mode: 'visitor' });
}

/**
 * 華語白話（翻譯、說明）用的檢查：文字模式，只是 PROSE_OK_CHARS 單獨出現不擋、EXACT 不看
 * （詞還是擋：「去死」「狗屎」照樣擋）
 */
function blockedInProse(text, env) {
  if (typeof text !== 'string' || !text.trim()) return null;
  return check(text, { mode: 'text', prose: true, extra: extras(env) });
}

/** 同 blockedTerm → true 表示不能上投影幕 */
function isBlockedWord(word, env, opts) {
  return blockedTerm(word, env, opts) !== null;
}

module.exports = {
  BLOCKED_CHARS: CHARS, BLOCKED_EXACT: EXACT, BLOCKED_WORDS: WORDS,
  CHARS, EXACT, WORDS, VISITOR_WORDS, MIXED, LATIN_SUB, LATIN_TOKEN, LATIN_PREFIX, ZHUYIN_EXACT, EMOJI, ALLOW, VARIANTS,
  blockedTerm, blockedVisitor, blockedInProse, isBlockedWord, normalizeChars: normalize, nfkc, fold,
};
