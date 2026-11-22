/*
 * 實驗室「自由實驗」專用的寫歌規則（規格與依據見 LAB-RULES.md）。只給本機實驗室用，正式版（compose.js、
 * rhyme-rules.js、prompt.js）不受影響，.vercelignore 也排除這個檔。
 *
 * 分三層：
 *   1. 硬規則（gate）：程式逐條檢查，不合是 fatal、要退回修正。接受條件和正式版一樣（score.js 的 nextStep）：
 *      沒有 fatal、預估至少 3 分、韻式合格就當下交出；修正用完還接受不了就失敗。
 *      七字四句、2+2+3、台羅一字一音節、韻式（AAAA 或 AABB），押韻依下面的「韻腳鍵」判定。
 *   2. 送進去的指示（prompt）：硬規則全部寫進系統指示，另外加上軟規則（句尾聲調、口鼻最好分開押、
 *      常用韻腳字典），軟規則程式不檢查。
 *   3. 韻腳鍵（押不押）：
 *      - 取最後一個音節的完整韻母，介音要一樣（a、ia、ua 不押；suann 配 tuann，不配 kiann）
 *      - 鼻音聲母修正：m-、n-、ng- 後面只有母音的韻母其實是鼻化韻（娘 niû＝iunn、名 miâ＝iann）
 *      - -h 和同韻母的舒聲押（燒 sio＝著 tio̍h）；-p、-t、-k 只和同一個入聲韻母押
 *      - -m、-n、-ng 各自獨立；其他母音不同就不押
 *      - 口音和鼻化：硬檢查預設算押（nasal: 'merge'），指示裡建議分開押（講義的建議）
 *      三個設定（medial、nasal、checkedH）可以在實驗室切換。
 */
'use strict';

const tailo = require('../../js/tailo.js');
const ext = require('./tailo-ext.js');

/* ---------------- 設定 ---------------- */

const CHOICES = {
  medial: ['keep', 'ignore'], // 介音：要一樣｜a 前面的介音不算（正式版的舊規則）
  nasal: ['merge', 'split'], // 口音與鼻化：算押（指示裡建議分開）｜不押
  checkedH: ['merge', 'split'], // -h：和同韻母的舒聲押｜不押
  tone: ['soft', 'hard', 'off'], // 句尾聲調：只寫進指示｜程式檢查｜不寫進指示（預設；只在評分時看）
  dict: ['on', 'off'], // 常用韻腳字典：附在系統指示｜不附
};
const DEFAULT_RULES = Object.freeze({ medial: 'keep', nasal: 'merge', checkedH: 'merge', tone: 'off', dict: 'on', mandarin: true });

// 韻式：pair＝四句同韻（AAAA）或兩兩押（AABB）；all4＝只收 AAAA；none＝不要求押韻
const PATTERNS = ['pair', 'all4', 'none'];

// 句尾聲調（〈台北相褒歌傳習講義〉、潘科元〈四句聯、相褒、唸歌的格律〉）
const TONES_HIGH = Object.freeze([1, 5, 8]);
const TONES_LOW = Object.freeze([2, 3, 4, 7]);
const NASAL_INITIALS = new Set(['m', 'n', 'ng']);
const VOWELS_ONLY = /^[aeiou]+h?$/;
const COMBINING = /[̀-ͯ]/g;

function cleanRules(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  for (const [k, list] of Object.entries(CHOICES)) out[k] = list.includes(r[k]) ? r[k] : DEFAULT_RULES[k];
  out.mandarin = typeof r.mandarin === 'boolean' ? r.mandarin : DEFAULT_RULES.mandarin;
  return out;
}

/* ---------------- 韻腳鍵 ---------------- */

