import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import extract_books123 as e
lc = e.lc


def first_mismatch(hanzi, toks, pos):
    """Greedy: consume chars with tokens; return description of first token that cannot be spelled by the next chars."""
    content = [x for x in lc.hanzi_elements(hanzi) if x[0] in 'ca']
    ci, ti = 0, pos
    log = []
    while ci < len(content) and ti < len(toks):
        tok = lc.token_core(toks[ti])
        if not tok:
            ti += 1
            continue
        rest, k, ok = tok, 0, True
        while rest and ci + k < len(content):
            kind, val = content[ci + k]
            cands = [val.lower()] if kind == 'a' else sorted(lc.char_candidates(val), key=lambda c: -len(c))
            m = next((c for c in cands if rest.startswith(c)), None)
            if m is None:
                ok = False
                break
            rest = rest[len(m):]
            k += 1
        if not ok or rest:
            chars = ''.join(v for _, v in content[ci:ci + max(k + 1, 1)])
            return f'token {toks[ti]!r} vs chars {chars!r} (cands of {content[ci + k][1] if ci + k < len(content) else ""}: {sorted(lc.char_candidates(content[ci + k][1])) if ci + k < len(content) and content[ci + k][0]=="c" else ""})'
        ci += k
        ti += 1
    return 'tokens ended' if ci < len(content) else 'ok?'


if __name__ == '__main__':
    for book in (1, 2, 3):
        for les in range(1, 11):
            a = e.align_dialogue(book, les)
            toks = a['tokens']
            pos = 0
            for r in a['items']:
                if 'align_failed' in r['flags']:
                    print(book, les, r['n'], r['hanzi'][:20], '=>', first_mismatch(r['hanzi'], toks, pos))
                    break
                if 'tok1' in r:
                    pos = r['tok1']
