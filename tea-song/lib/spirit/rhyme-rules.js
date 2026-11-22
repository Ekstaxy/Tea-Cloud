/*
 * 押韻與句尾聲調的判定（規格見 RULES-SPEC.md）：把韻腳（tailo-ext.js 的 syllableInfo().rhyme，已經去掉 a 前的介音）
 * 再化簡成「押韻類」，同一類就算押韻。check.js、prompt.js、rhyme-index.js、lab-free.js 都從這裡拿，
 * 改設定只要改 RHYME_RULES。
 */
'use strict';

const RHYME_RULES = Object.freeze({
  checkedH: true,  // -h 入聲和同韻的非入聲算押（e＝eh）；-p、-t、-k 不算
  // 口音韻和鼻化韻算押（i＝inn）：評分標準「這次判算押」。〈台北相褒歌傳習講義〉的「分開押」只寫進指示當建議
  nasal: true,
  iauIo: false,    // -iau（化簡後是 au）和 -io 算不算押
  // 句尾聲調（〈台北相褒歌傳習講義〉）：第 2、4 句起懸調，第 3 句仄聲，第 1 句不限。評分標準沒有這一項，只提醒、不退回
  tonesHigh: Object.freeze([1, 5, 8]),
  tonesLow: Object.freeze([2, 3, 4, 7]),
});
// 同樣多句同類時，偏好傳統押韻的位置（第 1、2、4 句，0 起算）
const TRADITIONAL = [0, 1, 3];
// 押韻完整的韻式：四句同韻，或前二後二（使用者決定 AABB 和 AAAA 一樣算四句都押）
const COMPLETE_PATTERNS = Object.freeze(['AAAA', 'AABB']);

function rulesOf(rules) {
  return Object.assign({}, RHYME_RULES, rules || {});
}

/** 韻腳 → 押韻類（也是一個韻腳，例如 eh → e）；不是字串回傳 null */
function rhymeClass(rhyme, rules) {
  if (typeof rhyme !== 'string' || !rhyme) return null;
  const r = rulesOf(rules);
  let k = rhyme;
  if (r.checkedH && k.length > 1 && k.endsWith('h')) k = k.slice(0, -1);
  if (r.nasal && k.length > 2 && k.endsWith('nn')) {
    k = k.slice(0, -2);
    // 台羅的 onn 是 oo（ɔ）的鼻化，不是 o 的
    if (k === 'o') k = 'oo';
  }
  // iau 已經化簡成 au，所以 io 算押時就併進 au（連帶 au 也和 io 押，和介音規則一致）
  if (r.iauIo && k === 'io') k = 'au';
  return k;
}

/** 兩個韻腳算不算押韻 */
function rhymesWith(a, b, rules) {
  const ka = rhymeClass(a, rules);
  return ka !== null && ka === rhymeClass(b, rules);
}

/**
 * 兩個不押的韻腳「差在哪一條規則」（給修正訊息用，讓精靈知道為什麼不算押）；不是這幾種近似的情況回傳 ''
 */
function whyNot(a, b, rules) {
  const r = rulesOf(rules);
  const ka = rhymeClass(a, r);
  const kb = rhymeClass(b, r);
  if (!ka || !kb || ka === kb) return '';
  const oral = (k) => (k.endsWith('nn') ? k.slice(0, -2) : k);
  if (!r.nasal && oral(ka) === oral(kb)) {
    const [o, n] = ka.endsWith('nn') ? [kb, ka] : [ka, kb];
    return `口音韻和鼻音韻分開押，${o} 不配 ${n}`;
  }
  if (!r.iauIo && [ka, kb].sort().join() === 'au,io') return '-iau 和 -io 不押';
  const stem = (k) => k.replace(/[ptk]$/, '');
  if (stem(ka) === stem(kb) && (ka !== stem(ka) || kb !== stem(kb))) return '-p、-t、-k 收尾的入聲字不和舒聲字押';
  const vowels = /^[aeiou]+$/;
  if (vowels.test(ka) && vowels.test(kb) && (ka.replace(/^[iu]/, '') === kb || kb.replace(/^[iu]/, '') === ka)) {
    return '介音 i、u 只有在 a 前面不算，ue 和 e、ui 和 i 不押';
  }
  return '';
}

