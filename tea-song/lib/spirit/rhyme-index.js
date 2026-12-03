/*
 * 聲韻調索引（規格見 RULES-SPEC.md）：「押韻類＋聲調」→ 可以放在句尾的字與兩字詞。
 * 取代〈台北相褒歌傳習講義〉的「聲韻調索引」「韻母+@」查法，用在修正訊息（check.js）、系統指示的押韻表（prompt.js）
 * 與實驗室的「聲韻調查詢」。
 *
 * 來源都是 data.json：
 *   - 歌詞：每句句尾的字與兩字詞（有襯字的句子用去掉襯字的版本），以及每個字在歌裡的讀音與次數
 *   - rhymes：export-site.js 的韻腳表（全部的歌＋字典，每韻前 16 字；排在最前面，也帶「只在某個詞裡才這樣讀」的詞）
 *   - lexicon：華台對照裡的單字與兩字詞
 * 歌詞的讀音是逐字對齊算出來的，只在句中出現一次的讀音常是對齊的雜訊（伯 phik、凶 liong），
 * 所以不在韻腳表、沒當過句尾、也不在華台對照的，至少要在歌裡出現兩次才收。
 */
'use strict';

const { syllableInfo, splitSyllables } = require('./tailo-ext.js');
const rr = require('./rhyme-rules.js');
const { isBlockedWord } = require('./blocklist.js');
const { renderable } = require('./glyphs.js');
const { mandarinWords } = require('./mandarin.js');

// 不收的字：粗話（潲）、借音字（鰱 tāi、臨 liam、限 ān、輪 lián、部 phō、橊 luî）、
// 地名（坌）、手機可能顯示不出來的擴充字（𠠝）、地方寫法（絡 le）、盻。database/scripts/export-site.js 的韻腳表也用這份
const RHYME_SKIP = new Set(['潲', '鰱', '臨', '限', '輪', '部', '橊', '坌', '𠠝', '絡', '盻']);
const SOURCES = { song: '傳統歌詞', dict: '辭典' };
const ALL_TONES = [1, 2, 3, 4, 5, 6, 7, 8, 9];
const HINT_COUNT = 10;
// 只在句中出現過的歌詞讀音，至少要出現這麼多次才收
const MIN_COUNT = 2;
const HAN_RE = /^\p{Script=Han}$/u;
// 封鎖名單只看字本身；不讀環境變數，索引才不會因為部署設定而變
const NO_ENV = {};

function isHan(c) {
  return HAN_RE.test(c);
}

/** 參考歌的一句：有去掉襯字的版本就用它 */
function lyricOf(l) {
  return l && l.core && l.tailo_core ? { han: l.core, tailo: l.tailo_core } : { han: (l && l.han) || '', tailo: (l && l.tailo) || '' };
}

// 不收：BMP 以外的擴充字（𬦰、𨑨：手機可能顯示不出來，同 RHYME_SKIP 的 𠠝）；
// 華語字詞（他、很、我們…）與「不」：系統指示叫精靈避開，押韻表與修正提示就不要列；
// 手機與投影幕的字型畫不出來的字（glyphs.js；篰、箛）也不列
function usable(han) {
  const chars = Array.from(han);
  return chars.length && chars.every((c) => isHan(c) && c.codePointAt(0) <= 0xffff) && !chars.some((c) => RHYME_SKIP.has(c))
    && !isBlockedWord(han, NO_ENV) && !chars.includes('不') && !mandarinWords(han).length && renderable(han);
}

function build(data) {
  const d = data || {};
  const map = new Map();
  // han＋讀音 → 項目。info 是最後一個音節的 syllableInfo
  function entry(han, syllables, info) {
    if (!info || !usable(han)) return null;
    const tailo = syllables.join('-');
    const key = `${han}|${tailo}`;
    if (!map.has(key)) {
      map.set(key, {
        han, tailo, kind: Array.from(han).length === 1 ? 'char' : 'word',
        rhyme: info.rhyme, cls: rr.rhymeClass(info.rhyme), tone: info.tone,
        end: 0, count: 0, word: null, rank: Infinity, dict: false,
      });
    }
    return map.get(key);
  }

  // 歌詞：逐字讀音的次數、句尾的字與兩字詞
  for (const s of d.songs || []) {
    for (const st of s.stanzas || []) {
      for (const raw of st || []) {
        const l = lyricOf(raw);
        const chars = Array.from(l.han).filter(isHan);
        const syls = splitSyllables(l.tailo);
        if (!chars.length || chars.length !== syls.length) continue;
        const infos = syls.map(syllableInfo);
        chars.forEach((c, i) => {
          const e = infos[i] && entry(c, [infos[i].syllable], infos[i]);
          if (e) e.count++;
        });
        const n = chars.length - 1;
        // 疊字的句尾（直溜溜）不是押韻用的字
        if (n < 1 || chars[n] === chars[n - 1] || !infos[n]) continue;
        const last = entry(chars[n], [infos[n].syllable], infos[n]);
        if (last) last.end++;
        if (infos[n - 1]) {
          const w = entry(chars[n - 1] + chars[n], [infos[n - 1].syllable, infos[n].syllable], infos[n]);
          if (w) w.end++;
        }
      }
    }
  }

  // 韻腳表：依押韻類合併後的順序就是排名（類本身的韻腳在前）
  for (const g of rr.groupRhymeTable(d.rhymes || {})) {
    g.list.forEach(([c, t, w], i) => {
      const info = syllableInfo(t);
      const e = info && entry(c, [info.syllable], info);
      if (!e) return;
      e.rank = Math.min(e.rank, i);
      if (w) e.word = w;
    });
  }

  // 華台對照：單字與兩字詞
  for (const [, tw, tl] of d.lexicon || []) {
    const chars = Array.from(String(tw || ''));
    const syls = splitSyllables(String(tl || ''));
    if (!chars.length || chars.length > 2 || chars.length !== syls.length) continue;
    const infos = syls.map(syllableInfo);
    if (infos.some((x) => !x)) continue;
    const e = entry(chars.join(''), infos.map((x) => x.syllable), infos[infos.length - 1]);
    if (e) e.dict = true;
  }

  const byClass = new Map();
  for (const e of map.values()) {
    if (e.rank === Infinity && !e.end && !e.dict && e.count < MIN_COUNT) continue;
    e.source = e.count || e.end ? 'song' : 'dict';
    if (!byClass.has(e.cls)) byClass.set(e.cls, []);
    byClass.get(e.cls).push(e);
  }
  // 排序：韻腳表的排名 → 在句尾出現的次數 → 華台對照的在只在句中出現的前面（的 ê、會 ē 這類虛詞排後面）
  // → 在歌裡出現的次數 → 傳統歌詞在辭典前
  const order = (a, b) => (a.rank - b.rank) || (b.end - a.end) || (b.dict - a.dict) || (b.count - a.count)
    || ((a.source === 'song' ? 0 : 1) - (b.source === 'song' ? 0 : 1)) || (a.han < b.han ? -1 : a.han > b.han ? 1 : 0);
  for (const list of byClass.values()) list.sort(order);
  return byClass;
}

