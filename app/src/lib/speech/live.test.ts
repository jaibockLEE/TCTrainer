import { describe, expect, it } from 'vitest'
import { blankFill, blankLayout, displayUnits, liveHeard, LiveMatcher } from './live'

const seg = (text: string, final = false) => ({ alternatives: [text], final })

describe('liveHeard: interim strings -> lit characters', () => {
  it('lights the characters said so far, never the ones not yet said', () => {
    expect(liveHeard('你好嗎？', [seg('你')])).toEqual([0])
    expect(liveHeard('你好嗎？', [seg('你好')])).toEqual([0, 1])
    expect(liveHeard('你好嗎？', [seg('你好嗎', true)])).toEqual([0, 1, 2])
  })
  it('nothing heard: nothing lit', () => {
    expect(liveHeard('你好', [])).toEqual([])
    expect(liveHeard('你好', [seg('  ')])).toEqual([])
  })
  it('homophones and Simplified forms light up like the final check', () => {
    expect(liveHeard('我在臺灣', [seg('我再台湾')])).toEqual([0, 1, 2, 3])
  })
  it('uses every segment (finals then the interim tail)', () => {
    expect(liveHeard('我是學生。', [seg('我是', true), seg('學')])).toEqual([0, 1, 2])
  })
  it('a wrong word in the middle stays unlit, the rest lights', () => {
    expect(liveHeard('我是學生', [seg('我不學生')])).toEqual([0, 2, 3])
  })
})

describe('displayUnits', () => {
  it("keeps the line's own full-width punctuation (the matcher compares NFKC text)", () => {
    expect(displayUnits('可以，我會到的。').map((u) => u.ch).join('')).toBe('可以，我會到的。')
    expect(displayUnits('今年2020年').map((u) => u.ch)).toEqual(['今', '年', '2020', '年'])
  })
})

describe('LiveMatcher', () => {
  it('keeps lit characters lit while the engine revises, until reset', () => {
    const m = new LiveMatcher('你好嗎')
    expect(m.update([seg('你好')])).toEqual([0, 1])
    // The engine rewrites its guess (好 dropped for now): what lit stays lit.
    expect(m.update([seg('泥')])).toEqual([0, 1])
    expect(m.update([seg('你好嗎', true)])).toEqual([0, 1, 2])
    m.reset()
    expect(m.heard()).toEqual([])
  })
})

describe('blankLayout: segs -> blanks', () => {
  it('one blank per word, punctuation shown', () => {
    const t = blankLayout('你好嗎？', [{ h: '你好' }, { h: '嗎' }, { h: '？' }])
    expect(t).toEqual([
      { kind: 'blank', text: '你好', chars: [0, 1] },
      { kind: 'blank', text: '嗎', chars: [2] },
      { kind: 'text', text: '？' },
    ])
  })
  it('without segs, or segs that do not spell the line: one blank per character', () => {
    expect(blankLayout('謝謝。')).toEqual([
      { kind: 'blank', text: '謝', chars: [0] }, { kind: 'blank', text: '謝', chars: [1] }, { kind: 'text', text: '。' },
    ])
    expect(blankLayout('好，謝謝').map((x) => x.text)).toEqual(['好', '，', '謝', '謝'])
    expect(blankLayout('你好', [{ h: '你' }, { h: '們' }]).map((x) => x.text)).toEqual(['你', '好'])
    expect(blankLayout('你好嗎', [{ h: '你好' }]).map((x) => x.text)).toEqual(['你', '好', '嗎'])
  })
  it('spaces are dropped; a Latin name is text; a digit run is one character', () => {
    const t = blankLayout('我是 Gloria，今年2020', [{ h: '我' }, { h: '是' }, { h: ' ' }, { h: 'Gloria' }, { h: '，' }, { h: '今年' }, { h: '2020' }])
    expect(t.map((x) => [x.kind, x.text])).toEqual([
      ['blank', '我'], ['blank', '是'], ['text', 'Gloria'], ['text', '，'], ['blank', '今年'], ['blank', '2020'],
    ])
    const digits = t[t.length - 1]
    expect(digits.kind === 'blank' && digits.chars.length).toBe(1)
  })
  it('a blank fills when its characters are heard', () => {
    const [w] = blankLayout('你好嗎', [{ h: '你好' }, { h: '嗎' }])
    if (w.kind !== 'blank') throw new Error('blank expected')
    expect(blankFill(w, new Set())).toBe('empty')
    expect(blankFill(w, new Set([0]))).toBe('part')
    expect(blankFill(w, new Set([0, 1]))).toBe('full')
  })
})
