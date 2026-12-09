// Tolerant, pure scoring of what speech recognition heard against the line the learner was
// asked to say. Works at CHARACTER level, so one wrong character no longer fails a whole
// sentence, and gives per-character feedback.
//
// Pipeline: normalise both sides (NFKC, drop punctuation / Latin, fold Simplified -> Traditional
// and other variants, turn Arabic numerals into hanzi, drop 嗯/呃 fillers) -> align the heard text
// to the target (edit-distance alignment; extra words before or after the target are free) ->
// label every target character 'heard' | 'sound-alike' | 'missed'.
//
// Heard: the same character, or an exact homophone: a different character with the same pinyin
// INCLUDING the tone (any reading of either; tones 1-4, see sameSound). 晚 for 碗 (both wǎn) or 再
// for 在 sounds identical, so the recogniser could not have told them apart; this matters most for
// one-syllable words, which engines write as the far more common homophone.
// Sound-alike: a different character that shares toneless pinyin (or pinyin that Taiwan speakers
// merge: zh/ch/sh = z/c/s, -eng/-ing = -en/-in) but no toned reading, e.g. 萬 (wàn) for 碗 (wǎn),
// 事 (shì) for 四 (sì). Neutral-tone readings never make an exact homophone (媽 has a neutral "ma"
// from 媽媽, which must not make 嗎 count as 媽), so those stay sound-alike. Engines pick
// homophones all the time, and a wrong pick says little about the learner's speech.
//
// Pass rule (documented in PASS_RATIO / requiredMatches): a line passes when the number of
// target characters that are heard or sound-alike (in order) reaches
//   1-2 characters: all of them;   3+ characters: ceil(0.7 x length).
import charSounds from '../data/charSounds.json'
import { L } from './i18n'
import { latinSoundsLike, latinWords, markedSyllable } from './speech/latinSound'

export type CharStatus = 'heard' | 'sound-alike' | 'missed'

export interface HeardSegment {
  /** What the recogniser thought it heard for this stretch of speech, best first. */
  alternatives: string[]
  /** False for text the engine was still revising. */
  final?: boolean
}

export interface ScoredChar {
  /** One target character (or a whole digit run such as "2020"). */
  ch: string
  /** null: punctuation, spaces or Latin letters, which are not scored. */
  status: CharStatus | null
}

export interface SpeechMatch {
  chars: ScoredChar[]
  total: number
  heard: number
  soundAlike: number
  missed: number
  /** (heard + 0.5 x sound-alike) / total, 0-1. */
  accuracy: number
  /** (heard + sound-alike) / total, 0-1. */
  matchedRatio: number
  /** Characters that had to match for a pass. */
  required: number
  pass: boolean
  /** The recognised text that scored best, as the engine wrote it ('' when nothing was heard). */
  recognized: string
  /**
   * English words in `recognized` that sounded like target characters the recogniser did not write in Chinese ("Zero"
   * for 雞肉): those characters count as sound-alike. `chars` are positions in `chars`, `pinyin` their reading. Only
   * present when there is one.
   */
  latin?: LatinNote[]
}

export interface LatinNote { heard: string; chars: number[]; pinyin: string }

/** Share of a line's characters that must be heard (or sound-alike) for lines of 3+ characters. */
export const PASS_RATIO = 0.7
export const SOUND_ALIKE_CREDIT = 0.5

/** 1-2 characters: all of them. 3+: at least 70%, rounded up. */
export function requiredMatches(total: number): number {
  if (total <= 0) return 0
  if (total <= 2) return total
  return Math.ceil(PASS_RATIO * total - 1e-9)
}

// ---------------------------------------------------------------------------------------------
// Variants

