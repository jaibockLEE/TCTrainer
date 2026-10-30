#!/usr/bin/env python
"""lesson-audio.py: cut, segment, QA and transcode the Text track of a lesson and write the clip refs into
public/lessons/<book>-<lesson>.json (run lesson-draft.py first).

    .work/lessonmode/venv/Scripts/python.exe app/scripts/lesson-audio.py --book 4 --lesson 5
    .work/lessonmode/venv/Scripts/python.exe app/scripts/lesson-audio.py --book 4 --all
    ... --transcribe-only      (just cache the whole-track whisper transcripts: slow, run once)
    ... --no-qa                (skip the per-line whisper round trip)
    ... --refine               (line breaks from whisper word timings: use for essay lessons whose pauses do not follow the text breaks)
    ... --out-dir DIR          (read/write lessons + audio under DIR instead of app/public/lessons)

Pipeline per lesson (source: sources/audio/Book<N>/第NN課/課本/B<N>-L<NN>-1-Text*.mp3):
  1. ffmpeg -> 16 kHz mono wav (cached under .work/lessonmode/cache/), numpy RMS at 10 ms, -40 dB: silence gaps.
  2. Whole-track whisper transcript (cached) to find the dialogue window: it starts at the first spoken line and ends
     where the learner shadowing pass begins ("Now it's your turn" tag). Override with audio.window in the
     lesson-overrides file when that guess is wrong.
  3. Boundaries: choose N-1 silence gaps inside the window so that cumulative duration follows cumulative hanzi count
     (DP, longer gaps preferred). The minimum gap is lowered step by step until the fit is tight (audio.min_gap fixes it).
  4. Round trip QA: every segment is transcribed again with whisper and compared (toneless pinyin similarity) with the
     line's hanzi. Also checks clip lengths (<= 20 s), speaking rate and speaker alternation.
  5. Pass: window is trimmed, encoded mono 24 kHz CBR 32 kbps mp3 to public/lessons/audio/<id>-text.mp3 and the
     ClipRefs are written. Fail: no audio is shipped for the lesson (the app falls back to TTS) and the lesson is
     listed in .work/lessonmode/qa/qa-report-book<N>.md.

audio override keys (lesson-overrides/<book>-<lesson>.json -> "audio"):
  window [t0, t1]       seconds of the first dialogue pass in the source track
  min_gap float         smallest silence (s) accepted as a line boundary
  boundaries [[a,b],..] N-1 explicit gaps (seconds) between consecutive lines; skips the DP
  skip_items [i,..]     0-based line indexes that are not in the audio (e.g. a stage direction that is not read)
  omit true             ship no audio for this lesson
  no_clip [lineId,..]   lines that keep their place in the timeline but get no ClipRef (e.g. a stage direction whose
                        recording also reads an English translation)

Books 1-3 (decoded text, see lesson-draft.py --source decoded) differ from Books 4-5 in three small ways, all gated by
book <= 3 so Book 4/5 results are reproducible: the end-of-pass tag may be transcribed "现在是你的 turn。" (trailing
punctuation / Chinese), English narration in the recording (stage-direction translations) is ignored by the round-trip
similarity, and a track is selected only by its own `B<book>-L<NN>-1` prefix inside the lesson folder (Book 2's
second-lesson folder also holds copies of every other lesson's tracks).
"""
import argparse
import difflib
import glob
import json
import os
import re
import subprocess
import sys
import wave

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_common import *  # noqa: E402,F401,F403

CACHE = os.path.join(WORK, 'cache')
QA_DIR = os.path.join(WORK, 'qa')
BITRATE = '32k'
SAMPLE_RATE = 24000
PAD_BEFORE, PAD_AFTER = 0.12, 0.18
LINE_OK, LESSON_MEAN_OK, LINE_FAIL = 0.62, 0.78, 0.45

_model = None


def whisper():
    global _model
    if _model is None:
        from faster_whisper import WhisperModel
        _model = WhisperModel('small', device='cpu', compute_type='int8')
    return _model


def run_ffmpeg(args):
    subprocess.run([FFMPEG, '-y', '-v', 'error'] + args, check=True)


def find_text_track(book, lesson):
    d = audio_dir(book, lesson)
    pat = os.path.join(d, f'B{book}-L{lesson:02d}-1*.mp3')
    hits = sorted(glob.glob(pat))
    if not hits:
        raise FileNotFoundError(pat)
    return hits[0]          # only this lesson's own Text track (prefix B<book>-L<NN>-1), never a neighbour's copy