// 每份資料只建一次
const indexes = new WeakMap();
function indexOf(data) {
  const d = data && typeof data === 'object' ? data : {};
  if (!indexes.has(d)) indexes.set(d, build(d));
  return indexes.get(d);
}

/**
 * 使用者打的韻（韻母 ai、ue、ing、eh，或整個音節 lâi、tsai）→ 押韻類；認不得回傳 null
 */
function parseRhyme(input) {
  const s = String(input == null ? '' : input).trim().toLowerCase().replace(/^-+/, '');
  if (!s) return null;
  const info = syllableInfo(s);
  return info ? rr.rhymeClass(info.rhyme) : null;
}

function cleanTones(tones) {
  const list = (Array.isArray(tones) ? tones : []).map(Number).filter((t) => ALL_TONES.includes(t));
  return list.length ? [...new Set(list)].sort((a, b) => a - b) : ALL_TONES.slice();
}

function publicEntry(e) {
  const out = { han: e.han, tailo: e.tailo, tone: e.tone, rhyme: e.rhyme, end: e.end, count: e.count, source: e.source };
  if (e.word) out.word = e.word;
  return out;
}

/**
 * 查詢 → { cls（押韻類，認不得為 null）, label（例如「e 韻（含 eh）」）, members（類裡有的韻腳）, tones,
 *          chars: [{ han, tailo, tone, rhyme, end（在句尾出現幾次）, count（在歌裡出現幾次）, source（'song'｜'dict'）, word? }],
 *          words: [同上，兩字詞] }
 * query：{ rhyme（韻母或音節，見 parseRhyme；也可以直接給押韻類）, tones（聲調陣列，預設全部）, limit（每種最多幾個，預設不限）,
 *          source（'song'｜'dict'，預設都要） }
 */
function lookup(data, query) {
  const q = query || {};
  const cls = parseRhyme(q.rhyme);
  const tones = cleanTones(q.tones);
  const empty = { cls, label: cls ? rr.classLabel(cls, [cls]) : '', members: cls ? [cls] : [], tones, chars: [], words: [] };
  const list = cls ? indexOf(data).get(cls) : null;
  if (!list) return empty;
  const members = rr.classMembers(cls, list.map((e) => e.rhyme));
  const pick = (kind) => {
    const out = list.filter((e) => e.kind === kind && tones.includes(e.tone) && (!q.source || e.source === q.source));
    return (Number.isInteger(q.limit) && q.limit >= 0 ? out.slice(0, q.limit) : out).map(publicEntry);
  };
  return { cls, label: rr.classLabel(cls, members), members, tones, chars: pick('char'), words: pick('word') };
}

/** 索引裡有的押韻類（照字母排） */
function classes(data) {
  return [...indexOf(data).keys()].sort();
}

/** 一個字或詞給人看的寫法：「年 liân（少年）」 */
function entryText(e) {
  return `${e.han} ${e.tailo}${e.word ? `（${e.word}）` : ''}`;
}

/**
 * 修正訊息用的一句提示：「；e 韻、第 1、5、8 聲可用：茶 tê、家 ke、…」（tones 沒給就不分聲調：「；e 韻可用：…」）
 * 查不到字回傳 ''
 */
function hint(data, cls, tones, n) {
  const r = lookup(data, { rhyme: cls, tones: tones || undefined, limit: n || HINT_COUNT });
  if (!r.chars.length) return '';
  const head = tones && tones.length ? `${r.cls} 韻、第 ${cleanTones(tones).join('、')} 聲可用` : `${r.cls} 韻可用`;
  return `；${head}：${r.chars.map(entryText).join('、')}`;
}

/**
 * 系統指示的押韻表：每個押韻類一行，分成起懸調與仄聲兩欄 → [{ cls, label, high: [字], low: [字] }]（只收字）
 */
function table(data, opts) {
  const o = opts || {};
  const limit = o.limit || 12;
  const r = rr.rulesOf(o.rules);
  return classes(data).map((cls) => {
    const high = lookup(data, { rhyme: cls, tones: r.tonesHigh, limit });
    const low = lookup(data, { rhyme: cls, tones: r.tonesLow, limit });
    return { cls, label: high.label, high: high.chars, low: low.chars };
  }).filter((row) => row.high.length || row.low.length);
}

module.exports = { RHYME_SKIP, SOURCES, HINT_COUNT, parseRhyme, lookup, classes, entryText, hint, table };
