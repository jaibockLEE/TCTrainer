// Loads the Camera tool's dictionary: our book words first, then CC-CEDICT (CC BY-SA 4.0, published by MDBG; adapted copy
// in public/cedict/, made by app/scripts/build-cedict.mjs). Fetched the first time the tool reads a photo (~3 MB over the
// network, compressed), then kept on the device by the service worker (cache "tools-media-v1").
import { bookLexicon, mergeLexicons, parseCedict, type Lexicon } from './words'

/** The converted file in public/cedict/ (a new export gets a new name, so a cached old one is never mistaken for it). */
export const CEDICT_FILE = 'cedict-2026-11-09.txt'

export const CEDICT_CREDIT = {
  text: 'English and pinyin for words outside the books come from CC-CEDICT, published by MDBG, under the Creative Commons Attribution-ShareAlike 4.0 licence.',
  link: 'https://cc-cedict.org/wiki/',
  license: 'https://creativecommons.org/licenses/by-sa/4.0/',
}

let loading: Promise<Lexicon> | null = null

/** The merged dictionary. Without a connection on first use, or if the file fails, it falls back to the book words only. */
export function loadLexicon(): Promise<{ lex: Lexicon; full: boolean }> {
  const book = bookLexicon()
  const attempt = (loading ??= (async () => {
    const res = await fetch(`${import.meta.env.BASE_URL}cedict/${CEDICT_FILE}`)
    if (!res.ok) throw new Error(`dictionary ${res.status}`)
    return mergeLexicons(book, parseCedict(await res.text()))
  })())
  return attempt.then(
    (lex) => ({ lex, full: true }),
    () => { loading = null; return { lex: book, full: false } },
  )
}
