/*
 * XB.singSongs — 演唱者字卡（/sing，sing.html）內建的六首相褒歌
 *
 * 出處：《臺灣相褒歌樂譜集》對唱篇 B01–B06（頁 80–91），照使用者 2026-12-06 拍的書頁抄的：
 *   台語漢字、每個字下面的台羅（照書上，唱的音：例如過 kèr、佇 tīr、揣 tshēr、欲 berh、你 lír）、華語譯文、注釋。
 *   樂譜、歌詞賞析沒抄。演唱、採譜、採詞的人名沒抄。
 *
 * 每一筆 { id: 'book:B01', no: 'B01', title, role: '妹'（女生唱的）｜'哥'（男生唱的）,
 *          lines: [{ han, tailo, join? } ×4], translation（華語譯文）, notes: ['詞：解釋', …], source: { book, part, no, pages } }
 * 襯字（唱的時候加上去、不算七個字的字）：han 用全形括號（是），tailo 用半形括號 (sī)，和書上一樣。
 *   一個括號一個襯字，括號裡是一個字、一個音節。
 * join（有合音的句子才有）：[k, …]，第 k、k+1 個字（不算括號，算襯字）共用一個台羅音節（今仔日唱成 Kiann-ji̍t），
 *   和 js/meet-openers.js 的 join 一樣。每一句的台羅音節數＝字數（含襯字）− join 的組數（test/sing-songs.test.js 檢查）。
 * 台羅照書上寫：大小寫、連字號都照抄（句首大寫）；比對音節時不分大小寫。
 *
 * 純 ES2020、無 import/export；瀏覽器以 <script> 載入（root.XB.singSongs），Node 以 require 載入。
 */
