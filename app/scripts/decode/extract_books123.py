"""Extract Books 1-3 lesson text (decoded pinyin + clean Read-aloud hanzi) into .work/lessonmode/books123/.

Usage: .work/lessonmode/venv/Scripts/python.exe app/scripts/decode/extract_books123.py [--book N] [--lesson N]
Read-only with respect to lesson-draft.py / lesson-audio.py / lesson_common.py (imports lesson_common helpers).
"""
import argparse
import csv
import json
import os
import re
import sys

import pymupdf

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.abspath(os.path.join(HERE, '..')))
import pdftext  # noqa: E402
from pdftext import clean  # noqa: E402
import lesson_common as lc  # noqa: E402

OUT = os.path.join(lc.WORK, 'books123')

# extra readings the books use that lesson_common.char_candidates (pypinyin) lacks (injected via its cache; lesson_common.py is untouched)
EXTRA_READINGS = {'姊': ['jie', 'zi'], '噢': ['ou', 'o'], '〇': ['ling'], '零': ['ling'], '妳': ['ni'], '誒': ['ei', 'e', 'ai'],
                  '喔': ['o', 'wo'], '哇': ['wa'], '唷': ['yo'], '嗯': ['en', 'n', 'ng', 'hng'], '哦': ['o', 'e']}
for _ch, _rd in EXTRA_READINGS.items():
    lc._cand_cache[_ch] = set(lc.char_candidates(_ch)) | set(_rd)

TONE_RE = re.compile(r'[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]')
NEUTRAL = {'de', 'le', 'ma', 'ne', 'ba', 'a', 'ya', 'ge', 'zi', 'men', 'me', 'zhe', 'guo', 'la', 'wa', 'ou', 'o', 'ha', 'hng', 'ei', 'ni', 'bu', 'yi', 'r'}
SPEAKER = re.compile(r'^\s*([A-Za-z]+|[一-鿿](?:[ 　]*[一-鿿]){1,3})\s*[：:]\s*(.*)$')

_docs = {}


def doc(book):
    if book not in _docs:
        _docs[book] = pymupdf.open(pdftext.pdf_path(book))
    return _docs[book]


_lines_cache = {}


def lines_of(book, pno):
    """Decoded visual lines of 1-based page: [(y, x0, text, bad_count)]"""
    k = (book, pno)
    if k not in _lines_cache:
        out = []
        for y, x0, t, ss in pdftext.page_lines(doc(book)[pno - 1]):
            out.append((y, x0, clean(t), sum(s.bad for s in ss)))
        _lines_cache[k] = out
    return _lines_cache[k]


_pagemap = {}


def _load_pagemap(book):
    """Per-page markers for the whole book, cached on disk (scanning get_text of 200+ pages is slow)."""
    if book in _pagemap:
        return _pagemap[book]
    path = os.path.join(OUT, f'pagemap{book}.json')
    if os.path.exists(path):
        with open(path, encoding='utf8') as f:
            _pagemap[book] = {int(k): v for k, v in json.load(f).items()}
        return _pagemap[book]
    d = doc(book)
    m = {}
    for i in range(len(d)):
        t = d[i].get_text()
        m[i + 1] = {
            'lo': 'Learning Objectives' in t,
            'text': bool(re.search(r'課文\s*Text', t)),
            'voc': '生詞' in t and 'Vocabulary' in t,
            'gram': '語法' in t and 'Grammar' in t,
            'act': '綜合活動' in t,
            'read': bool(re.search(r'Read\s*aloud', t)),
            'cult': bool(re.search(r'^\s*(文化單元|Culture Notes)', t, re.M)),
        }
    os.makedirs(OUT, exist_ok=True)
    with open(path, 'w', encoding='utf8') as f:
        json.dump(m, f)
    _pagemap[book] = m
    return m


def lesson_starts(book):
    return [p for p, v in sorted(_load_pagemap(book).items()) if v['lo']]


def page_markers(book, pno):
    return _load_pagemap(book)[pno]


_SYL = None


def syllables():
    global _SYL
    if _SYL is None:
        with open(os.path.join(HERE, 'syllables.json'), encoding='utf8') as f:
            _SYL = set(json.load(f))
    return _SYL


