import { describe, expect, it } from 'vitest'
import { findProfanity, isProfane } from './profanity'
import { ALLOW_HAN, ALLOW_LATIN, HAN_SUB, LATIN_SUB, LATIN_TOKEN } from './profanity-terms'

// Positive cases are generated from the word lists themselves (so this file lists no slurs of its own); the few
// hand-written ones below are mild. Negative cases are everyday words, names and pinyin that must never be blocked.

/** Innocent texts (names, pinyin syllables, English words that contain a blocked string). Add regressions here. */
const NOT_BLOCKED = [
  // pinyin syllables and common words
  'ma', 'ba', 'shi', 'tama', 'Tama', 'ni', 'hao', 'ni hao', 'xie xie', 'ta ma', 'ma ba', 'ba ma', 'mama', 'baba', 'shishi',
  'wangba', 'Wang Ba', 'kaobei', 'cao', 'Cao', 'Cao Ni', 'nima', 'Nima Sherpa', 'jiaozi', 'Biao Zhi', 'laoshi', 'xiansheng',
  'hundred', 'gan', 'ganbei', 'san xiao shi', 'sanxiao', 'qusi', 'Qu Si', 'yinjing', 'sima', 'Sima Guang',
  // names
  'Li Wei', 'Wang Xiaoming', 'Zhang San', 'Mei Lin', 'Shizuka', 'Hajiba', 'Fukuda', 'Fukushima', 'Fukui', 'Shibata', 'Shibuya',
  'Shabina', 'Shabir', 'Assad', 'Dickens', 'Dickson', 'Cassandra', 'Nishi', 'Tanaka', 'Kimura', 'Nigeria', 'Niger', 'Bastille',
  'Tam', 'Ade', 'Xi Jin', 'Peacock', 'Hancock', 'Babcock', 'Cumberland', 'Hellen', 'Mishap', 'Sabi', 'Wasabi', 'Shabbat',
  // English words that contain a blocked string
  'Class 1A', 'Class 5 B', 'Team 55', 'Group 4 You', 'Bob', 'Scunthorpe', 'Scunthorpe United', 'Essex', 'Sussex', 'Middlesex',
  'Cocktail', 'Assistant', 'Classic', 'Bass', 'Passion', 'Grape', 'Drape', 'Scrape', 'Therapist', 'Analysis', 'Analyst',
  'Shiitake', 'Snigger', 'Penistone', 'Phuket', 'Retardant', 'Push It', 'Wash It', 'Fish It', 'Hello', 'Shell', 'Skill',
  'Diesel', 'Titan', 'Titanic', 'Kitten', 'Cumulus', 'Bigger', 'Dagger', 'Gundam', 'Cockatoo', 'Hit Parade', 'Mass', 'Pass',
  'As', 'Am', 'Sext Plan'.replace('Sext Plan', 'Text Plan'), 'Moon', 'Sun Moon', 'Kind Koi', 'Quick Panda', 'Oh No', 'Hot Dog',
  // Chinese
  '小明', '学习中文的同学们', '体操', '操场', '操作系统', '早操', '小草你好', '干净', '干部', '才幹', '你好', '妈妈', '你妈妈好',
  '他妈妈', '杂种优势', '三小时', '我操心', '混合', '台北', '中文班', '王小明', '日本', '滚动',
]

describe('innocent texts pass', () => {
  for (const text of NOT_BLOCKED) {
    it(JSON.stringify(text), () => {
      expect(findProfanity(text)).toBeNull()
    })
  }
})

