/**
 * Study-word characters with no stroke file (public/hanzi/<char>.json) in hanzi-writer-data or in the AnimCJK
 * zh-Hant set (app/scripts/vendor-animcjk-strokes.mjs, which added 嚐 and 溼). We do not fabricate stroke data or
 * substitute a different character. Write steps show such a character already filled in (see `fixed` in
 * lib/lesson/writeSelect.ts); Write exercises skip them (see `skipped` in components/exercises/Write.tsx).
 */
export const NO_STROKE_CHARS: readonly string[] = [
  '遶', // variant of 繞 (to go around); AnimCJK has it only in a Japanese form (two-dot 辶); used in b5-5-48
]
