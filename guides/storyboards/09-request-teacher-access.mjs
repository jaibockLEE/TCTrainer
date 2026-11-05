// How to ask for teacher access. The one teacher-related guide that EVERYONE may see (for: 'everyone'); the teacher guide itself is
// teachers-only. Demo data only: the fake backend's sign-in code is 123456, and the "owner" approves through the fake's decideMe hook.
const EMAIL = { text: 'Email address', sel: 'label.acct-field' }

export default {
  id: 'request-teacher-access',
  title: 'How to ask for teacher access',
  audience: 'teacher',
  audienceLabel: 'For anyone who wants to run a class',
  for: 'everyone',   // who the app shows it to: 'everyone' | 'teachers' (admin/super accounts; UI-level only, the files are public)
  summary: 'Sign in, ask the owner for teacher access with a short note, and see what happens when it is approved.',
  fake: { leaderboard: true, signedIn: false, customNames: true, role: 'user' },
  steps: [
    {
      caption: 'Open TC Trainer and tap Help.',
      detail: 'You can also tap Teaching a class? on the welcome screen the first time you open the app.',
      shot: 'help', tap: { text: 'Help', sel: 'header.top .help-link', exact: true },
    },
    {
      caption: 'Tap Teaching a class? How to create a group.',
      detail: 'This opens the For teachers page. It lists what a teacher can do.',
      shot: 'row', tap: { text: 'Teaching a class? How to create a group', sel: 'button' },
    },
    {
      caption: 'Tap Sign in as a teacher.',
      detail: 'Teacher access belongs to an account, so you sign in with your email first.',
      shot: 'teachers', tap: { text: 'Sign in as a teacher', sel: 'button' },
    },
    {
      caption: 'Type your email and tick I am 13 or older.',
      detail: 'Use your own school or work email. We only use it to send you a sign-in code.',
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
      shot: 'friends', tap: { text: 'Go to Friends', sel: 'button' },
      before: (h) => h.waitText(/You are signed in/),
    },
    {
      caption: 'Tap Ask for teacher access.',
      detail: 'You see this under Are you a teacher? at the bottom of the Friends tab.',
      shot: 'ask', tap: { text: 'Ask for teacher access', sel: 'button' },
      pos: 'top',   // the card is at the bottom of Friends: keep the caption off it
      before: (h) => h.waitText(/Are you a teacher/),
    },
    {
      caption: 'Type a short note for the owner. Say your school and class.',
      detail: 'The note is optional. The owner sees your email and this note, and nobody else does.',
      pos: 'top',
      shot: 'note', tap: 'textarea',
      action: async (h) => { await h.page.keyboard.type('I teach Class 3B at Demo School.', { delay: h.video ? 60 : 0 }); await h.hold(300) },
    },
    {
      caption: 'Tap Send request.',
      pos: 'top',
      shot: 'send-request', tap: { text: 'Send request', sel: 'button' },
    },
    {
      caption: 'Your request is waiting. The owner will look at it soon.',
      detail: 'You can keep using the app. Tap Check again any time to see if the owner has decided.',
      pos: 'top',
      shot: 'pending', highlight: '.ta-card',
      before: async (h) => { await h.waitFor('.ta-card[data-state="pending"]'); await h.reveal('.ta-card') },
    },
    {
      caption: 'When the owner approves, the Friends tab shows Create a group and Admin tools.',
      detail: 'Then you can create a group and share the invite link. See the Teacher guide for the next steps.',
      pos: 'top',
      shot: 'approved', tap: { text: 'Check again', sel: 'button' },
      before: (h) => { h.fake.decideMe('approved') },
      action: async (h) => { await h.waitText(/Create a group|Admin tools/); await h.hold(600) },
    },
  ],
}
