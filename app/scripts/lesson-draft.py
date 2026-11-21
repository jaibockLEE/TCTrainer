#!/usr/bin/env python
"""lesson-draft.py: build public/lessons/<book>-<lesson>.json (text part) from a Let's Learn Mandarin textbook PDF.

AUTHORING PIPELINE (WP-H). Run with the lesson-mode venv (pymupdf, pypinyin, faster-whisper, numpy, av):

    .work/lessonmode/venv/Scripts/python.exe app/scripts/lesson-draft.py --book 4 --lesson 5
    .work/lessonmode/venv/Scripts/python.exe app/scripts/lesson-draft.py --book 4 --all
    .work/lessonmode/venv/Scripts/python.exe app/scripts/lesson-audio.py  --book 4 --all   # adds the audio
    node app/scripts/word-order-free.mjs apply                                               # word-order free groups
    (cd app && npm run lessons)                                                              # validate

What it does, per lesson (all from the PDF text layer, no OCR):
  1. Finds the lesson's pages (objectives page "By the end of this lesson", "課文 Text", "生詞 Vocabulary",
     "語法 Grammar", "Read aloud").
  2. Dialogue hanzi + speakers come from the clean "Read aloud" activity page; pinyin comes from the text pages
     (hanzi line / pinyin line pairs). Pinyin tokens are aligned to hanzi with pypinyin readings (a token must spell
     the readings of the characters it covers), so a line only gets segs when every syllable matches. The book's own
     word spacing in the pinyin becomes the segmentation; adjacent chunks that spell a words.json word (this or an
     earlier lesson) are merged and tagged with wordId.
  3. Essay lessons (no "Name：" speakers, e.g. B4 L6 and L10) become one narrator "dialogue" whose lines are groups
     of sentences (a clip must be <= 20 s); long dialogue turns are split at sentence ends the same way.
  4. Grammar notes are rebuilt from the visual block order of the grammar pages (number tag, title, explanation,
     then the worked examples that have pinyin). Anything that does not parse cleanly is omitted and listed.
  5. Dialogue english is NOT in the book. It is read from lesson-overrides/<book>-<lesson>.json ("english") and is
     AI-written draft text (the schema has no flag for that); a missing translation is left "" so `npm run lessons`
     fails loudly instead of shipping a gap.

Override file scripts/lesson-overrides/<book>-<lesson>.json (all keys optional):
  english   {lineId: text}          dialogue-line translations (required), stage directions too
  setting   str                     one-line English scene setting for the dialogue
  title     {pinyin, en, zh}        replace parsed title parts
  speakers  {zh name: {pinyin, en}} extra/changed speaker names
  lines     {lineId: {hanzi?, pinyin?, segs?: [[h, p], ...]}}   fix one line after a parse warning
  grammar   {omit: [noteNumber], title: {n: {...}}}              drop or patch notes (1-based pattern number)
            highlight {n: [hanzi fragments]}                     what to bold in the examples when the pattern's own literal
                                                                 Chinese is not it (Book 5: "highlight" inside a grammar_notes item);
                                                                 [] = bold nothing. Call/response grouping (`turn`/`exchange`) is derived
                                                                 from the printed A： / B： labels (see finish_examples).
  audio     {...}                   consumed by lesson-audio.py (window, min_gap, boundaries, omit)
"""
import argparse
import json
import os
import re
import sys

import pymupdf

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_common import *  # noqa: E402,F401,F403

NAMES = {  # given-name table (zh -> pinyin, en); extend via the override "speakers" key
    '陳芳宜': ('Chén Fāngyí', 'Chen Fangyi'),
    '高莉亞': ('Gāo Lìyǎ', 'Gloria Gao'),
    '王明文': ('Wáng Míngwén', 'Wang Mingwen'),
    '王家文': ('Wáng Jiāwén', 'Wang Jiawen'),
    '李國成': ('Lǐ Guóchéng', 'Li Guocheng'),
}
BASE_PROPERS = {'莉亞', '芳宜', '明文', '家文', '國成', '何希', '臺灣', '臺北', '美國', '桃園', '中山', '臺東', '花蓮', '蘭嶼', '屏東'}
NAME_PY = {}
for _zh, (_py, _en) in NAMES.items():
    NAME_PY[_zh] = _py
    if len(_zh) == 3:
        NAME_PY[_zh[1:]] = _py.split(' ', 1)[1] if ' ' in _py else _py
NEUTRAL = {'de', 'le', 'ma', 'ne', 'ba', 'a', 'ya', 'ge', 'zi', 'men', 'me', 'zhe', 'guo', 'la', 'wa', 'ou', 'o', 'ha', 'hng'}
SENT = re.compile(r'[^。？！]*[。？！]+[」』）”]*|[^。？！]+$')
MAX_LINE_CHARS = 40          # split dialogue turns longer than this (a ClipRef must be <= 20 s)
ESSAY_MIN, ESSAY_MAX = 18, 34


def blocks_of(page):
    """Visual-order text blocks (header/footer stripped): [(y0, x0, text)]."""
    out = []
    for b in page.get_text('blocks'):
        x0, y0, x1, y1, text = b[:5]
        t = text.strip('\n')
        if not t.strip() or y0 < 78 and (x0 < 330 or y0 < 45) and ('Lesson' in t or re.fullmatch(r'.*[A-Za-z’ ]+', t)) and y1 < 80:
            continue
        if y0 > 800 and re.fullmatch(r'\s*\d{3}\s*', t):
            continue
        out.append((y0, x0, t))
    out.sort(key=lambda b: (round(b[0]), b[1]))
    return out


def is_pinyin_line(l):
    if CJK.search(l) or not re.search(r'[A-Za-zÀ-ɏ]', l):
        return False
    toks = re.findall(r"[A-Za-zÀ-ɏ’']+", l)
    if not toks:
        return False
    toned = sum(bool(TONED.search(t)) for t in toks)
    return toned / len(toks) >= 0.4 or all(t.lower() in NEUTRAL for t in toks)


def clean_pinyin_text(l):
    return l.replace('ɡ', 'g').replace(' ', ' ').replace('‘', '‘').strip()


_STARTS = {}
_DOCS = {}


def get_doc(book):
    if book not in _DOCS:
        _DOCS[book] = pymupdf.open(pdf_path(book))
    return _DOCS[book]


class Lesson:
    def __init__(self, doc, book, lesson, warn):
        self.doc, self.book, self.lesson, self.warn = doc, book, lesson, warn
        key = doc.name
        if key not in _STARTS:
            _STARTS[key] = [i for i in range(len(doc)) if 'By the end of this lesson' in doc[i].get_text()[:200]]
        starts = _STARTS[key]
        if lesson > len(starts):
            raise SystemExit(f'lesson {lesson} not found in book {book} (only {len(starts)} lessons)')
        self.p0 = starts[lesson - 1]
        self.p1 = (starts[lesson] if lesson < len(starts) else len(doc)) - 1
        self.pages = range(self.p0, self.p1 + 1)
        self._text = {}
        self.fixes = {}

    def text(self, i):
        if i not in self._text:
            self._text[i] = self.doc[i].get_text()
        return self._text[i]

    def first_page(self, pred, lo=None):
        for i in self.pages:
            if lo is not None and i < lo:
                continue
            if pred(self.text(i)):
                return i
        return None

    # ---- title + objectives
    def header(self):
        t = self.text(self.p0)
        lines = [l.strip() for l in t.split('\n') if l.strip()]
        goals, i = [], 0
        while i < len(lines) and not re.match(r'^1\.', lines[i]):
            i += 1
        while i < len(lines) and not lines[i].startswith('Learning Objectives'):
            if re.match(r'^\d+\.', lines[i]):
                goals.append(re.sub(r'^\d+\.\s*', '', lines[i]))
            elif goals:
                goals[-1] += ' ' + lines[i]
            i += 1
        k = next((j for j, l in enumerate(lines) if re.fullmatch(r'\d{2}', l)), None)
        zh, en = '', ''
        if k is not None:
            rest = lines[k + 1:]
            zh = ''.join(l for l in rest if CJK.search(l))
            en = ' '.join(l for l in rest if not CJK.search(l))
        return zh, en, goals

    # ---- dialogue items
    def read_aloud_lines(self):
        pg = self.first_page(lambda t: re.search(r'1\.\s*Read aloud', t) is not None)
        if pg is None:
            self.warn('no "Read aloud" page found')
            return []
        out, started = [], False
        for i in range(pg, min(pg + 3, len(self.doc))):
            raw = [l for l in self.doc[i].get_text().split('\n')]
            raw = [l for l in raw if l.strip()][2:]          # page number + running title
            for l in raw:
                if not started:
                    if re.search(r'Read aloud', l):
                        started = True
                    continue
                if re.match(r'^\s*2\.\s', l) or re.match(r'^\d+[\s.]', l.strip()) and not is_cjk(l.strip()[:1]):
                    return out
                if '綜合活動' in l or re.fullmatch(r'[A-Z ]{3,}', l.strip()):
                    continue
                out.append(l)
        return out

    def items(self):
        lines = self.read_aloud_lines()
        items = []
        speaker_re = re.compile(r'^\s*([一-鿿]{2,4})[：:]\s*(.*)$')
        has_speakers = any(speaker_re.match(l) for l in lines)
        for l in lines:
            m = speaker_re.match(l)
            if has_speakers:
                if m:
                    items.append({'kind': 'line', 'name': m.group(1), 'hanzi': m.group(2)})
                elif l.strip().startswith('（'):
                    items.append({'kind': 'direction', 'name': None, 'hanzi': l.strip()})
                elif items:
                    items[-1]['hanzi'] += l
            else:
                if l.startswith('　') or l.startswith('  ') or not items:
                    items.append({'kind': 'line', 'name': None, 'hanzi': l, 'para': True})
                else:
                    items[-1]['hanzi'] += l
        fixes = self.fixes
        for it in items:
            it['hanzi'] = norm_hanzi(it['hanzi'])
            for a, b in fixes.items():
                it['hanzi'] = it['hanzi'].replace(a, b)
        return items, has_speakers

    def pinyin_tokens(self):
        tp = self.first_page(lambda t: re.search(r'課文\s+Text', t) is not None)
        vp = self.first_page(lambda t: '生詞' in t and 'Vocabulary' in t, lo=tp)
        toks, lines = [], []
        for i in range(tp, vp + 1):
            for _, _, t in blocks_of(self.doc[i]):
                if i == vp and t.strip().startswith('生詞'):
                    break            # the Text may run on above the Vocabulary heading of the next page
                for l in t.split('\n'):
                    l = clean_pinyin_text(l)
                    if l and is_pinyin_line(l):
                        lines.append(l)
        for l in lines:
            toks += pinyin_tokens(l)
        return toks


