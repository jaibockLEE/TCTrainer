"""Gives a word-final third tone its full dip-and-rise (Chao 214).

The Taiwan TTS voices say third tone as a short low fall (21). For teaching we
want the full "down, then up" shape on a third tone that ends a word (and on
single-character words). A third tone in the middle of a word stays low (the
"half third tone"), as speakers say it.

Uses Praat (via praat-parselmouth) to replace the pitch of the last syllable
with a 214 contour and lengthen it a little, then re-encodes the MP3.

    python scripts/tone3.py public/audio/b1-1-2.mp3 hǎo        (one clip, for testing)

Normally called from generate_audio_edge.py for every new clip.
"""

import re
import sys
import unicodedata

import lameenc
import numpy as np
import parselmouth
from parselmouth.praat import call

# ---- Pinyin: syllables and tones (mirrors src/lib/pinyin.ts and classify.ts) ----

_MARKS = {"a": "āáǎà", "e": "ēéěè", "i": "īíǐì", "o": "ōóǒò", "u": "ūúǔù", "ü": "ǖǘǚǜ"}
_TONED = {m: (base, i + 1) for base, marks in _MARKS.items() for i, m in enumerate(marks)}
_INITIALS = ["zh", "ch", "sh", "b", "p", "m", "f", "d", "t", "n", "l", "g", "k", "h", "j", "q", "x", "r", "z", "c", "s"]
_FINALS = ["a", "o", "e", "ai", "ei", "ao", "ou", "an", "en", "ang", "eng", "ong", "i", "ia", "ie", "iao", "iu",
           "ian", "in", "iang", "ing", "iong", "u", "ua", "uo", "uai", "ui", "uan", "un", "uang", "ü", "üe", "üan", "ün", "ue"]
_ZERO = ["a", "o", "e", "ai", "ei", "ao", "ou", "an", "en", "ang", "eng", "er", "yi", "ya", "yo", "ye", "yao", "you",
         "yan", "yin", "yang", "ying", "yong", "wu", "wa", "wo", "wai", "wei", "wan", "wen", "wang", "weng", "yu", "yue", "yuan", "yun"]
_VALID = set(_ZERO) | {i + f for i in _INITIALS for f in _FINALS}


def _split_run(run: str) -> list[int] | None:
    """Tones of the syllables in one run of pinyin letters (5 = neutral), or None."""
    letters = []
    for ch in unicodedata.normalize("NFC", run):
        base, tone = _TONED.get(ch.lower(), (ch.lower().replace("v", "ü"), None))
        letters.append((base, tone))
    n = len(letters)
    best: list[tuple[int, int] | None] = [None] * (n + 1)
    best[0] = (0, -1)
    for i in range(n):
        if best[i] is None:
            continue
        for j in range(i + 1, min(n, i + 6) + 1):
            seg = letters[i:j]
            base = "".join(b for b, _ in seg)
            erhua = base == "r" and i > 0 and j == n
            if (base not in _VALID and not erhua) or sum(t is not None for _, t in seg) > 1:
                continue
            if best[j] is None or best[i][0] + 1 < best[j][0]:
                best[j] = (best[i][0] + 1, i)
    if best[n] is None:
        return None
    cuts, j = [], n
    while j > 0:
        i = best[j][1]
        cuts.insert(0, (i, j))
        j = i
    tones = []
    for i, j in cuts:
        seg = letters[i:j]
        if "".join(b for b, _ in seg) == "r" and tones:
            continue  # erhua joins the previous syllable
        tones.append(next((t for _, t in seg if t is not None), 5))
    return tones


def spoken_tones(pinyin: str) -> list[int]:
    """Tones as said: first reading only, brackets dropped, 3-3 sandhi applied."""
    first = re.sub(r"\(.*?\)|（.*?）", "", pinyin.split("/")[0])
    tones: list[int] = []
    for run in re.findall(r"[a-zA-ZüÜvVÀ-ɏ]+", first):
        tones += _split_run(run) or []
    return [2 if t == 3 and i + 1 < len(tones) and tones[i + 1] == 3 else t for i, t in enumerate(tones)]


def needs_dip(pinyin: str) -> bool:
    tones = spoken_tones(pinyin)
    return bool(tones) and tones[-1] == 3


# ---- Audio ----

#: Mid pitch of each voice in semitones re 100 Hz (measured with tools/tune.ts).
VOICE_REF = {"zh-TW-HsiaoChenNeural": 14.19, "zh-TW-HsiaoYuNeural": 11.89, "zh-TW-YunJheNeural": -1.04}

#: The 214 contour as (fraction of the syllable, semitones re the voice's mid pitch).
DIP = [(0.0, -2.5), (0.2, -4.5), (0.5, -6.0), (0.62, -5.8), (1.0, 2.0)]
#: A full third tone is the longest tone; stretch the syllable to at least this long (seconds).
MIN_LENGTH = 0.36
MAX_STRETCH = 1.8


