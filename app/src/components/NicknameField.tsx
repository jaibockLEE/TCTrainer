import type { Ref } from 'react'
import { NICKNAME_MAX, nicknameProblem } from './leaderboardModel'
import { INVITE } from '../lib/l10n/friends'
import './leaderboard.css'

/**
 * A nickname text field with live, calm validation (the same checker the profile form uses). The problem text is
 * shown as soon as the text is wrong and is tied to the input with aria-describedby; the input is aria-invalid.
 */
export function NicknameField({ id, label, value, onChange, emoji, help, inputRef }: {
  id: string
  label: string
  value: string
  onChange: (v: string) => void
  /** Shown beside the label so the learner sees the name together with their emoji. */
  emoji?: string
  help?: string
  inputRef?: Ref<HTMLInputElement>
}) {
  // An empty box is not an error yet: the help text asks the learner to choose a nickname.
  const problem = value.trim() ? nicknameProblem(value) : ''
  return (
    <div className="lb-field">
      <label htmlFor={id}>{label}{emoji ? <> <span aria-hidden="true">{emoji}</span></> : null}</label>
      <input
        id={id} ref={inputRef} value={value} onChange={(e) => onChange(e.target.value)} maxLength={40} autoComplete="off" spellCheck={false}
        aria-invalid={!!problem} aria-describedby={`${id}-help`} data-testid={id}
      />
      <span id={`${id}-help`} className={problem ? 'note small lb-nick-problem' : 'note small'}>
        {problem || help || INVITE.nickDefaultHelp(NICKNAME_MAX)}
      </span>
    </div>
  )
}
