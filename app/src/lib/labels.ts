// Single source of truth for the user-facing vocabulary (UI redesign plan, section 3.2, "Wave 0").
// Components, unit tests and the e2e suites use these words, so a future rename is one edit here.
//
// Glossary (what each word means to the learner):
//   Lesson          The step-by-step lesson with audio (listen, tap, write, speak). Verbs: Start, Continue/Resume, Do again.
//                   Internally still "guided" (component, route, CSS and storage names are unchanged on purpose).
//   Review          Words that are due today, scheduled by spaced repetition. Button: "Review 12 due words".
//   Weak words      Words you often miss. Button: "Practice 4 weak words". (The owner kept "Weak words"; "Tricky words" was declined.)
//   Practice        A flashcard drill on one skill. Group heading "Practice by skill"; items are named by the skill
//                   (Pinyin, Meaning, Speaking, Writing, Flashcards). Never "quiz" or "exercise" in the UI.
//   Caught up       The chip on a skill row when nothing is left in that drill today.
//   Study           The name of the main tab (kept; it is not also used as a section heading).
//   Group           A set of friends or a class on the leaderboard; a teacher creates it and shares a code.
//   Friends         The leaderboard tab (shown when signed in and the server has it on).
//   This week's lessons  The lessons a group works on this week (teacher sets them, learners see them on Study). Never "weekly focus".
//                   The Friends ranking that counts only those lessons is still called "Focus" (the plan does not rename it).
//
// Retired words (kept out of visible text by labels.test.ts): Guided (as the learner-facing lesson mode),
// Quiz, Exercise(s), Practice more, Review due words, Practice all N words, Weekly focus (now "weekly lessons").

export const TABS = {
  study: 'Study',
  progress: 'Progress',
  friends: 'Friends',
  settings: 'Settings',
} as const

export const TERMS = {
  lesson: 'Lesson',
  lessons: 'Lessons',
  review: 'Review',
  weakWords: 'Weak words',
  practice: 'Practice',
  practiceBySkill: 'Practice by skill',
  caughtUp: 'Caught up',
  group: 'Group',
} as const

/** The weekly lessons a teacher chooses for a group (UI redesign plan, section 4: "This week's lessons", not "weekly focus"). */
export const WEEKLY = {
  thisWeeksLessons: "This week's lessons",
  tool: 'Weekly lessons',
  save: 'Save lessons',
  saved: 'Lessons saved.',
  showToGroup: 'Show weekly lessons to this group',
} as const

/** The teacher's "Your groups" view on the Friends tab (UI redesign plan, section 4.2c). */
export const TEACHER = {
  heading: 'Your groups',
  createGroup: 'Create a group',
  shareInvite: 'Share invite link',
  manageGroup: 'Manage group',
  chooseLessons: 'Choose lessons',
  hideChecklist: 'Hide this',
  joinWithCode: 'Join with a code',
  joinDifferent: 'Join a different group with a code',
  steps: ['Create a group', 'Share the invite link', "Choose this week's lessons"],
} as const

/** The five skill drills. `Exercise` ids in lib/exercises.ts stay `pinyin | meaning | speaking | writing | flashcards`. */
export const SKILL_DRILLS = {
  pinyin: 'Pinyin',
  meaning: 'Meaning',
  speaking: 'Speaking',
  writing: 'Writing',
  flashcards: 'Flashcards',
} as const

export const BUTTONS = {
  startLesson: 'Start lesson',
  start: 'Start',
  continue: 'Continue',
  doAgain: 'Do again',
  startOver: 'Start over',
  practiceThisLesson: 'Practice this lesson',
  nothingDue: 'Nothing due',
} as const

/** Headings and card titles that name a screen part. */
export const HEADINGS = {
  lessonCard: 'Lesson',
  lessonPageH1: 'Lesson',
  review: TERMS.review,
  practiceBySkill: TERMS.practiceBySkill,
  lessons: TERMS.lessons,
  practicePrevious: 'Practice a previous lesson',
  practiceTheseWords: 'Practice these words',
} as const

/** "1 due word" / "12 due words". */
export const plural = (n: number, one: string, many: string = `${one}s`): string => (n === 1 ? one : many)

/** Review button text: "Review 12 due words" (BUTTONS.nothingDue when n is 0). */
export const dueLabel = (n: number): string => (n > 0 ? `Review ${n} due ${plural(n, 'word')}` : BUTTONS.nothingDue)

/** Weak-words button text: "Practice 4 weak words" ("Practice weak words" when there are none). */
export const weakLabel = (n: number): string => (n > 0 ? `Practice ${n} weak ${plural(n, 'word')}` : 'Practice weak words')

/** Lesson-row button: Start, or Do again once the lesson is finished. */
export const lessonRowLabel = (finished: boolean): string => (finished ? BUTTONS.doAgain : BUTTONS.start)

/** Screen-reader name of a lesson button, starting with its visible text (WCAG 2.5.3). */
export const lessonRowName = (visible: string, book: number, lesson: number): string => `${visible}, Book ${book} lesson ${lesson}`

/** "1 lesson" / "5 lessons". */
export const lessonCount = (n: number): string => `${n} ${plural(n, 'lesson')}`

/** One-sentence helper text under the group headings on the Study screen. */
export const HELP = {
  review: 'Due words are scheduled for today. Weak words are the ones you often miss.',
  lessons: 'Words from ticked lessons are used in Review and Practice. Tap a lesson to see its words.',
} as const

/** The seven Settings pages (UI redesign plan, section 2.2): ids are stable (deep links, history state), titles are what people read. */
export const SETTINGS_PAGES = [
  { id: 'account', title: 'Account' },
  { id: 'goals', title: 'Daily goal and reminders' },
  { id: 'lessons', title: 'Lessons and books' },
  { id: 'sound', title: 'Sound and speech' },
  { id: 'display', title: 'Display' },
  { id: 'data', title: 'Your data' },
  { id: 'help', title: 'Help and about' },
] as const

export type SettingsPage = (typeof SETTINGS_PAGES)[number]['id']

export const settingsTitle = (page: SettingsPage): string => SETTINGS_PAGES.find((p) => p.id === page)!.title
