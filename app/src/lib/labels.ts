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

import { L, tr } from './i18n'

export const TABS = L({
  study: 'Study',
  progress: 'Progress',
  friends: 'Friends',
  tools: 'Tools',
  settings: 'Settings',
} as const, {
  study: '學習',
  progress: '進度',
  friends: '朋友',
  tools: '工具',
  settings: '設定',
})

/** The Tools tab and its tools. Add a row to TOOL_LIST (and a case in components/ToolsView.tsx) for each new tool. */
export type ToolId = 'dictionary' | 'camera' | 'handwriting'
export const TOOL_LIST: { id: ToolId; title: string; sub: string; icon: string }[] = [
  { id: 'dictionary', title: tr('Dictionary', '字典'), sub: tr('Every word in the books. Search by hanzi, pinyin or English.', '課本裡的所有單字。可以用漢字、拼音或英文搜尋。'), icon: '字' },
  { id: 'camera', title: tr('Camera', '相機'), sub: tr('Take a photo of Chinese text, then brush over it to read and translate it.', '拍下中文文字，再用手指刷過文字來閱讀和翻譯。'), icon: '📷' },
  { id: 'handwriting', title: tr('Handwriting', '手寫'), sub: tr('Write characters with your finger and see their pinyin and meaning.', '用手指寫字，看它的拼音和意思。'), icon: '✍️' },
]

/** Text read out word by word (components/ReadOut.tsx), shared by Camera and Handwriting. AI-written wording, to be proofread by the owner. */
export const READ_OUT = L({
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
} as const, {
  bookOnly: '目前只有課本裡的單字有意思。連上網路一次，就能取得完整的字典。',
  showLegend: '顯示',
  pinyin: '拼音',
  english: '英文',
  translationLabel: '英文翻譯',
  translating: '翻譯中...',
  machine: '這是機器翻譯，可能會有錯，也請看看單字。',
  failed: {
    offline: '翻譯需要網路。單字還是可以用：點一下就能看到意思。',
    busy: '同時翻譯太多了。請等一分鐘再試一次。',
    unavailable: '現在無法翻譯。點一下單字可以看到意思。',
    tooLong: '一次要翻譯的文字太多了。請選短一點的部分。',
  },
  tapHint: '點一下單字，看它的拼音和意思。有紅框的單字在你的課本裡。',
  unknown: '這個字不在字典裡，可能是讀錯了。',
  inBooks: (where: string) => `在你的課本裡：${where}`,
  closeWord: '關閉',
})

/** The Camera tool (components/CameraTool.tsx). AI-written wording, to be proofread by the owner. */
export const CAMERA = L({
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
} as const, {
  title: '相機',
  lead: '拍下印刷的中文，例如菜單、招牌或課本。手機會讀出上面的字。照片不會離開你的手機。',
  take: '拍照',
  choose: '選擇照片',
  firstTime: '第一次使用時，TC Trainer 會下載讀字工具和字典（大約 7 MB）。之後不用網路也能用。',
  photoAlt: '你的照片',
  brushHint: '用手指刷過你要的文字。點一行就只選那一行。',
  selectAll: '選擇全部文字',
  chosen: (n: number) => `已選 ${n} 個字`,
  loading: (p?: number) => (p === undefined ? '正在準備讀字工具...' : `正在準備讀字工具... ${Math.round(p * 100)}%`),
  reading: (p?: number) => (p === undefined ? '正在讀取文字...' : `正在讀取文字... ${Math.round(p * 100)}%`),
  failed: '無法讀取這張照片，請再試一次。',
  offlineFirst: '第一次使用讀字工具需要網路。請連上網路再試一次。',
  notImage: '這個檔案不是照片，請選一張圖片。',
  nothing: '沒有找到中文字。請拍近一點，讓文字擺正、光線充足。',
  zoomGroup: '縮放',
  zoomIn: '放大',
  zoomOut: '縮小',
  zoomHint: '用兩指縮放，或按 + 和 −。有字沒讀到？放大那個地方，再點「重新讀這一部分」。',
  readAgain: '重新讀這一部分',
  readingAgain: '正在重新讀這一部分...',
  readAgainDone: (more: number) => (more > 0 ? `多找到 ${more} 個字。` : '已重新讀取，那裡沒有找到更多的字。'),
  fixSummary: '修改文字',
  fixLabel: '選取的文字',
  fixHint: '如果有字讀錯了，可以在這裡修改。單字和翻譯會跟著更新。',
})

