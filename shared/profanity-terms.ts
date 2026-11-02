// WORD LISTS for the name / group-name checker (engine: profanity.ts). Data only: edit this file, not the engine.
//
// HOW TO ADD A TERM
//   1. Write it in lower-case ASCII letters only: no digits, spaces, hyphens or accents. Pinyin goes without tone
//      marks or numbers ("caonima", not "cào nǐ mā" or "cao3ni3ma1"). The checker strips tones, accents, leetspeak
//      (0->o, 1->i/l, 3->e, 4->a, 5->s, @->a, $->s ...), separators, look-alike letters (Cyrillic/Greek/full-width)
//      and stretched letters ("fuuuck") from the INPUT before comparing, so you never list those variants.
//   2. Choose the list:
//        LATIN_SUB    strong terms. Match anywhere inside a word ("xxfuckxx"), or across a spelled-out gap
//                     ("f u c k", "sha bi"). Only put a term here if it does not occur inside innocent words;
//                     if it occurs in a few, add those words to ALLOW_LATIN (the Scunthorpe fix).
//        LATIN_TOKEN  terms that appear inside innocent words ("ass" in "class"). Match only when they ARE a whole
//                     word. Terms of 3 letters or fewer must be a single word on their own (or spelled out with
//                     spaces, "a s s").
//        HAN_SUB      Chinese characters (both Simplified and Traditional forms: list each). Matches anywhere in the
//                     Chinese characters of the text, with other characters between them ignored. Prefer 2+ character
//                     phrases: single characters like 操 (also in 体操, 操场) and 干 are too common.
//   3. If a new term wrongly blocks an everyday word or name, add that word to ALLOW_LATIN / ALLOW_HAN rather than
//      deleting the term. ALLOW entries are removed from the text before matching.
//   4. Add the innocent word to NOT_BLOCKED in profanity.test.ts if it is a regression you want to keep guarding.
//   5. Run `npm test`. profanity.test.ts checks that every term here is still caught, that every nickname the
//      leaderboard can generate passes, and that a set of innocent pinyin/English words still pass.
//
// Coverage (a starting point, not a moderation service): English expletives, slurs and sexual terms; Mandarin
// expletives as pinyin/romanisation; Taiwanese Hokkien, Malaysian/Singapore Hokkien and a few Cantonese forms;
// English-spelled sounds of Mandarin expletives ("cow knee ma") and Chinese-looking spellings of English ones
// ("fa kyu"); and Chinese characters. Review it with whoever moderates before a pilot with young learners.

/** Strong terms: blocked anywhere inside a word, and when spelled out with gaps. */
export const LATIN_SUB: readonly string[] = [
  // English: expletives, insults
  'fuck', 'phuck', 'phuk', 'fvck', 'shit', 'bitch', 'biatch', 'cunt', 'asshole', 'arsehole', 'bastard', 'whore',
  'slut', 'wanker', 'twat', 'bollock', 'dumbass', 'jackass', 'fatass', 'smartass', 'asshat', 'douche', 'goddamn',
  'dickhead', 'cocksucker', 'retard',
  // English: slurs and hate
  'nigger', 'nigga', 'faggot', 'hitler', 'whitepower',
  // English: sexual, abuse, self-harm
  'pussy', 'dildo', 'jizz', 'cumshot', 'blowjob', 'handjob', 'rimjob', 'penis', 'vagina', 'clitoris', 'orgasm',
  'masturbat', 'ejaculat', 'erotic', 'pornhub', 'pornograph', 'incest', 'molest', 'pedophil', 'paedophil', 'suicide',
  'jihad',
  // Mandarin pinyin
  'caonima', 'tsaonima', 'tamade', 'nimade', 'nimabi', 'nimasile', 'niubi', 'wangbadan', 'hundan', 'gundan',
  'rinima', 'biaozi', 'gouniangyangde', 'gouzazhong', 'siquanjia',
  // Taiwanese Hokkien / Hakka-style romanisation
  'ganniniang', 'ganlinniang', 'ganlinna', 'kanlinna', 'kanlinniang',
  // Cantonese
  'diunei', 'diulei', 'pukgai', 'pokgai',
  // English spellings of the sound of Mandarin expletives, and Chinese-looking spellings of English ones
  'grassmudhorse', 'cowneema', 'cowkneema', 'cownima', 'cownimah', 'cowneemah', 'tahmahduh', 'tamaduh', 'tarmaduh',
  'fakyu', 'fukyu', 'fahkyu', 'fuckyu',
]