def _hz(semitones: float, ref: float) -> float:
    return 100 * 2 ** ((semitones + ref) / 12)


def _last_syllable(snd: parselmouth.Sound, weights: list[float]) -> tuple[float, float] | None:
    """Start and end time of the word's last syllable (same approach as src/lib/tones/segment.ts)."""
    pitch = snd.to_pitch(time_step=0.01, pitch_floor=75, pitch_ceiling=600)
    times = pitch.xs()
    voiced = pitch.selected_array["frequency"] > 0
    # Voiced runs, bridging dropouts of up to 3 frames and dropping blips under 60 ms at the edges.
    runs: list[list[int]] = []
    for k, v in enumerate(voiced):
        if not v:
            continue
        if runs and k - runs[-1][1] <= 4:
            runs[-1][1] = k
        else:
            runs.append([k, k])
    runs = [r for r in runs if r[1] - r[0] >= 2]
    while len(runs) > 1 and runs[0][1] - runs[0][0] < 5:
        runs.pop(0)
    while len(runs) > 1 and runs[-1][1] - runs[-1][0] < 5:
        runs.pop()
    if not runs:
        return None
    end = times[runs[-1][1]] + 0.005
    if len(weights) == 1:
        return times[runs[0][0]] - 0.005, end

    total_voiced = sum(b - a + 1 for a, b in runs)
    target = total_voiced * sum(weights[:-1]) / sum(weights)
    reach = 0.18 * total_voiced
    # A real pause near the predicted boundary wins.
    pos = 0
    for a, b in runs[:-1]:
        pos += b - a + 1
        nxt = runs[runs.index([a, b]) + 1][0]
        if abs(pos - target) <= reach and runs.index([a, b]) == len(runs) - 2:
            return times[nxt] - 0.005, end
    # Otherwise the deepest loudness dip near the predicted point.
    frames = [k for a, b in runs for k in range(a, b + 1)]
    guess = frames[min(len(frames) - 1, int(round(target)))]
    intensity = snd.to_intensity(minimum_pitch=75, time_step=0.01)
    lo, hi = frames[max(0, int(target - reach))], frames[min(len(frames) - 1, int(target + reach))]
    level = [call(intensity, "Get value at time", times[k], "cubic") for k in range(lo, hi + 1)]
    dips = [i for i in range(1, len(level) - 1) if level[i] <= level[i - 1] and level[i] <= level[i + 1]]
    if dips:
        best = min(dips, key=lambda i: level[i])
        return times[lo + best], end
    return times[guess], end


def dip_final_third_tone(path: str, pinyin: str, voice: str = "zh-TW-HsiaoChenNeural") -> bool:
    """Rewrites the clip at `path` in place. Returns False if it had nothing to change or failed."""
    tones = spoken_tones(pinyin)
    if not tones or tones[-1] != 3:
        return False
    snd = parselmouth.Sound(path)
    weights = [0.6 if t == 5 else 1.0 for t in tones]
    span = _last_syllable(snd, weights)
    if span is None:
        return False
    start, end = span
    length = end - start
    if length < 0.06:
        return False

    pitch = snd.to_pitch(time_step=0.01, pitch_floor=75, pitch_ceiling=600)
    voiced = pitch.selected_array["frequency"]
    median = float(np.median(voiced[voiced > 0])) if (voiced > 0).any() else 200.0
    ref = VOICE_REF.get(voice, 12 * np.log2(median / 100))

    manipulation = call(snd, "To Manipulation", 0.01, 75, 600)
    tier = call(manipulation, "Extract pitch tier")
    call(tier, "Remove points between", start, end)
    for fraction, semitones in DIP:
        call(tier, "Add point", start + fraction * length, _hz(semitones, ref))
    call([tier, manipulation], "Replace pitch tier")

    stretch = min(MAX_STRETCH, max(1.0, MIN_LENGTH / length))
    durations = call("Create DurationTier", "stretch", 0, snd.duration)
    for t, factor in [(start - 0.005, 1.0), (start, stretch), (end, stretch), (end + 0.005, 1.0)]:
        call(durations, "Add point", max(0.0, t), factor)
    call([durations, manipulation], "Replace duration tier")

    out = call(manipulation, "Get resynthesis (overlap-add)")
    samples = np.clip(out.values[0], -1, 1)
    encoder = lameenc.Encoder()
    encoder.set_bit_rate(48)
    encoder.set_in_sample_rate(int(out.sampling_frequency))
    encoder.set_channels(1)
    encoder.set_quality(2)
    pcm = (samples * 32767).astype("<i2").tobytes()
    with open(path, "wb") as f:
        f.write(encoder.encode(pcm) + encoder.flush())
    return True


if __name__ == "__main__":
    clip, pinyin = sys.argv[1], sys.argv[2]
    print("changed" if dip_final_third_tone(clip, pinyin) else "unchanged", spoken_tones(pinyin))
