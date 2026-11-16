// Level curve: pure. Cumulative XP to reach level n is T(n) = 100 * n^1.5 rounded to the nearest 5.
// Level 0 is where everyone starts (below T(1) = 100 XP). Levels and tiers are display only; they gate nothing.
import { tr } from '../i18n'
import { TIER_NAMES_ZH } from '../l10n/study'

/** Last level with its own step; beyond it only total XP keeps counting. */
export const MAX_LEVEL = 60

/** Rank titles. `level` is the first level of the tier. Names are placeholders the owner may rename. */
export const TIERS: readonly { readonly level: number; readonly name: string }[] = [
  { level: 1, name: tr('Seedling', TIER_NAMES_ZH[0]) },
  { level: 8, name: tr('Sprout', TIER_NAMES_ZH[1]) },
  { level: 16, name: tr('Bamboo', TIER_NAMES_ZH[2]) },
  { level: 26, name: tr('Pine', TIER_NAMES_ZH[3]) },
  { level: 40, name: tr('Plum blossom', TIER_NAMES_ZH[4]) },
]

/** Cumulative XP needed to reach level n (n clamped to 0..MAX_LEVEL). */
export function xpForLevel(n: number): number {
  const lvl = Math.min(MAX_LEVEL, Math.max(0, Math.floor(Number.isFinite(n) ? n : 0)))
  return Math.round((100 * lvl ** 1.5) / 5) * 5
}

/** Index into TIERS for a level (level 0 shares the first tier). */
export function tierIndexFor(level: number): number {
  let idx = 0
  for (let i = 0; i < TIERS.length; i++) if (level >= TIERS[i].level) idx = i
  return idx
}

export interface LevelInfo {
  level: number
  /** Tier name. */
  tier: string
  tierIndex: number
  /** XP earned inside the current level (at max level: the whole level span). */
  into: number
  /** Size of the current level in XP (at max level: the size of the last step). */
  span: number
  /** XP still needed for the next level (0 at max level). */
  toNext: number
  atMax: boolean
  /** The (sanitised) lifetime XP this describes. */
  xp: number
}

export function levelFor(xp: number): LevelInfo {
  const total = Number.isFinite(xp) && xp > 0 ? Math.floor(xp) : 0
  let level = 0
  while (level < MAX_LEVEL && total >= xpForLevel(level + 1)) level++
  const tierIndex = tierIndexFor(level)
  const tier = TIERS[tierIndex].name
  if (level >= MAX_LEVEL) {
    const span = xpForLevel(MAX_LEVEL) - xpForLevel(MAX_LEVEL - 1)
    return { level, tier, tierIndex, into: span, span, toNext: 0, atMax: true, xp: total }
  }
  const floor = xpForLevel(level)
  const span = xpForLevel(level + 1) - floor
  const into = total - floor
  return { level, tier, tierIndex, into, span, toNext: span - into, atMax: false, xp: total }
}
