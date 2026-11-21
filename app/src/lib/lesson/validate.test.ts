import { describe, expect, it } from 'vitest'
import mini from './__fixtures__/mini.json'
import noaudio from './__fixtures__/mini.noaudio.json'
import { validateLesson } from './validate'

/** A deep copy that a test can break. */
// oxlint-disable-next-line no-explicit-any
const copy = (): any => structuredClone(mini)

function errorsOf(x: unknown): string[] {
  const r = validateLesson(x)
  return r.ok ? [] : r.errors
}
/** Asserts the lesson is rejected with an error at `path` mentioning `text`. */
function rejects(x: unknown, path: string, text: string) {
  const errors = errorsOf(x)
  expect(errors.find((e) => e.startsWith(path) && e.includes(text)), errors.join('\n') || 'no errors').toBeDefined()
}

describe('validateLesson: grammar exchanges and highlight', () => {
  const withExamples = () => {
    const l = copy()
    const ex = l.grammar[0].examples[0]
    l.grammar[0].examples = [{ ...ex }, { ...ex }, { ...ex }]
    return l
  }
  it('accepts turn/exchange pairs and a highlight list (old files without them stay valid)', () => {
    const l = withExamples()
    l.grammar[0].examples[0].turn = 'A'; l.grammar[0].examples[0].exchange = 1
    l.grammar[0].examples[1].turn = 'B'; l.grammar[0].examples[1].exchange = 1
    l.grammar[0].highlight = ['不但', '而且']
    expect(errorsOf(l)).toEqual([])
    l.grammar[0].highlight = []
    expect(errorsOf(l)).toEqual([])
  })
  it('rejects a bad turn, an unpaired turn/exchange, a lone or split exchange and a bad highlight', () => {
    const a = withExamples(); a.grammar[0].examples[0].turn = 'C'; a.grammar[0].examples[0].exchange = 1
    rejects(a, 'grammar[0].examples[0].turn', 'expected "A" or "B"')
    const b = withExamples(); b.grammar[0].examples[0].turn = 'A'
    rejects(b, 'grammar[0].examples[0]', 'go together')
    const c = withExamples(); c.grammar[0].examples[0].turn = 'A'; c.grammar[0].examples[0].exchange = 1
    rejects(c, 'grammar[0].examples[0].exchange', 'only one example')
    const d = withExamples()
    d.grammar[0].examples[0].turn = 'A'; d.grammar[0].examples[0].exchange = 1
    d.grammar[0].examples[2].turn = 'B'; d.grammar[0].examples[2].exchange = 1
    rejects(d, 'grammar[0].examples[0].exchange', 'must be consecutive')
    const e = withExamples(); e.grammar[0].examples[0].turn = 'A'; e.grammar[0].examples[0].exchange = 0
    rejects(e, 'grammar[0].examples[0].exchange', 'positive integer')
    const f = withExamples(); f.grammar[0].highlight = ['不但', '']
    rejects(f, 'grammar[0].highlight', 'must not be empty')
    const g = withExamples(); g.grammar[0].highlight = 'x'
    rejects(g, 'grammar[0].highlight', 'list of strings')
  })
})

describe('validateLesson: good files', () => {
  it('accepts the mini fixture', () => {
    expect(errorsOf(mini)).toEqual([])
    expect(validateLesson(mini).ok).toBe(true)
  })
  it('accepts a lesson with no audio and a line without segs', () => {
    expect(errorsOf(noaudio)).toEqual([])
  })
  it('accepts the bare minimum (vocab-only lesson)', () => {
    const bare = { schema: 1, id: '2-3', book: 2, lesson: 3, title: { zh: '一', pinyin: 'yī', en: 'One' }, estMinutes: 5, intro: [], dialogues: [], grammar: [] }
    expect(errorsOf(bare)).toEqual([])
  })
})

