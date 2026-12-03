"""Convert .work/lessonmode/books123/b<B>-l<NN>.json into the text part of the lesson-draft.py output schema (schema 1)
so the integration step can diff/merge it with what lesson-draft.py produces for Books 4-5.

Writes .work/lessonmode/books123/draft/<book>-<lesson>.json. NOT written to app/public. english fields are empty (the
books have no dialogue translations; same as Book 4: AI-drafted via lesson-overrides 'english').
"""
import glob
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import extract_books123 as e  # noqa: E402

lc = e.lc
NAMES = {  # zh as printed in the Read-aloud page -> (pinyin, english)
    '王明文': ('Wáng Míngwén', 'Wang Mingwen'), '明文': ('Míngwén', 'Mingwen'), 'Gloria': ('Gloria', 'Gloria'),
    '王家文': ('Wáng Jiāwén', 'Wang Jiawen'), '家文': ('Jiāwén', 'Jiawen'), 'Lisa': ('Lisa', 'Lisa'),
    '高莉亞': ('Gāo Lìyǎ', 'Gloria Gao'), '麗莎': ('Lìshā', 'Lisa'), '服務員': ('Fúwùyuán', 'Waiter'), '收銀員': ('Shōuyínyuán', 'Cashier'),
    '何希': ('Héxī', 'Hexi'), '凱文': ('Kǎiwén', 'Kevin'), '醫生': ('Yīshēng', 'Doctor'), '林老師': ('Lín lǎoshī', 'Teacher Lin'),
    '杜翔': ('Dù Xiáng', 'Du Xiang'), '張家安': ('Zhāng Jiā’ān', 'Zhang Jiaan'),
}


def convert(d):
    spk = {}
    for s in d['speakers']:
        py, en = NAMES.get(s['name_printed'], (None, None))
        spk[s['key']] = {'name': {'zh': s['name_printed'], 'pinyin': py or '', 'en': en or s['name_printed']}, 'side': 'left' if s['key'] in 'AC' else 'right',
                         '_needs_review': py is None}
    if d['structure'] == 'essay':
        spk['A'] = {'name': {'zh': '旁白', 'pinyin': 'Pángbái', 'en': 'Narrator'}, 'side': 'left'}
    if any(l['kind'] == 'direction' for l in d['dialogue']):
        spk['N'] = {'name': {'zh': '旁白', 'pinyin': 'Pángbái', 'en': 'Narrator'}, 'side': 'left'}
    lines = []
    for l in d['dialogue']:
        if l['kind'] == 'direction':
            lines.append({'id': l['id'], 'speaker': 'N', 'hanzi': l['hanzi'], 'pinyin': '', 'english': l.get('english') or '', 'practice': False,
                          '_pinyin_missing': True, '_confidence': l['confidence']})
            continue
        o = {'id': l['id'], 'speaker': l['speaker'] or 'A', 'hanzi': l['hanzi'], 'pinyin': l['pinyin'], 'english': ''}
        if l.get('segs'):
            o['segs'] = l['segs']
        else:
            o['practice'] = False
        o['_confidence'] = l['confidence']
        if l['flags']:
            o['_flags'] = l['flags']
        lines.append(o)
    return {
        'schema': 1, 'id': d['id'], 'book': d['book'], 'lesson': d['lesson'],
        'title': {'zh': d['title']['zh'], 'pinyin': '', 'en': d['title']['en']},
        'intro': [{'kind': 'text', 'title': 'In this lesson you will learn to', 'body': d['objectives']}] if d['objectives'] else [],
        'dialogues': [{'id': 'd1', 'speakers': spk, 'lines': lines}], 'grammar': [],
        'generate': {'speakLines': 6, 'maxExercises': 36},
        '_note': 'text part only: english empty, title.pinyin empty, grammar not structured (see grammar_lines in the source JSON), essay lines need regroup()',
    }


if __name__ == '__main__':
    out = os.path.join(e.OUT, 'draft')
    os.makedirs(out, exist_ok=True)
    for f in sorted(glob.glob(os.path.join(e.OUT, 'b?-l??.json'))):
        with open(f, encoding='utf8') as fh:
            d = json.load(fh)
        lc.save_json(os.path.join(out, f'{d["book"]}-{d["lesson"]}.json'), convert(d))
    print('wrote', len(glob.glob(os.path.join(out, '*.json'))), 'files to', out)
