/*
 * 開跑前的預估：要生成幾首、呼叫幾次、大概花多少錢。
 * token 數用實際要送出的訊息字數換算。換算比例取自一次真的生成（tools/samples-out/personal.json）：
 * 系統指示 13030 字 → 14296 token、使用者訊息 6002 字 → 6443 token（約 1.1 token／字）、輸出 1786 token（effort medium）。
 */
'use strict';

const { PRICE } = require('./metrics.js');

const SCENARIOS = {
  low: {
    tokensPerChar: 1.0,
    genOutput: 1000, // 生成的 effort 跟網站一樣（SPIRIT_EFFORT，預設 low），low 的輸出通常比 medium 的 1786 少
    attempts: [0.8, 0.2, 0], // 一次就過、修 1 次、修 2 次的比例
    cacheMiss: 0, // 除了第一批同時送出的請求，系統指示都從快取讀
    judgeOutBase: 600,
    judgeOutPerSong: 400, // 每首要填逐項判斷（2+2+3、押韻、華語詞、語意怪、亮點）再給分
    judgeRetry: 0,
  },
  high: {
    tokensPerChar: 1.25,
    genOutput: 3500,
    attempts: [0.3, 0.4, 0.3],
    cacheMiss: 0.1,
    judgeOutBase: 2500,
    judgeOutPerSong: 1000,
    judgeRetry: 0.1,
  },
};
const REPAIR_TOKENS = 300;

function usd(tokens, perMillion) {
  return (tokens * perMillion) / 1e6;
}

/** 一首歌的期望費用（不含系統指示的快取寫入） */
function songCost(sc, sysTok, userTok) {
  let total = 0;
  sc.attempts.forEach((p, i) => {
    let c = 0;
    for (let j = 0; j <= i; j++) {
      const uncached = userTok + j * (sc.genOutput + REPAIR_TOKENS); // 修正時之前的回應與錯誤清單也算輸入
      c += usd(sysTok, PRICE.cache_read) + usd(uncached, PRICE.input) + usd(sc.genOutput, PRICE.output);
    }
    total += p * c;
  });
  return total;
}

function meanAttempts(sc) {
  return sc.attempts.reduce((a, p, i) => a + p * (i + 1), 0);
}

/**
 * input：{ systemChars, genUserChars: [每首的使用者訊息字數], judgeSystemChars,
 *          judgeBatches: [{ messageChars, songs }], concurrency }
 */
function estimate(input) {
  const gens = input.genUserChars || [];
  const batches = input.judgeBatches || [];
  const out = {
    songs: gens.length,
    genCalls: { min: gens.length, max: gens.length * 3 },
    judgeCalls: { min: batches.length, max: batches.length * 2 },
    judgedSongs: batches.reduce((a, b) => a + b.songs, 0),
    cost: {},
  };
  for (const [name, sc] of Object.entries(SCENARIOS)) {
    const f = sc.tokensPerChar;
    const sysTok = (input.systemChars || 0) * f;
    let gen = gens.reduce((a, chars) => a + songCost(sc, sysTok, chars * f), 0);
    if (gens.length) {
      const calls = gens.length * meanAttempts(sc);
      const writes = Math.min(input.concurrency || 1, calls) + sc.cacheMiss * calls;
      gen += writes * usd(sysTok, PRICE.cache_write_1h - PRICE.cache_read);
    }
    const judge = batches.reduce((a, b) => {
      const inTok = ((input.judgeSystemChars || 0) + b.messageChars) * f;
      const outTok = sc.judgeOutBase + sc.judgeOutPerSong * b.songs;
      return a + (1 + sc.judgeRetry) * (usd(inTok, PRICE.input) + usd(outTok, PRICE.output));
    }, 0);
    out.cost[name] = { gen, judge, total: gen + judge };
  }
  return out;
}

function money(x) {
  return `US$${x.toFixed(2)}`;
}

/** 印給人看的幾行 */
function formatEstimate(est, ctx) {
  const c = ctx || {};
  const lines = [
    `預估（${c.fake ? '假模型，不連網、不花錢；下面的費用是換成真的模型時的估計' : `模型 ${c.model || 'claude-opus-5-5'}`}` +
      (c.efforts ? `；effort：生成 ${c.efforts.generate}、評審 ${c.efforts.judge}` : '') + '）',
    `  生成：${c.methods} 種方法 × ${c.profiles} 位觀眾 = ${c.total != null ? c.total : est.songs} 首` +
      (c.total != null && c.total !== est.songs ? `（這次還要跑 ${est.songs} 首）` : '') +
      `；模型呼叫 ${est.genCalls.min}–${est.genCalls.max} 次（每首最多修正 2 次）`,
    `  評審：${est.judgeCalls.min} 次（不合格會重評，最多 ${est.judgeCalls.max} 次）；共評 ${est.judgedSongs} 首，其中 ${c.controls || 0} 首是傳統歌對照組`,
    `  估計費用：${money(est.cost.low.total)} – ${money(est.cost.high.total)}` +
      `（生成 ${money(est.cost.low.gen)} – ${money(est.cost.high.gen)}、評審 ${money(est.cost.low.judge)} – ${money(est.cost.high.judge)}）`,
    `  假設：每字 ${SCENARIOS.low.tokensPerChar}–${SCENARIOS.high.tokensPerChar} token；每次生成輸出 ${SCENARIOS.low.genOutput}–${SCENARIOS.high.genOutput} token；` +
      `平均嘗試 ${meanAttempts(SCENARIOS.low).toFixed(1)}–${meanAttempts(SCENARIOS.high).toFixed(1)} 次；系統指示快取（1 小時）幾乎都讀得到。`,
    `  價格（每百萬 token）：輸入 $${PRICE.input}、輸出 $${PRICE.output}、快取讀取 $${PRICE.cache_read}、快取寫入 $${PRICE.cache_write_1h}。`,
  ];
  return lines;
}

module.exports = { estimate, formatEstimate, SCENARIOS };