/** 一個音節 → { syllable, initial, final（完整韻母，含介音）, tone }；標準台羅或泉腔，不合法回傳 null */
function syllableParts(syl) {
  if (typeof syl !== 'string' || !syl.trim()) return null;
  if (tailo.isValid(syl)) {
    const p = tailo.parse(syl);
    if (!p || !ext.STANDARD_FINALS.has(p.final)) return null;
    return { syllable: p.syllable || tailo.normalize(syl), initial: p.initial, final: p.final, tone: p.tone };
  }
  const d = ext.dialectSyllable(syl);
  if (!d) return null;
  const bare = d.syllable.normalize('NFD').replace(COMBINING, '');
  return { syllable: d.syllable, initial: bare.slice(0, bare.length - d.rhyme.length), final: d.rhyme, tone: d.tone };
}

/**
 * 聽起來的韻母：鼻音聲母（m、n、ng）後面只有母音（可以接 -h）的，補上 nn；o、oo 都變成 onn。
 * 娘 niû → iunn、名 miâ → iann、暝 mê → enn、毛 mn̂g（韻母 ng）不變。
 * 泉腔的 ir、er、ere 不補（tailo-ext.js 沒有它們的鼻化韻母可以對；ngereh 這類字照寫法算口音）。
 */
function soundFinal(parts) {
  if (!parts) return null;
  const f = parts.final;
  if (!NASAL_INITIALS.has(parts.initial) || !VOWELS_ONLY.test(f)) return f;
  const h = f.endsWith('h') ? 'h' : '';
  let base = h ? f.slice(0, -1) : f;
  if (base.endsWith('oo')) base = base.slice(0, -1);
  return `${base}nn${h}`;
}

/** 聽起來的韻母 → 韻腳鍵（同一個鍵就算押韻），依設定合併 */
function keyOfFinal(final, rules) {
  if (typeof final !== 'string' || !final) return null;
  const r = cleanRules(rules);
  let k = final;
  if (r.medial === 'ignore') k = k.replace(/^[iu](?=a)/, '');
  if (r.checkedH === 'merge' && k.length > 1 && k.endsWith('h')) k = k.slice(0, -1);
  if (r.nasal === 'merge') {
    const m = k.match(/^(.*)nn(h?)$/);
    if (m && m[1]) k = (m[1] === 'o' ? 'oo' : m[1]) + m[2];
  }
  return k;
}

/** 一個音節 → { syllable, final（聽起來的韻母）, key（韻腳鍵）, tone }；不合法回傳 null */
function syllableKey(syl, rules) {
  const p = syllableParts(syl);
  if (!p) return null;
  const final = soundFinal(p);
  return { syllable: p.syllable, final, key: keyOfFinal(final, rules), tone: p.tone };
}

/** 韻腳鍵的標示，例如 iann、ann（含 annh） */
function keyLabel(key, finals) {
  const extra = [...new Set(finals || [])].filter((f) => f !== key);
  return extra.length ? `${key}（含 ${extra.join('、')}）` : key;
}

/**
 * 兩個聽起來的韻母為什麼不押（給修正訊息用）：列出所有擋住的原因，用「；」接起來；押韻或不是常見的近似情況回傳 ''。
 * 先照設定把介音併掉（medial: 'ignore' 時 a 前面的介音不算），原因才不會和設定矛盾。
 */
