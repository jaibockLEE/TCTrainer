import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeDevSender } from '../email/dev'
import { makeSender } from '../email'
import { makeResendSender } from '../email/resend'
import { EMAIL_FROM_NAME, loginCodeEmail } from '../email/templates'
import { EmailConfigError, type EmailMessage } from '../email/types'
import type { Env } from '../env'

const env = { EMAIL_API_KEY: 'key_secret_123', EMAIL_FROM: 'TC Trainer <login@mail.example.org>' }
const msg: EmailMessage = { to: 'learner@example.org', subject: 'Your TC Trainer code: 123456', text: 'body text 123456' }

afterEach(() => vi.restoreAllMocks())

function spyLogs() {
  const calls: unknown[][] = []
  for (const k of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, k).mockImplementation((...a) => void calls.push(a))
  return () => JSON.stringify(calls)
}

describe('resend provider', () => {
  it('posts to the Resend API with a bearer key', async () => {
    const fetchMock = vi.fn(async () => new Response('{"id":"1"}', { status: 200 }))
    const result = await makeResendSender(env, fetchMock as unknown as typeof fetch).send(msg)
    expect(result).toEqual({ ok: true })
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.resend.com/emails')
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer key_secret_123')
    expect(JSON.parse(init.body as string)).toEqual({ from: env.EMAIL_FROM, to: ['learner@example.org'], subject: msg.subject, text: msg.text })
  })

  it('maps 4xx to not retryable', async () => {
    for (const status of [400, 401, 422]) {
      const f = (async () => new Response('{}', { status })) as unknown as typeof fetch
      expect(await makeResendSender(env, f).send(msg)).toEqual({ ok: false, retryable: false })
    }
  })

  it('maps 5xx to retryable', async () => {
    const f = (async () => new Response('oops', { status: 503 })) as unknown as typeof fetch
    expect(await makeResendSender(env, f).send(msg)).toEqual({ ok: false, retryable: true })
  })

  it('maps a network error to retryable', async () => {
    const f = (async () => { throw new TypeError('fetch failed for learner@example.org') }) as unknown as typeof fetch
    expect(await makeResendSender(env, f).send(msg)).toEqual({ ok: false, retryable: true })
  })

  it('never logs the address, body or key', async () => {
    const logs = spyLogs()
    for (const f of [
      async () => new Response('{"to":"learner@example.org"}', { status: 422 }),
      async () => new Response('x', { status: 500 }),
      async () => { throw new TypeError('boom learner@example.org') },
    ]) await makeResendSender(env, f as unknown as typeof fetch).send(msg)
    const text = logs()
    expect(text).not.toContain('learner@example.org')
    expect(text).not.toContain('123456')
    expect(text).not.toContain('key_secret_123')
  })

  it("logs Resend's error name and message so deployment problems can be diagnosed, without addresses or keys", async () => {
    const logs = spyLogs()
    const body = { statusCode: 403, name: 'validation_error', message: 'The mail.example.org domain is not verified. Sent to learner@example.org with key_secret_123' }
    await makeResendSender(env, (async () => new Response(JSON.stringify(body), { status: 403 })) as unknown as typeof fetch).send(msg)
    await makeResendSender(env, (async () => new Response('<html>bad gateway</html>', { status: 502 })) as unknown as typeof fetch).send(msg)
    const text = logs()
    expect(text).toContain('resend answered 403 name=validation_error message=The mail.example.org domain is not verified.')
    expect(text).toContain('resend answered 502')
    expect(text).not.toContain('learner@example.org')
    expect(text).not.toContain('key_secret_123')
  })

  it('needs its key and from address', () => {
    expect(() => makeResendSender({ EMAIL_FROM: 'a@b.c' })).toThrow(EmailConfigError)
    expect(() => makeResendSender({ EMAIL_API_KEY: 'k' })).toThrow(EmailConfigError)
  })
})

describe('dev provider', () => {
  it('keeps an outbox and logs', async () => {
    spyLogs()
    const outbox: EmailMessage[] = []
    expect(await makeDevSender({ ENVIRONMENT: 'dev' }, outbox).send(msg)).toEqual({ ok: true })
    expect(outbox).toEqual([msg])
  })

  it('refuses to be built in production', () => {
    expect(() => makeDevSender({ ENVIRONMENT: 'production' })).toThrow(EmailConfigError)
    expect(() => makeSender({ ENVIRONMENT: 'production', EMAIL_PROVIDER: 'dev' } as Env)).toThrow(/production/)
  })
})

describe('makeSender', () => {
  it('selects by EMAIL_PROVIDER', async () => {
    const f = vi.fn(async () => new Response('{}', { status: 200 }))
    const sender = makeSender({ EMAIL_PROVIDER: 'resend', ...env } as Env, f as unknown as typeof fetch)
    await sender.send(msg)
    expect(f).toHaveBeenCalledOnce()
    spyLogs()
    expect(await makeSender({ EMAIL_PROVIDER: 'dev', ENVIRONMENT: 'dev' } as Env).send(msg)).toEqual({ ok: true })
  })

  it('throws a clear error for stubbed and unknown providers', () => {
    expect(() => makeSender({ EMAIL_PROVIDER: 'brevo' } as Env)).toThrow(/brevo.*not implemented/)
    expect(() => makeSender({ EMAIL_PROVIDER: 'cloudflare' } as Env)).toThrow(/cloudflare.*not implemented/)
    expect(() => makeSender({ EMAIL_PROVIDER: 'smoke' } as Env)).toThrow(/Unknown EMAIL_PROVIDER/)
  })
})

describe('login code email', () => {
  const m = loginCodeEmail('a@b.test', '123456')
  it('has the code in the subject and a plain text body first', () => {
    expect(m.subject).toBe('Your TC Trainer code: 123456')
    expect(m.text).toContain('123456')
    expect(m.text).toContain('expires in 10 minutes')
    expect(m.text).toContain('You are getting this because')
    expect(EMAIL_FROM_NAME).toBe('TC Trainer')
  })
  it('has no links, images or tracking', () => {
    expect(m.text + m.html).not.toMatch(/https?:|<a |<img|<script|href=/i)
  })
})
