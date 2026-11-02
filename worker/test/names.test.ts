import { describe, expect, it } from 'vitest'
import * as names from '../board/names'
import { AVATARS, generateAvatar, generateNickname, isBlocked, isImpersonation, validateGroupName, validateName } from '../board/names'
import { findProfanity } from '../../shared/profanity'
import { LATIN_SUB, LATIN_TOKEN } from '../../shared/profanity-terms'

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

describe('the nickname word lists against the profanity checker', () => {
  const { ADJECTIVES, ANIMALS } = names
  const strictTerms = [...LATIN_SUB, ...LATIN_TOKEN.filter((t) => t.length >= 4)]
  const stretch = (w: string) => Array.from(w, (c) => c + '+').join('')
  const strict = new RegExp(`(?:${strictTerms.map(stretch).join('|')})`)

  it('every adjective, every animal and every adjective + animal pair passes (all 1024 combinations)', () => {
    expect(ADJECTIVES.length * ANIMALS.length).toBeGreaterThan(900)
    for (const w of [...ADJECTIVES, ...ANIMALS]) expect(isBlocked(w), w).toBe(false)
    for (const a of ADJECTIVES) {
      for (const n of ANIMALS) {
        expect(findProfanity(`${a} ${n}`), `${a} ${n}`).toBeNull()
        expect(validateName(`${a} ${n}`), `${a} ${n}`).toMatchObject({ ok: true })
      }
    }
  })

  it('also pass the duplicate-name suffix and a stricter test with no word boundary at all', () => {
    for (const a of ADJECTIVES) {
      for (const n of ANIMALS) {
        for (const suffix of ['', ' 2', ' 9', ' 12']) expect(isBlocked(`${a} ${n}${suffix}`), `${a} ${n}${suffix}`).toBe(false)
        // Stricter than the checker: the two words run together ("quickpanda") must not contain any blocked string
        // (3-letter terms excluded, they would hit anywhere). Catches accidental cross-word readings.
        const run = `${a}${n}`.toLowerCase()
        expect(strict.test(run), run).toBe(false)
      }
    }
  })

  it('has no repeated words and no blocked avatar', () => {
    expect(new Set(ADJECTIVES).size).toBe(ADJECTIVES.length)
    expect(new Set(ANIMALS).size).toBe(ANIMALS.length)
    for (const e of AVATARS) expect(isBlocked(e)).toBe(false)
  })

  it('still blocks Chinese-character, pinyin and homophone names through validateName and validateGroupName', () => {
    for (const bad of ['caonima', 'Cao Ni Ma', 'tamade', '他妈的', '傻逼', 'sha bi', 'cow knee ma']) {
      expect(validateName(bad), bad).toMatchObject({ ok: false, reason: 'blocked' })
      expect(validateGroupName(bad), bad).toMatchObject({ ok: false, reason: 'blocked' })
    }
    for (const ok of ['Ma Ba', 'Tama', 'Shi Li', '中文班', 'Class 5 B']) expect(validateGroupName(ok), ok).toMatchObject({ ok: true })
  })
})
