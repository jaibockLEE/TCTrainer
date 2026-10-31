// Teaching screens: intro vocab cards, text blurbs, grammar notes and the dialogue.
// Each renders its own sticky Continue bar; nothing here is graded.
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { ClipPlayer } from '../../lib/lesson/clips'
import type { TeachStep } from '../../lib/lesson/steps'
import type { GrammarExample, GrammarNote, LessonFile } from '../../lib/lesson/types'
import { groupExamples } from '../../lib/lesson/exchanges'
import { highlightExample, noteHighlighter, splitSpans } from '../../lib/lesson/highlight'
import { WORDS_BY_ID } from '../../lib/vocab'
import { DialoguePlayer } from './DialoguePlayer'
import { MarkedReading } from './MarkedReading'
import { WordCard } from './WordCard'
import { findLine, Hanzi, Mixed } from './steps/common'
import './grammar.css'

/** Renders **bold** and nothing else. */
function Rich({ text }: { text: string }) {
  const parts = text.split(/\*\*(.+?)\*\*/g)
  return <>{parts.map((p, i) => (i % 2 ? <strong key={i}><Mixed text={p} /></strong> : <Fragment key={i}><Mixed text={p} /></Fragment>))}</>
}

/** Sticky bottom bar holding the Continue button. */
function Footer({ children }: { children: ReactNode }) {
  return <div className="gl-footer">{children}</div>
}

/** Continue unlocks once every word was played, or after this long (no speakers, muted phone, ...). */
const VOCAB_WAIT_MS = 15_000

function IntroVocab({ step, lesson, player, onGate }: {
  step: Extract<TeachStep, { type: 'intro-vocab' }>
  lesson: LessonFile
  player: ClipPlayer
  /** Reports whether Continue may be used yet. */
  onGate: (locked: boolean, heard: number, total: number) => void
}) {
  const words = step.wordIds.map((id) => WORDS_BY_ID.get(id)).filter((w) => !!w)
  const [heard, setHeard] = useState<ReadonlySet<string>>(new Set())
  const [timedOut, setTimedOut] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setTimedOut(true), VOCAB_WAIT_MS)
    return () => { clearTimeout(t); player.stop() }
  }, [player])
  const hear = useCallback((id: string) => setHeard((prev) => (prev.has(id) ? prev : new Set(prev).add(id))), [])
  const done = words.every((w) => heard.has(w.id))
  useEffect(() => { onGate(!(done || timedOut), heard.size, words.length) }, [done, timedOut, heard.size, words.length, onGate])

  const n = words.length
  const source = lesson.dialogues.length ? 'from the conversation you just heard' : 'for this lesson'
  return (
    <section className="gl-teach" aria-label="New words">
      <h2 className="gl-teach-title">New {n === 1 ? 'word' : 'words'}</h2>
      <p className="gl-lead">
        {n === 1 ? 'Here is 1 new word' : `Here are ${n} new words`} {source}. Tap {n === 1 ? 'it' : 'each one'} to hear it, then try saying it aloud.
      </p>
      {step.note && <p className="note"><Mixed text={step.note} /></p>}
      <ul className="gl-vocab">
        {words.map((w) => (
          <li key={w.id} className="gl-vocab-card">
            <WordCard word={w} lesson={lesson} player={player} heard={heard.has(w.id)} onHear={hear} />
          </li>
        ))}
      </ul>
    </section>
  )
}

function IntroText({ step, hasDialogue }: { step: Extract<TeachStep, { type: 'intro-text' }>; hasDialogue: boolean }) {
  return (
    <section className="gl-teach">
      <h2 className="gl-teach-title"><Mixed text={step.title} /></h2>
      {step.image && <img className="gl-image" src={`${import.meta.env.BASE_URL}${step.image}`} alt="" />}
      {step.body.map((p, i) => <p key={i} className="gl-para"><Rich text={p} /></p>)}
      {hasDialogue && <p className="note gl-next">Next you will hear the whole conversation. Then you will learn its words.</p>}
    </section>
  )
}

