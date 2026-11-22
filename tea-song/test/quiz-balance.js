/*
 * 測驗平衡檢查：四題選擇題共 4^4 = 256 種選法，每首歌會被選中幾次
 * 執行：node test/quiz-balance.js
 *
 * 兩欄：沒填簡答（不給詞），以及三題簡答都略過（只有預設詞 茶／鳥／青；預設詞不加分，兩欄應該一樣）。
 * 新增歌曲或改了 songs.js 的 quiz.fit／near 之後跑一次。沒填簡答時有歌從沒被選中，回傳 1。
 */
'use strict';

const path = require('node:path');
const dict = require(path.join(__dirname, '..', 'js', 'dict.js'));
const { songs } = require(path.join(__dirname, '..', 'js', 'songs.js'));
const quiz = require(path.join(__dirname, '..', 'js', 'quiz.js'));

const opts = quiz.QUESTIONS.map((q) => q.options.map((o) => o.id));
const playable = songs.filter(quiz.hasQuiz);
const skippedWords = quiz.collectWords({ find: '', sound: '', color: '' }, dict);

function tally(words) {
  const wins = new Map(playable.map((s) => [s.id, 0]));
  let total = 0;
  for (const a of opts[0]) for (const b of opts[1]) for (const c of opts[2]) for (const d of opts[3]) {
    const r = quiz.pick(songs, { mood: a, together: b, express: c, value: d }, words);
    total++;
    if (r) wins.set(r.song.id, wins.get(r.song.id) + 1);
  }
  return { wins, total };
}

const none = tally([]);
const skipped = tally(skippedWords);
const cell = (t, id) => {
  const n = t.wins.get(id);
  return String(n).padStart(3) + ' ' + ((n / t.total) * 100).toFixed(1).padStart(5) + '%';
};

console.log('選法 ' + none.total + ' 種、歌 ' + playable.length + ' 首（平均每首 ' + (100 / playable.length).toFixed(1) + '%）');
console.log('       沒填簡答     三題都略過（' + skippedWords.map((w) => w.tw).join('、') + '）');
for (const s of playable) {
  const pct = (none.wins.get(s.id) / none.total) * 100;
  const bar = '█'.repeat(Math.round(pct));
  console.log(s.id + '  ' + cell(none, s.id) + '   ' + cell(skipped, s.id) + '  ' + bar + '  ' + s.title + '（' + s.quiz.persona + '）');
}

const never = playable.filter((s) => none.wins.get(s.id) === 0);
if (never.length) {
  console.log('FAIL: 沒填簡答時從沒被選中：' + never.map((s) => s.id).join('、'));
  process.exit(1);
}
console.log('OK: 每首歌都選得到');
