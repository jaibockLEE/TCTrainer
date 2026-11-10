import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BUTTONS, dueLabel, lessonCount, lessonRowLabel, lessonRowName, plural, SKILL_DRILLS, TABS, weakLabel } from './labels'
import { EXERCISES, SENTENCE_DRILL } from './exercises'

describe('labels helpers', () => {
  it('pluralises the due and weak buttons', () => {
    expect(dueLabel(0)).toBe(BUTTONS.nothingDue)
    expect(dueLabel(1)).toBe('Review 1 due word')
    expect(dueLabel(12)).toBe('Review 12 due words')
    expect(weakLabel(0)).toBe('Practice weak words')
    expect(weakLabel(1)).toBe('Practice 1 weak word')
    expect(weakLabel(4)).toBe('Practice 4 weak words')
  })
  it('plural and lessonCount', () => {
    expect(plural(1, 'run')).toBe('run')
    expect(plural(2, 'run')).toBe('runs')
    expect(plural(2, 'story', 'stories')).toBe('stories')
    expect(lessonCount(1)).toBe('1 lesson')
    expect(lessonCount(5)).toBe('5 lessons')
  })
  it('lesson row label starts the accessible name (WCAG 2.5.3)', () => {
    expect(lessonRowLabel(false)).toBe('Start')
    expect(lessonRowLabel(true)).toBe('Do again')
    expect(lessonRowName(lessonRowLabel(true), 2, 3).startsWith('Do again')).toBe(true)
  })
  it('the skill drills keep their ids and take the glossary names', () => {
    expect(EXERCISES.map((e) => e.id)).toEqual(['pinyin', 'meaning', 'speaking', 'writing', 'flashcards'])
    expect([...EXERCISES, SENTENCE_DRILL].map((e) => e.name)).toEqual(Object.values(SKILL_DRILLS))
  })
  it('keeps the tab names', () => {
    expect(Object.values(TABS)).toEqual(['Study', 'Progress', 'Friends', 'Tools', 'Settings'])
  })
})

// ---- Retired words must not creep back into visible text -------------------------------------------------------
// Scans app/src/**/*.tsx (not tests): string literals and JSX text. Code identifiers, comments and
// attribute values that are not shown to people (className, id, key, type, data-*...) are ignored.

const RETIRED: { name: string; re: RegExp }[] = [
  { name: 'Guided (lesson mode)', re: /\bguided[ -](lessons?|practice)\b|\bGuided\b/i },
  { name: 'quiz', re: /\bquiz(zes|zed)?\b/i },
  { name: 'exercise(s)', re: /\bexercises?\b/i },
  { name: 'Practice more', re: /\bpractice more\b/i },
  { name: 'Review due words', re: /\breview due words\b/i },
  { name: 'Practice all N words', re: /\bpractice all\b/i },
  { name: 'tricky card/word', re: /\btricky (cards?|words?)\b/i },
  { name: 'chapter', re: /\bchapters?\b/i },
  { name: 'weekly focus / save focus', re: /\bweek(ly|'s) focus\b|\bsave focus\b|\bfocus saved\b/i },
]

/** Literal text (in a shown position) that is allowed to contain a retired word, with the reason. */
const ALLOW: RegExp[] = [
  /^Practice with guides$/, // Writing: tracing with guide strokes, a different meaning of the word
]

const HIDDEN_ATTR = /\b(className|id|key|type|htmlFor|name|role|href|src|lang|inputMode|autoComplete|data-[\w-]+)=("[^"]*"|\{`[^`]*`\}|\{[^{}]*\})/g

/** Source without comments and import lines; string literals are kept. */
export function stripComments(src: string): string {
  let out = ''
  let i = 0
  while (i < src.length) {
    const c = src[i]
    const n = src[i + 1]
    if (c === '/' && n === '/') { while (i < src.length && src[i] !== '\n') i++; continue }
    if (c === '/' && n === '*') { const e = src.indexOf('*/', i + 2); i = e < 0 ? src.length : e + 2; continue }
    if (c === "'" || c === '"' || c === '`') {
      let j = i + 1
      while (j < src.length && src[j] !== c) { if (src[j] === '\\') j++; j++ }
      out += src.slice(i, j + 1)
      i = j + 1
      continue
    }
    out += c
    i++
  }
  return out.replace(/^\s*(import|export)\b[^\n]*\bfrom\s+['"][^'"]+['"];?\s*$/gm, '')
}

/** User-visible candidates: quoted/template strings outside hidden attributes, and JSX text. */
export function visibleText(src: string): string[] {
  const code = stripComments(src).replace(HIDDEN_ATTR, '')
  const found: string[] = []
  for (const m of code.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)) found.push((m[1] ?? m[2] ?? m[3]).trim())
  for (const m of code.matchAll(/>([^<>]+)</g)) {
    const t = m[1].replace(/\{[^{}]*\}/g, ' ').trim()
    if (!/[=;]|&&|\|\||\($/.test(t)) found.push(t) // '=', ';', '&&' or a trailing '(' means this span is code between a generic and a comparison, not JSX text
  }
  // Single lowercase tokens such as 'guided' (a mode value) or 'exercise-list' are identifiers, not prose.
  return found.filter((t) => t && /\s|^[A-Z]/.test(t) && !ALLOW.some((a) => a.test(t)))
}

function walk(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (p.endsWith('.tsx') && !p.endsWith('.test.tsx')) out.push(p)
  }
  return out
}

describe('retired words stay out of the UI', () => {
  it('the scanner sees prose and ignores identifiers, comments and attributes', () => {
    const sample = [
      '// guided quiz in a comment',
      "const a = 'guided'",
      '<div className="exercise-list guided card" id="quiz">Start the exercises</div>',
      '<button aria-label={`Guided lesson, Book ${b}`}>Go</button>',
      'const x = "Practice more"',
    ].join('\n')
    const v = visibleText(sample)
    expect(v).toContain('Start the exercises')
    expect(v).toContain('Guided lesson, Book ${b}')
    expect(v).toContain('Practice more')
    expect(v.join('|')).not.toContain('exercise-list')
    expect(v).not.toContain('guided')
  })

  const root = join(__dirname, '..')
  const files = walk(root)
  it('finds the component files', () => { expect(files.length).toBeGreaterThan(20) })

  for (const { name, re } of RETIRED) {
    it(`no visible "${name}" in app/src/**/*.tsx`, () => {
      const hits: string[] = []
      for (const f of files) {
        for (const t of visibleText(readFileSync(f, 'utf8'))) if (re.test(t)) hits.push(`${relative(root, f)}: ${t.slice(0, 80)}`)
      }
      expect(hits).toEqual([])
    })
  }
})