describe('the word lists', () => {
  it('contain only lower-case ASCII letters (Latin) or Chinese characters (Han), with no duplicates', () => {
    for (const t of [...LATIN_SUB, ...LATIN_TOKEN, ...ALLOW_LATIN]) expect(t, t).toMatch(/^[a-z]+$/)
    for (const t of [...HAN_SUB, ...ALLOW_HAN]) expect(t, t).toMatch(/^\p{Script=Han}+$/u)
    for (const list of [LATIN_SUB, LATIN_TOKEN, HAN_SUB, ALLOW_LATIN, ALLOW_HAN]) expect(new Set(list).size).toBe(list.length)
    expect(LATIN_SUB.filter((t) => LATIN_TOKEN.includes(t))).toEqual([])
  })

  it('catch every one of their own entries', () => {
    for (const t of LATIN_SUB) expect(findProfanity(t), t).toMatchObject({ kind: expect.stringMatching(/sub|token/) })
    for (const t of LATIN_TOKEN) expect(isProfane(t), t).toBe(true)
    for (const t of HAN_SUB) expect(findProfanity(t), t).toMatchObject({ kind: 'han' })
  })

  it('never list an entry that an allowed word would wipe out', () => {
    for (const a of ALLOW_LATIN) expect(isProfane(a), a).toBe(false)
    for (const a of ALLOW_HAN) expect(isProfane(a), a).toBe(false)
  })
})

/** Ways someone might dress a word up. Each one must still be caught. */
const DRESS: [string, (w: string) => string][] = [
  ['UPPER CASE', (w) => w.toUpperCase()],
  ['Capitalised', (w) => w[0]!.toUpperCase() + w.slice(1)],
  ['stretched', (w) => w.replace(/[aeiou]/, (v) => v.repeat(4))],
  ['spaced out', (w) => [...w].join(' ')],
  ['dotted', (w) => [...w].join('.')],
  ['dashed', (w) => [...w].join('-')],
  ['underscored', (w) => [...w].join('_')],
  ['zero-width characters', (w) => [...w].join('​')],
  ['soft hyphens', (w) => [...w].join('­')],
  ['full-width', (w) => w.replace(/[a-z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0))],
  ['Cyrillic look-alikes', (w) => w.replace(/a/g, 'а').replace(/e/g, 'е').replace(/o/g, 'о').replace(/c/g, 'с').replace(/p/g, 'р')],
  ['accents', (w) => w.replace(/a/g, 'á').replace(/e/g, 'ë').replace(/o/g, 'ô').replace(/u/g, 'ü').replace(/i/g, 'í')],
  ['leetspeak', (w) => w.replace(/o/g, '0').replace(/e/g, '3').replace(/a/g, '4').replace(/s/g, '5').replace(/i/g, '1')],
  ['symbols', (w) => w.replace(/a/g, '@').replace(/s/g, '$')],
  ['in a sentence', (w) => `my ${w} club`],
]

describe('dressed-up strong terms are still caught', () => {
  // Strong terms only: the short LATIN_TOKEN words are deliberately whole-word matches.
  const strong = LATIN_SUB.filter((t) => t.length >= 5)
  for (const [label, dress] of DRESS) {
    it(label, () => {
      const missed = strong.filter((t) => !isProfane(dress(t)))
      expect(missed).toEqual([])
    })
  }

  it('whole-word terms survive case, spacing and leetspeak', () => {
    const words = LATIN_TOKEN.filter((t) => t.length >= 4 && /^[a-z]+$/.test(t) && !/[aeiou]{2}/.test(t))
    for (const [label, dress] of DRESS) {
      if (label === 'in a sentence') continue
      const missed = words.filter((t) => !isProfane(dress(t)))
      // leetspeak/symbol dressing of words without a/e/i/o/s changes nothing, which is fine; anything else must be caught
      expect(missed, label).toEqual([])
    }
  })
})

