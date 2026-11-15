const EMAIL = { text: 'Email address', sel: 'label.acct-field' }

// The Account page is not translated yet: in the Chinese guide its buttons keep their English labels (named in 「」).
export default {
  id: 'sign-in',
  title: 'Sign in to keep your progress on every device',
  audience: 'both',
  for: 'everyone',   // who the app shows it to: 'everyone' | 'teachers' (admin/super accounts; UI-level only, the files are public)
  summary: 'Use your email to save your progress and open it on a second phone or computer.',
  zh: {
    title: '登入，在每台裝置上保留你的進度',
    summary: '用你的 Email 儲存進度，在第二支手機或電腦上也能打開。',
  },
  fake: { signedIn: false, leaderboard: false },
  steps: [
    {
      caption: 'Tap Settings.',
      detail: 'An account is optional. The app works without one.',
      zh: { caption: '點「設定」。', detail: '帳號不是必要的。沒有帳號也能用 App。' },
      shot: 'settings', tap: { text: 'Settings', sel: 'nav.tabs button', exact: true, zh: '設定' },
    },
    {
      caption: 'Tap Account.',
      zh: { caption: '點「帳號」。' },
      shot: 'account', tap: { text: 'Account', sel: '.settings-row', zh: '帳號' },
    },
    {
      caption: 'Tap the Email address box and type your email.',
      detail: 'Use your own email. We only use it to send you a sign-in code.',
      zh: { caption: '點「Email address」欄位，輸入你的 Email。', detail: '請用你自己的 Email。我們只用它寄登入碼給你。' },
      shot: 'email', tap: EMAIL,
      action: async (h) => { await h.page.keyboard.type('maria.demo@example.com', { delay: h.video ? 80 : 0 }); await h.hold(400) },
    },
    {
      caption: 'Tick the box: I am 13 or older.',
      detail: 'Accounts are for people aged 13 and over.',
      zh: { caption: '勾選「I am 13 or older」，表示你滿 13 歲。', detail: '帳號只給 13 歲以上的人使用。' },
      shot: 'age', tap: { text: 'I am 13 or older', sel: 'label.acct-check' },
    },
    {
      caption: 'Tap Send code.',
      zh: { caption: '點「Send code」。' },
      shot: 'send', tap: { text: 'Send code' },
    },
    {
      caption: 'Open your email. Find the 6 numbers. Type them here.',
      detail: 'The email comes from TC Trainer. Look in your spam folder if you cannot see it. The code stops working after a short time. When all 6 numbers are in, you are signed in.',
      zh: { caption: '打開你的 Email，找到 6 個數字，輸入在這裡。', detail: '信是 TC Trainer 寄的。如果找不到，請看看垃圾郵件。登入碼過一下子就會失效。6 個數字都輸入後，就登入了。' },
      shot: 'code', tap: 'input.acct-code',
      action: async (h) => { await h.page.keyboard.type('123456', { delay: h.video ? 120 : 0 }); await h.hold(400) },
    },
    {
      caption: 'You are signed in. Your progress now saves to your account.',
      zh: { caption: '你已經登入了。你的進度現在會存到帳號裡。' },
      shot: 'signedin', highlight: '.account',
      before: (h) => h.waitText(/Signed in as/),
    },
    {
      caption: 'Sync now saves your progress and fetches progress from your other devices.',
      detail: 'It also happens by itself when you have internet. You only need Sync now if you want it right away.',
      zh: { caption: '「Sync now」會儲存進度，並取得其他裝置上的進度。', detail: '有網路時它也會自動同步。只有想馬上同步時才需要點「Sync now」。' },
      shot: 'sync', tap: { text: 'Sync now' },
    },
    {
      caption: 'On a second phone or computer, open TC Trainer, tap Settings, then Account. Sign in with the same email.',
      detail: 'Your lessons, words and streak come across. Use the same email on every device.',
      zh: { caption: '在第二台裝置打開 TC Trainer，點「設定」、「帳號」，用同一個 Email 登入。', detail: '你的課程、單字和連續天數都會帶過來。每台裝置都用同一個 Email。' },
      shot: 'second', highlight: '.account',
    },
  ],
}
