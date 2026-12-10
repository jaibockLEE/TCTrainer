import { describe, expect, it } from 'vitest'
import {
  alignChars, biasPhrases, foldChar, FOLD_SIZE, looseSound, matchSegments, matchTexts, normalizeHeard, normalizeText,
  numeralReadings, positional, readingsOf, requiredMatches, sameSound, soundAlike, speechVerdict, tonedReadingsOf,
} from './speechMatch'

const statuses = (target: string, heard: string) => matchTexts(target, [heard]).chars.map((c) => c.status)

describe('requiredMatches', () => {
  it('needs every character of 1-2 character words', () => {
    expect([1, 2].map(requiredMatches)).toEqual([1, 2])
  })
  it('needs 70% (rounded up) of longer lines', () => {
    expect([3, 4, 5, 6, 7, 10, 20].map(requiredMatches)).toEqual([3, 3, 4, 5, 5, 7, 14])
  })
  it('needs nothing from an empty target', () => expect(requiredMatches(0)).toBe(0))
})

describe('normalisation and folding', () => {
  it('drops punctuation, spaces and Latin letters', () => {
    expect(normalizeText('你好，我是 Tom。')).toBe('你好我是')
    expect(normalizeText(' 謝 謝！')).toBe('謝謝')
  })
  it('folds Simplified output to the Traditional forms in our lessons', () => {
    expect(normalizeText('谢谢你们')).toBe('謝謝你們')
    expect(normalizeText('这个吗么点说')).toBe('這個嗎麼點說')
    expect(foldChar('说')).toBe('說')
  })
  it('treats 台/臺, 裡/裏/里 and 他/她, 你/妳 as the same character', () => {
    expect(normalizeText('台灣')).toBe(normalizeText('臺灣'))
    expect(normalizeText('這裏')).toBe(normalizeText('這裡'))
    expect(normalizeText('她好')).toBe(normalizeText('他好'))
    expect(normalizeText('妳好')).toBe('你好')
  })
  it('has a sensible fold table: single characters, no chains', () => {
    expect(FOLD_SIZE).toBeGreaterThan(300)
    for (const c of ['来', '谢', '们', '吗', '点', '这', '个', '么', '说']) expect(foldChar(c)).not.toBe(c)
    for (const c of ['來', '謝', '們', '嗎', '點', '這', '個', '麼', '說']) expect(foldChar(c)).toBe(c)
    for (const c of ['来', '谢', '们', '吗', '点', '这', '个', '么', '说', '台', '里']) expect(foldChar(foldChar(c))).toBe(foldChar(c))
  })
  it('ignores 嗯/呃 fillers unless the target has them', () => {
    expect(normalizeText('嗯，你好呃')).toBe('你好')
    expect(matchTexts('嗯我知道了', ['嗯我知道了']).missed).toBe(0)
  })
})

describe('numerals', () => {
  it('reads numbers positionally', () => {
    expect([1, 10, 11, 20, 25, 102, 340, 1002, 1100, 2020].map(positional)).toEqual(
      ['一', '十', '十一', '二十', '二十五', '一百零二', '三百四十', '一千零二', '一千一百', '二千零二十'])
  })
  it('offers digit-by-digit and positional readings', () => {
    expect(numeralReadings('2020')).toContain('二零二零')
    expect(numeralReadings('24')).toEqual(['二四', '二十四'])
    expect(numeralReadings('5.8')).toContain('五點八')
    expect(numeralReadings('007')).toEqual(['零零七'])
  })
  it('matches heard digits against a hanzi number', () => {
    expect(matchTexts('我有三個蘋果', ['我有3個蘋果']).pass).toBe(true)
    expect(matchTexts('我有三個蘋果', ['我有3个苹果']).missed).toBe(0)
    expect(matchTexts('一二三', ['123']).missed).toBe(0)
    expect(matchTexts('二十五歲', ['25歲']).missed).toBe(0)
  })
  it('matches heard hanzi against a target that has digits (shown as one unit)', () => {
    const m = matchTexts('這是102教室', ['這是一零二教室'])
    expect(m.chars.map((c) => c.ch)).toEqual(['這', '是', '102', '教', '室'])
    expect(m.chars.every((c) => c.status === 'heard')).toBe(true)
    const p = matchTexts('2020年', ['二零二零年'])
    expect(p.chars.map((c) => c.status)).toEqual(['heard', 'heard'])
    expect(matchTexts('從2020年到2022年', ['從2020年到2022年']).pass).toBe(true)
  })
  it('marks a digit run missed when it was not said', () => {
    expect(statuses('這是102教室', '這是教室')).toEqual(['heard', 'heard', 'missed', 'heard', 'heard'])
  })
})