/** Simplified -> Traditional (as used in Taiwan), pairs written "simplified+traditional". */
const SIMPLIFIED_PAIRS = `
来來 湾灣 个個 这這 么麼 们們 时時 会會 还還 车車 买買 点點 对對 说說 谢謝 吗嗎 样樣 现現 见見 间間 问問 题題 长長
门門 请請 让讓 认認 识識 习習 读讀 写寫 学學 汉漢 语語 师師 听聽 话話 谁誰 为為 过過 开開 关關 饭飯 馆館 厅廳 电電
脑腦 机機 场場 飞飛 钱錢 贵貴 东東 边邊 后後 发發 头頭 爱愛 国國 华華 书書 觉覺 总總 经經 济濟 业業 务務 员員 单單
种種 体體 实實 际際 应應 该該 于於 与與 从從 无無 级級 导導 乐樂 欢歡 热熱 难難 复複 杂雜 轻輕 卖賣 钟鐘 刚剛 办辦
报報 纸紙 画畫 选選 择擇 订訂 预預 备備 随隨 带帶 调調 医醫 药藥 脸臉 汤湯 鸡雞 鱼魚 虾蝦 饮飲 饺餃 铁鐵 运運 动動
术術 艺藝 览覽 观觀 赛賽 骑騎 剧劇 视視 频頻 网網 络絡 线線 传傳 统統 节節 庆慶 礼禮 红紅 绿綠 蓝藍 颜顏 黄黃 灯燈
笼籠 烟煙 爷爺 妈媽 儿兒 岁歲 号號 周週 块塊 价價 货貨 购購 费費 税稅 银銀 邮郵 递遞 楼樓 层層 厨廚 卫衛 厕廁 钥鑰
锁鎖 凉涼 湿濕 溼濕 净淨 脏髒 乱亂 担擔 当當 愿願 须須 够夠 讲講 谈談 论論 讨討 厌厭 紧緊 张張 兴興 奋奮 败敗 赢贏
输輸 帅帥 丽麗 强強 壮壯 疗療 护護 职職 积積 极極 简簡 试試 验驗 毕畢 课課 图圖 词詞 戏戲 广廣 联聯 达達 义義 亚亞
丰豐 闲閒 条條 适適 远遠 区區 赏賞 仅僅 莺鶯 尝嘗 嚐嘗 岛島 创創 饼餅 龙龍 转轉 欧歐 扫掃 满滿 纪紀 户戶 产產 峡峽
绍紹 骂罵 乌烏 烧燒 闻聞 举舉 浓濃 数數 质質 类類 农農 则則 却卻 记記 亲親 装裝 旧舊 厦廈 诗詩 练練 续續 闹鬧 陈陳
宫宮 响響 镇鎮 灵靈 裤褲 庙廟 阳陽 惯慣 顺順 盘盤 继繼 诉訴 压壓 顾顧 饿餓 独獨 乡鄉 饪飪 声聲 队隊 兰蘭 内內 轿轎
换換 贸貿 检檢 据據 渐漸 载載 润潤 忆憶 坏壞 万萬 摊攤 贩販 圆圓 鸟鳥 议議 迟遲 静靜 浆漿 篮籃 屿嶼 础礎 规規 惊驚
銮鑾 宽寬 凤鳳 库庫 劳勞 余餘 镜鏡 咸鹹 苹蘋 确確 绩績 潜潛 泼潑 严嚴 译譯 险險 莲蓮 虑慮 项項 盖蓋 专專 桥橋 树樹
态態 触觸 断斷 邻鄰 码碼 猫貓 赶趕 铃鈴 沟溝 档檔 纽紐 营營 饱飽 币幣 瘾癮 暂暫 详詳 垦墾 龄齡 县縣 并並 优優 烂爛
涂塗 坚堅 减減 扬揚 状狀 温溫 归歸 钢鋼 亿億 脚腳 绕繞 云雲 驾駕 澜瀾 诚誠 钻鑽 仪儀 显顯 阶階 团團 叶葉 猪豬 挂掛
洒灑 虫蟲 诵誦 吴吳 砖磚 销銷 厂廠 闭閉 荣榮 补補 胶膠 获獲 宾賓 谊誼 约約 结結 给給 绝絕 终終 组組 细細 织織 纷紛
维維 缘緣 编編 罢罷 罗羅 聪聰 肠腸 肤膚 肿腫 胜勝 胆膽 腾騰 艰艱 苏蘇 范範 萨薩 蚂螞 衬襯 规規 计計 训訓 讯訊 讳諱
许許 设設 访訪 证證 评評 诊診 译譯 诞誕 误誤 诸諸 谅諒 谋謀 谐諧 谜謎 谣謠 谱譜 贝貝 负負 贡貢 财財 责責 贤賢 账帳
贯貫 贴貼 贷貸 贺賀 资資 赋賦 赌賭 赔賠 赖賴 赚賺 赞贊 赵趙 趋趨 跃躍 践踐 踪蹤 轨軌 轮輪 软軟 轰轟 较較 辅輔 辆輛
辈輩 迁遷 迈邁 进進 违違 连連 逻邏 遗遺 邓鄧 郑鄭 酱醬 铜銅 锅鍋 错錯 键鍵 闪閃 闷悶 阅閱 阴陰 阵陣 陆陸 页頁 顶頂
顿頓 领領 额額 风風 马馬 麦麥 齐齊 齿齒 丝絲 两兩 临臨 乔喬 争爭 亏虧 仓倉 众眾 伟偉 伤傷 伦倫 伪偽 佣傭 侠俠 侣侶
侦偵 侧側 侨僑 俭儉 债債 倾傾 偿償 储儲 兑兌 党黨 养養 兽獸 册冊 军軍 冯馮 冲衝 决決 况況 冻凍 凭憑 凯凱 击擊 刘劉
删刪 剑劍 劝勸 励勵 劲勁 势勢 勋勳 协協 卢盧 历歷 压壓 参參 双雙 变變 叙敘 叹嘆 处處 观觀 欢歡 对對
`

