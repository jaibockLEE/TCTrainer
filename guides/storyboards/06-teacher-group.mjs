export default {
  id: 'teacher-group',
  title: 'Teacher: create a group and manage it',
  audience: 'teacher',
  for: 'teachers',   // who the app shows it to: 'everyone' | 'teachers' (admin/super accounts; UI-level only, the files are public)
  summary: 'Create a group, share the invite link, set this week’s lessons, and rename, promote or remove members.',
  fake: { leaderboard: true, signedIn: true, customNames: true, role: 'admin' },
  steps: [
    {
      caption: 'Sign in with your teacher account. Tap Friends.',
      detail: 'Only teachers see Create a group and Admin tools. If you do not, tap Ask for teacher access on the Friends tab. The owner turns on class tools for your email.',
      shot: 'tab', tap: { text: 'Friends', sel: 'nav.tabs button', exact: true },
    },
    {
      caption: 'Under Create a group, type a name such as Class 3B.',
      detail: 'Learners see this name. Up to 30 letters, numbers or spaces.',
      shot: 'name', tap: 'section.lb input:not(.lb-code):not(#lb-join-nick)',
      action: async (h) => { await h.page.keyboard.type('Class 3B', { delay: h.video ? 100 : 0 }); await h.hold(300) },
    },
    {
      caption: 'Tap Create group.',
      shot: 'create', tap: { text: 'Create group', sel: 'button', exact: true },
    },
    {
      caption: 'Tap Share invite link and send it to your learners.',
      detail: 'Learners tap the link, sign in, and join with one tap. Copy code gives the 8-letter code if someone cannot use the link.',
      shot: 'invite', highlight: { text: 'Share invite link' },
      before: (h) => h.waitText(/is ready/),
    },
    {
      caption: 'Tap Done. The invite is always in Admin tools later.',
      shot: 'done', tap: { text: 'Done', sel: 'button', exact: true },
    },
    {
      caption: 'Tap Admin tools under the board.',
      detail: 'Admin tools has Members, Weekly lessons, and Invite link and code, each on its own page.',
      shot: 'tools', tap: '[data-admin-row="admin-tools"]',
    },
    {
      caption: 'Tap Weekly lessons, then tick Show weekly lessons to this group.',
      detail: 'This week’s lessons tell learners which lessons to practise this week.',
      shot: 'focus', tap: '[data-admin-row="lessons"]',
      action: async (h) => { await h.tap({ text: 'Show weekly lessons to this group', sel: 'label' }) },
    },
    {
      caption: 'Choose this week’s lessons. Tap the lessons to practise. Pick up to 5.',
      shot: 'chapters', tap: { text: 'Lesson 1', sel: 'label' },
      action: async (h) => { await h.tap({ text: 'Lesson 2', sel: 'label' }) },
    },
    {
      caption: 'Tap Save lessons. Choose This week or Next week first if you like.',
      shot: 'save', tap: { text: 'Save lessons' },
    },
    {
      caption: 'Tap Back to Admin tools, then Members. The list of everyone in the group loads by itself.',
      shot: 'members', tap: { text: 'Back to Admin tools', sel: 'button' },
      action: async (h) => { await h.tap('[data-admin-row="members"]') },
    },
    {
      caption: 'Tap a name to see what you can do: rename, make admin, or remove.',
      detail: 'Rename a nickname that is not suitable. Remove someone who should not be in the group. Rotate code stops the old code and link from working.',
      shot: 'member', tap: { text: 'Calm Panda', sel: '.lb-m-row' },
    },
    {
      caption: 'Tap Make admin to let another teacher help run this group.',
      detail: 'An admin can share the invite link, set this week’s lessons and manage members. You stay the owner. Tap Remove admin to undo it.',
      shot: 'admin', tap: { text: 'Make admin', sel: 'button' },
    },
  ],
}