/** Terms that are also parts of innocent words: blocked only as a whole word (or spelled out with gaps). */
export const LATIN_TOKEN: readonly string[] = [
  // English: short or ambiguous
  'ass', 'arse', 'dick', 'cock', 'sex', 'sexy', 'sexual', 'sext', 'porn', 'porno', 'pron', 'boob', 'boobs', 'boobies',
  'tits', 'titty', 'titties', 'cum', 'fag', 'fags', 'fagot', 'rape', 'raped', 'raping', 'rapist', 'pedo', 'paedo',
  'damn', 'damned', 'hell', 'piss', 'pissed', 'crap', 'nude', 'nudes', 'naked', 'kill', 'die', 'anal', 'anus', 'boner',
  'horny', 'semen', 'sperm', 'wank', 'wanking', 'skank', 'thot', 'xxx',
  // English: slurs
  'kike', 'spic', 'chink', 'gook', 'coon', 'wetback', 'tranny', 'dyke', 'negro', 'darkie', 'paki', 'jap', 'nazi',
  'nazis', 'kkk', 'tard',
  // English: abbreviations and misspellings used to dodge filters
  'wtf', 'stfu', 'gtfo', 'kys', 'fck', 'fuk', 'fuc', 'fuq', 'fcuk', 'fcku', 'sht', 'azz', 'dik', 'dck',
  // Mandarin pinyin
  'cnm', 'nmsl', 'nmb', 'tmd', 'wdnmd', 'mlgb', 'mdzz', 'tnnd', 'sb', 'wocao', 'woc', 'nimasi', 'jiba', 'jibai',
  'caobi', 'zazhong', 'zuoai', 'yuepao', 'seqing', 'piaochang',
  // Hokkien (Taiwan, Malaysia, Singapore) and Cantonese
  'shabi', 'sansiau', 'sannsiau', 'sansiao', 'cibai', 'chibai', 'cheebai', 'cheebye', 'knn', 'ccb', 'dllm', 'dnlm',
  // English spellings of Mandarin sounds
  'shabee', 'shahbee', 'shahbi',
]

/**
 * Chinese characters. Simplified and Traditional are separate entries. Non-Chinese characters between the
 * characters are ignored when matching, so "操 你 妈" is caught too.
 */
export const HAN_SUB: readonly string[] = [
  // he/she/it + mother + particle, and euphemisms
  '他妈的', '他媽的', '她妈的', '她媽的', '特么的', '特麽的', '特么', '特麽', '卧槽', '臥槽', '握草', '沃草',
  // fuck
  '肏', '艹', '草泥马', '草泥馬', '草你妈', '草你媽', '操你', '操逼', '操屄', '操蛋', '操你妈', '操你媽', '我操你', '我肏',
  '日你妈', '日你媽', '干你娘', '幹你娘', '干你妈', '幹你媽', '干死你', '幹死你', '幹恁娘', '幹您娘', '干你老母', '幹你老母',
  '屌你', '屌你老母', '屌你老味', '仆街', '撲街', '妈了个逼', '媽了個逼', '妈逼', '媽逼', '你妈逼', '你媽逼', '妈的', '媽的',
  // stupid, genitals
  '傻逼', '傻屄', '傻比', '煞笔', '沙比', '傻叉', '牛逼', '牛屄', '装逼', '裝逼', '鸡巴', '雞巴', '鸡吧', '雞吧', '机掰', '機掰',
  '屌', '屄', '屁眼',
  // insults
  '婊子', '婊', '贱人', '賤人', '贱货', '賤貨', '狗娘养的', '狗娘養的', '狗杂种', '狗雜種', '杂种', '雜種', '王八蛋', '王八羔子',
  '混蛋', '滚蛋', '滾蛋', '去死', '死全家', '你妈死', '你媽死', '靠北', '靠杯', '幹三小', '干三小', '白痴', '白癡', '智障',
  '脑残', '腦殘', '弱智',
  // slurs and hate
  '黑鬼', '支那', '小日本', '日本鬼子', '纳粹', '納粹', '希特勒',
  // sexual
  '做爱', '做愛', '性交', '色情', '约炮', '約炮', '强奸', '強姦', '轮奸', '輪姦', '自慰', '手淫', '卖淫', '賣淫', '嫖娼',
  '妓女', '娼妓', '阴茎', '陰莖', '阴道', '陰道',
]

/**
 * Innocent words that contain a LATIN_SUB term (the Scunthorpe problem), plus places and names. They are removed
 * from the text before matching. Lower-case ASCII letters only.
 */
export const ALLOW_LATIN: readonly string[] = [
  'scunthorpe', 'shiitake', 'shitake', 'shitzu', 'mishit', 'mishits', 'shittim', 'snigger', 'sniggers', 'sniggered',
  'sniggering', 'niggard', 'niggards', 'niggardly', 'retardant', 'retardants', 'penistone', 'phuket',
]

/** Innocent Chinese words that contain a HAN_SUB term. Removed before matching. */
export const ALLOW_HAN: readonly string[] = ['杂种优势', '雜種優勢', '杂种后代', '杂种植物']