/**
 * Variants that are the same word when SPOKEN, so a recogniser choosing one for the other is no
 * mistake: the first character is the form used in our lessons. Each group is folded to it.
 */
const EQUIVALENT_GROUPS = ['臺台', '裡裏里', '他她它牠祂', '你妳', '著着']

const FOLD = new Map<string, string>()
for (const pair of SIMPLIFIED_PAIRS.split(/\s+/)) {
  const [s, t] = [...pair]
  if (s && t && s !== t) FOLD.set(s, t)
}
for (const group of EQUIVALENT_GROUPS) {
  const [head, ...rest] = [...group]
  for (const c of rest) if (c !== head) FOLD.set(c, head)
}
/** Folds a character to its canonical form. Exported for tests. */
export function foldChar(c: string): string {
  return FOLD.get(c) ?? c
}
/** Size of the Simplified -> Traditional table, for tests. */
export const FOLD_SIZE = FOLD.size

// ---------------------------------------------------------------------------------------------
// Sounds

const SOUNDS = charSounds as Record<string, string>

/** Merges the distinctions many Taiwanese speakers (and recognisers) don't make: zh/z, ch/c, sh/s, eng/en, ing/in. */
export function looseSound(p: string): string {
  return p.replace(/^(zh|ch|sh)/, (m) => m[0]).replace(/(e|i)ng$/, '$1n')
}

/** Readings with a tone digit (1-4, 5 = neutral), e.g. "wan3", from our vocabulary and lessons (empty when unknown). */
export function tonedReadingsOf(c: string): string[] {
  const own = SOUNDS[c]
  const folded = SOUNDS[foldChar(c)]
  const out = new Set<string>()
  for (const r of [own, folded]) if (r) for (const x of r.split(' ')) out.add(x)
  return [...out]
}

/** Toneless pinyin readings of a character from our vocabulary and lessons (empty when unknown). */
export function readingsOf(c: string): string[] {
  return [...new Set(tonedReadingsOf(c).map((x) => x.replace(/\d$/, '')))]
}

/**
 * Whether two characters are exact homophones: they share a reading with the same full tone (1-4).
 * Neutral-tone readings don't count (they depend on the word around the character).
 */
export function sameSound(a: string, b: string): boolean {
  const ra = tonedReadingsOf(a).filter((x) => !x.endsWith('5'))
  if (!ra.length) return false
  const rb = new Set(tonedReadingsOf(b))
  return ra.some((x) => rb.has(x))
}

