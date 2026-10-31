/**
 * Study-word characters with no hanzi-writer-data stroke file (and so no
 * public/hanzi/<char>.json). The package has only the standard form of each;
 * we do not fabricate stroke data for the variants. Write exercises skip them
 * (see `skipped` in components/exercises/Write.tsx) and guide-stroke steps must too.
 */
export const NO_STROKE_CHARS: readonly string[] = [
  '嚐', // variant of 嘗 (to taste), which the package has; used in b4-5-19, b5-7-1
  '溼', // variant of 濕 (wet), which the package has; used in b5-2-22
  '遶', // variant of 繞 (to go around), which the package has; used in b5-5-48
]