describe('validateLesson: header', () => {
  it('rejects non-objects and wrong schema', () => {
    expect(errorsOf(null)).toEqual(['(root): expected an object'])
    expect(errorsOf([])).toEqual(['(root): expected an object'])
    const x = copy(); x.schema = 2
    rejects(x, 'schema', 'expected 1')
  })
  it('rejects an id that does not match book and lesson', () => {
    const x = copy(); x.id = '4-6'
    rejects(x, 'id', '"4-5"')
  })
  it('reports every problem, not just the first', () => {
    const x = copy(); delete x.title; x.estMinutes = 0; x.book = 'four'
    expect(errorsOf(x).length).toBeGreaterThanOrEqual(3)
  })
})

describe('validateLesson: ids and references', () => {
  it('rejects duplicate line ids', () => {
    const x = copy(); x.dialogues[0].lines[1].id = 'd1-1'
    rejects(x, 'dialogues[0].lines[1].id', 'duplicate line id')
  })
  it('rejects duplicate dialogue, grammar and step ids', () => {
    const a = copy(); a.dialogues.push(structuredClone(a.dialogues[0]))
    rejects(a, 'dialogues[1].id', 'duplicate dialogue id')
    const b = copy(); b.grammar.push(structuredClone(b.grammar[0]))
    rejects(b, 'grammar[1].id', 'duplicate grammar id')
    const c = copy(); c.steps[1].id = c.steps[0].id
    rejects(c, 'steps[1].id', 'duplicate step id')
  })
  it('rejects an unknown lineRef, grammarId, dialogueId and speaker', () => {
    const a = copy(); a.grammar[0].examples[0].lineRef = 'nope'
    rejects(a, 'grammar[0].examples[0].lineRef', 'unknown line "nope"')
    const b = copy(); b.intro[2].grammarId = 'g9'
    rejects(b, 'intro[2].grammarId', 'unknown grammar note')
    const c = copy(); c.intro[3].dialogueId = 'd9'
    rejects(c, 'intro[3].dialogueId', 'unknown dialogue')
    const d = copy(); d.dialogues[0].lines[0].speaker = 'Z'
    rejects(d, 'dialogues[0].lines[0].speaker', 'unknown speaker')
    const e = copy(); e.steps[2].lineRefs = ['d1-1', 'd1-99']
    rejects(e, 'steps[2].lineRefs[1]', 'unknown line')
  })
})

describe('validateLesson: segmentation', () => {
  it('rejects segments that do not join to the hanzi', () => {
    const x = copy(); x.dialogues[0].lines[0].segs[1].h = '喜'
    rejects(x, 'dialogues[0].lines[0].segs', 'must join to hanzi')
  })
  it('rejects empty segment text and a missing pinyin field', () => {
    const x = copy(); x.dialogues[0].lines[0].segs[0].h = ''
    rejects(x, 'dialogues[0].lines[0].segs[0].h', 'non-empty string')
    const y = copy(); delete y.dialogues[0].lines[0].segs[0].p
    rejects(y, 'dialogues[0].lines[0].segs[0].p', 'string')
  })
})

describe('validateLesson: audio clips', () => {
  it('rejects end <= start', () => {
    const x = copy(); x.dialogues[0].lines[0].audio = { track: 'text', start: 5, end: 5 }
    rejects(x, 'dialogues[0].lines[0].audio', 'greater than start')
  })
  it('rejects negative start, unknown track, past-the-end and overlong clips', () => {
    const a = copy(); a.dialogues[0].lines[0].audio.start = -1
    rejects(a, 'dialogues[0].lines[0].audio.start', '>= 0')
    const b = copy(); b.dialogues[0].lines[0].audio.track = 'other'
    rejects(b, 'dialogues[0].lines[0].audio.track', 'unknown track')
    const c = copy(); c.dialogues[0].lines[1].audio.end = 999
    rejects(c, 'dialogues[0].lines[1].audio', 'longer than 20')
    const d = copy(); d.dialogues[0].lines[1].audio = { track: 'text', start: 214, end: 215 }
    rejects(d, 'dialogues[0].lines[1].audio.end', 'past the end')
  })
  it('rejects lines whose clips run backwards', () => {
    const x = copy(); x.dialogues[0].lines[1].audio = { track: 'text', start: 1, end: 2 }
    rejects(x, 'dialogues[0].lines[1].audio', 'before the previous line')
  })
  it('rejects a track outside lessons/audio/', () => {
    const x = copy(); x.audio.tracks.text.src = 'audio/4-5.mp3'
    rejects(x, 'audio.tracks.text.src', 'lessons/audio')
  })
})

