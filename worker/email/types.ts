export interface EmailMessage {
  to: string
  subject: string
  text: string
  html?: string
}

export type SendResult = { ok: true } | { ok: false; retryable: boolean }

export interface EmailSender {
  send(message: EmailMessage): Promise<SendResult>
}

/** Thrown when the email provider is missing or misconfigured (a deployment problem, not a user error). */
export class EmailConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EmailConfigError'
  }
}
