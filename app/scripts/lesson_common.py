"""Shared helpers for lesson-draft.py and lesson-audio.py (WP-H content pipeline).

Run both scripts with the lesson-mode venv, which has pymupdf, pypinyin, numpy,
faster-whisper and av:  .work/lessonmode/venv/Scripts/python.exe app/scripts/<script>.py ...
"""
import json
import os
import re
import unicodedata

HERE = os.path.dirname(os.path.abspath(__file__))
APP = os.path.abspath(os.path.join(HERE, '..'))
ROOT = os.path.abspath(os.path.join(APP, '..'))          # TCTrainer/
WORK = os.path.join(ROOT, '.work', 'lessonmode')
PUBLIC_LESSONS = os.path.join(APP, 'public', 'lessons')
AUDIO_OUT = os.path.join(PUBLIC_LESSONS, 'audio')
OVERRIDES = os.path.join(HERE, 'lesson-overrides')
WORDS_JSON = os.path.join(APP, 'src', 'data', 'words.json')
FFMPEG = os.path.join(WORK, 'ffmpeg.exe')


def pdf_path(book):
    return os.path.join(ROOT, 'sources', 'books', f'Textbook{book}.pdf')


def audio_dir(book, lesson):
    return os.path.join(ROOT, 'sources', 'audio', f'Book{book}', f'第{lesson:02d}課', '課本')


def load_override(book, lesson):
    p = os.path.join(OVERRIDES, f'{book}-{lesson}.json')
    if os.path.exists(p):
        with open(p, encoding='utf8') as f:
            return json.load(f)
    return {}


