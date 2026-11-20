import type HanziWriter from 'hanzi-writer'
import { useEffect, useRef, useState } from 'react'
import { Rating, type Grade } from 'ts-fsrs'
import { playWord } from '../../lib/audio'
import { worstWritingGrade } from '../../lib/grading'
import { DEMO_MISTAKES, getWritingProfiles, recordWritingAttempt, writingMode, writingStatus, type AttemptOutcome, type WritingProfile } from '../../lib/writing'
import { writtenForm } from '../../lib/vocab'
import { recordStandaloneCharEvidence } from '../../lib/writeEvidence'
import { Reading } from '../Reading'
import { createWriter, loadStrokes, writerSize } from './hanziWriter'
import { strokeLeniency } from '../../lib/strokeAllowance'
import { hiddenCharLabel, mistakesText, perCharMistakes, revealChar, type WriteView } from './writeReveal'
import { useSettings } from '../../lib/settings'
import { AnswerButtons, NextButton, useVerdictSound, WordAnswer, type ExerciseProps } from './common'
import { tr } from '../../lib/i18n'
import { STUDY } from '../../lib/l10n/study'

type Info = Record<string, { profile?: WritingProfile; strokes?: number }>
type Mode = 'guided' | 'blank'
interface CharResult { char: string; mistakes: number; helped: boolean; mode: Mode; rep: number }

/**
 * Pinyin + English → write the characters stroke by stroke.
 * Each character follows its own profile (lib/writing.ts): the guide outline stays on until the learner
 * has traced it reliably enough (more for dense characters), then it is written in a blank square.
 * Guided writing counts for due words too: the card is rated once per visit from the first pass
 * (lib/grading.ts gradeWriting per character with its stroke count, the worst one decides); extra passes only build the profile.
 * A pass is the WHOLE word in order (character 1, character 2, ...); "Write it again" starts another whole-word pass.
 * Only "Show me the strokes", pressed by the learner, counts as help (`helpedNow`); nothing plays automatically.
 */