def to_wav(src, tag):
    os.makedirs(CACHE, exist_ok=True)
    wav = os.path.join(CACHE, tag + '.wav')
    if not os.path.exists(wav):
        run_ffmpeg(['-i', src, '-ac', '1', '-ar', '16000', wav])
    return wav


def load_wav(wav):
    w = wave.open(wav)
    x = np.frombuffer(w.readframes(w.getnframes()), np.int16)
    return (x / 32768).astype(np.float32)


def silence_gaps(x, min_gap=0.25, thr_db=-40):
    h = 160
    n = len(x) // h
    e = np.sqrt((x[:n * h].reshape(n, h).astype(np.float64) ** 2).mean(1)) + 1e-5
    sp = 20 * np.log10(e) > thr_db
    gaps, i = [], 0
    while i < n:
        if not sp[i]:
            j = i
            while j < n and not sp[j]:
                j += 1
            if (j - i) * .01 >= min_gap:
                gaps.append((round(i * .01, 2), round(j * .01, 2)))
            i = j
        else:
            i += 1
    return gaps, n * .01


def transcribe_full(x, tag):
    p = os.path.join(CACHE, tag + '.asr.json')
    if os.path.exists(p):
        return json.load(open(p, encoding='utf8'))
    segs, _ = whisper().transcribe(x, language='zh', beam_size=1, vad_filter=False, condition_on_previous_text=False)
    out = [{'start': round(s.start, 2), 'end': round(s.end, 2), 'text': s.text.strip()} for s in segs]
    json.dump(out, open(p, 'w', encoding='utf8'), ensure_ascii=False, indent=0)
    return out


B1_NORM = False      # Book 1 only (set in main): 您/妳 -> 你 and 姊 -> 姐 before pinyin comparison (whisper writes 你好, pypinyin reads 姊 as zi)


def b1_norm(s):
    return s.replace('您', '你').replace('妳', '你').replace('姊', '姐') if B1_NORM else s


def py_toneless(text):
    import pypinyin
    text = b1_norm(text)
    text = re.sub(r'[^㐀-鿿A-Za-z0-9]', '', text)
    return ''.join(pypinyin.lazy_pinyin(text, style=pypinyin.Style.NORMAL, errors=lambda z: [z.lower()]))


IGNORE_LATIN_HEARD = False      # Books 1-3: the recording reads English translations of stage directions


def similarity(expected_hanzi, heard):
    if IGNORE_LATIN_HEARD and not re.search(r'[A-Za-z0-9]', expected_hanzi):
        heard = re.sub(r"[A-Za-z0-9][A-Za-z0-9 '.,!?:;-]*", '', heard)
    a, b = py_toneless(expected_hanzi), py_toneless(heard)
    if not a or not b:
        return 0.0
    return difflib.SequenceMatcher(None, a, b, autojunk=False).ratio()


def detect_window(asr, lines, gaps, total, legacy=True):
    """Guess [t0, t1] of the first dialogue pass from the whole-track transcript."""
    first = lines[0]['hanzi']
    probe = re.sub(r'[^㐀-鿿]', '', first)[:5]
    t_seg = None
    for s in asr:
        if s['start'] > total * 0.6:
            break
        if similarity(probe, s['text'][:len(probe) + 2]) >= 0.6:
            t_seg = s['start']; break
    if t_seg is None:
        return None
    near = [(abs(b - t_seg), b) for a, b in gaps if t_seg - 2.5 <= b <= t_seg + 1.5]
    onset = min(near)[1] if near else t_seg
    # end of the first pass: the "Now it's your turn" tag (English) or the replay of the first line
    t_end = None
    for s in asr:
        if s['start'] > onset + 15 and re.search(r'your turn|turn!?$' if legacy else r'your turn|turn\W*$', s['text'], re.I):
            t_end = s['start']; break
    if t_end is None:
        for s in asr:
            if s['start'] > onset + 25 and similarity(probe, s['text'][:len(probe) + 2]) >= 0.6:
                t_end = s['start']; break
    if t_end is None:
        return None
    # last speech of the dialogue = start of the last >=0.8 s silence that begins before the tag (+0.5 s)
    before = [a for a, b in gaps if onset + 5 < a <= t_end + 0.5 and b - a >= 0.8]
    t1 = max(before) if before else t_end
    return onset, t1, []


