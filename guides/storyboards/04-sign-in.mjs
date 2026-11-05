const EMAIL = { text: 'Email address', sel: 'label.acct-field' }

export default {
  id: 'sign-in',
  title: 'Sign in to keep your progress on every device',
  audience: 'both',
  for: 'everyone',   // who the app shows it to: 'everyone' | 'teachers' (admin/super accounts; UI-level only, the files are public)
  summary: 'Use your email to save your progress and open it on a second phone or computer.',
  fake: { signedIn: false, leaderboard: false },
  steps: [
    {
      caption: 'Tap Settings.',
      detail: 'An account is optional. The app works without one.',
      shot: 'settings', tap: { text: 'Settings', sel: 'nav.tabs button', exact: true },
    },
    {
      caption: 'Tap Account.',
      shot: 'account', tap: { text: 'Account', sel: '.settings-row' },
    },
    {
      caption: 'Tap the Email address box and type your email.',
      detail: 'Use your own email. We only use it to send you a sign-in code.',
      shot: 'email', tap: EMAIL,
      action: async (h) => { await h.page.keyboard.type('maria.demo@example.com', { delay: h.video ? 80 : 0 }); await h.hold(400) },
    },
    {
      caption: 'Tick the box: I am 13 or older.',
      detail: 'Accounts are for people aged 13 and over.',
      shot: 'age', tap: { text: 'I am 13 or older', sel: 'label.acct-check' },
    },
    {
      caption: 'Tap Send code.',
      shot: 'send', tap: { text: 'Send code' },
    },
    {
      caption: 'Open your email. Find the 6 numbers. Type them here.',
      detail: 'The email comes from TC Trainer. Look in your spam folder if you cannot see it. The code stops working after a short time. When all 6 numbers are in, you are signed in.',
      shot: 'code', tap: 'input.acct-code',
      action: async (h) => { await h.page.keyboard.type('123456', { delay: h.video ? 120 : 0 }); await h.hold(400) },
    },
    {
      caption: 'You are signed in. Your progress now saves to your account.',
      shot: 'signedin', highlight: '.account',
      before: (h) => h.waitText(/Signed in as/),
    },
    {
      caption: 'Sync now saves your progress and fetches progress from your other devices.',
      detail: 'It also happens by itself when you have internet. You only need Sync now if you want it right away.',
      shot: 'sync', tap: { text: 'Sync now' },
    },
    {
      caption: 'On your second phone or computer: open TC Trainer, tap Settings, then Account, and sign in with the same email.',
      detail: 'Your lessons, words and streak come across. Use the same email on every device.',
      shot: 'second', highlight: '.account',
    },
  ],
}
