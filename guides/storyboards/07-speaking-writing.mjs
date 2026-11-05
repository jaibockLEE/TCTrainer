import { seedLearner } from '../lib/seed.mjs'
import { traceChar } from '../lib/writing.mjs'

export default {
  id: 'speaking-writing',
  title: 'Practice speaking and writing',
  audience: 'learner',
  for: 'everyone',   // who the app shows it to: 'everyone' | 'teachers' (admin/super accounts; UI-level only, the files are public)
  summary: 'Say a word into the microphone, check your tones, and trace Chinese characters with your finger.',
  fake: { signedIn: false },
  seed: (page) => seedLearner(page, { streak: 2, lessons: ['1-1'] }),
  steps: [
    {
      caption: 'On the Study page, tap Speaking.',
      shot: 'start', tap: { text: 'Speaking', sel: '.today button' },
    },
    {
      caption: 'Say this word out loud. Tap Record.',
      detail: 'The first time, your phone asks to use the microphone. Tap Allow. If you tapped Do not allow by mistake, open your phone Settings, find the browser or TC Trainer, and turn Microphone on.',
      shot: 'record', tap: { text: 'Record' },
    },
    {
      caption: 'Speak now. It stops by itself when you finish.',
      detail: 'Hold the phone close and speak clearly. You can also tap Stop.',
      shot: 'listening', highlight: { text: 'Stop' },
      action: (h) => h.hold(1200),
    },
    {
      caption: 'The app shows how you did. Tap Model to hear the right word, then tap Try again.',
      detail: 'The app checks your tones (high, rising, dipping, falling). If it could not hear you, speak a little louder and closer to the microphone.',
      shot: 'result', highlight: { text: 'Model' },
      before: (h) => h.waitText(/Try again/, 20000),
    },
    {
      caption: 'Tap the X when you want to stop.',
      shot: 'close', tap: { text: '✕', sel: 'button', exact: true },
      action: async (h) => {
        await h.hold(600)
        for (const label of ['Leave', 'Stop', 'Yes, stop', 'Quit']) if (await h.exists({ text: label })) { await h.tap({ text: label }); break }
        await h.waitFor('.review-panel')
      },
    },
    {
      caption: 'For writing, tap Writing.',
      shot: 'write', tap: { text: 'Writing', sel: '.today button' },
    },
    {
      caption: 'Follow the grey guide. Draw each stroke with your finger, in order.',
      detail: 'Tap Show me the strokes to watch how the character is written. The strokes go from top to bottom and from left to right.',
      shot: 'trace', highlight: '.write-box',
      before: (h) => h.waitFor('.write-box svg'),
      action: (h) => traceChar(h, '您', { strokes: 4 }),
      hold: 2500,
    },
    {
      caption: 'Tap Show me the strokes if you are stuck.',
      shot: 'hint', tap: { text: 'Show me the strokes' },
    },
  ],
}