def segmentable(tok):
    """True if the toneless letters of a token split into valid pinyin syllables (apostrophes ignored)."""
    t = lc.strip_tones(tok)
    t = re.sub(r'[0-9]', '', t)
    if not t:
        return True
    syl = syllables()
    n = len(t)
    ok = [False] * (n + 1)
    ok[0] = True
    for i in range(n):
        if ok[i]:
            for L in range(1, 7):
                if i + L <= n and t[i:i + L] in syl:
                    ok[i + L] = True
    return ok[n]


def is_pinyin_line(l):
    if re.search(r'[　-鿿�]', l) or not re.search(r'[A-Za-zÀ-ɏ]', l):
        return False
    toks = [t for t in re.findall(r"[A-Za-zÀ-ɏ’']+", l) if t]
    if not toks:
        return False
    if any(sum(c.isupper() for c in t) >= 2 for t in toks):
        return False            # picture captions such as COFFEE SHOP
    bad = [t for t in toks if not segmentable(t) and not t[0].isupper()]
    good = [t for t in toks if segmentable(t)]
    return not bad and any(TONE_RE.search(t) for t in good)


def lesson_pages(book, lesson):
    starts = lesson_starts(book)
    p0 = starts[lesson - 1]
    p1 = (starts[lesson] - 1) if lesson < len(starts) else len(doc(book))
    mk = {p: page_markers(book, p) for p in range(p0, p1 + 1)}
    first = lambda key, lo=p0: next((p for p in range(lo, p1 + 1) if mk[p][key]), None)
    tp = first('text')
    vp = first('voc', tp)
    gp = first('gram', vp)
    rp = first('read', gp)
    return {'p0': p0, 'p1': p1, 'text': tp, 'voc': vp, 'gram': gp, 'read': rp}


def header_info(book, pno):
    """English title + objectives from the objectives page."""
    ls = lines_of(book, pno)
    title_en = ''
    for y, x, t, bad in ls:
        if y < 120 and x > 300 and re.search(r'[A-Za-z]', t) and not bad and 'Lesson' not in t:
            title_en = t.strip()
    goals = []
    started = False
    for y, x, t, bad in ls:
        if re.search(r'At the end of this lesson|By the end of this lesson', t):
            started = True
            continue
        if started:
            if 'Learning Objectives' in t or t.startswith('Topic'):
                break
            m = re.match(r'^(\d+)\.\s*(.*)$', t.strip())
            if m:
                goals.append(m.group(2))
            elif goals:
                goals[-1] += ' ' + t.strip()
    topic = next((t.split(':', 1)[1].strip() for _, _, t, _ in ls if t.startswith('Topic')), '')
    return title_en, goals, topic


def pinyin_lines_text(book, pg):
    out = []
    tp, vp = pg['text'], pg['voc']
    for p in range(tp, vp + 1):
        ls = lines_of(book, p)
        ymax = 9999
        if p == vp:
            ymax = next((y for y, x, t, b in ls if t.startswith('生詞')), 0)
        for y, x, t, bad in ls:
            if y >= ymax or y < 50:
                continue
            if is_pinyin_line(t):
                out.append({'page': p, 'y': round(y), 'text': t.strip()})
    return out


def read_aloud_items(book, pg):
    """Clean Read-aloud dialogue: speakers + hanzi (as printed), from the Read aloud page(s)."""
    rp = pg['read']
    items = []
    started = False
    stop = False
    for p in range(rp, min(rp + 2, pg['p1']) + 1):
        for y, x, t, bad in lines_of(book, p):
            if y < 60 or y > 800:
                continue
            s = t.strip()
            if not started:
                if re.search(r'Read\s*aloud', s):
                    started = True
                continue
            if re.match(r'^2\.\s', s) or 'Fill in' in s:
                stop = True
                break
            if '綜合活動' in s:
                continue
            if x > 330 and not SPEAKER.match(s):
                continue            # callout / picture caption at the right
            m = SPEAKER.match(s)
            if m:
                items.append({'name': re.sub(r'[ 　]+', '', m.group(1)), 'hanzi': m.group(2), 'page': p, 'y': round(y)})
            elif s.startswith('（') or s.startswith('('):
                items.append({'name': None, 'hanzi': s, 'page': p, 'y': round(y), 'direction': True})
            elif items and re.search(r'[㐀-鿿]', s) and not items[-1].get('direction'):
                items[-1]['hanzi'] += s
            elif items and items[-1].get('direction') and re.search(r'[㐀-鿿]', s):
                items[-1]['hanzi'] += s
        if stop:
            break
    for it in items:
        it['hanzi'] = lc.norm_hanzi(it['hanzi'])
    return items


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--book', type=int)
    ap.add_argument('--lesson', type=int)
    a = ap.parse_args()
    for book in ([a.book] if a.book else [1, 2, 3]):
        for les in ([a.lesson] if a.lesson else range(1, 11)):
            pg = lesson_pages(book, les)
            pl = pinyin_lines_text(book, pg)
            ri = read_aloud_items(book, pg)
            toks = []
            for l in pl:
                toks += lc.pinyin_tokens(l['text'])
            print(book, les, pg, 'pinyin lines', len(pl), 'tokens', len(toks), 'read items', len(ri))