def choose_boundaries(gaps, t0, t1, weights, min_gap):
    """Pick len(weights)-1 silences as line boundaries. Each line's duration should be proportional to its hanzi
    count (log-ratio penalty per line) and longer silences are preferred (DP over candidate gaps)."""
    cand = [(a, b) for a, b in gaps if t0 + 0.4 < a < t1 - 0.3 and b - a >= min_gap]
    k = len(weights) - 1
    if k == 0:
        return [], 0.0
    m = len(cand)
    if m < k:
        return None, 9.9
    rbar = 0.9 * (t1 - t0) / float(sum(weights))
    INF = 1e18

    def seg_cost(w, a, b):
        d = b - a
        if d < 0.4:
            return INF
        return float(np.log(d / (w * rbar))) ** 2

    f = np.full((k + 1, m), INF)
    bp = np.zeros((k + 1, m), dtype=int)
    for i in range(m):
        f[1, i] = seg_cost(weights[0], t0, cand[i][0]) - 0.15 * min(cand[i][1] - cand[i][0], 2.5)
    for j in range(2, k + 1):
        for i in range(j - 1, m):
            best, arg = INF, -1
            for p in range(j - 2, i):
                if f[j - 1, p] >= INF:
                    continue
                c = f[j - 1, p] + seg_cost(weights[j - 1], cand[p][1], cand[i][0])
                if c < best:
                    best, arg = c, p
            if arg >= 0:
                f[j, i] = best - 0.15 * min(cand[i][1] - cand[i][0], 2.5)
                bp[j, i] = arg
    best, bi = INF, -1
    for i in range(k - 1, m):
        if f[k, i] >= INF:
            continue
        c = f[k, i] + seg_cost(weights[k], cand[i][1], t1)
        if c < best:
            best, bi = c, i
    if bi < 0:
        return None, 9.9
    idx = [bi]
    for j in range(k, 1, -1):
        idx.append(int(bp[j, idx[-1]]))
    idx = idx[::-1]
    out = [cand[i] for i in idx]
    edges = [t0] + [x for g in out for x in g] + [t1]
    worst = 0.0
    for n in range(k + 1):
        a, b = edges[2 * n], edges[2 * n + 1]
        worst = max(worst, abs(float(np.log(max(b - a, 0.05) / (weights[n] * rbar)))))
    return out, worst


def word_times(x, t0, t1, tag):
    """Per-character timings of the dialogue window from whisper word timestamps (cached): [(char, start, end)]."""
    p = os.path.join(CACHE, tag + '.words.json')
    if os.path.exists(p):
        return json.load(open(p, encoding='utf8'))
    off = max(0.0, t0 - 0.5)
    seg = x[int(off * 16000): int((t1 + 1.0) * 16000)]
    segs, _ = whisper().transcribe(seg, language='zh', beam_size=3, word_timestamps=True, condition_on_previous_text=False)
    out = []
    for s in segs:
        for w in s.words or []:
            cs = [c for c in w.word if is_cjk(c)]
            for k, c in enumerate(cs):
                d = (w.end - w.start) / len(cs)
                out.append([c, round(off + w.start + k * d, 3), round(off + w.start + (k + 1) * d, 3)])
    json.dump(out, open(p, 'w', encoding='utf8'), ensure_ascii=False)
    return out


