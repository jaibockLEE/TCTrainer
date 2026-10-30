"""Tone-level reconciliation of a printed pinyin token against the hanzi it covers (pypinyin, sandhi aware).

The pinyin itself is decoded exactly from the PDF glyph ids, so this check is about the BOOK: does each printed
syllable agree with a reading pypinyin knows for that character? Categories per syllable:
  ok       printed tone is a dictionary tone of the matching reading (or the context-resolved tone)
  sandhi   3->2 before a 3rd tone, bu->bu2 before 4th, yi->yi2/yi4, neutral-tone variant (book writes the spoken form)
  neutral  printed neutral tone where the dictionary has a full tone (normal in textbooks: dìdi, xǐhuan)
  diff     none of the above -> flagged for human review
"""
import re
import unicodedata

import pypinyin
from pypinyin import Style

MARKS = {'ā': ('a', 1), 'á': ('a', 2), 'ǎ': ('a', 3), 'à': ('a', 4), 'ē': ('e', 1), 'é': ('e', 2), 'ě': ('e', 3), 'è': ('e', 4),
         'ī': ('i', 1), 'í': ('i', 2), 'ǐ': ('i', 3), 'ì': ('i', 4), 'ō': ('o', 1), 'ó': ('o', 2), 'ǒ': ('o', 3), 'ò': ('o', 4),
         'ū': ('u', 1), 'ú': ('u', 2), 'ǔ': ('u', 3), 'ù': ('u', 4), 'ǖ': ('ü', 1), 'ǘ': ('ü', 2), 'ǚ': ('ü', 3), 'ǜ': ('ü', 4)}


def parse_syllable(s):
    """'xiǎo' -> ('xiao', 3); no mark -> tone 5 (neutral/unmarked)."""
    s = unicodedata.normalize('NFC', s.lower())
    base, tone = '', 5
    for ch in s:
        if ch in MARKS:
            b, tone = MARKS[ch]
            base += b
        elif ch.isalpha():
            base += ch
    return base.replace('v', 'ü'), tone


# Taiwan-standard readings the books use that pypinyin (mainland dictionary) does not list: (char, base) -> tones
TW_READINGS = {('期', 'qi'): {2}, ('和', 'han'): {4}, ('亞', 'ya'): {3}, ('息', 'xi'): {2}, ('喂', 'wei'): {2}, ('檔', 'dang'): {3},
               ('質', 'zhi'): {2}, ('噢', 'ou'): {4}, ('嗨', 'hai'): {4}, ('嗯', 'en'): {1, 2, 3, 4}, ('啊', 'a'): {1, 2, 4, 5},
               ('嘛', 'ma'): {5}, ('啦', 'la'): {5}, ('呀', 'ya'): {5}, ('哇', 'wa'): {1, 5}, ('唷', 'yo'): {1}}

_cache = {}


def char_readings(ch):
    """{toneless base: {tones}} for all heteronyms of a character."""
    if ch in _cache:
        return _cache[ch]
    out = {}
    for r in pypinyin.pinyin(ch, style=Style.TONE3, heteronym=True, neutral_tone_with_five=True, errors=lambda x: [x])[0]:
        m = re.fullmatch(r'([a-zü]+?)([1-5]?)', r.replace('v', 'ü'))
        if m:
            out.setdefault(m.group(1), set()).add(int(m.group(2) or 5))
    _cache[ch] = out
    return out


def sandhi_tones(hanzi):
    """Per-character tone according to pypinyin with tone sandhi + phrase context (None for non-hanzi)."""
    res = []
    for sandhi in (False, True):
        try:
            r = pypinyin.pinyin(hanzi, style=Style.TONE3, neutral_tone_with_five=True, tone_sandhi=sandhi, errors=lambda x: [None] * len(x))
        except TypeError:
            r = pypinyin.pinyin(hanzi, style=Style.TONE3, neutral_tone_with_five=True, errors=lambda x: [None] * len(x))
        res.append(r)
    return res


def check_syllable(ch, printed, ctx_tones):
    """-> (category, detail). ctx_tones: set of context tones for this char (from pypinyin with/without sandhi)."""
    base, tone = parse_syllable(printed)
    rd = char_readings(ch)
    cand_tones = set()
    for b, ts in rd.items():
        if b == base or b.replace('ü', 'u') == base.replace('ü', 'u'):
            cand_tones |= ts
    if tone in cand_tones or tone in ctx_tones:
        return 'ok', ''
    if tone in TW_READINGS.get((ch, base.replace('ü', 'u')), ()):
        return 'ok_tw', 'Taiwan-standard reading'
    if ch == '不' and tone == 2:
        return 'sandhi', 'bu2 before 4th tone'
    if ch == '一' and tone in (1, 2, 4):
        return 'sandhi', 'yi sandhi'
    if tone == 5:
        return 'neutral', f'printed neutral, dictionary {sorted(cand_tones)}'
    if tone == 2 and 3 in cand_tones:
        return 'sandhi', '3rd->2nd'
    if not cand_tones:
        return 'diff', f'no reading {base} for {ch}'
    return 'diff', f'printed tone {tone}, dictionary {sorted(cand_tones)}'


def split_token(token, chars, cands):
    """Split a printed token (letters only) into one syllable per char; cands(ch) -> toneless readings. None if impossible."""
    t = unicodedata.normalize('NFC', token)
    n = len(chars)

    def rec(i, pos):
        if i == n:
            return [] if pos >= len(t) else None
        for c in sorted(cands(chars[i]), key=len, reverse=True):
            seg = t[pos:pos + len(c)]
            if len(seg) == len(c) and parse_syllable(seg)[0].replace('ü', 'u') == c.replace('ü', 'u').replace('v', 'u'):
                r = rec(i + 1, pos + len(c))
                if r is not None:
                    return [seg] + r
        return None
    return rec(0, 0)