if __name__ == '__main__':
    main()


# ----------------------------------------------------------------------------- dialogue alignment
def split_items(items):
    """Read-aloud items -> (items, has_speakers). Essays (no 'Name：') become paragraph items."""
    return items


def read_aloud_essay(book, pg):
    rp = pg['read']
    paras = []
    started = stop = False
    for p in range(rp, min(rp + 2, pg['p1']) + 1):
        for y, x, t, bad in lines_of(book, p):
            if y < 60 or y > 800:
                continue
            s = t
            if not started:
                if re.search(r'Read\s*aloud', s):
                    started = True
                continue
            if re.match(r'^\s*2\.\s', s) or 'Fill in' in s:
                stop = True
                break
            if '綜合活動' in s:
                continue
            if not re.search(r'[㐀-鿿]', s):
                continue
            if s.startswith('　') or not paras:
                paras.append({'name': None, 'hanzi': s, 'page': p, 'y': round(y), 'para': True})
            else:
                paras[-1]['hanzi'] += s
        if stop:
            break
    for it in paras:
        it['hanzi'] = lc.norm_hanzi(it['hanzi'])
    return paras


_OV = None


def load_overrides():
    global _OV
    if _OV is None:
        with open(os.path.join(HERE, 'overrides_books123.json'), encoding='utf8') as f:
            _OV = json.load(f)
    return _OV


def align_dialogue(book, lesson, pg=None):
    pg = pg or lesson_pages(book, lesson)
    pl = pinyin_lines_text(book, pg)
    toks = []
    for l in pl:
        toks += lc.pinyin_tokens(l['text'])
    items = read_aloud_items(book, pg)
    has_speakers = any(it['name'] for it in items)
    if not has_speakers:
        items = read_aloud_essay(book, pg)
    ov = load_overrides().get(f'{book}-{lesson}', {})
    for it in items:
        it['orig_hanzi'] = it['hanzi']
        for a_, b_ in ov.get('fix_hanzi', {}).items():
            it['hanzi'] = it['hanzi'].replace(a_, b_)
    res, pos, flags_global = [], 0, []
    for n, it in enumerate(items, 1):
        r = {'n': n, 'name': it['name'], 'hanzi': it['hanzi'], 'read_aloud_hanzi': it['orig_hanzi'], 'direction': bool(it.get('direction')), 'flags': []}
        if r['direction']:
            r['flags'].append('stage_direction_no_pinyin')
            res.append(r)
            continue
        elems = lc.hanzi_elements(re.sub(r'(?<=[零〇一二三四五六七八九十])O|O(?=[零〇一二三四五六七八九十])', '零', it['hanzi']))
        ok = False
        for skip in range(0, 6):
            groups, nxt = lc.align_line(elems, toks, pos + skip)
            if groups is not None:
                if skip:
                    r['flags'].append(f'skipped_{skip}_tokens:' + ' '.join(toks[pos:pos + skip]))
                r.update(groups=groups, tok0=pos + skip, tok1=nxt)
                pos = nxt
                ok = True
                break
        if not ok:
            r['flags'].append('align_failed')
        res.append(r)
    left = toks[pos:]
    return {'tokens': toks, 'pl': pl, 'items': res, 'has_speakers': has_speakers, 'left': left}