class Lesson5:
    """Book 5 layout (essay lessons): 課文 Text pages (hanzi, with a hidden vertical-text layer that must be skipped),
    then 拼音課文 (pinyin), 英文課文 (paragraph English, not used: line translations are written by hand)."""

    def __init__(self, doc, lesson, warn):
        self.doc, self.lesson, self.warn = doc, lesson, warn
        key = doc.name + ':5'
        if key not in _STARTS:
            _STARTS[key] = [i for i in range(len(doc)) if '課文    Text' in doc[i].get_text()]
        starts = _STARTS[key]
        if lesson > len(starts):
            raise SystemExit(f'lesson {lesson} not found (only {len(starts)})')
        self.p0 = starts[lesson - 1]
        self.p1 = (starts[lesson] if lesson < len(starts) else len(doc)) - 1
        self.fixes = {}
        self.pyfixes = {}
        self.drop = set()

    def _blocks(self, i):
        return sorted(self.doc[i].get_text('blocks'), key=lambda b: (round(b[1]), b[0]))

    def items(self):
        items, done = [], False
        for i in range(self.p0, self.p1 + 1):
            for b in self._blocks(i):
                x0, y0, x1, y1, t = b[:5]
                if '拼音課文' in t:
                    done = True
                    break
                raw = t.strip('\n')
                if '\n' in raw or not CJK.search(raw) or not 15 <= y1 - y0 <= 30 or y0 < 80 or y0 > 800 or x0 > 100:
                    continue
                if raw.strip().startswith('課文') or re.search(r'圖片|[▲▼]|製作單位', raw) or TONED.search(raw):
                    continue
                if raw.lstrip(' ').startswith('　'):
                    items.append({'kind': 'line', 'name': None, 'hanzi': raw, 'para': True})
                elif raw.startswith(' ') and len(raw.strip()) <= 14 and y1 - y0 >= 22:
                    items.append({'kind': 'line', 'name': None, 'hanzi': raw.strip(), 'para': True, 'heading': True})
                elif items and not items[-1].get('heading'):
                    items[-1]['hanzi'] += raw
                else:
                    self.warn(f'stray hanzi line ignored: {raw[:20]}')
            if done:
                break
        for it in items:
            it['hanzi'] = norm_hanzi(it['hanzi'])
            for a, b in self.fixes.items():
                it['hanzi'] = it['hanzi'].replace(a, b)
        return [it for it in items if it['hanzi'] not in self.drop], False

    def pinyin_tokens(self):
        lines, on = [], False
        for i in range(self.p0, self.p1 + 1):
            for b in self._blocks(i):
                t = b[4]
                if '拼音課文' in t:
                    on = True
                    continue
                if '英文課文' in t:
                    on = False
                    break
                if not on:
                    continue
                for l in t.split('\n'):
                    l = clean_pinyin_text(l)
                    for a_, b_ in self.pyfixes.items():
                        l = l.replace(a_, b_)
                    if l and is_pinyin_line(l):
                        lines.append(l)
            if not on and lines:
                break
        toks = []
        for l in lines:
            toks += pinyin_tokens(l)
        return toks


SOURCE = 'pdf'     # 'decoded' = Books 1-3 from the decoder output (--source decoded)
LEX = {}   # hanzi -> pinyin as printed in the book (filled from aligned lines of the lessons built so far)
CAP = {'臺灣': 'Táiwān', '臺北': 'Táiběi', '臺東': 'Táidōng', '花蓮': 'Huālián', '日月潭': 'Rìyuètán', '鶯歌': 'Yīnggē',
       '三義': 'Sānyì', '美濃': 'Měinóng', '媽祖': 'Māzǔ', '阿美族': 'Āměizú', '平溪': 'Píngxī', '三峽': 'Sānxiá',
       '華語': 'Huáyǔ', '小張': 'Xiǎo Zhāng', '新竹': 'Xīnzhú', '高雄': 'Gāoxióng', '美國': 'Měiguó'}
_TONE4 = set('àèìòùǜ')


def _tone_of(py):
    for ch in py:
        if ch in 'āēīōūǖ': return 1
        if ch in 'áéíóúǘ': return 2
        if ch in 'ǎěǐǒǔǚ': return 3
        if ch in 'àèìòùǜ': return 4
    return 5


def _sandhi(chars, reading, cjk_idx):
    """Book spelling of 不 and 一 before the next syllable's tone (bú/yí before 4th, yì otherwise)."""
    for k, i in enumerate(cjk_idx[:-1]):
        c = chars[i]
        nxt = reading[cjk_idx[k + 1]]
        if c == '不' and reading[i] == 'bù' and _tone_of(nxt) == 4:
            reading[i] = 'bú'
        elif c == '一' and reading[i] == 'yī' and cjk_idx[k + 1] == i + 1:
            reading[i] = 'yí' if _tone_of(nxt) == 4 else 'yì'


def auto_segs(hanzi, vocab, propers=()):
    """Segs for a sentence with no printed pinyin: whole-sentence pypinyin readings grouped into vocabulary words
    (greedy longest match). Returns (segs, pinyin). Generated text: callers flag it for review."""
    pp = _pypinyin_mod()
    chars = [c for c in hanzi]
    reading = {}
    cjk_idx = [i for i, c in enumerate(chars) if is_cjk(c)]
    for i, r in zip(cjk_idx, pp.pinyin(''.join(chars[i] for i in cjk_idx), style=pp.Style.TONE)):
        reading[i] = r[0]
    _sandhi(chars, reading, cjk_idx)
    segs, i = [], 0
    while i < len(chars):
        c = chars[i]
        if not is_cjk(c):
            if c.isascii() and c.isalnum():
                j = i
                while j < len(chars) and chars[j].isascii() and chars[j].isalnum():
                    j += 1
                segs.append({'h': hanzi[i:j], 'p': hanzi[i:j]}); i = j
            else:
                segs.append({'h': c, 'p': ''}); i += 1
            continue
        got = None
        for w in range(min(5, len(chars) - i), 0, -1):
            sub = hanzi[i:i + w]
            if not all(is_cjk(x) for x in sub):
                continue
            if sub in NAME_PY or sub in CAP or w == 1 or sub in LEX or sub in vocab.map:
                got = (sub, w); break
        sub, w = got
        py = ''.join(reading[i + k] for k in range(w))
        if sub in LEX and w > 1:
            py = LEX[sub].replace('-', '')
        if sub in NAME_PY:
            py = NAME_PY[sub]
        if sub in CAP:
            py = CAP[sub]
        seg = {'h': sub, 'p': py}
        if sub in vocab.map and w > 0:
            seg['wordId'] = vocab.map[sub]
        segs.append(seg); i += w
    out, start = [], True
    for s in segs:
        if s['p'] == '':
            out.append(s)
            if s['h'] in '。？！':
                start = True
            continue
        if start:
            s = dict(s, p=s['p'][:1].upper() + s['p'][1:])
            start = False
        out.append(s)
    words, sent = [], ''
    for s in out:
        if s['p'] == '':
            if words:
                words[-1] += {'，': ',', '。': '.', '？': '?', '！': '!', '、': ',', '；': ';', '：': ':'}.get(s['h'], '')
        else:
            words.append(s['p'])
    return out, ' '.join(words)


def split_sentences(h):
    return [s for s in SENT.findall(h) if s]


def nchars(s):
    return sum(1 for c in s if is_cjk(c))


def regroup(items, has_speakers, max_chars=None, keep_whole=(), manual=None):
    """Split long turns / group essay sentences into lines of a clip-able size."""
    out = []
    for it in items:
        if it['kind'] == 'direction':
            out.append(it); continue
        sents = split_sentences(it['hanzi'])
        if not has_speakers:
            lo, hi = ESSAY_MIN, ESSAY_MAX
        else:
            lo, hi = 0, (max_chars or MAX_LINE_CHARS)
            if nchars(it['hanzi']) <= hi:
                out.append(it); continue
        pieces = []
        for s in sents:     # a single over-long sentence is split at its commas
            if manual and s in manual:
                pieces.extend(manual[s]); continue
            if nchars(s) <= hi or s in keep_whole:
                pieces.append(s); continue
            cl = re.findall(r'[^，；：]*[，；：]|[^，；：]+$', s)
            cur2 = ''
            for c in cl:
                if cur2 and nchars(cur2) + nchars(c) > hi:
                    pieces.append(cur2); cur2 = ''
                cur2 += c
            if cur2:
                pieces.append(cur2)
        sents = pieces
        groups, cur = [], ''
        for s in sents:
            if cur and (nchars(cur) + nchars(s) > hi or (not has_speakers and nchars(cur) >= lo)):
                groups.append(cur); cur = ''
            cur += s
        if cur:
            if groups and nchars(cur) < 8 and nchars(groups[-1]) + nchars(cur) <= hi + 10:
                groups[-1] += cur
            else:
                groups.append(cur)
        for g in groups:
            out.append(dict(it, hanzi=g))
    return out


# ----------------------------------------------------------------------------- grammar
_GLUED = r"(?<=[一-鿿…）)﹞])[A-Za-zÀ-ɏ'’]+(?:/[A-Za-zÀ-ɏ'’]+)*(?:\.\.\.)?"
_PARPY = r"\([^一-鿿()]*[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ][^一-鿿()]*\)(?:\.\.\.\w*)?"


def _formula(line):
    """'早就……了zǎo jiù... le' -> ('早就……了', ''); 'Longer/Later than expected with 才cái' -> ('才', 'Longer/Later than expected with')."""
    line = re.sub(_PARPY, '', line)
    toks = line.split()
    last = max((k for k, t in enumerate(toks) if CJK.search(t)), default=None)
    if last is None:
        return '', ''
    end = last + 1
    while end < len(toks) and re.fullmatch(r'[﹞﹝）（()]+', toks[end]):
        end += 1
    out = [re.sub(_GLUED, '', t) for t in toks[:end]]
    lead = []
    while len(out) > 1 and re.fullmatch(r"[A-Za-z][A-Za-z/\-’']*", out[0]) and out[0] not in ('Vs', 'NP', 'VP', 'Adv') and (out[0][0].islower() or len(out[0]) >= 3):
        lead.append(out.pop(0))
    return ' '.join(out).strip(), ' '.join(lead)


