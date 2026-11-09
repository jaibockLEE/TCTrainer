import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ALL_SUITES, CORE, classifyWith, isCore, mapSuites, selectSuites } from './affected-suites.mjs'
import { addUse, decodeMappings, emptyMap, lineStarts, mapProblem, mergeMaps, repoPath, sourceAt, usedSourceIndices } from './coverage-map.mjs'
import { clauseNames, dataExports, importersFrom, resolveImport } from './suite-map.mjs'

// source-map-js comes with Vite/Vitest; when present it checks the decoder against a real encoder.
let SourceMapGenerator = null
try { SourceMapGenerator = createRequire(import.meta.url)('source-map-js').SourceMapGenerator } catch { /* skipped below */ }

describe('decodeMappings / sourceAt', () => {
  it('decodes columns and source indexes, keeping only segments with a source', () => {
    // line 0: col 0 -> src 0, col 4 -> src 1; a one-field segment (no source) at col 6; line 1: col 0 -> src 1
    expect(decodeMappings('AAAA,ICAA,E;AAAA')).toEqual([[[0, 0], [4, 1]], [[0, 1]]])
    expect(decodeMappings('')).toEqual([[]])
  })
  it.skipIf(!SourceMapGenerator)('agrees with a real encoder, including large and negative deltas', () => {
    const g = new SourceMapGenerator({ file: 'out.js' })
    const want = []
    for (let line = 1; line <= 3; line++) for (let col = 0; col < 5000; col += 997) {
      const src = (line * 7 + col) % 5
      g.addMapping({ generated: { line, column: col }, original: { line: 1, column: 0 }, source: `s${src}.ts` })
      want.push([line - 1, col, `s${src}.ts`])
    }
    const json = g.toJSON()
    const lines = decodeMappings(json.mappings)
    for (const [l, c, s] of want) expect(json.sources[lines[l].find(([gc]) => gc === c)[1]]).toBe(s)
  })
  it('finds the segment at or before an offset, looking back to earlier lines', () => {
    const text = 'abcdefghij\nklmno\n\nxyz'
    const lines = [[[0, 0], [5, 1]], [[2, 2]], [], [[1, 3]]]
    const st = lineStarts(text)
    expect(sourceAt(lines, st, 0)).toBe(0)
    expect(sourceAt(lines, st, 7)).toBe(1) // line 0 col 7 -> segment at col 5
    expect(sourceAt(lines, st, 11)).toBe(1) // line 1 col 0: nothing yet on this line -> last of line 0
    expect(sourceAt(lines, st, 14)).toBe(2)
    expect(sourceAt(lines, st, 17)).toBe(2) // empty line 2 -> line 1
    expect(sourceAt(lines, st, 19)).toBe(3)
  })
})

describe('usedSourceIndices', () => {
  const text = 'top();function a(){}function b(){}'
  const lines = [[[0, 0], [6, 1], [20, 2]]]
  it('counts functions that ran, never the top-level script', () => {
    const fns = [
      { functionName: '', ranges: [{ startOffset: 0, endOffset: text.length, count: 1 }] },
      { functionName: 'a', ranges: [{ startOffset: 6, endOffset: 20, count: 2 }] },
      { functionName: 'b', ranges: [{ startOffset: 20, endOffset: 34, count: 0 }] },
    ]
    expect([...usedSourceIndices(text, fns, lines)]).toEqual([1])
  })
})

describe('repoPath', () => {
  const root = resolve('/repo')
  const dir = resolve('/repo/app/dist/assets')
  it('keeps app and shared sources, drops packages, virtual modules and outside files', () => {
    expect(repoPath('../../src/lib/x.ts', dir, '', root)).toBe('app/src/lib/x.ts')
    expect(repoPath('../../../shared/pages.ts', dir, '', root)).toBe('shared/pages.ts')
    expect(repoPath('../../node_modules/react/index.js', dir, '', root)).toBeNull()
    expect(repoPath('\0vite/preload-helper', dir, '', root)).toBeNull()
    expect(repoPath('../../../../elsewhere/a.ts', dir, '', root)).toBeNull()
    expect(repoPath('../../index.html', dir, '', root)).toBeNull()
  })
})

describe('maps', () => {
  it('merge unions files and suites and keeps the oldest date', () => {
    const a = emptyMap(); a.generatedAt = '2026-11-02T00:00:00Z'; a.suites = ['lesson']; addUse(a, 'lesson', 'app/src/a.ts')
    const b = emptyMap(); b.generatedAt = '2026-11-01T00:00:00Z'; b.suites = ['home']; addUse(b, 'home', 'app/src/a.ts'); addUse(b, 'home', 'app/src/b.ts')
    const m = mergeMaps([a, b], 'abc')
    expect(m).toMatchObject({ commit: 'abc', suites: ['home', 'lesson'], generatedAt: '2026-11-01T00:00:00.000Z', files: { 'app/src/a.ts': ['home', 'lesson'], 'app/src/b.ts': ['home'] } })
  })
  it('a map is refused when old, malformed or of another version', () => {
    const now = Date.parse('2026-11-09T00:00:00Z')
    const ok = { ...emptyMap(), generatedAt: '2026-11-05T00:00:00Z' }
    expect(mapProblem(ok, now)).toBeNull()
    expect(mapProblem({ ...ok, generatedAt: '2026-10-30T00:00:00Z' }, now)).toMatch(/days old/)
    expect(mapProblem({ ...ok, version: 2 }, now)).toMatch(/version/)
    expect(mapProblem({ ...ok, files: null }, now)).toMatch(/malformed/)
    expect(mapProblem(null, now)).toBe('no map')
  })
})

