// Drawn pictures for things a web page cannot show. They are labelled ILLUSTRATION by h.showCard.
const SWITCH = `<div style="position:absolute;inset:60px 0 0 0;display:flex;align-items:center;justify-content:center;gap:0">
  <div style="width:210px;height:560px;border-radius:38px;background:#2b2f3a;border:6px solid #111;position:relative;margin-left:70px">
    <div style="position:absolute;inset:18px;border-radius:24px;background:#9db7f5"></div>
    <div style="position:absolute;left:-18px;top:95px;width:12px;height:46px;background:#ff9500;border-radius:4px;outline:4px solid #ff3b30;outline-offset:4px"></div>
    <div style="position:absolute;left:-14px;top:170px;width:8px;height:60px;background:#555;border-radius:4px"></div>
    <div style="position:absolute;left:-14px;top:245px;width:8px;height:60px;background:#555;border-radius:4px"></div>
  </div>
  <div style="width:150px;margin-left:30px;font:700 22px/1.25 system-ui">Orange showing = silent.<br><br>Flip the switch so the orange is hidden.</div></div>`

const ADDRESS = `<div style="padding:90px 20px 0">
  <div style="background:#fff;border:2px solid #bbb;border-radius:14px;padding:16px;font:600 20px system-ui;text-decoration:line-through;color:#777">tctrainer.jaibock.workers.dev</div>
  <div style="text-align:center;font:800 40px system-ui;margin:20px 0">↓</div>
  <div style="background:#fff;border:4px solid #1e8e3e;border-radius:14px;padding:16px;font:800 26px system-ui;color:#0b5d1e">tctrainer.app</div>
  <p style="font:600 22px/1.3 system-ui;margin-top:26px">The app has a new address. Type <b>tctrainer.app</b> in your browser.</p></div>`

export default {
  id: 'troubleshooting',
  title: 'Troubleshooting: sound, updates, new address, backup',
  audience: 'both',
  for: 'everyone',   // who the app shows it to: 'everyone' | 'teachers' (admin/super accounts; UI-level only, the files are public)
  summary: 'No sound? How to update the app, the new address tctrainer.app, and how to back up and restore your progress.',
  fake: { signedIn: false },
  steps: [
    {
      caption: 'No sound on an iPhone? Look at the small switch on the left side.',
      detail: 'If you can see orange, the phone is on silent. Flip the switch so the orange is hidden. Also press the volume-up button on the side.',
      shot: 'switch',
      before: (h) => h.showCard(SWITCH),
      hold: 5000,
    },
    {
      caption: 'Still quiet? Open Settings in the app.',
      shot: 'settings', tap: { text: 'Settings', sel: 'nav.tabs button', exact: true },
      before: (h) => h.hideCard(),
    },
    {
      caption: 'Tap Sound and speech.',
      shot: 'soundrow', tap: { text: 'Sound and speech', sel: '.settings-row' },
    },
    {
      caption: 'Untick Let other apps’ audio keep playing.',
      detail: 'With this ticked, an iPhone on silent keeps TC Trainer quiet too. Unticking it lets the app play sound even on silent.',
      shot: 'audio', tap: { text: 'Let other apps', sel: 'label' },
    },
    {
      caption: 'Also check that Sound effects is ticked.',
      shot: 'sfx', highlight: { text: 'Sound effects', sel: 'label' },
    },
    {
      caption: 'To get the newest version, close the app completely and open it again.',
      detail: 'The app also updates by itself when you are not in a lesson, or tap Check for updates under Help and about. Your version number is in Settings, under Help and about.',
      shot: 'update', highlight: { text: 'Version', sel: 'p.note' },
      before: async (h) => {
        await h.settingsTo('Help and about')
        await h.page.evaluate(() => { for (const p of document.querySelectorAll('p.note.small')) if (/^Version /.test(p.textContent)) p.textContent = 'Version (your version number)' })
      },
    },
    {
      caption: 'The app has a new address: tctrainer.app',
      detail: 'If you used the old address (it ends in workers.dev), you will see a notice. Open tctrainer.app instead, and sign in again. Your account brings your progress back.',
      shot: 'address',
      before: (h) => h.showCard(ADDRESS),
      hold: 5000,
    },
    {
      caption: 'No account? Back up first. In Settings, tap Your data, then tap Download a backup.',
      detail: 'The backup is a file with your progress and settings. Keep it safe, for example in your Files app or email it to yourself.',
      shot: 'backup', highlight: { text: 'Download a backup' },
      before: async (h) => { await h.hideCard(); await h.settingsTo('Your data'); await h.reveal({ text: 'Download a backup' }, 0.35) },
    },
    {
      caption: 'On the new address, tap Restore from a backup and choose your file.',
      detail: 'The app asks you to confirm. Tap Replace my progress. This replaces the progress on that phone.',
      shot: 'restore', highlight: { text: 'Restore from a backup', sel: 'label' },
    },
  ],
}