def split_title(lines):
    """Title block lines -> {zh, en, pattern} (pattern/zh are the formula the book prints, pinyin removed)."""
    lines = [l.strip() for l in lines if l.strip() and not re.fullmatch(r'（[^）]*）', l.strip())]
    if not lines:
        return None
    first = lines[0]
    if not CJK.search(first):
        paren = next((re.fullmatch(r'\(([^)]*)\)', l).group(1) for l in lines[1:] if re.fullmatch(r'\(([^)]*)\)', l)), None)
        return {'zh': None, 'en': first, 'pattern': paren or first}
    formula, lead = _formula(first)
    if len(lines) > 1:
        gloss = ' '.join(lines[1:])
        en = f'{lead} {formula}: {gloss}' if lead else gloss
    else:
        mlast = None
        for mm in re.finditer(r'[一-鿿…）]', first):
            mlast = mm
        en = re.sub(_GLUED, '', first[:mlast.end()]).strip() if mlast else first
        tail = first[mlast.end():] if mlast else ''
        tail = re.sub(r"^[A-Za-zÀ-ɏ'’/]+\s*", '', tail)
        if len([w for w in tail.split() if re.fullmatch(r'[A-Za-z,]{3,}', w)]) >= 2:
            en = tail.strip()
    return {'zh': formula if CJK.search(formula) else None, 'en': en or formula, 'pattern': formula or en}


_UNIT_HEAD = re.compile(r'^\s*(?:\((\d+)\)\s*)?(?:([A-Za-z一-鿿]{1,8})[：:]\s*)?')


def unit_head(s):
    """'(2) A：你好' -> (2, 'A', '你好'); the number and the speaker label are each None when absent."""
    m = _UNIT_HEAD.match(s)
    return (int(m.group(1)) if m.group(1) else None), m.group(2), s[m.end():]


def finish_examples(seq):
    """Group worked examples into exchanges (call / response). `seq` holds the parsed examples in book order, each with
    `who` (printed speaker label or None) and `grp` (the printed "(n)" number or None), plus {'lost': True, who, grp}
    placeholders for examples that could not be parsed. A new group starts at every "(n)" number; unnumbered labelled
    rows (B：...) continue the group. A group is an exchange only when it has >= 2 examples, every one labelled, exactly
    two speakers who strictly alternate, and nothing in it was lost; otherwise it is left ungrouped (never guessed). Kept examples get `turn`
    ('A' | 'B': the literal label, else order of first appearance) and `xid` (group number, unique per note);
    the working keys `who` / `grp` are removed and the lost placeholders dropped."""
    groups, cur = [], None
    for e in seq:
        if cur is None or e.get('grp') is not None:
            cur = []
            groups.append(cur)
        cur.append(e)
    out = []
    for gi, g in enumerate(groups, 1):
        whos = [e.get('who') for e in g]
        ok = len(g) >= 2 and all(whos) and not any(e.get('lost') for e in g) and len(set(whos)) == 2 and all(x != y for x, y in zip(whos, whos[1:]))
        if ok:
            order = []
            for w in whos:
                if w not in order:
                    order.append(w)
            lit = set(order) == {'A', 'B'}
            for e, w in zip(g, whos):
                e['turn'] = w if lit else 'AB'[order.index(w)]
                e['xid'] = gi
        for e in g:
            e.pop('who', None)
            e.pop('grp', None)
            if not e.get('lost'):
                out.append(e)
    return out


def apply_turns(pairs, lost=()):
    """Copy `turn` / `exchange` onto the published examples. pairs: [(published example, parsed example)];
    lost: parsed examples of the note that were not published (dropped by override, no English...)."""
    bad = {e['xid'] for e in lost if e.get('xid')}
    count = {}
    for ex, e in pairs:
        x = e.get('xid') if e else None
        if x and x not in bad:
            count[x] = count.get(x, 0) + 1
    ids = {}
    for ex, e in pairs:
        x = e.get('xid') if e else None
        if x and x not in bad and count[x] >= 2:
            ex['turn'] = e['turn']
            ex['exchange'] = ids.setdefault(x, len(ids) + 1)


def parse_units(lines):
    """Triples (hanzi, pinyin, english) from the worked-example blocks (plus `turn` / `xid` for exchanges)."""
    units, cur = [], None
    for l in lines:
        s = l.strip()
        if not s:
            continue
        m = re.match(r'^\((\d+)\)\s*(.*)$', s)
        m2 = re.match(r'^(?:[AB]|[一-鿿]{2,4})[：:]\s*(.*)$', s)
        if m or m2:
            if cur:
                units.append(cur)
            cur = {'h': (m.group(2) if m else s), 'p': '', 'e': ''}
            cur['grp'], cur['who'], _ = unit_head(s)
            if m:
                mm = re.match(r'^(?:[AB]|[一-鿿]{2,4})[：:]\s*(.*)$', cur['h'])
                if mm:
                    cur['h'] = mm.group(1)
            elif m2:
                cur['h'] = m2.group(1)
            continue
        if cur is None:
            continue
        if CJK.search(s):
            if not cur['p'] and not cur['e']:
                cur['h'] += s
            continue
        if is_pinyin_line(clean_pinyin_text(s)) and not cur['e']:
            cur['p'] = (cur['p'] + ' ' + clean_pinyin_text(s)).strip()
        else:
            cur['e'] = (cur['e'] + ' ' + s).strip()
    if cur:
        units.append(cur)
    out = []
    for u in units:
        h = norm_hanzi(u['h'])
        if h and u['p'] and u['e'] and CJK.search(h):
            out.append({'hanzi': h, 'pinyin': re.sub(r'\s+', ' ', u['p']), 'english': re.sub(r'\s+', ' ', u['e']), 'who': u['who'], 'grp': u['grp']})
        else:
            out.append({'lost': True, 'who': u['who'], 'grp': u['grp']})
    return finish_examples(out)


def parse_grammar(L, vocab, warn):
    gp = L.first_page(lambda t: '語法' in t and 'Grammar' in t)
    rp = L.first_page(lambda t: re.search(r'1\.\s*Read aloud', t) is not None)
    if gp is None or rp is None:
        warn('grammar: section pages not found')
        return []
    seq = []
    for i in range(gp, rp + 1):
        for y, x, t in blocks_of(L.doc[i]):
            seq.append((i, y, x, t))
    # start after the 語法 Grammar banner, stop at the Read aloud heading
    start = next((k for k, s in enumerate(seq) if s[3].strip().startswith('語法')), 0) + 1
    seq = seq[start:]
    # cut at the Read aloud heading
    for k, q in enumerate(seq):
        if re.search(r'1\.\s*Read aloud', q[3]):
            seq = seq[:k]
            break

    def is_expl(q):
        i_, y, x, t = q
        ts = t.strip()
        head = ts.split('Examples:')[0]
        bad_line = any(re.match(r'^(\(\d\)|[AB][：:]|[一-鿿]{2,4}[：:])', ln.strip()) for ln in head.split(chr(10)))
        return 86 <= x <= 90 and len(head) > 100 and not ts.startswith('Examples') and not bad_line and re.match(r'^[A-Za-z]', ts) is not None

    E = [k for k, q in enumerate(seq) if is_expl(q)]

    def title_start(k):
        """Index of the first block of the title group directly above explanation block k (same page)."""
        t0 = k
        nxt_y = seq[k][1]
        for m in range(k - 1, -1, -1):
            i_, y, x, t = seq[m]
            ts = t.strip()
            if i_ != seq[k][0] or nxt_y - y > (100 if t0 == k else 70) or len(ts) >= 120 or '。' in ts or '：' in ts or re.match(r'^(Exercise|\(\d\)|\d\s*[AB][：:])', ts):
                break
            t0 = m; nxt_y = y
        return t0

    starts = [title_start(k) for k in E]
    notes = []
    for n, k in enumerate(E):
        tb = [seq[m][3].strip() for m in range(starts[n], k)]
        tl = [ln.strip() for b in tb for ln in b.split(chr(10)) if ln.strip() and not re.fullmatch(r'\d', ln.strip())]
        end = starts[n + 1] if n + 1 < len(E) else len(seq)
        ulines, stop = [], False
        for m in range(k + 1, end):
            ts = seq[m][3].strip()
            if ts.startswith('Exercise'):
                break
            ulines += ts.split(chr(10))
        head = seq[k][3].split('Examples:')[0]
        notes.append({'num': n + 1, 'title': tl, 'expl': re.sub(r'\s+', ' ', head).strip(), 'unit_lines': ulines, 'page': seq[k][0] + 1})
    out = []
    for n in notes:
        t = split_title(n['title'])
        units = parse_units(n['unit_lines'])
        if not n['title'] and not n['expl']:
            continue          # a stray picture label that looked like the next pattern number
        if not t or not n['expl']:
            warn(f'grammar {n["num"]}: could not read title/explanation (p{n["page"]}); omitted')
            continue
        out.append({'num': n['num'], 'title': t, 'expl': n['expl'], 'examples': units, 'page': n['page']})
    nums = [o['num'] for o in out]
    if nums != list(range(1, len(nums) + 1)):
        warn(f'grammar: pattern numbers {nums} are not 1..n; check manually')
    return out


# ----------------------------------------------------------------------------- decoded Books 1-3
DECODED_DIR = os.path.join(WORK, 'books123')     # produced by decode/build_books123.py + decode/to_draft.py
TITLE_SKIP_X = {71, 76, 85, 88, 94, 98}          # body / exercise columns of the grammar pages (title blocks sit elsewhere)


