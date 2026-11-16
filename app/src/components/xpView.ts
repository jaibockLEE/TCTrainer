// Pure view helpers for the XP UI: text, fractions and the count-up. No React, no storage.
import { tr } from '../lib/i18n'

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
  return `${lv.level < 1 ? tr('Getting started', '剛開始') : tr(`Level ${lv.level}`, `第 ${lv.level} 級`)} · ${lv.tier}`
}

export function xpBarModel(xp: number, lv: LevelLike): XpBarModel {
  const heading = levelTitle(lv)
  if (lv.atMax) {
    const detail = tr(`${xp} XP total`, `總共 ${xp} XP`)
    return { heading, detail, fraction: 1, now: 1, max: 1, valueText: `${heading}${SEP}${detail}` }
  }
  const fresh = xp <= 0
  const detail = fresh
    ? tr(`Your first level is ${lv.span} XP: one lesson gets you there`, `第一級需要 ${lv.span} XP：上一課就能達到`)
    : tr(`${lv.toNext} XP to level ${lv.level + 1}`, `再 ${lv.toNext} XP 升到第 ${lv.level + 1} 級`)
  const fraction = fresh ? ENDOWED_FRACTION : levelFraction(lv)
  return { heading, detail, fraction, now: lv.into, max: lv.span, valueText: `${heading}${SEP}${fresh ? tr('no XP yet. ', '還沒有 XP。') : ''}${detail}` }
}

export interface RingModel {
  /** The number inside the ring. */
  level: number
  fraction: number
  now: number
  max: number
  /** "Level 13, 390 XP to level 14". */
  valueText: string
}

/** The level ring: the number, how far round it is, and the sentence for assistive tech (never just the colour). */
export function ringModel(xp: number, lv: LevelLike): RingModel {
  const m = xpBarModel(xp, lv)
  const name = lv.level < 1 ? tr('Getting started', '剛開始') : tr(`Level ${lv.level}`, `第 ${lv.level} 級`)
  return { level: lv.level, fraction: m.fraction, now: m.now, max: m.max, valueText: `${name}${SEP}${m.valueText.slice(m.heading.length + SEP.length)}` }
}

/** Accessible name of the header streak counter: "5 day streak", or a calm "No streak yet". */
export function streakLabel(days: number, lit: boolean, freezes = 0): string {
  const parts = [
    days > 0 ? tr(`${days} day streak`, `連續 ${days} 天`) : tr('No streak yet', '還沒有連續天數'),
    days > 0 && !lit ? tr("today's goal not done yet", '今天的目標還沒完成') : '',
    freezes > 0 ? tr(`${freezes} streak freeze saved`, `存了 ${freezes} 個連續保護`) : '',
  ]
  return parts.filter(Boolean).join(SEP)
}

export interface WeekBoxModel {
  /** 'goal': heading toward a chosen goal; 'met': the goal is reached; 'open': no goal chosen. */
  kind: 'goal' | 'met' | 'open'
  label: string
  /** The bar's width 0..1, or null when there is nothing to measure against. */
  fraction: number | null
  now: number
  max: number
  valueText: string
  /** Small second line, calm: what a goal could be. Empty when not needed. */
  hint: string
}

const xpText = (n: number) => Math.round(Number.isFinite(n) ? n : 0).toLocaleString('en-US')
/** The comma between spoken parts ("Level 3, 40 XP to level 4"). */
const SEP = tr(', ', '，')

/** The weekly part of the XP box. `suggestion` is only a guide and is never applied for the learner. */
export function weekBoxModel(xp: number, goal: number | null, suggestion: number | null): WeekBoxModel {
  const week = Math.max(0, xp)
  if (goal !== null && goal > 0) {
    const shown = Math.min(week, goal)
    const met = week >= goal
    return {
      kind: met ? 'met' : 'goal',
      label: met ? tr('Weekly goal met', '本週目標達成') : tr(`This week ${xpText(week)} / ${xpText(goal)} XP`, `本週 ${xpText(week)} / ${xpText(goal)} XP`),
      fraction: clamp01(week / goal), now: shown, max: goal,
      valueText: met
        ? tr(`Weekly goal met: ${xpText(week)} XP this week`, `本週目標達成：本週 ${xpText(week)} XP`)
        : tr(`${xpText(shown)} of ${xpText(goal)} XP this week`, `本週 ${xpText(shown)} / ${xpText(goal)} XP`),
      hint: '',
    }
  }
  const sug = suggestion !== null && suggestion > 0 ? suggestion : null
  return {
    kind: 'open',
    label: tr(`This week ${xpText(week)} XP`, `本週 ${xpText(week)} XP`),
    fraction: sug ? clamp01(week / sug) : null, now: sug ? Math.min(week, sug) : week, max: sug ?? Math.max(1, week),
    valueText: sug
      ? tr(`${xpText(week)} XP this week, about ${xpText(sug)} suggested`, `本週 ${xpText(week)} XP，建議大約 ${xpText(sug)}`)
      : tr(`${xpText(week)} XP this week, no weekly goal set`, `本週 ${xpText(week)} XP，沒有設定每週目標`),
    hint: sug ? tr(`No goal set. About ${xpText(sug)} XP would suit you.`, `還沒設定目標。大約 ${xpText(sug)} XP 很適合你。`) : tr('No weekly goal set.', '沒有設定每週目標。'),
  }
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
    ? tr(`You are now a ${to.tier}. That is a new rank, earned by the words you have practiced.`, `你現在是「${to.tier}」了。這是新的等級，是你練習單字得來的。`)
    : tr(`You reached level ${to.level}. Nice work.`, `你升到第 ${to.level} 級了，做得好。`)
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
