// The weekly lessons (internally "focus"): a card for learners (this week's lessons + "Practice this lesson") and the admin tool that sets them.
import { useEffect, useMemo, useState } from 'react'
import { tr } from '../lib/i18n'
import { getFocusSettings, saveGroupFocus, type BoardGroup, type BoardState, type FocusSettings } from '../lib/leaderboard'
import { loadLessonIndex, type LessonIndexEntry } from '../lib/lesson/load'
import {
  FOCUS_EXPLAINER, MAX_FOCUS_LESSONS, booksOf, canSaveFocus, draftFromSettings, entryFor, lessonLabel, lessonLabelPlain, savedMessage, toggleChapter,
  upcomingNote, type FocusDraft,
} from './focusModel'
import { failureCopy } from './leaderboardModel'
import { BUTTONS, WEEKLY } from '../lib/labels'

/** The guided-lesson index, loaded once (an empty list until then or when it cannot be fetched). */
function useLessonIndex(given?: LessonIndexEntry[]): LessonIndexEntry[] {
  const [index, setIndex] = useState<LessonIndexEntry[]>([])
  useEffect(() => {
    if (given) return
    let live = true
    void loadLessonIndex().then((rows) => { if (live) setIndex(rows) })
    return () => { live = false }
  }, [given])
  return given ?? index
}

interface FocusCardProps {
  /** A group whose focus to show, or `lessons` directly (the Study tab merges the focus of all of the learner's groups). */
  group?: BoardGroup
  lessons?: string[]
  /** Study tab slide: which group this card is for (unique heading id) and its name. */
  groupId?: string
  groupName?: string
  /** The guided-lesson index when the caller already has it (saves a second load). */
  index?: LessonIndexEntry[]
  onGuided: (book: number, lesson: number) => void
  /** Study tab slide: the compact card of the swipe strip (instead of the Friends tab's card). */
  slide?: boolean
}

