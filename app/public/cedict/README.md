# Dictionary for the Camera tool (CC-CEDICT, adapted)

`cedict-<date>.txt` is an adaptation of **CC-CEDICT** (https://cc-cedict.org/wiki/), the community-maintained
Chinese-English dictionary published by MDBG, based on CEDICT by Paul Andrew Denisowski.

- Licence: **Creative Commons Attribution-ShareAlike 4.0 International** (https://creativecommons.org/licenses/by-sa/4.0/).
  The adapted file is shared under the same licence. Its header keeps CC-CEDICT's original notice.
- Changes made (by `app/scripts/build-cedict.mjs`): simplified headwords removed; entries whose traditional form has no
  Chinese character removed; at most 4 senses kept per reading; readings that are only "variant of" or "used in" notes
  removed when the word has other readings; tone-number pinyin kept as is (converted to tone marks when shown).
- The app shows this attribution in Settings -> Help and about -> About -> Credits and licences. The licence covers this data file only, not the TC Trainer code
  that reads it.

To update: `node app/scripts/build-cedict.mjs`, then set `CEDICT_FILE` in `app/src/lib/ocr/cedict.ts` and delete the old file.
