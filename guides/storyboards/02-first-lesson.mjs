import { choice, closeCelebration, playToSummary, reachQuestion } from '../lib/lessonHelpers.mjs'

// The lesson screens are not translated yet: in the Chinese guide their buttons keep their English labels (named in 「」).
export default {
  id: 'first-lesson',
  title: 'Your first lesson',
  audience: 'learner',
  for: 'everyone',   // who the app shows it to: 'everyone' | 'teachers' (admin/super accounts; UI-level only, the files are public)
  summary: 'Listen, tap the answers, keep your hearts, and finish a lesson to earn XP.',
  zh: {
    title: '你的第一課',
    summary: '聽一聽、點選答案、保住愛心，上完一課就能得到 XP。',
  },
  fake: { signedIn: false },
  pos: 'top', // the lesson's buttons are at the bottom, so captions go at the top
  steps: [
    {
      caption: 'Open TC Trainer. On the Start here card, tap Start.',
      detail: 'The card is on the Study page, under Today. Start begins the next lesson for you.',
      zh: { caption: '打開 TC Trainer，在「從這裡開始」卡片上點「開始」。', detail: '這張卡片在「學習」頁的「今天」裡。「開始」會幫你打開下一課。' },
      shot: 'start', tap: { text: 'Start', sel: '.carousel-continue', exact: true, zh: '開始' },
    },
    {
      caption: 'This card says what you will learn. Tap Continue.',
      detail: 'The five hearts at the top are your lives. You only lose one when you tap a wrong answer.',
      zh: { caption: '這張卡片說明你要學什麼。點「Continue」。', detail: '上面的五顆愛心是你的生命。只有答錯時才會少一顆。' },
      shot: 'learn', highlight: '.gl-hearts', tap: '.gl-teach-wrap .gl-continue',
    },
    {
      caption: 'Tap Play all to hear the conversation.',
      detail: 'Listen first. The English is under each line. You do not need to understand every word yet.',
      zh: { caption: '點「Play all」聽整段對話。', detail: '先聽就好。每一句下面有英文。現在不用每個字都懂。' },
      shot: 'listen', tap: { text: '▶ Play all' },
      action: (h) => h.skip(() => h.page.waitForSelector('.gl-teach-wrap .gl-continue:not([disabled])', { timeout: 30000 })),
    },
    {
      caption: 'When Continue is dark red, tap it.',
      detail: 'Continue stays grey until you have listened once.',
      zh: { caption: '「Continue」變成深紅色時，點它。', detail: '聽完一次之前，「Continue」都是灰色的。' },
      shot: 'continue', tap: '.gl-teach-wrap .gl-continue',
    },
    {
      caption: 'Tap each new word to hear it. Then tap Continue.',
      detail: 'Say each word out loud after you hear it. Tap the turtle for a slow version.',
      zh: { caption: '點每個新單字聽發音，再點「Continue」。', detail: '聽完每個字就大聲唸出來。點烏龜可以聽慢速版。' },
      shot: 'words',
      tap: '.gl-vocab-card .gl-hear',
      action: (h) => h.skip(() => reachQuestion(h)),
    },
    {
      caption: 'A question! Listen, then tap the meaning. This one is a wrong answer on purpose.',
      detail: 'Tap the speaker to hear the word again. Pick the English meaning you think is right.',
      zh: { caption: '有題目了！先聽，再點意思。這次故意選錯。', detail: '點喇叭可以再聽一次。選你覺得對的英文意思。' },
      shot: 'question',
      before: (h) => h.waitFor('.gl-step .st-choices .choice'),
      tap: undefined,
      action: async (h) => h.tap(await choice(h, 'wrong')),
    },
    {
      caption: 'A wrong answer costs one heart. The app shows the right answer. Tap Continue.',
      detail: 'After every answer, right or wrong, the app says the word again. The word comes back later, so do not worry.',
      zh: { caption: '答錯會少一顆愛心，App 會顯示正確答案。點「Continue」。', detail: '每次作答後，不管對錯，App 都會再唸一次這個字。這個字之後還會出現，別擔心。' },
      shot: 'wrong', highlight: '.gl-hearts', tap: '.gl-sheet .gl-continue',
    },
    {
      caption: 'Next question. Tap the right answer.',
      detail: 'A right answer turns the screen green and earns XP.',
      zh: { caption: '下一題。點正確的答案。', detail: '答對時畫面會變綠色，還能得到 XP。' },
      shot: 'right',
      before: (h) => h.skip(() => reachQuestion(h)),
      action: async (h) => h.tap(await choice(h, 'right')),
    },
    {
      caption: 'Green means correct. Listen to the word once more, then tap Continue.',
      zh: { caption: '綠色表示答對了。再聽一次這個字，然後點「Continue」。' },
      shot: 'correct', tap: '.gl-sheet .gl-continue',
    },
    {
      caption: 'Keep going to the end. A lesson takes about 10 minutes.',
      detail: 'You can stop at any time with the X at the top. The app remembers where you were.',
      zh: { caption: '繼續做到最後。一課大約 10 分鐘。', detail: '隨時可以點上面的 X 停下來。App 會記得你做到哪裡。' },
      shot: 'keepgoing', highlight: '.gl-top',
      action: (h) => h.skip(() => playToSummary(h)),
      hold: 3500,
    },
    {
      caption: 'Well done! This shows your XP. Tap Done.',
      detail: 'XP are points for practising. They fill your level bar on the Study page.',
      zh: { caption: '做得好！這裡顯示你的 XP。點「Done」。', detail: 'XP 是練習得到的點數，會填滿「學習」頁上的等級條。' },
      before: (h) => closeCelebration(h),
      shot: 'done', tap: { text: 'Done', exact: true },
    },
  ],
}