/** "This week's lessons": the lessons the group is working on, each with a way straight into its guided lesson. */
export function FocusCard({ group, lessons: given, groupId, groupName, index: givenIndex, onGuided, slide = false }: FocusCardProps) {
  const index = useLessonIndex(givenIndex)
  const lessons = given ?? group?.focus.lessons ?? []
  const hid = slide ? `home-focus-h-${groupId ?? 'x'}` : 'lb-focus-h'
  const who = groupName ? tr(`${groupName} is`, groupName) : tr('Your group is', '你的群組')
  return (
    <section className={slide ? 'focus-slide-card' : 'lb-card lb-focus'} aria-labelledby={hid}>
      {slide ? <h2 id={hid} className="focus-slide-h">{WEEKLY.thisWeeksLessons}</h2> : <h3 id={hid}>{WEEKLY.thisWeeksLessons}</h3>}
      <p className="note small">{lessons.length === 1 ? tr(`${who} working on this lesson.`, `${who}正在學這一課。`) : tr(`${who} working on these lessons.`, `${who}正在學這些課程。`)}{slide ? '' : ` ${FOCUS_EXPLAINER}`}</p>
      <ul className="lb-focus-list">
        {lessons.map((id) => {
          const entry = entryFor(index, id)
          return (
            <li key={id}>
              <div className="lb-focus-name">
                <strong>{lessonLabel(id)}</strong>
                {entry && <span className="note small"> {entry.title.en}</span>}
              </div>
              {entry && (
                <button
                  type="button" className="primary lb-practise" onClick={() => onGuided(entry.book, entry.lesson)}
                  aria-label={`Practice this lesson: ${lessonLabelPlain(id)}`}
                >{BUTTONS.practiceThisLesson}</button>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** The admin's "Weekly lessons" tool for one group: switch it on, pick up to five lessons, choose when it starts. */
/** `bare`: shown on a page that already has the "Weekly lessons" heading. */
export function FocusAdmin({ s, group, say, bare = false }: { s: BoardState; group: BoardGroup; say: (m: string) => void; bare?: boolean }) {
  const index = useLessonIndex()
  const books = useMemo(() => booksOf(index), [index])
  const [saved, setSaved] = useState<FocusSettings | null>(null)
  const [draft, setDraft] = useState<FocusDraft>({ enabled: false, lessons: [], from: 'now' })
  const [book, setBook] = useState<number | null>(null)
  const [err, setErr] = useState('')
  const [limit, setLimit] = useState(false)

  useEffect(() => {
    let live = true
    void getFocusSettings(group.id).then((res) => {
      if (!live) return
      if (res.ok) { setSaved(res.data); setDraft(draftFromSettings(res.data)); setErr('') } else setErr(failureCopy(res.kind))
    })
    return () => { live = false }
  }, [group.id])

  const shownBook = book ?? books[0]?.book ?? null
  const lessons = books.find((b) => b.book === shownBook)?.lessons ?? []
  const pick = (id: string) => {
    const r = toggleChapter(draft.lessons, id)
    setLimit(r.refused)
    if (!r.refused) setDraft({ ...draft, lessons: r.lessons })
  }
  const save = async () => {
    const res = await saveGroupFocus(group.id, draft)
    if (res.ok) {
      setSaved(res.data); setDraft(draftFromSettings(res.data)); setErr(''); setLimit(false)
      say(savedMessage(group.name, draft, Date.now()))
    } else setErr(res.kind === 'forbidden' ? "You can't change the weekly lessons of this group." : res.kind === 'bad_request' ? `Pick between 1 and ${MAX_FOCUS_LESSONS} lessons.` : failureCopy(res.kind))
  }
  const idp = `focus-${group.id.slice(0, 8)}`

  return (
    <div className="lb-focus-admin">
      {!bare && <h3 className="lb-weekly-h" id={`lb-weekly-h-${group.id}`} tabIndex={-1}>{WEEKLY.tool}</h3>}
      <p className="note small">Choose the lessons your group should practice. Members see them on their Study page, with a Focus ranking in Friends of the XP earned in those lessons. Only XP earned after learners update the app counts.</p>
      {err && <p className="lb-error" role="alert"><span aria-hidden="true">! </span>{err}</p>}
      {!saved && !err && <p className="note">Loading...</p>}
      {saved && (
        <>
          <label className="lb-check">
            <input type="checkbox" checked={draft.enabled} disabled={s.busy} onChange={(e) => { setDraft({ ...draft, enabled: e.target.checked }); setLimit(false) }} />
            <span>{WEEKLY.showToGroup}</span>
          </label>
          {draft.enabled && (
            <>
              <fieldset className="lb-focus-set">
                <legend>Lessons ({draft.lessons.length} of {MAX_FOCUS_LESSONS})</legend>
                {draft.lessons.length === 0
                  ? <p className="note small">Pick at least one lesson.</p>
                  : (
                    <ul className="lb-chips" aria-label="Chosen lessons">
                      {draft.lessons.map((id) => (
                        <li key={id}>
                          <span>{lessonLabel(id)}</span>
                          <button type="button" className="lb-chip-x" aria-label={`Remove ${lessonLabelPlain(id)}`} onClick={() => pick(id)}><span aria-hidden="true">×</span></button>
                        </li>
                      ))}
                    </ul>
                  )}
                {limit && <p className="note small" role="status">That is the most you can pick ({MAX_FOCUS_LESSONS}). Remove one to choose another.</p>}
                {books.length > 0 && (
                  <>
                    <label className="lb-field lb-select">
                      <span>Book</span>
                      <select value={shownBook ?? ''} onChange={(e) => setBook(Number(e.target.value))}>
                        {books.map((b) => <option key={b.book} value={b.book}>Book {b.book}</option>)}
                      </select>
                    </label>
                    <ul className="lb-pick">
                      {lessons.map((l) => (
                        <li key={l.id}>
                          <label className="lb-check">
                            <input type="checkbox" checked={draft.lessons.includes(l.id)} onChange={() => pick(l.id)} />
                            <span>Lesson {l.lesson} <span className="note small">{l.title.en}</span></span>
                          </label>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </fieldset>
            </>
          )}
          <fieldset className="lb-focus-set">
            <legend>Starts</legend>
            <div className="lb-seg" role="radiogroup" aria-label="When the change starts">
              {([['now', 'This week'], ['next', 'Next week']] as const).map(([v, label]) => (
                <label key={v} className="lb-seg-opt" data-on={draft.from === v || undefined}>
                  <input type="radio" name={`${idp}-from`} value={v} checked={draft.from === v} onChange={() => setDraft({ ...draft, from: v })} />
                  <span>{label}</span>
                </label>
              ))}
            </div>
            <p className="note small">The lessons stay until you change them. Past weeks keep the lessons they had.</p>
          </fieldset>
          {upcomingNote(saved) && <p className="note small">{upcomingNote(saved)}</p>}
          <div className="buttons">
            <button type="button" className="primary" disabled={s.busy || !canSaveFocus(draft, saved)} onClick={save}>{s.busy ? 'Saving...' : WEEKLY.save}</button>
          </div>
        </>
      )}
    </div>
  )
}
