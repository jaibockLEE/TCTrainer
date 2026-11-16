// Credits and licences for the data, voices and libraries the app uses (Settings -> Help and about -> Credits,
// components/Credits.tsx). Every attribution in the app belongs here, not on the screens that use it. CC-CEDICT's CC BY-SA licence asks for attribution: keep its entry. AI-written wording, to be
// proofread by the owner.

export interface Credit {
  /** What it is used for, in the app's words. */
  use: string
  /** Who made it, with a link. */
  source: { name: string; href: string }[]
  /** Absent when no licence applies or none is claimed (e.g. a service). */
  licence?: { name: string; href: string }
  /** Anything else the licence or honesty asks to say (e.g. changes made). */
  note?: string
}

export const CREDITS: Credit[] = [
  {
    use: 'Word meanings and pinyin outside the books (Camera and Handwriting tools)',
    source: [{ name: 'CC-CEDICT, published by MDBG', href: 'https://cc-cedict.org/wiki/' }],
    licence: { name: 'Creative Commons Attribution-ShareAlike 4.0', href: 'https://creativecommons.org/licenses/by-sa/4.0/' },
    note: 'Adapted for TC Trainer: simplified-only headwords removed and at most four meanings kept per reading. The adapted dictionary is shared under the same licence.',
  },
  {
    use: 'Reading Chinese text from photos (Camera tool)',
    source: [{ name: 'Tesseract OCR', href: 'https://github.com/tesseract-ocr/tesseract' }, { name: 'Tesseract.js', href: 'https://github.com/naptha/tesseract.js' }],
    licence: { name: 'Apache License 2.0', href: 'https://www.apache.org/licenses/LICENSE-2.0' },
  },
  {
    use: 'Stroke order and handwriting recognition',
    source: [{ name: 'Make Me a Hanzi', href: 'https://github.com/skishore/makemeahanzi' }, { name: 'hanzi-writer-data', href: 'https://github.com/chanind/hanzi-writer-data' }],
    licence: { name: 'Arphic Public License', href: '/hanzi/LICENSE-ARPHIC.txt' },
  },
  {
    use: 'Stroke order animations and tracing',
    source: [{ name: 'Hanzi Writer', href: 'https://hanziwriter.org/' }],
    licence: { name: 'MIT License', href: 'https://github.com/chanind/hanzi-writer/blob/master/LICENSE' },
  },
  {
    use: 'QR codes for group invite links',
    source: [{ name: 'QR Code Generator by Kazuhiko Arase', href: 'https://github.com/kazuhikoarase/qrcode-generator' }],
    licence: { name: 'MIT License', href: 'https://github.com/kazuhikoarase/qrcode-generator/blob/master/LICENSE' },
    note: 'QR Code is a registered trademark of DENSO WAVE INCORPORATED.',
  },
  {
    use: 'English translations (Camera and Handwriting tools)',
    source: [{ name: 'Cloudflare Workers AI', href: 'https://developers.cloudflare.com/workers-ai/' }, { name: "Meta's M2M100 model", href: 'https://github.com/facebookresearch/fairseq/tree/main/examples/m2m_100' }],
    licence: { name: 'MIT License', href: 'https://github.com/facebookresearch/fairseq/blob/main/LICENSE' },
    note: 'Only the text you choose or write is sent for translation, never your photo.',
  },
  {
    use: 'Recordings of single words',
    source: [{ name: 'Microsoft Azure text-to-speech (Taiwan Mandarin voices)', href: 'https://learn.microsoft.com/azure/ai-services/speech-service/' }],
  },
  {
    use: 'Review scheduling (when each word comes back)',
    source: [{ name: 'ts-fsrs (FSRS algorithm)', href: 'https://github.com/open-spaced-repetition/ts-fsrs' }],
    licence: { name: 'MIT License', href: 'https://github.com/open-spaced-repetition/ts-fsrs/blob/main/LICENSE' },
  },
  {
    use: 'App framework',
    source: [{ name: 'React', href: 'https://react.dev/' }],
    licence: { name: 'MIT License', href: 'https://github.com/facebook/react/blob/main/LICENSE' },
  },
  {
    use: 'Saving your progress on the device',
    source: [{ name: 'Dexie.js', href: 'https://dexie.org/' }],
    licence: { name: 'Apache License 2.0', href: 'https://www.apache.org/licenses/LICENSE-2.0' },
  },
  {
    use: 'Celebration confetti',
    source: [{ name: 'canvas-confetti', href: 'https://github.com/catdad/canvas-confetti' }],
    licence: { name: 'ISC License', href: 'https://github.com/catdad/canvas-confetti/blob/master/LICENSE' },
  },
]
