/*
 * /api/admin：工作人員的後台（admin.html）。CENTRAL-SPEC.md「後台 /admin」。
 *   GET   後台要看的全部狀態（目前的歌、之前幾首、待寫、詞庫、最常出現、版面、紀錄、演唱者字卡的歌單 sing）；也用來確認密碼
 *   POST  { action, … }（Content-Type: application/json，最多 4 KB）：
 *           add            { words: "茶 霧" | ["茶","霧"] }  給詞（和觀眾的詞走同一條路，每個詞最多 4 個字、一次最多 10 個）
 *           remove_preview { word }                        拿掉之前先看：詞庫幾筆、待寫有沒有、哪些歌用到
 *           remove         { word, dropSong }              拿掉一個詞（所有的；dropSong：用到它的歌一起撤下）
 *           remove_many_preview { words: [...] }            一次拿掉好幾個詞之前先看（2026-12-05）：每個詞詞庫幾筆、還在等幾筆、
 *                                                          在不在待寫；哪些歌用到（哪一首、用到哪幾個詞）
 *           remove_many    { words: [...], dropSong, block } 一次拿掉勾選的詞（最多 50 個，REMOVE_MANY_MAX；每個詞和 remove 一樣，還在等的 15 秒那幾筆
 *                                                          也一起拿掉、像取消一樣不算進累計數；詞庫版本只加一；讀 1 次＋寫 1 個 MULTI，
 *                                                          後台紀錄只記數量不記詞）。block（預設 true）：false = 觀眾馬上可以再送這些詞
 *                                                          （還是擋正在寫的歌；測試用）。回 found：真的在詞庫裡的有幾個
 *           cancel         { word }                        取消觀眾剛送來、還在等（15 秒）的那幾筆：像沒送過一樣；
 *                                                          已經上投影幕了 → 409（要拿掉請用 remove）
 *           drop_song      { at }                          撤下一首（目前這首、輪流的之前幾首，或 archive 裡更早的）
 *           refresh        {}                              馬上寫一首新歌（不管 30 秒與冷卻，但照樣要拿生成鎖）
 *           display        { mode: full|half, black?, pot? } 投影幕版面（pot 照收照存，投影端從 2026-12-03 起不看）
 *           songs          { offset?, limit? }             以往的歌（archive）
 *           reset          { songs, words, confirm: "清空" } 清空重新開始（2026-12-05）：songs 清掉目前的歌、輪流的、以往的歌；
 *                                                          words 清掉詞庫、累計數、次數、待寫。至少勾一個；confirm 一定要是工作人員打的「清空」，
 *                                                          不然 400。先備份（30 天）再清；全部工作人員共用，60 秒內只能清一次（429）；
 *                                                          投影幕正在寫歌 → 409（寫好再清）
 *         演唱者字卡（/sing）的歌單（2026-12-06；lib/spirit/sing.js，CENTRAL-SPEC.md「演唱者字卡的歌單」）。每一個成功的寫入都 rev 加一、
 *         回 { ok: true, rev, sing（同 GET 的 sing） }，後台頁面再用 BroadcastChannel 'xb-sing' 告訴同一個瀏覽器開著的 /sing：
 *           sing_order     { keys: [...], rev? }             整個清單（唱哪幾首、什麼順序，最多 40 首）。重複的 → 400
 *                                                          （格式不對 400；找不到 409 附最新的 sing）；帶 rev 而且不是目前的 → 409（別人剛改過，回最新的 sing）。從清單拿掉的自己的歌、
 *                                                          投影幕的抄本內容留著（可以再加回來）
 *           sing_add_stage { at, role? }                    把投影幕的一首（目前的、輪流的、archive 裡的）抄進歌單、加在最後面；
 *                                                          已經抄過就直接加回清單（有帶 role 就照新的改誰唱，null＝不指定；沒帶照舊）；
 *                                                          已經在清單裡 → 200 already（不改）；找不到 404。後台從「以往的歌」（songs）挑一首、選誰唱再送
 *           sing_custom    { id?, song }                    新增（沒有 id，加在最後面）或修改（有 id）我們自己的歌；檢查不過 → 422
 *                                                          { error（第一個原因）, problems: [{ field, line?, reason }], warnings }
 *           sing_remove    { key }                          刪掉：從清單拿掉，自己的歌、投影幕的抄本連內容一起刪（書上的歌可以再加回來）
 *         改歌單要拿 xb:sing:lock（5 秒）：別的工作人員正在改 → 409，再按一次就好
 * 密碼：環境變數 SPIRIT_ADMIN_KEY（8 個字以上、只用英文字母數字和符號；沒設定、太短或有中文等字，後台一律 503，不會變成不用密碼）。
 *   只收 X-Admin-Key 標頭（不收網址、不收 body），先各自 SHA-256 再 timingSafeEqual 比對。
 *   擋猜密碼（同一個 IP；計數放在 Redis，key 是 IP 的 HMAC，另外這個執行個體的記憶體也算一份）：
 *     - 每一個帶密碼的請求（對的錯的都算）先 INCR xb:admin:try（一分鐘），超過 120 次 → 429。
 *       比對之前就算進去，所以一次同時送很多個也只有前 120 個會真的比對（其他的不管對錯都是 429，看不出對錯）。
 *     - 打錯的再記 xb:admin:bad:m／h：一分鐘 10 次或一小時 30 次 → 429（猜對也一樣擋；一小時的那種 Retry-After 3600）。
 *   沒帶標頭的 401 不算（爬蟲不會吃掉現場的額度）。
 * 回應都是 JSON、Cache-Control: no-store；網址帶查詢字串一律 400（不讀密碼、不碰 Redis）。
 * 不給 CORS 標頭：別的網站送不出 X-Admin-Key 或 application/json。
 * log 只記動作名稱與數量，不記密碼、IP、詞。
 */