describe('sounds', () => {
  it('knows toneless readings from our data', () => {
    expect(readingsOf('好')).toContain('hao')
    expect(readingsOf('說')).toContain('shuo')
    expect(readingsOf('说')).toContain('shuo')
    expect(readingsOf('☃')).toEqual([])
  })
  it('merges the distinctions Taiwanese speakers do not make', () => {
    expect(looseSound('zhong')).toBe('zong')
    expect(looseSound('sheng')).toBe('sen')
    expect(looseSound('ying')).toBe('yin')
  })
  it('finds homophones and near-homophones', () => {
    expect(soundAlike('在', '再')).toBe(true)
    expect(soundAlike('是', '事')).toBe(true)
    expect(soundAlike('是', '四')).toBe(true) // sh/s
    expect(soundAlike('好', '你')).toBe(false)
    expect(soundAlike('好', '☃')).toBe(false)
  })
  it('knows readings with tones and exact homophones', () => {
    expect(tonedReadingsOf('碗')).toContain('wan3')
    expect(tonedReadingsOf('晚')).toContain('wan3')
    expect(readingsOf('碗')).toEqual(['wan'])
    expect(sameSound('碗', '晚')).toBe(true)
    expect(sameSound('在', '再')).toBe(true)
    expect(sameSound('碗', '萬')).toBe(false) // wǎn / wàn
    expect(sameSound('是', '四')).toBe(false) // only the sh/s merger
    expect(sameSound('好', '☃')).toBe(false)
  })
})