(function (root) {
  'use strict';

  const BOOK = '臺灣相褒歌樂譜集';
  const src = (no, pages) => ({ book: BOOK, part: '對唱篇', no, pages });

  const SONGS = [
    {
      id: 'book:B01',
      no: 'B01',
      title: '透早挽茶澹露水',
      role: '妹',
      lines: [
        { han: '透早挽茶澹露水', tailo: 'Thàu-tsá bán tê tâm lòo-tsuí' },
        { han: '挽甲一籗（是）錐錐錐', tailo: 'Bán kah tsi̍t khah (sī) tsui-tsui-tsui' },
        { han: '今日挽茶佇這位', tailo: 'Kim-li̍t bán tê tī tsit uī' },
        { han: '等無哥來（是）心袂開', tailo: 'Tán bô ko lâi (sī) sim buē khui' },
      ],
      translation: '一大早去採茶，被露水沾溼，採了滿滿的一整茶簍的茶葉，今天在這裡採茶，等不到哥哥到來，心情很不開心。',
      notes: ['錐錐錐：形容裝得滿滿的、堆滿到尖起來的意思。', '佇這位：在這裡。', '心袂開：心有所思、不開心。'],
      source: src('B01', [80, 81]),
    },
    {
      id: 'book:B02',
      no: 'B02',
      title: '這爿行過彼爿湖',
      role: '哥',
      lines: [
        { han: '（講）這爿行過彼爿湖', tailo: '(kóng) Tsit pîng kiânn-kèr hit pîng ôo' },
        { han: '（啊）行甲一片大茶埔', tailo: '(ah) Kiânn kah tsi̍t phiàn tuā tê-poo' },
        { han: '（啊）看娘挽茶（嘛）真辛苦', tailo: '(ah) Khuànn niû bán tê (mā) tsin sin-khóo' },
        { han: '白白面肉（講）曝甲烏', tailo: 'Pe̍h-pe̍h bīn-bah (kóng) pha̍k kah oo' },
      ],
      translation: '這邊走到那邊的茶園，走到一片大茶園，看到妳採茶的樣子真是辛苦，白白的膚色都被曬黑了。',
      notes: ['湖：兩山之間低窪處，也用以計算茶園單位。', '茶埔：茶樹生長的地方。', '面肉：指臉上的肌膚。'],
      source: src('B02', [82, 83]),
    },
    {
      id: 'book:B03',
      no: 'B03',
      title: '我娘辛苦倚茶部',
      role: '妹',
      lines: [
        { han: '我娘辛苦倚茶部', tailo: 'Guá niû sin-khóo uá tê-phō' },
        { han: '一來二去（是）為阿哥', tailo: 'It lâi lī khì (sī) uī a-ko' },
        { han: '為哥掛心（我）穡袂做', tailo: 'Uī ko kuà-sim (guá) sit buē-tsò' },
        { han: '想欲挽茶煞挽無', tailo: 'Siūnn-beh bán tê suah bán bô' },
      ],
      translation: '我辛苦走近茶樹叢，來來去去都是為了你，掛念著你以致無法如常工作，想採茶卻沒採多少。',
      notes: ['倚：靠近。', '茶部：茶樹叢。部，計算樹叢的單位。', '掛心：心中繫念。', '穡：工作。'],
      source: src('B03', [84, 85]),
    },
    {
      id: 'book:B04',
      no: 'B04',
      title: '看娘挽茶佇山頂',
      role: '哥',
      lines: [
        { han: '（講）看娘挽茶（嘛）佇山頂', tailo: '(kóng) Khuànn niû bán tê (mā) tīr suann-tíng' },
        { han: '我兄（是）行甲山下爿', tailo: 'Guá hiann (sī) kiânn kah suann ē-pîng' },
        { han: '毋捌（講）蹈嶺（是）誠僥倖', tailo: 'M̄-pat (kóng) peh-niá (sī) tsiânn hiau-hīng' },
        { han: '蹈起跋落（講）誠不明', tailo: 'Peh-khí pua̍h-lo̍h (kóng) tsiânn put-bîng' },
      ],
      translation: '遠遠看到妳在山頂採茶，於是我一路走近到山腳下。很可惜我不曾爬山，如果我在走向妳的爬山路程中頻頻跌倒，只能算是意外。',
      notes: ['行：走。', '下爿：下方，指山腳下。', '毋捌：不曾。', '僥倖：表可憐、惋惜、遺憾。', '不明：查無原由的意外。'],
      source: src('B04', [86, 87]),
    },
    {
      id: 'book:B05',
      no: 'B05',
      title: '我娘開喙欲問兄',
      role: '妹',
      lines: [
        { han: '我娘開喙欲問兄', tailo: 'Guá niû khui-tshuì bueh mn̄g hiann' },
        { han: '（啊）今日哪會遮罕行', tailo: '(ah) Kim-li̍t ná ē tsiah hán-kiânn' },
        { han: '行來茶山著蹈嶺', tailo: 'Kiânn-lâi tê-suann tio̍h peh-niá' },
        { han: '大日遮大你毋驚', tailo: 'Tuā-li̍t tsiah tuā lí m̄ kiann' },
      ],
      translation: '我開口想請教哥哥，今天怎麼那麼難得到此，走到茶山這裡得翻山越嶺，太陽這麼大你竟然不怕。',
      notes: ['開喙：張開喙巴開始說。', '哪會：怎麼會。', '蹈：爬。攀登。', '大日：大太陽，陽光炙熱。', '毋驚：不怕。'],
      source: src('B05', [88, 89]),
    },
    {
      id: 'book:B06',
      no: 'B06',
      title: '今仔日歇睏穡無做',
      role: '哥',
      lines: [
        // 今仔日唱成兩個音節 Kiann-ji̍t：「今仔」合成一個音（不算括號，第 1、2 個字）
        { han: '（講）今仔日（講）歇睏穡無做', tailo: '(kóng) Kiann-ji̍t (kóng) hioh-khùn sit bô tsò', join: [1] },
        { han: '專工揣娘欲𨑨迌', tailo: 'Tsuan-kang tshēr niû berh thit-thô' },
        { han: '想欲佮娘（你）挽𫝛部', tailo: 'Siūnn-berh kah niû (lír) bán sāng phō' },
        { han: '有攢哥額抑是無', tailo: 'Ū tshuân ko gia̍h iah-sī bô' },
      ],
      translation: '今日我休假不用工作，於是專程上山來找妳玩，想和妳在同一排茶樹叢採茶，妳是否有預留我的份呢？',
      notes: ['歇睏：休息。', '專工：專程。', '揣：找、拜訪。', '𨑨迌：玩、同樂。', '𫝛：相同。', '攢：準備。', '額：分量、限定的數目。'],
      source: src('B06', [90, 91]),
    },
  ];

  const byId = (id) => SONGS.find((s) => s.id === id) || null;

  const api = { SONGS, BOOK, byId };
  root.XB = root.XB || {};
  root.XB.singSongs = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
