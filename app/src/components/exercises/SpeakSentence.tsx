import { useEffect, useMemo, useRef, useState } from 'react'
import { playSfx } from '../../lib/sfx'
import { getClipPlayer, type ClipPlayer } from '../../lib/lesson/clips'
import { gradeSpeakLine, type SpeakResponse, type Verdict } from '../../lib/lesson/grade'
import type { ExerciseStep } from '../../lib/lesson/steps'
import type { SentenceItem } from '../../lib/sentences'
import { SpeakLine } from '../lesson/steps/SpeakLine'
import { SPEAK_AFTER_SFX_MS, speakAnswer } from '../../lib/lesson/answerAudio'
import type { SentenceMode } from '../../lib/speech/speakMix'
import { ContinueButton } from './common'
import { tr } from '../../lib/i18n'
import { STUDY } from '../../lib/l10n/study'

type Step = Extract<ExerciseStep, { type: 'speak-line' }>

export interface SentenceResult { passed: boolean; /** The hidden text was shown: no XP. */ hinted?: boolean }

/**
 * A full dialogue line in the Speaking exercise. This is the guided lesson's own speak-line step
 * (one recording feeds the tone check and the per-character recognition, self-report when nothing
 * can be measured) in a standalone host: it grades with the lesson's rule (characters AND tones)
 * and reports once; sentences never create or rate flashcards.
 */
export function SpeakSentence({ item, onFinish, onSkip, mode = 'classic' }: {
  item: SentenceItem
  onFinish: (r: SentenceResult) => void
  onSkip: () => void
  /**
   * The kind of question (lib/speech/speakMix.ts practiceSentenceMode): 'repeat' = "Repeat after me" (the line is heard,
   * its text hidden as word blanks until it is said, or shown, which earns no XP); 'read' = "Read this sentence aloud"
   * (hanzi only, pinyin on request, nothing plays by itself); 'classic' = hanzi, pinyin and English, the line plays.
   */
  mode?: SentenceMode
}) {
  const { line, lesson } = item
  const step = useMemo<Step>(() => ({
    id: `speak-line:${item.key}`, phase: 'speak', attempt: 0, type: 'speak-line', lineId: line.id,
    hanzi: line.hanzi, pinyin: line.pinyin, english: line.english, audio: line.audio, tts: line.tts,
    ...(mode === 'repeat' ? { hidden: true as const, ...(line.segs?.length ? { segs: line.segs } : {}) } : {}),
    ...(mode === 'read' ? { read: true as const } : {}),
  }), [item.key, line, mode])
  const [player, setPlayer] = useState<ClipPlayer | null>(null)
  const [verdict, setVerdict] = useState<Verdict | null>(null)

  useEffect(() => {
    const p = getClipPlayer(lesson)
    p.preload(lesson)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPlayer(p)
    return () => p.dispose()
  }, [lesson])

  /** "Show text" on a hidden line: the sentence still counts, but earns no XP. */
  const [hinted, setHinted] = useState(false)
  const answer = (r: unknown, meta?: { hintsUsed: number }) => {
    setHinted((meta?.hintsUsed ?? 0) > 0)
    setVerdict(gradeSpeakLine(step, r as SpeakResponse))
  }
  // The verdict sound, once, as the guided lesson's sheet plays it for this same step: the chime for a pass, the soft
  // "not quite" otherwise. The ref keeps strict mode's second effect run from playing it twice.
  const sounded = useRef<Verdict | null>(null)
  useEffect(() => {
    if (!verdict || sounded.current === verdict) return
    sounded.current = verdict
    playSfx(verdict.correct ? 'correct' : 'wrong')
  }, [verdict])
  // Once graded, say the line again after the verdict sound when it was not a pass (partial or wrong; a pass plays only
  // the right sound: lib/lesson/answerAudio.ts speaksAfter); Next stops it.
  useEffect(() => {
    if (!verdict || !player) return
    const t = setTimeout(() => speakAnswer(step, lesson, player, undefined, undefined, verdict.correct), SPEAK_AFTER_SFX_MS)
    return () => { clearTimeout(t); player.stop() }
  }, [verdict, player, step, lesson])

  return (
    <>
      <div className="card sentence-card">
        {player && <SpeakLine step={step} lesson={lesson} player={player} onAnswer={answer} feedback={verdict} onSkip={onSkip} />}
      </div>
      {verdict && (
        <div className="next-area">
          <p className="next-review" role="status">{verdict.correct
            ? tr('Well done. That counts as a pass.', '做得好，這次算通過。')
            : verdict.partial ? tr('Almost there. This line will come back another day.', '差一點了。這句之後會再出現。') : tr('Not yet. This line will come back another day.', '還不行。這句之後會再出現。')}</p>
          <ContinueButton onClick={() => onFinish({ passed: verdict.correct, ...(hinted ? { hinted: true } : {}) })} label={STUDY.next} />
        </div>
      )}
    </>
  )
}
