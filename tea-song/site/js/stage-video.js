/*
 * XB.stageVideo — 投影幕左邊的影片（stage.html 只放右半邊時，左邊黑色區塊裡放工作人員選的影片）
 *
 * 影片只存在這台電腦的瀏覽器裡（IndexedDB），不上傳、不經過伺服器：後台（/admin）和投影幕（/stage）是同一個網址、
 * 同一個 Chrome，讀得到同一份。這支檔案裡不碰網路（test/stage-video.test.js 檢查）。
 *
 * 2026-12-06 使用者：「我的影片要改兩個影片輪流播，幫我能新增上傳兩個影片輪流播」——兩個位置（影片 1、影片 2），各自選、換、拿掉；
 * 投影幕放完影片 1 放影片 2、再回到影片 1……；只有一支就重複播（輪流的做法見 stage.html 的 filmEnded）。
 *
 * 存放：IndexedDB 'xb-stage-video' v2
 *   meta   'slot1'、'slot2' 各一筆 = { id, name, size, type, savedAt, duration, width, height, chunks, chunkBytes, persisted }（沒有就是沒選）
 *   chunks 影片切成 8 MiB 一塊（Blob），鍵是 [id, 第幾塊]；切塊才看得到「存到幾 %」。兩支的 id 不一樣，塊放在同一個 store
 *   v1 → v2（第一次用新版打開時，onupgradeneeded 裡）：以前那一支（meta 'current'）原封不動搬到 'slot1'（migrateMeta），塊不動、不用重選。
 *   升版本也讓還開著的舊版頁面打不開這個資料庫（舊版存影片時會把「不是它那一支」的塊全刪掉，影片 2 會被清掉）。
 *
 * 兩個頁面之間的即時連動：BroadcastChannel 'xb-stage'（CHANNEL；同一個瀏覽器才收得到，訊息格式見 parseMsg）
 *   後台 → 投影幕：hello、video、sound、brush（左上毛筆字的大小）、qr（右下 QR code 的大小、要不要顯示）、preview、preview-end、display
 *   投影幕 → 後台：status、bye（另外投影幕上按 V 選了影片，也會發 video 給其他頁面）
 *
 * 純計算（Node 也能跑，測試用）：
 *   filmBox(black, screenW, screenH, videoW, videoH, zoom) → { w, h, x, y }：影片在左邊黑色區塊裡看得到的大小與位置
 *                                   （放大 zoom 倍，沒給就是 FILM_ZOOM；左右裁一點、靠上，放大後最高 FILM_SOFT_H、無論如何最高 FILM_MAX_H）
 *   sizeLine(black, screen, video)  → 「影片約 1248×702（投影機 1920×1080 時）」（screen.zoom：投影幕回報的放大倍數，網址 ?filmzoom 改過時用它）
 *   parseMsg(data)                  → 整理好的訊息，或 null（不認得、壞掉的）
 *   soundOf(raw)                    → { volume, muted }（投影幕自己存的 SOUND_KEY 那一筆；這支檔案不讀不寫）
 *   brushOf(v)                      → 左上毛筆字的大小 0.5–1.5（0.05 一格），不是數字 → null（和 js/stage-brush.js 的 sizeOf 同一個範圍）
 *   qrOf(v)                         → 葉子那一塊右下角 QR code 的大小 0.5–2（0.05 一格），不是數字 → null（和 js/stage-qr.js 的 scaleOf 同一個範圍）
 *   shownBlack(s)                   → 投影幕現在該用的黑色寬度（預覽還有效就用預覽，不然用存好的）
 *   previewWanted(s)                → 後台現在要不要送即時預覽
 *   filmState(s)                    → 'off' | 'loading' | 'saving' | 'full' | 'sound' | 'muted' | 'blocked' | 'paused' | 'error'
 *   pauseAction(s)                  → 'ignore' | 'resume' | 'block'：影片自己停下來時投影幕該怎麼辦
 *   watchAction(s)                  → 'none' | 'play' | 'nudge' | 'reload' | 'audio' | 'unblock' | 'sound' | 'next'：投影幕的看門狗（每 STATUS_MS 一次）該做什麼
 *   migrateMeta({ current, slot1, slot2 }) → { slot1, slot2, changed }：v1 的那一支搬進影片 1（影片 1 已經有就放影片 2；兩個都有就不搬）
 *   nextSlot(ready, cur)            → 現在這支放完換哪一個位置（ready：放得出來的位置；兩支 1 → 2 → 1…，一支就是它自己，沒有 → null）
 *   pickSlot(have, playing)         → 投影幕上按 V、拖檔案進來時存到哪一個位置：先放空的（1 再 2）；兩個都有 → 換掉沒在放的那一支（都沒在放 → 2）
 *   keepGaps(ids)                   → 塊的鍵裡「不是這幾支」的範圍 [[下界, 上界], …]（null = 沒有界；都是開區間），清沒人用的塊時用
 *   retryOk(now, lastRetryAt)       → 影片出錯時要不要馬上重新載入一次（上次重試 RETRY_GAP_MS 以前才再試）
 *   retryIn(now, lastRetryAt, played) → 出錯後幾毫秒再重新載入：0 馬上、-1 不再試（這支影片從來沒放出來過＝檔案本身不行）
 *   isVideoFile(file)               → 看起來是不是影片檔（type 或副檔名）
 *   viewPx(view)                    → 投影幕視窗的實際像素（CSS px × devicePixelRatio）
 *   statusText(status, now, count)  → { text, kind, time, alert }：後台「左邊的影片」那一行（time：播到哪裡，另外放、不唸出來；
 *                                     alert：要工作人員馬上處理時，後台最上面狀態列的一句短話，沒事是 ''）
 *   errorText(code, info)           → 出錯時給工作人員看的一句話
 *   fmtBytes(n) / fmtDur(s)         → '345 MB' / '4:44'
 *   chunkRanges(size, chunk)        → [[0, 8M], [8M, 16M], …]
 *   spaceCheck(estimate, size, held) → { ok, free, fits }（held = { old, other }：要換掉的那一支、另一個位置那一支的大小；
 *                                     換影片時新的存好才刪舊的，所以舊的不算空出來的空間；兩支都算在用掉的裡面；fits：先拿掉要換的那一支就放得下）
 *
 * 瀏覽器裡才有的（都回 Promise；失敗時 reject 一個 { code, info? }，code 見 errorText；slot 是 1 或 2）：
 *   open() / slots() → [影片 1 的 meta | null, 影片 2 的 meta | null] / info(slot) / probe(blob) / save(file, onProgress, slot) /
 *   load(slot) → { meta, blob } | null / remove(slot)（不給 slot：兩支都拿掉）/ persisted()
 *
 * 純 ES2020、無 import/export；瀏覽器以 <script> 載入（root.XB.stageVideo），Node 以 require 載入。
 */
