// Teaching screens: intro vocab cards, text blurbs, grammar notes and the dialogue.
// Each renders its own sticky Continue bar; nothing here is graded.
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { playWord } from '../../lib/audio'
import type { ClipPlayer } from '../../lib/lesson/clips'
import type { TeachStep } from '../../lib/lesson/steps'
import type { GrammarExample, GrammarNote, LessonFile } from '../../lib/lesson/types'
import { WORDS_BY_ID } from '../../lib/vocab'
import { Reading } from '../Reading'
import { DialoguePlayer } from './DialoguePlayer'
import { findLine, Hanzi, Mixed } from './steps/common'

/** Renders **bold** and nothing else. */
function Rich({ text }: { text: string }) {
  const parts = text.split(/\*\*(.+?)\*\*/g)
  return <>{parts.map((p, i) => (i % 2 ? <strong key={i}><Mixed text={p} /></strong> : <Fragment key={i}><Mixed text={p} /></Fragment>))}</>
}

/** Sticky bottom bar holding the Continue button. */
function Footer({ children }: { children: ReactNode }) {
  return <div className="gl-footer">{children}</div>
}

function IntroVocab({ step }: { step: Extract<TeachStep, { type: 'intro-vocab' }> }) {
  const words = step.wordIds.map((id) => WORDS_BY_ID.get(id)).filter((w) => !!w)
  return (
    <section className="gl-teach" aria-label="New words">
      <h2 className="gl-teach-title">New words</h2>
      {step.note && <p className="note"><Mixed text={step.note} /></p>}
      <ul className="gl-vocab">
        {words.map((w) => (
          <li key={w.id} className="gl-vocab-card">
            <button type="button" className="play small" onClick={() => playWord(w)} aria-label={`Play ${w.hanzi}`}>▶</button>
            <div className="gl-vocab-main">
              <Hanzi text={w.hanzi} className="gl-hanzi-lg" />
              <Reading pinyin={w.pinyin} />
              <span className="gl-english">{w.english}</span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

function IntroText({ step }: { step: Extract<TeachStep, { type: 'intro-text' }> }) {
  return (
    <section className="gl-teach">
      <h2 className="gl-teach-title"><Mixed text={step.title} /></h2>
      {step.image && <img className="gl-image" src={`${import.meta.env.BASE_URL}${step.image}`} alt="" />}
      {step.body.map((p, i) => <p key={i} className="gl-para"><Rich text={p} /></p>)}
    </section>
  )
}

function ExampleRow({ ex, lesson, player }: { ex: GrammarExample; lesson: LessonFile; player: ClipPlayer }) {
  const line = findLine(lesson, ex.lineRef)
  const audio = ex.audio ?? line?.audio
  const play = () => { player.play(audio, line?.tts ?? ex.hanzi).catch(() => {}) }
  return (
    <li className="gl-example">
      <button type="button" className="play small" onClick={play} aria-label={`Play: ${ex.english}`}>▶</button>
      <div className="gl-example-main">
        <Hanzi text={ex.hanzi} className="gl-hanzi-md" />
        <Reading pinyin={ex.pinyin} />
        <span className="gl-english">{ex.english}</span>
      </div>
    </li>
  )
}

function IntroGrammar({ note, lesson, player }: { note: GrammarNote; lesson: LessonFile; player: ClipPlayer }) {
  useEffect(() => () => player.stop(), [player])
  return (
    <section className="gl-teach" aria-label="Grammar">
      <h2 className="gl-teach-title">
        {note.title.zh && <><Hanzi text={note.title.zh} />{' '}</>}
        <span className="gl-sub">{note.title.en}</span>
      </h2>
      <p className="gl-pattern"><Mixed text={note.pattern} /></p>
      {note.explanation.map((p, i) => <p key={i} className="gl-para"><Rich text={p} /></p>)}
      <ul className="gl-examples">
        {note.examples.map((ex, i) => <ExampleRow key={i} ex={ex} lesson={lesson} player={player} />)}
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

/** The dialogue unlocks Continue after one full play, or after a short wait. */
const DIALOGUE_WAIT_MS = 10_000

function DialogueCard({ id, lesson, player, onContinue }: { id: string; lesson: LessonFile; player: ClipPlayer; onContinue: () => void }) {
  const dialogue = lesson.dialogues.find((d) => d.id === id)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setReady(true), DIALOGUE_WAIT_MS)
    return () => clearTimeout(t)
  }, [])
  if (!dialogue) return <ContinueOnly onContinue={onContinue} />
  return (
    <>
      <DialoguePlayer dialogue={dialogue} lesson={lesson} player={player} onPlayedAll={() => setReady(true)} />
      <Footer>
        <button type="button" className="primary gl-continue" onClick={onContinue} disabled={!ready}>Continue</button>
        {!ready && <p className="note gl-gate">Play the dialogue once to continue.</p>}
      </Footer>
    </>
  )
}

function ContinueOnly({ onContinue }: { onContinue: () => void }) {
  return <Footer><button type="button" className="primary gl-continue" onClick={onContinue}>Continue</button></Footer>
}

export function Teach({ step, lesson, player, onContinue }: {
  step: TeachStep
  lesson: LessonFile
  player: ClipPlayer
  onContinue: () => void
}) {
  const headRef = useRef<HTMLDivElement>(null)
  useEffect(() => { headRef.current?.focus({ preventScroll: true }) }, [])

  // Enter continues, unless a control has focus or the dialogue is still gated.
  useEffect(() => {
    if (step.type === 'dialogue') return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.ctrlKey || e.metaKey || e.altKey) return
      if (e.target instanceof HTMLElement && e.target.closest('button, a, input, dialog')) return
      e.preventDefault()
      onContinue()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [step.type, onContinue])

  let body: ReactNode
  switch (step.type) {
    case 'intro-vocab': body = <IntroVocab step={step} />; break
    case 'intro-text': body = <IntroText step={step} />; break
    case 'intro-grammar': {
      const note = lesson.grammar.find((g) => g.id === step.grammarId)
      body = note ? <IntroGrammar note={note} lesson={lesson} player={player} /> : <p className="note">Grammar note not found.</p>
      break
    }
    case 'dialogue':
      return (
        <div className="gl-teach-wrap" ref={headRef} tabIndex={-1}>
          <DialogueCard id={step.dialogueId} lesson={lesson} player={player} onContinue={onContinue} />
        </div>
      )
  }
  return (
    <div className="gl-teach-wrap" ref={headRef} tabIndex={-1}>
      {body}
      <ContinueOnly onContinue={onContinue} />
    </div>
  )
}
