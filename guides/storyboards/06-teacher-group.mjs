// Most Friends and Admin tools screens are not translated yet: in the Chinese guide their buttons keep their English labels
// (named in 「」). Translated so far: the tab (朋友) and the weekly-lessons words (讓這個群組看到每週課程, 儲存課程).
/** Scrolls the first visible `sel` whose text contains one of `texts` (any, when none given) into the middle of its scroll area. */
const center = (h, sel, texts = []) => h.page.waitForFunction((sel, texts) => {
  const el = [...document.querySelectorAll(sel)].find((e) => e.getClientRects().length && (!texts.length || texts.some((t) => e.textContent.includes(t))))
  el?.scrollIntoView({ block: 'center' })
  return !!el
}, { timeout: 20000 }, sel, texts)

export default {
  id: 'teacher-group',
  title: 'Teacher: create a group and manage it',
  audience: 'teacher',
  for: 'teachers',   // who the app shows it to: 'everyone' | 'teachers' (admin/super accounts; UI-level only, the files are public)
  summary: 'Create a group, share the invite link, set this week’s lessons, and rename, promote or remove members.',
  zh: {
    title: '老師：建立和管理群組',
    summary: '建立群組、分享邀請連結、設定本週課程，以及幫成員改名、設為管理員或移除成員。',
  },
  fake: { leaderboard: true, signedIn: true, customNames: true, role: 'admin' },
  steps: [
    {
      caption: 'Sign in with your teacher account. Tap Friends.',
      detail: 'Only teachers see Create a group and Admin tools. If you do not, tap Ask for teacher access on the Friends tab. The owner turns on class tools for your email.',
      zh: { caption: '用老師帳號登入，點「朋友」。', detail: '只有老師才看得到「Create a group」和「Admin tools」。如果看不到，請在「朋友」分頁點「Ask for teacher access」。App 的負責人會幫你的 Email 開啟班級工具。' },
      shot: 'tab', tap: { text: 'Friends', sel: 'nav.tabs button', exact: true, zh: '朋友' },
    },
    {
      caption: 'Under Create a group, type a name such as Class 3B.',
      detail: 'Learners see this name. Up to 30 letters, numbers or spaces.',
      zh: { caption: '在「建立群組」下面輸入名稱，例如 Class 3B。', detail: '學生會看到這個名稱。最多 30 個字母、數字或空格。' },
      shot: 'name', tap: 'section.lb input:not(.lb-code):not(#lb-join-nick)',
      action: async (h) => { await h.page.keyboard.type('Class 3B', { delay: h.video ? 100 : 0 }); await h.hold(300) },
    },
    {
      caption: 'Tap Create group.',
      zh: { caption: '點「Create group」。' },
      shot: 'create', tap: { text: 'Create group', sel: 'button', exact: true },
    },
    {
      caption: 'Tap Share invite link and send it to your learners.',
      detail: 'Learners tap the link, sign in, and join with one tap. Copy code gives the 8-letter code if someone cannot use the link.',
      zh: { caption: '點「Share invite link」，把連結傳給學生。', detail: '學生點連結、登入，一點就能加入。如果有人不能用連結，「Copy code」可以複製 8 個字元的代碼。' },
      shot: 'invite', highlight: { text: 'Share invite link' },
      before: (h) => h.waitText(/is ready/),
    },
    {
      caption: 'Tap Done. The invite is always in Admin tools later.',
      zh: { caption: '點「Done」。之後隨時可以在「Admin tools」找到邀請。' },
      shot: 'done', tap: { text: 'Done', sel: 'button', exact: true },
    },
    {
      caption: 'Tap Admin tools under the board.',
      detail: 'Admin tools has Members, Weekly lessons, and Invite link and code, each on its own page.',
      zh: { caption: '點排行榜下面的「Admin tools」。', detail: '「Admin tools」裡有「Members」、「Weekly lessons」和「Invite link and code」，各自是一頁。' },
      shot: 'tools', tap: '[data-admin-row="admin-tools"]',
      before: (h) => center(h, '[data-admin-row="admin-tools"]'),
    },
    {
      caption: 'Tap Weekly lessons, then tick Show weekly lessons to this group.',
      detail: 'This week’s lessons tell learners which lessons to practise this week. They show as a card on each learner’s Study page.',
      zh: { caption: '點「Weekly lessons」，再勾選「讓這個群組看到每週課程」。', detail: '本週課程告訴學生這週要練習哪幾課，會以卡片顯示在每個學生的「學習」頁。' },
      shot: 'focus', tap: '[data-admin-row="lessons"]',
      action: async (h) => { await h.tap({ text: 'Show weekly lessons to this group', sel: 'label', zh: '讓這個群組看到每週課程' }) },
    },
    {
      caption: 'Choose this week’s lessons. Tap the lessons to practise. Pick up to 5.',
      zh: { caption: '選本週課程。點要練習的課，最多 5 課。' },
      shot: 'chapters', tap: { text: 'Lesson 1', sel: 'label' },
      before: (h) => center(h, 'label', ['Lesson 1']),
      action: async (h) => { await h.tap({ text: 'Lesson 2', sel: 'label' }) },
    },
    {
      caption: 'Tap Save lessons. Choose This week or Next week first if you like.',
      zh: { caption: '點「儲存課程」。也可以先選「This week」或「Next week」。' },
      shot: 'save', tap: { text: 'Save lessons', zh: '儲存課程' },
      before: (h) => center(h, 'button', ['Save lessons', '儲存課程']),
    },
    {
      caption: 'Tap Back to Admin tools, then Members. The list of everyone in the group loads by itself.',
      zh: { caption: '點「Back to Admin tools」，再點「Members」。成員名單會自動載入。' },
      shot: 'members', tap: { text: 'Back to Admin tools', sel: 'button' },
      action: async (h) => { await h.tap('[data-admin-row="members"]') },
    },
    {
      caption: 'Tap a name to see what you can do: rename, make admin, or remove.',
      detail: 'Rename a nickname that is not suitable. Remove someone who should not be in the group. Rotate code, under Invite link and code, stops the old code and link from working.',
      zh: { caption: '點一個名字，看可以做什麼：改名、設為管理員或移除。', detail: '不適合的暱稱可以改掉。不該在群組裡的人可以移除。「Invite link and code」裡的「Rotate code」會讓舊代碼和連結失效。' },
      shot: 'member', tap: { text: 'Calm Panda', sel: '.lb-m-row' },
    },
    {
      caption: 'Tap Make admin to let another teacher help run this group.',
      detail: 'An admin can share the invite link, set this week’s lessons and manage members. You stay the owner. Tap Remove admin to undo it.',
      zh: { caption: '點「Make admin」，讓另一位老師幫忙管理這個群組。', detail: '管理員可以分享邀請連結、設定本週課程和管理成員。你還是群組的擁有者。點「Remove admin」可以取消。' },
      shot: 'admin', tap: { text: 'Make admin', sel: 'button' },
    },
  ],
}