/** Whether two different characters can be pronounced alike (toneless; see looseSound). */
export function soundAlike(a: string, b: string): boolean {
  const ra = readingsOf(a)
  if (!ra.length) return false
  const rb = readingsOf(b)
  if (!rb.length) return false
  for (const x of ra) for (const y of rb) if (x === y || looseSound(x) === looseSound(y)) return true
  return false
}

/** 二 and 兩 are said differently but recognisers write whichever; treat as sound-alike. */
const EXTRA_ALIKE: ReadonlyArray<readonly [string, string]> = [['二', '兩'], ['零', '〇']]
const extraAlike = (a: string, b: string) => EXTRA_ALIKE.some(([x, y]) => (a === x && b === y) || (a === y && b === x))

// ---------------------------------------------------------------------------------------------
// Numerals

const DIGITS = '零一二三四五六七八九'

export function digitwise(run: string): string {
  return [...run].map((d) => (d === '.' ? '點' : DIGITS[Number(d)])).join('')
}

/** 1-9999 read as a number: 12 -> 十二, 102 -> 一百零二, 340 -> 三百四十. */
export function positional(n: number): string {
  if (!Number.isInteger(n) || n < 1 || n > 9999) return ''
  const parts: [number, string][] = [[Math.floor(n / 1000) % 10, '千'], [Math.floor(n / 100) % 10, '百'], [Math.floor(n / 10) % 10, '十'], [n % 10, '']]
  let s = ''
  let zero = false
  for (const [d, unit] of parts) {
    if (d === 0) { zero = s !== ''; continue }
    if (zero) { s += '零'; zero = false }
    s += d === 1 && unit === '十' && s === '' ? '十' : DIGITS[d] + unit
  }
  return s
}

/** How a run of digits (optionally with a decimal point) may be spoken. The digit-by-digit reading comes first. */
export function numeralReadings(run: string): string[] {
  const [whole, frac] = run.split('.')
  const wholeOptions = new Set<string>([digitwise(whole)])
  if (!/^0\d/.test(whole) && whole.length <= 4) {
    const p = whole === '0' ? '零' : positional(Number(whole))
    if (p) wholeOptions.add(p)
  }
  return [...wholeOptions].map((w) => (frac ? `${w}點${digitwise(frac)}` : w))
}

const DIGIT_RUN = /\d+(?:\.\d+)?/g
const MAX_VARIANTS = 6

/** Every way digit runs in `text` could have been said; digits-free text gives itself. */
function expandNumerals(text: string): string[] {
  const parts: (string | string[])[] = []
  let last = 0
  for (const m of text.matchAll(DIGIT_RUN)) {
    parts.push(text.slice(last, m.index), numeralReadings(m[0]))
    last = m.index + m[0].length
  }
  parts.push(text.slice(last))
  let out = ['']
  for (const p of parts) {
    if (typeof p === 'string') out = out.map((o) => o + p)
    else out = out.flatMap((o) => p.map((r) => o + r)).slice(0, MAX_VARIANTS)
  }
  return out
}

// ---------------------------------------------------------------------------------------------
// Normalisation

const HANZI = /[㐀-䶿一-鿿]/
/** Filler sounds people make before or while speaking. Ignored unless the target itself has them. */
const FILLERS = new Set(['嗯', '呃', '額'])

/** Hanzi characters of `text`, folded to canonical forms. Digits must already be expanded. */
function hanziOnly(text: string, keepFillers: boolean): string[] {
  const out: string[] = []
  for (const c of text.normalize('NFKC')) {
    if (!HANZI.test(c)) continue
    if (!keepFillers && FILLERS.has(c)) continue
    out.push(foldChar(c))
  }
  return out
}

/** Heard text as scoreable characters: one array per way digits could have been spoken. */
export function normalizeHeard(text: string, keepFillers = false): string[][] {
  return expandNumerals(text.normalize('NFKC').replace(/〇/g, '0').replace(/,(?=\d)/g, '')).map((t) => hanziOnly(t, keepFillers))
}

