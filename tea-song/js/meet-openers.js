/*
 * XB.meetOpeners — 版本 E（茶園相逢）開場時，系統唱給觀眾聽的老歌（傳統相褒歌的一葩四句，都是談情的歌）
 *
 * 這個檔案是產生出來的，不要直接改：
 *   清單與白話改 lib/spirit/meet-openers.json，歌詞在 lib/spirit/data.json，
 *   改完執行 node tools/build-meet-openers.js 重新產生（test/meet.test.js 會檢查是不是最新的）。
 *
 * 每一筆 { id: 'song:' + 歌的 id, role: '哥'（男聲）｜'妹'（女聲）, lines: [{ han, tailo } ×4], translation（白話，四句用「；」隔開）,
 *          old: { title, region, place, source } }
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
      id: 'song:pinglin-040',
      role: '哥',
      lines: [
        { han: '一尾好魚毋食釣', tailo: 'tsi̍t bér hó hîr m̂ tsia̍h tiò' },
        { han: '講走去潭中咧尾那搖', tailo: 'kóng tsáu khìr thâm tiong lerh bér ná iô' },
        { han: '講是阮咧心神用較少', tailo: 'kóng sī gún lerh sim sîn iōng khah tsió' },
        { han: '講欲用網拋咧較快著', tailo: 'kóng berh iōng bāng pha lerh khah khuài tio̍h' }
      ],
      translation: '一條好魚偏偏不肯咬我的釣餌；游到潭水中央，悠悠擺著尾巴；說來是我花的心思太少；改用漁網撒下去，才能快點捕到',
      old: { title: '一尾好魚毋食釣', region: '坪林', place: '金瓜寮', source: { book: '坪林相褒歌', pages: [95, 96, 97] } }
    },
    {
      id: 'song:pinglin-099',
      role: '哥',
      lines: [
        { han: '有心拍石石成磚', tailo: 'ū sim phah tsio̍h tsio̍h tsiânn tsng' },
        { han: '有心作山山成園', tailo: 'ū sim tsoh suann suann tsiânn hn̂g' },
        { han: '有心欲娘兜是無嫌遠', tailo: 'ū sim berh niû tau sī bô hiâm hn̄g' },
        { han: '無嫌噢山嶺咧透天長', tailo: 'bô hiâm o suann niá lerh thàu thinn tn̂g' }
      ],
      translation: '只要有心，石頭也能敲打成磚；只要有心，荒山也能開墾成田園；有心要去姑娘妳家，再遠的路也不嫌；不嫌山嶺連綿，一路長到天邊',
      old: { title: '有心拍石石成磚', region: '坪林', place: '坪林街', source: { book: '坪林相褒歌', pages: [207, 208, 209] } }
    },
    {
      id: 'song:sanxia-022',
      role: '哥',
      lines: [
        { han: '這爿看過彼爿溪', tailo: 'tsit pîng khuànn kèr hit pîng khere' },
        { han: '看著阿娘洗衫頭犁犁', tailo: 'khuànn tio̍h a niû seré sann thâu lerê lerê' },
        { han: '一領衫仔欲倩恁洗', tailo: 'tsi̍t niá sann á berh tshiànn lín seré' },
        { han: '毋知工錢著偌濟', tailo: 'm̄ tsai kang tsînn tio̍h guā tserē' }
      ],
      translation: '我從溪的這一邊望向對岸；看見姑娘低著頭在洗衣裳；我有一件衣服想請妳幫忙洗；不曉得工錢該給妳多少',
      old: { title: '這爿看過彼爿溪', region: '三峽', place: '三峽安坑', source: { book: '三峽相褒歌', pages: [50, 51, 52] } }
    },
    {
      id: 'song:pinglin-058',
      role: '妹',
      lines: [
        { han: '挽茶一欉過一欉', tailo: 'bán tê tsi̍t tsâng kèr tsi̍t tsâng' },
        { han: '叫哥鬥挽你無通', tailo: 'kiò ko tàu bán lír bô thang' },
        { han: '挽甲一把來相送', tailo: 'bán kah tsi̍t pé lâi sio sàng' },
        { han: '下昏來炒重倍芳', tailo: 'i̋ng lâi tshá tîng pēr phang' }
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
      id: 'song:pinglin-019',
      role: '妹',
      lines: [
        { han: '欲去哥兜路頭遠', tailo: 'berh khìr ko tau lōo thâu hn̄g' },
        { han: '一粒山仔咧隔中央', tailo: 'tsi̍t lia̍p suann á lerh keh tiong ng' },
        { han: '彼粒山仔欲來移輾轉', tailo: 'hit lia̍p suann á berh lâi î lìn tńg' },
        { han: '欲來佮哥你蹛仝庄', tailo: 'berh lâi kah ko lír tuà kâng tsng' }
      ],
      translation: '想去哥哥家，路途卻很遠；有一座山隔在中間；想把那座山轉個方向移開；好來和哥哥你住在同一個村子',
      old: { title: '欲去哥兜路頭遠', region: '坪林', place: '坪林街', source: { book: '坪林相褒歌', pages: [47, 48, 49] } }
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
      id: 'song:pinglin-023',
      role: '妹',
      lines: [
        { han: '一遍種茶十外欉', tailo: 'tsi̍t phiàn tsióng tê tsa̍p guā tsâng' },
        { han: '捻來十穎鬥五雙', tailo: 'liàm lâi tsa̍p iúnn tàu gōo sang' },
        { han: '娘仔咧來挽君來弄', tailo: 'niû á leh lâi bán kun lâi lāng' },
        { han: '弄起金條噢銀珠紅', tailo: 'lāng khí kim tiâu oo gûn tsu âng' }
      ],
      translation: '這一片種了十幾棵茶樹；摘下十個嫩芽湊成五對；姑娘我來採茶，郎君你來翻弄茶菁；把茶菁翻得紅通通，像金條、銀珠一樣發亮',
      old: { title: '一遍種茶十外欉', region: '坪林', place: '坪林街', source: { book: '坪林相褒歌', pages: [56, 57, 58] } }
    },
    {
      id: 'song:pinglin-072',
      role: '妹',
      lines: [
        { han: '新釘船仔頭峭峭', tailo: 'sin tàn tsûn á thâu tshio tshio' },
        { han: '一爿划槳兩爿兮搖', tailo: 'tsi̍t pîng kò tsiúnn lióng pîng e iô' },
        { han: '君仔生媠白佮笑', tailo: 'kun á sinn suí pe̍h kah tshiò' },
        { han: '阮無緣份是配袂著', tailo: 'gún bô iân hūn sī phuè buē tio̍h' }
      ],
      translation: '新造的船，船頭翹得高高的；一邊划槳，船身兩邊跟著搖；郎君你長得俊，皮膚白又愛笑；我沒有緣分，配不上你',
      old: { title: '新釘船仔頭峭峭', region: '坪林', place: '坪林', source: { book: '坪林相褒歌', pages: [159, 160, 161] } }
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
