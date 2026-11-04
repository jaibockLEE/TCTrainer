// Deterministic demo data written straight into the app's IndexedDB (the app has already created it). Everything is relative
// to "today", so the pictures look the same whenever the guides are regenerated. No real names or emails anywhere.
const pad = (n) => String(n).padStart(2, '0')
export const dateStr = (offsetDays = 0) => {
  const t = new Date(); t.setDate(t.getDate() + offsetDays)
  return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`
}

/**
 * @param page puppeteer page (app loaded once)
 * @param o { streak: completed days in a row ending yesterday, due: review cards due now, weak: cards the learner often gets wrong, lessons: ['1-1',...] finished }
 */
export async function seedLearner(page, { streak = 0, due = 0, weak = 0, lessons = [] } = {}) {
  await page.evaluate((o) => new Promise((res, rej) => {
    const day = 86400000, now = Date.now()
    const r = indexedDB.open('tctrainer')
    r.onerror = () => rej(r.error)
    r.onsuccess = () => {
      const d = r.result
      const names = ['cards', 'days', 'lessons', 'reviews'].filter((n) => d.objectStoreNames.contains(n))
      const tx = d.transaction(names, 'readwrite')
      const card = (n, due, extra) => ({ id: `b1-1-${n}:recall`, wordId: `b1-1-${n}`, skill: 'recall', introduced: o.dates[3], due: new Date(due), stability: 4, difficulty: 5, elapsed_days: 3, scheduled_days: 3, learning_steps: 0, reps: 3, lapses: 0, state: 2, last_review: new Date(now - 3 * day), ...extra })
      for (let n = 1; n <= o.due; n++) tx.objectStore('cards').put(card(n, now - day))
      for (let n = 0; n < o.weak; n++) tx.objectStore('cards').put(card(20 - n, now + 2 * day, { stability: 0.8, difficulty: 8, lapses: 3, reps: 6 }))
      for (let i = 1; i <= o.streak; i++) {
        tx.objectStore('days').put({ date: o.dates[i], answers: { flashcards: 24, lesson: 12 }, finished: ['flashcards'], rule: 2, complete: true, xp: 70, xpBy: { review: 30, lesson: 40 } })
      }
      for (const lessonId of o.lessons) {
        tx.objectStore('lessons').put({ lessonId, completedAt: new Date(now - day), runs: 1, bestAccuracy: 0.9, lastAccuracy: 0.9, xpTotal: 120, missed: {} })
      }
      tx.oncomplete = () => { d.close(); res() }
      tx.onerror = () => rej(tx.error)
    }
  }), { streak, due, weak, lessons, dates: Array.from({ length: 40 }, (_, i) => dateStr(-i)) })
}
