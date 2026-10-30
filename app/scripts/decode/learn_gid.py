"""Learn glyph-id -> hanzi tables for the ZhuIn/PoIn dialogue fonts from lessons whose Text-page glyph count equals the
Read-aloud hanzi count (positional zip), per book; report conflicts (= Text vs Read-aloud differences or homophone swaps)."""
import collections, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import extract_books123 as e


def run():
    votes = collections.defaultdict(lambda: collections.defaultdict(collections.Counter))   # book -> gid -> char -> n
    ok_l, bad_l = [], []
    real_mismatch = []
    for b in (1, 2, 3):
        for l in range(1, 11):
            G, H, rows, a, dirs = e.g_vs_read(b, l)
            if len(G) != len(H):
                bad_l.append((b, l, len(G) - len(H)))
                continue
            ok_l.append((b, l))
            for u, c in zip(G, H):
                if u[0] == 'g':
                    votes[b][u[2]][c] += 1
                elif u[1] != c:
                    real_mismatch.append((b, l, u[1], c))
    return votes, ok_l, bad_l, real_mismatch


if __name__ == '__main__':
    votes, ok_l, bad_l, rm = run()
    print('equal-length lessons', len(ok_l), 'unequal', bad_l)
    print('real-char mismatches', rm)
    for b in votes:
        conf = {g: dict(v) for g, v in votes[b].items() if len(v) > 1}
        print('book', b, 'gids', len(votes[b]), 'conflicting', len(conf))
        for g, v in list(conf.items())[:40]: print('   ', g, v)
    # cross-book consistency
    allg = set().union(*[set(v) for v in votes.values()])
    cross = 0
    for g in allg:
        chars = set()
        for b in votes:
            if g in votes[b]: chars.add(votes[b][g].most_common(1)[0][0])
        if len(chars) > 1: cross += 1
    print('gids in >1 book', sum(1 for g in allg if sum(g in votes[b] for b in votes) > 1), 'cross-book disagreements', cross)


def gid_table():
    votes, *_ = run()
    t = {}
    for b in votes:
        for g, v in votes[b].items():
            t[g] = v.most_common(1)[0][0]
    return t


def mapped(G, t):
    return [u[1] if u[0] == 'c' else t.get(u[2], '?') for u in G]
