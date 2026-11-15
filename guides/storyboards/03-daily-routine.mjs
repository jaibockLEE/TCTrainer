import { seedLearner } from '../lib/seed.mjs'

// The flashcard screens are not translated yet: in the Chinese guide their buttons keep their English labels (named in 「」).
export default {
  id: 'daily-routine',
  title: 'Daily routine: review due words, goal, streak',
  audience: 'learner',
  for: 'everyone',   // who the app shows it to: 'everyone' | 'teachers' (admin/super accounts; UI-level only, the files are public)
  summary: 'A few minutes every day: review the words that are due, reach your goal and keep your streak.',
  zh: {
    title: '每天的習慣：複習到期單字、目標和連續天數',
    summary: '每天幾分鐘：複習到期的單字，達成目標，保持連續天數。',
  },
  fake: { signedIn: false },
  seed: (page) => seedLearner(page, { streak: 4, due: 12, weak: 5, lessons: ['1-1'] }),
  steps: [
    {
      caption: 'The flame is your streak: days in a row that you reached your goal.',
      detail: 'It is at the top of the Study page. A short visit every day keeps it going.',
      zh: { caption: '火焰是你的連續天數：連續達成目標的天數。', detail: '它在「學習」頁的最上面。每天來一下就能保持下去。' },
      shot: 'streak', highlight: '.streak-chip',
    },
    {
      caption: 'Study opens on Today. This box shows your level and your XP this week.',
      detail: 'Study has three parts at the top: Today, Practice and Lessons. Each one fits on one screen.',
      zh: { caption: '「學習」會先打開「今天」。這裡顯示你的等級和本週 XP。', detail: '「學習」上面有三個部分：「今天」、「練習」和「課程」。每個部分都在一個畫面裡。' },
      shot: 'xp', highlight: '.xp-card',
    },
    {
      caption: 'Swipe the strip left to see more cards. You can also tap the arrow.',
      detail: 'The strip has the lesson you were doing, your goal for today, and lessons to practise. Each group you are in adds a card with its weekly lessons.',
      zh: { caption: '把卡片列往左滑，可以看更多卡片。也可以點箭頭。', detail: '卡片列有你上次學的課、今天的目標和可以練習的課程。你加入的每個群組，都會多一張每週課程卡片。' },
      shot: 'strip', tap: { text: 'Next card', zh: '下一張卡片' },
    },
    {
      caption: 'Today’s goal has three parts. Finish all three to keep your streak.',
      detail: 'The three parts: review the words that are due, do one speaking, writing or lesson, and answer your daily number of questions.',
      zh: { caption: '「今天的目標」有三個部分。全部完成才能保持連續天數。', detail: '三個部分是：複習到期的單字、做一次口說、書寫或課程，以及答完每天的題數。' },
      shot: 'goal', highlight: '.car-slide[data-slide="goal"]',
      before: (h) => h.page.evaluate(() => document.querySelector('.car-slide[data-slide="goal"]')?.scrollIntoView({ block: 'nearest', inline: 'center' })),
    },
    {
      caption: 'Under Review, tap Review 12 due words. These words are ready to practise again.',
      detail: 'The number is how many words are waiting. When it says Nothing due, you are done for today.',
      zh: { caption: '在「複習」下面，點「複習 12 個到期單字」。這些字可以再練習了。', detail: '數字是還在等你的單字數。顯示「沒有要複習的字」時，今天就完成了。' },
      shot: 'due', tap: { text: 'Review 12 due words', sel: '.review-panel button', zh: '複習 12 個到期單字' },
    },
    {
      caption: 'Think of the answer first. Then tap Show answer.',
      zh: { caption: '先想想答案，再點「Show answer」。' },
      shot: 'think', tap: { text: 'Show answer' },
    },
    {
      caption: 'Tap Knew it if you were right. Tap Not yet if you were not.',
      detail: 'Be honest. The app will show the hard words again sooner.',
      zh: { caption: '答對了就點「Knew it」，沒答對就點「Not yet」。', detail: '請誠實回答。App 會讓難的字早一點再出現。' },
      shot: 'knew', tap: { text: 'Knew it' },
    },
    {
      caption: 'To stop for now, tap the X. Your answers are saved.',
      zh: { caption: '想先停下來，就點 X。你的答案都會儲存。' },
      shot: 'stop', tap: { text: '✕', sel: 'button', exact: true },
      action: async (h) => {
        // a "leave?" question may come up; either way we end on the Study page
        await h.hold(600)
        for (const label of ['Leave', 'Stop', 'Yes, stop', 'Quit']) if (await h.exists({ text: label })) { await h.tap({ text: label }); break }
        await h.waitFor('.review-panel')
      },
    },
    {
      caption: 'Practice weak words is extra help for words you often get wrong.',
      zh: { caption: '「練習易錯字」可以多練你常答錯的字。' },
      shot: 'weak', highlight: { text: 'weak words', sel: '.review-panel button', zh: '易錯字' },
      before: (h) => h.scrollTop(),
    },
  ],
}