describe('character alignment', () => {
  it('labels an exact line all heard', () => {
    expect(statuses('你好嗎', '你好嗎')).toEqual(['heard', 'heard', 'heard'])
    expect(matchTexts('你好嗎', ['你好嗎']).pass).toBe(true)
  })
  it('marks a substitution as missed', () => {
    expect(statuses('我喜歡咖啡', '我喜歡茶葉')).toEqual(['heard', 'heard', 'heard', 'missed', 'missed'])
  })
  it('marks a deletion as missed and keeps the rest in order', () => {
    expect(statuses('我今天很高興', '我今天高興')).toEqual(['heard', 'heard', 'heard', 'missed', 'heard', 'heard'])
  })
  it('ignores an insertion', () => {
    const m = matchTexts('我今天很高興', ['我今天真的很高興'])
    expect(m.missed).toBe(0)
    expect(m.pass).toBe(true)
  })
  it('allows extra speech before and after the line', () => {
    expect(matchTexts('你好嗎', ['嗯你好嗎我很好']).heard).toBe(3)
    expect(matchTexts('你好嗎', ['大家好你好嗎']).heard).toBe(3)
  })
  it('gives half credit to a same-sound character with a different tone', () => {
    // 賣 (mài) for 買 (mǎi). (Until 2026-11 this test used 再 for 在, which are both zài: now an exact homophone, see below.)
    const m = matchTexts('我想買', ['我想賣'])
    expect(m.chars.map((c) => c.status)).toEqual(['heard', 'heard', 'sound-alike'])
    expect(m.accuracy).toBeCloseTo(2.5 / 3)
    expect(m.heard).toBe(2)
    expect(m.soundAlike).toBe(1)
    expect(m.pass).toBe(true)
  })
  it('counts an exact homophone (same pinyin and tone) as heard', () => {
    const m = matchTexts('我在家', ['我再家']) // 在 and 再 are both zài
    expect(m.chars.map((c) => c.status)).toEqual(['heard', 'heard', 'heard'])
    expect(m.accuracy).toBe(1)
    expect(m.soundAlike).toBe(0)
  })
  it('碗 heard as 晚安: 晚 is also wǎn, so 碗 is heard and the extra 安 is free', () => {
    const m = matchTexts('碗', ['晚安'])
    expect(m.chars).toEqual([{ ch: '碗', status: 'heard' }])
    expect(m).toMatchObject({ heard: 1, soundAlike: 0, missed: 0, accuracy: 1, pass: true, recognized: '晚安' })
    expect(matchSegments('碗', [{ alternatives: ['晚安'], final: true }]).chars[0].status).toBe('heard')
  })
  it('盒 heard as 和: the books read 和 hàn (Taiwan), but its dictionary reading hé makes it an exact homophone of 盒', () => {
    expect(matchTexts('盒', ['和']).chars).toEqual([{ ch: '盒', status: 'heard' }])
    expect(matchTexts('盒', ['和']).pass).toBe(true)
  })
  it('a common character the books never use still has its readings (禾 hé heard for 盒)', () => {
    expect(matchTexts('盒', ['禾']).chars[0].status).toBe('heard')
    expect(matchTexts('盒', ['河']).chars[0].status).toBe('heard')
  })
  it('念書 heard as 唸書: 唸 is a variant of 念 (niàn), written by recognisers in Taiwan, so it is heard', () => {
    const m = matchTexts('念書', ['唸書'])
    expect(m.chars.map((c) => c.status)).toEqual(['heard', 'heard'])
    expect(m.pass).toBe(true)
  })
  it('碗 heard as 萬 (wàn, another tone) stays sound-alike', () => {
    const m = matchTexts('碗', ['萬'])
    expect(m.chars).toEqual([{ ch: '碗', status: 'sound-alike' }])
    expect(m.accuracy).toBe(0.5)
    expect(m.pass).toBe(true)
  })
  it('a multi-character word with one exact homophone', () => {
    // 加 (jiā) for 家 (jiā) is heard; 雪 (xuě) for 學 (xué) is only sound-alike.
    expect(statuses('大家', '大加')).toEqual(['heard', 'heard'])
    expect(statuses('學生', '雪生')).toEqual(['sound-alike', 'heard'])
  })
  it('neutral-tone readings never make an exact homophone', () => {
    expect(sameSound('媽', '嗎')).toBe(false) // 媽 has a neutral ma (媽媽), 嗎 is only neutral
    expect(statuses('媽', '嗎')).toEqual(['sound-alike'])
  })
  it('accepts 他/她 and 台/臺 as the same', () => {
    expect(matchTexts('她在台灣', ['他在臺灣']).heard).toBe(4)
  })
  it('accepts a partly heard long sentence at 70% and rejects it below', () => {
    const target = '我今天下午想去超級市場買東西' // 14 chars -> need 10
    expect(matchTexts(target, ['我今天下午想去超級市場買東西']).pass).toBe(true)
    expect(matchTexts(target, ['我今天下午想去超級市場']).pass).toBe(true) // 11 of 14
    expect(matchTexts(target, ['我今天下午想去超級市']).pass).toBe(true) // exactly 10 of 14
    expect(matchTexts(target, ['我今天下午想去超級']).pass).toBe(false) // 9 of 14
    expect(matchTexts(target, ['我今天下午想去超級市場']).missed).toBe(3)
  })
  it('requires all of a one or two character word', () => {
    expect(matchTexts('謝謝', ['謝']).pass).toBe(false)
    expect(matchTexts('謝謝', ['謝謝']).pass).toBe(true)
    expect(matchTexts('謝謝', ['些些']).pass).toBe(true) // sound-alike (xie)
    expect(matchTexts('好', ['不']).pass).toBe(false)
  })
  it('handles Simplified output with punctuation', () => {
    const m = matchTexts('謝謝，你們好嗎？', ['谢谢，你们好吗？'])
    expect(m.heard).toBe(6)
    expect(m.chars.map((c) => c.status)).toEqual(['heard', 'heard', null, 'heard', 'heard', 'heard', 'heard', null])
  })
  it('keeps punctuation unscored in the display', () => {
    expect(matchTexts('你好。', ['你好']).chars).toEqual([{ ch: '你', status: 'heard' }, { ch: '好', status: 'heard' }, { ch: '。', status: null }])
  })
  it('scores nothing heard as all missed', () => {
    const m = matchTexts('你好嗎', [''])
    expect(m.pass).toBe(false)
    expect(m.missed).toBe(3)
    expect(m.recognized).toBe('')
    expect(matchTexts('你好嗎', []).missed).toBe(3)
  })
  it('does not credit a character twice', () => {
    expect(matchTexts('謝謝', ['謝']).heard).toBe(1)
  })
  it('alignChars labels each target character', () => {
    expect(alignChars([...'我愛你'], [...'我愛他']).status).toEqual(['heard', 'heard', 'missed'])
  })
})

