/*
 * XB.spirit — 相褒歌精靈的題目（手機遊戲、實驗室與伺服器的 lib/spirit 共用；原本的 api/spirit.js 2026-12-04 拿掉了）
 *
 * QUESTIONS：每題 { id, prompt, chips: [{ label, tags? }], free: true }
 *   - 題目與選項文字照使用者原稿
 *   - 觀眾先點一個選項，也可以改成自己寫（free）；自己寫的答案沒有標籤，交給精靈理解
 *   - tags 的鍵只用 moods、types（陣列）與 age（對歌的 persona_age）、job、voice（字串），
 *     值必須是 database/TAGS.md 的合法值
 * SETS／DEFAULT_SET／questionSet：手機上問哪一組題目（見 PHONE-SPEC.md「題目組」）；伺服器照樣認得全部的題目
 *   （原本的 15 題，加上談情版 ?v=love 的 4 題 love_*）
 * ANSWER_MAX／answerLength：自己寫的答案最多幾個字
 *
 * 純 ES2020、無 import/export；瀏覽器以 <script> 載入，Node 以 require 載入。
 */
(function (root) {
  'use strict';

  function chip(label, tags) {
    return tags ? { label: label, tags: tags } : { label: label };
  }
  function moods(v) { return { moods: [v] }; }
  function types(v) { return { types: [v] }; }

  const QUESTIONS = [
    {
      id: 'self',
      prompt: '如果用一個詞來形容自己，你會選擇什麼？',
      chips: [chip('溫柔'), chip('開朗', moods('歡喜')), chip('認真'), chip('害羞', moods('害羞')), chip('好奇'), chip('愛說笑', types('戲謔'))]
    },
    {
      id: 'mood',
      prompt: '如果用一個詞形容你現在的心情，你會選什麼？',
      chips: [chip('開心', moods('歡喜')), chip('平靜'), chip('疲累', moods('勞累')), chip('期待', moods('期待')), chip('想念', moods('思念')), chip('煩惱', moods('哀怨'))]
    },
    {
      id: 'identity',
      prompt: '你會用什麼身分來介紹現在的自己？',
      chips: [chip('學生', { age: '年輕人' }), chip('上班族', types('勞動')), chip('茶農', { job: '茶農' }), chip('照顧家人的人', types('家庭')), chip('退休的人', { age: '老人' }), chip('自由工作者')]
    },
    {
      id: 'environment',
      prompt: '你會用什麼詞來形容自己生活的環境？',
      chips: [chip('山林'), chip('城市'), chip('海邊'), chip('鄉下'), chip('熱鬧'), chip('安靜')]
    },
    {
      id: 'emotion',
      prompt: '最近最常出現在你心裡的情緒是什麼？',
      chips: [chip('快樂', moods('歡喜')), chip('焦慮', moods('哀怨')), chip('思念', moods('思念')), chip('感激'), chip('孤單', moods('哀怨')), chip('興奮', moods('歡喜'))]
    },
    {
      id: 'nostalgia',
      prompt: '你最懷念生活中的哪一段時光？',
      chips: [chip('童年'), chip('學生時代'), chip('和家人在一起', types('家庭')), chip('初戀', types('愛情')), chip('旅行的時候'), chip('剛開始工作', types('勞動'))]
    },
    {
      id: 'wish',
      prompt: '你現在最希望實現的一個願望是什麼？',
      chips: [chip('家人平安', types('家庭')), chip('遇到對的人', types('愛情')), chip('考試順利'), chip('去旅行'), chip('存到錢', types('勞動')), chip('做喜歡的事')]
    },
    {
      id: 'share',
      prompt: '如果有一件開心的事情發生，你第一個想告訴誰？',
      chips: [chip('家人', types('家庭')), chip('另一半', types('愛情')), chip('好朋友', types('戲謔')), chip('同學或同事'), chip('寵物'), chip('自己')]
    },
    {
      id: 'rhythm',
      prompt: '如果用一個詞形容你每天的生活節奏，你會選什麼？',
      chips: [chip('悠閒'), chip('忙碌', moods('勞累')), chip('規律'), chip('隨興'), chip('緊湊', moods('勞累')), chip('慢慢來')]
    },
    {
      id: 'time',
      prompt: '一天之中，你最喜歡什麼時候？',
      chips: [chip('清晨'), chip('中午'), chip('黃昏'), chip('深夜'), chip('下午'), chip('吃飯的時候')]
    },
    {
      id: 'daily',
      prompt: '你每天最期待的事情是什麼？',
      chips: [chip('吃飯'), chip('下班下課'), chip('睡覺'), chip('見到某個人', types('愛情')), chip('喝茶'), chip('運動')]
    },
    {
      id: 'gift',
      prompt: '如果要送給坪林一個字，你會選什麼？',
      chips: [chip('茶'), chip('山'), chip('水'), chip('雲'), chip('霧'), chip('心')]
    },
    {
      id: 'age',
      prompt: '你的年紀是？（可略過）',
      chips: [chip('15 歲以下', { age: '年輕人' }), chip('16–24 歲', { age: '年輕人' }), chip('25–39 歲', { age: '年輕人' }), chip('40–64 歲', { age: '中年' }), chip('65 歲以上', { age: '老人' })]
    },
    {
      id: 'gender',
      prompt: '你想用誰的口吻唱？（可略過）',
      chips: [chip('女生', { voice: '女聲' }), chip('男生', { voice: '男聲' }), chip('都可以')]
    },
    {
      id: 'home',
      prompt: '你住在哪裡？（可略過）',
      chips: [chip('坪林'), chip('新北其他地方'), chip('台北'), chip('其他縣市'), chip('國外')]
    },
    // ---- 談情（手機 ?v=love，第三組概念：扮成採茶男女談情）----
    {
      id: 'love_role',
      prompt: '走進茶園，你想當採茶的誰？',
      chips: [chip('採茶阿妹', { voice: '女聲', job: '茶農', types: ['愛情'] }), chip('採茶阿哥', { voice: '男聲', job: '茶農', types: ['愛情'] })]
    },
    {
      id: 'love_feel',
      prompt: '想起心裡那個人，你的心像什麼？',
      chips: [chip('小鹿亂撞', moods('害羞')), chip('一直想他', moods('思念')), chip('等不及見面', moods('期待')), chip('甜甜的', moods('歡喜')), chip('有點酸', moods('哀怨')), chip('想鬧鬧他', { moods: ['調侃'], types: ['戲謔'] })]
    },
    {
      id: 'love_place',
      prompt: '你們最常在哪裡遇見？',
      chips: [chip('茶園', types('愛情')), chip('溪邊', types('愛情')), chip('山路', types('愛情')), chip('廟口', types('愛情')), chip('市場', types('愛情')), chip('手機裡', types('愛情'))]
    },
    {
      id: 'love_say',
      prompt: '有一句話想對他說，卻說不出口，是什麼？',
      chips: [chip('我想你', moods('思念')), chip('等我', moods('期待')), chip('跟我走', types('愛情')), chip('你真好看', moods('害羞')), chip('一起喝茶', types('愛情')), chip('別走', moods('哀怨'))]
    }
  ];
  QUESTIONS.forEach(function (q) { q.free = true; });

  /** 題目 id → 題目；找不到回傳 null */
  function question(id) {
    for (const q of QUESTIONS) if (q.id === id) return q;
    return null;
  }

  /** 這個答案是不是某個選項；是的話回傳該選項，自己寫的回傳 null */
  function chipOf(id, answer) {
    const q = question(id);
    if (!q || typeof answer !== 'string') return null;
    const a = answer.trim();
    for (const c of q.chips) if (c.label === a) return c;
    return null;
  }

  // 題目組只挑子集合、不改題目；手機網址 ?set=short｜standard｜full 換組，沒給或認不得就用 DEFAULT_SET。
  // 每組都要有帶類型、情緒、年紀或工作、口吻標籤的題目（篩歌靠這些），題目照 QUESTIONS 的順序，可略過的自然排在最後。
  const SETS = {
    short: { label: '精簡', ids: ['mood', 'identity', 'wish', 'gift', 'gender'] },
    standard: { label: '標準', ids: ['self', 'mood', 'identity', 'environment', 'wish', 'share', 'gift', 'age', 'gender'] },
    full: { label: '完整', ids: QUESTIONS.filter(function (q) { return q.id.indexOf('love_') !== 0; }).map(function (q) { return q.id; }) },
    // 談情版（手機 ?v=love）：先選採茶阿哥或阿妹，再問三題心上人
    love: { label: '談情', ids: ['love_role', 'love_feel', 'love_place', 'love_say'] }
  };
  const DEFAULT_SET = 'standard';

  /** 組名 → { key, label, questions }；認不得的組名用 DEFAULT_SET */
  function questionSet(name) {
    const key = typeof name === 'string' && Object.prototype.hasOwnProperty.call(SETS, name) ? name : DEFAULT_SET;
    return { key: key, label: SETS[key].label, questions: SETS[key].ids.map(question) };
  }

  // 和伺服器 lib/spirit/filter.js 的 VISITOR_ANSWER_CHARS 一樣（超過的答案伺服器整個退回，不截短）
  const ANSWER_MAX = 10;

  /** 答案有幾個字：空白不算，罕用字、emoji 算一個（和伺服器的算法一樣） */
  function answerLength(text) {
    return Array.from(String(text == null ? '' : text).replace(/\s/g, '')).length;
  }

  const api = {
    QUESTIONS: QUESTIONS,
    SETS: SETS,
    DEFAULT_SET: DEFAULT_SET,
    ANSWER_MAX: ANSWER_MAX,
    question: question,
    questionSet: questionSet,
    answerLength: answerLength,
    chipOf: chipOf
  };

  root.XB = root.XB || {};
  root.XB.spirit = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
