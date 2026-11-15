// Single source of truth for the user-facing vocabulary (UI redesign plan, section 3.2, "Wave 0").
// Components, unit tests and the e2e suites use these words, so a future rename is one edit here.
//
// Glossary (what each word means to the learner):
//   Lesson          The step-by-step lesson with audio (listen, tap, write, speak). Verbs: Start, Continue/Resume, Do again.
//                   Internally still "guided" (component, route, CSS and storage names are unchanged on purpose).
//   Review          Words that are due today, scheduled by spaced repetition. Button: "Review 12 due words".
//   Weak words      Words you often miss. Button: "Practice 4 weak words". (The owner kept "Weak words"; "Tricky words" was declined.)
//   Practice        A flashcard drill on one skill. Group heading "Practice by skill"; items are named by the skill
//                   (Pinyin, Meaning, Speaking, Writing, Flashcards, Sentences). Never "quiz" or "exercise" in the UI.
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
  tools: 'Tools',
  settings: 'Settings',
} as const

/** The Tools tab and its tools. Add a row to TOOL_LIST (and a case in components/ToolsView.tsx) for each new tool. */
export type ToolId = 'dictionary' | 'camera' | 'handwriting'
export const TOOL_LIST: { id: ToolId; title: string; sub: string; icon: string }[] = [
  { id: 'dictionary', title: 'Dictionary', sub: 'Every word in the books. Search by hanzi, pinyin or English.', icon: '字' },
  { id: 'camera', title: 'Camera', sub: 'Take a photo of Chinese text, then brush over it to read and translate it.', icon: '📷' },
  { id: 'handwriting', title: 'Handwriting', sub: 'Write characters with your finger and see their pinyin and meaning.', icon: '✍️' },
]

/** Text read out word by word (components/ReadOut.tsx), shared by Camera and Handwriting. AI-written wording, to be proofread by the owner. */
export const READ_OUT = {
  bookOnly: 'Only words from the books have meanings right now. Connect to the internet once to get the full dictionary.',
  showLegend: 'Show',
  pinyin: 'Pinyin',
  english: 'English',
  translationLabel: 'English translation',
  translating: 'Translating...',
  machine: 'Machine translation. It can be wrong, so check the words too.',
  failed: {
    offline: 'Translation needs the internet. The words still work: tap one to see its meaning.',
    busy: 'Too many translations at once. Please wait a minute and try again.',
    unavailable: "Translation isn't available right now. Tap a word to see its meaning.",
    tooLong: 'That is too much text to translate at once. Choose a shorter part.',
  },
  tapHint: 'Tap a word to see its pinyin and meaning. Words with a red outline are in your books.',
  unknown: 'This character is not in the dictionary. It may have been misread.',
  inBooks: (where: string) => `In your books: ${where}`,
  closeWord: 'Close',
} as const

/** The Camera tool (components/CameraTool.tsx). AI-written wording, to be proofread by the owner. */
export const CAMERA = {
  title: 'Camera',
  lead: 'Take a photo of printed Chinese, like a menu, a sign or a page. Your phone reads the characters. The photo never leaves your phone.',
  take: 'Take a photo',
  choose: 'Choose a photo',
  firstTime: 'The first time, TC Trainer downloads the reader and a dictionary (about 7 MB). After that it works without internet.',
  photoAlt: 'Your photo',
  brushHint: 'Brush your finger over the text you want. Tap a line to choose just that line.',
  selectAll: 'Choose all the text',
  chosen: (n: number) => `${n} ${n === 1 ? 'character' : 'characters'} chosen`,
  loading: (p?: number) => (p === undefined ? 'Getting the reader ready...' : `Getting the reader ready... ${Math.round(p * 100)}%`),
  reading: (p?: number) => (p === undefined ? 'Reading the text...' : `Reading the text... ${Math.round(p * 100)}%`),
  failed: "Couldn't read this photo. Please try again.",
  offlineFirst: 'The reader needs the internet the first time. Connect and try again.',
  notImage: "That file isn't a photo. Please choose a picture.",
  nothing: 'No Chinese characters were found. Try a closer photo, with the text straight and well lit.',
  zoomGroup: 'Zoom',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  zoomHint: 'Pinch or use + and − to zoom. Characters missing? Zoom in on them and tap "Read this part again".',
  readAgain: 'Read this part again',
  readingAgain: 'Reading this part again...',
  readAgainDone: (more: number) => (more > 0 ? `Found ${more} more ${more === 1 ? 'character' : 'characters'}.` : 'Read again. No more characters were found there.'),
  fixSummary: 'Fix the text',
  fixLabel: 'Chosen text',
  fixHint: 'If a character was misread, correct it here. The words and translation update as you type.',
} as const