def refine_boundaries(x, items, t0, t1, tag):
    """Boundaries from the transcript instead of line-length proportions: align the expected syllables of every line with the
    whisper word timings, then snap each line break to the silence (or lowest-energy spot) nearest the aligned time.
    Returns [(a, b)] x (len(items) - 1) or None."""
    import pypinyin
    heard = word_times(x, t0, t1, tag)
    if not heard:
        return None
    exp, line_of = [], []
    for k, (_, ln) in enumerate(items):
        cs = [c for c in b1_norm(ln['hanzi']) if is_cjk(c)]
        for syl in pypinyin.lazy_pinyin(''.join(cs), style=pypinyin.Style.NORMAL):
            exp.append(syl); line_of.append(k)
    hs = [pypinyin.lazy_pinyin(b1_norm(c), style=pypinyin.Style.NORMAL)[0] for c, _, _ in heard]
    sm = difflib.SequenceMatcher(None, exp, hs, autojunk=False)
    emap = {}
    for blk in sm.get_matching_blocks():
        for d in range(blk.size):
            emap[blk.a + d] = blk.b + d
    first = {}
    last = {}
    for i, k in enumerate(line_of):
        first.setdefault(k, i); last[k] = i
    gaps, _ = silence_gaps(x, min_gap=0.06)
    e10 = np.sqrt((x[:len(x) // 160 * 160].reshape(-1, 160).astype(np.float64) ** 2).mean(1))
    out = []
    for k in range(len(items) - 1):
        i = last[k]
        while i >= first[k] and i not in emap:
            i -= 1
        j = first[k + 1]
        while j <= last[k + 1] and j not in emap:
            j += 1
        if i < first[k] or j > last[k + 1]:
            return None
        te, ts = heard[emap[i]][2], heard[emap[j]][1]
        if ts < te:
            te = ts = (te + ts) / 2
        lo, hi = te - 0.25, ts + 0.25
        cand = [(min(b, hi) - max(a, lo), a, b) for a, b in gaps if b > lo and a < hi and a > t0 and b < t1]
        if cand:
            ov, a, b = max(cand, key=lambda c: (c[0], c[2] - c[1]))
            out.append((a, b))
        else:
            fa, fb = int(max(lo, 0) * 100), int(hi * 100) + 1
            m = (fa + int(np.argmin(e10[fa:fb]))) * 0.01
            out.append((round(m - 0.03, 2), round(m + 0.03, 2)))
    j = last[len(items) - 1]
    while j >= first[len(items) - 1] and j not in emap:
        j -= 1
    return out, (heard[emap[j]][2] if j >= first[len(items) - 1] else None)


def transcribe_slice(x, a, b):
    seg = x[int(max(0, a - 0.1) * 16000): int((b + 0.1) * 16000)]
    segs, _ = whisper().transcribe(seg, language='zh', beam_size=3, condition_on_previous_text=False)
    return ''.join(s.text for s in segs).strip()


def ffmpeg_cut(src, a, b, out):
    run_ffmpeg(['-ss', f'{a:.3f}', '-to', f'{b:.3f}', '-i', src, '-ac', '1', '-ar', str(SAMPLE_RATE),
                '-c:a', 'libmp3lame', '-b:a', BITRATE, '-write_xing', '1', out])


def mp3_duration(path):
    import av
    with av.open(path) as c:
        return float(c.duration) / 1_000_000 if c.duration else float(c.streams.audio[0].duration * c.streams.audio[0].time_base)


def process(book, lesson, qa=True, transcribe_only=False, refine=False):
    lid = f'{book}-{lesson}'
    ov = load_override(book, lesson).get('audio', {})
    path = os.path.join(PUBLIC_LESSONS, f'{lid}.json')
    data = json.load(open(path, encoding='utf8')) if not transcribe_only else None
    result = {'id': lid, 'status': 'flagged', 'notes': [], 'lines': []}
    note = result['notes'].append
    src = find_text_track(book, lesson)
    wav = to_wav(src, f'b{book}l{lesson:02d}')
    x = load_wav(wav)
    total = len(x) / 16000
    asr = transcribe_full(x, f'b{book}l{lesson:02d}')
    if transcribe_only:
        result['status'] = 'transcribed'
        return result
    if ov.get('omit'):
        note('audio omitted by override'); return result
    lines = data['dialogues'][0]['lines']
    skip = set(ov.get('skip_items', []))
    items = [(i, ln) for i, ln in enumerate(lines) if i not in skip]
    gaps, _ = silence_gaps(x)
    if 'window' in ov:
        t0, t1 = ov['window']
    else:
        dw = detect_window(asr, [ln for _, ln in items], gaps, total, legacy=book >= 4)
        if dw is None:
            note('could not find the first line in the transcript; give audio.window'); return result
        t0, t1, _ = dw
    result['window'] = [round(t0, 2), round(t1, 2)]
    weights = [max(1, sum(1 for c in ln['hanzi'] if is_cjk(c))) for _, ln in items]
    n = len(items)
    if 'boundaries' in ov:
        bounds = [tuple(b) for b in ov['boundaries']]
        fit = 0.0
    elif refine and (ov.get('refine', True)):
        t_spoken = None
        rb = refine_boundaries(x, items, t0, t1, f'b{book}l{lesson:02d}')
        if rb is None:
            note('refine: transcript alignment failed'); return result
        bounds, t_spoken = rb
        fit = 0.0
        result['refined'] = True
    else:
        bounds, fit, used = None, 9.9, None
        tries = [ov['min_gap']] if 'min_gap' in ov else [1.2, 0.9, 0.7, 0.55, 0.45, 0.35]
        best = None
        for mg in tries:
            b, f = choose_boundaries(gaps, t0, t1, weights, mg)
            if b is None:
                continue
            if best is None or f < best[1] - 0.005:
                best = (b, f, mg)
            if f < 0.5:
                break
        if best is None:
            note('not enough silence gaps for %d lines in window %s' % (n, result['window'])); return result
        bounds, fit, used = best
        result['min_gap'] = used
    result['fit'] = round(fit, 3)
    if len(bounds) != n - 1:
        note(f'segment count {len(bounds) + 1} != line count {n}'); return result
    # speech edges
    first_start = t0
    last_end = max([a for a, b in gaps if bounds[-1][1] < a <= t1] or [t1])
    if result.get('refined') and t_spoken:
        last_end = min(last_end, t_spoken + 0.25)      # never include the English "Now it's your turn" tag
    # drop trailing tag: take the last gap start that is followed by >=0.9 s silence before t1 only when no override
    segs, prev = [], first_start
    for a, b in bounds:
        segs.append((prev, a)); prev = b
    segs.append((prev, last_end))
    # QA
    scores = []
    for (i, ln), (a, b) in zip(items, segs):
        heard = transcribe_slice(x, a, b) if qa else ''
        sim = similarity(ln['hanzi'], heard) if qa else 1.0
        dur = b - a
        cps = (sum(1 for c in ln['hanzi'] if is_cjk(c)) + (2 * len(re.findall(r'[A-Za-z]+', ln['hanzi'])) if B1_NORM else 0)) / max(dur, 0.1)   # Book 1: a Latin name counts as 2 syllables
        result['lines'].append({'id': ln['id'], 'start': round(a, 2), 'end': round(b, 2), 'sim': round(sim, 2), 'cps': round(cps, 2), 'heard': heard})
        scores.append(sim)
    bad = [r for r in result['lines'] if r['sim'] < LINE_FAIL]
    weak = [r for r in result['lines'] if LINE_FAIL <= r['sim'] < LINE_OK]
    mean = float(np.mean(scores)) if scores else 0
    result['mean_sim'] = round(mean, 3)
    probs = []
    if qa:
        if bad:
            probs.append('lines below %.2f: %s' % (LINE_FAIL, ', '.join(r['id'] for r in bad)))
        if mean < LESSON_MEAN_OK:
            probs.append('mean similarity %.2f < %.2f' % (mean, LESSON_MEAN_OK))
        if len(weak) > max(1, n // 8):
            probs.append('%d weak lines (<%.2f): %s' % (len(weak), LINE_OK, ', '.join(r['id'] for r in weak)))
    for r in result['lines']:
        if r['end'] - r['start'] > 19.0:
            probs.append(f'{r["id"]} is {r["end"] - r["start"]:.1f}s long (limit 20)')
        if not (1.2 <= r['cps'] <= 7.5) and r['id'] not in ov.get('no_clip', []):
            probs.append(f'{r["id"]} speaking rate {r["cps"]} chars/s looks wrong')
    if probs:
        result['notes'] += probs
        return result
    # transcode the window
    out_a = max(0.0, first_start - 0.35)
    out_b = min(total, last_end + 0.5)
    out_name = f'{lid}-text.mp3'
    os.makedirs(AUDIO_OUT, exist_ok=True)
    out_path = os.path.join(AUDIO_OUT, out_name)
    ffmpeg_cut(src, out_a, out_b, out_path)
    dur = mp3_duration(out_path)
    size = os.path.getsize(out_path)
    data['audio'] = {'tracks': {'text': {'src': f'lessons/audio/{out_name}', 'duration': round(dur, 2), 'bytes': size}}}
    no_clip = set(ov.get('no_clip', []))
    for (i, ln), (a, b) in zip(items, segs):
        if ln['id'] in no_clip:
            continue
        s = max(0.0, a - out_a - PAD_BEFORE)
        e = min(dur - 0.02, b - out_a + PAD_AFTER)
        lines[i]['audio'] = {'track': 'text', 'start': round(s, 2), 'end': round(e, 2)}
    for i in skip:
        lines[i].pop('audio', None)
    save_json(path, data)
    result['status'] = 'ok'
    result['bytes'] = size
    result['duration'] = round(dur, 2)
    return result


def strip_audio(book, lesson):
    lid = f'{book}-{lesson}'
    path = os.path.join(PUBLIC_LESSONS, f'{lid}.json')
    data = json.load(open(path, encoding='utf8'))
    data.pop('audio', None)
    for ln in data['dialogues'][0]['lines']:
        ln.pop('audio', None)
    save_json(path, data)
    f = os.path.join(AUDIO_OUT, f'{lid}-text.mp3')
    if os.path.exists(f):
        os.remove(f)


def write_report(book, results):
    drafts = os.path.join(QA_DIR, f'draft-report-book{book}.json')
    dr = json.load(open(drafts, encoding='utf8')) if os.path.exists(drafts) else {}
    out = [f'# Book {book} lesson QA report (generated by lesson-audio.py)', '',
           'Audio: ok = every line transcribed back with whisper small and matched its hanzi (toneless pinyin similarity).',
           'Flagged lessons ship no audio (the app falls back to TTS).', '',
           '| lesson | audio | window (s) | mean sim | weakest line | bytes | notes |', '|---|---|---|---|---|---|---|']
    for r in results:
        ls = r.get('lines') or []
        weak = min(ls, key=lambda l: l['sim']) if ls else None
        out.append(f"| {r['id']} | {r['status']} | {r.get('window')} | {r.get('mean_sim')} | "
                   f"{(weak['id'] + ' ' + str(weak['sim'])) if weak else ''} | {r.get('bytes', '')} | {'; '.join(r['notes'])} |")
    weak_rows = [(r['id'], l) for r in results for l in (r.get('lines') or []) if l['sim'] < LINE_OK]
    out += ['', '## Weak lines (whisper round-trip similarity < %.2f)' % LINE_OK, '']
    out += [f"- {lid} {l['id']}: sim {l['sim']}, heard \"{l.get('heard', '')}\"" for lid, l in weak_rows] or ['- none']
    out += ['', '## Draft warnings (lesson-draft.py)', '']
    for lid, d in sorted(dr.items(), key=lambda kv: int(kv[0].split('-')[1])):
        out.append(f"### {lid}: {d['lines']} lines, grammar notes {d['grammar_written']}/{d['grammar_found']}")
        for w in d['warnings']:
            out.append(f'- {w}')
        for w in d.get('omissions', []):
            out.append(f'- omitted: {w}')
        out.append('')
    with open(os.path.join(QA_DIR, f'qa-report-book{book}.md'), 'w', encoding='utf8') as f:
        f.write(chr(10).join(out) + chr(10))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--book', type=int, required=True)
    ap.add_argument('--lesson', type=int)
    ap.add_argument('--all', action='store_true')
    ap.add_argument('--lessons', type=int, default=10)
    ap.add_argument('--no-qa', action='store_true')
    ap.add_argument('--transcribe-only', action='store_true')
    ap.add_argument('--refine', action='store_true', help='place line breaks from whisper word timings instead of line-length proportions')
    ap.add_argument('--out-dir', help='lessons dir to read/write instead of app/public/lessons (audio goes in <out-dir>/audio)')
    a = ap.parse_args()
    global IGNORE_LATIN_HEARD, B1_NORM
    IGNORE_LATIN_HEARD = a.book <= 3
    B1_NORM = a.book == 1
    if a.out_dir:
        global PUBLIC_LESSONS, AUDIO_OUT
        PUBLIC_LESSONS = os.path.abspath(a.out_dir)
        AUDIO_OUT = os.path.join(PUBLIC_LESSONS, 'audio')
    lessons = range(1, a.lessons + 1) if a.all else [a.lesson]
    os.makedirs(QA_DIR, exist_ok=True)
    results = []
    for n in lessons:
        strip_audio(a.book, n) if not a.transcribe_only else None
        try:
            r = process(a.book, n, qa=not a.no_qa, transcribe_only=a.transcribe_only, refine=a.refine)
        except Exception as e:  # keep going; report it
            r = {'id': f'{a.book}-{n}', 'status': 'flagged', 'notes': [f'error: {e!r}'], 'lines': []}
        results.append(r)
        print(r['id'], r['status'], r.get('window'), 'fit', r.get('fit'), 'mean', r.get('mean_sim'), r.get('bytes'), *r['notes'][:3])
        sys.stdout.flush()
    if not a.transcribe_only:
        rp = os.path.join(QA_DIR, f'audio-results-book{a.book}.json')
        prev = json.load(open(rp, encoding='utf8')) if os.path.exists(rp) else []
        merged = {r['id']: r for r in prev}
        merged.update({r['id']: r for r in results})
        allr = sorted(merged.values(), key=lambda r: int(r['id'].split('-')[1]))
        save_json(rp, allr)
        write_report(a.book, allr)


if __name__ == '__main__':
    main()
