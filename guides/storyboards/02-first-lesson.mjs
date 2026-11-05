import { choice, closeCelebration, playToSummary, reachQuestion } from '../lib/lessonHelpers.mjs'

export default {
  id: 'first-lesson',
  title: 'Your first lesson',
  audience: 'learner',
  for: 'everyone',   // who the app shows it to: 'everyone' | 'teachers' (admin/super accounts; UI-level only, the files are public)
  summary: 'Listen, tap the answers, keep your hearts, and finish a lesson to earn XP.',
  fake: { signedIn: false },
  pos: 'top', // the lesson's buttons are at the bottom, so captions go at the top
  steps: [
    {
      caption: 'Open TC Trainer. Tap Start.',
      detail: 'The Start button on the Study page begins the next lesson for you.',
      shot: 'start', tap: { text: 'Start', exact: true },
    },
    {
      caption: 'This card says what you will learn. Tap Continue.',
      detail: 'The five hearts at the top are your lives. You only lose one when you tap a wrong answer.',
      shot: 'learn', highlight: '.gl-hearts', tap: '.gl-teach-wrap .gl-continue',
    },
    {
      caption: 'Tap Play all to hear the conversation.',
      detail: 'Listen first. The English is under each line. You do not need to understand every word yet.',
      shot: 'listen', tap: { text: '▶ Play all' },
      action: (h) => h.skip(() => h.page.waitForSelector('.gl-teach-wrap .gl-continue:not([disabled])', { timeout: 30000 })),
    },
    {
      caption: 'When Continue is dark red, tap it.',
      detail: 'Continue stays grey until you have listened once.',
      shot: 'continue', tap: '.gl-teach-wrap .gl-continue',
    },
    {
      caption: 'Tap each new word to hear it. Then tap Continue.',
      detail: 'Say each word out loud after you hear it. Tap the turtle for a slow version.',
      shot: 'words',
      tap: '.gl-vocab-card .gl-hear',
      action: (h) => h.skip(() => reachQuestion(h)),
    },
    {
      caption: 'A question! Listen, then tap the meaning. This one is a wrong answer on purpose.',
      detail: 'Tap the speaker to hear the word again. Pick the English meaning you think is right.',
      shot: 'question',
      before: (h) => h.waitFor('.gl-step .st-choices .choice'),
      tap: undefined,
      action: async (h) => h.tap(await choice(h, 'wrong')),
    },
    {
      caption: 'A wrong answer costs one heart. The app shows the right answer. Tap Continue.',
      detail: 'You lose one heart for a wrong answer. Do not worry: you can keep going, and the word comes back later.',
      shot: 'wrong', highlight: '.gl-hearts', tap: '.gl-sheet .gl-continue',
    },
    {
      caption: 'Next question. Tap the right answer.',
      detail: 'A right answer turns the screen green and earns XP.',
      shot: 'right',
      before: (h) => h.skip(() => reachQuestion(h)),
      action: async (h) => h.tap(await choice(h, 'right')),
    },
    {
      caption: 'Green means correct. Tap Continue.',
      shot: 'correct', tap: '.gl-sheet .gl-continue',
    },
    {
      caption: 'Keep going to the end. A lesson takes about 10 minutes.',
      detail: 'You can stop at any time with the X at the top. The app remembers where you were.',
      shot: 'keepgoing', highlight: '.gl-top',
      action: (h) => h.skip(() => playToSummary(h)),
      hold: 3500,
    },
    {
      caption: 'Well done! This shows your XP. Tap Done.',
      detail: 'XP are points for practising. They fill your level bar on the Study page.',
      before: (h) => closeCelebration(h),
      shot: 'done', tap: { text: 'Done', exact: true },
    },
  ],
}