describe('alternatives and segments', () => {
  it('takes the best of the alternatives', () => {
    const m = matchTexts('我是學生', ['我是血生', '我是學生', '我事學生'])
    expect(m.heard).toBe(4)
    expect(m.recognized).toBe('我是學生')
  })
  it('joins segments that the engine finalised separately', () => {
    const m = matchSegments('我今天下午去學校，你呢', [
      { alternatives: ['我今天下午'], final: true },
      { alternatives: ['去學校'], final: true },
      { alternatives: ['你呢'], final: true },
    ])
    expect(m.heard).toBe(10)
    expect(m.pass).toBe(true)
  })
  it('picks a different alternative for one segment when it scores better', () => {
    const m = matchSegments('我今天去學校', [
      { alternatives: ['我今天'], final: true },
      { alternatives: ['取血效', '去學校'], final: true },
    ])
    expect(m.heard).toBe(6)
    expect(m.recognized).toBe('我今天去學校')
  })
  it('uses the interim text of the last, unfinished segment', () => {
    const m = matchSegments('你好嗎', [{ alternatives: ['你好'], final: true }, { alternatives: ['嗎'], final: false }])
    expect(m.pass).toBe(true)
  })
  it('copes with an engine that repeats the earlier text in each segment', () => {
    const m = matchSegments('我喜歡喝茶', [{ alternatives: ['我喜歡'] }, { alternatives: ['我喜歡喝茶'] }])
    expect(m.heard).toBe(5)
  })
  it('returns all missed for no segments', () => {
    expect(matchSegments('你好', []).pass).toBe(false)
  })
})

describe('biasPhrases', () => {
  it('gives the whole line and its clauses without Latin letters', () => {
    expect(biasPhrases('我喜歡KTV，你呢？')).toEqual(['我喜歡你呢', '我喜歡', '你呢'])
    expect(biasPhrases('好')).toEqual([])
  })
})

describe('combined verdict', () => {
  const t = 0.6
  const table: [boolean | undefined, number | undefined, string, boolean | undefined][] = [
    [true, 1, 'pass', true],
    [true, 0.6, 'pass', true],
    [true, 0.5, 'right-words-tones', false],
    [false, 0.9, 'tones-ok-words-missed', false],
    [false, 0.2, 'try-again', false],
    [true, undefined, 'words-only-pass', true],
    [false, undefined, 'words-missed', false],
    [undefined, 0.8, 'tones-pass', true],
    [undefined, 0.3, 'tones-poor', false],
    [undefined, undefined, 'unmeasured', undefined],
  ]
  it.each(table)('words %s, tones %s -> %s', (words, tones, kind, pass) => {
    const v = speechVerdict(words, tones, t)
    expect(v.kind).toBe(kind)
    expect(v.pass).toBe(pass)
    expect(v.message.length).toBeGreaterThan(5)
  })
  it('uses the wording the owner asked for', () => {
    expect(speechVerdict(true, 0.1, t).message).toBe('Right words, work on the tones.')
    expect(speechVerdict(false, 1, t).message).toMatch(/Tones sound good, some words were not recognised/)
  })
})

describe('normalizeHeard', () => {
  it('returns both readings of a digit run', () => {
    expect(normalizeHeard('24').map((h) => h.join(''))).toEqual(['二四', '二十四'])
  })
})

describe('character sound data', () => {
  it('covers the characters of the lessons and vocabulary', async () => {
    const { default: sounds } = await import('../data/charSounds.json')
    expect(Object.keys(sounds).length).toBeGreaterThan(1000)
    for (const c of '你好謝臺灣學生老師吃飯喜歡') expect((sounds as Record<string, string>)[c], c).toBeTruthy()
  })
})

describe('every dialogue line of the lessons', () => {
  const files = import.meta.glob<{ dialogues?: { lines: { hanzi: string }[] }[] }>('../../public/lessons/[0-9]*-[0-9]*.json', { eager: true, import: 'default' })
  const lines: string[] = []
  for (const lesson of Object.values(files)) for (const d of lesson.dialogues ?? []) for (const l of d.lines) lines.push(l.hanzi)
  it('has lines to test', () => expect(lines.length).toBeGreaterThan(500))
  it('scores a line read back exactly as all heard', () => {
    for (const line of lines) {
      const m = matchTexts(line, [line])
      expect(m.missed, line).toBe(0)
      expect(m.pass, line).toBe(true)
    }
  })
  it('passes a line read with the final fifth of its characters dropped, and fails one with the first half dropped', () => {
    for (const line of lines.filter((l) => [...l].filter((c) => /[一-鿿]/.test(c)).length >= 10 && !/\d/.test(l))) {
      const chars = [...line].filter((c) => /[一-鿿]/.test(c))
      expect(matchTexts(line, [chars.slice(0, Math.floor(chars.length * 0.85)).join('')]).pass, line).toBe(true)
      expect(matchTexts(line, [chars.slice(Math.floor(chars.length / 2)).join('')]).pass, line).toBe(false)
    }
  })
})