/** Hanzi / reading / English of one example, the note's grammar term in bold in both hanzi and reading. */
function ExampleText({ ex, terms, keep }: { ex: GrammarExample; terms: readonly string[]; keep: ReadonlySet<string> | undefined }) {
  const hl = highlightExample(ex, terms, keep)
  return (
    <>
      {hl.spans.length
        ? (
            <span className="st-hanzi gl-hanzi-md" lang="zh-TW">
              {splitSpans(ex.hanzi, hl.spans).map((p, i) => (p.strong ? <strong key={i} className="gl-term">{p.text}</strong> : <Fragment key={i}>{p.text}</Fragment>))}
            </span>
          )
        : <Hanzi text={ex.hanzi} className="gl-hanzi-md" />}
      <MarkedReading pinyin={ex.pinyin} marked={hl.syllables} />
      <span className="gl-english">{ex.english}</span>
    </>
  )
}

function usePlay(ex: GrammarExample, lesson: LessonFile, player: ClipPlayer) {
  const line = findLine(lesson, ex.lineRef)
  const audio = ex.audio ?? line?.audio
  return () => { player.play(audio, line?.tts ?? ex.hanzi).catch(() => {}) }
}

type Highlighter = ReturnType<typeof noteHighlighter>

function ExampleRow({ ex, lesson, player, hl }: { ex: GrammarExample; lesson: LessonFile; player: ClipPlayer; hl: Highlighter }) {
  const play = usePlay(ex, lesson, player)
  return (
    <li className="gl-example">
      <button type="button" className="play small" onClick={play} aria-label={`Play: ${ex.english}`}>▶</button>
      <div className="gl-example-main">
        <ExampleText ex={ex} terms={hl.terms} keep={hl.keep} />
      </div>
    </li>
  )
}

/** One speaker's turn of a call/response: A on the left, B on the right, each with its own play button. */
function TurnRow({ ex, lesson, player, hl }: { ex: GrammarExample; lesson: LessonFile; player: ClipPlayer; hl: Highlighter }) {
  const play = usePlay(ex, lesson, player)
  const who = ex.turn ?? 'A'
  return (
    <div className={`gl-turn gl-turn-${who === 'B' ? 'b' : 'a'}`}>
      <span className="gl-turn-side">
        <span className="gl-who"><span aria-hidden="true">{who}</span><span className="gl-sr">Speaker {who}: </span></span>
        <button type="button" className="play small" onClick={play} aria-label={`Play ${who}: ${ex.english}`}>▶</button>
      </span>
      <div className="gl-turn-main">
        <ExampleText ex={ex} terms={hl.terms} keep={hl.keep} />
      </div>
    </div>
  )
}

function IntroGrammar({ note, lesson, player }: { note: GrammarNote; lesson: LessonFile; player: ClipPlayer }) {
  useEffect(() => () => player.stop(), [player])
  const hl = useMemo(() => noteHighlighter(note), [note])
  return (
    <section className="gl-teach" aria-label="Grammar">
      <h2 className="gl-teach-title">
        {note.title.zh && <><Hanzi text={note.title.zh} />{' '}</>}
        <span className="gl-sub">{note.title.en}</span>
      </h2>
      <p className="gl-pattern"><Mixed text={note.pattern} /></p>
      {note.explanation.map((p, i) => <p key={i} className="gl-para"><Rich text={p} /></p>)}
      <ul className="gl-examples">
        {groupExamples(note.examples).map((it, i) => it.kind === 'one'
          ? <ExampleRow key={i} ex={it.ex} lesson={lesson} player={player} hl={hl} />
          : (
              <li key={i} className="gl-exchange">
                <div className="gl-chat" role="group" aria-label="Example dialogue">
                  {it.exs.map((ex, k) => <TurnRow key={k} ex={ex} lesson={lesson} player={player} hl={hl} />)}
                </div>
              </li>
            ))}
      </ul>
      {note.watchOut && (
        <div className="gl-watch" role="note">
          <strong><span aria-hidden="true">⚠ </span>Watch out</strong>
          <p><Rich text={note.watchOut} /></p>
        </div>
      )}
    </section>
  )
}

