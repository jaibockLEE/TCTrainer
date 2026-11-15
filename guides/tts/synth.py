"""Speech synthesis worker for guides/lib/tts.mjs. Usage: python synth.py <jobs.json>
jobs.json: {engine, modelDir, voice, speed, items: [{text, out}]}. Writes 16-bit mono WAV files. Prints one 'ok <out>' line per item."""
import json
import re
import sys
import wave

# Latin runs inside Chinese text (button names not translated yet, Email, iPhone): read with English phonemes.
LATIN = re.compile(r"[A-Za-z][A-Za-z0-9 .'’&+-]*[A-Za-z0-9]|[A-Za-z]")


def mandarin_phonemes(text, g2p, english):
    """Chinese through misaki's Mandarin G2P (tone-marked phonemes the zf_*/zm_* voices were trained on), Latin runs through
    the English phonemizer, joined in order."""
    out, i = [], 0
    for m in LATIN.finditer(text):
        if m.start() > i:
            out.append(g2p(text[i:m.start()])[0])
        out.append(english(m.group(0)))
        i = m.end()
    if i < len(text):
        out.append(g2p(text[i:])[0])
    return ' '.join(p.strip() for p in out if p and p.strip())


def main():
    job = json.load(open(sys.argv[1], encoding='utf-8'))
    engine, model_dir, voice, speed = job['engine'], job['modelDir'], job['voice'], float(job.get('speed', 1.0))
    if engine == 'kokoro':
        import soundfile as sf
        from kokoro_onnx import Kokoro
        k = Kokoro(model_dir + '/kokoro-v1.0.onnx', model_dir + '/voices-v1.0.bin')
        if voice not in k.get_voices():
            sys.exit('unknown Kokoro voice %r. Available: %s' % (voice, ', '.join(sorted(k.get_voices()))))
        # English voices pick their accent from the voice name; other languages say theirs (e.g. 'cmn' for Mandarin voices zf_*/zm_*).
        lang = job.get('lang') or ('en-gb' if voice.startswith('b') else 'en-us')
        # Mandarin: Kokoro's zf_*/zm_* voices were trained on misaki's Chinese phonemes (with tone marks); espeak's 'cmn'
        # output has no tones, so the text is turned into misaki phonemes first (misaki[zh], Apache-2.0).
        g2p = None
        if lang == 'cmn':
            from misaki import zh
            from kokoro_onnx.tokenizer import Tokenizer
            g2p = zh.ZHG2P()
            tok = Tokenizer()
            english = lambda t: tok.phonemize(t, lang='en-us')
        for it in job['items']:
            if g2p:
                samples, rate = k.create(mandarin_phonemes(it['text'], g2p, english), voice=voice, speed=speed, is_phonemes=True)
            else:
                samples, rate = k.create(it['text'], voice=voice, speed=speed, lang=lang)
            sf.write(it['out'], samples, rate, subtype='PCM_16')
            print('ok', it['out'], flush=True)
    elif engine == 'piper':
        from piper import PiperVoice, SynthesisConfig
        v = PiperVoice.load(model_dir + '/' + voice + '.onnx')
        cfg = SynthesisConfig(length_scale=1.0 / speed)
        for it in job['items']:
            with wave.open(it['out'], 'wb') as w:
                v.synthesize_wav(it['text'], w, syn_config=cfg)
            print('ok', it['out'], flush=True)
    else:
        sys.exit('unknown engine %r (kokoro or piper)' % engine)


main()
