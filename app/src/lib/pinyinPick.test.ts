import { describe, expect, it } from 'vitest'
import {
  composeBuilt, emptyLine, gradePinyinBuild, lineComplete, lineStep, optionText, pinyinTileBank, pinyinTileGroups, readingsOf, syllablesOf, toneSyllable,
  type LineAction, type LineState,
} from './pinyinPick'
import { mulberry32 } from './lesson/rng'

const rng = (seed = 1) => mulberry32(seed)
const INV = ['ma', 'ba', 'pa', 'na', 'da', 'ta', 'la', 'ga', 'ka', 'ha', 'fa', 'sa', 'xue', 'xie', 'sheng', 'shen', 'ye', 'shi', 'ni', 'hao']

describe('syllablesOf / optionText / toneSyllable', () => {
  it('reads tones and strips them', () => {
    expect(syllablesOf('nǐ hǎo').map((s) => [s.plain, s.tone])).toEqual([['ni', 3], ['hao', 3]])
    expect(syllablesOf('yèshì').map((s) => s.plain)).toEqual(['ye', 'shi'])
    expect(optionText('Nǐ hǎo')).toBe('ni hao')
    expect(syllablesOf('ma')[0].tone).toBe(5)
    expect(optionText('nǚ')).toBe('nü')
    expect(optionText('huār')).toBe('huar')
  })
  it('puts a tone on a toneless syllable', () => {
    expect(toneSyllable('ma', 2)).toBe('má')
    expect(toneSyllable('ma', 5)).toBe('ma')
    expect(toneSyllable('lü', 3)).toBe('lǚ')
    expect(toneSyllable('xue', 2)).toBe('xué')
    expect(composeBuilt([{ s: 'xue', tone: 2 }, { s: 'sheng', tone: 5 }])).toBe('xué sheng')
  })
  it('lists the readings of a two-reading answer', () => {
    expect(readingsOf('hàn / hé')).toEqual(['hàn', 'hé'])
  })
})

