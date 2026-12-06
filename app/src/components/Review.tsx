import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Rating, type Grade } from 'ts-fsrs'
import { preloadWord, warmWords } from '../lib/audio'
import type { Skill, StudyCard } from '../lib/db'
import type { Exercise } from '../lib/exercises'
import { checkDayComplete, dailyProgress, type Completion, type DailyProgress } from '../lib/goal'
import { syncNotifications } from '../lib/notifications'
import { recordFinished, recordLessonAnswer } from '../lib/progress'
import { notifyActivity } from '../lib/sync'
import { appSentences } from '../lib/sentenceApp'
import { recordSentence, XP_SENTENCE, type SentenceItem } from '../lib/sentences'
import { today } from '../lib/db'
import { comesBackInSession, hasWeakTag, MAX_CORRECT_PER_SESSION, rate, sessionRightStreak, type RateOptions } from '../lib/srs'
import { playSfx } from '../lib/sfx'
import { capSession, sentenceRoom } from '../lib/sessionSize'
import { afterAnswer, afterRound, notFirst, roundFromQueue, type MoreBatch, type RoundOutcome } from '../lib/sessionMix'
import { WORDS_BY_ID, writtenForm, type Word } from '../lib/vocab'
import { canRecognize } from '../lib/voice'
import { speechDenied } from '../lib/wordCheck'
import { comboOutcomeOf, ratingOf, type RoundEvent, type RoundState, type RoundWord } from '../lib/speech/wordRound'
import { practiceSentenceMode, practiceWordMode } from '../lib/speech/speakMix'
import { SpeakWordsRound } from './SpeakWordsRound'
import { ContinueButton } from './exercises/common'
import { SPEAK_MORE } from '../lib/l10n/lesson'
import { nextCombo, type ComboOutcome } from '../lib/combo'
import { Celebration } from './Celebration'
import { ComboBadge } from './ComboBadge'
import { FireBar } from './FireBar'
import { GoalRecap } from './DailyGoal'
import { Choice } from './exercises/Choice'
import type { ExerciseProps } from './exercises/common'
import { Flashcard } from './exercises/Flashcard'
import { CheckedCard } from './exercises/CheckedCard'
import { Speak } from './exercises/Speak'
import { SpeakSentence } from './exercises/SpeakSentence'
import { SpeakRepeat } from './exercises/SpeakRepeat'
import { Write } from './exercises/Write'
import { tr } from '../lib/i18n'
import { STUDY } from '../lib/l10n/study'

/** A word the "Say it in Chinese" round can ask: its written form is hanzi only, at most 4 characters. */
const ROUND_WORD = /^\p{Script=Han}{1,4}$/u
const roundWord = (w: Word): RoundWord => ({ wordId: w.id, hanzi: writtenForm(w), pinyin: w.pinyin.split('/')[0].trim(), english: w.english })
const ROUND_GRADE = { good: Rating.Good, hard: Rating.Hard, again: Rating.Again } as const
/** How far down the queue a round gathers its cards (lib/sessionMix.ts roundFromQueue `scan`). */
const ROUND_SCAN = 12
/** The speaking mix's key for a card: stable while it is asked, different after each review (lib/speech/speakMix.ts). */
const mixKey = (c: StudyCard) => `${c.id}:${c.reps}`

/** Words whose recordings are fetched ahead in a practice session: the current one and the next few. */
const WARM_AHEAD = 5
/** Skills whose flip card is graded by the student (a self-mark). */
const SELF_MARKED = new Set(['recognition', 'recall', 'listening'])
const EXERCISE: Record<Skill, (p: ExerciseProps) => ReactNode> = {
  recognition: Flashcard,
  recall: Flashcard,
  listening: Flashcard,
  pinyin: Choice,
  meaning: Choice,
  speaking: Speak,
  writing: Write,
}

const SKILL_LABEL: Record<Skill, string> = tr({
  recognition: 'flashcard',
  recall: 'recall',
  listening: 'listening',
  pinyin: 'pinyin',
  meaning: 'meaning',
  speaking: 'speaking',
  writing: 'writing',
}, {
  recognition: '字卡',
  recall: '回想',
  listening: '聽力',
  pinyin: '拼音',
  meaning: '意思',
  speaking: '口說',
  writing: '書寫',
})

/** Streak fire: the practice session's progress bar (cards and sentences finished out of all), burning with the streak. */
function SessionBar({ done, left, streak }: { done: number; left: number; streak: number }) {
  const pct = done + left > 0 ? Math.round((done / (done + left)) * 100) : 0
  return <div className="review-bar"><FireBar pct={pct} streak={streak} label={tr('Practice progress', '練習的進度')} /></div>
}

