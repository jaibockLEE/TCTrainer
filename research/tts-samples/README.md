# Narration voice samples

Four short clips (about 10 seconds each, mono MP3, 48 kbps) reading the same sentence, so you can listen and choose the voice
for the guide videos. They were made locally and offline by `node guides/tts/samples.mjs` (free neural text-to-speech, no cloud
service, no account).

> "Tap Settings, then tap Help and guides. Choose the guide you want, and tap Play. The steps are also written below the video,
> so you can read along at your own speed."

| File | Engine | Voice | Notes | Licence |
| --- | --- | --- | --- | --- |
| `kokoro-af_heart.mp3` | Kokoro v1.0 (82 M parameters, ONNX) | `af_heart`, American English, female | **Current default.** Warm and even; the best-rated Kokoro voice. | Model: Apache-2.0. Runtime `kokoro-onnx`: MIT. |
| `kokoro-am_michael.mp3` | Kokoro v1.0 | `am_michael`, American English, male | Calm male alternative. | same |
| `kokoro-bf_emma.mp3` | Kokoro v1.0 | `bf_emma`, British English, female | Different accent, a little brisker. | same |
| `piper-en_US-lessac-high.mp3` | Piper (`piper-tts` 1.8, VITS, ONNX) | `en_US-lessac-high`, American English, female | Clear but flatter and more "machine" than Kokoro. | Python package `piper-tts` 1.x: GPL-3.0 (it is only a local tool here; its audio output is not covered). The *voice* has its own licence (Lessac dataset): check its model card before using it for anything shipped. |

Also tried on this machine (not in the samples): Piper `en_US-amy-medium` and `en_US-libritts_r-medium` (both synthesize fine and fast; more
robotic than Kokoro).

## What worked on this machine (Windows 10, Python 3.14 only, CPU only)

* `kokoro-onnx` 0.4.7 and `piper-tts` 1.8.0 both install with plain `pip` wheels on Python 3.14 (onnxruntime 1.31 has a 3.14 wheel), in a
  venv under the git-ignored `.work/tts/`. No Python 3.11/3.12 was needed.
* Kokoro (fp32, 326 MB model + 28 MB voices) synthesizes roughly 2 to 3 times faster than real time on the CPU; Piper high is similar,
  medium voices are much faster. Either is fast enough: a whole guide's script takes well under a minute.
* **Naturalness:** these notes come from the engines' published evaluations and from the file sizes and durations here; nobody has
  listened on this machine yet. Kokoro is generally rated the most natural of the small free models (smoother intonation, fewer
  stumbles on numbers and names); Piper is clear and reliable but flatter. **Please listen to all four and pick.**

## How to choose

Edit `guides/tts.config.json` (`engine`, `voice`, `speed`) or set `TTS_ENGINE` / `TTS_VOICE` / `TTS_SPEED`, then run `npm run guides`
(captions and timing follow the new voice automatically) and `npm run guides:publish`. Piper voices other than the three listed in
`guides/tts/models.json` need their file names and SHA-256 added there. Other Kokoro voices: any of the 50+ in `voices-v1.0.bin`
(English: `af_*`, `am_*`, `bf_*`, `bm_*`); the generator lists them if a name is wrong.
