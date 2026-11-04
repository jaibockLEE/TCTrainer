// Leaderboard identity word lists, shared by the Worker (authoritative: it validates avatars and generates the default
// nickname) and the app (so the avatar picker and the "New suggestion" button never duplicate the list).

export const ADJECTIVES = [
  'Quick', 'Calm', 'Bright', 'Brave', 'Cheerful', 'Clever', 'Curious', 'Gentle', 'Happy', 'Kind', 'Lucky', 'Merry',
  'Mighty', 'Patient', 'Playful', 'Proud', 'Quiet', 'Sunny', 'Swift', 'Warm', 'Witty', 'Zesty', 'Steady', 'Eager',
  'Cosy', 'Daring', 'Dreamy', 'Friendly', 'Jolly', 'Lively', 'Noble', 'Snappy',
] as const

export const ANIMALS = [
  'Panda', 'Tiger', 'Otter', 'Crane', 'Rabbit', 'Dragon', 'Koi', 'Fox', 'Owl', 'Turtle', 'Sparrow', 'Monkey',
  'Dolphin', 'Falcon', 'Lynx', 'Heron', 'Badger', 'Gecko', 'Hedgehog', 'Penguin', 'Koala', 'Swan', 'Whale', 'Deer',
  'Puffin', 'Finch', 'Pony', 'Seal', 'Robin', 'Lark', 'Newt', 'Bee',
] as const

/** The emoji a learner may pick as an avatar (the default is chosen from this set too). */
export const AVATARS: readonly string[] = [
  '🐼', '🐯', '🦦', '🐇', '🐉', '🐟', '🦊', '🦉', '🐢', '🐦', '🐒', '🐬',
  '🦅', '🐱', '🦔', '🐧', '🐨', '🦢', '🐳', '🦌', '🦫', '🐴', '🦭', '🐝',
]

/** Spoken names for the avatars, in the same order (screen readers do not all read emoji well). */
export const AVATAR_NAMES: readonly string[] = [
  'panda', 'tiger', 'otter', 'rabbit', 'dragon', 'fish', 'fox', 'owl', 'turtle', 'bird', 'monkey', 'dolphin',
  'eagle', 'cat', 'hedgehog', 'penguin', 'koala', 'swan', 'whale', 'deer', 'beaver', 'horse', 'seal', 'bee',
]

export const isAvatar = (s: unknown): s is string => typeof s === 'string' && AVATARS.includes(s)