/** The Handwriting tool (components/HandwritingTool.tsx). AI-written wording, to be proofread by the owner. */
export const HANDWRITING = L({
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
} as const, {
  title: '手寫',
  firstTime: '第一次使用時，TC Trainer 會下載字形資料（大約 1 MB）。之後不用網路也能用。',
  loading: '正在準備字形資料...',
  offlineFirst: '第一次使用手寫需要網路。請連上網路再試一次。',
  failed: '無法載入字形資料，請再試一次。',
  retry: '再試一次',
  yourText: '你的文字',
  pad: '寫字格。用手指或滑鼠寫一個字。',
  candidates: '最接近的字',
  candidatesHint: '寫一個字，最接近的字會出現在這裡。',
  add: (ch: string) => `加入 ${ch}`,
  undoStroke: '復原一筆',
  clearPad: '清除寫字格',
  deleteLast: '刪除最後一個字',
  clearAll: '全部清除',
  punctuation: '標點符號',
  addMark: (m: string) => `加入 ${m}`,
})

/** The Study tab's three parts (components/Home.tsx), each one screen. */
export type StudyTab = 'today' | 'practice' | 'lessons'
export const STUDY_TABS: Record<StudyTab, string> & { label: string } = tr({
  label: 'Study',
  today: 'Today',
  practice: 'Practice',
  lessons: 'Lessons',
}, {
  label: '學習',
  today: '今天',
  practice: '練習',
  lessons: '課程',
})

export const TOOLS = L({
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
} as const, {
  back: '返回工具',
  backShort: '工具',
  dictionary: '字典',
  dictionaryLead: '課本裡的所有單字。點 ▶ 聽發音。',
  search: '搜尋',
  searchHint: '例如 好、hao 或 good',
  searchIn: '搜尋範圍',
  books: '課本',
  allBooks: '所有課本',
  lesson: '課',
  allLessons: '所有課',
  sort: '排序方式',
  closestFirst: '最接近的在前面',
  clear: '全部清除',
  filters: '篩選',
  filtersLabel: (on: number) => (on ? `篩選（已開 ${on} 個）` : '篩選'),
  done: '完成',
  clearFilters: '清除篩選',
  noMatch: '沒有符合的單字。試試少打幾個字母，或在「全部」裡搜尋。',
  showMore: (next: number, left: number) => `再顯示 ${next} 個（還有 ${left} 個）`,
})

export const TERMS = L({
  lesson: 'Lesson',
  lessons: 'Lessons',
  review: 'Review',
  weakWords: 'Weak words',
  practice: 'Practice',
  practiceBySkill: 'Practice by skill',
  caughtUp: 'Caught up',
  group: 'Group',
} as const, {
  lesson: '課程',
  lessons: '課程',
  review: '複習',
  weakWords: '易錯字',
  practice: '練習',
  practiceBySkill: '依技能練習',
  caughtUp: '都完成了',
  group: '群組',
})

/** The weekly lessons a teacher chooses for a group (UI redesign plan, section 4: "This week's lessons", not "weekly focus"). */
export const WEEKLY = L({
  thisWeeksLessons: "This week's lessons",
  tool: 'Weekly lessons',
  save: 'Save lessons',
  saved: 'Lessons saved.',
  showToGroup: 'Show weekly lessons to this group',
} as const, {
  thisWeeksLessons: '本週課程',
  tool: '每週課程',
  save: '儲存課程',
  saved: '課程已儲存。',
  showToGroup: '讓這個群組看到每週課程',
})

/** The teacher's "Your groups" view on the Friends tab (UI redesign plan, section 4.2c). */
export const TEACHER = L({
  heading: 'Your groups',
  createGroup: 'Create a group',
  shareInvite: 'Share invite link',
  manageGroup: 'Manage group',
  chooseLessons: 'Choose lessons',
  hideChecklist: 'Hide this',
  joinWithCode: 'Join with a code',
  joinDifferent: 'Join a different group with a code',
  steps: ['Create a group', 'Share the invite link', "Choose this week's lessons"],
} as const, {
  heading: '你的群組',
  createGroup: '建立群組',
  shareInvite: '分享邀請連結',
  manageGroup: '管理群組',
  chooseLessons: '選擇課程',
  hideChecklist: '隱藏',
  joinWithCode: '用代碼加入',
  joinDifferent: '用代碼加入其他群組',
  steps: ['建立群組', '分享邀請連結', '選擇本週課程'],
})