def load_decoded(book, lesson):
    """(draft JSON, rich per-lesson JSON) written by the Books 1-3 decoder."""
    d = os.path.join(DECODED_DIR, 'draft', f'{book}-{lesson}.json')
    b = os.path.join(DECODED_DIR, f'b{book}-l{lesson:02d}.json')
    if not os.path.exists(d):
        raise SystemExit(f'decoded draft not found: {d} (run decode/build_books123.py and decode/to_draft.py)')
    with open(d, encoding='utf8') as f:
        draft = json.load(f)
    rich = {}
    if os.path.exists(b):
        with open(b, encoding='utf8') as f:
            rich = json.load(f)
    return draft, rich


def _clean_expl(s):
    """Explanation text from the decoded page: glued pinyin after a hanzi (第dì) is removed, spacing tidied."""
    s = re.sub(_GLUED, '', s)
    s = s.replace('　', ' ')
    return re.sub(r'\s+', ' ', s).strip()


def parse_grammar_decoded(rows, warn):
    """Structure rich['grammar_lines'] (rows of page/y/x/text/kind) into notes.

    The Book 1-3 layout per pattern: number tag (x<=68, kind other) with the title block (pinyin / hanzi formula / English
    gloss, any order) within a few points of it, explanation paragraphs, "Examples:" followed by example sentences that have
    no pinyin (quotes from other lessons, "(B3,L1)"), then the worked examples (hanzi, pinyin, English triples) and an
    "Exercise" block. Returns [{num, title_lines, expl, examples, skipped, page}]. Only worked examples with printed pinyin and
    English are kept; the others are counted in `skipped` (the caller lists them as omissions)."""
    tags = []
    want = 1
    for i, r in enumerate(rows):
        if r['kind'] == 'other' and r['text'].strip() == str(want) and r['x'] <= 68:
            tags.append(i); want += 1
    ex_at = [i for i, r in enumerate(rows) if r['text'].strip() == 'Exercise' and r['kind'] == 'english']
    notes = []
    for n, ti in enumerate(tags, 1):
        t = rows[ti]
        title_idx = [j for j, r in enumerate(rows)
                     if j != ti and r['page'] == t['page'] and t['y'] - 60 <= r['y'] <= t['y'] + 45 and r['x'] not in TITLE_SKIP_X
                     and r['kind'] in ('hanzi', 'pinyin', 'english')]
        end = next((e for e in ex_at if e > ti), len(rows))
        title_lines = [rows[j]['text'].strip() for j in sorted(title_idx, key=lambda j: (rows[j]['y'], rows[j]['x']))]
        tset = set(title_idx)
        body = [rows[j] for j in range(ti + 1, end) if j not in tset]
        expl, units, cur, skipped = [], [], None, 0
        mode = 'expl'
        for r in body:
            s = r['text'].strip()
            if not s:
                continue
            if re.match(r'^Examples?:', s):
                mode = 'ex'; continue
            if r['kind'] == 'other' and re.fullmatch(r'\d{2}', s):
                continue                       # page number
            m = re.match(r'^(?:\((\d+)\)\s*)?(?:([AB]|[一-鿿]{2,4})[：:]\s*)?(.*)$', s)
            is_unit_head = r['kind'] == 'hanzi' and (r['x'] in (71,) or bool(re.match(r'^\(\d+\)', s)) and mode == 'ex')
            if mode == 'ex' or r['x'] in (71, 94, 123):
                if r['kind'] == 'hanzi' and (r['x'] == 71 or re.match(r'^\(\d+\)', s) or r['x'] == 88 and CJK.search(s)):
                    if cur:
                        units.append(cur)
                    cur = {'h': m.group(3), 'p': '', 'e': '', 'x': r['x'], 'who': m.group(2), 'grp': int(m.group(1)) if m.group(1) else None}
                    continue
                if cur is not None and r['kind'] == 'pinyin' and not cur['e']:
                    cur['p'] = (cur['p'] + ' ' + clean_pinyin_text(s)).strip(); continue
                if cur is not None and r['kind'] == 'english' and not cur['p'] and not cur['e'] and is_pinyin_line(clean_pinyin_text(s)):
                    cur['p'] = clean_pinyin_text(s); continue      # a pinyin row the decoder typed as English
                if cur is not None and r['kind'] in ('english', 'hanzi') and not CJK.search(s):
                    cur['e'] = (cur['e'] + ' ' + s).strip(); continue
                if cur is not None and r['kind'] == 'hanzi' and CJK.search(s) and not cur['p'] and not cur['e']:
                    cur['h'] += s; continue
            if mode == 'expl':
                expl.append(s)
            elif cur is not None and cur['e'] and r['kind'] in ('english', 'hanzi'):
                cur['e'] += ' ' + s
        if cur:
            units.append(cur)
        ex = []
        for u in units:
            h = norm_hanzi(u['h'])
            h = re.sub(r'^(?:\(\d+\))?(?:[AB]|[一-鿿]{2,4})[：:]', '', h)
            h = re.sub(r'[（(]B\d,L\d+[）)]$', '', h)
            if h and u['p'] and u['e'] and CJK.search(h):
                ex.append({'hanzi': h, 'pinyin': re.sub(r'\s+', ' ', u['p']), 'english': re.sub(r'\s+', ' ', u['e']), 'who': u['who'], 'grp': u['grp']})
            else:
                skipped += 1
                ex.append({'lost': True, 'who': u['who'], 'grp': u['grp']})
        ex = finish_examples(ex)
        notes.append({'num': n, 'title_lines': title_lines, 'expl': _clean_expl(' '.join(expl)), 'examples': ex,
                      'skipped': skipped, 'page': t['page']})
    return notes


def _split_numbered_b2(s):
    """'(1) 天氣太舒服了。 (2) 華語太難了。' -> ['天氣太舒服了。', '華語太難了。'] (Book 2 prints two short examples per row)."""
    parts = re.split(r'\s*\(\d+\)\s*', s)
    return [p.strip() for p in parts if p.strip()]


def parse_grammar_decoded_b2(rows, warn):
    """Book 2 variant of parse_grammar_decoded (the Book 3 parser needs x<=68 number tags and an exact 'Exercise' heading).

    Book 2 layout per pattern: number tag (kind other, x 85-88) next to the title block (English gloss, hanzi, pinyin), explanation
    paragraphs (x ~89), 'Example:' + a formula line and one or two sample sentences WITHOUT pinyin (x ~89), then the worked examples
    '(n) hanzi' / 'A：' / 'B：' (x ~71) each followed by pinyin and English rows, an optional '※Note:' paragraph, and an
    'Exercise' / 'Exercise 1' / 'Exercise 2' block that ends the pattern. Two short examples may share one row
    ('(1) ... (2) ...'). Returns the parse_grammar_decoded shape plus 'formulas' (printed formula lines) and 'notes' (※Note text)."""
    tags, want = [], 1
    for i, r in enumerate(rows):
        if r['kind'] == 'other' and r['text'].strip() == str(want) and 85 <= r['x'] <= 88:
            tags.append(i); want += 1
    ex_at = [i for i, r in enumerate(rows) if re.fullmatch(r'Exercise( \d+)?', r['text'].strip()) and r['kind'] == 'english']
    notes = []
    for n, ti in enumerate(tags, 1):
        t = rows[ti]
        title_idx = [j for j, r in enumerate(rows)
                     if j != ti and r['page'] == t['page'] and t['y'] - 60 <= r['y'] <= t['y'] + 12 and r['x'] > 120
                     and r['kind'] in ('hanzi', 'pinyin', 'english')]
        end = next((e for e in ex_at if e > ti), len(rows))
        tset = set(title_idx)
        title_lines = [rows[j]['text'].strip() for j in sorted(title_idx, key=lambda j: (rows[j]['y'], rows[j]['x']))]
        expl, formulas, units, note_txt, cur, skipped, mode = [], [], [], [], None, 0, 'expl'

        def close():
            nonlocal cur
            if cur:
                units.append(cur)
            cur = None
        for j in range(ti + 1, end):
            r = rows[j]
            if j in tset or r['kind'] not in ('hanzi', 'pinyin', 'english'):
                continue
            s = r['text'].strip()
            if not s:
                continue
            if re.match(r'^Examples?:', s):
                mode = 'ex'; continue
            if s.startswith('※'):
                close(); mode = 'note'; note_txt.append(s); continue
            if mode == 'note' and not (r['kind'] == 'hanzi' and r['x'] <= 73 and re.match(r'^(\(\d+\)|[AB][：:])', s)):
                note_txt.append(s); continue
            if mode == 'expl':
                expl.append(s); continue
            starts = r['kind'] == 'hanzi' and (bool(re.match(r'^(\(\d+\)|[AB][：:])', s)) or r['x'] <= 73)
            if starts:
                close(); mode = 'ex'
                cur = {'h': s, 'p': '', 'e': ''}
                continue
            if r['kind'] == 'hanzi' and r['x'] > 80 and CJK.search(s) and (cur is None or (cur.get('intro') and not cur['p'] and not cur['e'])
                                                                          or (cur.get('intro') and cur['e'])):
                if '+' in s:
                    formulas.append(s)
                else:
                    close(); cur = {'h': s, 'p': '', 'e': '', 'intro': True}
                continue
            if cur is None:
                continue
            if r['kind'] == 'pinyin' and not cur['e']:
                cur['p'] = (cur['p'] + ' ' + clean_pinyin_text(s)).strip(); continue
            if r['kind'] == 'english' and not cur['p'] and not cur['e'] and is_pinyin_line(clean_pinyin_text(s)):
                cur['p'] = clean_pinyin_text(s); continue
            if r['kind'] in ('english', 'hanzi') and not CJK.search(s):
                cur['e'] = (cur['e'] + ' ' + s).strip(); continue
            if r['kind'] == 'hanzi' and CJK.search(s) and not cur['p'] and not cur['e']:
                cur['h'] += s; continue
        close()
        ex = []
        for u in units:
            multi = bool(re.search(r'\(\d+\).*\(\d+\)', u['h']))
            hs = _split_numbered_b2(u['h']) if multi else [u['h']]
            if len(hs) > 1:
                ps = re.split(r'(?<=[.?!])\s+(?=[A-ZĀÁǍÀĒÉĚÈĪÍǏÌŌÓǑÒŪÚǓÙ])', u['p'].strip())
                es = re.split(r'(?<=[.?!])\s+(?=[A-Z])', u['e'].strip())
                if not (len(ps) == len(hs) == len(es)):
                    skipped += len(hs)
                    ex += [{'lost': True, 'who': None, 'grp': 9000 + k} for k in range(len(hs))]
                    continue
            else:
                ps, es = [u['p']], [u['e']]
            for k, (h0, p0, e0) in enumerate(zip(hs, ps, es)):
                grp, who, _ = (9000 + k, None, '') if multi else unit_head(h0)
                h = norm_hanzi(h0)
                h = re.sub(r'^(?:\(\d+\))?\s*(?:[AB][：:])?\s*', '', h)
                if h and p0 and e0 and CJK.search(h) and not u.get('intro'):
                    ex.append({'hanzi': h, 'pinyin': re.sub(r'\s+', ' ', p0), 'english': re.sub(r'\s+', ' ', e0), 'who': who, 'grp': grp})
                else:
                    skipped += 1
                    ex.append({'lost': True, 'who': who, 'grp': grp})
        ex = finish_examples(ex)
        notes.append({'num': n, 'title_lines': title_lines, 'expl': _clean_expl(' '.join(expl)), 'examples': ex,
                      'skipped': skipped, 'page': t['page'], 'formulas': formulas, 'notes': ' '.join(note_txt)})
    return notes


