// Adaptive guided handwriting: a per-character profile that decides when a learner is ready for a blank square.
// The profile lives on the character's mastery row ('c:<char>', field `writing`), so backups carry it and the
// guided-lesson writing step can reuse it (getWritingProfiles / recordWritingAttempt / readiness).
//
// Rules (all pure functions below):
//  - A guided attempt is RELIABLE when it was finished with no stroke demo and <= reliableMax(strokes) stroke mistakes:
//    2, or the character's stroke allowance when larger (lib/strokeAllowance.ts: ceil(strokes / 5), so 3 for 11-15
//    strokes, 4 for 16-20...). Unknown stroke count: 2.
//  - Required reliable guided attempts N, from the stroke count (unknown -> 8):
//      1-4 strokes 3 | 5-8 strokes 5 | 9-12 strokes 7 | 13-16 strokes 10 | 17+ strokes 12
//    then for this learner: mean mistakes over the last 5 guided attempts > 3 -> +2;
//    last 3 guided attempts all perfect (0 mistakes) -> -1; never below 3. Recomputed after every attempt.
//    After a failed blank attempt N is fixed at (reliable guided so far + 2) until the character graduates.
//  - READY for a blank square: reliable >= N and at least 4 of the last 5 guided attempts reliable
//    (all of them when fewer than 5 exist).
//  - Blank attempt: success = <= reliableMax(strokes) mistakes and no demo. Successes on two different days graduate the character
//    ('unguided'). A failure returns it to guided mode without resetting anything (history stays), clears the
//    blank-success days, and sets the override above.
//  - Nothing here ever decreases earned totals (guided, reliable, blind, blindOk only go up).
//
// SRS crediting (see also lib/srs.ts rate()): every completed write of a word's characters rates the writing card
// once per session appearance (the first pass through the word, not each extra rep). Per character, by its stroke
// count (lib/grading.ts gradeWriting): guided <= max(2, allowed) mistakes = Good (never Easy, the guide was on),
// <= max(5, 2 x allowed) = Hard, more or demo = Again; blank <= allowed Good, <= max(2 x allowed, allowed + 1) Hard.
// The word's rating is its worst character. The card's legacy fields are kept consistent:
// tries = FIRST_TRIES once rated, guidedLeft = reliable guided reps still needed over the word's characters.
import { db, today as localDay, type MasteryRecord, type WritingAttempt, type WritingProfile } from './db'
import { notifyMasteryChanged } from './mastery'
import { tr } from './i18n'
import { BASE_RELIABLE_MISTAKES, reliableMaxMistakes } from './strokeAllowance'

export type { WritingAttempt, WritingProfile }

/** The base "reliable" limit; characters with more strokes allow more (reliableMax). */
export const RELIABLE_MAX_MISTAKES = BASE_RELIABLE_MISTAKES
export const MIN_REQUIRED = 3
export const KEEP_ATTEMPTS = 8
export const BLIND_DAYS_TO_GRADUATE = 2
export const UNKNOWN_STROKES = 8
/** Mistakes recorded for an attempt that used the stroke demo (always unreliable). */
export const DEMO_MISTAKES = 6

/** Base requirement by stroke count. */
export function baseRequired(strokes?: number): number {
  const n = strokes && strokes > 0 ? strokes : UNKNOWN_STROKES
  if (n <= 4) return 3
  if (n <= 8) return 5
  if (n <= 12) return 7
  if (n <= 16) return 10
  return 12
}

export function emptyProfile(strokes?: number): WritingProfile {
  return { guided: 0, reliable: 0, attempts: [], blind: 0, blindOk: 0, blindDays: [], requiredReliable: baseRequired(strokes), strokes }
}

const guidedAttempts = (p: WritingProfile) => p.attempts.filter((a) => a.mode === 'guided')
/** Most mistakes for a reliable guided attempt / a blank-square success: 2, or the character's stroke allowance when larger. */
export const reliableMax = (strokes?: number): number => reliableMaxMistakes(strokes)
const isReliable = (a: WritingAttempt, strokes?: number) => a.m <= reliableMax(strokes)

