// The Friends screens are not translated yet: in the Chinese guide only the tab name is Chinese (朋友); the other buttons keep
// their English labels (named in 「」).
export default {
  id: 'friends',
  title: 'Friends and your class group',
  audience: 'both',
  for: 'everyone',   // who the app shows it to: 'everyone' | 'teachers' (admin/super accounts; UI-level only, the files are public)
  summary: 'Join your class group with a code, type your own nickname, pick an emoji, and see the weekly board and the Focus ranking.',
  zh: {
    title: '朋友和你的班級群組',
    summary: '用代碼加入班級群組，輸入自己的暱稱、選一個表情符號，看每週排行榜和 Focus 排名。',
  },
  fake: { leaderboard: true, signedIn: true, customNames: true, role: 'user', focus: ['1-1', '1-2'] },
  steps: [
    {
      caption: 'Sign in first, then tap Friends.',
      detail: 'The Friends tab only shows when you are signed in. See the guide on signing in.',
      zh: { caption: '先登入，再點「朋友」。', detail: '登入後才會看到「朋友」分頁。請看登入的教學。' },
      shot: 'tab', tap: { text: 'Friends', sel: 'nav.tabs button', exact: true, zh: '朋友' },
    },
    {
      caption: 'Type the 8-letter group code from your teacher.',
      detail: 'Capitals and spaces do not matter. If your teacher sent an invite link, just tap the link instead.',
      zh: { caption: '輸入老師給你的 8 個字元群組代碼。', detail: '大小寫和空格都沒關係。如果老師傳了邀請連結，直接點連結就好。' },
      shot: 'code', tap: '.lb-code',
      action: async (h) => { await h.page.keyboard.type('ABCD 2345', { delay: h.video ? 110 : 0 }); await h.hold(300) },
    },
    {
      caption: 'Type a nickname of your own. Never use your real name.',
      detail: 'The box starts empty: you choose the nickname. Others in the group see your nickname and emoji, your weekly XP and your rank. They never see your email.',
      zh: { caption: '輸入你自己想的暱稱。不要用真實姓名。', detail: '這個欄位一開始是空的，暱稱由你決定。群組裡的人會看到你的暱稱、表情符號、每週 XP 和排名，但看不到你的 Email。' },
      shot: 'nick', tap: '#lb-join-nick',
      action: async (h) => { await h.hold(400); await h.page.focus('#lb-join-nick'); await h.page.keyboard.type('Sunny Learner', { delay: h.video ? 90 : 0 }); await h.hold(300) },
    },
    {
      caption: 'Tap Change to pick your emoji.',
      zh: { caption: '點「Change」選你的表情符號。' },
      shot: 'emoji', tap: { text: 'Change' },
      action: async (h) => { await h.hold(500); if (await h.exists({ text: 'panda' })) await h.tap({ text: 'panda' }) },
    },
    {
      caption: 'Tap Join group.',
      zh: { caption: '點「Join group」。' },
      shot: 'join', tap: { text: 'Join group' },
    },
    {
      caption: 'This is the board. You are the row marked (You).',
      detail: 'Weekly XP starts again every Monday. It is friendly company, not a contest.',
      zh: { caption: '這是排行榜。標著「(You)」的那一行就是你。', detail: '每週 XP 每個星期一重新計算。這是一起學習的好夥伴，不是比賽。' },
      shot: 'board', highlight: 'section.lb table',
      before: (h) => h.waitText(/You joined/),
    },
    {
      caption: 'Tap Steady learners to see who practised on the most days.',
      zh: { caption: '點「Steady learners」，看誰練習的天數最多。' },
      shot: 'steady', tap: { text: 'Steady learners' },
    },
    {
      caption: 'Tap Focus. It ranks XP from this week’s lessons, the ones your teacher picked.',
      detail: 'This week’s lessons also show as a card on your Study page. In several groups, each group gets its own card.',
      zh: { caption: '點「Focus」。它只算老師選的本週課程得到的 XP。', detail: '本週課程也會以卡片顯示在「學習」頁。加入好幾個群組時，每個群組都有自己的卡片。' },
      shot: 'focus', tap: { text: 'Focus', sel: 'section.lb button', exact: true },
    },
  ],
}
