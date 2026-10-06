/** Messages from the service worker (src/sw.ts) to the page. */
export type SwMessage =
  | { type: 'progress'; done: number; total: number; update: boolean }
  | { type: 'installed'; update: boolean }
  | { type: 'failed'; update: boolean; error: string }
