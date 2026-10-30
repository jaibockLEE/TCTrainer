"""Decoded text-layer access for Let's Learn Mandarin Books 1-3.

Root cause of the garbling (verified, replaces the old learned-glyph-table idea): the Latin text (pinyin, some
English) is set in embedded Type0 subsets of Times New Roman / Arial WITHOUT a /ToUnicode map and with Identity-H
encoding, so the 2-byte code is the GLYPH ID of the original font (Times New Roman v7.0, 4685 glyphs). PyMuPDF
reports those chars with unicode U+FFFD in get_texttrace() (glyph id kept in the tuple). Mapping glyph id ->
Unicode through the same-version system font (C:/Windows/Fonts/times.ttf etc.) decodes them EXACTLY. This also
restores the word spaces (glyph 3), which get_text() hides as control chars.

Hanzi set in the DFPBiaoKai ZhuIn/PoIn (zhuyin ruby) fonts, the DFKaiShu vocab font and the SourceHanSerif title
fonts have no cmap either; those stay U+FFFD here (vocabulary comes from the CSV, dialogue hanzi from the clean
'Read aloud' page, titles from the title table).
"""
import os
import re
import unicodedata

import pymupdf
from fontTools.ttLib import TTFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
WIN = 'C:/Windows/Fonts/'
FONT_FILES = {
    'TimesNewRomanPSMT': 'times.ttf',
    'TimesNewRomanPS-BoldMT': 'timesbd.ttf',
    'TimesNewRomanPS-BoldItal': 'timesbi.ttf',
    'TimesNewRomanPS-ItalicMT': 'timesi.ttf',
    'ArialMT': 'arial.ttf',
}
_gid = {}


def gid_map(font):
    """glyph id -> unicode char for a (truncated) PDF font name, or None."""
    if font not in FONT_FILES:
        return None
    if font not in _gid:
        f = TTFont(WIN + FONT_FILES[font])
        order = f.getGlyphOrder()
        m = {}
        for cp, name in f.getBestCmap().items():
            gi = order.index(name) if False else None
        rev = {}
        name2gid = {n: i for i, n in enumerate(order)}
        for cp, name in f.getBestCmap().items():
            g = name2gid[name]
            # prefer the lowest code point (the canonical one) when several map to one glyph
            if g not in rev or cp < rev[g]:
                rev[g] = cp
        _gid[font] = {g: chr(cp) for g, cp in rev.items()}
    return _gid[font]


def pdf_path(book):
    return os.path.join(ROOT, 'sources', 'books', f'Textbook{book}.pdf')


class Span:
    __slots__ = ('font', 'size', 'x0', 'x1', 'y', 'text', 'gids', 'bad')

    def __repr__(self):
        return f'Span({self.font[:14]},{self.size:.0f},{self.x0:.0f},{self.y:.0f},{self.text!r})'


def page_spans(page):
    """Decoded spans of a page, split wherever the baseline changes. bad = count of undecodable (U+FFFD) chars."""
    out = []
    for s in page.get_texttrace():
        font = s['font']
        gm = gid_map(font)
        cur = None
        for uni, gid, org, bb in s['chars']:
            if uni == 65533:
                c = gm.get(gid) if gm else None
                if c is None:
                    c = '�'
            else:
                c = chr(uni)
            if cur is None or abs(org[1] - cur.y) > 1.0 or bb[0] < cur.x1 - 2 * s['size'] or bb[0] - cur.x1 > 0.6 * s['size']:
                cur = Span()
                cur.font, cur.size, cur.x0, cur.x1, cur.y = font, s['size'], bb[0], bb[2], org[1]
                cur.text, cur.gids, cur.bad = '', [], 0
                out.append(cur)
            cur.text += c
            cur.gids.append(gid)
            cur.bad += c == '�'
            cur.x0 = min(cur.x0, bb[0])
            cur.x1 = max(cur.x1, bb[2])
    return out


def page_lines(page, ytol=2.0):
    """Group spans into visual lines: [(y, x0, text, spans)] sorted top-to-bottom, left-to-right.
    Runs on the same baseline are joined (space inserted when the horizontal gap is large)."""
    sps = page_spans(page)
    sps.sort(key=lambda s: (round(s.y / ytol), s.x0))
    lines = []
    for s in sps:
        if lines and abs(lines[-1][0] - s.y) <= ytol and s.x0 - lines[-1][3][-1].x1 < 40 * 1.0 + 1e9:
            ln = lines[-1]
            ln[3].append(s)
        else:
            lines.append([s.y, s.x0, '', [s]])
    res = []
    for y, x0, _, ss in lines:
        ss.sort(key=lambda s: s.x0)
        t = ''
        prev = None
        for s in ss:
            if prev is not None and s.x0 - prev.x1 > 0.3 * s.size and not t.endswith(' ') and not s.text.startswith(' '):
                t += ' '
            t += s.text
            prev = s
        res.append((y, x0, t, ss))
    return res


def clean(s):
    s = s.replace('\x03', ' ').replace('\u00a0', ' ')
    s = s.replace('ɡ', 'g')
    for a, b in (('ﬀ', 'ff'), ('ﬁ', 'fi'), ('ﬂ', 'fl'), ('ﬃ', 'ffi'), ('ﬄ', 'ffl'), ('’', '’')):
        s = s.replace(a, b)
    return unicodedata.normalize('NFC', s)


# ---------------------------------------------------------------------------------------------- get_text shim
_orig_get_text = pymupdf.Page.get_text
_fix_cache = {}


def _fixmap(page):
    """{(round(x,1), round(y,1)): decoded char} for every undecodable char on the page (keys are glyph origins)."""
    key = (page.parent.name, page.number)
    if key in _fix_cache:
        return _fix_cache[key]
    m = {}
    for s in page.get_texttrace():
        gm = gid_map(s['font'])
        for uni, gid, org, bb in s['chars']:
            if uni == 65533:
                m[(round(org[0], 1), round(org[1], 1))] = (gm.get(gid) if gm else None) or '�'
    if len(_fix_cache) > 64:
        _fix_cache.clear()
    _fix_cache[key] = m
    return m


def get_text_decoded(page, option='text', *args, **kwargs):
    """Drop-in for Page.get_text('text' | 'blocks') with the Latin glyph-id garbling repaired (hanzi in the
    ZhuIn/Source Han subsets stay U+FFFD). Other options fall through to PyMuPDF unchanged."""
    if option not in ('text', 'blocks') or args or kwargs:
        return _orig_get_text(page, option, *args, **kwargs)
    fm = _fixmap(page)
    raw = _orig_get_text(page, 'rawdict')
    blocks, texts = [], []
    for bi, b in enumerate(raw['blocks']):
        if b.get('type') != 0:
            continue
        lines = []
        for l in b['lines']:
            t = ''
            for sp in l['spans']:
                for ch in sp['chars']:
                    c = ch['c']
                    k = (round(ch['origin'][0], 1), round(ch['origin'][1], 1))
                    if k in fm:
                        c = fm[k]
                    t += c
            lines.append(t.replace('\x03', ' '))
        txt = '\n'.join(lines) + '\n'
        blocks.append((*b['bbox'], txt, bi, 0))
        texts.append(txt)
    return blocks if option == 'blocks' else ''.join(texts)


def install():
    """Monkeypatch pymupdf.Page.get_text so existing scripts (lesson-draft.py) see decoded Books 1-3 text."""
    pymupdf.Page.get_text = get_text_decoded