describe('gradePinyinBuild', () => {
  it('is right only when every slot has the right sound and tone', () => {
    expect(gradePinyinBuild('mā', [{ s: 'ma', tone: 1 }])).toEqual({ correct: true, slots: ['right'] })
    expect(gradePinyinBuild('mā', [{ s: 'ma', tone: 2 }])).toEqual({ correct: false, slots: ['tone'], fault: 'tone', almost: true })
    expect(gradePinyinBuild('mā', [{ s: 'ba', tone: 1 }])).toEqual({ correct: false, slots: ['sound'], fault: 'sound' })
    expect(gradePinyinBuild('mā', [{ s: 'ba', tone: 2 }]).fault).toBe('sound')
  })
  it('judges each slot of a longer word, and a wrong sound anywhere makes the fault "sound"', () => {
    expect(gradePinyinBuild('yèshì', [{ s: 'ye', tone: 4 }, { s: 'shi', tone: 4 }]).correct).toBe(true)
    expect(gradePinyinBuild('yèshì', [{ s: 'ye', tone: 4 }, { s: 'shi', tone: 1 }])).toEqual({ correct: false, slots: ['right', 'tone'], fault: 'tone', almost: true })
    expect(gradePinyinBuild('yèshì', [{ s: 'ye', tone: 4 }, { s: 'xie', tone: 4 }])).toEqual({ correct: false, slots: ['right', 'sound'], fault: 'sound' })
    expect(gradePinyinBuild('yèshì', [{ s: 'shi', tone: 4 }, { s: 'ye', tone: 4 }]).slots).toEqual(['sound', 'sound'])
  })
  it('a line of the wrong length is wrong', () => {
    expect(gradePinyinBuild('nǐ hǎo', [{ s: 'ni', tone: 3 }]).correct).toBe(false)
    expect(gradePinyinBuild('nǐ hǎo', [{ s: 'ni', tone: 3 }]).fault).toBe('sound')
    expect(gradePinyinBuild('mā', [{ s: 'ma', tone: 1 }, { s: 'ma', tone: 1 }]).correct).toBe(false)
  })
  it('knows the neutral tone (5), erhua, repeated syllables and either reading of a two-reading answer', () => {
    expect(gradePinyinBuild('ma', [{ s: 'ma', tone: 5 }]).correct).toBe(true)
    expect(gradePinyinBuild('ma', [{ s: 'ma', tone: 1 }]).correct).toBe(false)
    expect(gradePinyinBuild('huār', [{ s: 'huar', tone: 1 }]).correct).toBe(true)
    expect(gradePinyinBuild('māma', [{ s: 'ma', tone: 1 }, { s: 'ma', tone: 5 }]).correct).toBe(true)
    expect(gradePinyinBuild('hàn / hé', [{ s: 'han', tone: 4 }]).correct).toBe(true)
    expect(gradePinyinBuild('hàn / hé', [{ s: 'he', tone: 2 }]).correct).toBe(true)
    expect(gradePinyinBuild('hàn / hé', [{ s: 'he', tone: 4 }]).fault).toBe('tone')
  })
  it('is almost (one more try) when every sound is right and only one or two tones are off', () => {
    const a = (answer: string, built: { s: string; tone: number }[]) => gradePinyinBuild(answer, built).almost === true
    // one or two wrong tones
    expect(a('mā', [{ s: 'ma', tone: 3 }])).toBe(true)
    expect(a('nǐ hǎo', [{ s: 'ni', tone: 2 }, { s: 'hao', tone: 3 }])).toBe(true)
    expect(a('nǐ hǎo', [{ s: 'ni', tone: 2 }, { s: 'hao', tone: 1 }])).toBe(true)
    expect(a('zhōng guó rén', [{ s: 'zhong', tone: 4 }, { s: 'guo', tone: 2 }, { s: 'ren', tone: 3 }])).toBe(true)
    // the neutral tone counts as a tone like any other
    expect(a('māma', [{ s: 'ma', tone: 1 }, { s: 'ma', tone: 1 }])).toBe(true)
    // three wrong tones are not almost
    expect(a('zhōng guó rén', [{ s: 'zhong', tone: 4 }, { s: 'guo', tone: 1 }, { s: 'ren', tone: 3 }])).toBe(false)
    // a wrong sound anywhere is not almost, even with every tone right
    expect(a('nǐ hǎo', [{ s: 'ni', tone: 3 }, { s: 'gao', tone: 3 }])).toBe(false)
    expect(a('nǐ hǎo', [{ s: 'ni', tone: 2 }, { s: 'gao', tone: 3 }])).toBe(false)
    // swapped syllables are wrong sounds
    expect(a('nǐ hǎo', [{ s: 'hao', tone: 3 }, { s: 'ni', tone: 3 }])).toBe(false)
    // a missing or extra syllable is not almost
    expect(a('nǐ hǎo', [{ s: 'ni', tone: 2 }])).toBe(false)
    expect(a('mā', [{ s: 'ma', tone: 2 }, { s: 'ma', tone: 1 }])).toBe(false)
    expect(a('mā', [])).toBe(false)
    // a right answer is not almost
    expect(gradePinyinBuild('nǐ hǎo', [{ s: 'ni', tone: 3 }, { s: 'hao', tone: 3 }])).toEqual({ correct: true, slots: ['right', 'right'] })
    // either reading of a two-reading answer, erhua too
    expect(a('hàn / hé', [{ s: 'he', tone: 4 }])).toBe(true)
    expect(a('hàn / hé', [{ s: 'han', tone: 1 }])).toBe(true)
    expect(a('hàn / hé', [{ s: 'ba', tone: 1 }])).toBe(false)
    expect(a('huār', [{ s: 'huar', tone: 3 }])).toBe(true)
  })
})

