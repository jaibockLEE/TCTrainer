"""Build reviewed per-lesson JSON for Books 1-3 into .work/lessonmode/books123/b<book>-l<NN>.json (+ summary).

    .work/lessonmode/venv/Scripts/python.exe app/scripts/decode/build_books123.py [--book N] [--lesson N]

Sources (all from the PDF text layer, decoded by pdftext.py; no OCR):
  * dialogue hanzi + speakers  : clean "Read aloud" activity page (same as Book 4), corrected to the Text page where
                                 they differ (overrides_books123.json fix_hanzi, each checked on the page image)
  * dialogue pinyin            : Text page(s), glyph-id decoded exactly; word spaces = the book's own
  * hanzi cross-check          : Text-page hanzi glyph ids (garbled in the PDF) mapped positionally to the Read-aloud
                                 characters; the glyph->char table learned this way is conflict free (learn_gid.py)
  * titles                     : table of contents (clean hanzi + English) on PDF pages 8-9
  * vocabulary                 : CSV, cross-checked to the decoded vocabulary pages (vocab_pages.py)
  * grammar / activities       : decoded text lines with page/x/y (structure left to the integration step)
"""
import argparse
import collections
import difflib
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import extract_books123 as e  # noqa: E402
import learn_gid as L  # noqa: E402
import tonecheck as tc  # noqa: E402
import vocab_pages as vp  # noqa: E402
import pdftext  # noqa: E402
from pdftext import clean  # noqa: E402

