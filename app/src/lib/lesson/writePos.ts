// Where the next character write of a write-word step goes, and what its boxes show. Pure and tiny (the lesson page
// and resume.ts import it).
// Exports: writePosition, WriteSlot, writeSlots.
import type { WriteRep, WriteStep } from './steps.ts'

/**
 * Characters are written in word order within a rep, so the position follows from how many reps each character has
 * (`reps[i]` = finished reps of the step's character i): `rep` full passes are done and `ci` characters of the
 * current pass; the next write is character `ci` of rep `rep` + 1. Positions, not characters: 謝謝 is two of them.
 */
export function writePosition(reps: readonly (readonly WriteRep[])[]): { rep: number; ci: number } {
  const n = Math.max(1, reps.length)
  const total = reps.reduce((t, r) => t + r.length, 0)
  return { rep: Math.floor(total / n), ci: total % n }
}

/** One box of a write step: the character, and its index in step.chars, or null when it is shown already filled. */
export interface WriteSlot { char: string; write: number | null }

/**
 * The boxes of a write step, the whole word in order: written characters point at their step.chars index; characters
 * without stroke data (`fixed`) are filled in. Falls back to step.chars alone when `form`/`fixed` are missing (runs
 * saved before them) or do not match step.chars.
 */
export function writeSlots(step: Pick<WriteStep, 'chars' | 'form' | 'fixed'>): WriteSlot[] {
  const plain = step.chars.map((char, i): WriteSlot => ({ char, write: i }))
  if (typeof step.form !== 'string' || !Array.isArray(step.fixed) || !step.fixed.length) return plain
  const form = [...step.form]
  const fixed = new Set(step.fixed)
  let k = 0
  const slots = form.map((char, idx): WriteSlot => (fixed.has(idx) ? { char, write: null } : { char, write: k++ }))
  const ok = k === step.chars.length && slots.every((s) => s.write === null || step.chars[s.write] === s.char)
  return ok ? slots : plain
}