def parse_grammar_decoded_b1(rows, warn):
    """Book 1 variant of parse_grammar_decoded. Layout: number tag at x~86 (kind other, or glued to the pinyin line: "1 bú / bù"),
    title block (pinyin / hanzi / English) at x 134-180 around it, body paragraphs at x=89 up to the first "(1)" example, then
    worked examples: a hanzi row at x=71 holding one or TWO "(n) sentence" units side by side, followed by the pinyin row(s) and
    English row(s) of both units. Pinyin of a row is shared out between its units with align_line; the printed English is kept
    only as reference (the override supplies the published English). "Exercise" ends a note."""
    tags = []
    want = 1
    for i, r in enumerate(rows):
        m = re.match(r'^(\d+)(?:\s+(.*))?$', r['text'].strip())
        if m and int(m.group(1)) == want and 84 <= r['x'] <= 88 and r['kind'] in ('other', 'pinyin'):
            tags.append(i); want += 1
    ex_at = [i for i, r in enumerate(rows) if re.match(r'^Exercise( \d+)?$', r['text'].strip()) and r['kind'] == 'english']
    notes = []
    for n, ti in enumerate(tags, 1):
        t = rows[ti]
        title_idx = [j for j, r in enumerate(rows)
                     if j != ti and r['page'] == t['page'] and t['y'] - 60 <= r['y'] <= t['y'] + 45 and 130 <= r['x'] <= 200
                     and r['kind'] in ('hanzi', 'pinyin', 'english')]
        nxt_tag = tags[n] if n < len(tags) else len(rows)
        end = min([e for e in ex_at if e > ti] + [nxt_tag])
        # sub-notes ("1-2 S + 有 + 沒有 ...") continue after the first Exercise block: their rows belong to this note too
        body_idx = list(range(ti + 1, end))
        for sh in range(end, nxt_tag):
            if rows[sh]['kind'] in ('hanzi', 'other') and rows[sh]['x'] == 89 and re.match(r'^\d+-\d+(?:\s|$)', rows[sh]['text'].strip()):
                body_idx += range(sh, min([e for e in ex_at if e > sh] + [nxt_tag]))
        title_lines = [rows[j]['text'].strip() for j in sorted(title_idx, key=lambda j: (rows[j]['y'], rows[j]['x']))]
        tg = re.match(r'^\d+\s+(.*)$', t['text'].strip())
        if tg:
            title_lines.insert(0, tg.group(1))
        tset = set(title_idx)
        expl, units, sk = [], [], [0]
        pend = None            # {'units': [hanzi...], 'p': str, 'e': str}
        mode = 'expl'
        in_ex = False

        def flush():
            nonlocal pend
            if not pend:
                return
            toks = pinyin_tokens(re.sub(r'\bhàn\s*/\s*hé\b', 'hàn', clean_pinyin_text(pend['p']))) if pend['p'] else []
            pos = 0
            for k, h in enumerate(pend['units']):
                grp, who, h = unit_head(h)
                hh = re.sub(r'[\s　]+', ' ', h).strip()
                hh = re.sub(r'(?<![A-Za-z0-9]) | (?![A-Za-z0-9])', '', hh)    # keep a space only between two Latin words
                hh = re.sub(r'^[A-Za-z一-鿿]{1,8}[：:]\s*', '', hh)
                hh = re.sub(r'[（(]B\d,L\d+[）)]$', '', hh).strip()
                if not CJK.search(hh) or not toks:
                    sk[0] += 1
                    units.append({'lost': True, 'who': who, 'grp': grp})
                    continue
                groups, nxt = align_line(hanzi_elements(hh), toks, pos)
                if groups is None:
                    # could not align this unit: drop it (and the rest of the row's pinyin cannot be shared reliably)
                    warn(f'grammar {n}: example "{hh[:16]}" pinyin does not align; dropped')
                    sk[0] += 1
                    units.append({'lost': True, 'who': who, 'grp': grp})
                    units.extend({'lost': True, 'who': None, 'grp': None} for _ in pend['units'][k + 1:])
                    break
                py = ' '.join(toks[pos:nxt])
                pos = nxt
                units.append({'hanzi': hh, 'pinyin': re.sub(r'\s+([,.?!;])', r'\1', py), 'english': pend['e'].strip(), 'who': who, 'grp': grp})
            pend = None

        for j in body_idx:
            if j in tset:
                continue
            r = rows[j]
            s = r['text'].strip()
            if not s or (r['kind'] == 'other' and re.fullmatch(r'\d{2}', s)):
                continue
            if re.match(r'^Examples?:', s):
                continue
            if r['kind'] in ('hanzi', 'other') and r['x'] == 89 and re.match(r'^\d+-\d+(?:\s|$)', s):
                flush()
                in_ex = False
            starts_unit = r['kind'] == 'hanzi' and r['x'] == 71 and re.match(r'^(\(\d+\)|[A-Za-z一-鿿]{1,8}[：:])', s)
            if starts_unit:
                flush()
                in_ex = True
                parts = [p.strip() for p in re.split(r'(?=\(\d+\))|(?<!\))\s+(?=[AB][：:])', s) if p.strip()]
                pend = {'units': parts, 'p': '', 'e': ''}
                continue
            if not in_ex:
                if r['x'] == 89 or r['x'] in (86, 87, 88):
                    if r['kind'] == 'hanzi' and CJK.search(s) and '+' not in s and len(s) < 40 and expl and re.match(r'^Examples?:?$', expl[-1] if expl else ''):
                        sk[0] += 1
                    expl.append(s)
                continue
            if pend is None:
                continue
            if r['kind'] == 'pinyin' and 93 <= r['x'] <= 200:
                pend['p'] = (pend['p'] + ' ' + s).strip()
            elif r['kind'] == 'english' and 93 <= r['x'] <= 200:
                if not pend['p'] and is_pinyin_line(clean_pinyin_text(s)):
                    pend['p'] = clean_pinyin_text(s)
                else:
                    pend['e'] = (pend['e'] + ' ' + s).strip()
            elif r['kind'] == 'hanzi' and 93 <= r['x'] <= 200 and not pend['p'] and re.match(r'^[A-Za-zÀ-ɏ]', s) and is_pinyin_line(clean_pinyin_text(re.match(r'^[^一-鿿]+', s).group(0))):
                pend['p'] = clean_pinyin_text(re.match(r'^[^一-鿿]+', s).group(0))    # pinyin row typed as hanzi (glued to an answer-key overlay)
            elif r['kind'] == 'hanzi' and 93 <= r['x'] <= 200 and CJK.search(s) and not pend['p']:
                pend['units'][-1] += s
        flush()
        units = finish_examples(units)
        notes.append({'num': n, 'title_lines': title_lines, 'expl': _clean_expl(' '.join(expl)), 'examples': units,
                      'skipped': sk[0], 'page': t['page']})
    return notes


# ----------------------------------------------------------------------------- build
def group_title_pinyin(text, vocab_map, propers=()):
    """Word-group pypinyin for a short title / direction (flagged as generated). Returns a list of words."""
    pp = _pypinyin_mod()
    keys = set(vocab_map) | set(propers)
    i, words = 0, []
    while i < len(text):
        if not is_cjk(text[i]):
            ch = text[i]
            if words and ch in '，。？！、：；）」』）':
                words[-1] += ch
            elif ch.strip():
                words.append(ch)
            i += 1
            continue
        for w in range(min(6, len(text) - i), 0, -1):
            sub = text[i:i + w]
            if sub in NAME_PY:
                words.append(NAME_PY[sub]); i += w; break
            if w == 1 or sub in keys:
                py = ''.join(x[0] for x in pp.pinyin(sub, style=pp.Style.TONE, errors=lambda z: [z]))
                if sub in propers:
                    py = py[:1].upper() + py[1:]
                words.append(py); i += w; break
    return words


def _pypinyin_mod():
    import pypinyin
    return pypinyin


