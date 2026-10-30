"""Vocabulary page parsing (decoded pinyin/english/POS) + cross-check against sources/Book<N>_corrected.csv."""
import csv
import os
import re
import sys
import unicodedata

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import extract_books123 as e  # noqa: E402
import pdftext  # noqa: E402
from pdftext import clean  # noqa: E402

POS = {'N', 'V', 'Vs', 'Adv', 'Conj', 'Det', 'M', 'Num', 'Pron', 'Ptc', 'Prep', 'QPr', 'Vaux', 'Vp', 'Vst', 'Vi', 'Vpt', 'Vsep'}
SECTION = re.compile(r'^(短語|專有名詞|補充生詞|生詞|語法)')


def norm_py(s):
    s = unicodedata.normalize('NFC', s.lower())
    return re.sub(r"[\s'’\-/()（）,.…?!？！·]", '', s)


def is_pos(t):
    t = t.strip()
    return bool(t) and all(part in POS for part in t.split('/'))


def vocab_entries(book, pg):
    """[{n, section, page, pinyin, pos, english}] from the vocabulary pages (decoded)."""
    out = []
    section = '生詞'
    for p in range(pg['voc'], pg['gram'] + 1):
        d = e.doc(book)[p - 1]
        sps = pdftext.page_spans(d)
        ls = e.lines_of(book, p)
        ystop = 9999
        if p == pg['gram']:
            ystop = next((y for y, x, t, b in ls if t.startswith('語法')), 0)
        ystart = next((y for y, x, t, b in ls if t.startswith('生詞')), 0) if p == pg['voc'] else 0
        heads = [(y, t) for y, x, t, b in ls if SECTION.match(t.strip()) and ystart <= y < ystop]
        sps = [s for s in sps if ystart <= s.y < ystop and s.y < 800]
        nums = [s for s in sps if re.fullmatch(r'\d+\.?', s.text.strip()) and s.x0 < 150 and s.y > 80 and s.text.strip().endswith('.')]
        nums.sort(key=lambda s: s.y)
        if not nums:
            continue
        ys = [s.y for s in nums]
        bounds = [(-1e9 if i == 0 else (ys[i - 1] + ys[i]) / 2, 1e9 if i == len(ys) - 1 else (ys[i] + ys[i + 1]) / 2) for i in range(len(ys))]
        for (lo, hi), ns in zip(bounds, nums):
            ent = [s for s in sps if lo <= s.y < hi and s is not ns]
            sec = section
            for hy, ht in heads:
                if hy <= ns.y:
                    sec = SECTION.match(ht.strip()).group(1)
            hz = [s for s in ent if s.bad or re.search(r'[㐀-鿿]', s.text)]
            lat = sorted([s for s in ent if s not in hz and s.text.strip() and s.font in ('TimesNewRomanPSMT', 'TimesNewRomanPS-ItalicMT') and s.size < 13.5], key=lambda s: (round(s.x0), s.y))
            pin, pos, eng = [], [], []
            if lat:
                x_py = min(s.x0 for s in lat)
                pin = [s for s in lat if abs(s.x0 - x_py) < 25]
                rest = [s for s in lat if s not in pin]
                if rest:
                    x_pos = min(s.x0 for s in rest)
                    first = [s for s in rest if abs(s.x0 - x_pos) < 12]
                    t0 = clean(''.join(s.text for s in first)).strip()
                    if is_pos(t0) and len(first) == 1:
                        pos = first
                        eng = [s for s in rest if s not in pos]
                    else:
                        eng = rest

            def join(ss):
                ss = sorted(ss, key=lambda s: (round(s.y / 4), s.x0))
                return re.sub(r'\s+', ' ', clean(' '.join(s.text for s in ss))).strip()
            out.append({'n': int(ns.text.strip().rstrip('.')), 'section': sec, 'page': p, 'pinyin': join(pin), 'pos': join(pos), 'english': join(eng)})
    return out


def load_csv(book):
    rows = {}
    with open(os.path.join(e.lc.ROOT, 'sources', f'Book{book}_corrected.csv'), encoding='utf-8-sig') as f:
        for r in csv.DictReader(f):
            rows.setdefault(int(r['Lesson']), []).append(r)
    for v in rows.values():
        v.sort(key=lambda r: int(r['Order']))
    return rows


def cross_check(book, lesson, pg, csvrows):
    ents = vocab_entries(book, pg)
    rows = csvrows.get(lesson, [])
    res, flags = [], []
    by_n = {en['n']: en for en in ents}
    for i, r in enumerate(rows, 1):
        en = by_n.get(i)
        item = {'order': i, 'hanzi': r['Traditional Characters'], 'pinyin': r['Pinyin'], 'english': r['English'],
                'pos': r.get('Part of Speech', ''), 'page_pinyin': en['pinyin'] if en else None,
                'page_english': en['english'] if en else None, 'page_pos': en['pos'] if en else None,
                'section': en['section'] if en else None, 'flags': []}
        if not en:
            item['flags'].append('no_page_entry')
        else:
            if norm_py(en['pinyin']) != norm_py(r['Pinyin']):
                item['flags'].append('pinyin_differs_from_csv')
            pe, ce = re.sub(r'\W+', '', en['english'].lower()), re.sub(r'\W+', '', r['English'].lower())
            if not pe.endswith(ce):          # page text may carry a glued POS code in front of the gloss
                item['flags'].append('english_differs_from_csv')
        res.append(item)
    extra = [en['n'] for en in ents if en['n'] > len(rows)]
    if extra:
        flags.append(f'page has entries beyond CSV: {extra}')
    if len(ents) != len(rows):
        flags.append(f'entry count page={len(ents)} csv={len(rows)}')
    return res, flags


if __name__ == '__main__':
    tot = bad_py = bad_en = 0
    csvs = {b: load_csv(b) for b in (1, 2, 3)}
    for b in (1, 2, 3):
        for l in range(1, 11):
            pg = e.lesson_pages(b, l)
            res, fl = cross_check(b, l, pg, csvs[b])
            n_py = sum('pinyin_differs_from_csv' in x['flags'] for x in res)
            n_en = sum('english_differs_from_csv' in x['flags'] for x in res)
            n_np = sum('no_page_entry' in x['flags'] for x in res)
            tot += len(res)
            bad_py += n_py
            bad_en += n_en
            print(b, l, 'csv', len(res), 'pinyin diff', n_py, 'english diff', n_en, 'nopage', n_np, fl)
            if '-v' in sys.argv:
                for x in res:
                    if x['flags']:
                        print('    ', x['order'], x['hanzi'], x['pinyin'], '|', x['page_pinyin'], '|', x['english'][:30], '|', (x['page_english'] or '')[:30], x['flags'])
    print('total', tot, 'pinyin diff', bad_py, 'english diff', bad_en)
