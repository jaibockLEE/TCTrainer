// Dialogue teaching card: speech bubbles with line-by-line highlighted playback.
// Play all / stop, per-line replay and slow, tap a line to reveal its pinyin and English.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ClipPlayer } from '../../lib/lesson/clips'
import type { Dialogue, DialogueLine, LessonFile } from '../../lib/lesson/types'
import { Reading } from '../Reading'
import { Hanzi, Mixed } from './steps/common'

const SLOW = { rate: 0.6 }
const lineText = (l: DialogueLine) => l.tts ?? l.hanzi

export function DialoguePlayer({ dialogue, lesson, player, onPlayedAll, again = false }: {
  dialogue: Dialogue
  lesson: LessonFile
  player: ClipPlayer
  /** Called when "Play all" ran to the end. */
  onPlayedAll: () => void
  /** Second listen-through (before speaking): English starts hidden, tap a line to reveal it. */
  again?: boolean
}) {
  const [active, setActive] = useState<string | null>(null)
  const [playingAll, setPlayingAll] = useState(false)
  const [showPinyin, setShowPinyin] = useState(true)
  const [showEnglish, setShowEnglish] = useState(!again)
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(new Set())
  const token = useRef(0)
  const lineEls = useRef(new Map<string, HTMLLIElement>())
  const hasClips = dialogue.lines.some((l) => l.audio) && !!lesson.audio

  useEffect(() => () => { token.current++; player.stop() }, [player])

  useEffect(() => {
    if (!active) return
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    lineEls.current.get(active)?.scrollIntoView?.({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' })
  }, [active])

  const stop = useCallback(() => {
    token.current++
    player.stop()
    setActive(null)
    setPlayingAll(false)
  }, [player])

  const playAll = useCallback(() => {
    const id = ++token.current
    player.stop()
    setPlayingAll(true)
    const items = dialogue.lines.map((l) => ({ ref: l.audio, text: lineText(l) }))
    player.playSequence(items, (i) => { if (id === token.current) setActive(dialogue.lines[i]?.id ?? null) })
      .catch(() => {})
      .then(() => {
        if (id !== token.current) return
        setActive(null)
        setPlayingAll(false)
        onPlayedAll()
      })
  }, [player, dialogue, onPlayedAll])

  const playLine = (l: DialogueLine, slow: boolean) => {
    const id = ++token.current
    player.stop()
    setPlayingAll(false)
    setActive(l.id)
    const done = () => { if (id === token.current) setActive(null) }
    player.play(l.audio, lineText(l), slow ? SLOW : undefined).then(done, done)
  }

  const toggle = (id: string) => setRevealed((prev) => {
    const next = new Set(prev)
    if (!next.delete(id)) next.add(id)
    return next
  })

  return (
    <section className="gl-dialogue" aria-label={dialogue.title?.en ?? 'Dialogue'}>
      {dialogue.title && (
        <h2 className="gl-teach-title"><Hanzi text={dialogue.title.zh} /> <span className="gl-sub">{dialogue.title.en}</span></h2>
      )}
      <p className="gl-lead">
        {again
          ? 'Listen to the conversation once more. Next you will say a few of these lines yourself.'
          : 'Listen to the whole conversation first. Do not worry if you do not understand every word: the English is under each line, and you will learn the new words next.'}
      </p>
      {dialogue.setting && <p className="note gl-setting"><Mixed text={dialogue.setting} /></p>}
      <div className="gl-dialogue-bar">
        <button type="button" className="primary gl-playall" onClick={playingAll ? stop : playAll} aria-pressed={playingAll}>
          {playingAll ? '■ Stop' : '▶ Play all'}
        </button>
        <button type="button" className="secondary" aria-pressed={showPinyin} onClick={() => setShowPinyin((v) => !v)}>Pinyin</button>
        <button type="button" className="secondary" aria-pressed={showEnglish} onClick={() => setShowEnglish((v) => !v)}>English</button>
        {!hasClips && <span className="gl-badge" title="No recording for this dialogue">Computer voice</span>}
      </div>
      <ol className="gl-lines">
        {dialogue.lines.map((l) => {
          const sp = dialogue.speakers[l.speaker]
          const open = revealed.has(l.id)
          const py = showPinyin || open
          const en = showEnglish || open
          return (
            <li
              key={l.id}
              ref={(el) => { if (el) lineEls.current.set(l.id, el); else lineEls.current.delete(l.id) }}
              className={`gl-line gl-${sp?.side ?? 'left'}${active === l.id ? ' gl-active' : ''}`}
              aria-current={active === l.id ? 'true' : undefined}
            >
              {sp && (
                <span className="gl-speaker">
                  <Hanzi text={sp.name.zh} /> <span className="gl-sub">{sp.name.en}</span>
                </span>
              )}
              <div className="gl-bubble">
                <button type="button" className="gl-line-text" aria-expanded={open} onClick={() => toggle(l.id)}>
                  <span className="gl-hanzi" lang="zh-TW">{l.hanzi}</span>
                  {py && <Reading pinyin={l.pinyin} />}
                  {en && <span className="gl-english">{l.english}</span>}
                </button>
                <span className="gl-line-actions">
                  <button type="button" className="gl-mini" onClick={() => playLine(l, false)} aria-label={`Play line: ${l.english}`}>🔊</button>
                  <button type="button" className="gl-mini" onClick={() => playLine(l, true)} aria-label="Play this line slowly">🐢</button>
                </span>
              </div>
            </li>
          )
        })}
      </ol>
      <p className="note">{again ? 'Tap a line to see its English.' : 'Use 🔊 to replay a line and 🐢 to hear it slowly.'}</p>
    </section>
  )
}