def _decoded_grammar(rich, ov, vocab, propers, warn, omissions):
    """Grammar notes for a decoded lesson: parse_grammar_decoded() gives pattern titles, explanation text and the worked
    examples with the book's own pinyin; the override (key "grammar") supplies the authored parts:
      omit [n]                          drop notes
      title {n: {zh, en}}, pattern {n: str}, explanation {n: [paragraphs]}, watch_out {n: str}
      examples_en {hanzi: english}      authored English for a parsed example (an example without it is omitted)
      drop_examples [hanzi]             parsed examples not to publish
      fix_pinyin {wrong: right}         printed pinyin typos
      add_examples {n: [{hanzi, english, pinyin?}]}   examples without printed pinyin (pinyin generated + flagged)
    A note without authored title/pattern/explanation is omitted and listed (never published half-parsed)."""
    g_ov = ov.get('grammar', {})
    parsed = (parse_grammar_decoded_b1 if rich.get('book') == 1 else parse_grammar_decoded_b2 if rich.get('book') == 2 else parse_grammar_decoded)(rich.get('grammar_lines', []), warn)
    omit = set(g_ov.get('omit', []))
    en_map = g_ov.get('examples_en', {})
    drop = set(g_ov.get('drop_examples', []))
    fixp = g_ov.get('fix_pinyin', {})
    out = []
    for g in parsed:
        n = str(g['num'])
        if g['num'] in omit:
            omissions.append(f'grammar {n}: omitted by override')
            continue
        t = g_ov.get('title', {}).get(n)
        patt = g_ov.get('pattern', {}).get(n)
        expl = g_ov.get('explanation', {}).get(n)
        if not (t and patt and expl):
            omissions.append(f'grammar {n} ({" / ".join(g["title_lines"][1:3])}): no authored title/pattern/explanation; omitted')
            continue
        exs, pairs, lost = [], [], []
        for e in g['examples']:
            if e['hanzi'] in drop:
                omissions.append(f'grammar {n}: example "{e["hanzi"][:16]}" dropped by override')
                lost.append(e)
                continue
            en = en_map.get(e['hanzi'])
            if not en:
                omissions.append(f'grammar {n}: example "{e["hanzi"][:16]}" has no authored English; omitted')
                lost.append(e)
                continue
            py = e['pinyin']
            for a, b in fixp.items():
                py = py.replace(a, b)
            py = py.replace("'", '’')
            exs.append(_example(e['hanzi'], py, en, vocab, propers, warn, n))
            pairs.append((exs[-1], e))
        for e in g_ov.get('add_examples', {}).get(n, []):
            if e.get('pinyin'):
                exs.append(_example(e['hanzi'], e['pinyin'].replace("'", '’'), e['english'], vocab, propers, warn, n))
            else:
                segs, py = auto_segs(e['hanzi'], vocab)
                exs.append({'hanzi': e['hanzi'], 'pinyin': py, 'english': e['english'], 'segs': segs})
                warn(f'grammar {n}: example "{e["hanzi"][:16]}" has no printed pinyin; generated by pypinyin (verify)')
        apply_turns(pairs, lost)          # exchange / turn: call-and-response grouping (only when the book labels A / B)
        if g['skipped']:
            omissions.append(f'grammar {n}: {g["skipped"]} printed example sentence(s) without pinyin (quotes from other lessons / explanation samples) not published')
        if not exs:
            omissions.append(f'grammar {n}: no publishable examples')
        title = {'en': t['en']}
        if t.get('zh'):
            title['zh'] = t['zh']
        note = {'id': f'g{n}', 'title': title, 'pattern': patt, 'explanation': expl, 'examples': exs}
        if g_ov.get('watch_out', {}).get(n):
            note['watchOut'] = g_ov['watch_out'][n]
        if n in g_ov.get('highlight', {}):
            note['highlight'] = g_ov['highlight'][n]
        out.append(note)
    return out


def _example(hanzi, pinyin, english, vocab, propers, warn, n):
    ex = {'hanzi': hanzi, 'pinyin': pinyin, 'english': english}
    toks = pinyin_tokens(pinyin)
    groups, nxt = align_line(hanzi_elements(hanzi), toks, 0)
    if groups is not None and nxt == len(toks):
        segs, ok_s = build_segs(hanzi, toks, groups, lambda h: h in propers)
        if ok_s:
            segs = vocab.apply(segs)
            if ''.join(s['h'] for s in segs) == hanzi:
                ex['segs'] = segs
                return ex
    warn(f'grammar {n}: example "{hanzi[:16]}" pinyin does not align with the hanzi; no segs')
    return ex


def _split_decoded_line(src):
    """Split one decoded line (segs + printed pinyin) into two at the sentence end nearest its middle. Returns (a, b) or None.
    Used for monologue turns too long for one audio clip (override key "split": {lineId: [english1, english2]})."""
    segs = src.get('segs') or []
    total = sum(1 for sg in segs for c in sg['h'] if is_cjk(c))
    best, acc = None, 0
    for i, sg in enumerate(segs[:-1]):
        acc += sum(1 for c in sg['h'] if is_cjk(c))
        if sg['h'] in '。？！' and sg['p'] == '':
            if best is None or abs(acc - total / 2) < abs(best[1] - total / 2):
                best = (i + 1, acc)
    if best is None:
        return None
    k = best[0]
    a_segs, b_segs = segs[:k], segs[k:]
    letters = sum(len(strip_tones(sg['p'])) for sg in a_segs)
    toks, used, n = pinyin_tokens(src['pinyin']), 0, 0
    while n < len(toks) and used < letters:
        used += len(strip_tones(toks[n])); n += 1
    if used != letters:
        return None
    a = dict(src, hanzi=''.join(sg['h'] for sg in a_segs), segs=a_segs, pinyin=' '.join(toks[:n]))
    b = dict(src, hanzi=''.join(sg['h'] for sg in b_segs), segs=b_segs, pinyin=' '.join(toks[n:]))
    return a, b


def _split_decoded_line_n_b2(src, k, cuts=None):
    """Book 2 essay lesson (2-8): split one long decoded paragraph into k parts at sentence/clause ends. Boundaries are the
    punctuation segs; the DP minimises the squared deviation of the part sizes (hanzi) from the mean plus a penalty for
    breaking at a comma instead of a sentence end. `cuts` (optional list of k-1 cumulative hanzi counts) forces the break
    places. Pinyin of each part is cut from the printed tokens like _split_decoded_line. Returns a list of k line dicts or None."""
    segs = src.get('segs') or []
    sizes = [sum(1 for c in sg['h'] if is_cjk(c)) for sg in segs]
    total = sum(sizes)
    cand, acc = [], 0                      # (index after the punctuation seg, cumulative hanzi, comma?)
    for i, sg in enumerate(segs[:-1]):
        acc += sizes[i]
        if sg['p'] == '' and sg['h'] in '，。？！':
            cand.append((i + 1, acc, sg['h'] == '，'))
    if cuts:
        pick = []
        for c in cuts:
            hit = [x for x in cand if x[1] == c]
            if not hit:
                return None
            pick.append(hit[0])
    else:
        if len(cand) < k - 1:
            return None
        mean = total / k
        best = {(0, 0): (0.0, [])}         # (boundaries used, last cumulative) -> (cost, picks)
        for j in range(1, k):
            nxt = {}
            for (used, last), (cost, picks) in best.items():
                if used != j - 1:
                    continue
                for x in cand:
                    if x[1] <= last:
                        continue
                    c2 = cost + (x[1] - last - mean) ** 2 + (25 if x[2] else 0)
                    key = (j, x[1])
                    if key not in nxt or c2 < nxt[key][0]:
                        nxt[key] = (c2, picks + [x])
            best.update(nxt)
        fin = [(cost + (total - last - mean) ** 2, picks) for (used, last), (cost, picks) in best.items() if used == k - 1 and last < total]
        if not fin:
            return None
        pick = min(fin, key=lambda t: t[0])[1]
    toks = pinyin_tokens(src['pinyin'])
    out, a_idx, t_idx = [], 0, 0
    for x in pick + [(len(segs), total, False)]:
        part = segs[a_idx:x[0]]
        letters = sum(len(strip_tones(sg['p'])) for sg in part)
        used, n = 0, t_idx
        while n < len(toks) and used < letters:
            used += len(strip_tones(toks[n])); n += 1
        if used != letters:
            return None
        out.append(dict(src, hanzi=''.join(sg['h'] for sg in part), segs=part, pinyin=' '.join(toks[t_idx:n])))
        a_idx, t_idx = x[0], n
    return out