interface Props {
  title: string
  cards: StudyCard[]
  /** The exercise this session is for, so finishing it counts toward today's goal. */
  exercise?: Exercise
  /**
   * Fetches another batch for "Keep practicing". `finished`: the words done for this run (answered right
   * MAX_CORRECT_PER_SESSION times in a row), which the batch must leave out (lib/sessionMix.ts).
   */
  onMore?: MoreBatch
  /** Questions per session: Speaking's sentences only fill the room the word cards leave (undefined: no limit). */
  limit?: number
  onDone: () => void
}

/** Runs a study session, showing each card with its exercise and scheduling the result. */
export function Review({ title, cards, exercise, onMore, limit, onDone }: Props) {
  const [queue, setQueue] = useState(cards)
  const [done, setDone] = useState(0)
  /** Speaking only: full dialogue lines that follow the word cards, and how many were completed. */
  const [sentences, setSentences] = useState<SentenceItem[]>([])
  const [sentencesLoading, setSentencesLoading] = useState(exercise === 'speaking')
  const [sentencesDone, setSentencesDone] = useState(0)
  /** Lines already offered in this run, so "Keep practicing" never repeats one. */
  const offered = useRef(new Set<string>())
  const loadToken = useRef(0)
  const [loadingMore, setLoadingMore] = useState(false)
  const [noMore, setNoMore] = useState<boolean | 'finished'>(false)
  /**
   * Right answers in a row per WORD in this session, whichever of its skill cards was asked (lib/srs.ts
   * sessionRightStreak), and the words that reached MAX_CORRECT_PER_SESSION: none of their cards comes back in this run.
   */
  const correct = useRef(new Map<string, number>())
  const finishedWords = useRef(new Set<string>())
  /** The word of the last card answered, so a "Keep practicing" batch does not start with it. */
  const lastWord = useRef<string | undefined>(undefined)
  const shownAt = useRef(0)
  /** Cards already graded (by object: a card that comes back later in the session is a new object). */
  const graded = useRef(new WeakSet<StudyCard>())
  const [celebration, setCelebration] = useState<Completion | null>(null)
  // The daily-goal celebration waits for the end of the session (the "All done" screen), never mid-session; leaving early
  // with ✕ shows it on the way out, so it is never lost (checkDayComplete records the day once).
  const [leaving, setLeaving] = useState(false)
  const exit = () => { if (celebration) setLeaving(true); else onDone() }
  /** Today's goal after the set, shown on the "All done" screen. */
  const [recap, setRecap] = useState<DailyProgress | null>(null)
  /** Right answers in a row in this session, and the latest celebration of five (ComboBadge). */
  const comboCount = useRef(0)
  const comboSeq = useRef(0)
  const [combo, setCombo] = useState<{ n: number; key: number } | null>(null)
  /** Streak fire: the same count for the burning progress bar (FireBar). */
  const [streak, setStreak] = useState(0)
  const bumpCombo = useCallback((o: ComboOutcome) => {
    const c = nextCombo(comboCount.current, o)
    comboCount.current = c.count
    setStreak(c.count)
    if (c.celebrate) setCombo({ n: c.count, key: ++comboSeq.current })
  }, [])
  /**
   * Speaking drill with speech recognition: the speaking cards at the head of the queue that are new to this run are asked
   * together as a "Say it in Chinese" round (3-5 words, lib/sessionMix.ts roundFromQueue); each card is rated as its word
   * is resolved (right at once Good, on the second try Hard, missed or skipped Again) and the queue moves on when the round
   * ends (afterRound). A card that comes back later in the run is asked on its own with the full Speak exercise (tone
   * chart), and so is everything when recognition is not available.
   */
  const roundSeen = useRef(new Set<string>())
  const [round, setRound] = useState<StudyCard[] | null>(null)
  const roundOutcomes = useRef<RoundOutcome<StudyCard>[]>([])
  const [roundOver, setRoundOver] = useState(false)
  const roundClock = useRef(0)
  const card = queue[0]
  const sentence = !card ? sentences[0] : undefined
  const roundReady = exercise === 'speaking' && canRecognize && !speechDenied()
  useEffect(() => {
    if (!roundReady || round || !card) return
    // The speaking mix (lib/speech/speakMix.ts): only the cards whose turn it is to be a round card; the others are asked
    // on their own ("Say this word out loud" or "Repeat after me").
    const next = roundFromQueue(queue, roundSeen.current, (c) => {
      const w = WORDS_BY_ID.get(c.wordId)
      return !!w && ROUND_WORD.test(writtenForm(w)) && !!w.english.trim() && practiceWordMode(mixKey(c), { round: true }) === 'round'
    }, 3, 5, ROUND_SCAN)
    if (!next.length) return
    next.forEach((c) => roundSeen.current.add(c.id))
    roundOutcomes.current = []
    roundClock.current = Date.now()
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRoundOver(false)
    setRound(next)
  }, [roundReady, round, card, queue])
  const word = card && WORDS_BY_ID.get(card.wordId)!

  useEffect(() => { shownAt.current = Date.now() }, [card])

  // The "weak word" tag: missed lately and not yet answered right on enough days since (lib/weak.ts), from the card's own
  // review history. Kept per card id so it never shows on the wrong card while the next one is being checked.
  const [tagged, setTagged] = useState<string | null>(null)
  useEffect(() => {
    if (!card) return
    let live = true
    hasWeakTag(card).then((on) => { if (live) setTagged(on ? card.id : null) }, () => {})
    return () => { live = false }
  }, [card])

  // Audio ready before it is needed: the current word loaded (said after the verdict), the next few fetched in the
  // background and kept on the device (lib/audio.ts, lib/mediaCache.ts). Asked once per word; never blocks.
  const upcoming = queue.slice(0, WARM_AHEAD).map((c) => c.wordId).join(' ')
  useEffect(() => {
    if (!upcoming) return
    const ids = upcoming.split(' ')
    void preloadWord(ids[0])
    void warmWords(ids)
  }, [upcoming])

  /** Picks the sentences that go with a batch of word cards (speaking only; never fails the session). */
  const loadSentences = useCallback(async (batch: StudyCard[]) => {
    if (exercise !== 'speaking') return
    const id = ++loadToken.current
    setSentencesLoading(true)
    const picked = capSession(await appSentences(batch, offered.current), sentenceRoom(limit, batch.length))
    if (id !== loadToken.current) return // a newer batch was requested meanwhile
    picked.forEach((p) => offered.current.add(p.key))
    setSentences(picked)
    setSentencesLoading(false)
  }, [exercise, limit])
  useEffect(() => {
    // Once per session, from the cards it started with.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadSentences(cards)
  }, [cards, loadSentences])

  /** The answer (or finished session) that completes today's goal gets a celebration. */
  const celebrateIfComplete = useCallback(() => {
    return checkDayComplete().then((c) => {
      if (!c) return
      setCelebration(c)
      syncNotifications() // keep the server's record of today up to date
    }).catch(() => {})
  }, [])

  // Finishing a session of an exercise counts it as done for today.
  const finished = !card && !sentence && !sentencesLoading && done + sentencesDone > 0
  useEffect(() => {
    if (!finished) return
    playSfx('complete') // the session is done: the same little fanfare as a finished lesson
    let canceled = false
    ;(async () => {
      if (exercise) await recordFinished(exercise)
      notifyActivity() // session finished: sync soon
      await celebrateIfComplete()
      const progress = await dailyProgress()
      if (!canceled) setRecap(progress)
    })().catch(() => {})
    return () => { canceled = true }
  }, [finished, exercise, celebrateIfComplete])

  const more = async () => {
    if (!onMore) return
    setLoadingMore(true)
    setRecap(null)
    const next = notFirst((await onMore(finishedWords.current)).filter((c) => !finishedWords.current.has(c.wordId)), lastWord.current)
    if (next.length) { setQueue(next); await loadSentences(next) }
    // Nothing left: either every word on offer is done for this run (right twice in a row), or there is nothing at all.
    else setNoMore(finishedWords.current.size ? 'finished' : true)
    setLoadingMore(false)
  }

  /** A sentence was finished (passed or not yet): one speaking answer for today, no flashcard involved. */
  const finishSentence = async (item: SentenceItem, passed: boolean, hinted = false) => {
    bumpCombo(passed ? 'right' : 'wrong')
    setSentences((q) => q.filter((x) => x.key !== item.key))
    setSentencesDone((n) => n + 1)
    const { xp } = recordSentence(item.key, passed, today())
    // A hidden line whose text was shown ("Show text (no XP)") still counts, without XP.
    try { await recordLessonAnswer('speaking', 1, xp && !hinted ? XP_SENTENCE : 0, new Date(), item.lessonId) } catch { /* progress is best effort */ }
    celebrateIfComplete()
  }

  /** One word of the round resolved (or a soft retry): rate its card at once and count it for the streak. */
  const onRoundEvent = useCallback((ev: RoundEvent, _state: RoundState) => {
    const outcome = comboOutcomeOf(ev)
    if (outcome) bumpCombo(outcome)
    if (ev.kind !== 'resolved' || !round) return
    const c = round[ev.index]
    if (!c || graded.current.has(c)) return
    graded.current.add(c)
    const g = ROUND_GRADE[ratingOf(ev.result)]
    const ms = Date.now() - roundClock.current
    roundClock.current = Date.now()
    void (async () => {
      const updated = await rate(c, g, ms, undefined, true)
      const streak = sessionRightStreak(correct.current.get(c.wordId) ?? 0, g)
      correct.current.set(c.wordId, streak)
      lastWord.current = c.wordId
      const wordFinished = streak >= MAX_CORRECT_PER_SESSION
      if (wordFinished) finishedWords.current.add(c.wordId)
      roundOutcomes.current[ev.index] = { comesBack: comesBackInSession(updated, streak) ? updated : null, wordFinished }
      celebrateIfComplete()
    })().catch(() => {})
  }, [round, bumpCombo, celebrateIfComplete])

  /** The round's summary was read: its cards leave the queue (the ones that come back are put back later). */
  const endRound = () => {
    if (!round) return
    const outcomes = round.map((_, i) => roundOutcomes.current[i] ?? { comesBack: null, wordFinished: false })
    setQueue((q) => afterRound(q, round, outcomes))
    setDone((d) => d + outcomes.filter((o) => !o.comesBack).length)
    setRound(null)
  }

  const grade = useCallback(async (g: Grade, opts?: RateOptions) => {
    // One grade per card shown: a double tap, a held key or Next + Enter together must not
    // rate it twice (two reviews, double XP, the next card skipped). A card that comes back is a new object.
    if (!card || graded.current.has(card)) return
    graded.current.add(card)
    // "Knew it" and every passing grade count toward the combo; Again ("Not yet", a miss) breaks it; partial credit neither.
    bumpCombo(g === Rating.Again ? 'wrong' : opts?.partialCredit ? 'neutral' : 'right')
    const updated = await rate(card, g, Date.now() - shownAt.current, undefined, true, opts)
    // Right answers in a row for this WORD (any of its skills): a miss starts again; a partly credited speaking answer
    // is scheduled (Hard) but neither counts as right nor resets it.
    const streak = sessionRightStreak(correct.current.get(card.wordId) ?? 0, g, opts?.partialCredit)
    correct.current.set(card.wordId, streak)
    lastWord.current = card.wordId
    // A word answered right MAX_CORRECT_PER_SESSION times in a row is done for this session: none of its cards comes
    // back (they stay due in the schedule). Missed or shaky cards come back a few cards later, never next to their word.
    const wordDone = streak >= MAX_CORRECT_PER_SESSION
    if (wordDone) finishedWords.current.add(card.wordId)
    const again = comesBackInSession(updated, streak)
    setQueue((q) => afterAnswer(q, again ? updated : null, wordDone))
    if (!again) setDone((d) => d + 1)
    celebrateIfComplete()
  }, [card, celebrateIfComplete, bumpCombo])

  if (!card && sentencesLoading && !sentence) {
    return <section className="review-done"><p className="note" role="status">{STUDY.sentencesReady}</p></section>
  }

  if (!card && sentence) {
    const lessonWord = STUDY.bookLesson(sentence.lesson.book, sentence.lesson.lesson)
    return (
      <section className="review">
        {celebration && leaving && <Celebration completion={celebration} onClose={() => { setCelebration(null); onDone() }} />}
        <header className="review-head">
          <button className="ghost" onClick={exit} aria-label={STUDY.endSession}>✕</button>
          <h1 className="review-title">{title}</h1>
          <span className="count">{STUDY.left(sentences.length)}</span>
        </header>
        <SessionBar done={done + sentencesDone} left={sentences.length} streak={streak} />
        <ComboBadge combo={combo} />
        <div className="card-tags">
          <span className="skill skill-speaking">{STUDY.sentenceTag}</span>
          <span>{lessonWord}</span>
        </div>
        <SpeakSentence
          key={sentence.key}
          item={sentence}
          mode={practiceSentenceMode(sentence.key)}
          onFinish={(r) => { void finishSentence(sentence, r.passed, r.hinted) }}
          onSkip={() => setSentences((q) => q.filter((x) => x.key !== sentence.key))}
        />
      </section>
    )
  }

  if (!card) {
    return (
      <section className="review-done">
        {celebration && <Celebration completion={celebration} onClose={() => setCelebration(null)} />}
        <h1>{STUDY.allDone}</h1>
        <p>{done + sentencesDone
          ? tr(`You finished ${done ? `${done} card${done === 1 ? '' : 's'}` : ''}${done && sentencesDone ? ' and ' : ''}${sentencesDone ? `${sentencesDone} sentence${sentencesDone === 1 ? '' : 's'}` : ''}.`,
            `你完成了${done ? ` ${done} 張卡片` : ''}${done && sentencesDone ? '和' : ''}${sentencesDone ? ` ${sentencesDone} 個句子` : ''}。`)
          : tr('Nothing to practice right now.', '現在沒有要練習的。')}</p>
        {recap && !celebration && <GoalRecap progress={recap} />}
        {(noMore || !(done + sentencesDone)) && (
          <p className="note" data-no-more={noMore === 'finished' ? 'finished' : undefined}>{noMore === 'finished'
            ? tr('You got every word here right twice in a row. Their other questions wait for your next session.', '這裡的每個字你都連續答對兩次了，其他題目留到下次練習。')
            : tr('Tick a lesson on the home screen to choose words to practice.', '在首頁勾選一課，選擇要練習的單字。')}</p>
        )}
        <div className="done-actions">
          {onMore && !noMore && done + sentencesDone > 0 && (
            <button className="primary" onClick={more} disabled={loadingMore}>
              {loadingMore ? STUDY.loading : STUDY.keepPracticing}
            </button>
          )}
          <button className={onMore ? 'secondary' : 'primary'} onClick={onDone}>{STUDY.backHome}</button>
        </div>
      </section>
    )
  }

  if (round && card) {
    return (
      <section className="review">
        {celebration && leaving && <Celebration completion={celebration} onClose={() => { setCelebration(null); onDone() }} />}
        <header className="review-head">
          <button className="ghost" onClick={exit} aria-label={STUDY.endSession}>✕</button>
          <h1 className="review-title">{title}</h1>
          <span className="count">{STUDY.left(queue.length + sentences.length)}</span>
        </header>
        <SessionBar done={done + sentencesDone} left={queue.length + sentences.length} streak={streak} />
        <ComboBadge combo={combo} />
        <div className="card-tags" data-round={round.length}>
          <span className="skill skill-speaking">{SPEAK_MORE.roundTag}</span>
        </div>
        <div className="card sw-practice">
          <p className="prompt">{SPEAK_MORE.sayPrompt}</p>
          <SpeakWordsRound
            key={round[0].id}
            words={round.map((c) => roundWord(WORDS_BY_ID.get(c.wordId)!))}
            onEvent={onRoundEvent}
            onDone={() => setRoundOver(true)}
          />
        </div>
        {roundOver && <div className="next-area"><ContinueButton onClick={endRound} label={STUDY.next} /></div>}
      </section>
    )
  }

  // Mixed sessions (Review, Weak words) check the flashcard skills with a question instead of a self-mark; only the
  // Flashcards drill keeps the flip card.
  // A speaking card asked on its own: "Say this word out loud" or "Repeat after me" (the speaking mix, lib/speech/speakMix.ts).
  const repeat = card.skill === 'speaking' && practiceWordMode(mixKey(card), { round: roundReady }) === 'repeat'
  const Exercise = !exercise && SELF_MARKED.has(card.skill) ? CheckedCard : repeat ? SpeakRepeat : EXERCISE[card.skill]

  return (
    <section className="review">
      {celebration && leaving && <Celebration completion={celebration} onClose={() => { setCelebration(null); onDone() }} />}
      <header className="review-head">
        <button className="ghost" onClick={exit} aria-label={STUDY.endSession}>✕</button>
        <h1 className="review-title">{title}</h1>
        <span className="count">{STUDY.left(queue.length + sentences.length)}</span>
      </header>
      <SessionBar done={done + sentencesDone} left={queue.length + sentences.length} streak={streak} />
      <ComboBadge combo={combo} />
      <div className="card-tags" data-word={card.wordId}>
        <span className={`skill skill-${card.skill}`}>{SKILL_LABEL[card.skill]}</span>
        <span>{STUDY.bookLesson(word.book, word.lesson)}</span>
        {tagged === card.id && <span className="leech" title={tr("You've missed this word many times", '這個字你已經答錯很多次了')}>{tr('weak word', '易錯字')}</span>}
      </div>
      {/* Keyed by card and attempt so each showing starts fresh. */}
      <Exercise key={`${card.id}-${card.reps}-${+card.due}`} card={card} word={word} onGrade={grade} />
    </section>
  )
}
