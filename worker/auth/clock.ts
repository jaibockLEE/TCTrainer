import type { Env } from '../env'

/** The current time in ms. Tests inject env.TEST_NOW for a controllable clock. */
export const nowMs = (env: Pick<Env, 'TEST_NOW'>): number => (env.TEST_NOW ? env.TEST_NOW() : Date.now())

/** One short, PII-free log line: an event name, a status and (optionally) a short hash of the user id. */
export async function logEvent(event: string, status: string | number, userId?: string): Promise<void> {
  let tag = ''
  if (userId) {
    const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(userId))
    tag = ' u=' + Array.from(new Uint8Array(d).slice(0, 4), (b) => b.toString(16).padStart(2, '0')).join('')
  }
  console.log(`auth: ${event} ${status}${tag}`)
}
