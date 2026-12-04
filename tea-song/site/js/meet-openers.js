/*
 * XB.meetOpeners — 版本 E（茶園相逢）開場時，系統唱給觀眾聽的老歌（傳統相褒歌的一葩四句，都是唱給對方聽的情歌或褒來褒去的歌）
 *
 * 這個檔案是產生出來的，不要直接改：
 *   清單與白話改 lib/spirit/meet-openers.json，歌詞在 lib/spirit/data.json，
 *   改完執行 node tools/build-meet-openers.js 重新產生（test/meet.test.js 會檢查是不是最新的）。
 *
 * 每一筆 { id: 'song:' + 歌的 id, role: '哥'（男聲；對唱裡男生那一葩）｜'妹'（女聲；對唱裡女生那一葩）, lines: [{ han, tailo, join? } ×4], translation（白話，四句用「；」隔開）,
 *          old: { title, region, place, source } }
 * join（有合音的句子才有）：[k, …]，第 k、k+1 個字共用一個台羅音節（例如「下昏」念 i̋ng），字卡把這兩個字畫成一格。
 * 每一句的台羅音節數＝字數 − join 的組數（產生的時候檢查過）。
 *
 * 純 ES2020、無 import/export；瀏覽器以 <script> 載入，Node 以 require 載入。
 */