/**
 * Teacher access (UI redesign plan, section 4.2a/b): the signed-out "For teachers" page, the Friends "Are you a teacher?" card
 * and the owner's request list. All AI-written wording, to be proofread by the owner.
 */
export const TEACHER_ACCESS = L({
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
} as const, {
  pageTitle: '給老師',
  pageLead: '經營一個班級群組：看看這週誰練習了，並選擇你希望大家做的課程。',
  canDoHeading: '你可以做什麼',
  canDo: [
    '建立班級群組。',
    '分享邀請連結。學生點一下就能加入。',
    '為群組選擇本週課程。',
  ],
  stepsHeading: '如何開始',
  steps: [
    { title: '登入', detail: '用你的電子郵件登入，我們會寄驗證碼給你。' },
    { title: '申請老師權限', detail: '擁有者會為你的電子郵件開啟班級工具。' },
    { title: '建立群組並分享連結', detail: '學生點一下就能加入，不需要知道你的電子郵件。' },
  ],
  privacy: '學生只會看到暱稱、表情符號和每週點數，絕對看不到電子郵件。',
  signInButton: '以老師身分登入',
  signedInLead: '你已經登入。下一步在「朋友」分頁。',
  openFriends: '前往朋友',
  noFriends: '「朋友」分頁現在無法使用，請稍後再試。',
  accountsOff: '老師群組需要帳號，但帳號功能目前沒有開啟。',
  alreadyTeacher: '你已經有老師權限。你的群組在「朋友」分頁。',
  guideLink: '老師指南（PDF）',
  requestGuideLink: '影片指南：如何申請老師權限',
  helpLink: '說明與指南',
  back: '返回',
  introLink: '你在教課嗎？了解如何建立群組',
  helpRow: '你在教課嗎？如何建立群組',
  friendsLink: '老師權限怎麼運作',
  cardHeading: '你是老師嗎？',
  cardIntro: '班級工具由 TC Trainer 擁有者為你的電子郵件開啟。',
  signedInAs: (email: string) => `已登入：${email}`,
  ask: '申請老師權限',
  noteLabel: '給擁有者的留言（選填）',
  noteHint: '例如你的學校和班級。最多 300 個字。',
  noteCount: (n: number) => `${n} / 300 個字`,
  send: '送出申請',
  cancel: '取消',
  sending: '傳送中...',
  sent: '你的申請已送出。',
  pending: '你的申請已送出，擁有者很快會查看。核准後，這個分頁會自動更新。',
  pendingNote: '你的留言：',
  checkAgain: '再檢查一次',
  stillWaiting: '還在等擁有者處理。',
  declinedShort: '申請沒有通過。',
  approvedShort: '老師權限已開啟。',
  declined: '擁有者沒有為這個帳號開啟班級工具。如果你覺得有誤，可以再申請一次。',
  askAgain: '再申請一次',
  approved: '老師權限已開啟，你的群組工具準備好了。',
  showTools: '顯示我的群組工具',
  noteBad: '留言請使用文字、數字和簡單的標點符號，並少於 300 個字。',
  rate: '你今天已經申請好幾次了，請明天再試。',
  failed: '發生錯誤，請再試一次。',
  network: '連不上伺服器，請檢查網路連線後再試一次。',
  listHeading: '老師權限申請',
  listCount: (n: number) => (n === 0 ? '沒有待處理的申請' : `${n} 個申請待處理`),
  listEmpty: '目前沒有人在等待。新的申請會出現在這裡。',
  listLoading: '正在載入申請...',
  listNote: '申請老師權限的人。核准後他們會成為管理員，可以建立群組。你看得到他們完整的電子郵件和留言，其他人都看不到。',
  approve: '核准',
  decline: '拒絕',
  noNote: '沒有留言。',
  approvedMsg: (who: string) => `${who} 現在是管理員了。`,
  declinedMsg: (who: string) => `已拒絕 ${who} 的申請。`,
  listFailed: '無法載入申請，請再試一次。',
  actionFailed: '無法儲存，請再試一次。',
  alreadyDecided: '這個申請已經處理過了，清單已更新。',
  adminsFull: '管理員人數已達上限。',
})

/** The six skill drills. `Exercise` ids in lib/exercises.ts stay `pinyin | meaning | speaking | writing | flashcards`; Sentences (tap the words into order) is its own drill, see SENTENCE_DRILL. */
export const SKILL_DRILLS = L({
  pinyin: 'Pinyin',
  meaning: 'Meaning',
  speaking: 'Speaking',
  writing: 'Writing',
  flashcards: 'Flashcards',
  sentences: 'Sentences',
} as const, {
  pinyin: '拼音',
  meaning: '意思',
  speaking: '口說',
  writing: '書寫',
  flashcards: '字卡',
  sentences: '句子',
})

