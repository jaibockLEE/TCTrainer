// Drawn pictures for things a web page cannot show. They are labelled ILLUSTRATION (示意圖) by h.showCard, and their words follow
// the app's language (the Chinese guides record the app in 繁體中文, so <html lang> starts with "zh").
const SWITCH = (zh) => `<div style="position:absolute;inset:60px 0 0 0;display:flex;align-items:center;justify-content:center;gap:0">
  <div style="width:210px;height:560px;border-radius:38px;background:#2b2f3a;border:6px solid #111;position:relative;margin-left:70px">
    <div style="position:absolute;inset:18px;border-radius:24px;background:#9db7f5"></div>
    <div style="position:absolute;left:-18px;top:95px;width:12px;height:46px;background:#ff9500;border-radius:4px;outline:4px solid #ff3b30;outline-offset:4px"></div>
    <div style="position:absolute;left:-14px;top:170px;width:8px;height:60px;background:#555;border-radius:4px"></div>
    <div style="position:absolute;left:-14px;top:245px;width:8px;height:60px;background:#555;border-radius:4px"></div>
  </div>
  <div style="width:150px;margin-left:30px;font:700 22px/1.25 system-ui">${zh ? '看得到橘色＝靜音。<br><br>把開關撥過去，讓橘色藏起來。' : 'Orange showing = silent.<br><br>Flip the switch so the orange is hidden.'}</div></div>`

const ADDRESS = (zh) => `<div style="padding:90px 20px 0">
  <div style="background:#fff;border:2px solid #bbb;border-radius:14px;padding:16px;font:600 20px system-ui;text-decoration:line-through;color:#777">tctrainer.jaibock.workers.dev</div>
  <div style="text-align:center;font:800 40px system-ui;margin:20px 0">↓</div>
  <div style="background:#fff;border:4px solid #1e8e3e;border-radius:14px;padding:16px;font:800 26px system-ui;color:#0b5d1e">tctrainer.app</div>
  <p style="font:600 22px/1.3 system-ui;margin-top:26px">${zh ? 'App 有新網址了。請在瀏覽器輸入 <b>tctrainer.app</b>。' : 'The app has a new address. Type <b>tctrainer.app</b> in your browser.'}</p></div>`

const isZh = (h) => h.page.evaluate(() => document.documentElement.lang.startsWith('zh'))
/** Scrolls the first visible `sel` whose text contains one of `texts` into the middle of its scroll area (pages fit one screen; long ones scroll inside). */
const center = (h, sel, texts) => h.page.waitForFunction((sel, texts) => {
  const el = [...document.querySelectorAll(sel)].find((e) => e.getClientRects().length && texts.some((t) => e.textContent.includes(t)))
  el?.scrollIntoView({ block: 'center' })
  return !!el
}, { timeout: 20000 }, sel, texts)

