// Pure view helpers for the XP UI: text, fractions and the count-up. No React, no storage.

/** The parts of levelFor(xp) the UI needs. */
export interface LevelLike {
  level: number
  tier: string
  /** XP earned inside the current level. */
  into: number
  /** XP the current level spans. */
  span: number
  toNext: number
  atMax: boolean
}

/** A new account's bar starts this far along, so it reads as begun. The numbers stay honest. */
export const ENDOWED_FRACTION = 0.06

export interface XpBarModel {
  heading: string
  detail: string
  /** Width of the fill, 0..1 (includes the endowed head start at 0 XP). */
  fraction: number
  /** Real progress for aria-valuenow / min / max. */
  now: number
  max: number
  /** One text label for assistive tech; the bar colour is never the only signal. */
  valueText: string
}

const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0)

/** Fraction of the current level completed (no head start). */
export function levelFraction(lv: LevelLike): number {
  return lv.atMax ? 1 : lv.span > 0 ? clamp01(lv.into / lv.span) : 0
}

/** "Level 7 · Sprout"; below level 1 (levelFor gives level 0) it reads "Getting started · Seedling". */
export function levelTitle(lv: LevelLike): string {
  return `${lv.level < 1 ? 'Getting started' : `Level ${lv.level}`} · ${lv.tier}`
}

export function xpBarModel(xp: number, lv: LevelLike): XpBarModel {
  const heading = levelTitle(lv)
  if (lv.atMax) {
    const detail = `${xp} XP total`
    return { heading, detail, fraction: 1, now: 1, max: 1, valueText: `${heading}, ${detail}` }
  }
  const fresh = xp <= 0
  const detail = fresh
    ? `Your first level is ${lv.span} XP: one guided lesson gets you there`
    : `${lv.toNext} XP to level ${lv.level + 1}`
  const fraction = fresh ? ENDOWED_FRACTION : levelFraction(lv)
  return { heading, detail, fraction, now: lv.into, max: lv.span, valueText: `${heading}, ${fresh ? 'no XP yet. ' : ''}${detail}` }
}

export interface RunXpModel {
  gained: number
  leveledUp: boolean
  from: LevelLike
  to: LevelLike
}

/** What a run did to the level, from the levels before and after it. Level-up only if the level really rose. */
export function runXpModel(startXp: number, endXp: number, from: LevelLike, to: LevelLike): RunXpModel {
  return { gained: Math.max(0, endXp - startXp), leveledUp: to.level > from.level, from, to }
}

/** Wording of the level-up card; a new tier is slightly warmer. */
export function levelUpText(from: LevelLike, to: LevelLike): { title: string; body: string } {
  const title = levelTitle(to)
  const body = to.tier !== from.tier
    ? `You are now a ${to.tier}. That is a new rank, earned by the words you have practised.`
    : `You reached level ${to.level}. Nice work.`
  return { title, body }
}

export const prefersReducedMotion = () => typeof window !== 'undefined' && (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false)

export const COUNT_UP_MS = 900

/** Eased value of a count-up `t` (0..1) of the way from `from` to `to`, as a whole number. */
export function countUpValue(from: number, to: number, t: number): number {
  const p = clamp01(t)
  const eased = 1 - (1 - p) * (1 - p)
  return Math.round(from + (to - from) * eased)
}

/**
 * Counts from `from` to `to`, calling onValue with each step. With reduced motion (or nothing to
 * count) it calls onValue(to) once, immediately. Returns a function that cancels it.
 */
export function startCountUp(from: number, to: number, onValue: (n: number) => void, opts: { reduced?: boolean; duration?: number } = {}): () => void {
  const duration = opts.duration ?? COUNT_UP_MS
  if (opts.reduced || from === to || duration <= 0) { onValue(to); return () => {} }
  const t0 = Date.now()
  onValue(from)
  const id = setInterval(() => {
    const t = (Date.now() - t0) / duration
    onValue(countUpValue(from, to, t))
    if (t >= 1) clearInterval(id)
  }, 33)
  return () => clearInterval(id)
}

/** At most one level-up card per session (page load); later level-ups only show as Summary text. */
let shownThisSession = false
export function claimLevelUpCard(): boolean {
  if (shownThisSession) return false
  shownThisSession = true
  return true
}
export function resetLevelUpCard() { shownThisSession = false }
