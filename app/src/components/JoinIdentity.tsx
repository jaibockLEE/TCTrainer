import type { Ref } from 'react'
import type { BoardProfile } from '../lib/leaderboard'
import { AvatarPicker } from './AvatarPicker'
import { NicknameField } from './NicknameField'
import { suggestPair } from './leaderboardModel'
import './leaderboard.css'

/**
 * "Your nickname" (when custom names are on), a compact emoji picker and a "New suggestion" button, shown where a
 * learner joins a group. `nick` and `avatar` are the values shown now (the learner's current ones until they change them).
 */
export function JoinIdentity({ id, profile, nick, avatar, onNick, onAvatar, nickRef }: {
  id: string
  profile: BoardProfile
  nick: string
  avatar: string
  onNick: (v: string) => void
  onAvatar: (a: string) => void
  nickRef?: Ref<HTMLInputElement>
}) {
  const choose = profile.customNamesAllowed
  const shuffle = () => {
    const next = suggestPair({ nickname: nick, avatar })
    if (choose) onNick(next.nickname)
    onAvatar(next.avatar)
  }
  return (
    <>
      {choose && (
        <NicknameField
          id={`${id}-nick`} label="Your nickname" emoji={avatar} value={nick} inputRef={nickRef} onChange={onNick}
          help="Never use your real name. Change it if you like; you can change it later in Settings."
        />
      )}
      <AvatarPicker id={`${id}-avatar`} value={avatar} onChange={onAvatar} />
      <div className="buttons lb-shuffle">
        <button type="button" className="secondary" onClick={shuffle}>New suggestion</button>
      </div>
    </>
  )
}
