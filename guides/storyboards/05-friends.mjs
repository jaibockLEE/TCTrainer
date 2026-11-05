export default {
  id: 'friends',
  title: 'Friends and your class group',
  audience: 'both',
  for: 'everyone',   // who the app shows it to: 'everyone' | 'teachers' (admin/super accounts; UI-level only, the files are public)
  summary: 'Join your class group with a code, pick a nickname and emoji, and see the weekly board and the Focus ranking.',
  fake: { leaderboard: true, signedIn: true, customNames: true, role: 'user', focus: ['1-1', '1-2'] },
  steps: [
    {
      caption: 'Sign in first, then tap Friends.',
      detail: 'The Friends tab only shows when you are signed in. See the guide on signing in.',
      shot: 'tab', tap: { text: 'Friends', sel: 'nav.tabs button', exact: true },
    },
    {
      caption: 'Type the 8-letter group code from your teacher.',
      detail: 'Capitals and spaces do not matter. If your teacher sent an invite link, just tap the link instead.',
      shot: 'code', tap: '.lb-code',
      action: async (h) => { await h.page.keyboard.type('ABCD 2345', { delay: h.video ? 110 : 0 }); await h.hold(300) },
    },
    {
      caption: 'Choose a nickname. Never use your real name.',
      detail: 'Other people in the group see your nickname and emoji, your weekly XP and your rank. They never see your email.',
      shot: 'nick', tap: '#lb-join-nick',
      action: async (h) => { await h.page.$eval('#lb-join-nick', (e) => e.select()); await h.page.keyboard.type('Sunny Learner', { delay: h.video ? 90 : 0 }); await h.hold(300) },
    },
    {
      caption: 'Tap Change to pick your emoji.',
      shot: 'emoji', tap: { text: 'Change' },
      action: async (h) => { await h.hold(500); if (await h.exists({ text: 'panda' })) await h.tap({ text: 'panda' }) },
    },
    {
      caption: 'Tap Join group.',
      shot: 'join', tap: { text: 'Join group' },
    },
    {
      caption: 'This is the board. You are the row marked (You).',
      detail: 'Weekly XP starts again every Monday. It is friendly company, not a contest.',
      shot: 'board', highlight: 'section.lb table',
      before: (h) => h.waitText(/You joined/),
    },
    {
      caption: 'Tap Steady learners to see who practised on the most days.',
      shot: 'steady', tap: { text: 'Steady learners' },
    },
    {
      caption: 'Tap Focus. It ranks XP from this week’s lessons, the ones your teacher picked.',
      detail: 'Your teacher chooses this week’s lessons. They also show on your Study page.',
      shot: 'focus', tap: { text: 'Focus', sel: 'section.lb button', exact: true },
    },
  ],
}
