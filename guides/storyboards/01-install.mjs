// Cannot be recorded in the app (the browser's own menus are not part of the page), so this guide is an illustrated, step-by-step
// PDF/text guide. The pictures are drawn by guides/lib/mockups.mjs and are labelled as illustrations (English drawings in both
// languages; the Chinese text names the Chinese iOS/Android menu items).
export default {
  id: 'install',
  title: 'Install on your iPhone or Android',
  audience: 'both',
  for: 'everyone',   // who the app shows it to: 'everyone' | 'teachers' (admin/super accounts; UI-level only, the files are public)
  summary: 'Put the TC Trainer icon on your home screen so it opens like any other app. Pictures are illustrations.',
  zh: {
    title: '安裝到 iPhone 或 Android 手機',
    summary: '把 TC Trainer 圖示放到主畫面，就能像其他 App 一樣打開。圖片是示意圖。',
  },
  mock: true,
  steps: [
    {
      caption: 'iPhone: open Safari and go to tctrainer.app.',
      detail: 'Use Safari, the blue compass icon. Other browsers on an iPhone may not offer Add to Home Screen.',
      zh: { caption: 'iPhone：打開 Safari，前往 tctrainer.app。', detail: '請用 Safari，就是藍色指南針的圖示。iPhone 上的其他瀏覽器可能沒有「加入主畫面」。' },
      shot: 'ios-open', mock: 'ios-open',
    },
    {
      caption: 'iPhone: tap the Share button at the bottom of the screen.',
      detail: 'It is a square with an arrow pointing up.',
      zh: { caption: 'iPhone：點畫面下方的「分享」按鈕。', detail: '它是一個方框，上面有一個往上的箭頭。' },
      shot: 'ios-share', mock: 'ios-share',
    },
    {
      caption: 'iPhone: scroll the list and tap Add to Home Screen.',
      detail: 'If you cannot see it, slide the list up with your finger.',
      zh: { caption: 'iPhone：往下滑清單，點「加入主畫面」。', detail: '如果看不到，用手指把清單往上滑。' },
      shot: 'ios-sheet', mock: 'ios-sheet',
    },
    {
      caption: 'iPhone: tap Add, at the top right.',
      detail: 'You can keep the name TC Trainer.',
      zh: { caption: 'iPhone：點右上角的「新增」。', detail: '名稱可以保留 TC Trainer。' },
      shot: 'ios-add', mock: 'ios-add',
    },
    {
      caption: 'iPhone: find the TC icon on your home screen and tap it.',
      detail: 'From now on, open TC Trainer from this icon.',
      zh: { caption: 'iPhone：在主畫面找到 TC 圖示，點一下。', detail: '以後都從這個圖示打開 TC Trainer。' },
      shot: 'ios-home', mock: 'ios-home',
    },
    {
      caption: 'Android: open Chrome and go to tctrainer.app. Tap the three dots at the top right.',
      detail: 'On some phones the three dots are at the bottom.',
      zh: { caption: 'Android：打開 Chrome，前往 tctrainer.app，點右上角的三個點。', detail: '有些手機的三個點在畫面下方。' },
      shot: 'and-open', mock: 'and-open',
    },
    {
      caption: 'Android: tap Install app (or Add to Home screen).',
      detail: 'The words depend on your phone. Either one puts the icon on your home screen.',
      zh: { caption: 'Android：點「安裝應用程式」或「加到主畫面」。', detail: '每支手機的文字可能不一樣。兩個都會把圖示放到主畫面。' },
      shot: 'and-menu', mock: 'and-menu',
    },
    {
      caption: 'Android: tap Install.',
      zh: { caption: 'Android：點「安裝」。' },
      shot: 'and-install', mock: 'and-install',
    },
    {
      caption: 'Android: tap the TC icon on your home screen to open the app.',
      detail: 'It may take a moment to appear. Look on your last home screen page.',
      zh: { caption: 'Android：點主畫面上的 TC 圖示，打開 App。', detail: '圖示可能要等一下才會出現。請看看主畫面的最後一頁。' },
      shot: 'and-home', mock: 'and-home',
    },
  ],
}
