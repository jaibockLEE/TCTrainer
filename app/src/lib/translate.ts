// Machine translation of a short piece of Chinese for the Camera and Handwriting tools' "English" switch (POST /api/translate,
// worker/translate.ts). Only the text is sent. Answers are remembered for the session, so switching back and forth is free.
import { CSRF_HEADER, CSRF_HEADER_VALUE, TRANSLATE_MAX_CHARS, type TranslateResponse } from '@shared'

export type TranslateResult = { ok: true; english: string } | { ok: false; reason: 'offline' | 'busy' | 'unavailable' | 'tooLong' }

const memo = new Map<string, string>()

/** The text as it is sent: whitespace runs (line breaks too) become one space. */
export const translateKey = (text: string) => text.replace(/\s+/g, ' ').trim()

export async function translate(text: string, signal?: AbortSignal): Promise<TranslateResult> {
  const t = translateKey(text)
  if ([...t].length > TRANSLATE_MAX_CHARS) return { ok: false, reason: 'tooLong' }
  const known = memo.get(t)
  if (known !== undefined) return { ok: true, english: known }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ok: false, reason: 'offline' }
  let res: Response
  try {
    res = await fetch(`/api/translate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [CSRF_HEADER]: CSRF_HEADER_VALUE },
      body: JSON.stringify({ text: t }),
      signal,
    })
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e
    return { ok: false, reason: 'offline' }
  }
  if (res.status === 429) return { ok: false, reason: 'busy' }
  if (!res.ok) return { ok: false, reason: 'unavailable' }
  try {
    const { english } = (await res.json()) as TranslateResponse
    if (typeof english !== 'string' || !english) return { ok: false, reason: 'unavailable' }
    memo.set(t, english)
    return { ok: true, english }
  } catch {
    return { ok: false, reason: 'unavailable' }
  }
}