def report():
    tot = fail = 0
    for book in (1, 2, 3):
        for les in range(1, 11):
            a = align_dialogue(book, les)
            nf = sum('align_failed' in r['flags'] for r in a['items'])
            sk = sum(any(f.startswith('skipped') for f in r['flags']) for r in a['items'])
            print(book, les, 'items', len(a['items']), 'speakers' if a['has_speakers'] else 'ESSAY', 'failed', nf, 'skipped', sk, 'left', len(a['left']), ' '.join(a['left'][:6]))
            for r in a['items']:
                if r['flags'] and r['flags'] != ['stage_direction_no_pinyin']:
                    print('     ', r['n'], r['flags'], r['hanzi'][:30])
            tot += len(a['items']); fail += nf
    print('total', tot, 'failed', fail)


# ----------------------------------------------------------------------------- Text-page hanzi (glyph-id) stream
HANZI_FONTS = ('DFPBiaoKai', 'DFBiaoKaiShu', 'DFKaiShu', 'ARKai', 'DFMing', 'SourceHan')
CONTENT_RE = re.compile(r'[㐀-鿿]')
PUNCT_RE = re.compile(r'[，。？！、：；（）「」『』…—～“”‘’,.?!:;()　 ]')


def text_hanzi_rows(book, pg):
    """Rows of Text-page hanzi as unit lists. unit = ('c', char) real char | ('g', font, gid) undecodable glyph | ('p', char)."""
    rows = []
    for p in range(pg['text'], pg['voc'] + 1):
        d = doc(book)[p - 1]
        sps = pdftext.page_spans(d)
        ymax = 9999
        ymin = 85
        if p == pg['voc']:
            ymax = next((y for y, x, t, b in lines_of(book, p) if t.startswith('生詞')), 0)
        if p == pg['text']:
            ymin = next((y for y, x, t, b in lines_of(book, p) if '課文' in t), 100) + 10
        by_y = {}
        for s in sps:
            if not any(s.font.startswith(f) for f in HANZI_FONTS):
                # latin in a hanzi row (Lee, Gloria) is handled by joining same-baseline TNR spans below
                if not (s.font.startswith('TimesNewRoman') and s.size >= 14):
                    continue
            if s.y >= ymax or s.y < ymin:
                continue
            if s.size < 13.5:
                continue            # simplified-character hint overlay (ARKai 13pt); main dialogue hanzi are 17-18pt
            if ('PoIn' in s.font or 'ZhuIn' in s.font) and (s.x1 - s.x0) / len(s.text) <= 0.6 * s.size:
                continue            # narrow zhuyin tone-mark glyph (drawn after a char), not a hanzi
            cand = [k for k in by_y if abs(k - s.y) <= 4.5]
            by_y.setdefault(cand[0] if cand else s.y, []).append(s)
        for k in sorted(by_y):
            ss = sorted(by_y[k], key=lambda s: s.x0)
            units = []
            for s in ss:
                gi = 0
                for ch in s.text:
                    if ch == '�' and s.gids[gi] == 257:
                        units.append(('p', '　'))           # ideographic-space glyph (paragraph indent)
                    elif ch == '�':
                        units.append(('g', s.font[:10], s.gids[gi]))
                    elif CONTENT_RE.match(ch):
                        units.append(('c', ch))
                    else:
                        units.append(('p', ch))
                    gi += 1
            n_g = sum(u[0] == 'g' for u in units)
            n_sp = sum(u[0] == 'p' and u[1] == '　' for u in units)
            if n_g == 0 and n_sp >= 0.4 * len(units):
                continue            # simplified-hint overlay row
            if n_g == 0 and not any(u[0] == 'c' for u in units):
                continue
            rows.append({'page': p, 'y': round(by_y[k][0].y), 'units': units})
    return rows


def split_rows(rows):
    """Separate stage-direction rows ((...) / （...）) from dialogue rows."""
    dirs, dlg = [], []
    for r in rows:
        us = [u for u in r['units'] if u[0] != 'p' or u[1] in '（）()']
        if us and us[0] == ('p', '（') or (us and us[0] == ('p', '(')):
            dirs.append(r)
        else:
            dlg.append(r)
    return dirs, dlg


def g_vs_read(book, lesson):
    pg = lesson_pages(book, lesson)
    a = align_dialogue(book, lesson, pg)
    rows = text_hanzi_rows(book, pg)
    dirs, dlg = split_rows(rows)
    G = [u for r in dlg for u in r['units'] if u[0] in 'cg']
    H = ''.join(c for it in a['items'] if not it['direction'] for c in it['hanzi'] if CONTENT_RE.match(c))
    return G, H, dlg, a, dirs
