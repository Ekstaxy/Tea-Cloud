/*
 * 相褒歌資料庫（XB.songs）
 * ------------------------------------------------------------
 * - songs：10 首傳統相褒歌（宜蘭礁溪 8 首、澎湖 2 首），每首四句、每句七字。
 *   來源與考證請見 research/songs-sources.md。
 * - presets：文字雲（茶樹）初始的 40 個預設字詞（越前面越靠近樹冠中心）。
 *   p17 之後的詞一律取自 js/dict.js（tw / tailo 原樣照抄，input 為辭典的華語鍵）。
 *
 * 資料形狀：
 *   Song = { id, title, origin, source, sourceNote, gloss,
 *            lines: Line[4]（Line = [{ han, tailo }] 共 7 筆）,
 *            rhymeLines: number[]（押韻的行，0-based）,
 *            templates: Slot[][]（預先挖好的空格組；Slot = { line, start, len, rhyme? }）,
 *            quiz: Quiz }（給 quiz.html 測驗用，茶樹不讀；測驗頁 2026-12-04 拿掉了，欄位留著）
 *   Quiz = { persona, tagline（結果頁的稱號與一句話）, desc, why（「為什麼是這首」的兩段範本文字）,
 *            fit:  { mood, together, express, value }（四題各一個最符合的選項 id，答中各得 2 分）,
 *            near: { 題目 id: [選項 id] }（也算符合的選項，答中各得 1 分；可省略） }
 *     選項 id 原本定義在 js/quiz.js 的 QUESTIONS（和 test/quiz-balance.js 一起 2026-12-04 拿掉了，要看去翻 git 紀錄）。
 *   Word = { id, input, tw, tailo, chars: [{ han, tailo }], source, createdAt }
 *
 * 台羅採教育部臺灣台語羅馬字拼音（聲調用附加符號、鼻化用 nn、寫 oo）。
 * 漢字一律取「唱時的白話音」。
 */