function whyNot(fa, fb, rules) {
  const r = cleanRules(rules);
  if (!fa || !fb || keyOfFinal(fa, r) === keyOfFinal(fb, r)) return '';
  const med = (f) => (r.medial === 'ignore' ? f.replace(/^[iu](?=a)/, '') : f);
  const a = med(fa);
  const b = med(fb);
  const hasH = (f) => f.length > 1 && f.endsWith('h');
  const noH = (f) => (hasH(f) ? f.slice(0, -1) : f);
  const isNasal = (f) => /^.+nn$/.test(noH(f));
  const oral = (f) => { const m = f.match(/^(.*)nn$/); return m && m[1] ? (m[1] === 'o' ? 'oo' : m[1]) : f; };
  const core = (f) => oral(noH(f));
  const reasons = [];
  const flags = () => {
    if (r.nasal === 'split' && isNasal(a) !== isNasal(b)) reasons.push('這次口音韻和鼻化韻分開押');
    if (r.checkedH === 'split' && hasH(a) !== hasH(b)) reasons.push('這次 -h 收尾的字不和舒聲字押');
  };
  if (core(a) === core(b)) {
    flags();
    return reasons.join('；');
  }
  const noMedial = (f) => f.replace(/^[iu](?=[aeiou])/, '');
  if (noMedial(core(a)) === noMedial(core(b))) {
    reasons.push(r.medial === 'ignore' ? '介音 i、u 只有在 a 前面才不算（ue 和 e、ui 和 i 不押）' : '介音要一樣（a、ia、ua 不押；ue 和 e、ui 和 i 也不押）');
    flags();
    return reasons.join('；');
  }
  const stop = (f) => f.replace(/[ptk]$/, '');
  if (/[ptk]$/.test(a) || /[ptk]$/.test(b)) {
    if (stop(a) === stop(b) || core(stop(a)) === core(b) || core(a) === core(stop(b))) return '-p、-t、-k 收尾的入聲字只和同一個入聲韻押';
  }
  const nasalCoda = (f) => f.replace(/(m|n|ng)$/, '');
  if (/(m|n|ng)$/.test(a) && /(m|n|ng)$/.test(b) && nasalCoda(a) === nasalCoda(b)) return '-m、-n、-ng 是不同的韻尾，不押';
  return '';
}

/* ---------------- 韻式 ---------------- */

/**
 * 四句的韻腳鍵（算不出為 null）→ 韻式判定
 * { pattern: 'AAAA'｜'AABB'｜'other'｜'unknown', ok, groups: [{ key, lines（0 起算） }], largest（最多幾句同韻）,
 *   target（建議改成四句都押的韻）, fix: [{ line, want: 'key'｜'pair', key? }] }
 * mode：pair（AAAA 或 AABB）｜all4（只收 AAAA）｜none（不判，ok 一律 true）
 */
function judgePattern(keys, mode) {
  const k = Array.isArray(keys) ? keys.slice(0, 4) : [];
  const groups = [];
  k.forEach((key, i) => {
    if (!key) return;
    let g = groups.find((x) => x.key === key);
    if (!g) groups.push((g = { key, lines: [] }));
    g.lines.push(i);
  });
  const largest = groups.reduce((n, g) => Math.max(n, g.lines.length), 0);
  // 最大一組；一樣大時偏好含第 2、4 句的（傳統韻腳的位置），再取先出現的
  const weight = (g) => g.lines.length * 10 + g.lines.filter((i) => i === 1 || i === 3).length;
  const best = groups.slice().sort((a, b) => weight(b) - weight(a))[0] || null;
  const base = { groups, largest, target: best ? best.key : null };
  if (k.length !== 4 || k.some((x) => !x)) return Object.assign({ pattern: 'unknown', ok: mode === 'none', fix: [] }, base);
  let pattern = 'other';
  if (k.every((x) => x === k[0])) pattern = 'AAAA';
  else if (k[0] === k[1] && k[2] === k[3]) pattern = 'AABB';
  const ok = mode === 'none' || pattern === 'AAAA' || (mode === 'pair' && pattern === 'AABB');
  const fix = [];
  if (!ok) {
    if (mode === 'pair' && largest < 3 && (k[0] === k[1] || k[2] === k[3])) {
      // 已經有一對同韻：補成 AABB 改動最少
      if (k[0] === k[1]) fix.push({ line: 3, want: 'key', key: k[2], pair: [2, 3] });
      else fix.push({ line: 1, want: 'key', key: k[0], pair: [0, 1] });
    } else if (mode === 'pair' && largest === 1 && k[0] !== k[2]) {
      // 四句都不同韻：補成 AABB 只要改兩句（改成 AAAA 要改三句）
      fix.push({ line: 1, want: 'key', key: k[0] }, { line: 3, want: 'key', key: k[2] });
    } else {
      for (let i = 0; i < 4; i++) if (k[i] !== base.target) fix.push({ line: i, want: 'key', key: base.target });
    }
  }
  return Object.assign({ pattern, ok, fix }, base);
}

