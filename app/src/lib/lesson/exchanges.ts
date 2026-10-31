// Groups a grammar note's examples for display: call/response pairs (same `exchange` number) versus single examples.
// Pure, no DOM. Exports: ExampleItem, groupExamples.
import type { GrammarExample } from './types.ts'

export type ExampleItem = { kind: 'one'; ex: GrammarExample } | { kind: 'exchange'; exs: GrammarExample[] }

/**
 * Consecutive examples that share an `exchange` number become one dialogue; every other example stays single.
 * An exchange needs at least two turns (a lone member, i.e. damaged data, is shown as a plain example), and the same
 * number later in the list starts a new dialogue rather than reaching back.
 */
export function groupExamples(examples: readonly GrammarExample[]): ExampleItem[] {
  const out: ExampleItem[] = []
  for (const ex of examples) {
    const last = out[out.length - 1]
    if (ex.exchange !== undefined && last?.kind === 'exchange' && last.exs[0].exchange === ex.exchange) last.exs.push(ex)
    else out.push(ex.exchange !== undefined ? { kind: 'exchange', exs: [ex] } : { kind: 'one', ex })
  }
  return out.map((it): ExampleItem => (it.kind === 'exchange' && it.exs.length < 2 ? { kind: 'one', ex: it.exs[0] } : it))
}