(function (root) {
  // 小工具：把「漢字 / 台羅（以空白分音節）」兩個字串拼成一行 Line
  function line(hanStr, tailoStr) {
    const hans = Array.from(hanStr);
    const tls = tailoStr.trim().split(/\s+/);
    if (hans.length !== 7 || tls.length !== 7) {
      throw new Error('每句必須七字、七音節：' + hanStr + ' / ' + tailoStr);
    }
    return hans.map((han, i) => ({ han: han, tailo: tls[i] }));
  }

  // 小工具：預設字詞（input 省略時 = tw，即華語輸入與台語漢字相同）
  function word(id, tw, tailo, input) {
    const hans = Array.from(tw);
    const tls = tailo.split('-');
    if (hans.length !== tls.length) {
      throw new Error('字數與音節數不符：' + tw + ' / ' + tailo);
    }
    return {
      id: id,
      input: input === undefined ? tw : input,
      tw: tw,
      tailo: tailo,
      chars: hans.map((han, i) => ({ han: han, tailo: tls[i] })),
      source: 'preset',
      createdAt: 0
    };
  }

  const ILC_POST24 =
    'https://2blog.ilc.edu.tw/3860/2012/01/22/%e6%9e%97%e9%98%bf%e6%ba%a5%e5%94%b1-%e5%90%b3%e6%96%bd%e7%be%8e%e9%9b%b2%e5%94%b1%e7%9b%b8%e8%a4%92%e6%ad%8c/';
  const ILC_NOTE =
    '（莊文龍「歡喜相褒學臺語」部落格，礁溪耆老林阿溥、吳施美雲演唱，2011/12/7 整理；台羅由本專案依教育部臺灣台語常用詞辭典標注）';

  const songs = [
    {
      id: 's01',
      title: '這爿望過彼爿溪',
      origin: '宜蘭縣礁溪鄉',
      source: '傳統',
      sourceNote:
        'https://2blog.ilc.edu.tw/3860/2010/11/24/%e8%b3%b4%e9%99%b3%e5%90%ab%e6%b2%99%e5%90%b3%e9%80%a3%e6%b1%a0%e7%9b%b8%e8%a4%92%e6%ad%8c/ （莊文龍「歡喜相褒學臺語」部落格，礁溪耆老賴陳含沙演唱；台羅由本專案依教育部辭典標注）',
      gloss: '從這邊望向對岸的溪邊，看見姑娘正在採茶；問妳向情郎討了多少，零頭不算整整一百個——挑逗式的相褒。',
      lines: [
        line('這爿望過彼爿溪', 'tsit pîng bāng kuè hit pîng khe'),
        line('看著阿娘在挽茶', 'khuànn tio̍h a niû tī bán tê'),
        // 「客兄」為「契兄 khè-hiann」（情夫）的民間俗寫，依教育部辭典讀第 3 聲 khè
        line('問你客兄討外濟', 'mn̄g lí khè hiann thó guā tsē'),
        line('零星無算一百个', 'lân san bô sǹg tsi̍t pah ê')
      ],
      rhymeLines: [0, 1, 2, 3],
      templates: [
        // 阿娘→X、客兄→Y
        [{ line: 1, start: 2, len: 2 }, { line: 2, start: 2, len: 2 }],
        // 看著 X 在 Y（Y 落在押韻位）
        [{ line: 1, start: 2, len: 2 }, { line: 1, start: 5, len: 2, rhyme: true }],
        // 阿娘→X、零星→Y
        [{ line: 1, start: 2, len: 2 }, { line: 3, start: 0, len: 2 }]
      ],
      quiz: {
        persona: '隔溪鬥嘴的開心果',
        tagline: '一開口，就逗得對岸笑出來',
        desc: '這樣的人反應快、愛說笑，看到在意的人就忍不住想逗他兩句。玩笑裡藏著好感，熱鬧又不做作，走到哪裡都有笑聲。',
        why: '這首歌隔著一條溪，對著採茶的姑娘喊話，一句比一句敢講。你來我往、越鬥越熱鬧，是最有你味道的鬥嘴歌。',
        fit: { mood: 'hope', together: 'talk', express: 'say', value: 'sincere' },
        near: { together: ['adventure'] }
      }
    },
    {
      id: 's02',
      title: '挽茶查某上艱苦',
      origin: '宜蘭縣礁溪鄉',
      source: '傳統',
      sourceNote: ILC_POST24 + ' ' + ILC_NOTE,
      gloss: '採茶的女子最辛苦，白白的臉曬得黑黑；小腿曬著太陽、臉朝著土，天一亮就採到天黑。',
      lines: [
        line('挽茶查某上艱苦', 'bán tê tsa bóo siōng kan khóo'),
        line('面肉白白曝甲烏', 'bīn bah pe̍h pe̍h pha̍k kah oo'),
        line('跤骿曝日面向土', 'kha phiann pha̍k ji̍t bīn ǹg thôo'),
        line('天光挽甲透暗烏', 'thinn kng bán kah thàu àm oo')
      ],
      rhymeLines: [0, 1, 2, 3],
      templates: [
        // 挽茶→X、查某→Y
        [{ line: 0, start: 0, len: 2 }, { line: 0, start: 2, len: 2 }],
        // 茶→X、天光→Y
        [{ line: 0, start: 1, len: 1 }, { line: 3, start: 0, len: 2 }],
        // 查某→X、土→押韻字
        [{ line: 0, start: 2, len: 2 }, { line: 2, start: 6, len: 1, rhyme: true }]
      ],
      quiz: {
        persona: '默默打拚的採茶人',
        tagline: '再辛苦，也一葉一葉挽下去',
        desc: '這樣的人很能吃苦，也看得見別人的辛苦。累了不太掛在嘴邊，一步一步把日子過下去。',
        why: '這首歌唱採茶女從天亮做到天黑，白白的臉曬得黑黑，頂著太陽、臉朝著土低頭工作。它老實唱出「上艱苦」，卻沒有怨誰，只是一天一天做下去，就像你。',
        fit: { mood: 'wistful', together: 'dream', express: 'care', value: 'understand' },
        near: { mood: ['calm'] }
      }
    },
    {
      id: 's03',
      title: '挽茶一字毋通學',
      origin: '宜蘭縣礁溪鄉',
      source: '傳統',
      sourceNote: ILC_POST24 + ' ' + ILC_NOTE,
      gloss: '採茶這一行千萬別學，吹風曬日會變成老太婆；回來只想和情郎好，可別變了心把我們看輕。',
      lines: [
        line('挽茶一字毋通學', 'bán tê tsi̍t jī m̄ thang o̍h'),
        line('吹風曝日變老婆', 'tshue hong pha̍k ji̍t piàn lāu pô'),
        line('轉來想欲佮君好', 'tńg lâi siūnn beh kah kun hó'),
        line('毋通變心看咱無', 'm̄ thang piàn sim khuànn lán bô')
      ],
      // 首句「學 o̍h」與其餘三句（o）韻尾不同，只取後三句
      rhymeLines: [1, 2, 3],
      templates: [
        // 挽茶→X、君→Y
        [{ line: 0, start: 0, len: 2 }, { line: 2, start: 5, len: 1 }],
        // 吹風→X、曝日→Y
        [{ line: 1, start: 0, len: 2 }, { line: 1, start: 2, len: 2 }],
        // 茶→X、風→Y、日→Z
        [{ line: 0, start: 1, len: 1 }, { line: 1, start: 1, len: 1 }, { line: 1, start: 3, len: 1 }]
      ],
      quiz: {
        persona: '重情守約的人',
        tagline: '心交出去了，就盼你別變',
        desc: '這樣的人重感情、說話算話。把一個人放進心裡，就希望對方也一樣認真，不要轉身就變了心。',
        why: '這首歌從「挽茶一字毋通學」唱到「毋通變心看咱無」，一邊煩惱生活，一邊認真地向心上人要一個承諾。',
        fit: { mood: 'lost', together: 'talk', express: 'say', value: 'trust' },
        near: { express: ['time'] }
      }
    },
    {
      id: 's04',
      title: '手攑鋤頭巡田水',
      origin: '宜蘭縣礁溪鄉',
      source: '傳統',
      sourceNote: ILC_POST24 + ' ' + ILC_NOTE,
      gloss: '手拿鋤頭去巡田水，巡到小妹家的大竹圍；看見我的姑娘十分漂亮，兩人相好分也分不開。',
      lines: [
        line('手攑鋤頭巡田水', 'tshiú gia̍h tî thâu sûn tshân tsuí'),
        line('巡到小妹大竹圍', 'sûn kàu sió muē tuā tik uî'),
        line('看著我娘十分媠', 'khuànn tio̍h guá niû tsa̍p hun suí'),
        line('兩人相好分袂開', 'nn̄g lâng sio hó pun bē khui')
      ],
      rhymeLines: [0, 1, 2, 3],
      templates: [
        // 小妹→X、我娘→Y
        [{ line: 1, start: 2, len: 2 }, { line: 2, start: 2, len: 2 }],
        // 田水→押韻雙字（如溪水）、小妹→Y
        [{ line: 0, start: 5, len: 2, rhyme: true }, { line: 1, start: 2, len: 2 }],
        // 田→X、我娘→Y
        [{ line: 0, start: 5, len: 1 }, { line: 2, start: 2, len: 2 }]
      ],
      quiz: {
        persona: '一眼就看見你好的人',
        tagline: '巡田水，也要繞到你家門口',
        desc: '這樣的人很會發現身邊人的好。不一定說很多甜言蜜語，卻願意為了喜歡的人多走一段路。',
        why: '這首歌的主角拿著鋤頭巡田水，一路巡到心上人家門口，看著她就覺得「十分媠」，兩人好到「分袂開」。這份單純的黏，正是這首歌最可愛的地方。',
        fit: { mood: 'hope', together: 'quiet', express: 'time', value: 'company' },
        near: { together: ['adventure'] }
      }
    },
    {
      id: 's05',
      title: '手攑鋤頭欲掘岸',
      origin: '宜蘭縣礁溪鄉',
      source: '傳統',
      sourceNote: ILC_POST24 + ' ' + ILC_NOTE,
      gloss: '手拿鋤頭要去掘田岸，只盼太陽快快下山；回來好和情郎作伴，兩人相好同一條心。',
      lines: [
        line('手攑鋤頭欲掘岸', 'tshiú gia̍h tî thâu beh ku̍t huānn'),
        line('愛欲日頭緊落山', 'ài beh ji̍t thâu kín lo̍h suann'),
        line('轉來佮君通作伴', 'tńg lâi kah kun thang tsò phuānn'),
        line('兩个相好仝心肝', 'nn̄g ê sio hó kāng sim kuann')
      ],
      rhymeLines: [0, 1, 2, 3],
      templates: [
        // 日頭→X、君→Y
        [{ line: 1, start: 2, len: 2 }, { line: 2, start: 3, len: 1 }],
        // 鋤頭→X、日頭→Y
        [{ line: 0, start: 2, len: 2 }, { line: 1, start: 2, len: 2 }],
        // 君→X、心肝→押韻雙字
        [{ line: 2, start: 3, len: 1 }, { line: 3, start: 5, len: 2, rhyme: true }]
      ],
      quiz: {
        persona: '等日頭落山的伴',
        tagline: '做完今天的事，就回來陪你',
        desc: '這樣的人踏實、不急不躁。不需要轟轟烈烈，做完該做的事，就想回到合得來的人身邊。',
        why: '這首歌一邊掘田岸、一邊盼著太陽快下山，好回來和心上人作伴，最後唱「兩个相好仝心肝」。兩個人同一條心，是這首歌最動人的默契。',
        fit: { mood: 'calm', together: 'quiet', express: 'care', value: 'understand' },
        near: { express: ['time'], value: ['company'] }
      }
    },
    {
      id: 's06',
      title: '水錦開花白猜猜',
      origin: '宜蘭縣礁溪鄉',
      source: '傳統',
      sourceNote:
        ILC_POST24 + ' ' + ILC_NOTE +
        '；同型「歌仔頭」另見黃正焰、游林阿囡、陸貴香、黃陳採諸版本 https://2blog.ilc.edu.tw/3860/2010/10/30/%e9%bb%83%e6%ad%a3%e7%84%b0%e5%92%8c%e6%b8%b8%e6%9e%97%e9%98%bf%e5%9b%a1%e5%b0%8d%e8%a4%92-%e6%ad%8c%e4%bb%94%e9%a0%ad/',
      gloss: '木槿開花白茫茫，月桃開花垂下來；邀我對唱相褒我最愛，早上沒吃飯就專程趕來——傳統開場用的「歌仔頭」。',
      lines: [
        line('水錦開花白猜猜', 'tsuí gím khui hue pe̍h tshai tshai'),
        line('月桃開花頕落來', 'gue̍h thô khui hue tàm lo̍h lâi'),
        line('招我相褒我上愛', 'tsio guá sio po guá siōng ài'),
        line('早起無食專工來', 'tsá khí bô tsia̍h tsuan kang lâi')
      ],
      rhymeLines: [0, 1, 2, 3],
      templates: [
        // 水錦→X、月桃→Y
        [{ line: 0, start: 0, len: 2 }, { line: 1, start: 0, len: 2 }],
        // 花→X、花→Y
        [{ line: 0, start: 3, len: 1 }, { line: 1, start: 3, len: 1 }],
        // 相褒→X（如採茶）、早起→Y
        [{ line: 2, start: 2, len: 2 }, { line: 3, start: 0, len: 2 }]
      ],
      quiz: {
        persona: '一招就到的歌仔頭',
        tagline: '一有人邀，早餐沒吃也趕來',
        desc: '這樣的人熱情又好奇，對新鮮事總是躍躍欲試。只要有人邀，常常第一個到，開心全寫在臉上。',
        why: '這是相褒歌開場用的「歌仔頭」。花開得正熱鬧，一聽到有人招呼相褒就說「我上愛」，早上沒吃飯也專程趕來，跟你一樣滿腔熱情。',
        fit: { mood: 'hope', together: 'adventure', express: 'say', value: 'sincere' },
        near: { express: ['gift'] }
      }
    },
    {
      id: 's07',
      title: '雙跤踏到戶橂外',
      origin: '宜蘭縣礁溪鄉',
      source: '傳統',
      sourceNote: ILC_POST24 + ' ' + ILC_NOTE,
      gloss: '雙腳踏出門檻外，來到山頂就愛唱歌；朋友姊妹別笑我，不是唱歌想要炫耀。',
      lines: [
        line('雙跤踏到戶橂外', 'siang kha ta̍h kàu hōo tīng guā'),
        line('來到山頂愛唱歌', 'lâi kàu suann tíng ài tshiùnn kua'),
        line('朋友姐妹莫笑我', 'pîng iú tsé muē mài tshiò guá'),
        line('毋是唱歌欲虛華', 'm̄ sī tshiùnn kua beh hi hua')
      ],
      rhymeLines: [0, 1, 2, 3],
      templates: [
        // 山頂→X（如茶山）、朋友→Y
        [{ line: 1, start: 2, len: 2 }, { line: 2, start: 0, len: 2 }],
        // 唱歌→押韻雙字、唱歌→Y
        [{ line: 1, start: 5, len: 2, rhyme: true }, { line: 3, start: 2, len: 2 }],
        // 山→X、姐妹→Y
        [{ line: 1, start: 2, len: 1 }, { line: 2, start: 2, len: 2 }]
      ],
      quiz: {
        persona: '走上山頂唱歌的人',
        tagline: '不是愛現，是真的歡喜',
        desc: '這樣的人自在、喜歡開闊的地方。做一件事是因為真心喜歡，不是為了給人看，快樂很單純。',
        why: '這首歌一踏出門就往山頂去，到了就想唱歌，還跟朋友姐妹說「毋是唱歌欲虛華」。那份不為炫耀、真心的快樂，和你很像。',
        fit: { mood: 'calm', together: 'adventure', express: 'time', value: 'sincere' },
        near: { mood: ['hope'], value: ['understand'] }
      }
    },
    {
      id: 's08',
      title: '火車起行在蘇澳',
      origin: '宜蘭縣礁溪鄉三民村',
      source: '傳統',
      sourceNote:
        'https://2blog.ilc.edu.tw/3860/2010/10/30/%e4%b8%89%e6%b0%91%e6%9e%97%e5%a4%a9%e8%b3%9c%e8%80%81%e6%9d%91%e9%95%b7%e7%bf%81%e6%9f%90%e5%b0%8d%e8%a4%92%e7%9b%b8%e8%a4%92%e6%ad%8c/ （莊文龍「歡喜相褒學臺語」部落格，礁溪三民村林天賜老村長演唱；台羅由本專案依教育部辭典標注）',
      gloss: '火車從蘇澳開出，看見海水白浪滔滔；年輕時有錢才和姑娘好，沒錢姑娘就不理你了。',
      lines: [
        line('火車起行在蘇澳', 'hué tshia khí kiânn tī Soo ò'),
        line('看見海水白波波', 'khuànn kìnn hái tsuí pe̍h pho pho'),
        line('少年有錢共娘好', 'siàu liân ū tsînn kā niû hó'),
        line('無錢予娘煞看無', 'bô tsînn hōo niû suah khuànn bô')
      ],
      rhymeLines: [0, 1, 2, 3],
      templates: [
        // 蘇澳→押韻雙字、海水→Y
        [{ line: 0, start: 5, len: 2, rhyme: true }, { line: 1, start: 2, len: 2 }],
        // 海水→X、娘→Y、娘→Z
        [{ line: 1, start: 2, len: 2 }, { line: 2, start: 5, len: 1 }, { line: 3, start: 3, len: 1 }],
        // 火車→X、少年→Y（如阿哥）
        [{ line: 0, start: 0, len: 2 }, { line: 2, start: 0, len: 2 }]
      ],
      quiz: {
        persona: '看透世情的旅人',
        tagline: '窗外是海，心裡有數',
        desc: '這樣的人走過不少地方，看得多、想得也多。說話不愛來虛的，分得清誰是真心、誰只是一時。',
        why: '這首歌從蘇澳坐火車看海唱起，一轉就點破「少年有錢共娘好，無錢予娘煞看無」。帶點自嘲，也說出一個老道理：真心不該跟著錢走。',
        fit: { mood: 'lost', together: 'adventure', express: 'say', value: 'trust' }
      }
    },
    {
      id: 's09',
      title: '一欉好花在城頂',
      origin: '澎湖縣西嶼鄉赤馬村',
      source: '傳統',
      sourceNote:
        'https://song.phhcc.gov.tw/library/library03-1.asp?lpid=17 （澎湖縣文化局「澎湖褒歌」褒歌圖書館—愛情篇，薛楊腰講述，1995/2/19；台羅依該頁數字調標音轉寫為附加符號）',
      gloss: '一叢好花開在城頂上，這時花開正鮮；向姑娘討花她卻不肯，等花謝了再送給郎君就沒用了。',
      lines: [
        line('一欉好花在城頂', 'tsi̍t tsâng hó hue tsāi siânn tíng'),
        line('這陣花開當咧清', 'tsit tsūn hue khui tng teh tshing'),
        line('共娘討花娘毋肯', 'kāng niû thó hue niû m̄ khíng'),
        line('花謝送君無路用', 'hue siā sàng kun bô lōo īng')
      ],
      rhymeLines: [0, 1, 2, 3],
      templates: [
        // 四個「花」全換成同一個字
        [
          { line: 0, start: 3, len: 1 },
          { line: 1, start: 2, len: 1 },
          { line: 2, start: 3, len: 1 },
          { line: 3, start: 0, len: 1 }
        ],
        // 城→X、娘→Y、娘→Z
        [{ line: 0, start: 5, len: 1 }, { line: 2, start: 1, len: 1 }, { line: 2, start: 4, len: 1 }],
        // 好花→X、花謝→Y
        [{ line: 0, start: 2, len: 2 }, { line: 3, start: 0, len: 2 }]
      ],
      quiz: {
        persona: '把握花開時的人',
        tagline: '心意要趁花開時送',
        desc: '這樣的人感情細膩，很懂「及時」的可貴。好話、好意都想趁早送出去，不想等到來不及。',
        why: '這首歌借一欉好花說心事：花開正好時向姑娘討，她不肯；等花謝了才送，就「無路用」了。它唱的是怕錯過的心急，也提醒人把握當下。',
        fit: { mood: 'wistful', together: 'talk', express: 'gift', value: 'understand' },
        near: { mood: ['hope'], value: ['sincere'] }
      }
    },
    {
      id: 's10',
      title: '菜豆開花直文文',
      origin: '澎湖縣白沙鄉中屯村',
      source: '傳統',
      sourceNote:
        'https://song.phhcc.gov.tw/library/library03-1.asp?lpid=49 （澎湖縣文化局「澎湖褒歌」褒歌圖書館—愛情篇，中屯村曾老太太講述，1993/11/12；台羅依該頁數字調標音轉寫，「欲」依教育部辭典寫 beh）',
      gloss: '菜豆開花直直地垂著，阿哥送姑娘一條青手巾；要讓姑娘解開心中愁悶，相隔千里也思念著郎君。',
      lines: [
        line('菜豆開花直文文', 'tshài tāu khui hue ti̍t bûn bûn'),
        line('阿哥送娘青手巾', 'a ko sàng niû tshinn tshiú kun'),
        line('欲予阿娘解心悶', 'beh hōo a niû kué sim būn'),
        line('離開千里也思君', 'lī khui tshian lí iā su kun')
      ],
      rhymeLines: [0, 1, 2, 3],
      templates: [
        // 菜豆→X、阿哥→Y、阿娘→Z
        [{ line: 0, start: 0, len: 2 }, { line: 1, start: 0, len: 2 }, { line: 2, start: 2, len: 2 }],
        // 花→X、青→Y、心→Z
        [{ line: 0, start: 3, len: 1 }, { line: 1, start: 4, len: 1 }, { line: 2, start: 5, len: 1 }],
        // 菜豆→X、千里→Y（如茶山）
        [{ line: 0, start: 0, len: 2 }, { line: 3, start: 2, len: 2 }]
      ],
      quiz: {
        persona: '千里外也掛念你的人',
        tagline: '一條手巾，帶著我的心',
        desc: '這樣的人重感情，常把關心放進小東西、小動作裡。就算隔得再遠，也想讓對方知道：我還記得你。',
        why: '這首歌裡阿哥送阿娘一條青手巾，想解她的心悶，就算相隔千里也思念著。一份小小的心意，裝著長長的掛念。',
        fit: { mood: 'wistful', together: 'dream', express: 'gift', value: 'company' },
        near: { together: ['quiet'], express: ['care'] }
      }
    }
  ];

  // 文字雲初始的 40 個預設詞。陣列順序 = 沒有觀眾字詞時離樹冠中心的遠近（越前面越中間）。
  // p01–p16：華語輸入 = 台語漢字。
  // p17–p40：取自 js/dict.js，第 4 個參數是觀眾會打的華語（與台語漢字不同時，葉子會多一行小字）。
  //   註解中的 [x] 是押韻鍵，可填進押同韻歌曲的押韻位。
  const presets = [
    word('p01', '茶', 'tê'),
    word('p02', '山', 'suann'),
    word('p03', '水', 'tsuí'),
    word('p04', '花', 'hue'),
    word('p05', '月', 'gue̍h'),
    word('p06', '風', 'hong'),
    word('p07', '雨', 'hōo'),
    word('p08', '心', 'sim'),
    word('p09', '歌', 'kua'),
    word('p10', '情', 'tsîng'),
    word('p11', '阿娘', 'a-niû'),
    word('p12', '阿哥', 'a-ko'),
    word('p13', '採茶', 'tshái-tê'),
    word('p14', '春天', 'tshun-thinn'),
    word('p15', '溪水', 'khe-tsuí'),
    word('p16', '茶山', 'tê-suann'),
    word('p17', '相褒', 'sio-po'),                 // [o]   s03、s08
    word('p18', '茶葉', 'tê-hio̍h'),
    word('p19', '啉茶', 'lim-tê', '喝茶'),          // [e]   s01
    word('p20', '褒歌', 'po-kua'),                 // [a]   s07
    word('p21', '媠', 'suí', '漂亮'),               // [ui]  s04
    word('p22', '愛', 'ài'),                       // [ai]  s06
    word('p23', '月娘', 'gue̍h-niû', '月亮'),
    word('p24', '日頭', 'ji̍t-thâu', '太陽'),
    word('p25', '春茶', 'tshun-tê'),               // [e]   s01
    word('p26', '雲', 'hûn'),                      // [un]  s10
    word('p27', '樹', 'tshiū'),
    word('p28', '古錐', 'kóo-tsui', '可愛'),        // [ui]  s04
    word('p29', '緣投', 'iân-tâu', '帥哥'),
    word('p30', '佮意', 'kah-ì', '喜歡'),
    word('p31', '相思', 'siunn-si'),
    word('p32', '坪林', 'Pînn-nâ'),                // [a]   s07
    word('p33', '石碇', 'Tsio̍h-tīng'),             // [ing] s09
    word('p34', '溪', 'khe'),                      // [e]   s01
    word('p35', '海', 'hái'),                      // [ai]  s06
    word('p36', '天星', 'thinn-tshenn', '星星'),
    word('p37', '芳', 'phang', '香'),
    word('p38', '路', 'lōo'),                      // [oo]  s02
    word('p39', '歡喜', 'huann-hí', '高興'),
    word('p40', '緣份', 'iân-hūn', '緣分')         // [un]  s10（教育部推薦用字「緣份」）
  ];

  const api = { songs: songs, presets: presets };
  root.XB = root.XB || {};
  root.XB.songs = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
