/*
 * XB.meet — 版本 E「茶園相逢」（手機畫面與 api/duet.js 的 answer 玩法共用）
 *
 * 流程：觀眾選採茶阿妹或阿哥 → 系統扮另一方，先唱一葩老情歌給觀眾聽（OPENERS）→ 觀眾回答三個問題
 *       → 精靈替觀眾褒回去（一葩四句，接住那首老歌、把三個答案唱進去）→ 送一個詞到茶山。
 *
 * POOL：可以問的題目（XB.spirit 裡現行版不能略過的 12 題），每位觀眾隨機問 PICK 題。
 * PROMPTS：同一題在這裡的問法——改成對著「剛剛唱歌給你聽的那個人」說；選項不變，照 XB.spirit.question(id).chips。
 *   {ta} 是對方：觀眾當採茶阿妹時是「他」，當採茶阿哥時是「她」。
 * OPENERS：開場的老歌（js/meet-openers.js，由 tools/build-meet-openers.js 產生）；role 是唱的人，觀眾是另一方。
 *
 * 純 ES2020、無 import/export；瀏覽器以 <script> 載入（先載入 spirit-questions.js、meet-openers.js），Node 以 require 載入。
 */
(function (root) {
  'use strict';

  const node = typeof module !== 'undefined' && module.exports;
  const spirit = node ? require('./spirit-questions.js') : root.XB.spirit;
  const OPENERS = node ? require('./meet-openers.js') : root.XB.meetOpeners;

  const PICK = 3;
  const POOL = ['self', 'mood', 'identity', 'environment', 'emotion', 'nostalgia', 'wish', 'share', 'rhythm', 'time', 'daily', 'gift'];
  const PROMPTS = {
    self: '{ta}想多認識你。你會用哪一個詞形容自己給{ta}聽？',
    mood: '聽完{ta}的歌，你現在的心情是什麼？',
    identity: '{ta}問你是做什麼的，你會怎麼介紹自己？',
    environment: '{ta}想知道你住的地方是什麼樣子，你會怎麼說？',
    emotion: '你想讓{ta}知道，最近你心裡最常有的情緒是什麼？',
    nostalgia: '你想跟{ta}聊聊，你最懷念哪一段時光？',
    wish: '你想跟{ta}分享，你現在最希望實現的願望是什麼？',
    share: '{ta}問你：有開心的事，你第一個想告訴誰？',
    rhythm: '{ta}想知道你每天過得怎麼樣。你的生活節奏是？',
    time: '如果約{ta}見面，你會挑一天之中你最喜歡的什麼時候？',
    daily: '你想告訴{ta}，你每天最期待的事是什麼？',
    gift: '如果要送{ta}一個字，你會選什麼？'
  };

  function isRole(role) { return role === '哥' || role === '妹'; }

  /** 觀眾的角色 → 怎麼稱呼對方：觀眾是阿妹，對方是「他」；觀眾是阿哥，對方是「她」 */
  function ta(role) {
    return role === '哥' ? '她' : '他';
  }

  /** 題目 id ＋ 觀眾的角色 → 這一題的問法；不在 POOL 裡、角色不對回傳 null */
  function prompt(id, role) {
    if (typeof id !== 'string' || POOL.indexOf(id) < 0 || !isRole(role)) return null;
    return PROMPTS[id].split('{ta}').join(ta(role));
  }

  /** 題目 id ＋ 觀眾的角色 → { id, prompt, chips }（選項照 XB.spirit 的原題）；找不到回傳 null */
  function question(id, role) {
    const p = prompt(id, role);
    const q = p ? spirit.question(id) : null;
    return q ? { id: id, prompt: p, chips: q.chips } : null;
  }

  /** 隨機挑 PICK 題（不重複），照 POOL 的順序回傳 id；rnd 預設 Math.random（測試可以換） */
  function pick(rnd) {
    const r = typeof rnd === 'function' ? rnd : Math.random;
    const rest = POOL.slice();
    const chosen = [];
    while (chosen.length < PICK && rest.length) {
      const x = Number(r());
      const i = Math.min(rest.length - 1, Math.max(0, Math.floor((x >= 0 && x < 1 ? x : 0) * rest.length)));
      chosen.push(rest.splice(i, 1)[0]);
    }
    return POOL.filter(function (id) { return chosen.indexOf(id) >= 0; });
  }

  /** 這個角色唱的開場老歌（系統扮的那一方）：觀眾選阿妹 → openersFor('哥') */
  function openersFor(singerRole) {
    return OPENERS.filter(function (e) { return e.role === singerRole; });
  }

  /** 開場老歌的 id（'song:…'）→ 那一筆；找不到回傳 null */
  function opener(id) {
    for (const e of OPENERS) if (e.id === id) return e;
    return null;
  }

  const api = {
    PICK: PICK,
    POOL: POOL,
    PROMPTS: PROMPTS,
    OPENERS: OPENERS,
    ANSWER_MAX: spirit.ANSWER_MAX,
    ta: ta,
    prompt: prompt,
    question: question,
    pick: pick,
    openersFor: openersFor,
    opener: opener,
    answerLength: spirit.answerLength
  };

  root.XB = root.XB || {};
  root.XB.meet = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
