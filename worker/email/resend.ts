import { EmailConfigError, type EmailSender } from './types'

/** Resend's error `name` and `message` (e.g. "validation_error: The domain is not verified"), for the log. Addresses and key-like tokens are masked. */
export async function describeError(res: Response): Promise<string> {
  try {
    const j = (await res.json()) as { name?: unknown; message?: unknown } | null
    const clean = (v: unknown, max: number) =>
      typeof v === 'string'
        ? v.replace(/[^\s@<>]*@[^\s@<>]*/g, '[address]').replace(/\b(re_|sk_|key_)[A-Za-z0-9_]+/g, '[key]').replace(/[\r\n]+/g, ' ').slice(0, max)
        : ''
    const name = clean(j?.name, 60)
    const message = clean(j?.message, 200)
    return name || message ? ` name=${name || '-'} message=${message || '-'}` : ''
  } catch {
    return ''
  }
}

/**
 * Resend (https://resend.com). 4xx = our request is wrong (not retryable); 5xx or a network failure
 * is worth retrying. Never logs the address, subject or body.
 */
export function makeResendSender(env: { EMAIL_API_KEY?: string; EMAIL_FROM?: string }, fetchImpl: typeof fetch = fetch): EmailSender {
  const { EMAIL_API_KEY: key, EMAIL_FROM: from } = env
  if (!key || !from) throw new EmailConfigError('The resend email provider needs the EMAIL_API_KEY secret and the EMAIL_FROM variable.')
  return {
    async send(message) {
      try {
        const res = await fetchImpl('https://api.resend.com/emails', {
          method: 'POST',
          headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ from, to: [message.to], subject: message.subject, text: message.text, ...(message.html ? { html: message.html } : {}) }),
        })
        if (res.ok) return { ok: true }
        console.error(`email: resend answered ${res.status}${await describeError(res)}`)
        return { ok: false, retryable: res.status >= 500 }
      } catch {
        console.error('email: resend request failed')
        return { ok: false, retryable: true }
      }
    },
  }
}