describe('import graph', () => {
  const files = {
    'app/src/App.tsx': "import { Home } from './components/Home'\nimport type { T } from './lib/types'",
    'app/src/components/Home.tsx': "import { grade } from '../lib/lesson/grade.ts'\nconst L = lazy(() => import('./Lesson'))",
    'app/src/components/Lesson.tsx': "export { x } from '../lib/labels'\nimport data from '../data/words.json'\nimport '@shared/pages'",
    'app/src/lib/lesson/grade.ts': "import { LABEL } from '../labels'",
    'app/src/lib/labels.ts': 'export const LABEL = 1',
    'app/src/lib/types.ts': 'export type T = 1',
    'app/src/data/words.json': '[]',
    'shared/pages.ts': "import { z } from 'zod'",
  }
  const g = importersFrom(files)
  const of = (f) => [...(g.get(f)?.keys() ?? [])].sort()
  it('follows static, re-export, dynamic, side-effect and @shared imports; ignores packages and type-only imports', () => {
    expect(of('app/src/components/Home.tsx')).toEqual(['app/src/App.tsx'])
    expect(of('app/src/lib/types.ts')).toEqual([])
    expect(of('app/src/components/Lesson.tsx')).toEqual(['app/src/components/Home.tsx'])
    expect(of('app/src/lib/labels.ts')).toEqual(['app/src/components/Lesson.tsx', 'app/src/lib/lesson/grade.ts'])
    expect(of('app/src/data/words.json')).toEqual(['app/src/components/Lesson.tsx'])
    expect(of('shared/pages.ts')).toEqual(['app/src/components/Lesson.tsx'])
  })
  it('records what each import takes', () => {
    expect(g.get('app/src/components/Home.tsx').get('app/src/App.tsx').names).toEqual(new Set(['Home']))
    expect(g.get('app/src/components/Lesson.tsx').get('app/src/components/Home.tsx').names).toBe('*') // dynamic import
    expect(g.get('app/src/lib/labels.ts').get('app/src/components/Lesson.tsx')).toMatchObject({ names: new Set(['x']), reexport: true })
    expect(g.get('shared/pages.ts').get('app/src/components/Lesson.tsx')).toMatchObject({ names: '*', effect: true })
    expect(g.data.get('app/src/lib/labels.ts')).toEqual(new Set(['LABEL']))
    expect(g.data.get('app/src/data/words.json')).toEqual(new Set(['*']))
  })
  it('clauseNames: named, renamed, default, namespace and type-only imports', () => {
    expect(clauseNames('{ a, b as c, type T }')).toEqual(new Set(['a', 'b']))
    expect(clauseNames('D, { a }')).toEqual(new Set(['default', 'a']))
    expect(clauseNames('* as ns')).toBe('*')
    expect(clauseNames('type { T }')).toBeNull()
    expect(clauseNames('{ type T }')).toBeNull()
  })
  it('dataExports: constants, objects and enums count; functions, arrows, components and classes do not', () => {
    const src = [
      "export const LIMIT = 5",
      "export const LABELS: Record<string, string> = { a: 'b' }",
      "export const fn = (x: number) => x + 1",
      "export const typed = <T,>(x: T): T => x",
      "export const multi = (",
      "  a: number,",
      "  b: number,",
      ") => a + b",
      "export const asyncFn = async () => 1",
      "export const Comp = memo(function Comp() { return null })",
      "export function plain() {}",
      "export class K {}",
      "export enum Color { Red }",
      "export default function App() {}",
    ].join('\n')
    expect(dataExports('a.ts', src)).toEqual(new Set(['LIMIT', 'LABELS', 'Color']))
    expect(dataExports('a.ts', 'const x = 1\nexport { x }')).toEqual(new Set(['*']))
    expect(dataExports('a.ts', 'export default { a: 1 }')).toEqual(new Set(['default']))
  })
  it('resolves extensions, index files and a .js import of a .ts file', () => {
    const has = (p) => ['app/src/a.ts', 'app/src/b/index.tsx'].includes(p)
    expect(resolveImport('./a', 'app/src/x.ts', has)).toBe('app/src/a.ts')
    expect(resolveImport('./a.js', 'app/src/x.ts', has)).toBe('app/src/a.ts')
    expect(resolveImport('./b', 'app/src/x.ts', has)).toBe('app/src/b/index.tsx')
    expect(resolveImport('react', 'app/src/x.ts', has)).toBeNull()
  })
})

