import type { Ref } from 'react'
import type { BoardProfile } from '../lib/leaderboard'
import { AvatarPicker } from './AvatarPicker'
import { NicknameField } from './NicknameField'
import { INVITE } from '../lib/l10n/friends'
import './leaderboard.css'

/**
 * "Your nickname" (when custom names are on; the learner types their own, nothing is made up) and a compact emoji picker,
 * shown where a learner joins a group.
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
  return (
    <>
      {profile.customNamesAllowed && (
        <NicknameField
          id={`${id}-nick`} label={INVITE.nickLabel} emoji={avatar} value={nick} inputRef={nickRef} onChange={onNick}
          help={INVITE.nickHelp}
        />
      )}
      <AvatarPicker id={`${id}-avatar`} value={avatar} onChange={onAvatar} />
    </>
  )
}
