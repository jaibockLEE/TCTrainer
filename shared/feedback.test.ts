import { describe, expect, it } from 'vitest'
import { checkFeedbackMessage, cleanFeedback, FEEDBACK_MAX_CHARS, parseFeedback, validAppVersion, validLang } from './feedback'

const ch = (n: number) => String.fromCharCode(n)

describe('cleanFeedback', () => {
  it('normalises line breaks, strips control and bidi characters, keeps tabs and newlines', () => {
    expect(cleanFeedback('a\r\nb\rc' + ch(0x2029) + 'd')).toBe('a\nb\nc\nd')
    expect(cleanFeedback('x' + ch(0) + ch(0x1b) + '[31my' + ch(0x7f) + ch(0x85) + 'z')).toBe('x[31myz')
    expect(cleanFeedback('ab' + ch(0x202e) + ch(0x2066) + ch(0x200f) + ch(0xfeff) + 'cd')).toBe('abcd')
    expect(cleanFeedback('a\tb\nc')).toBe('a\tb\nc')
  })
  it('collapses more than one blank line, trims line ends and the whole text', () => {
    expect(cleanFeedback('  one  \n\n\n\n  two \t\n\n\nthree  ')).toBe('one\n\n  two\n\nthree')
  })
  it('applies NFKC and keeps Chinese and emoji', () => {
    expect(cleanFeedback(ch(0xff21) + ch(0xff42) + ' 你好 ' + String.fromCodePoint(0x1f600))).toBe('Ab 你好 ' + String.fromCodePoint(0x1f600))
  })
  it('gives an empty string for non-strings', () => {
    expect(cleanFeedback(undefined)).toBe('')
    expect(cleanFeedback(42)).toBe('')
  })
})

describe('checkFeedbackMessage and parseFeedback', () => {
  it('measures after cleaning', () => {
    expect(checkFeedbackMessage('   123456789   ')).toEqual({ ok: false, reason: 'short' })
    expect(checkFeedbackMessage('1234567890')).toEqual({ ok: true, message: '1234567890' })
    expect(checkFeedbackMessage('x'.repeat(FEEDBACK_MAX_CHARS) + '   ')).toMatchObject({ ok: true })
    expect(checkFeedbackMessage('x'.repeat(FEEDBACK_MAX_CHARS + 1))).toEqual({ ok: false, reason: 'long' })
  })
  it('accepts only the known shape', () => {
    expect(parseFeedback({ category: 'idea', message: ' More lessons please ' })).toEqual({ category: 'idea', message: 'More lessons please' })
    expect(parseFeedback({ category: 'idea', message: 'More lessons please', appVersion: '2026-11-15 09:30', lang: 'zh-Hant-TW', website: '' }))
      .toEqual({ category: 'idea', message: 'More lessons please', appVersion: '2026-11-15 09:30', lang: 'zh-Hant-TW' })
    expect(parseFeedback({ category: 'idea', message: 'More lessons please', website: 'x' })?.website).toBe('x')
    for (const bad of [null, [], 'x', { category: 'nope', message: 'More lessons please' }, { category: 'idea', message: 'More lessons please', extra: 1 }, Object.create({ category: 'idea', message: 'More lessons please' })]) {
      expect(parseFeedback(bad)).toBeNull()
    }
  })
  it('validates the version and language tags', () => {
    expect(validAppVersion('2026-11-15 09:30')).toBe(true)
    expect(validAppVersion(' leading')).toBe(false)
    expect(validAppVersion('a<b')).toBe(false)
    expect(validLang('en')).toBe(true)
    expect(validLang('en-US')).toBe(true)
    expect(validLang('e')).toBe(false)
    expect(validLang('en_US')).toBe(false)
  })
})
