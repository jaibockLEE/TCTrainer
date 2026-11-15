"""Speech synthesis worker for guides/lib/tts.mjs. Usage: python synth.py <jobs.json>
jobs.json: {engine, modelDir, voice, speed, items: [{text, out}]}. Writes 16-bit mono WAV files. Prints one 'ok <out>' line per item."""
import json
import sys
import wave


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
        for it in job['items']:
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