'use strict';

const crypto = require('crypto');
const { createModel, describeError } = require('../lib/spirit/claude.js');
const { createLimiter, clientIp, ipBucket, hashId } = require('../lib/spirit/gate.js');
const { isJson, readJson, sendJson } = require('../lib/spirit/http.js');
const { createStore, defaultStore } = require('../lib/spirit/store.js');
const central = require('../lib/spirit/central.js');
const sing = require('../lib/spirit/sing.js');

const { KEY } = central;
const MAX_BODY = 4096;
const MAX_ADD_CHARS = 300;
const MAX_WORD_CHARS = 20;
// 後台「拿掉勾選的詞」一次最多幾個：一個詞最多 MAX_WORD_CHARS（20）個字，50 個（UTF-8 每字 3 bytes，加上引號、逗號）最多約 3.3 KB，
// 放得進 4 KB 的請求（平常的詞一、兩個字，50 個不到 500 bytes）；一個請求只算一次 POST
const REMOVE_MANY_MAX = 50;
const KEY_MIN_CHARS = 8;
const TIME_BUDGET_MS = 110000;   // 同 api/central.js：vercel.json 給函式 120 秒，鎖是 150 秒
const BAD = { perMinute: 10, perHour: 30 };
// 帶密碼的請求（對的錯的都算）：後台開著時每 5 秒讀一次（有觀眾的詞在等、寫歌時 2 秒；切到背景 15 秒），加上按鈕；同一個網路兩三台也夠
const TRIES_PER_MINUTE = 120;
const REFRESH_GAP_S = 15;         // 「馬上寫一首」：全部工作人員共用，15 秒內只能按一次（Redis，不管哪一台執行個體）
const RESET_GAP_S = 60;           // 「清空重新開始」：全部工作人員共用，60 秒內只能清一次（兩個人同時按只會清一次）
const RESET_CONFIRM = '清空';      // 工作人員要在框裡打的字
const LIMIT = { get: { perMinute: 90, perHour: Infinity }, post: { perMinute: 30, perHour: Infinity } };
const SONGS_LIMIT = { def: 20, max: 50 };
const ALLOW = 'GET, POST, OPTIONS';
const MSG = {
  disabled: '後台沒有開放',
  nokey: '請先輸入後台密碼',
  wrong: '密碼不對',
  locked: '試太多次了，請一分鐘後再試',
  lockedHour: '這個網路打錯太多次，請一小時後再試（或改用手機網路）',
  refreshSoon: '剛剛才按過，等十幾秒再按',
  tired: '太頻繁了，請稍等',
  method: '只接受 GET 或 POST',
  bad: '請求的格式不對',
  large: '請求太大了',
  action: '不認得的動作',
  down: '茶山的詞庫暫時連不上，請稍後再試',
  off: '精靈暫時休息中',
  tooMuch: `一次給太多字了（最多 ${MAX_ADD_CHARS} 個字）`,
  noneValid: '這些詞都不能用',
  full: `待寫快滿了（留 ${central.STAFF_ROOM_RESERVE} 個空位給觀眾），等投影幕寫掉幾個再送`,
  word: '請給一個要拿掉的詞',
  words: '請勾要拿掉的詞',
  wordsMany: `一次最多拿掉 ${REMOVE_MANY_MAX} 個詞，請少勾幾個`,
  cancelLate: '已經上投影幕了，要拿掉請按「拿掉」',
  notFound: '找不到這首歌（可能已經換掉了）',
  failed: '這次沒寫成',
  // 寫失敗的原因（central.failReason）→ 給工作人員看的話
  reason: {
    service: '寫歌的服務連不上（設定或帳號有問題），再按也一樣，請找技術人員',
    busy: '寫歌的服務這次太忙或太慢，等一下再按',
    word: (w) => `「${w.join('、')}」放不進歌裡，已經從待寫拿掉；可以再按一次`,
    missing: (w) => `「${w.join('、')}」這次沒寫進去；可以再按一次（再寫不進去就會從待寫拿掉）`,
    few: `詞庫的詞太少，先多給幾個短的詞（至少 ${central.FEW_WORDS} 個不同的）再試`,
    retry: '這次沒寫好，可以再按一次',
    store: '詞庫連不上，請稍後再試',
  },
  resetParts: '請至少勾一項要清空的',
  resetConfirm: '請在框裡打「清空」兩個字再按',
  resetSoon: '剛剛才清空過，等一分鐘再按',
  resetBusy: '投影幕正在寫歌，寫好再清',
  displayMode: '版面只能是全螢幕或右半邊',
  displayNum: '黑色區塊和茶壺時間要是數字',
  // 演唱者字卡的歌單
  sing: {
    keys: '清單的格式不對',
    many: `清單最多 ${sing.LIMITS.order} 首`,
    dup: '清單裡有重複的歌',
    unknown: '清單裡有找不到的歌（可能剛被別人刪掉了），已經重新整理，請再排一次',
    stale: '別的工作人員剛改過清單，已經換成最新的，請再按一次',
    busy: '別的工作人員正在改字卡清單，請再按一次',
    at: '請選一首投影幕的歌',
    role: '誰唱只能選採茶姑娘、採茶阿兄或不指定',
    gone: '找不到這首投影幕的歌（可能已經清空了）',
    full: `清單最多 ${sing.LIMITS.order} 首，先拿掉幾首`,
    stageFull: `投影幕的歌最多存 ${sing.LIMITS.stage} 首，先刪掉幾首不用的`,
    customFull: `我們自己的歌最多存 ${sing.LIMITS.custom} 首，先刪掉幾首不用的`,
    invalid: '這首投影幕的歌放不進字卡',
    song: '請把歌填好',
    id: '找不到這首歌（可能剛被別人刪掉了）',
    key: '請選一首歌',
    notFound: '清單裡沒有這首歌（可能剛被別人拿掉了）',
  },
};
const PROBLEM = {
  empty: '空的',
  not_han: '只能寫漢字',
  too_long: `最多 ${central.STAFF_WORD_MAX_CHARS} 個字（一句歌只有七個字）`,
  blocked: '這個詞不能上投影幕',
  glyph: '投影幕顯示不出來',
  too_many: `一次最多 ${central.STAFF_MAX_WORDS} 個`,
  no_room: '待寫快滿了，晚點再送',
  mandarin: '裡面有華語詞，請改成台語的說法',
};

