import { CODE_TTL_MIN } from '../../shared'
import type { EmailMessage } from './types'

/** The name shown as the sender and in the email text. Change it here. */
export const EMAIL_FROM_NAME = 'TC Trainer'

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** The sign-in code email: plain text first, no links, images or tracking. */
export function loginCodeEmail(to: string, code: string): EmailMessage {
  const text =
    `Your ${EMAIL_FROM_NAME} sign-in code is ${code}\n\n` +
    `You are getting this because someone asked to sign in to ${EMAIL_FROM_NAME} with this email address. ` +
    `The code expires in ${CODE_TTL_MIN} minutes. If it wasn't you, you can ignore this email.\n\n` +
    `${EMAIL_FROM_NAME}\n`
  const html =
    `<p>Your ${esc(EMAIL_FROM_NAME)} sign-in code is</p>` +
    `<p style="font-size:24px;letter-spacing:4px"><strong>${esc(code)}</strong></p>` +
    `<p>You are getting this because someone asked to sign in to ${esc(EMAIL_FROM_NAME)} with this email address. ` +
    `The code expires in ${CODE_TTL_MIN} minutes. If it wasn't you, you can ignore this email.</p>`
  return { to, subject: `Your ${EMAIL_FROM_NAME} code: ${code}`, text, html }
}

/** The account-deletion confirmation code email. */
export function deleteCodeEmail(to: string, code: string): EmailMessage {
  const text =
    `Your ${EMAIL_FROM_NAME} account deletion code is ${code}\n\n` +
    `Someone signed in to ${EMAIL_FROM_NAME} with this email address asked to delete the account and all its synced data. ` +
    `The code expires in ${CODE_TTL_MIN} minutes. If it wasn't you, ignore this email and your account stays as it is.\n\n` +
    `${EMAIL_FROM_NAME}\n`
  return { to, subject: `Your ${EMAIL_FROM_NAME} deletion code: ${code}`, text }
}

const fmtDate = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

/** Account-lifecycle notice: the account has been unused for nearly 24 months and will be deleted. Nothing else. */
export function inactivityWarningEmail(to: string, deleteOn: number, siteUrl?: string): EmailMessage {
  const date = fmtDate(deleteOn)
  const where = siteUrl ? ` at ${siteUrl}` : ''
  const text =
    `Your ${EMAIL_FROM_NAME} account has not been used for almost two years.\n\n` +
    `If nothing changes, your account and all the progress saved in it will be permanently deleted on ${date}.\n\n` +
    `To keep it, just sign in${where}. Signing in, or syncing from a device that is already signed in, starts the clock again.\n\n` +
    `If you no longer want the account, you don't need to do anything. You are getting this one email because it is our policy to delete unused accounts.\n\n` +
    `${EMAIL_FROM_NAME}\n`
  const html =
    `<p>Your ${esc(EMAIL_FROM_NAME)} account has not been used for almost two years.</p>` +
    `<p>If nothing changes, your account and all the progress saved in it will be permanently deleted on <strong>${esc(date)}</strong>.</p>` +
    `<p>To keep it, just sign in${esc(where)}. Signing in, or syncing from a device that is already signed in, starts the clock again.</p>` +
    `<p>If you no longer want the account, you don't need to do anything. You are getting this one email because it is our policy to delete unused accounts.</p>`
  return { to, subject: `Your ${EMAIL_FROM_NAME} account will be deleted on ${date}`, text, html }
}
