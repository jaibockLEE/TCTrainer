// The lines a comprehension question is about, shown above it as speech bubbles (cf. Duolingo Stories): speaker,
// Chinese, a play button per line and "play these lines" (which also runs by itself when the question comes up, with the
// autoplay setting); the asked lines are marked. "Show the whole dialogue" expands
// the full dialogue in place (the step and the run are untouched). Before grading only the Chinese shows (the READING
// RULE in common.tsx: no pinyin, and no English, which would answer English questions); after grading each line's
// reading and English are revealed, as the other steps reveal theirs. "Who said …?": the asked line's speaker is a "?"
// until graded. Line choice: lib/lesson/snippet.ts.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { ClipPlayer } from '../../../lib/lesson/clips'
import type { ExerciseStep } from '../../../lib/lesson/steps'
import type { DialogueLine, LessonFile } from '../../../lib/lesson/types'
import { comprehensionSnippet, type SnippetLine } from '../../../lib/lesson/snippet'
import { LESSON_STEP as T } from '../../../lib/l10n/lesson'
import { useSettings } from '../../../lib/settings'
import { Reading } from '../../Reading'
import { showReading } from './reading'
import { Hanzi } from './common'

type Step = Extract<ExerciseStep, { type: 'comprehension' }>
const lineText = (l: DialogueLine) => l.tts ?? l.hanzi

export function Snippet({ step, lesson, player, graded, autoPlay = false }: {
  step: Step
  lesson: LessonFile
  player: ClipPlayer
  graded: boolean
  /** Host permission to play the lines on mount (StepProps.autoPlay); the "play audio" setting must be on too. */
  autoPlay?: boolean
}) {
  const { autoplay } = useSettings()
  const snip = comprehensionSnippet(lesson, step, graded)
  const [expanded, setExpanded] = useState(false)
  const [active, setActive] = useState<string | null>(null)
  const [playingAll, setPlayingAll] = useState(false)
  const [scrolls, setScrolls] = useState(false)
  const token = useRef(0)
  const listRef = useRef<HTMLOListElement>(null)
  const listId = useId()
  const lines: SnippetLine[] = snip ? (expanded ? snip.all : snip.lines) : []

  useEffect(() => () => { token.current++; player.stop() }, [player])

  // A scrolling list must be reachable by keyboard (tabIndex) - only then, so a short snippet adds no tab stop.
  useLayoutEffect(() => {
    const el = listRef.current
    if (el) setScrolls(el.scrollHeight > el.clientHeight + 1)
  }, [expanded, graded, lines.length])

  // Expanding keeps the asked line in view.
  useEffect(() => {
    if (!expanded) return
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    listRef.current?.querySelector('[data-asked="true"]')?.scrollIntoView?.({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' })
  }, [expanded])

  const stop = useCallback(() => {
    token.current++
    player.stop()
    setActive(null)
    setPlayingAll(false)
  }, [player])

  // "Play these lines": every line in order, the one playing marked (st-snip-active, aria-current).
  const playAll = useCallback((list: readonly DialogueLine[]) => {
    const id = ++token.current
    player.stop()
    setPlayingAll(true)
    player.playSequence(list.map((l) => ({ ref: l.audio, text: lineText(l) })), (i) => { if (id === token.current) setActive(list[i]?.id ?? null) })
      .catch(() => {})
      .then(() => {
        if (id !== token.current) return
        setActive(null)
        setPlayingAll(false)
      })
  }, [player])

  // The question comes up playing its lines once, like every listening step (useClip): when the host allows it
  // (autoPlay: after the first tap) and the "play audio" setting is on. Mount-only; the learner can answer at any time,
  // which stops it (below and in the host), and replay with "Play these lines" or a line's ▶.
  useEffect(() => {
    if (autoPlay && autoplay && !graded && snip) playAll(snip.lines.map((s) => s.line))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Answered: stop at once, so the verdict sound is heard.
  useEffect(() => { if (graded) stop() }, [graded, stop])

  if (!snip) return null
  const reading = showReading(step, graded)

  const playLine = (l: DialogueLine) => {
    const id = ++token.current
    player.stop()
    setPlayingAll(false)
    setActive(l.id)
    const done = () => { if (id === token.current) setActive(null) }
    player.play(l.audio, lineText(l)).then(done, done)
  }

  return (
    <section className="st-snip" aria-label={T.source} data-testid="snippet" data-expanded={expanded ? 'true' : undefined}>
      <div className="st-snip-bar">
        <button type="button" className="secondary st-snip-playall" onClick={playingAll ? stop : () => playAll(lines.map((s) => s.line))} aria-pressed={playingAll}>
          {playingAll ? T.stop : expanded ? T.playWhole : T.playLines}
        </button>
        {!snip.whole && (
          <button type="button" className="secondary st-snip-more" aria-expanded={expanded} aria-controls={listId}
            onClick={() => { stop(); setExpanded((v) => !v) }}>
            {expanded ? T.showLess : T.showWhole}
          </button>
        )}
      </div>
      <ol className="st-snip-lines" id={listId} ref={listRef} tabIndex={scrolls ? 0 : undefined} aria-label={expanded ? T.wholeDialogue : T.source}>
        {lines.flatMap((sl) => {
          const l = sl.line
          const sp = snip.dialogue.speakers[l.speaker]
          const out = []
          if (sl.gapBefore) out.push(<li key={`gap-${l.id}`} className="st-snip-gap"><span aria-hidden="true">⋯</span><span className="sr-only">{T.linesLeftOut}</span></li>)
          out.push(
            <li key={l.id}
              className={`st-snip-line${sl.asked ? ' st-snip-asked' : ''}${active === l.id ? ' st-snip-active' : ''}`}
              data-line-id={l.id} data-asked={sl.asked ? 'true' : 'false'} data-hidden-speaker={sl.hideSpeaker ? 'true' : undefined}
              aria-current={active === l.id ? 'true' : undefined}>
              <span className={`st-snip-avatar${sl.hideSpeaker ? ' st-snip-unknown' : ''}`} aria-hidden="true" lang="zh-TW">
                {sl.hideSpeaker ? '?' : (sp?.name.zh ?? '').slice(0, 1)}
              </span>
              <div className="st-snip-bubble">
                {sl.hideSpeaker
                  ? <span className="st-snip-speaker" data-testid="snippet-hidden-speaker"><span aria-hidden="true">?</span><span className="sr-only">{T.hiddenSpeaker}</span></span>
                  : sp && <span className="st-snip-speaker"><Hanzi text={sp.name.zh} />{sp.name.en !== sp.name.zh && <> <span className="gl-sub" data-content="">{sp.name.en}</span></>}</span>}
                <span className="st-snip-hanzi" lang="zh-TW">{l.hanzi}</span>
                {reading && <Reading pinyin={l.pinyin} />}
                {graded && <span className="st-snip-english" data-content="">{l.english}</span>}
                {sl.asked && <span className="sr-only">{T.askedLine}</span>}
              </div>
              <button type="button" className="st-snip-play" onClick={() => playLine(l)} aria-label={T.playLineN(sl.index + 1)}>
                <span aria-hidden="true">▶</span>
              </button>
            </li>,
          )
          return out
        })}
      </ol>
    </section>
  )
}