/** Convenience for tests and callers: the first reading of normalizeHeard as a string. */
export function normalizeText(text: string): string {
  return normalizeHeard(text)[0].join('')
}

interface TargetUnit {
  display: string
  /** Scoreable readings (one or several for digit runs); null when the unit isn't scored. */
  readings: string[][] | null
}

function targetUnits(target: string): TargetUnit[] {
  const units: TargetUnit[] = []
  const text = target.normalize('NFKC')
  let i = 0
  while (i < text.length) {
    const rest = text.slice(i)
    const num = /^\d+(?:\.\d+)?/.exec(rest)
    if (num) {
      units.push({ display: num[0], readings: numeralReadings(num[0]).map((r) => hanziOnly(r, true)) })
      i += num[0].length
      continue
    }
    const c = String.fromCodePoint(text.codePointAt(i)!)
    i += c.length
    units.push({ display: c, readings: HANZI.test(c) ? [[foldChar(c)]] : null })
  }
  return units
}

// ---------------------------------------------------------------------------------------------
// Alignment

interface Aligned {
  /** Status per target character in `t`. */
  status: CharStatus[]
  /** Per target character, the index in `h` it was aligned with (-1: skipped). */
  pairs: number[]
  heard: number
  soundAlike: number
}

/** 0: the same character or an exact homophone (heard); 0.5: sound-alike; 1: different. */
const costOf = (a: string, b: string): number => (a === b || sameSound(a, b) ? 0 : soundAlike(a, b) || extraAlike(a, b) ? 0.5 : 1)

/**
 * Edit-distance alignment of heard characters `h` to target characters `t`: matching is free,
 * a sound-alike costs 0.5, a wrong character or a skipped target character costs 1, and heard
 * characters before or after the target cost nothing (the learner may say more). Extra heard
 * characters in the middle cost 1.
 */
export function alignChars(t: string[], h: string[]): Aligned {
  const n = t.length
  const m = h.length
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = 1; i <= n; i++) {
    dp[i][0] = i
    for (let j = 1; j <= m; j++) {
      const diag = dp[i - 1][j - 1] + costOf(t[i - 1], h[j - 1])
      const del = dp[i - 1][j] + 1
      const ins = dp[i][j - 1] + 1
      dp[i][j] = Math.min(diag, del, ins)
    }
  }
  // Heard characters after the target are free: pick the best end column.
  let j = 0
  for (let k = 1; k <= m; k++) if (dp[n][k] < dp[n][j] - 1e-9) j = k
  const status: CharStatus[] = new Array<CharStatus>(n).fill('missed')
  const pairs: number[] = new Array<number>(n).fill(-1)
  let i = n
  while (i > 0) {
    if (j > 0) {
      const c = costOf(t[i - 1], h[j - 1])
      if (Math.abs(dp[i][j] - (dp[i - 1][j - 1] + c)) < 1e-9) {
        status[i - 1] = c === 0 ? 'heard' : c === 0.5 ? 'sound-alike' : 'missed'
        pairs[i - 1] = j - 1
        i--; j--
        continue
      }
      if (Math.abs(dp[i][j] - (dp[i][j - 1] + 1)) < 1e-9) { j--; continue }
    }
    // Skipped target character.
    status[i - 1] = 'missed'
    i--
  }
  const heard = status.filter((s) => s === 'heard').length
  return { status, pairs, heard, soundAlike: status.filter((s) => s === 'sound-alike').length }
}

/** An English word in the heard text and how many heard characters came before it. */
interface LatinAt { word: string; before: number }

/**
 * Upgrades missed target characters to 'sound-alike' where an English word in the heard text sounds like them
 * (lib/speech/latinSound.ts). Conservative: the word must sit where those characters belong (after the heard character
 * matched before them, not after the one matched after them), at most 4 characters per word, each word used once,
 * digit runs never. Returns the new statuses and, per word used, which positions of `t` it stood for.
 */