describe('suite selection with a map', () => {
  const map = {
    ...emptyMap(),
    suites: ALL_SUITES.filter((s) => s !== 'teacher'), // 'teacher' was added after this map was made
    files: {
      'app/src/lib/lesson/grade.ts': ['lesson', 'sentences'],
      'app/src/components/lesson/StepFrame.tsx': ['lesson', 'sentences', 'a11y'],
      'app/src/components/Home.tsx': ALL_SUITES.filter((s) => s !== 'teacher'),
      'app/src/lib/labels.ts': ['help'],
    },
  }
  const importers = new Map([
    ['app/src/lib/lesson/grade.ts', new Set(['app/src/components/lesson/StepFrame.tsx'])],
    ['app/src/lib/lesson/types.ts', new Set(['app/src/lib/lesson/grade.ts', 'app/src/lib/lesson/glue.ts'])],
    ['app/src/lib/lesson/glue.ts', new Set(['app/src/components/lesson/StepFrame.tsx'])],
    ['app/src/lib/labels.ts', new Set(['app/src/components/Home.tsx'])],
    ['app/src/lib/orphan.ts', new Set()],
    ['app/src/lib/shellOnly.ts', new Set(['app/src/lib/unrun.ts'])],
    ['app/src/lib/unrun.ts', new Set(['app/src/App.tsx'])],
  ])
  const ctx = { map, importers }

  it('from a file a suite ran, only importers of its values count, never importers of just its functions', () => {
    const files = {
      'app/src/lib/lesson/grade.ts': 'export const LIMIT = 3\nexport function grade() {}',
      'app/src/components/Home.tsx': "import { grade } from '../lib/lesson/grade'",
      'app/src/components/lesson/StepFrame.tsx': "import { LIMIT } from '../../lib/lesson/grade'",
    }
    const withValue = importersFrom(files)
    expect(mapSuites('app/src/lib/lesson/grade.ts', { map, importers: withValue }).suites.sort()).toEqual(['a11y', 'lesson', 'sentences', 'teacher'].sort())
    const onlyFns = importersFrom({ ...files, 'app/src/components/lesson/StepFrame.tsx': "import { grade } from '../../lib/lesson/grade'" })
    expect(mapSuites('app/src/lib/lesson/grade.ts', { map, importers: onlyFns }).suites.sort()).toEqual(['lesson', 'sentences', 'teacher'].sort())
  })
  const newer = ['teacher']

  it('a file a suite ran: its suites + its importers\' suites + suites newer than the map', () => {
    expect(mapSuites('app/src/lib/lesson/grade.ts', ctx).suites.sort()).toEqual(['a11y', 'lesson', 'sentences', ...newer].sort())
  })
  it('a constant used by a widely-run importer reaches that importer\'s suites (labels on Home)', () => {
    expect(mapSuites('app/src/lib/labels.ts', ctx).suites.sort()).toEqual([...ALL_SUITES].sort()) // Home's suites + teacher (newer)
  })
  it('a file no suite ran is judged through its importers, followed through other unrun files', () => {
    expect(mapSuites('app/src/lib/lesson/types.ts', ctx).suites.sort()).toEqual(['a11y', 'lesson', 'sentences', ...newer].sort())
  })
  it('reaching the app shell through unrun files, or finding nothing, cannot narrow (null = ALL)', () => {
    expect(mapSuites('app/src/lib/shellOnly.ts', ctx)).toBeNull()
    expect(mapSuites('app/src/lib/orphan.ts', ctx)).toBeNull()
  })
  it('core files always run everything, map or not', () => {
    for (const f of ['app/src/App.tsx', 'app/src/lib/db.ts', 'app/src/lib/sync/engine.ts', 'e2e/lib/harness.mjs', 'app/package.json']) {
      expect(isCore(f), f).toBe(true)
      expect(classifyWith([f], ctx)[0].suites).toEqual(ALL_SUITES)
    }
    expect(CORE.length).toBeGreaterThan(5)
  })
  it('selectSuites narrows an app change and always adds the canary; docs add nothing; worker-only adds no canary', () => {
    const s = selectSuites(['app/src/lib/lesson/grade.ts'], ctx)
    expect(s).toEqual(['canary', 'lesson', 'sentences', 'teacher', 'a11y'])
    expect(selectSuites(['docs/x.md'], ctx)).toEqual([])
    expect(selectSuites(['worker/index.ts'], ctx)).not.toContain('canary')
  })
  it('a hand-written rule for a mapped file is added on top', () => {
    expect(selectSuites(['app/src/components/exercises/WriteX.tsx'], { map: { ...map, files: { ...map.files, 'app/src/components/exercises/WriteX.tsx': ['mastery'] } }, importers })).toEqual(['canary', 'mastery', 'write', 'teacher'])
  })
  it('an authoritative rule (changelog.json) decides alone, whatever the map says', () => {
    const everywhere = { ...map, files: { ...map.files, 'app/src/data/changelog.json': map.suites } }
    expect(selectSuites(['app/src/data/changelog.json'], { map: everywhere, importers })).toEqual(['canary', 'update', 'help', 'settings', 'a11y'])
  })
  it('without a map an unknown app file still runs everything', () => {
    expect(selectSuites(['app/src/lib/lesson/grade.ts'])).toEqual(ALL_SUITES)
  })
})
