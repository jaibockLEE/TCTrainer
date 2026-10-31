// match-pairs: tap one item from each column to pair them. Wrong pairings are counted, not blocked.
// Commits once, when every pair is matched: { mistakes, matched }. Grading (<= 2 mistakes) is the host's.
import { useMemo, type CSSProperties, useRef, useState } from 'react'
import { speakMatchedWord } from '../../../lib/lesson/answerAudio'
import { hashSeed, mulberry32, shuffle } from '../../../lib/lesson/rng'
import type { ExerciseStep } from '../../../lib/lesson/steps'
import { Reading } from '../../Reading'
import { RemindMe, useRemind } from './RemindMe'
import { Hanzi, Mixed, Prompt, useStopwatch, usePromptFocus, type StepProps } from './common'

type Step = Extract<ExerciseStep, { type: 'match-pairs' }>
type Side = 'left' | 'right'

export function MatchPairs({ step, lesson, player, onAnswer, feedback }: StepProps<Step>) {
  const elapsed = useStopwatch()
  const remind = useRemind()
  const focusRef = usePromptFocus()
  const graded = feedback !== null
  // Right column in a stable shuffled order, different from the left.
  const rights = useMemo(() => shuffle(mulberry32(hashSeed(step.id, step.attempt)), step.pairs), [step.id, step.attempt, step.pairs])
  const [matched, setMatched] = useState<ReadonlySet<string>>(new Set())
  const [mistakes, setMistakes] = useState(0)
  const [sel, setSel] = useState<{ side: Side; id: string } | null>(null)
  const [flash, setFlash] = useState<{ left: string; right: string } | null>(null)
  const [status, setStatus] = useState('')
  const flashTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const done = useRef(false)

  const tap = (side: Side, id: string) => {
    if (graded || done.current || matched.has(id)) return
    if (!sel || sel.side === side) { // first pick, or switching within a column
      setSel(sel && sel.side === side && sel.id === id ? null : { side, id })
      return
    }
    const leftId = side === 'left' ? id : sel.id
    const rightId = side === 'right' ? id : sel.id
    setSel(null)
    if (leftId === rightId) {
      const next = new Set(matched).add(leftId)
      setMatched(next)
      speakMatchedWord(leftId)
      setStatus(`Matched. ${next.size} of ${step.pairs.length}.`)
      if (next.size === step.pairs.length) {
        done.current = true
        onAnswer({ mistakes, matched: next.size }, { ms: elapsed(), hintsUsed: remind.hintsUsed })
      }
    } else {
      const m = mistakes + 1
      setMistakes(m)
      setStatus(`Not a match. ${m} ${m === 1 ? 'mistake' : 'mistakes'}.`)
      setFlash({ left: leftId, right: rightId })
      clearTimeout(flashTimer.current)
      flashTimer.current = setTimeout(() => setFlash(null), 600)
    }
  }

  const cls = (side: Side, id: string) =>
    matched.has(id) ? 'st-right' : flash && flash[side] === id ? 'st-wrong' : ''

  return (
    <div className="st">
      <Prompt focusRef={focusRef}>Tap a Chinese word, then tap its {step.rightKind === 'pinyin' ? 'pronunciation' : 'English meaning'}</Prompt>
      <div className="st-pairs" style={{ '--pair-rows': step.pairs.length } as CSSProperties}>
        <div className="st-pair-col" role="group" aria-label="Characters">
          {step.pairs.map((p) => (
            <button key={p.id} type="button" className={`st-pair ${cls('left', p.id)}`} lang="zh-TW"
              aria-pressed={sel?.side === 'left' && sel.id === p.id}
              disabled={graded || matched.has(p.id)} onClick={() => tap('left', p.id)}>
              <Hanzi text={p.left} />
            </button>
          ))}
        </div>
        <div className="st-pair-col" role="group" aria-label={step.rightKind === 'pinyin' ? 'Pronunciations' : 'Meanings'}>
          {rights.map((p) => (
            <button key={p.id} type="button" className={`st-pair ${cls('right', p.id)}`}
              aria-pressed={sel?.side === 'right' && sel.id === p.id}
              disabled={graded || matched.has(p.id)} onClick={() => tap('right', p.id)}>
              {step.rightKind === 'pinyin' ? <Reading pinyin={p.right} /> : <Mixed text={p.right} />}
            </button>
          ))}
        </div>
      </div>
      <RemindMe remind={remind} wordIds={step.pairs.map((p) => p.id)} lesson={lesson} player={player} graded={graded} />
      <p className="st-mistakes" aria-hidden="true">{mistakes > 0 ? `Mistakes: ${mistakes}` : ' '}</p>
      <p className="sr-only" role="status" aria-live="polite" style={SR_ONLY}>{status}</p>
    </div>
  )
}

const SR_ONLY = { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' } as const