(function (root) {
  'use strict';

  const OPENERS = [
    {
      id: 'song:pinglin-055',
      role: '哥',
      lines: [
        { han: '松柏落湖直溜溜', tailo: 'tsâng peh lo̍h ôo ti̍t liu liu' },
        { han: '柴樠點火較光油', tailo: 'tshâ miâ tiám hér khah kng iû' },
        { han: '阿娘生媠白佮幼', tailo: 'a niû sinn suí pe̍h kah iù' },
        { han: '親像竹紙包紅綢', tailo: 'tshin tshiūnn tik tsuá pau âng tiû' }
      ],
      translation: '松柏長在山谷裡，筆直又挺拔；拿松脂來點火，比油燈還要明亮；姑娘妳生得漂亮，皮膚又白又細嫩；就像薄紙包著紅綢，白裡透著紅',
      old: { title: '松柏落湖直溜溜', region: '坪林', place: '樹梅嶺', source: { book: '坪林相褒歌', pages: [124, 125, 126] } }
    },
    {
      id: 'song:sanxia-028',
      role: '哥',
      lines: [
        { han: '兩枝甘蔗平平長', tailo: 'nn̄g ki kam tsià pînn pînn tn̂g' },
        { han: '一枝落䈄較有湯', tailo: 'tsi̍t ki làu ham khah ū thng' },
        { han: '兩个阿娘蹛平遠', tailo: 'nn̄g gê a niû tuà pînn hn̄g' },
        { han: '一个有心較久長', tailo: 'tsi̍t ê ū sim khah kú tn̂g' }
      ],
      translation: '兩根甘蔗長得一樣長；其中一根節距長，汁水比較多；兩位姑娘住得一樣遠；其中有心的那一位，感情才會長長久久',
      old: { title: '兩枝甘蔗平平長', region: '三峽', place: '三峽安坑', source: { book: '三峽相褒歌', pages: [62, 63, 64] } }
    },
    {
      id: 'song:sanxia-070',
      role: '哥',
      lines: [
        { han: '這爿看過彼爿山', tailo: 'tsit pîng khuànn kuè hit pîng suann' },
        { han: '看著阿娘你孤單', tailo: 'khuànn tio̍h a niû lí koo tuann' },
        { han: '阿娘孤單欲按怎', tailo: 'a niû koo tuann bueh án tsuánn' },
        { han: '想著阿娘摸心肝', tailo: 'siūnn tio̍h a niû bong sim kuann' }
      ],
      translation: '從這頭望過去那頭的山；看見姑娘妳孤孤單單；姑娘這麼孤單，可怎麼辦才好；一想到妳，我就撫著胸口心疼',
      old: { title: '插角山頂茶山情歌', region: '三峽', place: '三峽插角', source: { book: '三峽相褒歌', pages: [158, 159, 160, 161, 162, 163, 164, 165, 166] } }
    },
    {
      id: 'song:sanxia-035',
      role: '哥',
      lines: [
        { han: '火車起行十八輪', tailo: 'hér tshia khí kiânn tsa̍p pueh lián' },
        { han: '行到車頭吐白煙', tailo: 'kiânn kàu tshia thâu thòo pe̍h ian' },
        { han: '阿娘生媠毋好展', tailo: 'a niû sinn suí m̄ hó tián' },
        { han: '猶有比你較少年', tailo: 'iáu ū pí lír khah siàu liân' }
      ],
      translation: '火車開動了，十八個輪子跟著轉；一路開到車站，噴出白煙；姑娘妳長得漂亮，也別拿來炫耀；比妳更年輕的人還多的是',
      old: { title: '火車起行十八輪', region: '三峽', place: '三峽安坑', source: { book: '三峽相褒歌', pages: [76, 77, 78] } }
    },
    {
      id: 'song:pinglin-058',
      role: '妹',
      lines: [
        { han: '挽茶一欉過一欉', tailo: 'bán tê tsi̍t tsâng kèr tsi̍t tsâng' },
        { han: '叫哥鬥挽你無通', tailo: 'kiò ko tàu bán lír bô thang' },
        { han: '挽甲一把來相送', tailo: 'bán kah tsi̍t pé lâi sio sàng' },
        { han: '下昏來炒重倍芳', tailo: 'i̋ng lâi tshá tîng pēr phang', join: [0] }
      ],
      translation: '採茶採了一株又一株；請哥哥來幫忙採，你卻不肯；採滿一把就拿來送你；今晚拿去炒，香氣會加倍',
      old: { title: '挽茶一欉過一欉', region: '坪林', place: '樹梅嶺', source: { book: '坪林相褒歌', pages: [130, 131, 132] } }
    },
    {
      id: 'song:pinglin-060',
      role: '妹',
      lines: [
        { han: '桂花有芳免大蕊', tailo: 'kuì hue ū phang bián tuā luí' },
        { han: '鼻起花味心著開', tailo: 'phī khí hue bī sim tio̍h khui' },
        { han: '阿君有緣毋免媠', tailo: 'a kun ū iân m̂ bián suí' },
        { han: '路頭離遠較克虧', tailo: 'lōo thâu lî hn̄g khah khik khui' }
      ],
      translation: '桂花有香氣，花朵不必開得大；一聞到花香，心就跟著開了；阿君只要和我有緣，不必長得好看；只是路途離得遠，比較吃虧',
      old: { title: '桂花有芳免大蕊', region: '坪林', place: '樹梅嶺', source: { book: '坪林相褒歌', pages: [134, 135, 136] } }
    },
    {
      id: 'song:pinglin-064',
      role: '妹',
      lines: [
        { han: '茶仔咧挽仝地場', tailo: 'tê á lerh bán kâng tē tiûnn' },
        { han: '茶仔挽透轉家鄉', tailo: 'tê á bán thàu tńg ka hiunn' },
        { han: '聽若夏茶若發穎', tailo: 'thìng nā hē tê nā huat iúnn' },
        { han: '著叫阿哥來𤆬娘', tailo: 'tio̍h kiò a ko lâi tshuā niû' }
      ],
      translation: '大夥兒在同一片茶園採茶；茶採完了，就各自回家鄉；等到夏茶冒出新芽；就得請阿哥來帶我上山採茶',
      old: { title: '茶仔咧挽仝所在', region: '坪林', place: '樹梅嶺', source: { book: '坪林相褒歌', pages: [142, 143, 144] } }
    },
    {
      id: 'song:pinglin-022',
      role: '妹',
      lines: [
        { han: '林菝有子猶未泡', tailo: 'ná pua̍t tīng tsí iá bēr phò' },
        { han: '毋敢伸手挽予哥', tailo: 'm̂ kánn tshun tshiú bán hōo ko' },
        { han: '是哥金喙毋敢討', tailo: 'sī ko kim tshuì m̂ kánn thó' },
        { han: '有攢哥額毋是無', tailo: 'ū tshuân ko gia̍h m̂ sī bô' }
      ],
      translation: '番石榴的籽還硬，還沒熟到鬆軟；我不敢伸手摘來送給哥哥；是哥哥你金口難開、不敢來討；我有替哥哥留一份，並不是沒有',
      old: { title: '林菝有子猶未冇', region: '坪林', place: '坪林街', source: { book: '坪林相褒歌', pages: [53, 54, 55, 56] } }
    },
    {
      id: 'song:pinglin-063',
      role: '妹',
      lines: [
        { han: '燒酒溫佇茶鈷內', tailo: 'sio tsiú un tīr tê kóo lāi' },
        { han: '大隻閹雞掠來刣', tailo: 'tuā tsiah iam kue lia̍h lâi thâi' },
        { han: '差人落街去買菜', tailo: 'tshe lâng lo̍h kue khìr bué tshài' },
        { han: '心愛哥花猶未來', tailo: 'sim ài ko hue iá bēr lâi' }
      ],
      translation: '酒在茶壺裡溫著；把那隻大閹雞抓來宰了；又叫人上街去買菜；可是我心愛的阿哥，到現在還不見人影',
      old: { title: '燒酒溫佇茶鈷內', region: '坪林', place: '樹梅嶺', source: { book: '坪林相褒歌', pages: [140, 141, 142] } }
    },
    {
      id: 'song:pinglin-077',
      role: '妹',
      lines: [
        { han: '頂坵滿水下坵濁', tailo: 'tíng khu muá tsuí ē khu lô' },
        { han: '稻仔大欉草著挲', tailo: 'tiū á tuā tsâng tsháu tio̍h so' },
        { han: '佮君一人一地號', tailo: 'kah kun tsi̍t lâng tsi̍t tē hō' },
        { han: '毋是愛錢無愛哥', tailo: 'm̂ sī ài tsînn bô ài ko' }
      ],
      translation: '上面那塊田灌滿了水，下面那塊田的水還是濁的；稻子長高了，又得跪在田裡除草；我和你各住一個地方；並不是我只愛錢、不愛你這個阿哥',
      old: { title: '頂坵滿水下坵濁', region: '坪林', place: '坪林街', source: { book: '坪林相褒歌', pages: [169, 170, 171] } }
    },
    {
      id: 'song:pinglin-062',
      role: '妹',
      lines: [
        { han: '韭菜開花直溜溜', tailo: 'kú tshài khui hue ti̍t liu liu' },
        { han: '芹菜開花結規毬', tailo: 'khûn tshài khui hue kiat kui kiû' },
        { han: '想欲嫁君做牽手', tailo: 'siūnn berh kè kun tsò khan tshiú' },
        { han: '爸母主婚袂自由', tailo: 'pē bú tsú hun buē tsīr iû' }
      ],
      translation: '韭菜開了花，花莖直直挺立；芹菜開了花，一叢叢結成一團；我很想嫁給你，做你的妻子；可是婚事得聽父母作主，由不得我自己',
      old: { title: '韭菜開花直溜溜', region: '坪林', place: '樹梅嶺', source: { book: '坪林相褒歌', pages: [138, 139, 140] } }
    },
    {
      id: 'song:sanxia-010',
      role: '妹',
      lines: [
        { han: '白紙寫字青紙包', tailo: 'pe̍h tsuá siá lī tshinn tsuá pau' },
        { han: '欲買三仙尪仔頭', tailo: 'berh bué sann sián ang á thâu' },
        { han: '欲寄郵便較快到', tailo: 'berh kià iû piān khah khuài kàu' },
        { han: '吩咐阿哥來娘兜', tailo: 'huan hù a ko lâi niû tau' }
      ],
      translation: '白紙寫好信，用青色的紙包起來；要去買一張三分錢的郵票；交給郵局寄，比較快送到；交代阿哥到我家來',
      old: { title: '白紙寫字青紙包', region: '三峽', place: '三峽安坑', source: { book: '三峽相褒歌', pages: [24, 25, 26] } }
    }
  ];

  root.XB = root.XB || {};
  root.XB.meetOpeners = OPENERS;
  if (typeof module !== 'undefined' && module.exports) module.exports = OPENERS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