export function latinCredit(t: readonly string[], aligned: Pick<Aligned, 'status' | 'pairs'>, words: readonly LatinAt[], scoreable: (k: number) => boolean = () => true):
  { status: CharStatus[]; used: { word: string; at: number[] }[] } {
  const status = aligned.status.slice()
  const used: { word: string; at: number[] }[] = []
  const matched = (k: number) => status[k] !== 'missed' && aligned.pairs[k] >= 0 && !used.some((u) => u.at.includes(k))
  for (const w of words) {
    let done = false
    for (let s = 0; s < t.length && !done; s++) {
      if (status[s] !== 'missed' || (s > 0 && status[s - 1] === 'missed')) continue
      let e = s
      while (e + 1 < t.length && status[e + 1] === 'missed') e++
      let prevJ = -1
      for (let k = s - 1; k >= 0; k--) if (matched(k)) { prevJ = aligned.pairs[k]; break }
      let nextJ = Infinity
      for (let k = e + 1; k < t.length; k++) if (matched(k)) { nextJ = aligned.pairs[k]; break }
      if (!(prevJ < w.before && w.before <= nextJ)) continue
      for (let len = Math.min(4, e - s + 1); len >= 1 && !done; len--) {
        for (let k = s; k + len - 1 <= e && !done; k++) {
          const at = Array.from({ length: len }, (_, x) => k + x)
          if (!at.every(scoreable)) continue
          if (!latinSoundsLike(w.word, at.map((x) => readingsOf(t[x])))) continue
          for (const x of at) status[x] = 'sound-alike'
          used.push({ word: w.word, at })
          done = true
        }
      }
    }
  }
  return { status, used }
}

/** The reading to show for a character: its first full-tone reading, with tone marks. */
const shownReading = (c: string): string => {
  const r = tonedReadingsOf(c)
  return markedSyllable(r.find((x) => !x.endsWith('5')) ?? r[0] ?? '')
}

// ---------------------------------------------------------------------------------------------
// Scoring

function combos(units: TargetUnit[]): number[][] {
  let out: number[][] = [[]]
  for (const u of units) {
    const n = u.readings?.length ?? 1
    out = out.flatMap((o) => Array.from({ length: n }, (_, k) => [...o, k])).slice(0, MAX_VARIANTS)
  }
  return out
}

const empty = (units: TargetUnit[]): SpeechMatch => finish(units, units.map((u) => (u.readings ? 'missed' : null)), '')

function finish(units: TargetUnit[], status: (CharStatus | null)[], recognized: string, latin: LatinNote[] = []): SpeechMatch {
  let heard = 0, alike = 0, missed = 0
  for (const s of status) { if (s === 'heard') heard++; else if (s === 'sound-alike') alike++; else if (s === 'missed') missed++ }
  const total = heard + alike + missed
  const required = requiredMatches(total)
  return {
    chars: units.map((u, i) => ({ ch: u.display, status: status[i] })),
    total, heard, soundAlike: alike, missed,
    accuracy: total ? (heard + SOUND_ALIKE_CREDIT * alike) / total : 0,
    matchedRatio: total ? (heard + alike) / total : 0,
    required,
    pass: total > 0 && heard + alike >= required,
    recognized,
    ...(latin.length ? { latin } : {}),
  }
}

function better(a: SpeechMatch, b: SpeechMatch | null): boolean {
  if (!b) return true
  if (a.accuracy !== b.accuracy) return a.accuracy > b.accuracy
  return a.heard > b.heard
}