/** 退回的詞（central.addStaffWords 的 rejected）→ 給工作人員看的原因；有華語詞的說出是哪個詞、台語怎麼說 */
function reasonOf(r) {
  if (r.problem === 'mandarin' && r.word && r.tw) return `裡面有華語詞「${r.word}」，台語說「${r.tw}」`;
  return PROBLEM[r.problem] || PROBLEM.blocked;
}

function sha(s) {
  return crypto.createHash('sha256').update(String(s), 'utf8').digest();
}

/** 先各自 SHA-256（長度一樣，不洩漏密碼長度）再 timingSafeEqual */
function sameKey(given, expected) {
  return crypto.timingSafeEqual(sha(given), sha(expected));
}

/**
 * opts（測試用）：{ env, now, store, model, log }
 */
function createHandler(opts) {
  const o = opts || {};
  const env = o.env || process.env;
  const now = o.now || Date.now;
  const store = o.store || (o.env ? createStore(o.env) : defaultStore());
  const log = o.log || ((line) => console.error(line));
  const model = o.model || createModel();
  const hash = typeof store.hashId === 'function' ? store.hashId : (s) => hashId(s);
  // 打錯的記憶體計數：一分鐘與一小時分開記，才知道擋住的是哪一個視窗（Retry-After 給對的秒數）
  const badMin = createLimiter({ perMinute: BAD.perMinute, perHour: Infinity });
  const badHour = createLimiter({ perMinute: 0, perHour: BAD.perHour });
  const limits = { get: createLimiter(LIMIT.get), post: createLimiter(LIMIT.post) };
  let warned = false;

  /** 設定的密碼；沒設定或太短 → null（後台關閉） */
  function adminKey() {
    const k = typeof env.SPIRIT_ADMIN_KEY === 'string' ? env.SPIRIT_ADMIN_KEY.trim() : '';
    // 瀏覽器的標頭只能放 Latin-1：有中文等字的密碼永遠打不進來，乾脆當成沒開
    const reason = !k ? null : k.length < KEY_MIN_CHARS ? 'short_key' : !/^[\x20-\x7e]+$/.test(k) ? 'non_ascii' : '';
    if (reason === '') return k;
    if (reason && !warned) {
      warned = true;
      log(JSON.stringify({ spirit: 'admin', kind: 'disabled', reason }));
    }
    return null;
  }

  const badKeys = (h) => [`xb:admin:bad:m:${h}`, `xb:admin:bad:h:${h}`];
  const tryKey = (h) => `xb:admin:try:${h}`;
  const tryMem = createLimiter({ perMinute: TRIES_PER_MINUTE, perHour: Infinity });

  /**
   * 這次帶密碼的請求能不能比對 → null（可以）｜{ retry: 秒 }（擋下）。ok：密碼對不對（已經比對好，還沒告訴對方）。
   * 記憶體的部分在第一個 await 之前同步做完（同一台執行個體上同時來的請求一個一個排好）；
   * Redis 的部分在同一個 MULTI 裡 INCR 次數、讀打錯的計數，同時送來的請求也照 INCR 的順序算。
   * 打錯的在決定之前就記進去。Redis 出錯就只看記憶體（照樣會擋，不會放行）。
   */
  async function gate(ip, t, ok) {
    const mk = 'ip:' + ip;
    if (!badHour.peek(mk, t)) return { retry: 3600, why: 'hour' };
    if (!badMin.peek(mk, t)) return { retry: 60, why: 'bad' };
    if (!tryMem(mk, t)) return { retry: 60, why: 'tries' };
    if (!ok) { badMin.record(mk, t); badHour.record(mk, t); }
    const h = hash(ip);
    const [m, hr] = badKeys(h);
    const tk = tryKey(h);
    const cmds = [['set', tk, '0', { nx: true, ex: 60 }], ['incr', tk], ['mget', m, hr]];
    if (!ok) cmds.push(['set', m, '0', { nx: true, ex: 60 }], ['incr', m], ['set', hr, '0', { nx: true, ex: 3600 }], ['incr', hr]);
    let res;
    try {
      res = await store.batch(cmds, { atomic: true });
    } catch (e) {
      return null; // 記憶體計數已經說沒到上限
    }
    const tries = Number(res[1]) || 0;
    const [bm, bh] = Array.isArray(res[2]) ? res[2].map((x) => Number(x) || 0) : [0, 0];
    if (bh >= BAD.perHour) return { retry: 3600, why: 'hour' };
    if (bm >= BAD.perMinute) return { retry: 60, why: 'bad' };
    if (tries > TRIES_PER_MINUTE) return { retry: 60, why: 'tries' };
    return null;
  }

  async function note(entry) {
    await store.batch(central.adminLogCommands(entry), { atomic: true }).catch(() => {});
  }

  function act(action, extra) {
    console.log(JSON.stringify(Object.assign({ spirit: 'admin', action }, extra || {})));
  }

  function down(res, op, err) {
    console.error(JSON.stringify({ spirit: 'store', op: 'admin_' + op, kind: 'failed', error: err && (err.code || err.name) }));
    return sendJson(res, 503, { error: MSG.down });
  }

  /* ---------- 動作 ---------- */

  async function add(res, v) {
    const w = v.words;
    if (!(typeof w === 'string' || (Array.isArray(w) && w.every((x) => typeof x === 'string')))) return sendJson(res, 400, { error: MSG.bad });
    const chars = Array.from(Array.isArray(w) ? w.join('') : w).length;
    if (chars > MAX_ADD_CHARS) return sendJson(res, 413, { error: MSG.tooMuch });
    let out;
    try {
      out = await central.addStaffWords(store, w, now());
    } catch (err) {
      return down(res, 'add', err);
    }
    const rejected = out.rejected.map((r) => Object.assign({}, r, { reason: reasonOf(r) }));
    if (out.full) return sendJson(res, 409, { error: MSG.full, room: out.room, rejected });
    if (!out.added.length) return sendJson(res, 422, { error: MSG.noneValid, rejected });
    act('add', { n: out.added.length, rejected: rejected.length });
    return sendJson(res, 200, { ok: true, added: out.added, rejected, total: out.total, rev: out.rev, room: out.room });
  }

  /** 要拿掉的詞：和存進去時一樣正規化（NFKC、去掉空白），所以相容字形的寫法也找得到 */
  function wordOf(v) {
    const raw = typeof v.word === 'string' ? v.word.trim() : '';
    const word = raw && (central.leafText(raw) || raw);
    return word && Array.from(word).length <= MAX_WORD_CHARS ? word : null;
  }

  async function removePreview(res, v) {
    const word = wordOf(v);
    if (!word) return sendJson(res, 400, { error: MSG.word });
    try {
      const [r, pending] = await Promise.all([
        central.removeWord(store, word, { dryRun: true, detail: true }),
        store.lrange(KEY.pending, 0, central.PENDING_MAX - 1),
      ]);
      return sendJson(res, 200, { ok: true, word, entries: r.entries, inPending: (pending || []).some((p) => String(p).trim() === word),
        inSong: r.inSong, inRecent: r.inRecent, songs: r.songs, songsLeft: r.songsLeft });
    } catch (err) {
      return down(res, 'remove_preview', err);
    }
  }

  async function remove(res, v) {
    const word = wordOf(v);
    if (!word) return sendJson(res, 400, { error: MSG.word });
    if (v.dropSong !== undefined && typeof v.dropSong !== 'boolean') return sendJson(res, 400, { error: MSG.bad });
    let r;
    try {
      r = await central.removeWord(store, word, { dropSong: v.dropSong === true, detail: true, now: now() });
    } catch (err) {
      return down(res, 'remove', err);
    }
    await note({ act: 'remove', words: [word], dropSong: v.dropSong === true, songDropped: r.songDropped, at: now() });
    act('remove', { n: r.removed, songDropped: r.songDropped });
    return sendJson(res, 200, { ok: true, word, removed: r.removed, freq: r.freq, inSong: r.inSong, inRecent: r.inRecent, songDropped: r.songDropped, songsLeft: r.songsLeft });
  }

  /**
   * 一次拿掉好幾個詞：words 要是 1–50 個字串的陣列，每個都和 wordOf 一樣正規化（NFKC、去掉空白）、重複的只算一次。
   * → { words } | { error: 'words' | 'many' }（有一個不對就整個不收）
   */
  function wordsOf(v) {
    if (!Array.isArray(v.words) || !v.words.length) return { error: 'words' };
    if (v.words.length > REMOVE_MANY_MAX) return { error: 'many' };
    const out = [];
    for (const x of v.words) {
      const w = typeof x === 'string' ? wordOf({ word: x }) : null;
      if (!w) return { error: 'words' };
      if (!out.includes(w)) out.push(w);
    }
    return { words: out };
  }
  const badWords = (res, got) => sendJson(res, got.error === 'many' ? 413 : 400, { error: got.error === 'many' ? MSG.wordsMany : MSG.words });

  async function removeManyPreview(res, v) {
    const got = wordsOf(v);
    if (got.error) return badWords(res, got);
    try {
      const r = await central.removeWords(store, got.words, { dryRun: true, pending: true, now: now() });
      return sendJson(res, 200, { ok: true, words: r.words, entries: r.entries, held: r.held, pending: r.words.filter((w) => w.inPending).map((w) => w.han),
        inSong: r.inSong, inRecent: r.inRecent, songHits: r.songHits, songs: r.songs, songsLeft: r.songsLeft });
    } catch (err) {
      return down(res, 'remove_many_preview', err);
    }
  }

  async function removeMany(res, v) {
    const got = wordsOf(v);
    if (got.error) return badWords(res, got);
    if (v.dropSong !== undefined && typeof v.dropSong !== 'boolean') return sendJson(res, 400, { error: MSG.bad });
    if (v.block !== undefined && typeof v.block !== 'boolean') return sendJson(res, 400, { error: MSG.bad });
    const dropSong = v.dropSong === true;
    const block = v.block !== false;
    const t = now();
    let r;
    try {
      // 後台紀錄和拿掉放在同一個 MULTI（只記數量，不記詞：一次幾十個詞，紀錄那一行也放不下）
      r = await central.removeWords(store, got.words, { dropSong, block, now: t,
        log: Object.assign({ act: 'remove_many', n: got.words.length, dropSong, at: t }, block ? {} : { block: false }) });
    } catch (err) {
      return down(res, 'remove_many', err);
    }
    act('remove_many', { n: got.words.length, removed: r.removed, held: r.held, songsDropped: r.songsDropped });
    return sendJson(res, 200, { ok: true, words: got.words, n: got.words.length, found: r.words.filter((w) => w.entries > 0).length, block,
      removed: r.removed, freq: r.freq, held: r.held,
      songDropped: r.songDropped, songsDropped: r.songsDropped, songsLeft: r.songsLeft });
  }

  async function cancel(res, v) {
    const word = wordOf(v);
    if (!word) return sendJson(res, 400, { error: MSG.word });
    let r;
    try {
      r = await central.cancelWord(store, word, now());
    } catch (err) {
      return down(res, 'cancel', err);
    }
    if (!r.cancelled) return sendJson(res, 409, { error: MSG.cancelLate });
    act('cancel', { n: r.cancelled });
    return sendJson(res, 200, { ok: true, word, cancelled: r.cancelled, total: r.total });
  }

  async function dropSong(res, v) {
    if (typeof v.at !== 'number' || !Number.isFinite(v.at) || v.at <= 0) return sendJson(res, 400, { error: MSG.bad });
    let r;
    try {
      r = await central.dropSong(store, v.at);
    } catch (err) {
      return down(res, 'drop_song', err);
    }
    if (!r) return sendJson(res, 404, { error: MSG.notFound });
    await note({ act: 'drop_song', where: r.where, songAt: v.at, at: now() });
    act('drop_song', { where: r.where });
    return sendJson(res, 200, { ok: true, where: r.where });
  }

  async function refresh(req, res, ip) {
    if (env.SPIRIT_DISABLED === '1') return sendJson(res, 503, { error: MSG.off });
    if (!o.model && !env.ANTHROPIC_API_KEY) return sendJson(res, 503, { error: MSG.off });
    // 全部工作人員共用：15 秒內只能按一次（每台執行個體各自的記憶體計數擋不住好幾台一起來）
    let gap;
    try {
      gap = await store.set(KEY.adminRefresh, String(now()), { nx: true, ex: REFRESH_GAP_S });
    } catch (err) {
      return down(res, 'refresh', err);
    }
    if (gap !== 'OK') return sendJson(res, 429, { error: MSG.refreshSoon });
    let out;
    try {
      out = await central.runCentral(store, { model, now, env, deadline: Date.now() + TIME_BUDGET_MS, describe: describeError, force: true });
    } catch (err) {
      await store.del(KEY.adminRefresh).catch(() => {});
      return down(res, 'refresh', err);
    }
    if (out.status === 202 || out.status === 409) {
      // 沒寫（有人正在寫、沒有詞、寫好的用到剛拿掉的詞）：馬上可以再按
      await store.del(KEY.adminRefresh).catch(() => {});
      act('refresh', { status: out.status });
      return sendJson(res, out.status, out.body);
    }
    const ok = out.status === 200;
    await note({ act: 'refresh', ok, at: now() });
    act('refresh', { status: out.status });
    if (ok) return sendJson(res, 200, Object.assign({ ok: true }, out.body));
    const reason = out.reason || { kind: 'retry' };
    const say = MSG.reason[reason.kind] || MSG.reason.retry;
    return sendJson(res, 500, Object.assign({ error: MSG.failed, reason: reason.kind, message: typeof say === 'function' ? say(reason.words || []) : say },
      reason.words ? { words: reason.words } : {}, out.cooldownS === undefined ? {} : { cooldownS: out.cooldownS }));
  }

  async function display(res, v) {
    let saved;
    try {
      const prev = central.displayOf(await store.get(KEY.display));
      const input = central.displayInput(v, prev);
      if (input.error) return sendJson(res, 400, { error: input.error === 'mode' ? MSG.displayMode : MSG.displayNum });
      saved = await central.saveDisplay(store, input.display, now(), prev);
    } catch (err) {
      return down(res, 'display', err);
    }
    act('display', { mode: saved.mode });
    return sendJson(res, 200, { ok: true, display: saved });
  }

  async function songs(res, v) {
    const offset = v.offset === undefined ? 0 : v.offset;
    const limit = v.limit === undefined ? SONGS_LIMIT.def : v.limit;
    if (!Number.isInteger(offset) || offset < 0 || offset > 100000 || !Number.isInteger(limit) || limit < 1 || limit > SONGS_LIMIT.max) {
      return sendJson(res, 400, { error: MSG.bad });
    }
    try {
      return sendJson(res, 200, Object.assign({ ok: true }, await central.readSongs(store, offset, limit)));
    } catch (err) {
      return down(res, 'songs', err);
    }
  }

  /**
   * 清空重新開始：先檢查（勾了哪幾項、打了「清空」），再拿全部工作人員共用的 60 秒鎖（SET NX EX 60），
   * 然後 central.resetCentral（備份 → 一個 MULTI 清掉）。投影幕正在寫歌（409）或 Redis 出錯（503）時放掉 60 秒鎖，馬上可以再按
   */
  async function reset(res, v) {
    for (const k of ['songs', 'words']) if (v[k] !== undefined && typeof v[k] !== 'boolean') return sendJson(res, 400, { error: MSG.bad });
    if (v.songs !== true && v.words !== true) return sendJson(res, 400, { error: MSG.resetParts });
    if (typeof v.confirm !== 'string' || v.confirm.trim() !== RESET_CONFIRM) return sendJson(res, 400, { error: MSG.resetConfirm });
    let gap;
    try {
      gap = await store.set(KEY.adminReset, String(now()), { nx: true, ex: RESET_GAP_S });
    } catch (err) {
      return down(res, 'reset', err);
    }
    if (gap !== 'OK') return sendJson(res, 429, { error: MSG.resetSoon });
    let r;
    try {
      r = await central.resetCentral(store, { songs: v.songs === true, words: v.words === true }, { now });
    } catch (err) {
      await store.del(KEY.adminReset).catch(() => {});
      return down(res, 'reset', err);
    }
    if (r.busy) {
      await store.del(KEY.adminReset).catch(() => {});
      return sendJson(res, 409, { error: MSG.resetBusy });
    }
    act('reset', { songs: r.songs, words: r.words });
    return sendJson(res, 200, { ok: true, songs: r.songs, words: r.words, n: r.n, backup: r.backup, rev: r.rev, at: r.at });
  }

  /* ---------- 演唱者字卡的歌單（lib/spirit/sing.js） ---------- */

  const singLog = (entry) => central.adminLogCommands(entry);
  const singOk = (res, out, extra) => sendJson(res, 200, Object.assign({ ok: true }, extra || {}, { rev: out.state.rev, sing: sing.adminSing(out.state) }));
  const singBusy = (res) => sendJson(res, 409, { error: MSG.sing.busy });

  async function singOrder(res, v) {
    if (!Array.isArray(v.keys) || !v.keys.every((k) => typeof k === 'string' && sing.kindOf(k))) return sendJson(res, 400, { error: MSG.sing.keys });
    if (v.keys.length > sing.LIMITS.order) return sendJson(res, 400, { error: MSG.sing.many });
    if (v.rev !== undefined && (!Number.isInteger(v.rev) || v.rev < 0)) return sendJson(res, 400, { error: MSG.bad });
    let out;
    try {
      out = await sing.updateSing(store, now(), (state) => {
        if (v.rev !== undefined && v.rev !== state.rev) return { error: 'stale' };
        const r = sing.setOrder(state, v.keys);
        return r.error ? r : Object.assign(r, { log: { act: 'sing_order', n: v.keys.length } });
      }, { logCommands: singLog });
    } catch (err) {
      return down(res, 'sing_order', err);
    }
    if (out.busy) return singBusy(res);
    if (out.error === 'stale' || out.error === 'unknown') {
      return sendJson(res, 409, Object.assign({ error: MSG.sing[out.error], sing: sing.adminSing(out.state) }, out.key ? { key: out.key } : {}));
    }
    if (out.error) return sendJson(res, 400, { error: MSG.sing[out.error] || MSG.bad });
    act('sing_order', { n: out.state.order.length });
    return singOk(res, out);
  }

  async function singAddStage(res, v) {
    if (typeof v.at !== 'number' || !Number.isInteger(v.at) || v.at <= 0 || !sing.kindOf('stage:' + v.at)) return sendJson(res, 400, { error: MSG.sing.at });
    if (v.role !== undefined && v.role !== null && !sing.ROLES.includes(v.role)) return sendJson(res, 400, { error: MSG.sing.role });
    const key = 'stage:' + v.at;
    let out;
    try {
      // 還沒抄過才去找投影幕的那一首（鎖外面讀；抄本的內容只看那一首，不看歌單）
      const before = await sing.readSing(store);
      const entry = Object.prototype.hasOwnProperty.call(before.stage, String(v.at)) ? null : await sing.findStageSong(store, v.at, KEY);
      if (!entry && !Object.prototype.hasOwnProperty.call(before.stage, String(v.at))) return sendJson(res, 404, { error: MSG.sing.gone });
      out = await sing.updateSing(store, now(), (state) => {
        const r = sing.addStage(state, v.at, entry, v.role);
        return r.next ? Object.assign(r, { log: { act: 'sing_add_stage', n: r.next.order.length } }) : r;
      }, { logCommands: singLog });
    } catch (err) {
      return down(res, 'sing_add_stage', err);
    }
    if (out.busy) return singBusy(res);
    if (out.error === 'gone') return sendJson(res, 404, { error: MSG.sing.gone });
    if (out.error === 'invalid') {
      const first = out.problems && out.problems[0];
      return sendJson(res, 422, { error: MSG.sing.invalid + (first ? '：' + first.reason : ''), problems: out.problems || [] });
    }
    if (out.error) return sendJson(res, 409, { error: MSG.sing[out.error] || MSG.bad });
    act('sing_add_stage', { n: out.state.order.length, copied: out.copied === true, already: out.already === true });
    return singOk(res, out, { key, already: out.already === true });
  }

  async function singCustom(res, v) {
    if (v.id !== undefined && v.id !== null && (typeof v.id !== 'string' || !/^[a-z0-9]{1,12}$/.test(v.id))) return sendJson(res, 400, { error: MSG.sing.id });
    if (!v.song || typeof v.song !== 'object' || Array.isArray(v.song)) return sendJson(res, 400, { error: MSG.sing.song });
    const checked = sing.validateSong(v.song, { kind: 'custom' });
    if (checked.problems.length) {
      return sendJson(res, 422, { error: checked.problems[0].reason, problems: checked.problems, warnings: checked.warnings });
    }
    let out;
    try {
      out = await sing.updateSing(store, now(), (state) => {
        const r = sing.upsertCustom(state, v.id === null ? undefined : v.id, checked.song);
        return r.next ? Object.assign(r, { log: { act: 'sing_custom', created: r.created, n: r.next.order.length } }) : r;
      }, { logCommands: singLog });
    } catch (err) {
      return down(res, 'sing_custom', err);
    }
    if (out.busy) return singBusy(res);
    if (out.error === 'notFound') return sendJson(res, 404, { error: MSG.sing.id });
    if (out.error) return sendJson(res, 409, { error: MSG.sing[out.error] || MSG.bad });
    act('sing_custom', { created: out.created, n: out.state.order.length });
    return singOk(res, out, { id: out.id, key: out.key, created: out.created, warnings: checked.warnings });
  }

  async function singRemove(res, v) {
    if (!sing.kindOf(v.key)) return sendJson(res, 400, { error: MSG.sing.key });
    let out;
    try {
      out = await sing.updateSing(store, now(), (state) => {
        const r = sing.removeKey(state, v.key);
        return r.next ? Object.assign(r, { log: { act: 'sing_remove', kind: r.kind, n: r.next.order.length } }) : r;
      }, { logCommands: singLog });
    } catch (err) {
      return down(res, 'sing_remove', err);
    }
    if (out.busy) return singBusy(res);
    if (out.error === 'notFound') return sendJson(res, 404, { error: MSG.sing.notFound });
    if (out.error) return sendJson(res, 400, { error: MSG.sing.key });
    act('sing_remove', { kind: out.kind, n: out.state.order.length });
    return singOk(res, out, { key: v.key });
  }

  const ACTIONS = {
    add: (req, res, v) => add(res, v),
    remove_preview: (req, res, v) => removePreview(res, v),
    remove: (req, res, v) => remove(res, v),
    remove_many_preview: (req, res, v) => removeManyPreview(res, v),
    remove_many: (req, res, v) => removeMany(res, v),
    cancel: (req, res, v) => cancel(res, v),
    drop_song: (req, res, v) => dropSong(res, v),
    refresh: (req, res, v, ip) => refresh(req, res, ip),
    display: (req, res, v) => display(res, v),
    songs: (req, res, v) => songs(res, v),
    reset: (req, res, v) => reset(res, v),
    sing_order: (req, res, v) => singOrder(res, v),
    sing_add_stage: (req, res, v) => singAddStage(res, v),
    sing_custom: (req, res, v) => singCustom(res, v),
    sing_remove: (req, res, v) => singRemove(res, v),
  };

  return async function admin(req, res) {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { Allow: ALLOW });
      res.end();
      return;
    }
    // 密碼只走標頭；網址上有東西一律不收（不進 CDN／存取紀錄、也不讀密碼）
    if (String(req.url || '').includes('?')) return sendJson(res, 400, { error: MSG.bad });
    if (req.method !== 'GET' && req.method !== 'POST') return sendJson(res, 405, { error: MSG.method }, { Allow: ALLOW });
    const expected = adminKey();
    if (!expected) return sendJson(res, 503, { error: MSG.disabled });
    const given = req.headers['x-admin-key'];
    if (typeof given !== 'string' || !given) return sendJson(res, 401, { error: MSG.nokey });
    const ip = ipBucket(clientIp(req));
    const t = now();
    const ok = sameKey(given, expected);
    const blocked = await gate(ip, t, ok);
    if (!ok) log(JSON.stringify({ spirit: 'admin', kind: 'auth_failed' }));
    if (blocked) {
      const error = blocked.why === 'hour' ? MSG.lockedHour : blocked.why === 'bad' ? MSG.locked : MSG.tired;
      return sendJson(res, 429, { error, retryAfter: blocked.retry }, { 'Retry-After': String(blocked.retry) });
    }
    if (!ok) return sendJson(res, 401, { error: MSG.wrong });

    if (req.method === 'GET') {
      if (!limits.get('ip:' + ip, t)) return sendJson(res, 429, { error: MSG.tired });
      try {
        // 演唱者字卡的歌單另外 1 個 GET（xb:sing）：狀態 5＋歌單 1
        const [st, singState] = await Promise.all([central.readAdmin(store, now(), { gapMs: central.centralGapOf(env) }), sing.readSing(store)]);
        return sendJson(res, 200, Object.assign(st, { sing: sing.adminSing(singState) }));
      } catch (err) {
        return down(res, 'get', err);
      }
    }

    if (!limits.post('ip:' + ip, t)) return sendJson(res, 429, { error: MSG.tired });
    if (!isJson(req)) return sendJson(res, 415, { error: MSG.bad });
    const body = await readJson(req, MAX_BODY).catch(() => ({ invalid: true }));
    if (body.tooLarge) return sendJson(res, 413, { error: MSG.large });
    const v = body.value;
    if (body.invalid || !v || typeof v !== 'object' || Array.isArray(v)) return sendJson(res, 400, { error: MSG.bad });
    const run = typeof v.action === 'string' && Object.prototype.hasOwnProperty.call(ACTIONS, v.action) ? ACTIONS[v.action] : null;
    if (!run) return sendJson(res, 400, { error: MSG.action });
    return run(req, res, v, ip);
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
module.exports.LIMITS = { BAD, LIMIT, MAX_BODY, REMOVE_MANY_MAX, MAX_ADD_CHARS, KEY_MIN_CHARS, TRIES_PER_MINUTE, REFRESH_GAP_S, RESET_GAP_S };
