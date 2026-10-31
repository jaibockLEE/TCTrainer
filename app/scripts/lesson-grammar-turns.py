#!/usr/bin/env python
"""lesson-grammar-turns.py: add call/response grouping (`turn`, `exchange`) to grammar examples IN PLACE.

Why: the draft pipeline used to publish A/B exchanges as separate examples with the speaker prefix stripped, so the
pairing was lost. lesson-draft.py now emits `turn` ('A' | 'B') and `exchange` (an integer, unique per note, shared by the
examples of one call/response) for new drafts. This script restores the same fields on the lessons that already exist
WITHOUT regenerating them (lesson-draft.py / lesson-audio.py would drop the Whisper-aligned audio offsets): it re-parses
only the grammar pages of the source (Books 1-3: .work/lessonmode/books123/*.json; Book 4: the PDF text layer; Book 5
prints no labelled exchanges) with the draft pipeline's own parsers, matches each parsed example to the published
example with the same hanzi, and adds the two keys at the END of the example object. Nothing else changes (the file is
re-serialised exactly like save_json; a round trip of the untouched files is byte-identical, CRLF kept).

It also copies the note-level `highlight` fragments authored in the overrides (lesson-overrides/<b>-<l>.json:
grammar.highlight {noteNumber: [...]}, Book 5: "highlight" in the grammar_notes item) onto the notes, so the published
JSON equals what lesson-draft.py would emit.

A group is only written when the book labels it (A： / B： or a speaker name), it has exactly two speakers, and every
printed member is published, adjacent and found; anything else stays ungrouped (never guessed).

    .work/lessonmode/venv/Scripts/python.exe app/scripts/lesson-grammar-turns.py            # patch all lessons
    .work/lessonmode/venv/Scripts/python.exe app/scripts/lesson-grammar-turns.py --dry-run  # report only
    ... --book 4 --lesson 2                                                                  # one lesson
Idempotent. Needs the git-ignored sources (Books 1-3 decoded json, Textbook4.pdf)."""
import argparse
import importlib.util
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from lesson_common import PUBLIC_LESSONS, WORK, load_override  # noqa: E402

spec = importlib.util.spec_from_file_location('lesson_draft', os.path.join(HERE, 'lesson-draft.py'))
draft = importlib.util.module_from_spec(spec)
spec.loader.exec_module(draft)


def parsed_notes(book, lesson):
    """{note number: [parsed examples with turn/xid]} from the source, or None when the source is unavailable."""
    if book <= 3:
        p = os.path.join(WORK, 'books123', f'b{book}-l{lesson:02d}.json')
        if not os.path.exists(p):
            return None
        rich = json.load(open(p, encoding='utf8'))
        fn = draft.parse_grammar_decoded_b1 if book == 1 else draft.parse_grammar_decoded_b2 if book == 2 else draft.parse_grammar_decoded
        return {g['num']: g['examples'] for g in fn(rich.get('grammar_lines', []), lambda m: None)}
    if book == 4:
        if not os.path.exists(draft.pdf_path(4)):
            return None
        L = draft.Lesson(draft.get_doc(4), 4, lesson, lambda m: None)
        return {g['num']: g['examples'] for g in draft.parse_grammar(L, None, lambda m: None)}
    return {}


def authored_highlight(book, lesson, num):
    """The override's highlight list for note `num`, or None."""
    ov = load_override(book, lesson)
    if book >= 5:
        notes = ov.get('grammar_notes', [])
        return notes[num - 1].get('highlight') if 0 < num <= len(notes) else None
    return ov.get('grammar', {}).get('highlight', {}).get(str(num))


def match_note(parsed, examples):
    """Return {example index: (turn, exchange)} for the published examples that belong to a complete exchange."""
    pairs, ptr = {}, 0
    for j, ex in enumerate(examples):
        for k in range(ptr, len(parsed)):
            if parsed[k]['hanzi'] == ex['hanzi']:
                pairs[j] = k
                ptr = k + 1
                break
    out, ids = {}, {}
    by_x = {}
    for k, e in enumerate(parsed):
        if e.get('xid'):
            by_x.setdefault(e['xid'], []).append(k)
    for x, ks in by_x.items():
        js = sorted(j for j, k in pairs.items() if k in ks)
        if len(js) != len(ks) or len(js) < 2 or js != list(range(js[0], js[0] + len(js))):
            continue
        if [pairs[j] for j in js] != ks:
            continue
        for j in js:
            out[j] = (parsed[pairs[j]]['turn'], x)
    for j in sorted(out):
        t, x = out[j]
        out[j] = (t, ids.setdefault(x, len(ids) + 1))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--book', type=int)
    ap.add_argument('--lesson', type=int)
    ap.add_argument('--dry-run', action='store_true')
    a = ap.parse_args()
    tot_ex = tot_grp = tot_exch = 0
    for book in range(1, 6):
        for lesson in range(1, 11):
            if (a.book and a.book != book) or (a.lesson and a.lesson != lesson):
                continue
            path = os.path.join(PUBLIC_LESSONS, f'{book}-{lesson}.json')
            if not os.path.exists(path):
                continue
            raw = open(path, 'rb').read()
            crlf = b'\r\n' in raw
            data = json.loads(raw.decode('utf8'))
            src = parsed_notes(book, lesson)
            n_ex = n_grp = n_exch = 0
            for g in data['grammar']:
                n_ex += len(g['examples'])
                num = int(g['id'][1:])
                m = match_note((src or {}).get(num, []), g['examples']) if src else {}
                for j, ex in enumerate(g['examples']):
                    if j in m:
                        ex['turn'], ex['exchange'] = m[j]
                    else:
                        ex.pop('turn', None)
                        ex.pop('exchange', None)
                hl = authored_highlight(book, lesson, num)
                if hl is not None:
                    g['highlight'] = hl
                else:
                    g.pop('highlight', None)
                n_grp += len(m)
                n_exch += len({x for _, x in m.values()})
            tot_ex += n_ex
            tot_grp += n_grp
            tot_exch += n_exch
            print(f'{book}-{lesson}: {n_grp}/{n_ex} examples in {n_exch} exchanges' + ('' if src is not None else '  (source missing, skipped)'))
            if src is None or a.dry_run:
                continue
            out = json.dumps(data, ensure_ascii=False, indent=1) + '\n'
            if crlf:
                out = out.replace('\n', '\r\n')
            if out.encode('utf8') != raw:
                with open(path, 'wb') as f:
                    f.write(out.encode('utf8'))
    print(f'TOTAL {tot_grp}/{tot_ex} examples grouped in {tot_exch} exchanges')


if __name__ == '__main__':
    main()
