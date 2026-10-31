import { describe, expect, it } from 'vitest'
import { groupExamples } from './exchanges'
import type { GrammarExample } from './types'

const ex = (hanzi: string, exchange?: number, turn?: 'A' | 'B'): GrammarExample => ({ hanzi, pinyin: '', english: '', ...(exchange ? { exchange, turn } : {}) })

describe('groupExamples', () => {
  it('keeps old data (no exchange fields) as single examples', () => {
    const items = groupExamples([ex('甲'), ex('乙')])
    expect(items.map((i) => i.kind)).toEqual(['one', 'one'])
  })
  it('groups consecutive examples of one exchange and separates different exchanges', () => {
    const items = groupExamples([ex('單'), ex('問', 1, 'A'), ex('答', 1, 'B'), ex('問2', 2, 'A'), ex('答2', 2, 'B'), ex('尾')])
    expect(items.map((i) => (i.kind === 'one' ? i.ex.hanzi : i.exs.map((e) => e.hanzi).join('+')))).toEqual(['單', '問+答', '問2+答2', '尾'])
  })
  it('shows a lone exchange member as a plain example and does not reach back across other examples', () => {
    const items = groupExamples([ex('問', 1, 'A'), ex('中'), ex('答', 1, 'B')])
    expect(items.map((i) => i.kind)).toEqual(['one', 'one', 'one'])
  })
  it('supports three-turn exchanges', () => {
    const items = groupExamples([ex('a', 1, 'A'), ex('b', 1, 'B'), ex('c', 1, 'A')])
    expect(items).toHaveLength(1)
    expect(items[0].kind === 'exchange' && items[0].exs.length).toBe(3)
  })
})
