// How to ask for teacher access. The one teacher-related guide that EVERYONE may see (for: 'everyone'); the teacher guide itself is
// teachers-only. Demo data only: the fake backend's sign-in code is 123456, and the "owner" approves through the fake's decideMe hook.
// Translated so far: the Help link (說明). The For teachers page, sign-in and the Friends card are still English (named in 「」).
const EMAIL = { text: 'Email address', sel: 'label.acct-field' }

export default {
  id: 'request-teacher-access',
  title: 'How to ask for teacher access',
  audience: 'teacher',
  audienceLabel: 'For anyone who wants to run a class',
  for: 'everyone',   // who the app shows it to: 'everyone' | 'teachers' (admin/super accounts; UI-level only, the files are public)
  summary: 'Sign in, ask the owner for teacher access with a short note, and see what happens when it is approved.',
  zh: {
    title: '怎麼申請老師權限',
    summary: '登入後，附上一段簡短的說明向負責人申請老師權限，看看通過後會發生什麼。',
  },
  fake: { leaderboard: true, signedIn: false, customNames: true, role: 'user' },
  steps: [
    {
      caption: 'Open TC Trainer and tap Help at the top of the Study page.',
      detail: 'You can also tap Teaching a class? on the welcome screen the first time you open the app.',
      zh: { caption: '打開 TC Trainer，點「學習」頁上面的「說明」。', detail: '第一次打開 App 時，也可以在歡迎畫面點「Teaching a class?」。' },
      shot: 'help', tap: { text: 'Help', sel: 'header.top .help-link', exact: true, zh: '說明' },
    },
    {
      caption: 'Tap Teaching a class? How to create a group.',
      detail: 'This opens the For teachers page. It lists what a teacher can do.',
      zh: { caption: '點「Teaching a class? How to create a group」。', detail: '這會打開「For teachers」頁，上面列出老師可以做的事。' },
      shot: 'row', tap: { text: 'Teaching a class? How to create a group', sel: 'button' },
    },
    {
      caption: 'Tap Sign in as a teacher.',
      detail: 'Teacher access belongs to an account, so you sign in with your email first.',
      zh: { caption: '點「Sign in as a teacher」。', detail: '老師權限是跟著帳號的，所以要先用 Email 登入。' },
      shot: 'teachers', tap: { text: 'Sign in as a teacher', sel: 'button' },
    },
    {
      caption: 'Type your email and tick I am 13 or older.',
      detail: 'Use your own school or work email. We only use it to send you a sign-in code.',
      zh: { caption: '輸入你的 Email，再勾選「I am 13 or older」。', detail: '請用你自己的學校或工作 Email。我們只用它寄登入碼給你。' },
      shot: 'email', tap: EMAIL,
      action: async (h) => {
        await h.page.keyboard.type('teacher.demo@example.com', { delay: h.video ? 70 : 0 })
        await h.hold(300)
        await h.tap({ text: 'I am 13 or older', sel: 'label.acct-check' })
      },
    },
    {
      caption: 'Tap Send code. Then type the 6 numbers from your email.',
      detail: 'The email comes from TC Trainer. Look in your spam folder if you cannot see it.',
      zh: { caption: '點「Send code」，再輸入 Email 裡的 6 個數字。', detail: '信是 TC Trainer 寄的。如果找不到，請看看垃圾郵件。' },
      shot: 'send', tap: { text: 'Send code' },
      action: async (h) => {
        await h.waitFor('input.acct-code')
        await h.tap('input.acct-code')
        await h.page.keyboard.type('123456', { delay: h.video ? 110 : 0 })
        await h.hold(300)
      },
    },
    {
      caption: 'Tap Go to Friends.',
      zh: { caption: '點「Go to Friends」。' },
      shot: 'friends', tap: { text: 'Go to Friends', sel: 'button' },
      before: (h) => h.waitText(/You are signed in/),
    },
    {
      caption: 'Tap Ask for teacher access.',
      detail: 'You see this under Are you a teacher? at the bottom of the Friends tab.',
      zh: { caption: '點「Ask for teacher access」。', detail: '它在「朋友」分頁最下面的「Are you a teacher?」裡。' },
      shot: 'ask', tap: { text: 'Ask for teacher access', sel: 'button' },
      pos: 'top',   // the card is at the bottom of Friends: keep the caption off it
      before: (h) => h.waitText(/Are you a teacher/),
    },
    {
      caption: 'Type a short note for the owner. Say your school and class.',
      detail: 'The note is optional. The owner sees your email and this note, and nobody else does.',
      zh: { caption: '給負責人寫一段簡短的說明，寫上你的學校和班級。', detail: '說明可以不寫。只有負責人看得到你的 Email 和這段說明。' },
      pos: 'top',
      shot: 'note', tap: 'textarea',
      action: async (h) => { await h.page.keyboard.type('I teach Class 3B at Demo School.', { delay: h.video ? 60 : 0 }); await h.hold(300) },
    },
    {
      caption: 'Tap Send request.',
      zh: { caption: '點「Send request」。' },
      pos: 'top',
      shot: 'send-request', tap: { text: 'Send request', sel: 'button' },
    },
    {
      caption: 'Your request is waiting. The owner will look at it soon.',
      detail: 'You can keep using the app. Tap Check again any time to see if the owner has decided.',
      zh: { caption: '你的申請正在等待中，負責人很快就會看。', detail: '你可以繼續使用 App。隨時點「Check again」，看負責人決定了沒有。' },
      pos: 'top',
      shot: 'pending', highlight: '.ta-card',
      before: async (h) => { await h.waitFor('.ta-card[data-state="pending"]'); await h.reveal('.ta-card') },
    },
    {
      caption: 'When the owner approves, the Friends tab shows Create a group and Admin tools.',
      detail: 'Then you can create a group and share the invite link. See the Teacher guide for the next steps.',
      zh: { caption: '負責人通過後，「朋友」分頁會出現「建立群組」和「Admin tools」。', detail: '接著就可以建立群組、分享邀請連結。下一步請看老師手冊。' },
      pos: 'top',
      shot: 'approved', tap: { text: 'Check again', sel: 'button' },
      before: (h) => { h.fake.decideMe('approved') },
      action: async (h) => { await h.waitText(/Create a group|Admin tools|建立群組/); await h.hold(600) },
    },
  ],
}