def build_lesson_decoded(book, lesson, report):
    """Books 1-3: text part from the decoder output (decode/build_books123.py + to_draft.py), see research/lesson-mode-books123.md."""
    warns, omissions = [], []

    def warn(m):
        warns.append(m)

    ov = load_override(book, lesson)
    draft, rich = load_decoded(book, lesson)
    words = load_words()
    vocab = VocabIndex(words, book, lesson)
    dlg0 = draft['dialogues'][0]
    # speakers (A-D; ideographic spaces removed from names; override "speakers" patches pinyin/english)
    ov_sp = ov.get('speakers', {})
    speakers = {}
    used = {ln['speaker'] for ln in dlg0['lines']}
    for k, sp in dlg0['speakers'].items():
        if k not in used:
            continue
        nm = dict(sp['name'])
        nm['zh'] = norm_hanzi(nm['zh'])
        if nm['zh'] in ov_sp:
            nm.update(ov_sp[nm['zh']])
        if not nm.get('pinyin'):
            warn(f'speaker {nm["zh"]}: no pinyin; generated by pypinyin')
            nm['pinyin'] = guess_pinyin(nm['zh']).title()
        nm['pinyin'] = nm['pinyin'].replace("'", '’')
        speakers[k] = {'name': nm, 'side': 'left' if k in 'AC' or k == 'N' else 'right'}
        if k != 'N' and k not in 'ABCD':
            warn(f'speaker key {k} unexpected')
    # names usable by the direction/title pinyin generator
    propers = set(BASE_PROPERS) | set(NAMES)
    for k, sp in speakers.items():
        if k == 'N':
            continue
        zh, py = sp['name']['zh'], sp['name']['pinyin']
        NAME_PY.setdefault(zh, py)
        propers.add(zh)
        if len(zh) == 3 and ' ' in py:
            NAME_PY.setdefault(zh[1:], py.split(' ', 1)[1])
            propers.add(zh[1:])
    propers |= set(NAME_PY)
    # title
    t_ov = ov.get('title', {})
    zh = t_ov.get('zh', draft['title']['zh'])
    title_py = t_ov.get('pinyin') or ' '.join(w[:1].upper() + w[1:] for w in group_title_pinyin(zh, vocab.map, propers))
    if 'pinyin' not in t_ov:
        warn(f'title pinyin generated by pypinyin: "{title_py}" (verify, override with title.pinyin)')
    title = {'zh': zh, 'pinyin': title_py, 'en': t_ov.get('en', draft['title']['en'])}
    # lines
    lines = []
    split_ov = ov.get('split', {})
    expanded = []        # (source line, english key override)
    split_n_ov = ov.get('split_n', {})      # Book 2 essay: {lineId: {"en": [part english...], "cuts": [optional cumulative hanzi counts]}}
    for src in dlg0['lines']:
        if src['id'] in split_n_ov:
            spec = split_n_ov[src['id']]
            parts = _split_decoded_line_n_b2(src, len(spec['en']), spec.get('cuts'))
            if parts is None:
                warn(f'{src["id"]}: could not split into {len(spec["en"])} parts; kept whole')
            else:
                expanded.extend(zip(parts, spec['en']))
                warn(f'{src["id"]}: split into {len(parts)} lines (override split_n: {"/".join(str(sum(1 for c in p["hanzi"] if is_cjk(c))) for p in parts)} hanzi); later line ids shift')
                continue
        if src['id'] in split_ov:
            pr = _split_decoded_line(src)
            if pr is None:
                warn(f'{src["id"]}: could not split; kept whole')
            else:
                expanded.append((pr[0], split_ov[src['id']][0]))
                expanded.append((pr[1], split_ov[src['id']][1]))
                warn(f'{src["id"]}: split into two lines at a sentence end (override split); later line ids shift by one')
                continue
        expanded.append((src, None))
    for n_line, (src, split_en) in enumerate(expanded, 1):
        orig_id = src['id']
        lid = f'd1-{n_line}'
        hanzi = norm_hanzi(src['hanzi'])
        line = {'id': lid, 'speaker': src['speaker'], 'hanzi': hanzi, 'pinyin': src['pinyin'].replace("'", '’'), 'english': ''}
        if src['speaker'] == 'N':
            py = group_title_pinyin(hanzi.strip('（）'), vocab.map, propers)
            line['pinyin'] = '(' + ' '.join(py).replace('，', ',').replace('。', '.').replace('！', '!').replace('？', '?') + ')'
            line['practice'] = False
            if 'pinyin' not in ov.get('lines', {}).get(orig_id, {}):
                warn(f'{lid} stage direction pinyin generated by pypinyin (verify)')
        elif src.get('segs'):
            line['segs'] = [dict(sg, p=sg['p'].replace("'", '’')) for sg in src['segs']]
            if ''.join(sg['h'] for sg in line['segs']) != hanzi:
                warn(f'{lid}: segs do not join to hanzi; dropped')
                line.pop('segs')
                line['practice'] = False
        else:
            line['practice'] = False
            warn(f'{lid}: no segs in the decoded draft; practice=false')
        if src.get('practice') is False:
            line['practice'] = False
        ln_ov = ov.get('lines', {}).get(orig_id, {})
        for k in ('hanzi', 'pinyin'):
            if k in ln_ov:
                line[k] = ln_ov[k]
        if 'segs' in ln_ov:
            line['segs'] = vocab.apply([{'h': h, 'p': p} for h, p in ln_ov['segs']])
            if src['speaker'] != 'N':
                line.pop('practice', None)
        line['english'] = split_en or ov.get('english', {}).get(orig_id) or ov.get('english_by_hanzi', {}).get(line['hanzi'], '') or src.get('english', '')
        if not line['english']:
            warn(f'{lid}: no english translation in overrides')
        lines.append(line)
    grammar = _decoded_grammar(rich, ov, vocab, propers, warn, omissions)
    vcount = sum(1 for w in words if (w['book'], w['lesson']) == (book, lesson))
    est = max(8, min(15, round(4 + 0.2 * vcount + 0.2 * len(lines))))
    dlg = {'id': 'd1', 'speakers': speakers, 'lines': lines}
    if ov.get('setting'):
        dlg['setting'] = ov['setting']
    goals = (draft.get('intro') or [{}])[0].get('body') or rich.get('objectives') or []
    out = {
        'schema': 1, 'id': f'{book}-{lesson}', 'book': book, 'lesson': lesson, 'title': title, 'estMinutes': est,
        'intro': [{'kind': 'text', 'title': 'In this lesson you will learn to', 'body': goals}] if goals else [],
        'dialogues': [dlg], 'grammar': grammar, 'generate': {'speakLines': 3, 'maxExercises': 36},
    }
    steps = build_comprehension(ov, lines, warn)
    if steps:
        out['steps'] = steps
    else:
        warn('no comprehension questions authored')
    if ov.get('blurb'):
        out['blurb'] = ov['blurb']
    save_json(os.path.join(PUBLIC_LESSONS, f'{book}-{lesson}.json'), out)
    n_found = len((parse_grammar_decoded_b1 if rich.get('book') == 1 else parse_grammar_decoded_b2 if rich.get('book') == 2 else parse_grammar_decoded)(rich.get('grammar_lines', []), lambda m: None))
    report[f'{book}-{lesson}'] = {
        'lines': len(lines), 'speakers': len([k for k in speakers if k != 'N']), 'essay': False,
        'grammar_found': n_found, 'grammar_written': len(grammar), 'questions': len(steps),
        'warnings': warns, 'omissions': omissions,
    }
    return out