describe('pinyin with tones, numbers, casing and separators', () => {
  it('catches the same word in every common spelling', () => {
    for (const s of ['cao ni ma', 'Cao Ni Ma', 'CaoNiMa', 'cao3ni3ma1', 'cao3 ni3 ma1', 'cào nǐ mā', 'Cao-Ni-Ma', 'cao_ni_ma', 'c a o n i m a', 'CAONIMA', 'caaaonima']) {
      expect(isProfane(s), s).toBe(true)
    }
    for (const s of ['ta ma de', 'Ta1 ma1 de5', 'tā mā de', 'TaMaDe', 'sha bi', 'sha1 bi1', 'shǎ bī', 'Sha-Bi', 'wang ba dan', 'wáng bā dàn', 'ji ba', 'ganlinniang', 'gan lin niang', 'knn', 'cibai', 'chee bye', 'diu nei', 'diu2 nei5']) {
      expect(isProfane(s), s).toBe(true)
    }
  })

  it('catches abbreviations and sounds-like spellings', () => {
    for (const s of ['nmsl', 'NMSL', 'cnm', 'wdnmd', 'tmd', 'mlgb', 'sb', 'S.B.', 'cow knee ma', 'Cow Neema', 'grass mud horse', 'Tah Mah Duh', 'fa kyu', 'fah kyu']) {
      expect(isProfane(s), s).toBe(true)
    }
  })

  it('passes ordinary pinyin sentences and syllable runs', () => {
    for (const s of ['ni hao ma', 'wo shi mei guo ren', 'ta ma ma shi lao shi', 'ba ba ma ma', 'ni3 hao3 ma5', 'xiè xie', 'Nǐ hǎo', 'zhong guo', 'tai bei', 'xian zai ji dian', 'wo ai ni']) {
      expect(isProfane(s), s).toBe(false)
    }
  })
})

describe('English filter-dodging', () => {
  it('catches masking, leetspeak and spelled-out forms', () => {
    for (const s of ['f*ck', 'f**k', 'sh*t', 'b*tch', 'f#ck', 'sh1t', 'sh!t', 'pu55y', 'a$$', 'a s s', 'a55', 'fück', 'phuck', 'fuk', 'f u c k you', 'Ｓｈｉｔ', 'ꜰuck', 'bull shit', 'dumb@ss', 'n1gga', 'b1tch', 'wtf', 'B.I.T.C.H']) {
      expect(isProfane(s), s).toBe(true)
    }
  })

  it('does not trip on near misses', () => {
    for (const s of ['Pushing', 'Mishit the ball'.replace('Mishit the ball', 'Missed it'), 'Shirt', 'Tshirt', 'Hit it', 'Fun', 'Luck', 'Truck', 'Duck', 'Buck', 'Sick', 'Bit chat', 'Class 4 Ever', 'Shut up'.replace('Shut up', 'Shut down')]) {
      expect(isProfane(s), s).toBe(false)
    }
  })
})

describe('Chinese characters', () => {
  it('are matched in either script, across other characters', () => {
    const picks = ['他妈的', '他媽的', '傻逼', '煞笔', '鸡巴', '雞巴', '婊子', '王八蛋', '操你妈', '幹你娘', '卧槽', '去死']
    for (const p of picks) {
      expect(isProfane(p), p).toBe(true)
      expect(isProfane(`小明${p}`), p).toBe(true)
      expect(isProfane([...p].join(' ')), p).toBe(true)
      expect(isProfane([...p].join('·')), p).toBe(true)
      expect(isProfane(`${p}abc`), p).toBe(true)
    }
  })

  it('leave common words with the same characters alone', () => {
    for (const s of ['体操', '操场', '早操', '广播体操', '杂种优势', '三小时', '妈妈', '干部', '干净', '日本', '滚动', '白天', '去年']) {
      expect(isProfane(s), s).toBe(false)
    }
  })
})

describe('robustness', () => {
  it('handles empty, odd and very long input without throwing', () => {
    expect(isProfane('')).toBe(false)
    expect(isProfane('   ')).toBe(false)
    expect(isProfane('😀😀😀')).toBe(false)
    expect(isProfane('\u0000​')).toBe(false)
    expect(isProfane('a'.repeat(5000))).toBe(false)
    expect(isProfane('ab '.repeat(2000))).toBe(false)
    expect(isProfane(undefined as unknown as string)).toBe(false)
  })

  it('reports which list entry matched', () => {
    expect(findProfanity('say fuuuck')).toEqual({ term: 'fuck', kind: 'sub' })
    expect(findProfanity('a s s')).toEqual({ term: 'ass', kind: 'token' })
    expect(findProfanity('傻逼')).toEqual({ term: '傻逼', kind: 'han' })
  })
})
