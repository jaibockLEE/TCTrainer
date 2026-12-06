// A ClipPlayer for ONE word ("Repeat after me" for a word, components/lesson/steps/SpeakLine.tsx with step.wordId): plays
// the word's own recording (lib/audio.ts playWord, the computer voice when it has none); the slow replay uses the
// computer voice at a slow rate (a recording cannot be slowed down here). The lesson's clip player is not involved.
import { playWord, preloadWord, speakTextAsync, stopAudio, wordPlaying } from '../audio'
import type { ClipPlayer } from '../lesson/clips'
import { WORDS_BY_ID } from '../vocab'

export function wordClipPlayer(wordId: string, hanzi: string): ClipPlayer {
  let disposed = false
  /** Resolves once the word has finished (or was stopped), polling the shared player. */
  const ended = () => new Promise<void>((resolve) => {
    const t0 = Date.now()
    const tick = () => (!disposed && wordPlaying() && Date.now() - t0 < 8000 ? setTimeout(tick, 100) : resolve())
    setTimeout(tick, 150)
  })
  const player: ClipPlayer = {
    async play(_ref, fallbackText, opts) {
      if (disposed) return 'stopped'
      if (opts?.rate || !WORDS_BY_ID.has(wordId)) {
        await speakTextAsync(fallbackText || hanzi, opts?.rate ?? 0.85)
        return 'tts'
      }
      await playWord(wordId)
      await ended()
      return 'clip'
    },
    async playSequence(items, onIndex) {
      for (let i = 0; i < items.length && !disposed; i++) { onIndex(i); await player.play(items[i].ref, items[i].text) }
    },
    stop() { stopAudio() },
    preload() { void preloadWord(wordId) },
    dispose() { disposed = true; stopAudio() },
  }
  return player
}
