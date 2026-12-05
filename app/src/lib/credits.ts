// Credits and licences for the data, voices and libraries the app uses (Settings -> Help and about -> Credits,
// components/Credits.tsx). Every attribution in the app belongs here, not on the screens that use it. CC-CEDICT's CC BY-SA licence asks for attribution: keep its entry. AI-written wording, to be
// proofread by the owner. Project and licence names stay as their authors write them; the rest has a Chinese (Taiwan) version.
import { tr } from './i18n'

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
    use: tr('Word meanings and pinyin outside the books (Camera and Handwriting tools)', '課本以外的詞義和拼音（相機和手寫工具）'),
    source: [{ name: tr('CC-CEDICT, published by MDBG', 'CC-CEDICT（由 MDBG 發布）'), href: 'https://cc-cedict.org/wiki/' }],
    licence: { name: 'Creative Commons Attribution-ShareAlike 4.0', href: 'https://creativecommons.org/licenses/by-sa/4.0/' },
    note: tr('Adapted for TC Trainer: simplified-only headwords removed and at most four meanings kept per reading. The adapted dictionary is shared under the same licence.',
      '為 TC Trainer 做了調整：移除只有簡體的詞條，每個讀音最多保留四個意思。調整後的字典以相同的授權分享。'),
  },
  {
    use: tr('Reading Chinese text from photos (Camera tool)', '從照片讀出中文文字（相機工具）'),
    source: [{ name: 'Tesseract OCR', href: 'https://github.com/tesseract-ocr/tesseract' }, { name: 'Tesseract.js', href: 'https://github.com/naptha/tesseract.js' }],
    licence: { name: 'Apache License 2.0', href: 'https://www.apache.org/licenses/LICENSE-2.0' },
  },
  {
    use: tr('Stroke order and handwriting recognition', '筆順和手寫辨識'),
    source: [{ name: 'Make Me a Hanzi', href: 'https://github.com/skishore/makemeahanzi' }, { name: 'hanzi-writer-data', href: 'https://github.com/chanind/hanzi-writer-data' }],
    licence: { name: 'Arphic Public License', href: '/hanzi/LICENSE-ARPHIC.txt' },
  },
  {
    use: tr('Stroke order for 嚐 and 溼 (Taiwan forms)', '嚐和溼的筆順（台灣字形）'),
    source: [{ name: 'AnimCJK', href: 'https://github.com/parsimonhi/animCJK' }],
    licence: { name: 'Arphic Public License', href: '/hanzi/LICENSE-ARPHIC.txt' },
    note: tr('Copyright 2016-2026 FM&SH. Used unchanged apart from the number format.', 'Copyright 2016-2026 FM&SH。除了數字格式之外未做修改。'),
  },
  {
    use: tr('Stroke order for 遶 (Taiwan form)', '遶的筆順（台灣字形）'),
    source: [{ name: 'AnimCJK', href: 'https://github.com/parsimonhi/animCJK' }],
    licence: { name: 'Arphic Public License', href: '/hanzi/LICENSE-ARPHIC.txt' },
    note: tr('Copyright 2016-2026 FM&SH. Assembled from AnimCJK\'s 繞 and 遠: the 堯 of 繞, resized into the place of 袁 in 遠, then the 辶 of 遠.', 'Copyright 2016-2026 FM&SH。由 AnimCJK 的「繞」和「遠」組合而成：取「繞」的「堯」，縮放到「遠」中「袁」的位置，再加上「遠」的「辶」。'),
  },
  {
    use: tr('Stroke order animations and tracing', '筆順動畫和描寫'),
    source: [{ name: 'Hanzi Writer', href: 'https://hanziwriter.org/' }],
    licence: { name: 'MIT License', href: 'https://github.com/chanind/hanzi-writer/blob/master/LICENSE' },
  },
  {
    use: tr('QR codes for group invite links', '群組邀請連結的 QR Code'),
    source: [{ name: 'QR Code Generator by Kazuhiko Arase', href: 'https://github.com/kazuhikoarase/qrcode-generator' }],
    licence: { name: 'MIT License', href: 'https://github.com/kazuhikoarase/qrcode-generator/blob/master/LICENSE' },
    note: tr('QR Code is a registered trademark of DENSO WAVE INCORPORATED.', 'QR Code 是 DENSO WAVE INCORPORATED 的註冊商標。'),
  },
  {
    use: tr('English translations (Camera and Handwriting tools)', '英文翻譯（相機和手寫工具）'),
    source: [{ name: 'Cloudflare Workers AI', href: 'https://developers.cloudflare.com/workers-ai/' }, { name: tr("Meta's M2M100 model", 'Meta 的 M2M100 模型'), href: 'https://github.com/facebookresearch/fairseq/tree/main/examples/m2m_100' }],
    licence: { name: 'MIT License', href: 'https://github.com/facebookresearch/fairseq/blob/main/LICENSE' },
    note: tr('Only the text you choose or write is sent for translation, never your photo.', '只有你選取或寫下的文字會送去翻譯，絕不會傳送你的照片。'),
  },
  {
    use: tr('Recordings of single words', '單字的錄音'),
    source: [{ name: tr('Microsoft Azure text-to-speech (Taiwan Mandarin voices)', 'Microsoft Azure 文字轉語音（台灣華語語音）'), href: 'https://learn.microsoft.com/azure/ai-services/speech-service/' }],
  },
  {
    use: tr('Review scheduling (when each word comes back)', '複習排程（每個字什麼時候再出現）'),
    source: [{ name: tr('ts-fsrs (FSRS algorithm)', 'ts-fsrs（FSRS 演算法）'), href: 'https://github.com/open-spaced-repetition/ts-fsrs' }],
    licence: { name: 'MIT License', href: 'https://github.com/open-spaced-repetition/ts-fsrs/blob/main/LICENSE' },
  },
  {
    use: tr('App framework', 'App 架構'),
    source: [{ name: 'React', href: 'https://react.dev/' }],
    licence: { name: 'MIT License', href: 'https://github.com/facebook/react/blob/main/LICENSE' },
  },
  {
    use: tr('Saving your progress on the device', '把進度存在裝置上'),
    source: [{ name: 'Dexie.js', href: 'https://dexie.org/' }],
    licence: { name: 'Apache License 2.0', href: 'https://www.apache.org/licenses/LICENSE-2.0' },
  },
  {
    use: tr('Celebration confetti', '慶祝的彩帶'),
    source: [{ name: 'canvas-confetti', href: 'https://github.com/catdad/canvas-confetti' }],
    licence: { name: 'ISC License', href: 'https://github.com/catdad/canvas-confetti/blob/master/LICENSE' },
  },
]
