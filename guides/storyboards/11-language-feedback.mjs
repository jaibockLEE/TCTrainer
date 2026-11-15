// App language (Settings -> Display), the guides' language switch on the Help page, and Send feedback (the Feedback link at the top
// of Study). Nothing here is tapped that would reload the app (the language choice) or need the server (Send).
// The Feedback page is not translated yet: in the Chinese guide its words keep their English labels (named in 「」).
export default {
  id: 'language-feedback',
  title: 'App language and feedback',
  audience: 'both',
  for: 'everyone',   // who the app shows it to: 'everyone' | 'teachers' (admin/super accounts; UI-level only, the files are public)
  summary: 'Use the app in English or Traditional Chinese, choose the language of these guides, and send us your feedback.',
  zh: {
    title: 'App 語言和意見回饋',
    summary: '用英文或繁體中文使用 App、選擇教學的語言，並傳意見給我們。',
  },
  fake: { signedIn: false },
  steps: [
    {
      caption: 'Tap Settings.',
      zh: { caption: '點「設定」。' },
      shot: 'settings', tap: { text: 'Settings', sel: 'nav.tabs button', exact: true, zh: '設定' },
    },
    {
      caption: 'Tap Display.',
      detail: 'Display and language has the pronunciation guide, tone colors and the app language.',
      zh: { caption: '點「顯示與語言」。', detail: '「顯示與語言」裡有發音標示、聲調顏色和介面語言。' },
      shot: 'display', tap: '[data-settings-row="display"]',
    },
    {
      caption: 'Under App language, choose English or 繁體中文. The app restarts in that language.',
      say: 'Under App language, choose English or Traditional Chinese. The app restarts in that language.',
      detail: 'Menus and buttons change language. Lesson content stays as it is in the books. Some screens are still in English.',
      zh: { caption: '在「介面語言」選「English」或「繁體中文」。App 會用那個語言重新開啟。', detail: '選單和按鈕會換成那個語言，課程內容和課本一樣，不會改變。有些畫面還是英文。' },
      shot: 'language', highlight: 'label.radio:has(input[data-ui-lang="zh-TW"])',
      before: (h) => h.page.waitForFunction(() => {
        const el = document.querySelector('input[data-ui-lang="zh-TW"]')?.closest('fieldset')
        el?.scrollIntoView({ block: 'center' })
        return !!el
      }, { timeout: 10000 }),
    },
    {
      caption: 'For these guides, open Help and about, then tap Help and guides.',
      detail: 'You can also tap Help at the top of the Study page.',
      zh: { caption: '要看教學，打開「說明與關於」，再點「說明與教學」。', detail: '也可以點「學習」頁上面的「說明」。' },
      shot: 'help', tap: { text: 'Help and guides', sel: '.settings-row', zh: '說明與教學' },
      before: (h) => h.settingsTo('Help and about'),
    },
    {
      caption: 'Choose English or 中文 here. The guides, videos and PDFs come in both.',
      say: 'Choose English or Chinese here. The guides, videos and PDFs come in both.',
      detail: 'This only changes the guides. The app language is in Settings, under Display.',
      zh: { caption: '在這裡選「English」或「中文」。教學、影片和 PDF 都有兩種語言。', detail: '這裡只會改變教學的語言。App 的語言在「設定」的「顯示與語言」裡。' },
      shot: 'guide-language', highlight: '.help-lang',
      before: (h) => h.waitFor('.help-lang'),
    },
    {
      caption: 'Found a problem or have an idea? Tap Study.',
      zh: { caption: '發現問題或有想法嗎？點「學習」。' },
      shot: 'study', tap: { text: 'Study', sel: 'nav.tabs button', exact: true, zh: '學習' },
    },
    {
      caption: 'Tap Feedback at the top, next to Help.',
      detail: 'It works whether you are signed in or not.',
      zh: { caption: '點上面「說明」旁邊的「Feedback」。', detail: '不管有沒有登入都可以用。' },
      shot: 'feedback', tap: 'header.top .feedback-link',
    },
    {
      caption: 'Choose what it is about, for example An idea.',
      detail: 'The choices are Something isn’t working, An idea, Lesson content and Other.',
      zh: { caption: '選擇它是關於什麼，例如「An idea」。', detail: '可以選「Something isn’t working」、「An idea」、「Lesson content」或「Other」。' },
      shot: 'category', highlight: '.feedback-form select',
      action: async (h) => { await h.page.select('.feedback-form select', 'idea'); await h.hold(500) },
    },
    {
      caption: 'Type your message. Please leave out personal details like your email.',
      zh: { caption: '輸入你的意見。請不要寫 Email 等個人資料。' },
      shot: 'message', tap: '.feedback-form textarea',
      action: async (h) => { await h.page.keyboard.type('The camera tool is very helpful. Thank you!', { delay: h.video ? 60 : 0 }); await h.hold(300) },
    },
    {
      caption: 'Tap Send. Thank you for helping to make the app better!',
      zh: { caption: '點「Send」。謝謝你幫忙讓 App 變得更好！' },
      shot: 'send', highlight: '.feedback-form button[type="submit"]',
    },
  ],
}