/** N: reliable guided attempts needed before a blank square, for this character and learner. */
export function requiredReliable(p: WritingProfile | undefined, strokes?: number): number {
  if (!p) return baseRequired(strokes)
  if (p.reqOverride !== undefined) return p.reqOverride
  let n = baseRequired(strokes ?? p.strokes)
  const g = guidedAttempts(p)
  const last5 = g.slice(-5)
  if (last5.length && last5.reduce((s, a) => s + a.m, 0) / last5.length > 3) n += 2
  const last3 = g.slice(-3)
  if (last3.length === 3 && last3.every((a) => a.m === 0)) n -= 1
  return Math.max(MIN_REQUIRED, n)
}

/** The character has graduated to unguided: blank-square successes on enough different days. */
export const isUnguided = (p?: WritingProfile): boolean => !!p && p.blindDays.length >= BLIND_DAYS_TO_GRADUATE

/** Ready for a blank square (graduated characters count as ready too). */
export function readyForBlind(p: WritingProfile | undefined, strokes?: number): boolean {
  if (!p) return false
  if (isUnguided(p)) return true
  if (p.reliable < requiredReliable(p, strokes)) return false
  const last5 = guidedAttempts(p).slice(-5)
  const n = strokes ?? p.strokes
  const ok = last5.filter((a) => isReliable(a, n)).length
  return last5.length < 5 ? ok === last5.length : ok >= 4
}

export type WritingMode = 'guided' | 'ready' | 'unguided'
export function writingMode(p: WritingProfile | undefined, strokes?: number): WritingMode {
  if (isUnguided(p)) return 'unguided'
  return readyForBlind(p, strokes) ? 'ready' : 'guided'
}

export interface AttemptInput {
  mode: 'guided' | 'blind'
  mistakes: number
  /** Stroke demo used: the attempt is not reliable / not a success. */
  demo?: boolean
  day: string
  strokes?: number
}
export type AttemptOutcome = 'reliable' | 'unreliable' | 'blind-success' | 'blind-graduated' | 'blind-retry'

/** The profile after one attempt, plus what happened. Pure. */
export function applyAttempt(prev: WritingProfile | undefined, a: AttemptInput): { profile: WritingProfile; outcome: AttemptOutcome } {
  const strokes = a.strokes ?? prev?.strokes
  const p0 = prev ?? emptyProfile(strokes)
  const m = a.demo ? Math.max(a.mistakes, DEMO_MISTAKES) : Math.max(0, Math.round(a.mistakes))
  const good = !a.demo && m <= reliableMax(strokes)
  const p: WritingProfile = {
    ...p0, strokes,
    attempts: [...p0.attempts, { m, d: a.day, mode: a.mode }].slice(-KEEP_ATTEMPTS),
  }
  let outcome: AttemptOutcome
  if (a.mode === 'guided') {
    p.guided = p0.guided + 1
    p.reliable = p0.reliable + (good ? 1 : 0)
    outcome = good ? 'reliable' : 'unreliable'
  } else {
    p.blind = p0.blind + 1
    if (good) {
      p.blindOk = p0.blindOk + 1
      p.blindDays = p0.blindDays.includes(a.day) ? p0.blindDays : [...p0.blindDays, a.day]
      outcome = isUnguided(p) ? 'blind-graduated' : 'blind-success'
    } else {
      // Back to guided, without losing anything earned: only a couple more reliable guided reps.
      p.blindDays = []
      p.reqOverride = p0.reliable + 2
      outcome = 'blind-retry'
    }
  }
  if (isUnguided(p)) delete p.reqOverride
  p.requiredReliable = requiredReliable(p, strokes)
  return { profile: p, outcome }
}

export interface WritingStatus {
  mode: WritingMode
  /** Compact label, e.g. "Guided practice 4 / 7". */
  label: string
  done: number
  needed: number
}

/** The status text for a character. */
export function writingStatus(p: WritingProfile | undefined, strokes?: number): WritingStatus {
  const needed = requiredReliable(p, strokes)
  const done = Math.min(p?.reliable ?? 0, needed)
  const mode = writingMode(p, strokes)
  if (mode === 'unguided') return { mode, needed, done, label: tr('Writes it from memory', '可以憑記憶寫') }
  if (mode === 'ready') {
    const days = p?.blindDays.length ?? 0
    return { mode, needed, done, label: days > 0 ? tr(`Blank-square streak ${days} / ${BLIND_DAYS_TO_GRADUATE}`, `空白格連續 ${days} / ${BLIND_DAYS_TO_GRADUATE} 天`) : tr('Ready for a blank square', '可以在空白格寫了') }
  }
  return { mode, needed, done, label: tr(`Guided practice ${done} / ${needed}`, `描寫練習 ${done} / ${needed}`) }
}