describe('pinyinTileBank', () => {
  const cands = ['má', 'mǎ', 'bā', 'pá', 'fǎ', 'dà', 'nǐ', 'lái', 'wǒ', 'tā', 'mèi', 'mén', 'xué xiào', 'shēng cí', 'shuō', 'xiě', 'zì', 'tóng', 'yǒu', 'kàn', 'xǐ huān', 'péng yǒu', 'lǎo shī', 'gōng zuò', 'xué sheng', 'diàn nǎo', 'shí jiān', 'yīn yuè']
  const baseOf = (t: string) => syllablesOf(t)[0].base
  const ANSWERS: [string, number][] = [['mā', 4], ['nǐ hǎo', 8], ['xuésheng', 8], ['péngyǒu', 8], ['xǐhuān dòng', 12], ['zhōng guó rén de', 16], ['yī èr sān sì wǔ', 16]]

  it('has 4 tiles per syllable (1 right + 3 different distractors), capped at 16, every own syllable inside', () => {
    for (const [answer, size] of ANSWERS) {
      for (let seed = 1; seed < 25; seed++) {
        const bank = pinyinTileBank(answer, cands, rng(seed), INV)
        const own = syllablesOf(answer).map((s) => s.plain)
        expect(bank, `${answer} seed ${seed}`).toHaveLength(size)
        for (const p of own) expect(bank.filter((x) => x === p).length).toBe(own.filter((x) => x === p).length)
      }
    }
  })
  it('every tile is a different base syllable, except the copies of a syllable the word itself repeats; no tone marks', () => {
    for (const answer of ['mā', 'nǐ hǎo', 'xuésheng', 'xǐhuān dòng', 'māma', 'dàdà de']) {
      for (let seed = 1; seed < 20; seed++) {
        const bank = pinyinTileBank(answer, cands, rng(seed), INV)
        const own = syllablesOf(answer).map((s) => s.base)
        const rest = [...bank.map(baseOf)]
        for (const b of own) rest.splice(rest.indexOf(b), 1)
        expect(new Set(rest).size, answer).toBe(rest.length)
        for (const b of rest) expect(own).not.toContain(b)
        for (const t of bank) expect(t).not.toMatch(/[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/)
      }
    }
  })
  it('a word that repeats a syllable has as many copies as needed', () => {
    const bank = pinyinTileBank('māma', cands, rng(3), INV)
    expect(bank.filter((x) => x === 'ma')).toHaveLength(2)
    expect(bank).toHaveLength(8)
  })
  it('is deterministic per seed', () => {
    expect(pinyinTileBank('xuésheng', cands, rng(5), INV)).toEqual(pinyinTileBank('xuésheng', cands, rng(5), INV))
    expect(new Set(Array.from({ length: 30 }, (_, i) => pinyinTileBank('xuésheng', cands, rng(i + 1), INV).join(','))).size).toBeGreaterThan(5)
  })
  it('is mixed throughout, never laid out syllable by syllable: no 4 tiles in a row are one syllable\'s own group', () => {
    for (const answer of ['nǐ hǎo', 'xuésheng', 'xǐhuān dòng', 'péngyǒu']) {
      for (let seed = 1; seed <= 300; seed++) {
        const groups = pinyinTileGroups(answer, cands, rng(seed), INV)
        const bank = pinyinTileBank(answer, cands, rng(seed), INV)
        expect(groups.length).toBe(syllablesOf(answer).length)
        for (const g of groups) expect(g).toHaveLength(4)
        const keys = new Set(groups.map((g) => [...g].sort().join('|')))
        for (let i = 0; i + 4 <= bank.length; i++) expect(keys.has([...bank.slice(i, i + 4)].sort().join('|')), `${answer} seed ${seed} at ${i}`).toBe(false)
      }
    }
  })
  it('the right syllables land all over the bank across seeds (positions are spread)', () => {
    const seen = new Set<number>()
    const firstRow = new Set<string>()
    for (let seed = 1; seed <= 200; seed++) {
      const bank = pinyinTileBank('nǐ hǎo', cands, rng(seed), INV)
      seen.add(bank.indexOf('ni'))
      seen.add(bank.indexOf('hao'))
      // A 2-syllable word's first four tiles hold a mix of both syllables' groups, not just the first syllable's.
      const groups = pinyinTileGroups('nǐ hǎo', cands, rng(seed), INV)
      firstRow.add(bank.slice(0, 4).filter((t) => groups[0].includes(t)).length + '')
    }
    expect(seen.size).toBe(8)
    expect(firstRow.size).toBeGreaterThanOrEqual(3)
  })
  it('prefers look-alikes: distractors share an initial or final with the syllable', () => {
    const bank = pinyinTileBank('mā', ['xiàng', 'mèi', 'bā', 'tiān', 'mén', 'pá', 'lǎo'], rng(1), INV)
    expect(bank).toContain('mei')
    expect(bank).toHaveLength(4)
  })
  it('falls back to the syllable inventory when there are no other candidates, and to every known syllable with none at all', () => {
    for (const inv of [INV, []]) {
      const a = pinyinTileBank('mā', [], rng(3), inv)
      expect(a).toHaveLength(4)
      expect(new Set(a).size).toBe(4)
      expect(a).toContain('ma')
      expect(pinyinTileBank('xuésheng', [], rng(3), inv)).toHaveLength(8)
    }
  })
  it('returns nothing for text that is not pinyin', () => {
    expect(pinyinTileBank('…', ['má'], rng(1), INV)).toEqual([])
  })
})

describe('the answer line (undo, redo, submit gating)', () => {
  const run = (...actions: LineAction[]) => actions.reduce<{ state: LineState; hint?: string }>((acc, a) => lineStep(acc.state, a, 2), { state: emptyLine })
  const slots = (s: LineState) => s.slots.map((x) => `${x.tile}:${x.tone}`).join(' ')

  it('select then tone places the syllable in the next slot and clears the selection', () => {
    const r = run({ type: 'select', tile: 3 }, { type: 'tone', tone: 2 })
    expect(slots(r.state)).toBe('3:2')
    expect(r.state.sel).toBeNull()
  })
  it('a tone with nothing selected is ignored with a hint; so is a tone on a full line', () => {
    expect(run({ type: 'tone', tone: 1 })).toEqual({ state: emptyLine, hint: 'pick-first' })
    const full = run({ type: 'select', tile: 0 }, { type: 'tone', tone: 1 }, { type: 'select', tile: 1 }, { type: 'tone', tone: 4 })
    expect(lineStep({ ...full.state, sel: 2 }, { type: 'tone', tone: 1 }, 2).hint).toBe('full')
    expect(slots(lineStep({ ...full.state, sel: 2 }, { type: 'tone', tone: 1 }, 2).state)).toBe('0:1 1:4')
  })
  it('a used tile cannot be selected again; the selected tile again deselects', () => {
    const r = run({ type: 'select', tile: 0 }, { type: 'tone', tone: 1 }, { type: 'select', tile: 0 })
    expect(r.state.sel).toBeNull()
    expect(run({ type: 'select', tile: 1 }, { type: 'select', tile: 1 }).state.sel).toBeNull()
    expect(run({ type: 'select', tile: 1 }, { type: 'select', tile: 2 }).state.sel).toBe(2)
  })
  it('undo removes the last syllable and frees its tile (which can be placed again), and does nothing on an empty line', () => {
    expect(run({ type: 'undo' }).state).toEqual(emptyLine)
    const r = run({ type: 'select', tile: 0 }, { type: 'tone', tone: 1 }, { type: 'select', tile: 1 }, { type: 'tone', tone: 2 }, { type: 'undo' })
    expect(slots(r.state)).toBe('0:1')
    const again = lineStep(lineStep(r.state, { type: 'select', tile: 1 }, 2).state, { type: 'tone', tone: 3 }, 2)
    expect(slots(again.state)).toBe('0:1 1:3')
  })
  it('removeFrom drops that syllable and everything after it', () => {
    const r = run({ type: 'select', tile: 0 }, { type: 'tone', tone: 1 }, { type: 'select', tile: 1 }, { type: 'tone', tone: 2 }, { type: 'removeFrom', index: 0 })
    expect(r.state.slots).toEqual([])
    expect(lineStep(r.state, { type: 'removeFrom', index: 5 }, 2).state).toBe(r.state)
  })
  it('Check is allowed only when every slot is filled, and nothing submits by itself', () => {
    let s = emptyLine
    expect(lineComplete(s, 2)).toBe(false)
    s = lineStep(lineStep(s, { type: 'select', tile: 0 }, 2).state, { type: 'tone', tone: 1 }, 2).state
    expect(lineComplete(s, 2)).toBe(false)
    s = lineStep(lineStep(s, { type: 'select', tile: 1 }, 2).state, { type: 'tone', tone: 1 }, 2).state
    expect(lineComplete(s, 2)).toBe(true)
    s = lineStep(s, { type: 'undo' }, 2).state
    expect(lineComplete(s, 2)).toBe(false)
    expect(lineComplete(emptyLine, 0)).toBe(false)
  })
})