def save_json(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf8') as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)
        f.write('\n')


# ---------------------------------------------------------------- text helpers
CJK = re.compile(r'[㐀-鿿豈-﫿]')
TONED = re.compile(r'[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]')
PUNCT_ZH = set('，。？！、：；「」『』（）…—─～《》“”‘’,.?!:;()"\'')


def is_cjk(ch):
    return bool(CJK.match(ch))


def strip_tones(s):
    """Lower-case, drop tone marks (keeps ü), drop everything that is not a letter or digit."""
    s = unicodedata.normalize('NFD', s.lower())
    s = ''.join(c for c in s if c not in '̀́̄̌')
    s = unicodedata.normalize('NFC', s)
    return re.sub(r'[^a-zü0-9]', '', s)


_pp = None


def _pypinyin():
    global _pp
    if _pp is None:
        import pypinyin
        _pp = pypinyin
    return _pp


_cand_cache = {}


def char_candidates(ch):
    """Toneless pinyin readings of a hanzi (all heteronyms), as a set of strings."""
    if ch in _cand_cache:
        return _cand_cache[ch]
    pp = _pypinyin()
    res = set()
    for r in pp.pinyin(ch, style=pp.Style.NORMAL, heteronym=True, errors=lambda x: [x])[0]:
        r = strip_tones(r).replace('v', 'ü')
        if r:
            res.add(r)
            if 'ü' in r:
                res.add(r.replace('ü', 'u'))
                res.add(r.replace('ü', 'v'))
    # book spellings pypinyin may not list
    extra = {'的': ['de', 'di', 'dí'], '了': ['le', 'liao'], '啊': ['a', 'ya', 'wa', 'na', 'nga'], '呢': ['ne', 'ni'],
             '嗎': ['ma'], '吧': ['ba'], '得': ['de', 'dei'], '著': ['zhe', 'zhao', 'zhuo'], '地': ['de', 'di'],
             '兒': ['er', 'r'], '哈': ['ha', 'ka'], '咦': ['yi'], '哇': ['wa'], '嗯': ['en', 'n', 'ng'], '喔': ['o', 'wo'],
             '誒': ['ei', 'e'],
             '和': ['han', 'he', 'huo', 'hu'], '什': ['she', 'shen', 'shi'], '這': ['zhe', 'zhei'], '那': ['na', 'nei'],
             '哪': ['na', 'nei'], '誰': ['shei', 'shui'], '裡': ['li'], '麼': ['me', 'ma'], '們': ['men'], '不': ['bu'],
             '一': ['yi'], '給': ['gei', 'ji'], '說': ['shuo', 'shui'], '喔': ['o', 'wo'],
             '微': ['wei'], '垃': ['le', 'la'], '圾': ['se', 'ji'], '剛': ['gang'],
             '沒': ['mo', 'mei'], '姊': ['jie'], '妳': ['ni'], '暫': ['zhan', 'zan'], '期': ['qi'], '她': ['ta'], '祂': ['ta'], '牠': ['ta'], '它': ['ta']}
    for k in extra.get(ch, []):
        res.add(strip_tones(k))
    _cand_cache[ch] = res
    return res


def hanzi_elements(s):
    """Split a hanzi string into ('c', char) / ('a', ascii-run) / ('p', punctuation) elements."""
    out, i = [], 0
    while i < len(s):
        ch = s[i]
        if is_cjk(ch):
            out.append(('c', ch)); i += 1
        elif ch.isascii() and ch.isalnum():
            j = i
            while j < len(s) and ((s[j].isascii() and s[j].isalnum()) or (s[j] == '.' and s[j - 1].isdigit() and j + 1 < len(s) and s[j + 1].isdigit())):
                j += 1
            out.append(('a', s[i:j])); i = j
        else:
            out.append(('p', ch)); i += 1
    return out


def norm_hanzi(s):
    """Remove all whitespace (incl. full-width) so segs can join exactly to hanzi."""
    return re.sub(r'[\s　]+', '', s)


def pinyin_tokens(text):
    """Pinyin string -> list of word tokens (punctuation kept on the token as printed)."""
    text = text.replace(' ', ' ')
    toks = []
    text = re.sub(r'([!?])(?=[A-Za-zÀ-ɏ])', r'\1 ', text)
    for t in text.split():
        if re.fullmatch(r'[,.;:!?，。、…\'’”“"-]+', t) and toks:
            toks[-1] += t
        else:
            toks.append(t)
    return toks


def token_core(t):
    """Letters of a token as lower-case toneless text (digits kept)."""
    return strip_tones(t)


def align_line(elems, tokens, start):
    """Align hanzi content elements to consecutive pinyin tokens beginning at tokens[start].

    elems: list of hanzi_elements() entries for one line. Returns (groups, next_token) where
    groups is a list of (first_content_index, count, token_index) or None if no exact alignment.
    Content elements are the 'c' and 'a' entries; punctuation is ignored.
    """
    content = [e for e in elems if e[0] in 'ca']
    n = len(content)
    sys_limit = 5000
    memo = {}

    def match_token(ci, ti):
        """All k such that content[ci:ci+k] spells tokens[ti]; returns list of k."""
        tok = token_core(tokens[ti])
        ks = []

        def rec(c, rest, k):
            if rest == '':
                ks.append(k)
                # may continue? a token ending exactly here is final
                return
            if c >= n:
                return
            kind, val = content[c]
            if kind == 'a':
                low = strip_tones(val) or val.lower()
                if rest.startswith(low):
                    rec(c + 1, rest[len(low):], k + 1)
                return
            for cand in char_candidates(val):
                if rest.startswith(cand):
                    rec(c + 1, rest[len(cand):], k + 1)
        rec(ci, tok, 0)
        return sorted(set(ks))

    def solve(ci, ti):
        if ci == n:
            return []
        if ti >= len(tokens):
            return None
        key = (ci, ti)
        if key in memo:
            return memo[key]
        res = None
        for k in match_token(ci, ti):
            if k == 0:
                continue
            sub = solve(ci + k, ti + 1)
            if sub is not None:
                res = [(ci, k, ti)] + sub
                break
        memo[key] = res
        return res

    # tokens that carry no letters at all (stray punctuation) are skipped at the start
    ti0 = start
    while ti0 < len(tokens) and not token_core(tokens[ti0]):
        ti0 += 1
    r = solve(0, ti0)
    if r is None:
        return None, start
    return r, (r[-1][2] + 1 if r else ti0)


def build_segs(hanzi, tokens, groups, capital_ok):
    """Create Seg dicts (h, p) from an alignment. capital_ok(h) -> keep capital for sentence-initial token."""
    elems = hanzi_elements(hanzi)
    content_idx = [i for i, e in enumerate(elems) if e[0] in 'ca']
    seg_of = {}
    for gi, (ci, k, ti) in enumerate(groups):
        for c in range(ci, ci + k):
            seg_of[content_idx[c]] = gi
    segs, cur, cur_g = [], None, None
    at_sentence_start = True
    ok = True
    for i, (kind, val) in enumerate(elems):
        if kind == 'p':
            if cur is not None:
                # punctuation inside a pinyin word: cannot keep the word together
                if i + 1 < len(elems) and seg_of.get(i + 1) == cur_g:
                    ok = False
                segs.append(cur); cur, cur_g = None, None
            segs.append({'h': val, 'p': ''})
            if val in '。？！.?!' or val in '：':
                at_sentence_start = True
            continue
        g = seg_of[i]
        if cur is None or g != cur_g:
            if cur is not None:
                segs.append(cur)
            tok = tokens[groups[g][2]]
            p = re.sub(r'^[\'’“”"‘「(]+|[,.;:!?，。、…\'’“”"‘」)]+$', '', tok)
            p = p.replace("'", '’') if False else p
            cur = {'h': val, 'p': p, '_first': at_sentence_start}
            cur_g = g
        else:
            cur['h'] += val
        at_sentence_start = False
    if cur is not None:
        segs.append(cur)
    for s in segs:
        first = s.pop('_first', False)
        if first and s['p'] and s['p'][0].isupper() and not capital_ok(s['h']):
            s['p'] = s['p'][0].lower() + s['p'][1:]
    return segs, ok


# ---------------------------------------------------------------- vocabulary
def load_words():
    with open(WORDS_JSON, encoding='utf8') as f:
        return json.load(f)


def hanzi_variants(h):
    """words.json hanzi may be 'A / B' or contain （optional）; return plain variants."""
    out = set()
    for part in re.split(r'\s*/\s*', h):
        part = part.strip()
        if not part:
            continue
        out.add(re.sub(r'[（(][^）)]*[）)]', '', part))      # without optional
        out.add(re.sub(r'[（()）]', '', part))                # with optional text
        m = re.match(r'^(.*?)[（(]([^）)]*)[）)]$', part)
        if m:
            out.add(m.group(2))
    return {v for v in out if v and all(is_cjk(c) for c in v)}


class VocabIndex:
    """hanzi -> wordId, preferring this lesson, then the nearest earlier (book, lesson)."""

    def __init__(self, words, book, lesson):
        self.map = {}
        cand = [w for w in words if (w['book'], w['lesson']) <= (book, lesson)]
        cand.sort(key=lambda w: ((w['book'], w['lesson']) == (book, lesson), w['book'], w['lesson'], -w['order']))
        for w in cand:  # later entries (closer to the lesson) overwrite earlier ones
            for v in hanzi_variants(w['hanzi']):
                self.map[v] = w['id']
        self.maxlen = max((len(k) for k in self.map), default=1)

    def apply(self, segs):
        """Merge adjacent segs that spell a known word (up to 3 segs) and set wordId."""
        out, i = [], 0
        while i < len(segs):
            s = segs[i]
            if s['p'] == '':
                out.append(s); i += 1; continue
            done = False
            for width in (3, 2):
                grp = segs[i:i + width]
                if len(grp) == width and all(g['p'] != '' for g in grp):
                    h = ''.join(g['h'] for g in grp)
                    if h in self.map and len(h) <= self.maxlen:
                        out.append({'h': h, 'p': ''.join(g['p'] for g in grp), 'wordId': self.map[h]})
                        i += width; done = True
                        break
            if done:
                continue
            if s['h'] in self.map and any(is_cjk(c) for c in s['h']):
                s = dict(s, wordId=self.map[s['h']])
            out.append(s); i += 1
        return out


# ---------------------------------------------------------------- misc
def guess_pinyin(hanzi, vocab=None):
    """pypinyin fallback (used only for narrator stage directions and titles; flagged in reports)."""
    pp = _pypinyin()
    parts = []
    for item in pp.pinyin(hanzi, style=pp.Style.TONE, errors=lambda x: [x]):
        parts.append(item[0])
    s = ' '.join(parts)
    s = re.sub(r'\s+([，。？！、：；）」])', r'\1', s)
    return s
