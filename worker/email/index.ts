import type { Env } from '../env'
import { makeDevSender } from './dev'
import { makeResendSender } from './resend'
import { EmailConfigError, type EmailSender } from './types'

export * from './types'
export { devOutbox } from './dev'

/** The email sender chosen by EMAIL_PROVIDER. Throws EmailConfigError when it is unknown, unfinished or incomplete. */
export function makeSender(env: Env, fetchImpl?: typeof fetch): EmailSender {
  const provider = env.EMAIL_PROVIDER ?? 'dev'
  switch (provider) {
    case 'dev': return makeDevSender(env)
    case 'resend': return makeResendSender(env, fetchImpl)
    case 'brevo':
    case 'cloudflare':
      throw new EmailConfigError(`The ${provider} email provider is not implemented yet.`)
    default:
      throw new EmailConfigError(`Unknown EMAIL_PROVIDER "${provider}".`)
  }
}
