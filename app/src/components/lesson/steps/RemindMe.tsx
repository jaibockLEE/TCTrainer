// "Remind me": reveals the word's intro card inline. Free of hearts; counts as a hint (0 XP, not first try).
import { useState } from 'react'
import type { ClipPlayer } from '../../../lib/lesson/clips'
import type { LessonFile } from '../../../lib/lesson/types'
import { WORDS_BY_ID } from '../../../lib/vocab'
import { WordCard } from '../WordCard'
import { LESSON_STEP as T } from '../../../lib/l10n/lesson'

export function useRemind() {
  const [used, setUsed] = useState(false)
  return { used, hintsUsed: used ? 1 : 0, open: () => setUsed(true) }
}

export function RemindMe({ remind, wordIds, lesson, player, graded }: {
  remind: ReturnType<typeof useRemind>
  wordIds: (string | undefined)[]
  lesson: LessonFile
  player: ClipPlayer
  graded: boolean
}) {
  const words = [...new Set(wordIds)].flatMap((id) => {
    const w = id ? WORDS_BY_ID.get(id) : undefined
    return w ? [w] : []
  })
  if (!words.length) return null
  return (
    <div className="st-remind">
      {!remind.used && !graded && (
        <button type="button" className="secondary st-hint-btn st-remind-btn" onClick={remind.open}>
          {T.remind} <span className="st-remind-sub">{T.remindSub}</span>
        </button>
      )}
      {remind.used && (
        <div className="st-remind-cards" role="note" aria-label={T.reminder}>
          {words.map((w) => <WordCard key={w.id} word={w} lesson={lesson} player={player} compact={words.length > 1} />)}
        </div>
      )}
    </div>
  )
}