def build_lesson(book, lesson, report):
    if SOURCE == 'decoded':
        return build_lesson_decoded(book, lesson, report)
    warns = []

    def warn(m):
        warns.append(m)

    ov = load_override(book, lesson)
    doc = get_doc(book)
    words = load_words()
    vocab = VocabIndex(words, book, lesson)
    if book >= 5:
        L = Lesson5(doc, lesson, warn)
        L.drop = set(ov.get('drop_hanzi', []))
        L.pyfixes = ov.get('fix_pinyin', {})
        zh, en, goals = '', '', []
    else:
        L = Lesson(doc, book, lesson, warn)
    L.fixes = ov.get('fix_hanzi', {})
    if book < 5:
        zh, en, goals = L.header()
    t_ov = ov.get('title', {})
    zh = t_ov.get('zh', zh)
    title_py = t_ov.get('pinyin') or ' '.join(w[:1].upper() + w[1:] for w in group_title_pinyin(zh, vocab.map, BASE_PROPERS))
    if 'pinyin' not in t_ov:
        warn(f'title pinyin generated by pypinyin: "{title_py}" (verify, override with title.pinyin)')
    title = {'zh': zh, 'pinyin': title_py, 'en': t_ov.get('en', en)}

    items, has_speakers = L.items()
    items = regroup(items, has_speakers, ov.get('max_line_chars'), set(ov.get('keep_whole', [])), ov.get('manual_split'))
    tokens = L.pinyin_tokens()

    # speakers
    names = []
    for it in items:
        if it['name'] and it['name'] not in names:
            names.append(it['name'])
    keys = {}
    speakers = {}
    ov_sp = ov.get('speakers', {})
    for k, nm in zip('AB', names):
        py, enm = ov_sp.get(nm, {}).get('pinyin'), ov_sp.get(nm, {}).get('en')
        if not py:
            py, enm = NAMES.get(nm, (None, None))
        if not py:
            warn(f'speaker {nm}: no pinyin/english; add to overrides.speakers')
            py, enm = guess_pinyin(nm), nm
        keys[nm] = k
        speakers[k] = {'name': {'zh': nm, 'pinyin': py, 'en': enm}, 'side': 'left' if k == 'A' else 'right'}
    if len(names) > 2:
        warn(f'{len(names)} speakers found; only A/B supported')
    if not has_speakers:
        nm = ov.get('narrator', {}).get('zh', '旁白')
        speakers['A'] = {'name': {'zh': nm, 'pinyin': ov.get('narrator', {}).get('pinyin', 'Pángbái'), 'en': ov.get('narrator', {}).get('en', 'Narrator')}, 'side': 'left'}
    if any(it['kind'] == 'direction' for it in items):
        speakers['N'] = {'name': {'zh': '旁白', 'pinyin': 'Pángbái', 'en': 'Narrator'}, 'side': 'left'}

    # align pinyin
    pos, pending = 0, []
    results = []
    propers = set(BASE_PROPERS) | set(NAMES)
    for nm in list(NAMES) + names:
        propers.add(nm)
        propers.add(nm[1:])
        propers.add(nm[:1] if False else nm[1:])
    for it in items:
        if it['kind'] == 'direction':
            results.append({'it': it, 'ok': True}); continue
        elems = hanzi_elements(it['hanzi'])
        ok = False
        limit = 80 if pending else 4
        for skip in range(0, limit):
            groups, nxt = align_line(elems, tokens, pos + skip)
            if groups is not None:
                if skip:
                    warn(f'line "{it["hanzi"][:12]}": skipped {skip} pinyin tokens before alignment')
                    if pending:
                        pending[-1]['guess_tokens'] = tokens[pos:pos + skip]
                results.append({'it': it, 'ok': True, 'groups': groups, 'tok0': pos + skip, 'tok1': nxt})
                pos = nxt; ok = True; pending = []
                break
        if not ok:
            r = {'it': it, 'ok': False}
            results.append(r); pending.append(r)
            warn(f'line "{it["hanzi"][:14]}...": pinyin alignment failed near token {pos} ({" ".join(tokens[pos:pos+6])})')
    if pos < len(tokens) - 0 and any(r['ok'] and 'tok1' in r for r in results):
        left = len(tokens) - pos
        if left > 3:
            warn(f'{left} pinyin tokens left over after the last line: {" ".join(tokens[pos:pos+8])}')

    # propers = hanzi whose token is capitalised mid-sentence
    for r in results:
        if r.get('groups'):
            prev_end = True
            for (ci, k, ti) in r['groups']:
                tok = tokens[ti]
                if tok[:1].isupper() and not prev_end:
                    elems = [e for e in hanzi_elements(r['it']['hanzi']) if e[0] in 'ca']
                    propers.add(''.join(e[1] for e in elems[ci:ci + k]))
                prev_end = bool(re.search(r'[.?!]["”’]?$', tok))

    lines = []
    for n, r in enumerate(results, 1):
        it = r['it']
        lid = f'd1-{n}'
        if it['kind'] == 'direction':
            spk = 'N'
            py = group_title_pinyin(it['hanzi'].strip('（）'), vocab.map, propers)
            pinyin = '(' + re.sub(r'\s+([,.;:!?])', r'', ' '.join(py).replace('，', ',').replace('。', '.').replace('！', '!').replace('？', '?')) + ')'
            warn(f'{lid} stage direction pinyin generated by pypinyin (verify)')
            line = {'id': lid, 'speaker': spk, 'hanzi': it['hanzi'], 'pinyin': pinyin, 'english': '', 'practice': False}
        else:
            spk = keys[it['name']] if it['name'] else 'A'
            line = {'id': lid, 'speaker': spk, 'hanzi': it['hanzi'], 'pinyin': '', 'english': ''}
            if r['ok']:
                toks = tokens[r['tok0']:r['tok1']]
                line['pinyin'] = re.sub(r'\s+([,.;:!?])', r'\1', ' '.join(toks))
                segs, ok_s = build_segs(it['hanzi'], tokens, r['groups'], lambda h: h in propers)
                if not ok_s:
                    warn(f'{lid}: punctuation falls inside a pinyin word; segs dropped')
                else:
                    segs = vocab.apply(segs)
                    if ''.join(s['h'] for s in segs) != it['hanzi']:
                        warn(f'{lid}: segs do not join to hanzi; dropped')
                    else:
                        line['segs'] = segs
            else:
                gt = r.get('guess_tokens')
                line['pinyin'] = ' '.join(gt) if gt else guess_pinyin(it['hanzi'])
                line['practice'] = False
                warn(f'{lid}: pinyin {"recovered from skipped tokens" if gt else "generated by pypinyin"}; no segs; practice=false')
        if book >= 5 and it['kind'] != 'direction' and (it.get('heading') or nchars(it['hanzi']) <= 4):
            line['practice'] = False          # section headings / one-word lead-ins make poor exercise material
        ln_ov = ov.get('lines', {}).get(lid, {})
        for k in ('hanzi', 'pinyin'):
            if k in ln_ov:
                line[k] = ln_ov[k]
        if 'pinyin' in ln_ov and 'segs' not in ln_ov and it['kind'] != 'direction':
            otoks = pinyin_tokens(ln_ov['pinyin'])
            og, onx = align_line(hanzi_elements(line['hanzi']), otoks, 0)
            if og is not None and onx == len(otoks):
                osegs, ok_o = build_segs(line['hanzi'], otoks, og, lambda h: h in propers)
                if ok_o:
                    line['segs'] = vocab.apply(osegs)
                    line.pop('practice', None)
        if 'segs' in ln_ov:
            line['segs'] = vocab.apply([{'h': h, 'p': p} for h, p in ln_ov['segs']])
            line.pop('practice', None) if line.get('practice') is False and it['kind'] != 'direction' else None
        if book >= 5 and line.get('segs'):
            for sg in line['segs']:
                if len(sg['h']) >= 2 and sg['p'] and all(is_cjk(c) for c in sg['h']) and ' ' not in sg['p']:
                    LEX.setdefault(sg['h'], sg['p'] if sg['h'] in CAP or sg['h'] in NAME_PY else sg['p'][:1].lower() + sg['p'][1:])
        line['english'] = ov.get('english', {}).get(lid) or ov.get('english_by_hanzi', {}).get(line['hanzi'], '')
        if not line['english']:
            warn(f'{lid}: no english translation in overrides')
        lines.append(line)

    # grammar
    gdata = parse_grammar(L, vocab, warn) if book < 5 else []
    g_ov = ov.get('grammar', {})
    omit = set(g_ov.get('omit', []))
    grammar = []
    for g in gdata:
        if g['num'] in omit:
            warn(f'grammar {g["num"]} omitted by override'); continue
        t = dict(g['title'], **g_ov.get('title', {}).get(str(g['num']), {}))
        patt = t.get('pattern') or t['en']
        exs, pairs = [], []
        for e in g['examples'][:8]:
            ex = {'hanzi': e['hanzi'], 'pinyin': e['pinyin'], 'english': e['english']}
            pairs.append((ex, e))
            # segs when the pinyin aligns
            toks = pinyin_tokens(e['pinyin'])
            groups, nxt = align_line(hanzi_elements(e['hanzi']), toks, 0)
            if groups is not None and nxt == len(toks):
                segs, ok_s = build_segs(e['hanzi'], toks, groups, lambda h: h in propers)
                if ok_s:
                    segs = vocab.apply(segs)
                    if ''.join(s['h'] for s in segs) == e['hanzi']:
                        ex['segs'] = segs
            exs.append(ex)
        apply_turns(pairs, g['examples'][8:])
        if not exs:
            warn(f'grammar {g["num"]} ("{patt}"): no worked examples with pinyin were found')
        title_obj = {'en': t['en']}
        if t.get('zh'):
            title_obj['zh'] = t['zh']
        note = {'id': f'g{g["num"]}', 'title': title_obj, 'pattern': patt, 'explanation': [g['expl']], 'examples': exs}
        if str(g['num']) in g_ov.get('highlight', {}):
            note['highlight'] = g_ov['highlight'][str(g['num'])]
        grammar.append(note)

    if book >= 5:
        grammar = build_grammar5(ov, vocab, warn)

    # lesson json
    vcount = sum(1 for w in words if (w['book'], w['lesson']) == (book, lesson))
    est = max(8, min(15, round(4 + 0.2 * vcount + 0.2 * len(lines))))
    dlg = {'id': 'd1', 'speakers': speakers, 'lines': lines}
    if ov.get('setting'):
        dlg['setting'] = ov['setting']
    out = {
        'schema': 1, 'id': f'{book}-{lesson}', 'book': book, 'lesson': lesson, 'title': title,
        'estMinutes': est,
        'intro': [{'kind': 'text', 'title': 'In this lesson you will learn to', 'body': goals}] if goals else [],
        'dialogues': [dlg], 'grammar': grammar,
        'generate': {'speakLines': 3, 'maxExercises': 36},
    }
    if book >= 5:
        out['intro'] = [{'kind': 'text', 'title': ov.get('intro_title', 'About this reading'), 'body': ov['intro_body']}] if ov.get('intro_body') else []
        steps = build_comprehension(ov, lines, warn)
        if steps:
            out['steps'] = steps
    if ov.get('blurb'):
        out['blurb'] = ov['blurb']
    path = os.path.join(PUBLIC_LESSONS, f'{book}-{lesson}.json')
    save_json(path, out)
    report[f'{book}-{lesson}'] = {
        'lines': len(lines), 'speakers': len(names) or 1, 'essay': not has_speakers, 'grammar_found': len(gdata) if book < 5 else len(grammar),
        'grammar_written': len(grammar), 'warnings': warns,
    }
    return out


def build_grammar5(ov, vocab, warn):
    """Grammar notes for Book 5 are authored in the override ("grammar_notes"): the book prints only a pattern heading
    and 3 worked examples (English for the first). Example pinyin/segs are generated (pypinyin + vocabulary words)."""
    out = []
    for n, g in enumerate(ov.get('grammar_notes', []), 1):
        exs = []
        for e in g['examples']:
            segs, py = auto_segs(e['hanzi'], vocab)
            ex = {'hanzi': e['hanzi'], 'pinyin': e.get('pinyin') or py, 'english': e['english']}
            if e.get('pinyin'):
                toks = pinyin_tokens(e['pinyin'])
                groups, nxt = align_line(hanzi_elements(e['hanzi']), toks, 0)
                if groups is not None and nxt == len(toks):
                    sg, ok_s = build_segs(e['hanzi'], toks, groups, lambda h: h in NAME_PY)
                    if ok_s:
                        segs = vocab.apply(sg)
                    else:
                        warn(f'grammar {n}: example pinyin override could not be segmented; auto segs used')
                else:
                    warn(f'grammar {n}: example pinyin override does not align; auto segs used')
            ex['segs'] = segs
            exs.append(ex)
        title = {'en': g['en']}
        if g.get('zh'):
            title['zh'] = g['zh']
        note = {'id': f'g{n}', 'title': title, 'pattern': g['pattern'], 'explanation': g['explanation'], 'examples': exs}
        if g.get('watch_out'):
            note['watchOut'] = g['watch_out']
        if 'highlight' in g:
            note['highlight'] = g['highlight']
        out.append(note)
        warn(f'grammar {n}: example pinyin generated by pypinyin (verify)')
    if len(out) != 3:
        warn(f'{len(out)} grammar notes authored (book has 3 patterns)')
    return out


def build_comprehension(ov, lines, warn):
    """Authored comprehension questions: override "comprehension": [{q, options, answer, refs: [substring of evidence line]}]."""
    steps = []
    for k, c in enumerate(ov.get('comprehension', []), 1):
        refs = []
        for r in c.get('refs', []):
            hit = [ln['id'] for ln in lines if r in ln['hanzi']]
            if not hit:
                warn(f'comprehension {k}: ref "{r}" not found in any line')
            refs += hit[:1]
        if not (0 <= c['answer'] < len(c['options'])):
            warn(f'comprehension {k}: answer index out of range')
        st = {'id': f'comprehension:d1-q{k}', 'type': 'comprehension', 'phase': 'dialogue', 'attempt': 0,
              'dialogueId': 'd1', 'question': c['q'], 'options': c['options'], 'answerIndex': c['answer']}
        if refs:
            st['lineRefs'] = refs
        if c.get('explain'):
            st['explain'] = c['explain']
        steps.append(st)
    return steps


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--book', type=int, required=True)
    ap.add_argument('--lesson', type=int)
    ap.add_argument('--all', action='store_true')
    ap.add_argument('--lessons', type=int, default=10, help='lesson count for --all')
    ap.add_argument('--out-dir', help='write lesson JSON here instead of app/public/lessons')
    ap.add_argument('--source', choices=['pdf', 'decoded'], default='pdf',
                    help="'decoded' = Books 1-3 text from .work/lessonmode/books123 (decoder output); default reads the PDF (Books 4-5)")
    a = ap.parse_args()
    global SOURCE
    SOURCE = a.source
    if SOURCE == 'decoded' and a.book > 3:
        ap.error('--source decoded is for Books 1-3')
    if a.out_dir:
        global PUBLIC_LESSONS
        PUBLIC_LESSONS = os.path.abspath(a.out_dir)
    lessons = range(1, a.lessons + 1) if a.all else [a.lesson]
    report = {}
    if a.book >= 5 and len(list(lessons)) > 1:
        for n in lessons:        # first pass only fills the pinyin lexicon used for generated grammar-example readings
            build_lesson(a.book, n, {})
    for n in lessons:
        build_lesson(a.book, n, report)
        r = report[f'{a.book}-{n}']
        print(f'{a.book}-{n}: {r["lines"]} lines, grammar {r["grammar_written"]}/{r["grammar_found"]}, {len(r["warnings"])} warnings')
        for w in r['warnings']:
            print('   -', w)
        for w in r.get('omissions', []):
            print('   - OMITTED:', w)
    save_json(os.path.join(WORK, 'qa', f'draft-report-book{a.book}.json'), report)


if __name__ == '__main__':
    main()