/** The Handwriting tool (components/HandwritingTool.tsx). AI-written wording, to be proofread by the owner. */
export const HANDWRITING = {
  title: 'Handwriting',
  firstTime: 'The first time, TC Trainer downloads the character shapes (about 1 MB). After that it works without internet.',
  loading: 'Getting the character shapes ready...',
  offlineFirst: 'Handwriting needs the internet the first time. Connect and try again.',
  failed: "Couldn't load the character shapes. Please try again.",
  retry: 'Try again',
  yourText: 'Your text',
  pad: 'Writing square. Draw one character with your finger or mouse.',
  candidates: 'Closest characters',
  candidatesHint: 'Draw a character and the closest matches appear here.',
  add: (ch: string) => `Add ${ch}`,
  undoStroke: 'Undo stroke',
  clearPad: 'Clear square',
  deleteLast: 'Delete last character',
  clearAll: 'Clear all',
  punctuation: 'Punctuation',
  addMark: (m: string) => `Add ${m}`,
} as const

/** The Study tab's three parts (components/Home.tsx), each one screen. */
export type StudyTab = 'today' | 'practice' | 'lessons'
export const STUDY_TABS: Record<StudyTab, string> & { label: string } = {
  label: 'Study',
  today: 'Today',
  practice: 'Practice',
  lessons: 'Lessons',
}