/** Scores one recognised text (best over numeral readings of the target and of the text). */
function scoreOne(units: TargetUnit[], text: string, keepFillers: boolean): SpeechMatch {
  let best: SpeechMatch | null = null
  const heardVariants = normalizeHeard(text, keepFillers)
  const norm = text.normalize('NFKC')
  const latin: LatinAt[] = latinWords(norm).map((w) => ({ word: w.word, before: normalizeHeard(norm.slice(0, w.at), keepFillers)[0].length }))
  for (const combo of combos(units)) {
    // Flatten the target for this choice of numeral readings.
    const t: string[] = []
    const owner: number[] = []
    units.forEach((u, ui) => {
      if (!u.readings) return
      for (const ch of u.readings[combo[ui] ?? 0]) { t.push(ch); owner.push(ui) }
    })
    if (!t.length) continue
    for (const h of heardVariants) {
      const a = alignChars(t, h)
      // English words standing in for characters ("Zero" for 雞肉): sound-alike at best. Never inside a digit run.
      const single = (k: number) => units[owner[k]].readings?.length === 1 && units[owner[k]].readings![0].length === 1
      const credit = latin.length && a.status.includes('missed') ? latinCredit(t, a, latin, single) : { status: a.status, used: [] }
      // A unit's status: its single character, or for a digit run all of its characters (heard, else sound-alike if all matched).
      const status: (CharStatus | null)[] = units.map((u) => (u.readings ? 'missed' : null))
      const per = new Map<number, CharStatus[]>()
      credit.status.forEach((s, k) => per.set(owner[k], [...(per.get(owner[k]) ?? []), s]))
      for (const [ui, list] of per) {
        const good = list.filter((s) => s !== 'missed').length
        status[ui] = list.every((s) => s === 'heard') ? 'heard' : good === list.length ? 'sound-alike' : 'missed'
      }
      const notes: LatinNote[] = credit.used.map((u) => ({
        heard: u.word, chars: u.at.map((k) => owner[k]), pinyin: u.at.map((k) => shownReading(t[k])).join(''),
      }))
      const m = finish(units, status, text, notes)
      if (better(m, best)) best = m
    }
  }
  return best ?? empty(units)
}

/** Best score over several recognised texts (the engine's alternatives). */
export function matchTexts(target: string, texts: readonly string[]): SpeechMatch {
  const units = targetUnits(target)
  const keepFillers = [...target].some((c) => FILLERS.has(c))
  let best: SpeechMatch | null = null
  for (const text of texts) {
    if (!text.trim()) continue
    const m = scoreOne(units, text, keepFillers)
    if (better(m, best)) best = m
  }
  return best ?? empty(units)
}

/**
 * Best score for a recognition result made of several segments, each with alternatives. Tries the
 * top alternatives joined, then each alternative rank joined, then improves segment by segment
 * (keep a different alternative of one segment when it scores better).
 */
export function matchSegments(target: string, segments: readonly HeardSegment[]): SpeechMatch {
  const segs = segments.filter((s) => s.alternatives.some((a) => a.trim()))
  if (!segs.length) return matchTexts(target, [])
  const pick = (choice: number[]) => segs.map((s, i) => s.alternatives[choice[i]] ?? s.alternatives[0]).join('')
  const score = (choice: number[]) => matchTexts(target, [pick(choice)])
  const maxAlts = Math.max(...segs.map((s) => s.alternatives.length))

  let choice = segs.map(() => 0)
  let best = score(choice)
  for (let k = 1; k < maxAlts; k++) {
    const c = segs.map((s) => (k < s.alternatives.length ? k : 0))
    const m = score(c)
    if (better(m, best)) { best = m; choice = c }
  }
  for (let pass = 0; pass < 2; pass++) {
    let changed = false
    segs.forEach((s, i) => {
      for (let k = 0; k < s.alternatives.length; k++) {
        if (k === choice[i]) continue
        const c = choice.slice()
        c[i] = k
        const m = score(c)
        if (better(m, best)) { best = m; choice = c; changed = true }
      }
    })
    if (!changed) break
  }
  return best
}

/** Every scored character was heard (nothing sounded-alike or missed). */
export const allHeard = (m: SpeechMatch): boolean => m.chars.every((c) => c.status === null || c.status === 'heard')

/** "Zero ≈ jīròu" for each English word that stood in for characters (see SpeechMatch.latin); '' when none. */
export function latinNoteText(m: SpeechMatch): string {
  return (m.latin ?? []).map((n) => `${n.heard} ≈ ${n.pinyin || n.chars.map((i) => m.chars[i]?.ch ?? '').join('')}`).join(', ')
}

