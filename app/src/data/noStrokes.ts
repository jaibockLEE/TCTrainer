/**
 * Study-word characters with no stroke file (public/hanzi/<char>.json) in hanzi-writer-data or from AnimCJK's zh-Hant set
 * (app/scripts/vendor-animcjk-strokes.mjs, which added 嚐 and 溼 and assembled 遶 from 繞 and 遠). We do not substitute a
 * different character. Write steps show such a character already filled in (see `fixed` in lib/lesson/writeSelect.ts);
 * Write exercises skip them (see `skipped` in components/exercises/Write.tsx). Empty at the moment.
 */
export const NO_STROKE_CHARS: readonly string[] = []
