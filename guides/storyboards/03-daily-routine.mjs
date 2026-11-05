import { seedLearner } from '../lib/seed.mjs'

export default {
  id: 'daily-routine',
  title: 'Daily routine: review due words, goal, streak',
  audience: 'learner',
  for: 'everyone',   // who the app shows it to: 'everyone' | 'teachers' (admin/super accounts; UI-level only, the files are public)
  summary: 'A few minutes every day: review the words that are due, reach your goal and keep your streak.',
  fake: { signedIn: false },
  seed: (page) => seedLearner(page, { streak: 4, due: 12, weak: 5, lessons: ['1-1'] }),
  steps: [
    {
      caption: 'The flame is your streak: days in a row that you reached your goal.',
      detail: 'It is at the top of the Study page. A short visit every day keeps it going.',
      shot: 'streak', highlight: '.streak-chip',
    },
    {
      caption: 'This shows your level and the XP you earned this week.',
      shot: 'xp', highlight: '.xp-card',
    },
    {
      caption: 'Swipe the strip left to see more cards. You can also tap the arrow.',
      detail: 'The strip has the lesson you were doing, your goal for today, and lessons to practise.',
      shot: 'strip', tap: { text: 'Next card' },
    },
    {
      caption: 'Today’s goal has three parts. Finish all three to keep your streak.',
      detail: 'The three parts: review the words that are due, do one speaking, writing or lesson, and answer your daily number of questions.',
      shot: 'goal', highlight: '.car-slide[data-slide="goal"]',
      before: (h) => h.page.evaluate(() => document.querySelector('.car-slide[data-slide="goal"]')?.scrollIntoView({ block: 'nearest', inline: 'center' })),
    },
    {
      caption: 'Tap the Review button (it shows how many words are due). These words are ready to be practised again.',
      detail: 'The number in brackets is how many are waiting. When it says Nothing due, you are done for today.',
      shot: 'due', tap: { text: 'Review 12 due words', sel: '.review-panel button' },
    },
    {
      caption: 'Think of the answer first. Then tap Show answer.',
      shot: 'think', tap: { text: 'Show answer' },
    },
    {
      caption: 'Tap Knew it if you were right. Tap Not yet if you were not.',
      detail: 'Be honest. The app will show the hard words again sooner.',
      shot: 'knew', tap: { text: 'Knew it' },
    },
    {
      caption: 'To stop for now, tap the X. Your answers are saved.',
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
      shot: 'weak', highlight: { text: 'weak words', sel: '.review-panel button' },
      before: (h) => h.scrollTop(),
    },
  ],
}