export function Write({ card, word, onGrade }: ExerciseProps) {
  const chars = [...writtenForm(word)].filter((c) => /[㐀-鿿]/.test(c))
  const [info, setInfo] = useState<Info | null>(null)
  /** Guide or blank per character for the current pass, fixed when the pass starts (or when the learner chooses). */
  const [modes, setModes] = useState<Record<string, Mode>>({})
  const [chosen, setChosen] = useState<Record<string, boolean>>({})
  const [rep, setRep] = useState(0)
  const [results, setResults] = useState<CharResult[]>([])
  const [outcomes, setOutcomes] = useState<Record<string, AttemptOutcome>>({})
  const [index, setIndex] = useState(0)
  /** Characters with no stroke data (or not downloaded while offline); shown but not graded. */
  const [skipped, setSkipped] = useState<string[]>([])
  const box = useRef<HTMLDivElement>(null)
  const writer = useRef<HanziWriter | null>(null)
  const helpedNow = useRef(false)
  const leniency = useRef(1)
  const finishRef = useRef<(total: number) => void>(() => {})
  const done = index >= chars.length
  const char = chars[index]
  const mode: Mode = modes[char] ?? 'guided'
  const tracing = mode === 'guided'
  const loaded = info !== null

  const modesFor = (inf: Info): Record<string, Mode> =>
    Object.fromEntries(chars.map((c) => [c, writingMode(inf[c]?.profile, inf[c]?.strokes) === 'guided' ? 'guided' : 'blank']))

  // Load each character's profile and stroke count once per word.
  useEffect(() => {
    let live = true
    ;(async () => {
      const profiles = await getWritingProfiles(chars)
      const inf: Info = {}
      await Promise.all(chars.map(async (c) => {
        let strokes: number | undefined
        try { strokes = (await loadStrokes(c)).strokes.length } catch { /* skipped later */ }
        inf[c] = { profile: profiles.get(c), strokes }
      }))
      if (!live) return
      setInfo(inf)
      setModes(modesFor(inf))
    })()
    return () => { live = false }
    // chars is derived from word.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [word.id])

  finishRef.current = (total: number) => {
    const demo = helpedNow.current
    const mistakes = demo ? Math.max(total, DEMO_MISTAKES) : total
    const strokes = info?.[char]?.strokes
    const done = char
    setResults((r) => [...r, { char: done, mistakes, helped: demo, mode, rep }])
    const saved = recordWritingAttempt(done, { mode: tracing ? 'guided' : 'blind', mistakes, demo, strokes })
    // Character mastery from the first pass only (like the rating); best effort, never throws.
    if (rep === 0) void recordStandaloneCharEvidence(done, { mistakes, demo, strokes })
    helpedNow.current = false
    // Update the shown profile only as the next character appears, so this character's status doesn't flip mid-write.
    setTimeout(async () => {
      const res = await saved
      if (res) {
        setInfo((i) => ({ ...i, [done]: { ...i?.[done], profile: res.profile } }))
        setOutcomes((o) => ({ ...o, [done]: res.outcome }))
      }
      setIndex((i) => i + 1)
    }, 600)
  }

  // One Hanzi Writer per character; each completed quiz moves to the next.
  useEffect(() => {
    if (done || !loaded || !box.current) return
    if (skipped.includes(char)) { setIndex((i) => i + 1); return }
    const el = box.current
    const size = writerSize(el)
    // Lenient stroke checking on a finger or a small box (lib/strokeAllowance.ts).
    leniency.current = strokeLeniency(typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches, size, undefined, info?.[char]?.strokes)
    el.innerHTML = ''
    helpedNow.current = false
    const w = createWriter(el, char, {
      size,
      outline: tracing,
      onMissing: (c) => {
        setSkipped((s) => (s.includes(c) ? s : [...s, c]))
        setTimeout(() => setIndex((i) => i + 1), 0)
      },
    })
    writer.current = w
    w.quiz({ leniency: leniency.current, showHintAfterMisses: 3, onComplete: ({ totalMistakes }) => finishRef.current(totalMistakes) })
    return () => { w.cancelQuiz(); el.innerHTML = '' }
    // Re-run only when the character, its mode or the pass changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, done, tracing, word.id, loaded, rep])

  const showMe = () => {
    const w = writer.current
    if (!w) return
    helpedNow.current = true
    w.cancelQuiz()
    w.animateCharacter({
      onComplete: () => {
        w.hideCharacter()
        w.quiz({ leniency: leniency.current, showHintAfterMisses: 3, onComplete: ({ totalMistakes }) => finishRef.current(totalMistakes) })
      },
    })
  }

  const choose = (m: Mode) => {
    setModes((x) => ({ ...x, [char]: m }))
    setChosen((x) => ({ ...x, [char]: true }))
  }

  const another = () => {
    if (!info) return
    setModes(modesFor(info))
    setChosen({})
    setOutcomes({})
    setRep((r) => r + 1)
    setIndex(0)
  }

  // The rating comes from the first pass only: one rating per visit, and the worst character decides.
  const first = results.filter((r) => r.rep === 0)
  // Each character is judged by its own stroke count (more strokes allow more mistakes).
  const grade: Grade | undefined = worstWritingGrade(first.map((r) => ({
    checked: 1, mistakes: r.mistakes, usedDemo: r.helped, tracing: r.mode === 'guided', strokes: info?.[r.char]?.strokes,
  })))
  useVerdictSound(done ? grade : undefined)
  const mistakes = first.reduce((n, r) => n + r.mistakes, 0)
  const anyHelped = first.some((r) => r.helped)
  const perChar = perCharMistakes(results)

  // Once the word is written, say it (after the verdict chime), like every other exercise.
  const { autoplay } = useSettings()
  const saidFor = useRef(-1)
  useEffect(() => {
    if (!done || saidFor.current === rep) return
    saidFor.current = rep
    if (!autoplay) return
    const t = setTimeout(() => { playWord(word)?.catch?.(() => {}) }, 450)
    return () => clearTimeout(t)
  }, [done, rep, autoplay, word])

  const reason = (c: string): string => {
    if (modes[c] === 'guided') return chosen[c] ? tr('You chose the guide. That is always a good way to practice.', '你選了描字格。這一直都是很好的練習方式。') : tr('The guide is on while this character settles in.', '在你熟悉這個字之前，會先顯示描字的筆畫。')
    if (chosen[c]) return tr('You chose a blank square.', '你選了空白格。')
    return writingMode(info?.[c]?.profile, info?.[c]?.strokes) === 'unguided'
      ? tr('Blank square: you have written this one from memory before.', '空白格：你之前已經憑記憶寫過這個字了。')
      : tr('Blank square: you have traced this one steadily.', '空白格：你已經穩定地描寫過這個字了。')
  }

  const view: WriteView = { chars, modes, index, done }
  const canGoBlank =loaded && !done && writingMode(info[char]?.profile, info[char]?.strokes) !== 'guided'

  return (
    <>
      <div className="card">
        <p className="prompt">{done || !loaded ? tr('Write the characters', '寫出漢字') : tracing ? tr('Trace the characters over the guide', '照著筆畫描字') : tr('Write the character in the blank square', '在空白格裡寫這個字')}</p>
        {!done && <div className="write-prompt">
          <Reading pinyin={word.pinyin} className="big" />
          <div className="english">{word.english}</div>
          <button className="play" onClick={() => playWord(word)} aria-label={STUDY.playAudio}>{STUDY.listen}</button>
        </div>}

        {!done && loaded && <div className="write-progress" aria-label={tr(`Character ${Math.min(index + 1, chars.length)} of ${chars.length}`, `第 ${Math.min(index + 1, chars.length)} 個字，共 ${chars.length} 個`)}>
          {chars.map((c, i) => (
            <span key={i} className={`write-slot${i === index ? ' current' : ''}`} lang="zh-TW">{revealChar(view, i) ? c : ''}</span>
          ))}
        </div>}

        {loaded && !done && !skipped.includes(char) && <p className="note small" role="status">{reason(char)}</p>}

        {loaded && (
          <ul className="write-status" aria-label={tr('Writing progress for each character', '每個字的書寫進度')}>
            {[...new Set(chars)].filter((c) => !skipped.includes(c)).map((c) => {
              // A character still to be written in a blank square is not shown here: the label would give the answer away.
              const at = chars.indexOf(c)
              const shown = revealChar(view, at)
              return (
                <li key={c}>
                  {shown ? <span lang="zh-TW">{c}</span> : <span data-hidden-char>{hiddenCharLabel(at)}</span>}{' '}
                  {writingStatus(info[c]?.profile, info[c]?.strokes).label}
                </li>
              )
            })}
          </ul>
        )}

        {!done && loaded && (
          <>
            <div className="write-box" ref={box} />
            <div className="compare">
              <button className="secondary" onClick={showMe}>{tr('Show me the strokes', '示範筆順')}</button>
              {!tracing && <button className="secondary" onClick={() => choose('guided')}>{tr('Practice with guides', '用描字格練習')}</button>}
              {tracing && canGoBlank && <button className="secondary" onClick={() => choose('blank')}>{tr('Try it blank', '試試空白格')}</button>}
            </div>
          </>
        )}

        {done && (
          <>
            {grade !== undefined && (
              <p className={`verdict ${grade === Rating.Again ? 'wrong' : 'right'}`}>
                {anyHelped ? tr('You used the stroke demo. This word will come back soon.', '你看了筆順示範，這個字很快會再出現。')
                  : mistakes === 0 ? tr('Perfect strokes!', '筆畫完美！')
                    : perChar.length === 1 ? tr(`${mistakes} stroke mistake${mistakes === 1 ? '' : 's'}.`, `錯了 ${mistakes} 筆。`)
                      : tr('Stroke mistakes:', '錯的筆畫：')}
              </p>
            )}
            {grade !== undefined && perChar.length > 1 && (anyHelped || mistakes > 0) && (
              <ul className="write-mistakes" aria-label={tr('Stroke mistakes for each character', '每個字錯的筆畫')}>
                {perChar.map((r, i) => (
                  <li key={i} data-mistakes={r.mistakes}><span lang="zh-TW">{r.char}</span> {mistakesText(r.mistakes, r.helped)}</li>
                ))}
              </ul>
            )}
            {Object.entries(outcomes).map(([c, o]) => (
              o === 'blind-retry'
                ? <p key={c} className="note" role="status"><span lang="zh-TW">{c}</span>{tr(": Let's trace it a few more times.", '：再多描幾次吧。')}</p>
                : o === 'blind-graduated'
                  ? <p key={c} className="note" role="status"><span lang="zh-TW">{c}</span>{tr(': you can write this one from memory now.', '：你現在可以憑記憶寫這個字了。')}</p>
                  : null
            ))}
            {skipped.length > 0 && (
              <p className="note">
                {navigator.onLine
                  ? <>{tr('No stroke-order data for ', '沒有 ')}<span lang="zh-TW">{skipped.join(' ')}</span>{tr(`, so ${skipped.length === 1 ? "it wasn't" : "they weren't"} checked.`, ' 的筆順資料，所以沒有檢查。')}</>
                  : <>{tr('Stroke data for ', '')}<span lang="zh-TW">{skipped.join(' ')}</span>{tr(" isn't saved on this device. Save this book for offline use in Settings.", ' 的筆畫資料沒有存在這個裝置上。請在設定裡把這本課本存到離線。')}</>}
              </p>
            )}
            <WordAnswer word={word} />
            {chars.length > skipped.length && (
              <div className="compare">
                <button className="secondary" onClick={another}>{tr('Write it again', '再寫一次')}</button>
              </div>
            )}
          </>
        )}
      </div>
      {done && (grade !== undefined
        ? <NextButton card={card} grade={grade} onGrade={onGrade} />
        // No character could be checked: only the student knows.
        : <AnswerButtons question={tr('Did you write it correctly?', '你寫對了嗎？')} no={STUDY.notQuite} yes={STUDY.yes} onAnswer={(yes) => onGrade(yes ? Rating.Good : Rating.Again)} />)}
    </>
  )
}