describe('validateLesson: authored steps', () => {
  it('rejects an answerIndex out of range', () => {
    const x = copy(); x.steps[2].answerIndex = 3
    rejects(x, 'steps[2].answerIndex', 'index from 0 to 2')
  })
  it('rejects a cloze blank on punctuation or out of range', () => {
    const a = copy(); a.steps[0].blank = 3
    rejects(a, 'steps[0].blank', 'punctuation')
    const b = copy(); b.steps[0].blank = 20
    rejects(b, 'steps[0].blank', 'outside')
  })
  it('rejects options missing or duplicating the answer', () => {
    const a = copy(); a.steps[0].options = ['才', '就', '還']
    rejects(a, 'steps[0].options', 'exactly once (found 0)')
    const b = copy(); b.steps[0].options = ['都', '都', '才']
    rejects(b, 'steps[0].options', 'exactly once (found 2)')
  })
  it('rejects a word-order bank that lacks an answer tile', () => {
    const x = copy(); x.steps[1].bank = x.steps[1].bank.filter((s: { h: string }) => s.h !== '熱鬧')
    rejects(x, 'steps[1].bank', 'missing tile "熱鬧"')
  })
  it('rejects unknown step types, including generated-only ones', () => {
    const x = copy(); x.steps[0].type = 'speak-line'
    rejects(x, 'steps[0].type', 'expected one of')
  })
})

describe('validateLesson: word-order free groups', () => {
  // oxlint-disable-next-line no-explicit-any
  const line = (l: any) => l.dialogues[0].lines[0]
  it('accepts groups of seg ranges on a line, a grammar example with segs and an English-prompt word-order step', () => {
    const l = copy()
    line(l).free = [{ items: [[0, 1], [2, 4]] }]
    l.grammar[0].examples[0].segs = [{ h: '你', p: 'nǐ' }, { h: '和', p: 'hé' }, { h: '我', p: 'wǒ' }]
    l.grammar[0].examples[0].hanzi = '你和我'
    l.grammar[0].examples[0].free = [{ items: [[0, 1], [2, 3]] }]
    l.steps[1].free = [{ items: [[0, 1], [1, 2]] }]
    expect(errorsOf(l)).toEqual([])
  })
  it('rejects out-of-bound, empty and overlapping ranges, and groups with fewer than 2 items', () => {
    const a = copy(); line(a).free = [{ items: [[0, 1], [5, 7]] }]
    rejects(a, 'dialogues[0].lines[0].free', 'bad range')
    const b = copy(); line(b).free = [{ items: [[0, 2], [1, 3]] }]
    rejects(b, 'dialogues[0].lines[0].free', 'overlaps')
    const c = copy(); line(c).free = [{ items: [[0, 1]] }]
    rejects(c, 'dialogues[0].lines[0].free', 'at least 2 items')
    const d = copy(); line(d).free = [{ items: [[2, 2], [3, 4]] }]
    rejects(d, 'dialogues[0].lines[0].free', 'bad range')
    const e = copy(); line(e).free = [{ items: [[0, 1], [2, 3]] }, { items: [[2, 3], [4, 5]] }]
    rejects(e, 'dialogues[0].lines[0].free', 'overlaps')
  })
  it('rejects groups without segs, and on an audio-prompt word-order step', () => {
    const a = copy(); a.grammar[0].examples[0].free = [{ items: [[0, 1], [1, 2]] }]
    rejects(a, 'grammar[0].examples[0].free', 'needs segs')
    const b = copy(); b.steps[1].prompt = { audio: { track: Object.keys(b.audio.tracks)[0], start: 0, end: 1 } }
    b.steps[1].free = [{ items: [[0, 1], [1, 2]] }]
    rejects(b, 'steps[1].free', 'only for an English prompt')
  })
})