export const BUTTONS = L({
  startLesson: 'Start lesson',
  start: 'Start',
  continue: 'Continue',
  doAgain: 'Do again',
  startOver: 'Start over',
  practiceThisLesson: 'Practice this lesson',
  nothingDue: 'Nothing due',
} as const, {
  startLesson: '開始上課',
  start: '開始',
  continue: '繼續',
  doAgain: '再做一次',
  startOver: '重新開始',
  practiceThisLesson: '練習這一課',
  nothingDue: '沒有要複習的字',
})

/** Headings and card titles that name a screen part. */
export const HEADINGS = {
  lessonCard: tr('Lesson', '課程'),
  lessonPageH1: tr('Lesson', '課程'),
  review: TERMS.review,
  practiceBySkill: TERMS.practiceBySkill,
  lessons: TERMS.lessons,
  practicePrevious: tr('Practice a previous lesson', '練習之前的課程'),
  practiceTheseWords: tr('Practice these words', '練習這些單字'),
} as const

/** "1 due word" / "12 due words". */
export const plural = (n: number, one: string, many: string = `${one}s`): string => (n === 1 ? one : many)

/** Review button text: "Review 12 due words" (BUTTONS.nothingDue when n is 0). */
export const dueLabel = (n: number): string => (n > 0 ? tr(`Review ${n} due ${plural(n, 'word')}`, `複習 ${n} 個到期單字`) : BUTTONS.nothingDue)

/** Weak-words button text: "Practice 4 weak words" ("Practice weak words" when there are none). */
export const weakLabel = (n: number): string => (n > 0 ? tr(`Practice ${n} weak ${plural(n, 'word')}`, `練習 ${n} 個易錯字`) : tr('Practice weak words', '練習易錯字'))

/** Lesson-row button: Start, or Do again once the lesson is finished. */
export const lessonRowLabel = (finished: boolean): string => (finished ? BUTTONS.doAgain : BUTTONS.start)

/** Screen-reader name of a lesson button, starting with its visible text (WCAG 2.5.3). */
export const lessonRowName = (visible: string, book: number, lesson: number): string => tr(`${visible}, Book ${book} lesson ${lesson}`, `${visible}，第 ${book} 冊第 ${lesson} 課`)

/** "1 lesson" / "5 lessons". */
export const lessonCount = (n: number): string => tr(`${n} ${plural(n, 'lesson')}`, `${n} 課`)

/** One-sentence helper text under the group headings on the Study screen. */
export const HELP = L({
  review: 'Due words are scheduled for today. Weak words are the ones you often miss.',
  lessons: 'Words from ticked lessons are used in Review and Practice. Tap a lesson to see its words.',
} as const, {
  review: '到期單字是今天要複習的字。易錯字是你常答錯的字。',
  lessons: '勾選的課程裡的單字會用在複習和練習。點一課可以看它的單字。',
})

/** The eight Settings pages (UI redesign plan, section 2.2): ids are stable (deep links, history state), titles are what people read. */
export const SETTINGS_PAGES = [
  { id: 'account', title: tr('Account', '帳號') },
  { id: 'goals', title: tr('Daily goal and reminders', '每日目標與提醒') },
  { id: 'lessons', title: tr('Lessons and books', '課程與課本') },
  { id: 'sound', title: tr('Sound and speech', '聲音與語音') },
  { id: 'display', title: tr('Display', '顯示') },
  { id: 'language', title: tr('Language', '語言') },
  { id: 'data', title: tr('Your data', '你的資料') },
  { id: 'help', title: tr('Help and about', '說明與關於') },
] as const

export type SettingsPage = (typeof SETTINGS_PAGES)[number]['id']

export const settingsTitle = (page: SettingsPage): string => SETTINGS_PAGES.find((p) => p.id === page)!.title

