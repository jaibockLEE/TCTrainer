import { describe, expect, it } from 'vitest'
import { charLabel, revealChar, type WriteView, mistakesText, perCharMistakes } from './writeReveal'

const view = (over: Partial<WriteView>): WriteView => ({ chars: ['媽', '媽'], modes: { 媽: 'blank' }, index: 0, done: false, ...over })

describe('revealChar', () => {
  it('always shows guided characters', () => {
    const v = view({ chars: ['帽', '子'], modes: { 帽: 'guided', 子: 'guided' } })
    expect(revealChar(v, 0)).toBe(true)
    expect(revealChar(v, 1)).toBe(true)
  })
  it('hides the current and upcoming blank-square characters', () => {
    const v = view({ chars: ['帽', '子'], modes: { 帽: 'blank', 子: 'blank' }, index: 0 })
    expect(revealChar(v, 0)).toBe(false)
    expect(revealChar(v, 1)).toBe(false)
  })
  it('shows a blank-square character once written', () => {
    const v = view({ chars: ['帽', '子'], modes: { 帽: 'blank', 子: 'blank' }, index: 1 })
    expect(revealChar(v, 0)).toBe(true)
    expect(revealChar(v, 1)).toBe(false)
  })
  it('keeps a repeated character hidden while another copy is still to be written', () => {
    expect(revealChar(view({ index: 1 }), 0)).toBe(false)
    expect(revealChar(view({ index: 2, done: true }), 0)).toBe(true)
  })
  it('shows everything when the word is done', () => {
    expect(revealChar(view({ chars: ['帽', '子'], modes: { 帽: 'blank', 子: 'blank' }, index: 2, done: true }), 1)).toBe(true)
  })
})

describe('charLabel', () => {
  it('never contains the hanzi of a hidden character', () => {
    const v = view({ chars: ['帽', '子'], modes: { 帽: 'blank', 子: 'blank' } })
    expect(charLabel(v, 0)).toBe('Character 1')
    expect(charLabel(v, 1)).not.toContain('子')
  })
  it('returns the hanzi when shown', () => {
    expect(charLabel(view({ chars: ['帽'], modes: { 帽: 'guided' } }), 0)).toBe('帽')
  })
})

describe('per-character mistakes', () => {
  it('lists the first pass per character, in order, with plain words', () => {
    const rows = perCharMistakes([
      { char: '紅', mistakes: 0, rep: 0 }, { char: '燒', mistakes: 0, rep: 0 }, { char: '魚', mistakes: 2, rep: 0 }, { char: '魚', mistakes: 5, rep: 1 },
    ])
    expect(rows.map((r) => `${r.char} ${mistakesText(r.mistakes, r.helped)}`)).toEqual(['紅 perfect', '燒 perfect', '魚 2 mistakes'])
    expect(mistakesText(1)).toBe('1 mistake')
    expect(mistakesText(6, true)).toBe('used the demo')
  })
})