/** Phrases that can bias a recogniser toward this line: the whole line and each clause. */
export function biasPhrases(hanzi: string): string[] {
  const clauses = hanzi.split(/[，,。.？?！!、；;：:\s「」『』“”"]+/).map((s) => s.replace(/[A-Za-z]+/g, '').trim()).filter((s) => s.length > 1)
  const whole = clauses.join('')
  return [...new Set([...(whole.length > 1 && whole.length <= 30 ? [whole] : []), ...clauses])].slice(0, 8)
}

// ---------------------------------------------------------------------------------------------
// Combined verdict

export type SpeechVerdictKind =
  | 'pass'                // words and tones
  | 'words-only-pass'     // words right, no tone could be checked (neutral tones)
  | 'right-words-tones'   // words right, tones poor
  | 'tones-ok-words-missed'
  | 'words-missed'        // words missed, no tone could be checked
  | 'try-again'           // neither
  | 'tones-pass'          // no word check available: tones alone
  | 'tones-poor'
  | 'unmeasured'          // nothing could be measured

export interface SpeechVerdict {
  kind: SpeechVerdictKind
  /** undefined when nothing could be measured (ask the learner). */
  pass: boolean | undefined
  message: string
}

const MESSAGES: Record<SpeechVerdictKind, string> = L({
  'pass': 'Nicely said. The words and tones both came through.',
  'words-only-pass': 'Nicely said. The words came through.',
  'right-words-tones': 'Right words, work on the tones.',
  'tones-ok-words-missed': 'Tones sound good, some words were not recognised. Try again, speaking a bit slower.',
  'words-missed': 'Some words were not recognised. Try again, speaking a bit slower.',
  'try-again': 'Not quite yet. Try again, a little slower and clearer.',
  'tones-pass': 'Your tones sound good.',
  'tones-poor': 'Work on the tones. Listen to the line again and try once more.',
  'unmeasured': 'Nothing could be measured.',
}, {
  'pass': '說得很好，字和聲調都聽得出來。',
  'words-only-pass': '說得很好，字都聽得出來。',
  'right-words-tones': '字對了，再練習聲調。',
  'tones-ok-words-missed': '聲調不錯，但有些字沒有認出來。請再試一次，說慢一點。',
  'words-missed': '有些字沒有認出來。請再試一次，說慢一點。',
  'try-again': '還差一點。請再試一次，說慢一點、清楚一點。',
  'tones-pass': '你的聲調不錯。',
  'tones-poor': '再練習聲調。再聽一次這句，然後再試一次。',
  'unmeasured': '沒有辦法測量。',
})

/**
 * Combines the character check with the tone check.
 * @param wordsPass character verdict, undefined when words could not be checked (no recogniser)
 * @param toneRatio tone-checked syllables right / checked, undefined when no tone could be checked
 * @param tonePass ratio that counts as passing tones (SENTENCE_TONE_PASS for sentences)
 */
export function speechVerdict(wordsPass: boolean | undefined, toneRatio: number | undefined, tonePass: number): SpeechVerdict {
  const tones = toneRatio === undefined ? undefined : toneRatio >= tonePass
  let kind: SpeechVerdictKind
  if (wordsPass === undefined) kind = tones === undefined ? 'unmeasured' : tones ? 'tones-pass' : 'tones-poor'
  else if (tones === undefined) kind = wordsPass ? 'words-only-pass' : 'words-missed'
  else if (wordsPass) kind = tones ? 'pass' : 'right-words-tones'
  else kind = tones ? 'tones-ok-words-missed' : 'try-again'
  const pass = kind === 'unmeasured' ? undefined : kind === 'pass' || kind === 'words-only-pass' || kind === 'tones-pass'
  return { kind, pass, message: MESSAGES[kind] }
}

/** Compact result kept in a SpeakResponse (no per-character data). */
export interface CharSummary {
  pass: boolean
  accuracy: number
  total: number
  heard: number
  soundAlike: number
}

export const summarize = (m: SpeechMatch): CharSummary => ({
  pass: m.pass, accuracy: m.accuracy, total: m.total, heard: m.heard, soundAlike: m.soundAlike,
})
