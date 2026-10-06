"""Generates Taiwan-accent audio for every word with edge-tts (no account needed).

    pip install edge-tts
    npm run audio:edge              (skip words that already have audio)
    npm run audio:edge -- --force   (regenerate every file)
    npm run audio:edge -- --voice zh-TW-YunJheNeural
    npm run audio:edge -- --voice zh-TW-HsiaoYuNeural --out tools/voices/zh-TW-HsiaoYuNeural
                                    (extra voices for tuning the tone checker; see tools/tune.ts)
    npm run audio:edge -- --third-tone   (re-make every word that ends in a third tone)

A word-final third tone is reshaped into the full dip-and-rise (214) with
scripts/tone3.py (needs: pip install praat-parselmouth lameenc). Use --no-dip
to keep the voice's own short low third tone.

edge-tts uses the voices behind Microsoft Edge's "Read aloud" feature. It is
not an official API and could stop working; the files it makes are kept, so
it only needs to work once. See AUDIO_SETUP.md.

Writes public/audio/<wordId>.mp3 and public/audio/manifest.json. Existing
files (including teacher recordings) are kept unless --force is given.
"""

import argparse
import asyncio
import json
import re
import sys
from pathlib import Path

try:
    import edge_tts
except ImportError:
    sys.exit("edge-tts is not installed. Run: pip install edge-tts")

try:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from tone3 import dip_final_third_tone, needs_dip
except ImportError:
    dip_final_third_tone = needs_dip = None

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "audio"
WORDS = json.loads((ROOT / "src" / "data" / "words.json").read_text(encoding="utf-8"))
OVERRIDES = json.loads((ROOT / "src" / "data" / "speech-overrides.json").read_text(encoding="utf-8"))
CJK = re.compile(r"[㐀-鿿]")


def speakable(word: dict) -> str:
    """Keep in sync with writtenForm() and speakableText() in src/lib/vocab.ts."""
    override = OVERRIDES.get(word["id"])
    if isinstance(override, dict) and override.get("say"):
        return override["say"]
    variants = [v.strip() for v in word["hanzi"].split("/")]
    form = next((v for v in variants if CJK.search(v)), variants[0])
    form = re.sub(r"（.*?）|\(.*?\)", "", form)
    return re.sub(r"[？?！!，,。]", "", form).strip()


async def synthesise(text: str, voice: str, rate: str, path: Path, attempts: int = 4) -> None:
    for attempt in range(1, attempts + 1):
        try:
            await edge_tts.Communicate(text, voice, rate=rate).save(str(path))
            if path.stat().st_size > 1000:
                return
            raise RuntimeError("empty audio")
        except Exception as error:  # network hiccups and throttling
            path.unlink(missing_ok=True)
            if attempt == attempts:
                raise
            print(f"  retrying ({error})")
            await asyncio.sleep(2 * attempt)


async def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--voice", default="zh-TW-HsiaoChenNeural")
    parser.add_argument("--rate", default="-10%", help="speaking speed, e.g. -10%% for slightly slower")
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--out", type=Path, default=OUT, help="folder to write to (default: public/audio)")
    parser.add_argument("--third-tone", action="store_true",
                        help="re-make words ending in a third tone (overwrites them, including any teacher recordings)")
    parser.add_argument("--no-dip", action="store_true", help="keep the voice's own third tone")
    args = parser.parse_args()
    dip = not args.no_dip
    if dip and dip_final_third_tone is None:
        sys.exit("Full third tones need: pip install praat-parselmouth lameenc  (or pass --no-dip)")
    out = args.out if args.out.is_absolute() else ROOT / args.out

    out.mkdir(parents=True, exist_ok=True)
    failed = []
    for word in (w for w in WORDS if not w.get("repeatOf")):
        path = out / f"{word['id']}.mp3"
        redo_third = args.third_tone and needs_dip is not None and needs_dip(word["pinyin"])
        if path.exists() and not args.force and not redo_third:
            continue
        text = speakable(word)
        try:
            await synthesise(text, args.voice, args.rate, path)
            dipped = dip and dip_final_third_tone(str(path), word["pinyin"], args.voice)
            notes = [f"spoken as {text}"] if text != word["hanzi"] else []
            if dipped:
                notes.append("full third tone")
            print(f"{word['id']} {word['hanzi']}" + (f"  ({', '.join(notes)})" if notes else ""))
        except Exception as error:
            failed.append(word["id"])
            print(f"{word['id']} {word['hanzi']}: FAILED ({error})")
        await asyncio.sleep(0.3)

    ids = sorted(p.stem for p in out.glob("*.mp3"))
    (out / "manifest.json").write_text(json.dumps(ids) + "\n", encoding="utf-8")
    print(f"{len(ids)} audio files listed in {out / 'manifest.json'}")
    if failed:
        sys.exit(f"{len(failed)} words failed; run again to retry them: {' '.join(failed)}")


if __name__ == "__main__":
    asyncio.run(main())