// Translated so far: the tab (設定), the Settings page names and the Sound page. About, Your data and backups are still English.
export default {
  id: 'troubleshooting',
  title: 'Troubleshooting: sound, updates, new address, backup',
  audience: 'both',
  for: 'everyone',   // who the app shows it to: 'everyone' | 'teachers' (admin/super accounts; UI-level only, the files are public)
  summary: 'No sound? How the app updates, the new address tctrainer.app, and how to back up and restore your progress.',
  zh: {
    title: '疑難排解：聲音、更新、新網址、備份',
    summary: '沒有聲音？App 怎麼更新、新網址 tctrainer.app，以及怎麼備份和還原你的進度。',
  },
  fake: { signedIn: false },
  steps: [
    {
      caption: 'No sound on an iPhone? Look at the small switch on the left side.',
      detail: 'If you can see orange, the phone is on silent. Flip the switch so the orange is hidden. Also press the volume-up button on the side.',
      zh: { caption: 'iPhone 沒有聲音？看看左側的小開關。', detail: '如果看得到橘色，手機就是靜音。把開關撥過去，讓橘色藏起來。也按一下側邊的音量加大鍵。' },
      shot: 'switch',
      before: async (h) => h.showCard(SWITCH(await isZh(h))),
      hold: 5000,
    },
    {
      caption: 'Still quiet? Open Settings in the app.',
      zh: { caption: '還是沒聲音？打開 App 裡的「設定」。' },
      shot: 'settings', tap: { text: 'Settings', sel: 'nav.tabs button', exact: true, zh: '設定' },
      before: (h) => h.hideCard(),
    },
    {
      caption: 'Tap Sound and speech.',
      zh: { caption: '點「聲音與語音」。' },
      shot: 'soundrow', tap: { text: 'Sound and speech', sel: '.settings-row', zh: '聲音與語音' },
    },
    {
      caption: 'Untick Let other apps’ audio keep playing.',
      detail: 'With this ticked, an iPhone on silent keeps TC Trainer quiet too. Unticking it lets the app play sound even on silent.',
      zh: { caption: '取消勾選「讓其他 App 的聲音繼續播放」。', detail: '勾選時，iPhone 靜音的話 TC Trainer 也會沒聲音。取消勾選後，靜音時 App 也能播放聲音。' },
      shot: 'audio', tap: { text: 'Let other apps', sel: 'label', zh: '讓其他 App' },
      before: (h) => center(h, 'label', ['Let other apps', '讓其他 App']),
    },
    {
      caption: 'Also check that Sound effects is ticked.',
      detail: 'Say the word or sentence after you answer is on the same page. It reads every answer out loud.',
      zh: { caption: '也確認「音效」有勾選。', detail: '同一頁還有「作答後唸出單字或句子」，它會把每個答案唸出來。' },
      shot: 'sfx', highlight: { text: 'Sound effects', sel: 'label', zh: '音效' },
    },
    {
      caption: 'The app updates by itself. To check now, open Help and about and tap Check for updates.',
      detail: 'New versions install when you are not in a lesson. A short Updating screen shows, then the app restarts. Your version number is shown here too.',
      zh: { caption: 'App 會自動更新。要馬上檢查，在「說明與關於」點「Check for updates」。', detail: '你沒在上課時，新版本會自動安裝。畫面會短暫顯示更新中，然後 App 重新開啟。這裡也有你的版本號碼。' },
      shot: 'update', highlight: { text: 'Check for updates', sel: 'button' },
      before: async (h) => {
        await h.settingsTo('Help and about')
        await h.page.evaluate(() => { for (const p of document.querySelectorAll('p.note.small')) if (/^Version /.test(p.textContent)) p.textContent = 'Version (your version number)' })
        await center(h, 'button', ['Check for updates'])
      },
    },
    {
      caption: 'The app has a new address: tctrainer.app',
      detail: 'If you used the old address (it ends in workers.dev), you will see a notice. Open tctrainer.app instead, and sign in again. Your account brings your progress back.',
      zh: { caption: 'App 有新網址了：tctrainer.app', detail: '如果你用的是舊網址（結尾是 workers.dev），會看到一則通知。請改開 tctrainer.app，再登入一次。帳號會把你的進度帶回來。' },
      shot: 'address',
      before: async (h) => h.showCard(ADDRESS(await isZh(h))),
      hold: 5000,
    },
    {
      caption: 'No account? Back up first. In Settings, tap Your data, then tap Download a backup.',
      detail: 'The backup is a file with your progress and settings. Keep it safe, for example in your Files app or email it to yourself.',
      zh: { caption: '沒有帳號？先備份。在「設定」點「你的資料」，再點「Download a backup」。', detail: '備份是一個檔案，裡面有你的進度和設定。請好好保存，例如存在「檔案」App，或寄給自己。' },
      shot: 'backup', highlight: { text: 'Download a backup' },
      before: async (h) => { await h.hideCard(); await h.settingsTo('Your data'); await center(h, 'button', ['Download a backup']); await h.reveal({ text: 'Download a backup' }, 0.35) },
    },
    {
      caption: 'On the new address, tap Restore from a backup and choose your file.',
      detail: 'The app asks you to confirm. Tap Replace my progress. This replaces the progress on that phone.',
      zh: { caption: '在新網址點「Restore from a backup」，選你的檔案。', detail: 'App 會請你確認，點「Replace my progress」。這會取代那支手機上的進度。' },
      shot: 'restore', highlight: { text: 'Restore from a backup', sel: 'label' },
    },
  ],
}
