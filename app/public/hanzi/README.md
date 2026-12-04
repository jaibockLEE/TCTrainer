# Stroke data (public/hanzi)

One file per study character, `<char>.json`, in the Hanzi Writer format (`strokes`: SVG outline paths, `medians`: stroke
centre lines; 1024-unit box, y upwards from -124 to 900). The Writing exercise, the guided lessons' writing steps and the
Handwriting tool (`app/scripts/build-handwriting.mjs`) use them.

Sources, both under the **Arphic Public License** (`LICENSE-ARPHIC.txt` in this folder):

- **hanzi-writer-data** (https://github.com/chanind/hanzi-writer-data), derived from Make Me a Hanzi
  (https://github.com/skishore/makemeahanzi) and fonts by Arphic Technology: every file except those listed below.
  Copied by `app/scripts/build-vocab.mjs`.
- **AnimCJK** (https://github.com/parsimonhi/animCJK, Copyright 2016-2026 FM&SH), zh-Hant (Taiwan) set, file
  `graphicsZhHant.txt` at commit `5bcfadee2ecdea8f87bea22fef6985017b116191`, also derived from Make Me a Hanzi and the Arphic
  PL KaitiM fonts. AnimCJK licenses its "graphics" files and character SVGs under the Arphic Public License. Files:
  `嚐.json`, `溼.json`. Made by `app/scripts/vendor-animcjk-strokes.mjs`; the only change is the spacing of the path strings
  (`M115,586C96,594` becomes `M 115 586 C 96 594`).

Characters with no data in either source are listed in `app/src/data/noStrokes.ts`; variants are never substituted.