/** Reliable guided reps this character still needs (0 when ready or unguided). */
export function guidedRemaining(p: WritingProfile | undefined, strokes?: number): number {
  if (!p) return 0
  if (writingMode(p, strokes) !== 'guided') return 0
  return Math.max(1, requiredReliable(p, strokes) - p.reliable)
}

// ---- persistence --------------------------------------------------------------------------------

export const charKey = (char: string) => `c:${char}`

/** Writing profiles of the given characters (missing ones are absent from the map). Empty map on failure. */
export async function getWritingProfiles(chars: string[]): Promise<Map<string, WritingProfile>> {
  try {
    const rows = await db.mastery.bulkGet(chars.map(charKey))
    const out = new Map<string, WritingProfile>()
    rows.forEach((r, i) => { if (r?.writing) out.set(chars[i], r.writing) })
    return out
  } catch {
    return new Map()
  }
}

/** Records one finished attempt for a character; best effort (null on failure). */
export async function recordWritingAttempt(
  char: string, input: Omit<AttemptInput, 'day'> & { day?: string }, now = new Date(),
): Promise<{ profile: WritingProfile; outcome: AttemptOutcome } | null> {
  try {
    let out: { profile: WritingProfile; outcome: AttemptOutcome } | null = null
    await db.transaction('rw', db.mastery, async () => {
      const key = charKey(char)
      const prev = await db.mastery.get(key)
      out = applyAttempt(prev?.writing, { ...input, day: input.day ?? localDay(now) })
      const row: MasteryRecord = {
        ...prev, key, kind: 'char', level: prev?.level ?? 0, lastGainDay: prev?.lastGainDay ?? '', passDays: prev?.passDays ?? [],
        writing: out.profile, lastWritten: +now, updatedAt: +now,
      }
      await db.mastery.put(row)
    })
    notifyMasteryChanged()
    return out
  } catch {
    return null
  }
}

/** Sum of reliable guided reps still needed over a word's characters (the card's legacy `guidedLeft`). Best effort, 0 on failure. */
export async function guidedLeftFor(chars: string[]): Promise<number> {
  const profiles = await getWritingProfiles(chars)
  let n = 0
  for (const p of profiles.values()) n += guidedRemaining(p)
  return n
}

/** A damaged or foreign `writing` field from a backup file becomes undefined; a sound one is clamped and trimmed. */
export function cleanWritingProfile(w: unknown): WritingProfile | undefined {
  const r = w as Partial<WritingProfile> | null
  if (!r || typeof r !== 'object') return undefined
  const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : d)
  const attempts = (Array.isArray(r.attempts) ? r.attempts : [])
    .filter((a): a is WritingAttempt => !!a && typeof a.m === 'number' && typeof a.d === 'string' && (a.mode === 'guided' || a.mode === 'blind'))
    .map((a) => ({ m: num(a.m), d: a.d, mode: a.mode }))
    .slice(-KEEP_ATTEMPTS)
  const p: WritingProfile = {
    guided: num(r.guided), reliable: Math.min(num(r.reliable), num(r.guided)), attempts,
    blind: num(r.blind), blindOk: num(r.blindOk),
    blindDays: (Array.isArray(r.blindDays) ? r.blindDays : []).filter((d): d is string => typeof d === 'string').slice(-BLIND_DAYS_TO_GRADUATE),
    requiredReliable: Math.max(MIN_REQUIRED, num(r.requiredReliable, MIN_REQUIRED)),
  }
  if (typeof r.reqOverride === 'number' && Number.isFinite(r.reqOverride)) p.reqOverride = Math.max(MIN_REQUIRED, Math.floor(r.reqOverride))
  if (typeof r.strokes === 'number' && r.strokes > 0) p.strokes = Math.floor(r.strokes)
  return p
}