/**
 * 四句的押韻類（算不出為 null）→ 韻式：
 *   'AAAA' 四句同韻｜'AABB' 前二後二｜'AAA' 剛好三句同韻｜'ABAB'｜'ABBA'｜'AA' 其他只有兩句同韻｜'none' 四句都不同；
 *   不是四句、或四句都算不出回傳 null。有句子算不出時只認得 AAA、AA、none（湊不成完整的韻式）
 */
function rhymePattern(classes) {
  if (!Array.isArray(classes) || classes.length !== 4) return null;
  const known = classes.filter(Boolean);
  if (!known.length) return null;
  const largest = Math.max(...known.map((k) => known.filter((x) => x === k).length));
  const [a, b, c, d] = classes;
  if (known.length === 4) {
    if (largest === 4) return 'AAAA';
    if (a === b && c === d) return 'AABB';
    if (largest === 3) return 'AAA';
    if (a === c && b === d) return 'ABAB';
    if (a === d && b === c) return 'ABBA';
  }
  if (largest >= 3) return 'AAA';
  return largest === 2 ? 'AA' : 'none';
}

/**
 * 每句的韻腳（算不出為 null）→ 押韻類相同的最大一組：
 * { target（押韻類）, count（這一組的句數）, anchor（基準句，這一組的第一句）, lines（這一組的句子）,
 *   off（算得出韻腳、但不在這一組的句子）, unknown（算不出韻腳的句子）, classes（每句的押韻類）,
 *   pattern（rhymePattern）, complete（AAAA 或 AABB）, rhyming（押在韻式裡的句子：完整時四句，不然是最大一組） }，
 * 句子都是 0 起算。一樣大時取含第 1、2、4 句較多的，再取先出現的（AABB 因此是第 1、2 句那一組）。全部算不出回傳 null。
 */
function rhymeGroups(rhymes, rules) {
  const classes = (Array.isArray(rhymes) ? rhymes : []).map((r) => rhymeClass(r, rules));
  const groups = new Map();
  classes.forEach((k, i) => {
    if (!k) return;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(i);
  });
  if (!groups.size) return null;
  const trad = (idx) => idx.filter((i) => TRADITIONAL.includes(i)).length;
  let best = null;
  for (const [target, lines] of groups) {
    if (!best || lines.length > best.lines.length || (lines.length === best.lines.length && trad(lines) > trad(best.lines))) {
      best = { target, lines };
    }
  }
  const pattern = rhymePattern(classes);
  const complete = COMPLETE_PATTERNS.includes(pattern);
  return {
    target: best.target,
    count: best.lines.length,
    anchor: best.lines[0],
    lines: best.lines,
    off: classes.map((k, i) => (k && k !== best.target ? i : -1)).filter((i) => i >= 0),
    unknown: classes.map((k, i) => (k ? -1 : i)).filter((i) => i >= 0),
    classes,
    pattern,
    complete,
    rhyming: complete ? [0, 1, 2, 3] : best.lines,
  };
}

/** 第幾句（0 起算）的句尾要什麼聲調 → 'high'（第 2、4 句）｜'low'（第 3 句）｜null（第 1 句，不限） */
function toneRuleOf(index) {
  if (index === 1 || index === 3) return 'high';
  if (index === 2) return 'low';
  return null;
}

/** 聲調規則 → 聲調陣列；null（不限）回傳 null */
function tonesOf(rule, rules) {
  const r = rulesOf(rules);
  if (rule === 'high') return r.tonesHigh.slice();
  if (rule === 'low') return r.tonesLow.slice();
  return null;
}

/** 第 index 句（0 起算）的句尾聲調合不合講義的建議（只提醒，不算分）：true／false；第 1 句或聲調不明回傳 null */
function toneFits(tone, index, rules) {
  const tones = tonesOf(toneRuleOf(index), rules);
  if (!tones || !Number.isInteger(tone)) return null;
  return tones.includes(tone);
}

/** 聲調陣列 → 給人看的說法，例如 [1, 5, 8] →「第 1、5 聲，或入聲第 8 聲」 */
function toneText(tones) {
  const list = Array.isArray(tones) ? tones : [];
  const open = list.filter((t) => t !== 4 && t !== 8);
  const checked = list.filter((t) => t === 4 || t === 8);
  const parts = [];
  if (open.length) parts.push(`第 ${open.join('、')} 聲`);
  if (checked.length) parts.push(`入聲第 ${checked.join('、')} 聲`);
  return parts.join('，或');
}