/* ---------------- 句尾聲調（軟規則；tone: 'hard' 時才檢查） ---------------- */

/** 第 i 句（0 起算）的句尾聲調：'high'（第 2、4 句）｜'low'（第 3 句）｜null（第 1 句不限） */
function toneRuleOf(i) {
  if (i === 1 || i === 3) return 'high';
  if (i === 2) return 'low';
  return null;
}
function tonesOf(rule) {
  return rule === 'high' ? TONES_HIGH.slice() : rule === 'low' ? TONES_LOW.slice() : null;
}
/** 聲調陣列 → 「第 1、5 聲，或入聲第 8 聲」 */
function toneText(tones) {
  const list = Array.isArray(tones) ? tones : [];
  const open = list.filter((t) => t !== 4 && t !== 8);
  const checked = list.filter((t) => t === 4 || t === 8);
  const parts = [];
  if (open.length) parts.push(`第 ${open.join('、')} 聲`);
  if (checked.length) parts.push(`入聲第 ${checked.join('、')} 聲`);
  return parts.join('，或');
}
function toneFits(tone, i) {
  const tones = tonesOf(toneRuleOf(i));
  if (!tones || !Number.isInteger(tone)) return null;
  return tones.includes(tone);
}
function toneGroup(tone) {
  if (TONES_HIGH.includes(tone)) return 'high';
  if (TONES_LOW.includes(tone)) return 'low';
  return null;
}

/* ---------------- 規則說明（系統指示、實驗室畫面、LAB-RULES.md 共用） ---------------- */

function patternText(mode) {
  if (mode === 'all4') return '四句都押同一個韻（AAAA），第 3 句也要押。';
  if (mode === 'none') return '這次不要求押韻。';
  return '韻式只有兩種：四句都押同一個韻（AAAA），或兩兩押（AABB：第 1、2 句同一個韻，第 3、4 句另一個韻）。其他排法（例如 ABAB、只押三句）都不合格。';
}

/** 押韻判定（硬規則），跟著設定變 */
function describeRhyme(rules) {
  const r = cleanRules(rules);
  return [
    '押韻看台羅最後一個音節的韻母（去掉聲母和聲調），不看漢字。',
    r.medial === 'keep'
      ? '介音要一樣：a、ia、ua 是三個不同的韻（山 suann 配單 tuann、肝 kuann，不配驚 kiann；懸 kuân 不配連 liân；包 pau 不配笑 siàu）'
      : 'a 前面的介音 i、u 不算（suann 和 kiann 押、tsiau 和 tsau 押）；e、i、o、u 前面的介音照算（hue 和 tê 不押）',
    '鼻音聲母 m、n、ng 後面只有母音的字是鼻化韻，台羅沒寫 nn：娘 niû 是 iunn、名 miâ 是 iann、暝 mê 是 enn',
    r.checkedH === 'merge'
      ? '-h 收尾的入聲字和同韻母的字算押（燒 sio 和著 tio̍h、花 hue 和月 gue̍h、茶 tê 和白 pe̍h）；-p、-t、-k 收尾的只和同一個入聲韻母押（十 tsa̍p 和茶 tê 不押）'
      : '-h 收尾的入聲字不和舒聲字押（sio 和 tio̍h 不押）；-p、-t、-k 收尾的只和同一個入聲韻母押',
    r.nasal === 'merge'
      ? '口音韻和鼻化韻（i 和 inn、a 和 ann）算押；講義建議挑得到就分開押（見軟規則）'
      : '口音韻和鼻化韻分開押：i 不配 inn、a 不配 ann、e 不配 enn（kînn 和 ki 不押）',
    '-m、-n、-ng 是不同的韻尾，不押（kang 和 kan、tshim 和 tshin 不押）；其他部分要完全一樣：ue 和 e、ui 和 i、iu 和 u、o 和 oo 都不押',
    '同一個字押兩次可以',
  ];
}

