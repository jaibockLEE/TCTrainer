# Answer-feedback sound options

Owner feedback: the old synthesized feedback sounds were too shrill. Two tracks: (1) the synthesized defaults
in `app/src/lib/sfx.ts` were redesigned (shipped), (2) royalty-free clips were collected for the owner to audition
in `research/sfx-review.html` (self-contained, no network, works offline; open it in a browser). Nothing from
part 2 is in `app/public` or committed.

## 1. New synth (default)

Changes versus the old tones: fundamentals C4-G5 (a faint C6 sparkle in level-up) instead of 1.3-1.8 kHz; soft 2nd/3rd
partials via `PeriodicWave` (marimba/kalimba colour); 15 ms attack (was 8 ms) and exponential decay (no held "beep");
shared 3 kHz low-pass, a compressor and a 0.8 master gain; consonant intervals (major third, C major arpeggio,
pentatonic rise); wrong is a soft minor-third "doo-dum" (Eb4 to C4), heart-lost a muted falling pluck (A3 to D3).

Offline renders (OfflineAudioContext, 44.1 kHz) analysed with numpy. "Active" = samples above 2 % of the peak.

| sound | old centroid Hz | new centroid Hz | old energy >1 kHz | new energy >1 kHz | old peak / RMS dBFS | new peak / RMS dBFS |
|---|---|---|---|---|---|---|
| correct | 1605 | 702 | 100 % | 10 % | -8.9 / -17.6 | -14.2 / -26.8 |
| wrong | 172 | 316 | 0 % | 0 % | -9.0 / -18.0 | -14.1 / -27.0 |
| heart-lost | 121 | 259 | 0 % | 0 % | -12.4 / -19.0 | -21.2 / -30.9 |
| complete | 937 | 551 | 52 % | 6 % | -8.0 / -16.6 | -13.9 / -25.4 |
| level-up | 623 | 711 | 0 % | 13 % | -8.0 / -17.2 | -11.8 / -24.6 |

Energy above 3 kHz is 0 % for both old and new (the old tones were pure sines, so their shrillness came from pitch
and the hard attack, not from overtones). The new peaks are 5 to 9 dB lower and the average level about 9 to 11 dB lower.
Wrong and heart-lost got a higher centroid on purpose: their harmonics make them audible on phone speakers, which cannot
reproduce 150-250 Hz fundamentals. Durations: correct 0.36 s, wrong 0.37, heart-lost 0.31, complete 1.05, level-up 1.16.

## 2. Royalty-free sources

All licences were read on the source page on 2026-10-30 (fetched HTML; `License(s):` field). The Kenney zip also
contains `License.txt` ("Creative Commons Zero, CC0 ... free to use in personal, educational and commercial projects.
Support us by crediting Kenney (this is not mandatory)").

| Source | Licence (how verified) | What we took | Attribution |
|---|---|---|---|
| Kenney, Interface Sounds 1.0 - https://opengameart.org/content/interface-sounds (also https://kenney.nl/assets/interface-sounds) | CC0. OpenGameArt page field + kenney.nl page + License.txt in the zip. kenney.nl itself returns 403 to curl, so the zip came from the OpenGameArt mirror. | confirmation_001, confirmation_004, error_007, error_008, bong_001, drop_002 | None required (credit appreciated) |
| Fupi, Correct Bell - https://opengameart.org/content/correct-bell | CC0 (OpenGameArt page field) | bell.wav | None |
| Robin Lamb, UI Sound Effects - https://opengameart.org/content/ui-sound-effects-button-clicks-user-feedback-notifications | CC0 (page field; built from the public-domain VCSL and VSCO 2 CE sample libraries, per the page text; underlying libraries not independently checked) | dum | None |
| Brandon75689 (submitted by HaelDB), Point Bell - https://opengameart.org/content/point-bell | Page lists "OGA-BY 3.0, CC0" together; we use it under CC0. A dual listing is the least clear-cut, so prefer other picks if in doubt. | sd_0.wav | None if used under CC0 |
| HaelDB, UI Sounds - https://opengameart.org/content/ui-sounds-0 | CC0 (page field) | "Wrong Error", ui_sounds #1, #4, #9 (#N are the numbered files in the pack; their character is unknown to me beyond the measured spectrum) | None |

Checked but NOT downloaded or included:
- Pixabay (https://pixabay.com/service/license-summary/): free, no attribution needed, modification allowed, but no standalone
  redistribution of unmodified files, no use in trademarks, no misleading use. Not CC0, and files sit behind a site download flow.
- Mixkit: the licence text could not be retrieved (the page only linked to "View License"), so it is unverified and excluded.
- Freesound (https://freesound.org/help/faq/#licenses): per-sound licences (CC0, CC-BY, CC-BY-NC); downloading needs a login.
  Only individual CC0 sounds would be acceptable; none were selected.

Prepared clips: mono, trimmed to <= 1.4 s, 60 ms fade, high-passed at 60 Hz, scaled to the same average level
(-24 dBFS RMS over active samples, peak limited to -3 dBFS), mp3 at 48 kbps; 13 clips, about 48 KB in total. The live synth
options in the page are matched to the same average level, so the page plays everything equally loud (in the app the new
synth is quieter than that, deliberately).

I could not listen to the clips; they were chosen from spectral measurements (low centroid, little energy above 1-3 kHz)
and filenames, so some will be duds. Candidates with a high centroid (Kenney glass/pluck, Robin Lamb ding_deep) were dropped.

## 3. Integration plan if a downloaded clip is chosen

1. Copy the chosen mp3s (the page's prepared versions, `.work/sfx-review/clips/<id>.mp3`) to `app/public/sfx/<role>.mp3`
   (a few KB each). Add `LICENSES.md` there with author, URL and licence text link for each file.
2. Add `sfx/*.mp3` to the service worker precache (injectManifest glob in `vite.config`) so they work offline.
3. In `sfx.ts`, add an optional `clip` per `Sfx`; `fetch` + `decodeAudioData` once on first gesture (shared context), then play with
   `AudioBufferSourceNode` -> the existing low-pass/gain chain. Keep the synth as fallback if fetch or decode fails, and keep
   the same `playSfx` API, settings check and try/catch.
4. CC0 needs no credit, but add a short "Sound credits" line in Settings (Kenney / Fupi / Robin Lamb / HaelDB) anyway as good practice;
   it would be mandatory only for CC-BY style licences, none of which are used here.
5. Tests: SOUNDS stays for the fallback; add a test that a failed fetch falls back to the synth and never throws.

## Decision (2026-10-30)

The owner auditioned every option and picked the new soft synth for all five sounds (correct, wrong, heart-lost, complete, level-up). No downloaded clips are bundled. The CC0 candidates above remain available if that changes.