/** 一個押韻類包含哪些韻腳（keys 裡的；類本身排第一） */
function classMembers(cls, keys, rules) {
  const list = [...new Set((keys || []).filter((k) => rhymeClass(k, rules) === cls))];
  return list.sort((a, b) => (a === cls ? -1 : b === cls ? 1 : a < b ? -1 : a > b ? 1 : 0));
}

/** 押韻類的標示，例如「e 韻（含 eh）」；members 是 classMembers 的結果 */
function classLabel(cls, members) {
  const extra = (members || []).filter((m) => m !== cls);
  return extra.length ? `${cls} 韻（含 ${extra.join('、')}）` : `${cls} 韻`;
}

/**
 * 押韻表（data.rhymes：韻腳 → [[字, 台羅, 詞?]]）依押韻類合併 → [{ key（押韻類）, members（併進來的韻腳，key 在前）, list }]
 * 類的順序照表裡第一次出現的順序；list 是各韻腳的字接在一起（key 的在前）
 */
function groupRhymeTable(table, rules) {
  const out = new Map();
  for (const key of Object.keys(table || {})) {
    const k = rhymeClass(key, rules) || key;
    if (!out.has(k)) out.set(k, { key: k, members: [] });
    out.get(k).members.push(key);
  }
  return [...out.values()].map((g) => {
    const members = [...g.members].sort((a, b) => (a === g.key ? -1 : b === g.key ? 1 : 0));
    return { key: g.key, members, list: members.flatMap((m) => table[m] || []) };
  });
}

/** 押韻判定的說明（給精靈的系統指示與實驗室的規則表；跟著設定變） */
function describeRules(rules) {
  const r = rulesOf(rules);
  return [
    `a 前面的介音 i、u 不算（suann 和 sann 都是 ${r.nasal ? 'a 韻（含 ann）' : 'ann 韻'}、tsiau 和 tsau 都是 au 韻）`,
    r.checkedH
      ? '-h 收尾的入聲字和同韻的字算押（tê 和 pe̍h、hue 和 gue̍h、ka 和 tsiah）；-p、-t、-k 收尾的不算（tsa̍p 和 tsa 不押）'
      : '-h 收尾的入聲字和不是入聲的字不押（tê 和 pe̍h 不押）',
    r.nasal
      ? '口音韻和鼻化韻算押（kînn 和 i、tshenn 和 tê、suann 和 ka）；onn 是 oo 的鼻化，和 oo 押、不和 o 押；-m、-n、-ng 是韻尾，不能省（tshân 和 suann 不押、kang 和 kan 不押）'
      : '口音韻和鼻音韻分開押：i 不配 inn、a 不配 ann、e 不配 enn、ai 不配 ainn（kînn 和 i 不押、suann 和 ka 不押）；-m、-n、-ng 是韻尾，也要一樣（tshân 和 suann 不押、kang 和 kan 不押）',
    r.iauIo ? '-iau 和 -io 算押（tsiau 和 tshiò 押）' : '-iau 和 -io 不押（tsiau 和 tshiò 不押）',
    '其他部分要完全一樣：hue 是 ue 韻、tê 是 e 韻，兩個不押；ui 和 i 不押',
    '同一個字押兩次可以',
  ];
}

/** 句尾聲調的傳統習慣（同上，跟著設定變；程式只提醒，不退回） */
function describeTones(rules) {
  const r = rulesOf(rules);
  return [
    `第 2、4 句的句尾用起懸調：${toneText(r.tonesHigh)}`,
    `第 3 句的句尾用仄聲：${toneText(r.tonesLow)}（第 3 句一樣要押韻）`,
    '第 1 句的句尾不限聲調',
  ];
}

/** 押韻的傳統習慣（〈台北相褒歌傳習講義〉；程式不檢查，只寫進指示當建議） */
function describePreferences(rules) {
  const r = rulesOf(rules);
  return r.nasal ? ['講義建議：口音韻和鼻化韻挑得到就分開押（i 配 i、inn 配 inn）；程式不檢查'] : [];
}

module.exports = {
  RHYME_RULES, TRADITIONAL, COMPLETE_PATTERNS, rulesOf, rhymeClass, rhymesWith, whyNot, rhymePattern, rhymeGroups,
  toneRuleOf, tonesOf, toneFits, toneText, classMembers, classLabel, groupRhymeTable, describeRules, describeTones, describePreferences,
};
