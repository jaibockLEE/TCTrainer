import { describe, expect, it } from 'vitest'
import { AVATARS, generateAvatar, generateNickname, isBlocked, isImpersonation, validateGroupName, validateName } from '../board/names'

describe('generated nicknames', () => {
  it('are deterministic, two capitalised words, and mostly distinct', () => {
    expect(generateNickname('user-1')).toBe(generateNickname('user-1'))
    expect(generateNickname('user-1')).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+$/)
    const names = new Set(Array.from({ length: 200 }, (_, i) => generateNickname('id-' + i)))
    expect(names.size).toBeGreaterThan(120)
  })

  it('always pass their own validator and the blocklist', () => {
    for (let i = 0; i < 500; i++) {
      const n = generateNickname('seed-' + i)
      expect(validateName(n)).toEqual({ ok: true, value: n })
    }
  })

  it('pick an avatar from the fixed set', () => {
    for (let i = 0; i < 50; i++) expect(AVATARS).toContain(generateAvatar('x' + i))
  })
})

describe('validateName', () => {
  it('accepts ordinary names, normalising width, case-preserving and collapsing spaces', () => {
    expect(validateName('  Mei   Lin ')).toEqual({ ok: true, value: 'Mei Lin' })
    expect(validateName('Ｔｏｍ')).toEqual({ ok: true, value: 'Tom' }) // NFKC folds full-width letters
    expect(validateName('Team 5')).toEqual({ ok: true, value: 'Team 5' })
  })

  it('allows CJK letters and counts characters, not UTF-16 units', () => {
    expect(validateName('小明')).toEqual({ ok: true, value: '小明' })
    expect(validateName('学习中文的同学们')).toMatchObject({ ok: true })
    expect(validateName('𠮷野')).toMatchObject({ ok: true }) // astral character counts as one
    expect(validateName('一')).toMatchObject({ ok: false, reason: 'length' })
  })

  it('enforces 2-20 characters', () => {
    expect(validateName('a')).toMatchObject({ ok: false, reason: 'length' })
    expect(validateName('ab')).toMatchObject({ ok: true })
    expect(validateName('a'.repeat(20))).toMatchObject({ ok: true })
    expect(validateName('a'.repeat(21))).toMatchObject({ ok: false, reason: 'length' })
    expect(validateName('   ')).toMatchObject({ ok: false })
    expect(validateName(42)).toMatchObject({ ok: false })
  })

  it('rejects symbols, emoji, markup and control characters', () => {
    for (const bad of ['<b>hi</b>', 'a_b', 'hi!!', 'smile 😀', 'tab\u0000x', 'a.b', '-lead', ' @x']) {
      expect(validateName(bad)).toMatchObject({ ok: false })
    }
  })

  it('blocks profanity through leetspeak, spacing, stretching and accents', () => {
    for (const bad of ['fuck', 'FUCK', 'fuuuuck', 'f u c k', 'f.u.c.k'.replace(/\./g, ' '), 'sh1t', 'sh!t'.replace('!', '1'), 'b1tch', 'Ａｓｓ', 'a s s', 'My shiiit', 'fück', 'N1gger', 'Hitler Fan']) {
      expect(validateName(bad), bad).toMatchObject({ ok: false, reason: 'blocked' })
    }
  })

  it('does not block innocent look-alikes', () => {
    for (const ok of ['Class 1A', 'Bob', 'Assistant Panda', 'Cocktail', 'Hello', 'Shell', 'Passion', 'Therapist', 'As', 'Sussex']) {
      expect(validateName(ok), ok).toMatchObject({ ok: true })
    }
  })

  it('guards against impersonating staff', () => {
    for (const bad of ['Admin', 'admin', '4dmin', 'Adm1n', 'a d m i n', 'Moderator', 'Mod', 'Teacher', 'T3acher', 'Mr Teacher', 'TC Trainer Staff', 'Official']) {
      expect(validateName(bad), bad).toMatchObject({ ok: false, reason: 'reserved' })
    }
    for (const ok of ['Model', 'Modest Fox', 'Admiral']) expect(validateName(ok), ok).toMatchObject({ ok: true })
  })
})

describe('validateGroupName', () => {
  it('allows 2-30 characters and staff words, but not profanity', () => {
    expect(validateGroupName('Teacher Li class 2026')).toMatchObject({ ok: true })
    expect(validateGroupName('a'.repeat(30))).toMatchObject({ ok: true })
    expect(validateGroupName('a'.repeat(31))).toMatchObject({ ok: false })
    expect(validateGroupName('shit club')).toMatchObject({ ok: false, reason: 'blocked' })
  })
})

describe('matchers', () => {
  it('expose isBlocked and isImpersonation directly', () => {
    expect(isBlocked('pu55y')).toBe(true)
    expect(isBlocked('Pandas')).toBe(false)
    expect(isImpersonation('Mod')).toBe(true)
    expect(isImpersonation('Moderate')).toBe(false)
  })
})
