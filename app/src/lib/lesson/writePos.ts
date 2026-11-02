// Where the next character write of a write-word step goes. Pure and tiny (the lesson page and resume.ts import it).
// Exports: writePosition.
import type { WriteRep } from './steps.ts'

/**
 * Characters are written in word order within a rep, so the position follows from how many reps each character has
 * (`reps[i]` = finished reps of the step's character i): `rep` full passes are done and `ci` characters of the
 * current pass; the next write is character `ci` of rep `rep` + 1.
 */
export function writePosition(reps: readonly (readonly WriteRep[])[]): { rep: number; ci: number } {
  const n = Math.max(1, reps.length)
  const total = reps.reduce((t, r) => t + r.length, 0)
  return { rep: Math.floor(total / n), ci: total % n }
}