/** 句尾聲調的說明 */
function describeTones() {
  return [
    `第 2、4 句的句尾用起懸調：${toneText(TONES_HIGH)}`,
    `第 3 句的句尾用仄聲：${toneText(TONES_LOW)}`,
    '第 1 句的句尾不限；入聲韻（-p、-t、-k）四句依序是第 4、8、4、8 聲',
  ];
}

/**
 * 全部規則分三層（實驗室畫面「這次的規則」、LAB-RULES.md、測試共用）：
 * { hard: [{ id, text }]（程式檢查，不合就退回）, prompt: [...]（寫進指示、程式不檢查）, rhyme: [...]（押韻判定細節） }
 * opts：{ pattern, copyCheck, blend }（自由實驗的其他選項，選填）
 */
function ruleSummary(rules, opts) {
  const r = cleanRules(rules);
  const o = opts || {};
  const pattern = PATTERNS.includes(o.pattern) ? o.pattern : 'pair';
  const hard = [
    { id: 'length', text: '剛好四句，每句剛好七個漢字（不能有標點、空白、數字、羅馬字、襯字）' },
    { id: 'split', text: '每句照 2+2+3 構句，split 寫出切法，三段接起來要和那一句一樣' },
    { id: 'tailo', text: '每句附台羅：教育部方案（泉腔 ir、er、ere 也可以），一字一音節，音節都要合法' },
  ];
  if (pattern !== 'none') hard.push({ id: 'rhyme', text: `韻式：${patternText(pattern)}押不押照「押韻判定」` });
  if (r.tone === 'hard') hard.push({ id: 'tone', text: `句尾聲調：${describeTones().join('；')}` });
  if (r.mandarin) hard.push({ id: 'mandarin', text: '不可以用禁用的華語詞（兩個字以上：一、兩個照評分標準扣分（最多 3、2 分），三個以上一律 1 分；單字華語字只提醒）' });
  if (o.copyCheck !== false) hard.push({ id: 'copy', text: '不可以和資料庫裡的傳統歌連續五個字相同' });
  if (o.blend === 'all') hard.push({ id: 'blend', text: '每一項素材都要用進四句裡' });
  hard.push({ id: 'format', text: '歌名、白話翻譯要有；reference_id 要是這次給的參考歌（不參考時填 none）' });

  const prompt = [];
  if (r.tone === 'soft') prompt.push(...describeTones().map((t) => `句尾聲調（建議）：${t}`));
  if (r.nasal === 'merge' && pattern !== 'none') prompt.push('口音韻和鼻化韻最好分開押（i 配 i、inn 配 inn）');
  if (r.dict === 'on') prompt.push('句尾字優先從附錄二「常用韻腳字典」挑（字典只是建議，不在字典裡的字照樣可以用）');
  prompt.push('起興：先講眼前景物，再帶出心事；第 3 句轉折；語意通順、自然道地，不要為了押韻硬湊');
  return { hard, prompt, rhyme: pattern === 'none' ? [] : describeRhyme(r), pattern };
}

module.exports = {
  CHOICES, DEFAULT_RULES, PATTERNS, TONES_HIGH, TONES_LOW, NASAL_INITIALS,
  cleanRules, syllableParts, soundFinal, keyOfFinal, syllableKey, keyLabel, whyNot,
  judgePattern, toneRuleOf, tonesOf, toneText, toneFits, toneGroup,
  patternText, describeRhyme, describeTones, ruleSummary,
};
