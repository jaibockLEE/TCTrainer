// Cannot be recorded in the app (the browser's own menus are not part of the page), so this guide is an illustrated, step-by-step
// PDF/text guide. The pictures are drawn by guides/lib/mockups.mjs and are labelled as illustrations.
export default {
  id: 'install',
  title: 'Install on your iPhone or Android',
  audience: 'both',
  for: 'everyone',   // who the app shows it to: 'everyone' | 'teachers' (admin/super accounts; UI-level only, the files are public)
  summary: 'Put the TC Trainer icon on your home screen so it opens like any other app. Pictures are illustrations.',
  mock: true,
  steps: [
    { caption: 'iPhone: open Safari and go to tctrainer.app.', detail: 'Use Safari, the blue compass icon. Other browsers on an iPhone cannot add the icon.', shot: 'ios-open', mock: 'ios-open' },
    { caption: 'iPhone: tap the Share button at the bottom of the screen.', detail: 'It is a square with an arrow pointing up.', shot: 'ios-share', mock: 'ios-share' },
    { caption: 'iPhone: scroll the list and tap Add to Home Screen.', detail: 'If you cannot see it, slide the list up with your finger.', shot: 'ios-sheet', mock: 'ios-sheet' },
    { caption: 'iPhone: tap Add, at the top right.', detail: 'You can keep the name TC Trainer.', shot: 'ios-add', mock: 'ios-add' },
    { caption: 'iPhone: find the TC icon on your home screen and tap it.', detail: 'From now on, open TC Trainer from this icon.', shot: 'ios-home', mock: 'ios-home' },
    { caption: 'Android: open Chrome and go to tctrainer.app. Tap the three dots at the top right.', detail: 'On some phones the three dots are at the bottom.', shot: 'and-open', mock: 'and-open' },
    { caption: 'Android: tap Install app (or Add to Home screen).', detail: 'The words depend on your phone. Either one puts the icon on your home screen.', shot: 'and-menu', mock: 'and-menu' },
    { caption: 'Android: tap Install.', shot: 'and-install', mock: 'and-install' },
    { caption: 'Android: tap the TC icon on your home screen to open the app.', detail: 'It may take a moment to appear. Look on your last home screen page.', shot: 'and-home', mock: 'and-home' },
  ],
}
