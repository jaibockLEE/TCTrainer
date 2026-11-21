// Word-order "free" groups (types.ts FreeGroup): coordinated items of a sentence that are accepted in any order among
// themselves, "我哥哥和我" = "我和我哥哥", while everything else stays in place. Pure; Node can import it (validate.ts,
// scripts/word-order-free.mjs).
// Exports: FREE_MAX_ITEMS, FREE_MAX_ORDERS, freeProblems, freeTileGroups, freeOrders.
import type { FreeGroup } from './types.ts'

/** Most items in one group (6! = 720 orders). */
export const FREE_MAX_ITEMS = 6
/** Most orders tried for one question (all groups together); orders past it are not accepted. */
export const FREE_MAX_ORDERS = 720

const isRange = (r: unknown): r is [number, number] =>
  Array.isArray(r) && r.length === 2 && Number.isInteger(r[0]) && Number.isInteger(r[1])

/**
 * What is wrong with `free` over a sequence of `n` segs or tiles: a group with fewer than 2 (or more than FREE_MAX_ITEMS)
 * items, a range out of bounds or empty, ranges that overlap (in a group or across groups). Empty when fine.
 */
export function freeProblems(n: number, free: unknown): string[] {
  if (!Array.isArray(free)) return ['expected a list of groups']
  const out: string[] = []
  const used: [number, number][] = []
  free.forEach((g, gi) => {
    const items = (g as { items?: unknown } | null)?.items
    if (!Array.isArray(items) || items.length < 2) { out.push(`group ${gi}: needs at least 2 items`); return }
    if (items.length > FREE_MAX_ITEMS) out.push(`group ${gi}: at most ${FREE_MAX_ITEMS} items`)
    for (const r of items) {
      if (!isRange(r) || r[0] < 0 || r[1] > n || r[0] >= r[1]) { out.push(`group ${gi}: bad range ${JSON.stringify(r)} (start inclusive, end exclusive, within 0-${n})`); continue }
      if (used.some(([a, b]) => r[0] < b && a < r[1])) out.push(`group ${gi}: range ${JSON.stringify(r)} overlaps another item`)
      used.push(r)
    }
  })
  return out
}

/**
 * The groups over a sentence's segs moved onto its tiles. `tileOf[i]` is the tile holding seg i (-1 for a dropped space).
 * A group whose items do not map onto separate tiles (a merged tile spanning two items) is left out, so it never
 * accepts a wrong order.
 */
export function freeTileGroups(free: readonly FreeGroup[] | undefined, tileOf: readonly number[]): FreeGroup[] {
  if (!free?.length || freeProblems(tileOf.length, free).length) return []
  const out: FreeGroup[] = []
  const taken: [number, number][] = []
  for (const g of free) {
    const items: [number, number][] = []
    for (const [a, b] of g.items) {
      const tiles = tileOf.slice(a, b).filter((t) => t >= 0)
      if (!tiles.length) break
      items.push([Math.min(...tiles), Math.max(...tiles) + 1])
    }
    const all = [...taken, ...items]
    const overlap = all.some((r, i) => all.some((q, j) => i !== j && r[0] < q[1] && q[0] < r[1]))
    if (items.length !== g.items.length || overlap) continue
    taken.push(...items)
    out.push({ items })
  }
  return out
}

function permutations(n: number): number[][] {
  if (n <= 1) return [[0]]
  return permutations(n - 1).flatMap((p) => Array.from({ length: n }, (_, at) => [...p.slice(0, at), n - 1, ...p.slice(at)]))
}

/**
 * Every order of `tiles` the groups allow (the given one included), at most FREE_MAX_ORDERS. In each group the items'
 * contents are permuted over the items' places; tiles outside the items stay. Invalid groups give only the given order.
 */
export function freeOrders<T>(tiles: readonly T[], free: readonly FreeGroup[] | undefined): T[][] {
  if (!free?.length || freeProblems(tiles.length, free).length) return [[...tiles]]
  let combos: number[][][] = [[]]
  for (const g of free) {
    const perms = permutations(g.items.length)
    const next: number[][][] = []
    for (const c of combos) for (const p of perms) { if (next.length < FREE_MAX_ORDERS) next.push([...c, p]) }
    combos = next
  }
  return combos.map((choice) => {
    // Where each item starts: its slot, and what goes there.
    const at = new Map<number, { end: number; fill: readonly T[] }>()
    free.forEach((g, gi) => g.items.forEach(([a, b], k) => {
      const [fa, fb] = g.items[choice[gi][k]]
      at.set(a, { end: b, fill: tiles.slice(fa, fb) })
    }))
    const out: T[] = []
    for (let i = 0; i < tiles.length;) {
      const slot = at.get(i)
      if (slot) { out.push(...slot.fill); i = slot.end } else out.push(tiles[i++])
    }
    return out
  })
}