/** Friends admin pages: "Admin tools" and its sub-pages, and the owner's "Super admin tools". Calm, plain wording; AI-written, to be proofread by the owner. */
export const ADMIN = L({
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
} as const, {
  tools: '管理工具',
  toolsSub: '成員、每週課程和邀請連結',
  backToFriends: '返回朋友',
  backToTools: '返回管理工具',
  groupLabel: '群組',
  members: '成員',
  weekly: '每週課程',
  weeklySub: '選擇你的群組要練習的課程',
  invite: '邀請連結和代碼',
  inviteSub: '分享或複製連結，或產生新代碼',
  loadingMembers: '正在載入成員...',
  membersLoaded: (n: number) => `${n} 位成員。`,
  membersFailed: '無法載入成員。',
  retry: '再試一次',
  noMembers: '這個群組還沒有人。',
  underReview: '分數審核中',
  gettingStarted: '開始使用',
  hideStarted: '隱藏',
  startedCreate: '使用下方的「建立群組」。',
  loadingInvite: '正在載入邀請連結...',
  rotateCode: '更換代碼',
  rotated: '已產生新代碼。舊的代碼和連結不能再用了。',
  noLink: '這個群組是在有邀請連結之前建立的。更換一次代碼，就能取得可以分享的連結。',
  noGroups: '還沒有群組。',
  loadingGroups: '正在載入群組...',
  superNote: '你可以查看和管理每個群組，包括你沒有加入的群組。',
})

export const SUPER = L({
  tools: 'Super admin tools',
  toolsSub: 'People, feedback, admins, invites and teacher requests',
  back: 'Back to Friends',
  backToTools: 'Back to Super admin tools',
  people: 'People',
  peopleSub: 'Everyone who has registered, read-only',
  feedback: 'Feedback',
  feedbackSub: 'Messages people sent from the app',
  feedbackUnread: (n: number) => (n === 0 ? 'No unread messages' : `${n} unread`),
  admins: 'Admins and teacher requests',
  adminsSub: 'Who can manage groups, and requests for teacher access',
  invites: 'Admin invites',
  invitesSub: 'One-time links that make someone an admin',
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
} as const, {
  tools: '超級管理工具',
  toolsSub: '使用者、意見回饋、管理員、邀請和老師權限申請',
  back: '返回朋友',
  backToTools: '返回超級管理工具',
  people: '使用者',
  peopleSub: '所有註冊的人，唯讀',
  feedback: '意見回饋',
  feedbackSub: '大家從應用程式傳來的訊息',
  feedbackUnread: (n: number) => (n === 0 ? '沒有未讀的訊息' : `${n} 則未讀`),
  admins: '管理員和老師權限申請',
  adminsSub: '誰可以管理群組，以及老師權限的申請',
  invites: '管理員邀請',
  invitesSub: '讓人成為管理員的一次性連結',
  search: '用電子郵件或暱稱搜尋',
  sort: '排序方式',
  sortNewest: '最新的在前',
  sortActive: '最近活動',
  loading: '正在載入使用者...',
  failed: '無法載入使用者。',
  retry: '再試一次',
  none: '沒有符合搜尋的人。',
  prev: '上一頁',
  next: '下一頁',
  privacy: '只有你看得到這一頁。電子郵件絕不會顯示給其他人。',
  standing: {
    listed: '在排行榜上',
    listed_no_score: '在排行榜上，本週 0 XP（還沒有分數）',
    listed_no_profile: '在排行榜上，使用系統產生的暱稱（還沒有個人資料）',
    listed_flagged: '在排行榜上。本週分數審核中。',
  },
  overall: {
    listed: '在排行榜上',
    no_group: '沒有加入任何群組',
  },
  request: { pending: '老師權限：等待中', approved: '老師權限：已核准', declined: '老師權限：已拒絕' },
})

/**
 * "So close!": a nearly right answer gets one more try before it counts (lib/lesson/grade.ts Verdict.almost), in lessons
 * and in the Pinyin and Sentences practice. AI-written wording, to be proofread by the owner.
 */
export const ALMOST = L({
  title: 'So close!',
  tones: 'The words are right. Check one or two tones.',
  order: 'Nearly there. One word is off or out of place.',
  shuffled: 'All the right words. Check the order.',
  tryAgain: 'Try again',
} as const, {
  title: '好接近了！',
  tones: '音都對了，再檢查一兩個聲調。',
  order: '差一點！有一個詞不對或位置不對。',
  shuffled: '詞都對了，再檢查一下順序。',
  tryAgain: '再試一次',
})

/** The combo badge: every fifth right answer in a row (lib/combo.ts, components/ComboBadge.tsx). AI-written wording. */
export const COMBO = L({
  inARow: (n: number) => `${n} in a row!`,
} as const, {
  inARow: (n: number) => `連續答對 ${n} 題！`,
})
