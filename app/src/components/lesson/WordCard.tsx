// One new-word card: hanzi, reading, English, tone note, normal + slow audio, characters,
// and the dialogue lines where the word is used. Used by the intro-vocab screen and by "Remind me".
import { useMemo } from 'react'
import { playWord, speakTextAsync } from '../../lib/audio'
import type { ClipPlayer } from '../../lib/lesson/clips'
import { toneNote, wordChars, wordLines } from '../../lib/lesson/intro'
import type { LessonFile } from '../../lib/lesson/types'
import { speakableText, type Word } from '../../lib/vocab'
import { Reading } from '../Reading'
import { Hanzi, Mixed } from './steps/common'
import { LESSON_TEACH as T } from '../../lib/l10n/lesson'

export function WordCard({ word, lesson, player, heard, onHear, compact = false }: {
  word: Word
  lesson: LessonFile
  player: ClipPlayer
  /** Shows a check once the word has been played. */
  heard?: boolean
  onHear?: (id: string) => void
  /** Reminder lists: word, reading, English, tone and audio only. */
  compact?: boolean
}) {
  const note = useMemo(() => toneNote(word.pinyin), [word.pinyin])
  const chars = useMemo(() => wordChars(word), [word])
  const lines = useMemo(() => wordLines(lesson, word), [lesson, word])

  const hear = (slow: boolean) => {
    player.stop()
    onHear?.(word.id)
    if (slow) speakTextAsync(speakableText(word), 0.5).catch(() => {})
    else playWord(word).catch(() => {})
  }
  const playLine = (i: number) => {
    const l = lines[i].line
    player.play(l.audio, l.tts ?? l.hanzi).catch(() => {})
  }

  return (
    <div className="gl-word" data-heard={heard ? 'true' : undefined}>
      <div className="gl-word-top">
        <button type="button" className="gl-word-tap gl-hear" onClick={() => hear(false)} aria-label={T.tapToHear(word.hanzi, word.pinyin, word.english)}>
          <Hanzi text={word.hanzi} className="gl-hanzi-lg" />
          <Reading pinyin={word.pinyin} />
          <span className="gl-english"><Mixed text={word.english} /></span>
        </button>
        <div className="gl-word-audio">
          <button type="button" className="gl-mini gl-hear-normal" onClick={() => hear(false)} aria-label={T.playWord(word.hanzi)} title={T.play}>
            <span aria-hidden="true">▶</span>
          </button>
          <button type="button" className="gl-mini gl-hear-slow" onClick={() => hear(true)} aria-label={T.slowly(word.hanzi)}>🐢</button>
          {heard && <span className="gl-heard" role="img" aria-label={T.heard}>✓</span>}
        </div>
      </div>
      {note && <p className="gl-tone">{note}</p>}
      {!compact && chars && (
        <ul className="gl-chars" aria-label={T.chars}>
          {chars.map((c, i) => (
            <li key={i}>
              <Hanzi text={c.ch} className="gl-hanzi-md" />
              {c.pinyin && <Reading pinyin={c.pinyin} />}
              {c.meaning && <span className="gl-english">{c.meaning}</span>}
            </li>
          ))}
        </ul>
      )}
      {!compact && lines.length > 0 && (
        <div className="gl-uses">
          <p className="gl-uses-title">{T.inConversation}</p>
          {lines.map((u, i) => (
            <div key={u.line.id} className="gl-use">
              <button type="button" className="play small" onClick={() => playLine(i)} aria-label={T.playLine(u.line.english)}>▶</button>
              <div className="gl-use-main">
                <span className="gl-use-hanzi" lang="zh-TW">
                  {u.parts.map((p, k) => (p.hit ? <mark key={k}>{p.text}</mark> : <span key={k}>{p.text}</span>))}
                </span>
                <Reading pinyin={u.line.pinyin} />
                <span className="gl-english"><Mixed text={u.line.english} /></span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