(function (root) {
  'use strict';

  const node = typeof module !== 'undefined' && module.exports;

  const CHANNEL = 'xb-stage';
  const DB_NAME = 'xb-stage-video';
  const DB_VERSION = 2;
  const STORE_META = 'meta';
  const STORE_CHUNKS = 'chunks';
  const META_KEY = 'current';            // v1 只有一支時的鍵（v2 開的時候搬到 'slot1'）
  const SLOTS = [1, 2];                  // 兩個位置：影片 1、影片 2（輪流放）
  const slotKey = (n) => 'slot' + n;
  const isSlot = (n) => n === 1 || n === 2;
  const MIB = 1024 * 1024;
  const CHUNK_BYTES = 8 * MIB;
  const SPARE_BYTES = 16 * MIB;          // 存之前至少要多留這麼多空間
  const SOUND_KEY = 'xb:stage:sound';    // 只有 stage.html 用（投影幕自己存音量的那一筆）
  const STATUS_MS = 2000;                // 投影幕多久報一次狀態
  const LOST_MS = 6000;                  // 後台多久沒收到狀態就當作沒有投影幕
  const PREVIEW_TTL_MS = 12000;          // 投影幕：這麼久沒收到預覽就回到存好的寬度
  const PREVIEW_KEEP_MS = 4000;          // 後台：預覽中多久再送一次
  const PREVIEW_IDLE_MS = 180000;        // 後台：滑桿三分鐘沒動、也沒套用 → 收掉預覽
  const PROBE_TIMEOUT_MS = 20000;
  const STUCK_MS = 8000;                 // 投影幕：說在放、時間（或聲音的資料）這麼久沒動 → 算卡住
  const AUDIO_NUDGE_GAP_MS = 60000;      // 投影幕：聲音卡住時原地跳一下，最多這麼久一次
  const RETRY_GAP_MS = 60000;            // 投影幕：影片出錯時重新載入；上次重試這麼久以前才再試（再錯就照實說放不出來）
  const ORPHAN_MS = 10 * 60000;          // 沒存完的塊放了這麼久才清（避免清到另一個正在存的）
  const STATES = ['off', 'loading', 'saving', 'full', 'sound', 'muted', 'blocked', 'paused', 'error'];
  const LOCK_NAME = 'xb-stage-video';    // Web Locks：同一個瀏覽器裡同時只有一個頁面在存、拿掉影片
  const DAY_MS = 86400000;
  const ERRORS = ['empty', 'codec', 'decode', 'read', 'quota', 'store', 'blocked', 'broken', 'play'];

  const isNum = (v) => typeof v === 'number' && isFinite(v);
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  /* ---------- 純計算 ---------- */

  /** 影片最高佔畫面高的幾成（stage.html 的 --film-h：min(黑色寬度 × 高寬比 × --film-zoom, max(72vh, 黑色寬度 × 高寬比), 75vh)）；底下留給觀眾的葉子 */
  const FILM_MAX_H = 0.75;
  /** 放大以後最高佔幾成（沒放大就已經比這個高的照舊）：16:9 的投影、黑 70 % 時葉子還有 28 % 的高 */
  const FILM_SOFT_H = 0.72;
  const FILM_ZOOM_MIN = 1, FILM_ZOOM_MAX = 1.3;
  /** 影片放大幾倍、左右裁掉一點（stage.html 的 --film-zoom 預設；2026-12-04 使用者：「把影片再放大一些 可以裁掉旁邊一點沒關係 到大概紅線的地方」） */
  const FILM_ZOOM = 1.085;
  /**
   * 左邊黑色區塊（畫面寬的 black %）裡，影片看得到的那一塊的大小與位置（CSS px，整數）：
   * 高 = 黑色寬度 × 高寬比 × zoom（沒給照 FILM_ZOOM，1–1.3），放大後最高畫面高的 FILM_SOFT_H（沒放大就比它高的不算），無論如何最高 FILM_MAX_H；
   * 影片照比例縮到這個高，比黑色區塊寬的左右平均裁掉（w 就是黑色寬度），比較窄（直的影片）就左右置中。上下一定不裁。影片大小不明就當 16:9
   */
  function filmBox(black, screenW, screenH, videoW, videoH, zoom) {
    if (!isNum(black) || !isNum(screenW) || !isNum(screenH) || screenW <= 0 || screenH <= 0) return null;
    const aw = screenW * clamp(black, 0, 100) / 100;
    const ah = screenH * FILM_MAX_H;
    const ok = isNum(videoW) && isNum(videoH) && videoW > 0 && videoH > 0;
    const vw = ok ? videoW : 16, vh = ok ? videoH : 9;
    const z = isNum(zoom) ? clamp(zoom, FILM_ZOOM_MIN, FILM_ZOOM_MAX) : FILM_ZOOM;
    const base = aw * vh / vw;
    const h = Math.min(base * z, Math.max(screenH * FILM_SOFT_H, base), ah);
    const fullW = h * vw / vh;
    const w = Math.min(fullW, aw);
    return { w: Math.round(w), h: Math.round(h), x: Math.round((aw - w) / 2), y: 0 };
  }

  /** 後台黑色寬度下面那一行。screen = { w, h, live }（live：投影幕視窗量到的），video = { width, height } 或 null */
  function sizeLine(black, screen, video) {
    const s = screen && isNum(screen.w) && isNum(screen.h) ? screen : { w: 1920, h: 1080 };
    const where = s.live ? '（投影幕視窗現在 ' + s.w + '×' + s.h + '）' : '（投影機 ' + s.w + '×' + s.h + ' 時）';
    if (video && isNum(video.width) && isNum(video.height) && video.width > 0 && video.height > 0) {
      const b = filmBox(black, s.w, s.h, video.width, video.height, screen && screen.zoom);
      return b ? '影片約 ' + b.w + '×' + b.h + where : '';
    }
    if (!isNum(black)) return '';
    return '左邊約 ' + Math.round(s.w * black / 100) + '×' + s.h + where;
  }

  const volumeOf = (v) => (isNum(v) ? Math.round(clamp(v, 0, 1) * 20) / 20 : null);
  /** 左上毛筆字的大小（後台的滑桿 50–150 %）：0.5–1.5、0.05 一格 */
  const BRUSH_MIN = 0.5, BRUSH_MAX = 1.5;
  const brushOf = (v) => (isNum(v) ? Math.round(clamp(v, BRUSH_MIN, BRUSH_MAX) * 20) / 20 : null);
  /** 葉子那一塊右下角 QR code 的大小（後台的滑桿 50–200 %）：0.5–2、0.05 一格 */
  const QR_MIN = 0.5, QR_MAX = 2;
  const qrOf = (v) => (isNum(v) ? Math.round(clamp(v, QR_MIN, QR_MAX) * 20) / 20 : null);
  const strOf = (v, max) => (typeof v === 'string' && v.length <= (max || 200) ? v : null);
  const numOr = (v, d) => (isNum(v) ? v : d);

  /** 剛套用的版面（後台送的）：和伺服器存的同一個格式，數字都要在範圍裡；v 是套用的時間，不能比現在晚一天以上 */
  function displayOf(d, now) {
    if (!d || typeof d !== 'object' || (d.mode !== 'full' && d.mode !== 'half')) return null;
    if (!isNum(d.black) || d.black < 30 || d.black > 70) return null;
    // pot（茶壺多久浮一次）投影幕已經不用了：伺服器可能還帶著，有的話照以前檢查、照樣傳下去，沒有也收
    if (d.pot !== undefined && (!isNum(d.pot) || d.pot < 0 || d.pot > 120)) return null;
    const t = isNum(now) ? now : Date.now();
    if (!isNum(d.v) || d.v <= 0 || d.v > t + DAY_MS) return null;
    const out = { mode: d.mode, black: d.black, v: d.v };
    if (d.pot !== undefined) out.pot = d.pot;
    return out;
  }

  /** 投影幕視窗的實際像素：投影機那個螢幕的 Windows 縮放不是 100% 時，CSS px 比實際像素少 */
  function viewPx(view) {
    if (!view || !isNum(view.w) || !isNum(view.h)) return null;
    const r = isNum(view.dpr) && view.dpr > 0 ? view.dpr : 1;
    return { w: Math.round(view.w * r), h: Math.round(view.h * r) };
  }

  /** 看起來是不是影片檔（Windows 有時候不給 type，就看副檔名） */
  function isVideoFile(f) {
    return Boolean(f) && (/^video\//.test(f.type || '') || /\.(mov|mp4|m4v|webm)$/i.test(f.name || ''));
  }

  /**
   * 影片在右半邊版面放著、卻自己停了（pause 事件）→ 投影幕該怎麼辦：
   *   'ignore'：本來就要停（全螢幕版面、換影片中、沒影片），或這一頁看不到（Chrome 會停背景的影片，回來再放）
   *   'block' ：有聲音、這一頁沒人按過 → 多半是 Chrome 不准出聲：改成靜音接著放、貼紙條
   *   'resume'：其他（鍵盤的媒體鍵、Windows 的媒體控制、靜音時被停）→ 照原本的樣子接著放
   * s = { half, wantPause, hasSrc, hidden, muted, unlocked, ended }
   *   ended：放到最後了（兩支輪流時不循環，Chrome 放完會先停、再發 ended；換下一支是 ended 那邊的事）→ 'ignore'
   */
  function pauseAction(s) {
    if (!s.half || s.wantPause || !s.hasSrc || s.hidden || s.ended) return 'ignore';
    if (!s.muted && !s.unlocked) return 'block';
    return 'resume';
  }

  /**
   * 投影幕的看門狗（stage.html 的 filmWatch，每 STATUS_MS 一次）：影片本來就該在放的時候，看要不要救一下。
   * 2026-12-05 使用者：「會有播一播聲音被卡掉的問題……像現在就沒有聲音」——pause 事件那一條路（pauseAction，十秒內最多接著放五次）
   * 放棄了、卡在讀取或解碼、聲音被我們改成靜音後沒改回來，以前就一直那樣；現在每兩秒再看一次。
   *   'none'   ：不該放（全螢幕版面、換影片中、讀影片中、這一頁看不到、出了放不出來的錯）或一切正常
   *   'unblock'：Chrome 擋著聲音（blocked），但這一頁其實已經有人按過了 → 開聲音
   *   'play'   ：右半邊卻停著 → 再放一次（不管 pauseAction 的次數上限；Chrome 不准出聲的話 filmPlay 會改成靜音放）
   *   'nudge'  ：說在放，時間卻 STUCK_MS 沒動 → 原地跳一下（currentTime 設回同一個地方，讀取、解碼、聲音都從那裡重來）
   *   'reload' ：跳過了還是不動（2 × STUCK_MS）→ 同一個網址重新載入，從卡住的地方接著放
   *   'sound'  ：沒被擋，影片的靜音、音量卻和工作人員要的（film.snd）不一樣 → 改回來
   *   'audio'  ：有聲音、畫面在走，聲音的資料卻 STUCK_MS 沒進來 → 原地跳一下讓聲音重來（AUDIO_NUDGE_GAP_MS 內最多一次）；
   *              只看有聲軌的影片（hasAudio：這支影片解出過聲音）——沒有聲軌的影片聲音的資料本來就一直是 0，跳了也沒用，只會讓畫面頓一下
   *   'next'   ：這支放完了（ended：兩支輪流時不循環）卻還停在最後 → 換下一支（ended 事件漏掉時的保險；不當成「停著」再放同一支）
   * s = { half, hasSrc, wantPause, hidden, loading, error, paused, ended, stuckMs, nudged, audioMs, sinceAudioNudge, hasAudio,
   *       muted, wantMuted, volume, wantVolume, blocked, unlocked }
   *   stuckMs：在放、時間沒動多久了；nudged：這次卡住已經跳過一下；audioMs：在放、有聲音、時間在走，聲音的資料沒進來多久了（不知道就 0）
   */
  function watchAction(s) {
    if (!s.half || !s.hasSrc || s.wantPause || s.hidden || s.loading) return 'none';
    if (s.error && s.error !== 'play') return 'none';   // 'play'（開始不了）可以再試；檔案壞了、格式不支援的不試
    if (s.blocked && s.unlocked) return 'unblock';
    if (s.ended) return 'next';
    if (s.paused) return 'play';
    if (numOr(s.stuckMs, 0) >= STUCK_MS) {
      if (!s.nudged) return 'nudge';
      return s.stuckMs >= 2 * STUCK_MS ? 'reload' : 'none';
    }
    if (!s.blocked && (Boolean(s.muted) !== Boolean(s.wantMuted) ||
      (isNum(s.volume) && isNum(s.wantVolume) && Math.abs(s.volume - s.wantVolume) > 0.001))) return 'sound';
    if (s.hasAudio && numOr(s.audioMs, 0) >= STUCK_MS && !s.muted && s.volume > 0 && numOr(s.sinceAudioNudge, Infinity) >= AUDIO_NUDGE_GAP_MS) return 'audio';
    return 'none';
  }

  /** 影片出錯（error 事件）時要不要重新載入一次：從來沒試過、或上次試是 RETRY_GAP_MS 以前（以前只試一次，之後再出一次錯就整場全黑） */
  function retryOk(now, lastRetryAt) {
    return !isNum(lastRetryAt) || lastRetryAt <= 0 || now - lastRetryAt >= RETRY_GAP_MS;
  }

  /**
   * 影片出錯後幾毫秒再重新載入：retryOk → 0（馬上，stage.html 再等三秒）；剛試過又錯 →
   *   放出來過（played）：等到上次重試的 RETRY_GAP_MS 以後再試（一時的錯，例如 GPU 重開中；以前就整場全黑到有人重新整理）
   *   從來沒放出來過：-1 不再試（檔案或格式本身不行，照實說放不出來，等工作人員換影片）
   */
  function retryIn(now, lastRetryAt, played) {
    if (retryOk(now, lastRetryAt)) return 0;
    if (!played) return -1;
    return Math.max(0, RETRY_GAP_MS - (now - lastRetryAt));
  }

  /**
   * v1 → v2：以前只有一支（meta 'current'）→ 搬進影片 1；影片 1 已經有別支就放影片 2；兩個都有（不會發生）就不搬（它的塊之後當沒人用的清掉）。
   * 已經在某個位置的同一支（id 一樣）不重複放。changed：有 'current' 要刪掉。壞掉的（不是物件、沒有 id）當作沒有
   */
  function migrateMeta(rec) {
    const r = rec && typeof rec === 'object' ? rec : {};
    const ok = (m) => (m && typeof m === 'object' && typeof m.id === 'string' && m.id ? m : null);
    let slot1 = ok(r.slot1), slot2 = ok(r.slot2);
    const cur = ok(r.current);
    if (cur && !(slot1 && slot1.id === cur.id) && !(slot2 && slot2.id === cur.id)) {
      if (!slot1) slot1 = cur;
      else if (!slot2) slot2 = cur;
    }
    return { slot1, slot2, changed: r.current != null };
  }

  /** 現在這支（cur）放完換哪一個位置：ready 是放得出來的位置；兩支照 1 → 2 → 1…，只有一支就是它自己（重複播），沒有 → null；cur 不在裡面 → 第一個 */
  function nextSlot(ready, cur) {
    const r = SLOTS.filter((n) => Array.isArray(ready) && ready.indexOf(n) >= 0);
    if (!r.length) return null;
    const i = r.indexOf(cur);
    return i < 0 ? r[0] : r[(i + 1) % r.length];
  }

  /**
   * 投影幕上按 V、把檔案拖進來時存到哪一個位置（不另外問，投影幕上說存到哪一支）：
   * 有空的就放空的（影片 1 先）；兩個都有 → 換掉沒在放的那一支（正在放的不被打斷）；都沒在放 → 影片 2（影片 1 留著）
   */
  function pickSlot(have, playing) {
    const h = Array.isArray(have) ? have : [];
    for (const n of SLOTS) if (h.indexOf(n) < 0) return n;
    return playing === 2 ? 1 : 2;
  }

  /**
   * 塊的鍵是 [id, 第幾塊]：除了 ids 這幾支以外的所有鍵，切成幾段開區間 [[下界, 上界], …]（null = 那一邊沒有界）。
   * 沒有要留的 → [[null, null]]（全部）。字串比大小和 IndexedDB 一樣（UTF-16 一個一個比）
   */
  function keepGaps(ids) {
    const keep = Array.from(new Set((ids || []).filter((x) => typeof x === 'string' && x))).sort();
    if (!keep.length) return [[null, null]];
    const out = [[null, [keep[0], 0]]];
    for (let i = 1; i < keep.length; i++) out.push([[keep[i - 1], Infinity], [keep[i], 0]]);
    out.push([[keep[keep.length - 1], Infinity], null]);
    return out;
  }

  /** 投影幕報的影片資料（只留看得懂的欄位） */
  function videoInfoOf(v) {
    if (!v || typeof v !== 'object') return null;
    return {
      id: strOf(v.id, 40),
      name: strOf(v.name, 300) || '',
      size: numOr(v.size, 0),
      duration: numOr(v.duration, 0),
      width: numOr(v.width, 0),
      height: numOr(v.height, 0),
    };
  }

  /** 投影幕報的兩個位置（status 的 videos[0]、[1]）：影片資料＋這一支的錯誤、存進瀏覽器了沒；沒有 → null */
  function slotInfoOf(v) {
    const i = videoInfoOf(v);
    if (!i) return null;
    i.error = ERRORS.indexOf(v.error) >= 0 ? v.error : null;
    i.stored = v.stored !== false;
    return i;
  }

  /**
   * BroadcastChannel 收到的東西 → 整理好的訊息，不認得或壞掉的 → null。
   *   { type: 'hello' }
   *   { type: 'video', id: string(≤40) | null, slot?: 1 | 2 }  換了影片（null = 拿掉了；slot：哪一個位置，舊的頁面沒帶）
   *   { type: 'sound', volume: 0–1（0.05 一格）, muted: bool }
 *   { type: 'brush', size: 0.5–1.5（0.05 一格）}             左上毛筆字的大小（投影幕自己記著）
   *   { type: 'qr', size?: 0.5–2（0.05 一格）, show?: bool }  右下 QR code 的大小、要不要顯示（至少一個；投影幕自己記著）
   *   { type: 'preview', black: 30–70 的整數 }                 即時預覽黑色寬度（還沒套用）
   *   { type: 'preview-end' }
   *   { type: 'display', display: { mode, black, v, pot? } }   剛套用、存進伺服器的版面（displayOf 檢查過；投影幕的 takeDisplay 再看新不新）
   *   { type: 'status', id, state, … }                        投影幕的狀態（見 stage.html 的 filmStatus）
   *   { type: 'bye', id }
   */
  function parseMsg(data) {
    if (!data || typeof data !== 'object' || typeof data.type !== 'string') return null;
    switch (data.type) {
      case 'hello':
      case 'preview-end':
        return { type: data.type };
      case 'video': {
        const out = { type: 'video', id: null };
        if (data.id !== null) {
          out.id = strOf(data.id, 40);
          if (!out.id) return null;
        }
        if (isSlot(data.slot)) out.slot = data.slot;
        return out;
      }
      case 'sound': {
        const volume = volumeOf(data.volume);
        if (volume === null || typeof data.muted !== 'boolean') return null;
        return { type: 'sound', volume, muted: data.muted };
      }
      case 'brush': {
        const size = brushOf(data.size);
        return size === null ? null : { type: 'brush', size };
      }
      case 'qr': {
        const size = qrOf(data.size), show = typeof data.show === 'boolean' ? data.show : null;
        if ((data.size != null && size === null) || (data.show != null && show === null) || (size === null && show === null)) return null;
        const out = { type: 'qr' };
        if (size !== null) out.size = size;
        if (show !== null) out.show = show;
        return out;
      }
      case 'preview': {
        if (!isNum(data.black)) return null;
        return { type: 'preview', black: Math.round(clamp(data.black, 30, 70)) };
      }
      case 'display': {
        const display = displayOf(data.display);
        return display ? { type: 'display', display } : null;
      }
      case 'bye': {
        const id = strOf(data.id, 40);
        return id ? { type: 'bye', id } : null;
      }
      case 'status': {
        const id = strOf(data.id, 40);
        if (!id || STATES.indexOf(data.state) < 0) return null;
        const view = data.view && isNum(data.view.w) && isNum(data.view.h)
          ? { w: Math.round(data.view.w), h: Math.round(data.view.h), dpr: isNum(data.view.dpr) && data.view.dpr > 0 ? data.view.dpr : 1 } : null;
        return {
          type: 'status', id, state: data.state,
          error: ERRORS.indexOf(data.error) >= 0 ? data.error : null,
          video: videoInfoOf(data.video),
          stored: data.stored !== false,
          volume: numOr(volumeOf(data.volume), 1),
          muted: data.muted === true,
          half: data.half === true,
          black: isNum(data.black) ? data.black : null,
          saved: isNum(data.saved) ? data.saved : null,
          preview: data.preview === true,
          lock: data.lock === true,
          t: numOr(data.t, 0),
          view,
          fs: data.fs === true,
          saving: isNum(data.saving) ? clamp(data.saving, 0, 1) : null,
          brush: brushOf(data.brush),
          qr: qrOf(data.qr),                                                   // 右下 QR code 的大小（後台的滑桿照這個）
          qrShow: typeof data.qrShow === 'boolean' ? data.qrShow : null,       // 要不要顯示（後台的勾勾照這個）
          zoom: isNum(data.zoom) ? clamp(data.zoom, FILM_ZOOM_MIN, FILM_ZOOM_MAX) : null,   // 影片放大幾倍（網址 ?filmzoom，沒改就是 FILM_ZOOM）
          slot: isSlot(data.slot) ? data.slot : null,                           // 正在放哪一個位置（舊的投影幕沒報）
          videos: Array.isArray(data.videos) ? SLOTS.map((n) => slotInfoOf(data.videos[n - 1])) : null,   // 兩個位置各是哪一支、有沒有錯
        };
      }
      default:
        return null;
    }
  }

  /** 投影幕存的音量（JSON 字串）→ { volume, muted }；沒有或壞掉 → 音量 100%、有聲音 */
  function soundOf(raw) {
    let o = null;
    try { o = JSON.parse(raw); } catch (e) { o = null; }
    const out = { volume: 1, muted: false };
    if (o && typeof o === 'object') {
      const v = volumeOf(o.volume);
      if (v !== null) out.volume = v;
      if (typeof o.muted === 'boolean') out.muted = o.muted;
    }
    return out;
  }

  /** 投影幕現在該用的黑色寬度：右半邊、網址沒鎖住、預覽還沒過期 → 預覽；不然 → 存好的 */
  function shownBlack(s) {
    const live = s.half && !s.locked && s.preview != null && s.now - s.previewAt < PREVIEW_TTL_MS;
    return live ? s.preview : s.saved;
  }

  /** 後台：要不要送即時預覽（表單是右半邊、這一頁看得到、和存好的不一樣、三分鐘內動過滑桿） */
  function previewWanted(s) {
    return s.mode === 'half' && Boolean(s.visible) && s.black !== s.saved && s.now - s.lastInputAt < PREVIEW_IDLE_MS;
  }

  /** 投影幕上影片的狀態（先後順序就是下面這樣） */
  function filmState(s) {
    if (s.saving) return 'saving';
    if (s.error) return 'error';
    if (s.loading) return 'loading';
    if (!s.hasVideo) return 'off';
    if (!s.half) return 'full';
    if (s.blocked) return 'blocked';
    if (s.paused) return 'paused';
    if (s.muted || s.volume === 0) return 'muted';
    return 'sound';
  }

  /** 秒 → 4:44、1:02:03 */
  function fmtDur(s) {
    const t = Math.max(0, Math.round(isNum(s) ? s : 0));
    const p2 = (n) => String(n).padStart(2, '0');
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
    return h ? h + ':' + p2(m) + ':' + p2(sec) : m + ':' + p2(sec);
  }

  /** 位元組 → '345 MB'（MiB；10 MB 以下多一位小數） */
  function fmtBytes(n) {
    const mb = Math.max(0, isNum(n) ? n : 0) / MIB;
    return (mb < 10 ? Math.round(mb * 10) / 10 : Math.round(mb)) + ' MB';
  }

  /**
   * 出錯的代碼 → 給工作人員看的一句話。info（空間不夠時用）：{ size, free, old, other, slot, fits }
   *   old：要換掉的那一支多大（0 / false = 那個位置本來是空的）；other：另一個位置那一支多大；slot：存到影片幾；fits：先拿掉要換的那一支就放得下
   */
  function errorText(code, info) {
    const i = info || {};
    switch (code) {
      case 'empty': return '這個檔案是空的。';
      case 'codec': return '這台的 Chrome 放不出這支影片（格式不支援）。請轉成 MP4（H.264 影像＋AAC 聲音）再選一次。';
      case 'decode': return '影片放到一半壞掉了（檔案可能不完整）。請重新選一次原本的檔案。';
      case 'read': return '讀不到這個檔案（可能被移走、還在雲端同步，或隨身碟拔掉了）。';
      case 'quota': {
        const sizes = isNum(i.size) && isNum(i.free)
          ? '這支影片 ' + fmtBytes(i.size) + '，這台瀏覽器只能再存約 ' + fmtBytes(Math.max(0, i.free)) + '。' : '';
        const which = isSlot(i.slot) ? '影片 ' + i.slot + ' ' : '這一支';
        const both = i.old ? '換影片時，新的存好才刪舊的，所以要放得下兩支' +
          (i.fits ? '；先按' + which + '的「拿掉」再選就放得下。' : '；也可以先按' + which + '的「拿掉」再選。') : '';
        const other = isNum(i.other) && i.other > 0 && isSlot(i.slot)
          ? '另一支（影片 ' + (3 - i.slot) + '，' + fmtBytes(i.other) + '）也存在這台瀏覽器裡。' : '';
        return '空間不夠：' + sizes + both + other + '請清出硬碟空間；如果是無痕視窗，請改用一般視窗（無痕視窗存不了大檔，關掉也會清掉）。';
      }
      case 'store': return '這個瀏覽器不能存影片（可能是無痕視窗，或關掉了網站資料）。';
      case 'blocked': return '另一個舊的投影幕或後台分頁擋住了，請關掉其他分頁再試。';
      case 'broken': return '存的影片不完整，請重新選一次。';
      case 'play': return '影片開始不了，請重新選一次或重新整理投影幕。';
      default: return '影片出了問題，請重新選一次。';
    }
  }

  /**
   * 後台「左邊的影片」那一行（前面接「投影幕：」）→ { text, kind: ok | warn | err | idle, time }
   * 兩支輪流（2026-12-06）：status.slot 是正在放的位置（「正在放影片 1」），status.videos 是兩個位置；
   * 沒在放的那一支放不出來時照樣說（warn、狀態列也有），另一支照放
   * status 是最近收到的投影幕狀態（parseMsg 整理過，另外帶 at：收到的時間），沒有投影幕時是 null；count：同一個瀏覽器開著幾個投影幕。
   * text 只在狀態變了才變（後台放在會唸出來的 role=status 裡）；time 是「播到 1:23 / 4:44」，每秒都在變，另外放；
   * alert 是後台最上面狀態列（一直看得到）的一句短話：投影幕沒有聲音、影片停住了、放不出來時才有，其他是 ''
   */
  function statusText(status, now, count) {
    if (!status) {
      return { kind: 'idle', time: '', alert: '', text: '這個瀏覽器裡沒看到開著的投影幕視窗。投影幕要用同一個 Chrome 開 /stage，這裡才看得到、調得到；影片已經存好的話，投影幕一打開就會放。' };
    }
    const s = status;
    // 網站更新以前就開著的舊版投影幕（2026-12-06 以前沒報 videos）：資料庫升到 v2 以後它打不開了，
    // 後台一換影片、拿掉影片它就讀不到、左邊變黑，還會說「存不了影片」——不照它報的說，直接請工作人員重新整理投影幕
    if (!Array.isArray(s.videos)) {
      return {
        kind: 'err', time: '', alert: '投影幕要重新整理（F5）',
        text: '投影幕那個分頁是網站更新以前開的舊版，讀不到新的影片存法（換影片、拿掉影片時左邊會變黑）。' +
          '請到投影幕視窗按 F5 重新整理（影片不用重選），再在投影幕畫面上按一下開聲音。',
      };
    }
    let text, kind = 'idle', time = '', alert = '';
    const vids = s.videos;
    const which = isSlot(s.slot) ? '影片 ' + s.slot : '';
    const turns = Boolean(vids && vids[0] && vids[1] && !vids[0].error && !vids[1].error);   // 兩支都放得出來：輪流
    const playing = which + (turns ? '（兩支輪流播）' : '');
    switch (s.state) {
      case 'off': text = '沒有影片，右半邊版面時左邊是全黑的。'; break;
      case 'loading': text = '正在讀影片…'; break;
      case 'saving': text = '正在存影片… ' + Math.floor((s.saving || 0) * 100) + '%'; break;
      case 'full': text = '全螢幕版面，影片先停著（換回右半邊就接著放）。'; break;
      case 'sound': {
        const dur = s.video && s.video.duration;
        let t = s.t || 0;
        if (isNum(s.at) && isNum(now)) t += Math.max(0, now - s.at) / 1000;
        if (dur > 0) t = turns ? Math.min(t, dur) : t % dur;   // 兩支輪流：放完就換下一支，不會從頭再來
        text = '正在放' + playing + '，有聲音（音量 ' + Math.round((s.volume == null ? 1 : s.volume) * 100) + '%）。';
        time = '播到 ' + fmtDur(t) + (dur > 0 ? ' / ' + fmtDur(dur) : '');
        kind = 'ok';
        break;
      }
      case 'muted': text = '正在放' + playing + '，靜音。'; kind = 'ok'; break;
      case 'blocked':
        // 2026-12-05：工作人員在筆電上看不到投影幕上的小紙條，一直沒發現沒聲音 → 紅字、放最前面說要做什麼
        text = '沒有聲音！請到投影幕畫面上按一下滑鼠（或按任一鍵，按 F 全螢幕也算），影片正在靜音放。' +
          'Chrome 要有人在投影幕視窗上按過才准出聲；這裡按「開聲音」不算。重新整理投影幕以後要再按一次——' +
          '不想每次都按，請照 README 用 --autoplay-policy=no-user-gesture-required 開 Chrome。';
        kind = 'err';
        alert = '投影幕沒有聲音：請在投影幕畫面上按一下';
        break;
      case 'paused':
        text = '影片停住了，正在試著接著放。一直停著的話，在投影幕視窗上按一下。';
        kind = 'warn';
        alert = '投影幕的影片停住了';
        break;
      case 'error':
        if (s.error === 'store' && !s.video) {
          text = '這個瀏覽器存不了影片（可能是無痕視窗，或關掉了網站資料），左邊是全黑的。';
          kind = 'warn';
        } else {
          const bad = vids ? SLOTS.filter((n) => vids[n - 1] && vids[n - 1].error) : [];
          text = '放不出' + (bad.length === 1 ? '影片 ' + bad[0] : '影片') + '：' + errorText(s.error);
          kind = 'err';
          alert = '投影幕的影片放不出來';
        }
        break;
      default: text = '';
    }
    // 沒在放的那一支放不出來（另一支照放）：說哪一支、為什麼，狀態列也提醒
    if (vids && s.state !== 'error') {
      for (const n of SLOTS) {
        const v = vids[n - 1];
        if (!v || !v.error) continue;
        text += '影片 ' + n + ' 放不出來，先跳過它：' + errorText(v.error);
        if (kind !== 'err') kind = 'warn';
        if (!alert) alert = '投影幕的影片 ' + n + ' 放不出來';
      }
    }
    if (s.stored === false && s.video) text += '（這支影片沒存進瀏覽器，只放到投影幕這次關掉為止）';
    if (count > 1) {
      text += '（同一個瀏覽器開著 ' + count + ' 個投影幕視窗，每一個都會出聲音、各放各的：請關掉多的，只留投影機上那一個）';
      if (kind !== 'err') kind = 'warn';
    }
    return { text, kind, time, alert };
  }

  /** 檔案大小 → 每一塊的 [開始, 結束)（連續、最後一塊到檔尾；空檔案 → []） */
  function chunkRanges(size, chunk) {
    const out = [];
    const c = chunk > 0 ? chunk : CHUNK_BYTES;
    for (let a = 0; a < size; a += c) out.push([a, Math.min(size, a + c)]);
    return out;
  }

  /**
   * 夠不夠存：estimate = navigator.storage.estimate() 的結果；held = { old, other }（位元組）：
   *   old：要換掉的那一支（同一個位置原本的）；other：另一個位置的那一支（換這一支時照樣留著）。
   * 換影片時新的整支存好才刪舊的（存到一半失敗，舊的還能放），所以舊的那支不算空出來的空間；兩支都已經存著，
   * 用掉的至少是兩支加起來（estimate 有時候還沒算到剛存好的那一支）。fits：先拿掉要換的那一支就放得下（後台照這個建議）
   */
  function spaceCheck(estimate, size, held) {
    const h = held && typeof held === 'object' ? held : {};
    const old = isNum(h.old) && h.old > 0 ? h.old : 0;
    const other = isNum(h.other) && h.other > 0 ? h.other : 0;
    if (!estimate || !isNum(estimate.quota) || !isNum(estimate.usage)) return { ok: true, free: null, fits: true };
    const free = estimate.quota - Math.max(estimate.usage, old + other);
    const need = size + SPARE_BYTES;
    return { ok: free >= need, free, fits: free + old >= need };
  }

  /* ---------- 瀏覽器裡：IndexedDB ---------- */

  const fail = (code, info) => Object.assign(new Error(code), { code, info: info || null });
  const done = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
  const finished = (tx) => new Promise((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error || fail('store'));
  });

  let dbPromise = null;
  /** 打開資料庫（只開一次） */
  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      let req, settled = false;
      const no = (code) => { settled = true; reject(fail(code)); };
      try {
        if (typeof indexedDB === 'undefined' || !indexedDB) throw new Error('no indexedDB');
        req = indexedDB.open(DB_NAME, DB_VERSION);
      } catch (e) {
        no('store');
        return;
      }
      req.onupgradeneeded = (e) => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_META)) db.createObjectStore(STORE_META);
        if (!db.objectStoreNames.contains(STORE_CHUNKS)) db.createObjectStore(STORE_CHUNKS);
        if (e && e.oldVersion >= 1) migrate(req.transaction.objectStore(STORE_META));
      };
      req.onblocked = () => no('blocked');
      req.onerror = () => no('store');
      req.onsuccess = () => {
        const db = req.result;
        if (settled) { db.close(); return; }   // 已經說擋住了：晚到的連線關掉，不然之後換版本會被它擋住
        settled = true;
        db.onversionchange = () => { db.close(); dbPromise = null; };
        db.onclose = () => { dbPromise = null; };
        resolve(db);
      };
    });
    dbPromise.catch(() => { dbPromise = null; });
    return dbPromise;
  }

  /** v1 → v2（升版本的交易裡）：'current' 搬到 'slot1'（見 migrateMeta）；塊的鍵是 [id, 第幾塊]，不用動 */
  function migrate(meta) {
    const rec = {};
    const keys = [META_KEY, slotKey(1), slotKey(2)];
    let left = keys.length;
    for (const k of keys) {
      const g = meta.get(k);
      g.onsuccess = () => {
        rec[k] = g.result || null;
        if (--left) return;
        const m = migrateMeta({ current: rec[META_KEY], slot1: rec[slotKey(1)], slot2: rec[slotKey(2)] });
        if (!m.changed) return;
        for (const n of SLOTS) if (m[slotKey(n)]) meta.put(m[slotKey(n)], slotKey(n));
        meta.delete(META_KEY);
      };
    }
  }

  const slotOf = (slot) => {
    if (!isSlot(slot)) throw fail('store');
    return slot;
  };
  /** 同一個交易裡讀兩個位置 → [影片 1, 影片 2]（沒有的是 null） */
  async function slotsIn(store) {
    const out = [];
    for (const n of SLOTS) out.push((await done(store.get(slotKey(n)))) || null);
    return out;
  }
  /** 兩個位置存好的影片資料（不讀影片本身）→ [影片 1 | null, 影片 2 | null] */
  async function slots() {
    const db = await open();
    try {
      return await slotsIn(db.transaction(STORE_META).objectStore(STORE_META));
    } catch (e) {
      throw fail('store');
    }
  }
  /** 一個位置存好的影片資料，沒有 → null */
  async function info(slot) {
    const n = slotOf(slot);
    return (await slots())[n - 1];
  }

  /** 這台的 Chrome 放不放得出來：只讀開頭的資料 → { duration, width, height } */
  function probe(blob) {
    return new Promise((resolve, reject) => {
      const v = document.createElement('video');
      v.muted = true;
      v.preload = 'metadata';
      const url = URL.createObjectURL(blob);
      let timer = 0;
      const end = (ok) => {
        clearTimeout(timer);
        v.removeAttribute('src');
        try { v.load(); } catch (e) { /* 算了 */ }
        URL.revokeObjectURL(url);
        if (ok) resolve(ok);
        else reject(fail('codec'));
      };
      v.onloadedmetadata = () => {
        if (!v.videoWidth) return end(null);   // 沒有畫面（只有聲音，或影像格式不支援）
        end({ duration: isFinite(v.duration) ? v.duration : 0, width: v.videoWidth, height: v.videoHeight });
      };
      v.onerror = () => end(null);
      timer = setTimeout(() => end(null), PROBE_TIMEOUT_MS);
      v.src = url;
    });
  }

  async function persist() {
    try {
      if (navigator.storage && navigator.storage.persist) await navigator.storage.persist();
    } catch (e) { /* 不答應也照樣存 */ }
    return persisted();
  }
  /** 瀏覽器答應長期保存了沒（硬碟快滿時不會被清掉） */
  async function persisted() {
    try {
      return Boolean(navigator.storage && navigator.storage.persisted && await navigator.storage.persisted());
    } catch (e) {
      return false;
    }
  }

  const range = (id) => IDBKeyRange.bound([id, 0], [id, Infinity]);
  async function dropChunks(db, id) {
    const tx = db.transaction(STORE_CHUNKS, 'readwrite');
    tx.objectStore(STORE_CHUNKS).delete(range(id));
    await finished(tx);
  }
  /** 刪掉不是 ids 這幾支的所有塊（keepGaps 算出來的開區間） */
  function dropOthers(store, ids) {
    for (const [lo, hi] of keepGaps(ids)) {
      if (!lo && !hi) store.clear();
      else if (!lo) store.delete(IDBKeyRange.upperBound(hi, true));
      else if (!hi) store.delete(IDBKeyRange.lowerBound(lo, true));
      else store.delete(IDBKeyRange.bound(lo, hi, true, true));
    }
  }
  /**
   * 同一個瀏覽器裡同時只讓一個頁面存或拿掉影片（後台選影片、投影幕按 V 剛好同時）：
   * 有 Web Locks 就排隊，拿到鎖的那一個看得到前一個存好的結果。沒有 Web Locks 的瀏覽器就直接做（舊的行為）
   */
  function exclusive(fn) {
    const locks = typeof navigator !== 'undefined' && navigator.locks && navigator.locks.request ? navigator.locks : null;
    return locks ? locks.request(LOCK_NAME, () => fn(true)) : fn(false);
  }
  const errCode = (e) => (e && e.code && ERRORS.indexOf(e.code) >= 0 ? e.code
    : e && e.name === 'QuotaExceededError' ? 'quota'
    : e && (e.name === 'NotReadableError' || e.name === 'NotFoundError') ? 'read'
    : 'store');

  /**
   * 把選的檔案存進這台瀏覽器的影片 slot（1 或 2）→ meta。onProgress(比例 0–1, 存了幾個位元組, 全部幾個位元組)。
   * 先確認放得出來、空間夠，才開始寫；寫到一半失敗就把寫了的塊清掉，原本存的影片（兩個位置）都不動。換這一支時另一支照樣留著
   */
  async function save(file, onProgress, slot) {
    const n = slotOf(slot);
    if (!file || !(file.size > 0)) throw fail('empty');
    let type = file.type || 'video/mp4';
    let meta0 = null;
    try {
      meta0 = await probe(file.slice(0, file.size, type));
    } catch (e) {
      if (!/\.mov$/i.test(file.name || '') || type === 'video/mp4') throw fail('codec');
      type = 'video/mp4';   // QuickTime（.MOV）裡多半是 H.264：當 MP4 再試一次
      try {
        meta0 = await probe(file.slice(0, file.size, type));
      } catch (e2) {
        throw fail('codec');
      }
    }
    const db = await open();
    const kept = await persist();
    return exclusive((locked) => write(db, file, type, meta0, kept, locked, onProgress, n));
  }
  async function write(db, file, type, meta0, kept, locked, onProgress, n) {
    const both = await slots();
    const old = both[n - 1], other = both[2 - n];
    const ids = both.filter(Boolean).map((m) => m.id);
    // 以前沒存完的塊（不是兩個位置裡的）：拿到鎖時沒有別的頁面在存，全部清掉；沒有鎖時只清放了十分鐘以上的
    try {
      const keys = await done(db.transaction(STORE_CHUNKS).objectStore(STORE_CHUNKS).getAllKeys());
      const drop = new Set();
      for (const k of keys) {
        const id = Array.isArray(k) ? k[0] : null;
        const at = Number(String(id).slice(1));
        if (id && ids.indexOf(id) < 0 && (locked || (isFinite(at) && Date.now() - at > ORPHAN_MS))) drop.add(id);
      }
      for (const id of drop) await dropChunks(db, id);
    } catch (e) { /* 清不掉就算了 */ }

    let estimate = null;
    try { estimate = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : null; } catch (e) { estimate = null; }
    const held = { old: old ? old.size : 0, other: other ? other.size : 0 };
    const space = spaceCheck(estimate, file.size, held);
    const quotaInfo = { size: file.size, free: space.free, old: held.old, other: held.other, slot: n, fits: space.fits };
    if (!space.ok) throw fail('quota', quotaInfo);

    let id = 'v' + Date.now();
    while (ids.indexOf(id) >= 0) id += 'b';
    const parts = chunkRanges(file.size, CHUNK_BYTES);
    try {
      for (let i = 0; i < parts.length; i++) {
        const [a, b] = parts[i];
        let buf;
        try {
          buf = await file.slice(a, b).arrayBuffer();
        } catch (e) {
          throw fail('read');
        }
        const tx = db.transaction(STORE_CHUNKS, 'readwrite');
        tx.objectStore(STORE_CHUNKS).put(new Blob([buf], { type }), [id, i]);
        await finished(tx);
        if (onProgress) {
          try { onProgress(b / file.size, b, file.size); } catch (e) { /* 畫面的事 */ }
        }
      }
      const meta = {
        id, name: String(file.name || ''), size: file.size, type, savedAt: Date.now(),
        duration: meta0.duration, width: meta0.width, height: meta0.height,
        chunks: parts.length, chunkBytes: CHUNK_BYTES, persisted: kept,
      };
      const tx = db.transaction([STORE_META, STORE_CHUNKS], 'readwrite');
      tx.objectStore(STORE_META).put(meta, slotKey(n));
      // 拿到鎖：除了新的這支和另一個位置那一支，其他的塊（換掉的舊的、沒人用的）都刪掉；沒有鎖：只刪換掉的那一支
      if (locked) dropOthers(tx.objectStore(STORE_CHUNKS), [id].concat(other ? [other.id] : []));
      else if (old && old.id && old.id !== id && !(other && other.id === old.id)) tx.objectStore(STORE_CHUNKS).delete(range(old.id));
      await finished(tx);
      return meta;
    } catch (e) {
      try { await dropChunks(db, id); } catch (e2) { /* 盡力 */ }
      const code = errCode(e);
      throw fail(code, code === 'quota' ? quotaInfo : null);
    }
  }

  /** 讀出一個位置存好的影片 → { meta, blob }，沒有 → null；塊數或大小對不上 → reject 'broken' */
  async function load(slot) {
    const n = slotOf(slot);
    const db = await open();
    let meta, chunks;
    try {
      const tx = db.transaction([STORE_META, STORE_CHUNKS]);
      meta = await done(tx.objectStore(STORE_META).get(slotKey(n)));
      if (!meta) return null;
      chunks = await done(tx.objectStore(STORE_CHUNKS).getAll(range(meta.id)));
    } catch (e) {
      throw fail('store');
    }
    const total = chunks.reduce((k, b) => k + (b && b.size ? b.size : 0), 0);
    if (chunks.length !== meta.chunks || total !== meta.size) throw fail('broken');
    return { meta, blob: new Blob(chunks, { type: meta.type || 'video/mp4' }) };
  }

  /** 拿掉一個位置存好的影片（另一支留著；原本的檔案還在電腦裡）；不給 slot → 兩支都拿掉 */
  async function remove(slot) {
    const all = slot === undefined;
    const n = all ? 0 : slotOf(slot);
    const db = await open();
    // 排在正在存的後面（不然會把別的頁面存到一半的塊一起清掉）；拿到鎖時沒有人在存：除了留下的那一支，其他的塊全部清掉
    return exclusive(async () => {
      try {
        const tx = db.transaction([STORE_META, STORE_CHUNKS], 'readwrite');
        const meta = tx.objectStore(STORE_META);
        const keep = all ? null : await done(meta.get(slotKey(3 - n)));
        for (const k of SLOTS) if (all || k === n) meta.delete(slotKey(k));
        dropOthers(tx.objectStore(STORE_CHUNKS), keep ? [keep.id] : []);
        await finished(tx);
      } catch (e) {
        throw fail('store');
      }
    });
  }

  const api = {
    CHANNEL, DB_NAME, DB_VERSION, STORE_META, STORE_CHUNKS, META_KEY, SLOTS, slotKey, CHUNK_BYTES, SOUND_KEY,
    STATUS_MS, LOST_MS, PREVIEW_TTL_MS, PREVIEW_KEEP_MS, PREVIEW_IDLE_MS, PROBE_TIMEOUT_MS, STATES, ERRORS,
    STUCK_MS, AUDIO_NUDGE_GAP_MS, RETRY_GAP_MS,
    FILM_MAX_H, FILM_SOFT_H, FILM_ZOOM, filmBox, sizeLine, parseMsg, displayOf, viewPx, isVideoFile, pauseAction, watchAction, retryOk, retryIn, soundOf, brushOf, BRUSH_MIN, BRUSH_MAX, qrOf, QR_MIN, QR_MAX, shownBlack, previewWanted, filmState, statusText, errorText,
    fmtBytes, fmtDur, chunkRanges, spaceCheck, migrateMeta, nextSlot, pickSlot, keepGaps,
    open, slots, info, probe, save, load, remove, persisted,
  };

  root.XB = root.XB || {};
  root.XB.stageVideo = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