export const TOOLS = {
  back: 'Back to Tools',
  backShort: 'Tools',
  dictionary: 'Dictionary',
  dictionaryLead: 'Every word from the books. Tap ▶ to hear a word.',
  search: 'Search',
  searchHint: 'For example 好, hao or good',
  searchIn: 'Search in',
  books: 'Books',
  allBooks: 'All books',
  lesson: 'Lesson',
  allLessons: 'All lessons',
  sort: 'Sort by',
  closestFirst: 'Closest matches first',
  clear: 'Clear all',
  filters: 'Filters',
  filtersLabel: (on: number) => (on ? `Filters, ${on} on` : 'Filters'),
  done: 'Done',
  clearFilters: 'Clear filters',
  noMatch: 'No words match. Try fewer letters, or search in All.',
  showMore: (next: number, left: number) => `Show ${next} more (${left} left)`,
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

/**
 * Teacher access (UI redesign plan, section 4.2a/b): the signed-out "For teachers" page, the Friends "Are you a teacher?" card
 * and the owner's request list. All AI-written wording, to be proofread by the owner.
 */
export const TEACHER_ACCESS = {
  // The "For teachers" page.
  pageTitle: 'For teachers',
  pageLead: 'Run a class group: see who practised this week and choose the lessons you want everyone to do.',
  canDoHeading: 'What you can do',
  canDo: [
    'Create a class group.',
    'Share an invite link. Students join with one tap.',
    "Choose this week's lessons for the group.",
  ],
  stepsHeading: 'How to get started',
  steps: [
    { title: 'Sign in', detail: 'Use your email. We send you a code.' },
    { title: 'Ask for teacher access', detail: 'The owner turns on class tools for your email.' },
    { title: 'Create a group and share the link', detail: 'Students join with one tap. They do not need your email.' },
  ],
  privacy: 'Students see only a nickname, emoji and weekly points. Never their email.',
  signInButton: 'Sign in as a teacher',
  signedInLead: 'You are signed in. The next step is on the Friends tab.',
  openFriends: 'Go to Friends',
  noFriends: 'The Friends tab is not available right now. Try again later.',
  accountsOff: 'Teacher groups need an account, and accounts are not switched on right now.',
  alreadyTeacher: 'You already have teacher access. Your groups are on the Friends tab.',
  guideLink: 'Teacher guide (PDF)',
  requestGuideLink: 'Video guide: how to ask for teacher access',
  helpLink: 'Help and guides',
  back: 'Back',
  // Links into the page.
  introLink: 'Teaching a class? Find out how to create a group',
  helpRow: 'Teaching a class? How to create a group',
  friendsLink: 'How teacher access works',
  // The Friends card.
  cardHeading: 'Are you a teacher?',
  cardIntro: 'Class tools are switched on by the TC Trainer owner, for your email address.',
  signedInAs: (email: string) => `Signed in as ${email}`,
  ask: 'Ask for teacher access',
  noteLabel: 'A note for the owner (optional)',
  noteHint: 'For example, your school and class. Up to 300 characters.',
  noteCount: (n: number) => `${n} of 300 characters`,
  send: 'Send request',
  cancel: 'Cancel',
  sending: 'Sending...',
  sent: 'Your request was sent.',
  pending: 'Your request was sent. The owner will look at it soon. When it is approved, this tab changes by itself.',
  pendingNote: 'Your note:',
  checkAgain: 'Check again',
  stillWaiting: 'Still waiting for the owner.',
  declinedShort: 'The request was not approved.',
  approvedShort: 'Teacher access is on.',
  declined: 'The owner has not switched on class tools for this account. If you think this is a mistake, you can ask again.',
  askAgain: 'Ask again',
  approved: 'Teacher access is on. Your group tools are ready.',
  showTools: 'Show my group tools',
  noteBad: 'Please use letters, numbers and simple punctuation in the note, and keep it under 300 characters.',
  rate: 'You have asked a few times today. Please try again tomorrow.',
  failed: 'Something went wrong. Please try again.',
  network: "Couldn't reach the server. Check your connection and try again.",
  // The owner's list (Settings > Account > Admins).
  listHeading: 'Teacher requests',
  listCount: (n: number) => (n === 0 ? 'No requests waiting' : n === 1 ? '1 request waiting' : `${n} requests waiting`),
  listEmpty: 'No one is waiting. New requests show up here.',
  listLoading: 'Loading requests...',
  listNote: 'People who asked for teacher access. Approving makes them an admin, so they can create groups. You see their full email and note; nobody else does.',
  approve: 'Approve',
  decline: 'Decline',
  noNote: 'No note.',
  approvedMsg: (who: string) => `${who} is now an admin.`,
  declinedMsg: (who: string) => `Declined the request from ${who}.`,
  listFailed: "Couldn't load the requests. Please try again.",
  actionFailed: "Couldn't save that. Please try again.",
  alreadyDecided: 'That request was already handled. The list is updated.',
  adminsFull: 'You have reached the most admins you can have.',
} as const

/** The six skill drills. `Exercise` ids in lib/exercises.ts stay `pinyin | meaning | speaking | writing | flashcards`; Sentences (tap the words into order) is its own drill, see SENTENCE_DRILL. */
export const SKILL_DRILLS = {
  pinyin: 'Pinyin',
  meaning: 'Meaning',
  speaking: 'Speaking',
  writing: 'Writing',
  flashcards: 'Flashcards',
  sentences: 'Sentences',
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

/** Friends admin pages: "Admin tools" and its sub-pages, and the owner's "Super admin tools". Calm, plain wording; AI-written, to be proofread by the owner. */
export const ADMIN = {
  tools: 'Admin tools',
  toolsSub: 'Members, weekly lessons and the invite link',
  backToFriends: 'Back to Friends',
  backToTools: 'Back to Admin tools',
  groupLabel: 'Group',
  members: 'Members',
  weekly: 'Weekly lessons',
  weeklySub: "Choose the lessons your group practices",
  invite: 'Invite link and code',
  inviteSub: 'Share or copy the link, or make a new code',
  loadingMembers: 'Loading members...',
  membersLoaded: (n: number) => `${n} ${n === 1 ? 'member' : 'members'}.`,
  membersFailed: "Couldn't load the members.",
  retry: 'Try again',
  noMembers: 'Nobody is in this group yet.',
  underReview: 'Score under review',
  gettingStarted: 'Getting started',
  hideStarted: 'Hide this',
  startedCreate: 'Use Create a group below.',
  loadingInvite: 'Loading the invite link...',
  rotateCode: 'Rotate code',
  rotated: 'New code made. The old code and link no longer work.',
  noLink: 'This group was made before invite links existed. Rotate the code once to get a link you can share.',
  noGroups: 'No groups yet.',
  loadingGroups: 'Loading groups...',
  superNote: 'You can see and manage every group, including ones you are not in.',
} as const

export const SUPER = {
  tools: 'Super admin tools',
  toolsSub: 'Everyone who has registered, read-only',
  back: 'Back to Friends',
  search: 'Search by email or nickname',
  sort: 'Sort by',
  sortNewest: 'Newest first',
  sortActive: 'Last active',
  loading: 'Loading people...',
  failed: "Couldn't load the people.",
  retry: 'Try again',
  none: 'Nobody matches that search.',
  prev: 'Previous page',
  next: 'Next page',
  privacy: 'Only you can see this page. Emails are never shown to anyone else.',
  standing: {
    listed: 'On the board',
    listed_no_score: 'On the board with 0 XP this week (no score yet)',
    listed_no_profile: 'On the board with a made-up nickname (no profile yet)',
    listed_flagged: "On the board. This week's score is under review.",
  },
  overall: {
    listed: 'On a board',
    no_group: 'Not in any group',
  },
  request: { pending: 'Teacher access: waiting', approved: 'Teacher access: approved', declined: 'Teacher access: declined' },
} as const
