import { EmailConfigError, type EmailMessage, type EmailSender } from './types'

/** Messages "sent" by the dev provider, readable by tests. */
export const devOutbox: EmailMessage[] = []

/** Logs instead of sending. Refuses to exist in production so codes can never leak to logs there. */
export function makeDevSender(env: { ENVIRONMENT?: string }, outbox: EmailMessage[] = devOutbox): EmailSender {
  if (env.ENVIRONMENT === 'production') {
    throw new EmailConfigError('The dev email provider cannot be used when ENVIRONMENT is "production". Set EMAIL_PROVIDER to a real provider.')
  }
  return {
    async send(message) {
      outbox.push(message)
      console.log(`[dev email] to=${message.to} subject=${message.subject}\n${message.text}`)
      return { ok: true }
    },
  }
}