/** The first dialogue pass unlocks Continue after one full play, or after a short wait. */
const DIALOGUE_WAIT_MS = 10_000

function DialogueCard({ id, again, lesson, player, onContinue }: { id: string; again: boolean; lesson: LessonFile; player: ClipPlayer; onContinue: () => void }) {
  const dialogue = lesson.dialogues.find((d) => d.id === id)
  const [ready, setReady] = useState(again)
  useEffect(() => {
    if (again) return
    const t = setTimeout(() => setReady(true), DIALOGUE_WAIT_MS)
    return () => clearTimeout(t)
  }, [again])
  const played = useCallback(() => setReady(true), [])
  if (!dialogue) return <ContinueOnly onContinue={onContinue} />
  return (
    <>
      <DialoguePlayer dialogue={dialogue} lesson={lesson} player={player} onPlayedAll={played} again={again} />
      <Footer>
        <button type="button" className="primary gl-continue" onClick={onContinue} disabled={!ready}>Continue</button>
        {!ready && <p className="note gl-gate">Play the whole conversation once to continue.</p>}
      </Footer>
    </>
  )
}

function ContinueOnly({ onContinue, locked = false, hint }: { onContinue: () => void; locked?: boolean; hint?: string }) {
  return (
    <Footer>
      <button type="button" className="primary gl-continue" onClick={onContinue} disabled={locked}>Continue</button>
      {locked && hint && <p className="note gl-gate">{hint}</p>}
    </Footer>
  )
}

export function Teach({ step, lesson, player, onContinue }: {
  step: TeachStep
  lesson: LessonFile
  player: ClipPlayer
  onContinue: () => void
}) {
  const headRef = useRef<HTMLDivElement>(null)
  useEffect(() => { headRef.current?.focus({ preventScroll: true }) }, [])
  const [gate, setGate] = useState({ locked: step.type === 'intro-vocab', heard: 0, total: 0 })
  const onGate = useCallback((locked: boolean, heard: number, total: number) => {
    setGate((g) => (g.locked === locked && g.heard === heard && g.total === total ? g : { locked, heard, total }))
  }, [])
  const locked = step.type === 'intro-vocab' && gate.locked

  // Enter continues, unless a control has focus or the dialogue is still gated.
  useEffect(() => {
    if (step.type === 'dialogue') return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.ctrlKey || e.metaKey || e.altKey || locked) return
      if (e.target instanceof HTMLElement && e.target.closest('button, a, input, dialog')) return
      e.preventDefault()
      onContinue()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [step.type, onContinue, locked])

  let body: ReactNode
  switch (step.type) {
    case 'intro-vocab': body = <IntroVocab step={step} lesson={lesson} player={player} onGate={onGate} />; break
    case 'intro-text': body = <IntroText step={step} hasDialogue={lesson.dialogues.length > 0} />; break
    case 'intro-grammar': {
      const note = lesson.grammar.find((g) => g.id === step.grammarId)
      body = note ? <IntroGrammar note={note} lesson={lesson} player={player} /> : <p className="note">Grammar note not found.</p>
      break
    }
    case 'dialogue':
      return (
        <div className="gl-teach-wrap" ref={headRef} tabIndex={-1}>
          <DialogueCard id={step.dialogueId} again={!!step.again} lesson={lesson} player={player} onContinue={onContinue} />
        </div>
      )
  }
  return (
    <div className="gl-teach-wrap" ref={headRef} tabIndex={-1}>
      {body}
      <ContinueOnly onContinue={onContinue} locked={locked} hint={`Tap each word to hear it to continue (${gate.heard} of ${gate.total}).`} />
    </div>
  )
}
