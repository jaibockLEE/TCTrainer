import { seedLearner } from '../lib/seed.mjs'
import { traceChar } from '../lib/writing.mjs'

// The Speaking and Writing screens are not translated yet: in the Chinese guide their buttons keep their English labels
// (named in 「」). The Study parts and the skill names are translated (練習, 口說, 書寫).
const PRACTICE = { text: 'Practice', sel: '.study-tab', exact: true, zh: '練習' }

export default {
  id: 'speaking-writing',
  title: 'Practice speaking and writing',
  audience: 'learner',
  for: 'everyone',   // who the app shows it to: 'everyone' | 'teachers' (admin/super accounts; UI-level only, the files are public)
  summary: 'Say a word into the microphone, check your tones, and trace Chinese characters with your finger.',
  zh: {
    title: '練習口說和書寫',
    summary: '對著麥克風說一個字、檢查聲調，再用手指描寫中文字。',
  },
  fake: { signedIn: false },
  seed: (page) => seedLearner(page, { streak: 2, lessons: ['1-1'] }),
  steps: [
    {
      caption: 'On the Study page, tap Practice at the top.',
      detail: 'Practice has the drills by skill: Pinyin, Meaning, Speaking, Writing, Flashcards and Sentences.',
      zh: { caption: '在「學習」頁，點上面的「練習」。', detail: '「練習」裡有依技能分的練習：拼音、意思、口說、書寫、字卡和句子。' },
      shot: 'practice', tap: PRACTICE,
    },
    {
      caption: 'Tap Speaking.',
      zh: { caption: '點「口說」。' },
      shot: 'start', tap: { text: 'Speaking', sel: '.today button', zh: '口說' },
    },
    {
      caption: 'Say this word out loud. Tap Record.',
      detail: 'The first time, your phone asks to use the microphone. Tap Allow. If you tapped Do not allow by mistake, open your phone Settings, find the browser or TC Trainer, and turn Microphone on.',
      zh: { caption: '大聲唸出這個字。點「Record」。', detail: '第一次使用時，手機會問能不能用麥克風，請點「允許」。如果不小心點了「不允許」，請打開手機的「設定」，找到瀏覽器或 TC Trainer，把麥克風打開。' },
      shot: 'record', tap: { text: 'Record' },
    },
    {
      caption: 'Speak now. It stops by itself when you finish.',
      detail: 'Hold the phone close and speak clearly. You can also tap Stop.',
      zh: { caption: '現在說。你說完它會自己停下來。', detail: '手機拿近一點，說清楚。也可以點「Stop」。' },
      shot: 'listening', highlight: { text: 'Stop' },
      action: (h) => h.hold(1200),
    },
    {
      caption: 'The app shows how you did. Tap Model to hear the right word, then tap Try again.',
      detail: 'The app checks your tones (high, rising, dipping, falling) and says the word again after every answer. If it could not hear you, speak a little louder and closer to the microphone.',
      zh: { caption: 'App 會顯示你說得怎麼樣。點「Model」聽正確發音，再點「Try again」。', detail: 'App 會檢查你的聲調（一聲、二聲、三聲、四聲），每次作答後也會再唸一次這個字。如果它聽不到，請大聲一點、靠近麥克風。' },
      shot: 'result', highlight: { text: 'Model' },
      before: (h) => h.waitText(/Try again/, 20000),
    },
    {
      caption: 'Tap the X when you want to stop.',
      zh: { caption: '想停下來時，點 X。' },
      shot: 'close', tap: { text: '✕', sel: 'button', exact: true },
      action: async (h) => {
        await h.hold(600)
        for (const label of ['Leave', 'Stop', 'Yes, stop', 'Quit']) if (await h.exists({ text: label })) { await h.tap({ text: label }); break }
        await h.waitFor('.home .study-tabs')
      },
    },
    {
      caption: 'For writing, tap Writing under Practice.',
      zh: { caption: '要練習寫字，就點「練習」裡的「書寫」。' },
      shot: 'write', tap: { text: 'Writing', sel: '.today button', zh: '書寫' },
      // Back from Speaking the Study page usually reopens Practice; tap it (unrecorded) if not.
      before: async (h) => { if (!(await h.exists('#study-panel-practice:not([hidden]) .today'))) await h.page.$eval('#study-tab-practice', (b) => b.click()) },
    },
    {
      caption: 'Follow the grey guide. Draw each stroke with your finger, in order.',
      detail: 'The strokes go from top to bottom and from left to right. When you finish, the result shows which strokes of each character were wrong.',
      zh: { caption: '照著灰色的提示，用手指依順序寫每一筆。', detail: '筆順是從上到下、從左到右。寫完後，結果會顯示每個字哪幾筆寫錯了。' },
      shot: 'trace', highlight: '.write-box',
      before: (h) => h.waitFor('.write-box svg'),
      action: (h) => traceChar(h, '您', { strokes: 4 }),
      hold: 2500,
    },
    {
      caption: 'Tap Show me the strokes if you are stuck.',
      detail: 'It plays how the character is written, stroke by stroke.',
      zh: { caption: '卡住的話，點「Show me the strokes」。', detail: '它會一筆一筆播放這個字的寫法。' },
      shot: 'hint', tap: { text: 'Show me the strokes' },
    },
  ],
}