lc = e.lc
OUT = e.OUT
ZH_NUM = {'一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10}

_manual = None


def manual_gids():
    global _manual
    if _manual is None:
        with open(os.path.join(HERE, 'gid_manual.json'), encoding='utf8') as f:
            _manual = {int(k): v for k, v in json.load(f).items()}
    return _manual


_ts = {}


def titles(book):
    """{lesson: {zh, en}} from the table of contents."""
    if book in _ts:
        return _ts[book]
    res = {}
    zh = {}
    for p in range(7, 11):
        ls = e.lines_of(book, p)
        for i, (y, x, t, bad) in enumerate(ls):
            m = re.match(r'^第(.+)課\s+(.+)$', t.strip())
            if m and m.group(1) in ZH_NUM:
                zh[ZH_NUM[m.group(1)]] = m.group(2).strip()
                if i + 1 < len(ls):
                    m2 = re.match(r'^Lesson (\d+)\s+(.*?)\s*\.{3,}.*$', ls[i + 1][2].strip()) or re.match(r'^Lesson (\d+)\s+(.*?)\.{2,}', ls[i + 1][2].strip())
                    if m2:
                        res[int(m2.group(1))] = {'zh': zh[ZH_NUM[m.group(1)]], 'en': m2.group(2).strip()}
    _ts[book] = res
    return res


def sanitize_direction(h):
    """Read-aloud directions sometimes carry stray pinyin/digits after the closing bracket (e.g. （休息室xiūxíshì）)."""
    h2 = re.sub(r'[A-Za-zÀ-ɏ0-9]+', '', h)
    return h2


def build_lesson(book, lesson, table, votes_total, vocab_csv, words):
    pg = e.lesson_pages(book, lesson)
    ov = e.load_overrides().get(f'{book}-{lesson}', {})
    a = e.align_dialogue(book, lesson, pg)
    tokens = a['tokens']
    G, H, rows, _a, dirs = e.g_vs_read(book, lesson)
    flags = []
    man = manual_gids()

    def dec(u):
        if u[0] == 'c':
            return u[1], 'real'
        if u[2] in table:
            return table[u[2]], 'learned'
        if u[2] in man:
            return man[u[2]], 'manual'
        return '?', 'unknown'

    # ---- Text-page glyph consistency per dialogue item (positional)
    item_idx = [it for it in a['items'] if not it['direction']]
    counts = [sum(1 for c in it['hanzi'] if e.CONTENT_RE.match(c)) for it in item_idx]
    count_ok = len(G) == len(H)
    if not count_ok:
        flags.append(f'text-page glyph count {len(G)} != read-aloud hanzi count {len(H)}')
    verify = {}
    pos = 0
    if count_ok:
        for it, n in zip(item_idx, counts):
            seg = G[pos:pos + n]
            pos += n
            chars = [c for c in it['hanzi'] if e.CONTENT_RE.match(c)]
            ok = True
            weak = 0
            for u, c in zip(seg, chars):
                d, how = dec(u)
                if d != c:
                    ok = False
                if u[0] == 'g' and votes_total.get(u[2], 0) < 2:
                    weak += 1
            verify[it['n']] = {'glyph_match': ok, 'single_source_glyphs': weak}

    # ---- stage directions found only on the Text page
    text_dirs = []
    for r in dirs:
        s = ''.join(dec(u)[0] if u[0] in 'cg' else u[1] for u in r['units'])
        unknown = [u[2] for u in r['units'] if u[0] == 'g' and dec(u)[1] == 'unknown']
        text_dirs.append({'hanzi': re.sub(r'\(.*$', '', s).strip(), 'english': (re.search(r'\((.*)\)', s) or [None, None])[1],
                          'page': r['page'], 'y': r['y'], 'unknown_glyphs': unknown, 'manual_glyphs': [u[2] for u in r['units'] if u[0] == 'g' and dec(u)[1] == 'manual'],
                          'pos': sum(1 for rr in rows if (rr['page'], rr['y']) < (r['page'], r['y']) for u in rr['units'] if u[0] in 'cg')})

    # ---- propers + vocab index
    propers = set()
    for r in a['items']:
        if r.get('groups'):
            prev_end = True
            for (ci, k, ti) in r['groups']:
                tok = tokens[ti]
                if tok[:1].isupper() and not prev_end:
                    el = [x for x in lc.hanzi_elements(r['hanzi']) if x[0] in 'ca']
                    propers.add(''.join(x[1] for x in el[ci:ci + k]))
                prev_end = bool(re.search(r'[.?!]["”’]?$', tok))
    vocab = lc.VocabIndex(words, book, lesson)

    speakers = collections.OrderedDict()
    lines = []
    n_out = 0
    dir_used = [False] * len(text_dirs)
    cum = 0
    for it in a['items']:
        # insert Text-only directions that sit before this item
        while True:
            nxt = next((i for i, d in enumerate(text_dirs) if not dir_used[i] and d['pos'] <= cum and not any(
                sanitize_direction(x['hanzi']).strip('（）') == d['hanzi'].strip('（）') for x in a['items'] if x['direction'])), None)
            if nxt is None:
                break
            d = text_dirs[nxt]
            dir_used[nxt] = True
            n_out += 1
            fl = ['stage_direction_only_on_text_page', 'stage_direction_no_pinyin']
            conf = 'medium'
            if d['unknown_glyphs']:
                fl.append('unknown_glyphs_in_direction'); conf = 'low'
            if d['manual_glyphs']:
                fl.append('direction_glyph_inferred_manually')
            lines.append({'id': f'd1-{n_out}', 'kind': 'direction', 'speaker': None, 'hanzi': d['hanzi'], 'pinyin': None, 'tokens': None,
                          'english': d['english'], 'confidence': conf, 'flags': fl, 'source': {'page': d['page'], 'y': d['y'], 'from': 'text page glyph decode'}})
        n_out += 1
        lid = f'd1-{n_out}'
        if it['direction']:
            h = sanitize_direction(it['hanzi'])
            d_match = next((d for d in text_dirs if d['hanzi'].strip('（）') == h.strip('（）')), None)
            fl = ['stage_direction_no_pinyin']
            if h != it['hanzi']:
                fl.append('stray_latin_removed_from_direction')
            conf = 'medium'
            if text_dirs and not d_match:
                fl.append('direction_differs_from_text_page'); conf = 'low'
            lines.append({'id': lid, 'kind': 'direction', 'speaker': None, 'hanzi': h, 'pinyin': None, 'tokens': None,
                          'english': d_match['english'] if d_match else None, 'confidence': conf, 'flags': fl,
                          'source': {'page': e.lesson_pages(book, lesson)['read'], 'from': 'read-aloud page'}})
            continue
        cum += sum(1 for c in it['hanzi'] if e.CONTENT_RE.match(c))
        name = it['name']
        if name and name not in speakers:
            speakers[name] = chr(ord('A') + len(speakers))
        line = {'id': lid, 'kind': 'line', 'speaker': speakers.get(name, 'A'), 'speaker_name': name, 'hanzi': it['hanzi'],
                'pinyin': '', 'tokens': [], 'segs': None, 'english': None, 'confidence': 'low', 'flags': list(it['flags'])}
        if it['hanzi'] != it['read_aloud_hanzi']:
            line['flags'].append('hanzi_corrected_to_text_page')
            line['read_aloud_hanzi'] = it['read_aloud_hanzi']
        if 'O' in it['hanzi'] and re.search(r'[零〇一二三四五六七八九十]O|O[零〇一二三四五六七八九十]', it['hanzi']):
            line['flags'].append('letter_O_printed_for_zero')
        if 'groups' in it:
            toks = tokens[it['tok0']:it['tok1']]
            line['tokens'] = toks
            line['pinyin'] = re.sub(r'\s+([,.;:!?])', r'\1', ' '.join(toks))
            h_al = re.sub(r'(?<=[零〇一二三四五六七八九十])O|O(?=[零〇一二三四五六七八九十])', '零', it['hanzi'])
            segs, ok_s = lc.build_segs(h_al, tokens, it['groups'], lambda h: h in propers)
            if ok_s:
                segs = vocab.apply(segs)
                if ''.join(s['h'] for s in segs) == h_al:
                    line['segs'] = segs
                    if h_al != it['hanzi']:
                        for s in line['segs']:
                            s['h'] = s['h'].replace('零', 'O') if 'O' in it['hanzi'] and False else s['h']
                else:
                    line['flags'].append('segs_do_not_join')
            else:
                line['flags'].append('punctuation_inside_pinyin_word')
            # tone reconciliation
            el = [x for x in lc.hanzi_elements(h_al) if x[0] in 'ca']
            ctx = tc.sandhi_tones(re.sub(r'[^㐀-鿿]', '', h_al))
            ctx_flat = []
            for variant in ctx:
                ctx_flat.append([(x[0] if x and x[0] else None) for x in variant])
            hz_only = re.sub(r'[^㐀-鿿]', '', h_al)
            diffs, cats = [], collections.Counter()
            hz_i = 0
            for (ci, k, ti) in it['groups']:
                grp = el[ci:ci + k]
                tok_letters = re.sub(r"[^A-Za-zÀ-ɏ]", '', tokens[ti])
                if all(x[0] == 'c' for x in grp):
                    sy = tc.split_token(tok_letters, [x[1] for x in grp], lc.char_candidates)
                    for j, x in enumerate(grp):
                        idx = hz_only.index(x[1], hz_i) if x[1] in hz_only[hz_i:] else None
                        ct = set()
                        if idx is not None:
                            for v in ctx_flat:
                                m = re.search(r'\d$', v[idx] or '')
                                if m:
                                    ct.add(int(m.group()) if m else 5)
                                elif v[idx]:
                                    ct.add(5)
                            hz_i = idx + 1
                        if sy:
                            cat, detail = tc.check_syllable(x[1], sy[j], ct)
                            cats[cat] += 1
                            if cat == 'diff':
                                diffs.append(f'{x[1]}:{sy[j]} ({detail})')
                else:
                    hz_i += sum(len(x[1]) for x in grp if x[0] == 'c')
            line['tone_check'] = dict(cats)
            if diffs:
                line['flags'].append('tone_diff:' + '; '.join(diffs))
            v = verify.get(it['n'])
            if v is not None:
                line['text_page_glyph_match'] = v['glyph_match']
                line['single_source_glyphs'] = v['single_source_glyphs']
                if not v['glyph_match']:
                    line['flags'].append('text_page_glyphs_disagree')
            hard = [f for f in line['flags'] if f.startswith(('tone_diff', 'text_page_glyphs_disagree', 'segs_do_not_join', 'punctuation_inside'))]
            soft = [f for f in line['flags'] if f.startswith(('hanzi_corrected', 'letter_O', 'skipped'))]
            if hard:
                line['confidence'] = 'medium'
            elif v is None:
                line['confidence'] = 'medium'
                line['flags'].append('no_text_page_glyph_check')
            elif v['single_source_glyphs'] > 0 and False:
                line['confidence'] = 'medium'
            else:
                line['confidence'] = 'high'
            if soft and line['confidence'] == 'high':
                line['confidence'] = 'medium'      # hanzi taken from the Text page against the Read-aloud page / letter O / skipped tokens: review
        else:
            line['flags'].append('pinyin_alignment_failed')
        lines.append(line)
    # trailing Text-only directions
    for i, d in enumerate(text_dirs):
        if not dir_used[i] and not any(sanitize_direction(x['hanzi']).strip('（）') == d['hanzi'].strip('（）') for x in a['items'] if x['direction']):
            n_out += 1
            lines.append({'id': f'd1-{n_out}', 'kind': 'direction', 'speaker': None, 'hanzi': d['hanzi'], 'pinyin': None, 'tokens': None, 'english': d['english'],
                          'confidence': 'medium', 'flags': ['stage_direction_only_on_text_page', 'stage_direction_no_pinyin'], 'source': {'page': d['page'], 'y': d['y']}})
    if a['left']:
        flags.append(f'{len(a["left"])} pinyin tokens left unconsumed: ' + ' '.join(a['left'][:8]))

    # ---- header
    t = titles(book).get(lesson, {})
    title_en, goals, topic = e.header_info(book, pg['p0'])
    # ---- vocabulary (CSV cross-check)
    vres, vflags = vp.cross_check(book, lesson, pg, vocab_csv)
    # ---- grammar / activities raw lines
    gram = raw_lines(book, pg['gram'], pg['read'], start_marker='語法', stop_marker='1. Read aloud')
    act_end = pg['p1']
    for p in range(pg['read'] + 1, pg['p1'] + 1):
        if e.page_markers(book, p)['cult']:
            act_end = p - 1
            break
    act = raw_lines(book, pg['read'], act_end, start_marker='Read aloud')
    pinyin_section = []
    k = next((i for i, x in enumerate(act) if 'Pinyin - Phonetic System' in x['text'] or '語音' in x['text']), None)
    if k is not None:
        pinyin_section, act = act[k:], act[:k]
    structure = 'dialogue' if a['has_speakers'] else 'essay'
    out = {
        'book': book, 'lesson': lesson, 'id': f'{book}-{lesson}', 'structure': structure,
        'title': {'zh': t.get('zh'), 'en': t.get('en') or title_en, 'source': 'table of contents p8-9'},
        'topic': topic, 'objectives': goals, 'pages': pg,
        'speakers': [{'key': k, 'name_printed': n} for n, k in speakers.items()],
        'dialogue': lines,
        'vocabulary': vres, 'vocabulary_flags': vflags,
        'grammar_lines': gram, 'activity_lines': act, 'pinyin_section_lines': pinyin_section,
        'flags': flags + (['override: ' + ov['note']] if ov.get('note') else []),
        'stats': {'dialogue_lines': sum(1 for l in lines if l['kind'] == 'line'), 'directions': sum(1 for l in lines if l['kind'] == 'direction'),
                  'confidence': dict(collections.Counter(l['confidence'] for l in lines)), 'pinyin_tokens': len(tokens), 'text_glyph_count_match': count_ok},
    }
    return out


def raw_lines(book, p_from, p_to, stop_marker=None, start_marker=None):
    res = []
    started = start_marker is None
    for p in range(p_from, p_to + 1):
        for y, x, t, bad in e.lines_of(book, p):
            if y < 55 or y > 810:
                continue
            s = t.strip()
            if not s:
                continue
            if not started:
                if start_marker in s:
                    started = True
                continue
            if stop_marker and stop_marker.replace(' ', '') in s.replace(' ', '') and p == p_to:
                return res
            kind = 'other'
            if re.search(r'[㐀-鿿]', s):
                kind = 'hanzi'
            elif bad:
                kind = 'garbled_hanzi'
            elif e.is_pinyin_line(s):
                kind = 'pinyin'
            elif re.search(r'[A-Za-z]', s):
                kind = 'english'
            res.append({'page': p, 'y': round(y), 'x': round(x), 'text': s, 'kind': kind})
    return res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--book', type=int)
    ap.add_argument('--lesson', type=int)
    a = ap.parse_args()
    os.makedirs(OUT, exist_ok=True)
    votes, ok_l, bad_l, rm = L.run()
    table = {}
    votes_total = collections.Counter()
    for b in votes:
        for g, v in votes[b].items():
            table[g] = v.most_common(1)[0][0]
            votes_total[g] += sum(v.values())
    with open(os.path.join(OUT, 'glyph_table.json'), 'w', encoding='utf8') as f:
        json.dump({str(k): v for k, v in sorted(table.items())}, f, ensure_ascii=False, indent=0)
    words = lc.load_words()
    summary = {}
    for book in ([a.book] if a.book else [1, 2, 3]):
        csv_rows = vp.load_csv(book)
        for les in ([a.lesson] if a.lesson else range(1, 11)):
            out = build_lesson(book, les, table, votes_total, csv_rows, words)
            lc.save_json(os.path.join(OUT, f'b{book}-l{les:02d}.json'), out)
            s = out['stats']
            summary[f'{book}-{les}'] = {'structure': out['structure'], 'lines': s['dialogue_lines'], 'directions': s['directions'], 'confidence': s['confidence'],
                                        'flags': out['flags'], 'vocab_flags': out['vocabulary_flags'],
                                        'line_flags': {l['id']: l['flags'] for l in out['dialogue'] if [f for f in l['flags'] if f not in ('stage_direction_no_pinyin',)]}}
            print(f'{book}-{les}: {out["structure"]} lines={s["dialogue_lines"]} dirs={s["directions"]} conf={s["confidence"]} flags={len(out["flags"])}')
    path = os.path.join(OUT, 'summary.json' if not (a.book or a.lesson) else 'summary_partial.json')
    lc.save_json(path, summary)


if __name__ == '__main__':
    main()
