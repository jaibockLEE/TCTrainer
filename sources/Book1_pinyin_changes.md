# Book1.csv pinyin review

Source: `Book1.csv` (223 vocabulary rows, original left unchanged). Output: `Book1_corrected.csv` (same columns, same row order, UTF-8 with BOM, 223 rows; it was checked by re-parsing, and every column except Pinyin is identical to the original).

Standard used: Taiwan Guoyu readings (MOE 國語辭典) and the conventions of *A Course in Contemporary Chinese* (當代中文課程) Book 1. Those conventions are: words written joined, neutral tones unmarked, proper nouns capitalized, and base tones written without sandhi.

## Summary

- **46 pronunciation corrections**: wrong syllable, wrong tone, or a neutral tone written as a full tone (table A).
- **23 convention fixes**: capitalization, apostrophes, punctuation, phrase spacing (table B).
- **76 rows only had syllables joined into one word**, e.g. `lǎo shī` became `lǎoshī` (table C).
- **78 rows had only leading/trailing whitespace trimmed.** Every row in the original had stray spaces, and slash-separated variants had doubled spaces.
- The original pinyin looks machine-generated: each character got its default reading, syllable by syllable, which gave errors like 了 liǎo, 嗎 má, 銀行 yínxíng, 音樂 yīnlè, 都 dū and 還 huán.

**Tone sandhi convention:** the original writes base tones for 一 and 不 (yī, bù) and never marks third-tone sandhi. The corrected file keeps that convention (`bù kèqì`, `yīqǐ`, `yǒu yīdiǎn`). Note that the printed ACCC textbook itself marks the changed tones for 一 and 不 (`bú kèqì`, `yìqǐ`, `yǒu yìdiǎn`). Ask the teacher which style is wanted.

## A. Pronunciation corrections

| Lesson_Order | Order | Characters | Old pinyin | New pinyin | Reason | Confidence |
|---|---|---|---|---|---|---|
| 1_7 | 7 | 什麼 | `shén me` | `shénme` | 麼 is neutral (me), not a toned syllable; joined as one word | high |
| 1_8 | 8 | 名字 | `míng zì` | `míngzi` | 字 in 名字 is neutral in Taiwan MOE dictionary and ACCC (míngzi) | medium |
| 2_4 | 4 | 弟弟 | `dì dì` | `dìdi` | Neutral-tone suffix/particle/reduplicated syllable written with a full tone; standard (Taiwan MOE dictionary and ACCC) is neutral | high |
| 2_5 | 5 | 你 / 妳 | `nǐ  /  妳` | `nǐ / nǐ` | Second variant pinyin was the character 妳 instead of the pinyin nǐ | high |
| 2_6 | 6 | 嗎 | `má` | `ma` | Question particle 嗎 is neutral ma; má is a different reading (嗎啡) | high |
| 2_8 | 8 | 姊姊 / 姐姐 | `zǐ zǐ  /  jiě jiě` | `jiějie / jiějie` | 姊 is read jiě in Taiwan (MOE), not zǐ; second syllable neutral | high |
| 2_10 | 10 | 哥哥 | `gē gē` | `gēge` | Neutral-tone suffix/particle/reduplicated syllable written with a full tone; standard (Taiwan MOE dictionary and ACCC) is neutral | high |
| 2_12 | 12 | 只 | `zhī` | `zhǐ` | 只 "only" is zhǐ (3rd tone); zhī is the measure-word reading (隻) | high |
| 2_13 | 13 | 兄弟姊（姐）妹 | `xiōng dì zǐ （ jiě ） mèi` | `xiōngdì jiěmèi` | 姊 read jiě, not zǐ (姊/姐 variants share one reading, so the parenthetical is dropped); joined by word | high |
| 2_14 | 14 | 妹妹 | `mèi mèi` | `mèimei` | Neutral-tone suffix/particle/reduplicated syllable written with a full tone; standard (Taiwan MOE dictionary and ACCC) is neutral | high |
| 3_6 | 6 | 哪裡（哪兒） | `nǎ lǐ （ nǎ ér ）` | `nǎlǐ (nǎr)` | 哪兒 is the erhua syllable nǎr, not nǎ ér; full-width parentheses replaced | high |
| 3_8 | 8 | 銀行 | `yín xíng` | `yínháng` | 行 in 銀行 is háng, not xíng | high |
| 3_12 | 12 | 孩子 | `hái zǐ` | `háizi` | 子 suffix is neutral zi, not zǐ | high |
| 3_13 | 13 | 兒子 | `ér zǐ` | `érzi` | 子 suffix is neutral zi, not zǐ | high |
| 3_16 | 16 | 都 | `dū` | `dōu` | 都 "all/both" is dōu; dū is the "capital city" reading | high |
| 3_18 | 18 | 畢業了 | `bì yè liǎo` | `bìyè le` | 了 aspect particle is neutral le, not liǎo | high |
| 3_19 | 19 | 結婚了 | `jié hūn liǎo` | `jiéhūn le` | 了 aspect particle is neutral le, not liǎo | high |
| 3_20 | 20 | 他們 / 她們 | `tā mén  /  tā mén` | `tāmen / tāmen` | 們 suffix is neutral men | high |
| 4_1 | 1 | 爸爸 | `bà bà` | `bàba` | Neutral-tone suffix/particle/reduplicated syllable written with a full tone; standard (Taiwan MOE dictionary and ACCC) is neutral | high |
| 4_2 | 2 | 媽媽 | `mā mā` | `māma` | Neutral-tone suffix/particle/reduplicated syllable written with a full tone; standard (Taiwan MOE dictionary and ACCC) is neutral | high |
| 4_7 | 7 | 累 | `léi` | `lèi` | 累 "tired" is lèi; léi is a different reading (累贅) | high |
| 4_9 | 9 | 小孩子 | `xiǎo hái zǐ` | `xiǎoháizi` | 子 suffix is neutral zi, not zǐ | high |
| 4_11 | 11 | 教 | `jiào` | `jiāo` | 教 as the verb "to teach" is jiāo (jiào is the noun reading, e.g. 教室) | high |
| 4_13 | 13 | 教書 | `jiào shū` | `jiāoshū` | 教 in 教書 is jiāo, not jiào | high |
| 5_3 | 3 | 認識 | `rèn shí` | `rènshì` | 識 is shì in Taiwan standard (MOE; ACCC rènshì); shí is wrong in both standards here (Mainland: rènshi) | high |
| 5_4 | 4 | 高興 | `gāo xīng` | `gāoxìng` | 興 in 高興 is xìng, not xīng | high |
| 5_9 | 9 | 放假 | `fàng jiǎ` | `fàngjià` | 假 "vacation" is jià; jiǎ means "fake" | high |
| 5_21 | 21 | 誰 | `shuí` | `shéi` | Taiwan MOE standard reading of 誰 is shéi (shuí is a listed variant); ACCC uses shéi | medium |
| 6_7 | 7 | 音樂 | `yīn lè` | `yīnyuè` | 樂 in 音樂 "music" is yuè, not lè | high |
| 6_10 | 10 | 還 | `huán` | `hái` | 還 "also/still" is hái; huán means "to return (something)" | high |
| 6_20 | 20 | 太太 | `tài tài` | `tàitai` | Neutral-tone suffix/particle/reduplicated syllable written with a full tone; standard (Taiwan MOE dictionary and ACCC) is neutral | high |
| 7_15 | 15 | 謝謝 | `xiè xiè` | `xièxie` | Neutral-tone suffix/particle/reduplicated syllable written with a full tone; standard (Taiwan MOE dictionary and ACCC) is neutral | high |
| 7_17 | 17 | O / 零 | `O /  líng` | `líng / líng` | "O" is the letter used for zero in phone numbers, read líng; pinyin column held the literal letter O | medium |
| 7_26 | 26 | 什麼時候 | `shén me shí hòu` | `shénme shíhòu` | 麼 is neutral (me); joined by word | high |
| 7_28 | 28 | 幾號 | `jī hào` | `jǐ hào` | 幾 "how many / which number" is jǐ; jī is a different reading (茶几, 幾乎) | high |
| 7_31 | 31 | 台一銀行 | `tái yī yín xíng` | `Táiyī Yínháng` | 行 in 銀行 is háng, not xíng; proper noun capitalized | high |
| 8_19 | 19 | 是啊 | `shì ā` | `shì a` | Sentence-final 啊 is neutral a, not ā | high |
| 8_20 | 20 | 可以嗎 | `kě yǐ má` | `kěyǐ ma` | Question particle 嗎 is neutral ma, not má | high |
| 9_1 | 1 | 星期五 | `xīng qī wǔ` | `xīngqíwǔ` | 期 in 星期 is qí in Taiwan standard (MOE; ACCC xīngqí); Mainland reading is qī | high |
| 9_8 | 8 | 星期六 | `xīng qī liù` | `xīngqíliù` | 期 in 星期 is qí in Taiwan standard (MOE; ACCC xīngqí); Mainland reading is qī | high |
| 9_21 | 21 | 怎麼樣 | `zěn me yàng` | `zěnmeyàng` | 麼 is neutral (me); joined | high |
| 9_22 | 22 | 太好了 | `tài hǎo liǎo` | `tài hǎo le` | 了 is neutral le, not liǎo | high |
| 10_4 | 4 | 休息 | `xiū xī` | `xiūxí` | 息 in 休息 is xí in Taiwan standard (MOE ㄒㄧㄡ ㄒㄧˊ); xī is wrong in both standards (Mainland: xiūxi) | high |
| 10_9 | 9 | 吧 | `bā` | `ba` | Suggestion particle 吧 is neutral ba; bā is a different reading | high |
| 10_10 | 10 | 得 | `dé` | `de` | Complement marker 得 is neutral de; dé means "to obtain" | high |
| 10_11 | 11 | 覺得 | `jué dé` | `juéde` | 得 in 覺得 is neutral de, not dé | high |

## B. Convention fixes (capitalization, punctuation, apostrophe, phrase spacing)

| Lesson_Order | Order | Characters | Old pinyin | New pinyin | Reason | Confidence |
|---|---|---|---|---|---|---|
| 1_5 | 5 | 王 | `wáng` | `Wáng` | Surname: proper noun capitalized | medium |
| 1_12 | 12 | 貴姓？ | `guì xìng ？` | `guìxìng?` | Joined; full-width ？ in pinyin replaced with ASCII ? | high |
| 1_13 | 13 | 哪國人？ | `nǎ guó rén ？` | `nǎ guó rén?` | Full-width ？ replaced with ASCII ? (phrase left spaced, as in ACCC) | high |
| 1_14 | 14 | 美國人 | `měi guó rén` | `Měiguórén` | Proper noun capitalized; joined | high |
| 1_15 | 15 | 您呢？ | `nín ne ？` | `nín ne?` | Full-width ？ replaced with ASCII ? | high |
| 1_16 | 16 | 臺灣人 | `tái wān rén` | `Táiwānrén` | Proper noun capitalized; joined | high |
| 1_17 | 17 | 王明文 | `wáng míng wén` | `Wáng Míngwén` | Personal name: surname and given name capitalized, given name joined | high |
| 1_18 | 18 | 美國 | `měi guó` | `Měiguó` | Proper noun capitalized; joined | high |
| 1_19 | 19 | 臺灣 / 台灣 | `tái wān  /  tái wān` | `Táiwān / Táiwān` | Proper noun capitalized; joined | high |
| 1_21 | 21 | 張 | `zhāng` | `Zhāng` | Surname: proper noun capitalized | medium |
| 3_14 | 14 | 女兒 | `nǚ ér` | `nǚ'ér` | Apostrophe required before a syllable starting with e; joined | high |
| 3_22 | 22 | 法國 | `fǎ guó` | `Fǎguó` | Proper noun capitalized; joined | high |
| 4_12 | 12 | 法文 | `fǎ wén` | `Fǎwén` | Proper noun capitalized; joined | high |
| 4_14 | 14 | 李 | `lǐ` | `Lǐ` | Surname: proper noun capitalized | medium |
| 5_18 | 18 | 迪士尼樂園 | `dí shì ní lè yuán` | `Díshìní Lèyuán` | Proper noun capitalized; joined by word | high |
| 5_19 | 19 | 臺北 / 台北 | `tái běi  /  tái běi` | `Táiběi / Táiběi` | Proper noun capitalized; joined | high |
| 5_20 | 20 | 加州 | `jiā zhōu` | `Jiāzhōu` | Proper noun capitalized; joined | high |
| 7_4 | 4 | 林 | `lín` | `Lín` | Surname: proper noun capitalized | medium |
| 7_27 | 27 | 打電話 | `dǎ diàn huà` | `dǎ diànhuà` | Verb-object phrase: verb written separately from object | high |
| 7_32 | 32 | 林美美 | `lín měi měi` | `Lín Měiměi` | Personal name capitalized; given name joined | high |
| 7_33 | 33 | 北電公司 | `běi diàn gōng sī` | `Běidiàn Gōngsī` | Proper noun capitalized; joined by word | high |
| 9_23 | 23 | 美味餐廳 | `měi wèi cān tīng` | `Měiwèi Cāntīng` | Proper noun capitalized; joined by word | high |
| 10_2 | 2 | 華語 | `huá yǔ` | `Huáyǔ` | Name of a language: capitalized; joined | high |

## C. Syllables joined only (no sound change)

| Lesson_Order | Characters | Old | New |
|---|---|---|---|
| 1_11 | 請問 | `qǐng wèn` | `qǐngwèn` |
| 3_3 | 學生 | `xué shēng` | `xuéshēng` |
| 3_4 | 大學 | `dà xué` | `dàxué` |
| 3_7 | 工作 | `gōng zuò` | `gōngzuò` |
| 3_9 | 先生 | `xiān shēng` | `xiānshēng` |
| 3_10 | 電腦 | `diàn nǎo` | `diànnǎo` |
| 3_11 | 公司 | `gōng sī` | `gōngsī` |
| 3_15 | 小孩 | `xiǎo hái` | `xiǎohái` |
| 3_17 | 小學 | `xiǎo xué` | `xiǎoxué` |
| 3_21 | 念書 | `niàn shū` | `niànshū` |
| 4_3 | 老師 | `lǎo shī` | `lǎoshī` |
| 4_6 | 每天 | `měi tiān` | `měitiān` |
| 4_8 | 喜歡 | `xǐ huān` | `xǐhuān` |
| 4_15 | 今天 | `jīn tiān` | `jīntiān` |
| 5_2 | 朋友 | `péng yǒu` | `péngyǒu` |
| 5_5 | 平常 | `píng cháng` | `píngcháng` |
| 5_7 | 現在 | `xiàn zài` | `xiànzài` |
| 5_8 | 學校 | `xué xiào` | `xuéxiào` |
| 5_12 | 歡迎 | `huān yíng` | `huānyíng` |
| 5_15 | 國家 | `guó jiā` | `guójiā` |
| 5_16 | 公園 | `gōng yuán` | `gōngyuán` |
| 5_17 | 好久不見 | `hǎo jiǔ bù jiàn` | `hǎojiǔ bù jiàn` |
| 5_22 | 父母 | `fù mǔ` | `fùmǔ` |
| 6_1 | 運動 | `yùn dòng` | `yùndòng` |
| 6_3 | 週末 | `zhōu mò` | `zhōumò` |
| 6_5 | 網球 | `wǎng qiú` | `wǎngqiú` |
| 6_9 | 可是 | `kě shì` | `kěshì` |
| 6_12 | 電視 | `diàn shì` | `diànshì` |
| 6_13 | 晚上 | `wǎn shàng` | `wǎnshàng` |
| 6_14 | 常常 | `cháng cháng` | `chángcháng` |
| 6_16 | 跑步 | `pǎo bù` | `pǎobù` |
| 6_17 | 唱歌 | `chàng gē` | `chànggē` |
| 6_18 | 跳舞 | `tiào wǔ` | `tiàowǔ` |
| 6_19 | 上午 | `shàng wǔ` | `shàngwǔ` |
| 7_5 | 小姐 | `xiǎo jiě` | `xiǎojiě` |
| 7_6 | 辦公室 | `bàn gōng shì` | `bàngōngshì` |
| 7_7 | 回來 | `huí lái` | `huílái` |
| 7_8 | 下午 | `xià wǔ` | `xiàwǔ` |
| 7_9 | 麻煩 | `má fán` | `máfán` |
| 7_10 | 以後 | `yǐ hòu` | `yǐhòu` |
| 7_12 | 電話 | `diàn huà` | `diànhuà` |
| 7_13 | 手機 | `shǒu jī` | `shǒujī` |
| 7_14 | 號碼 | `hào mǎ` | `hàomǎ` |
| 7_16 | 再見 | `zài jiàn` | `zàijiàn` |
| 7_30 | 不客氣 | `bù kè qì` | `bù kèqì` |
| 8_2 | 生日 | `shēng rì` | `shēngrì` |
| 8_3 | 快樂 | `kuài lè` | `kuàilè` |
| 8_4 | 大哥 | `dà gē` | `dàgē` |
| 8_5 | 明天 | `míng tiān` | `míngtiān` |
| 8_11 | 禮物 | `lǐ wù` | `lǐwù` |
| 8_13 | 運動鞋 | `yùn dòng xié` | `yùndòngxié` |
| 8_18 | 大餐 | `dà cān` | `dàcān` |
| 8_22 | 沒問題 | `méi wèn tí` | `méi wèntí` |
| 8_23 | 今年 | `jīn nián` | `jīnnián` |
| 9_2 | 時間 | `shí jiān` | `shíjiān` |
| 9_3 | 同事 | `tóng shì` | `tóngshì` |
| 9_5 | 餐廳 | `cān tīng` | `cāntīng` |
| 9_7 | 一起 | `yī qǐ` | `yīqǐ` |
| 9_10 | 下課 | `xià kè` | `xiàkè` |
| 9_16 | 牛肉麵 | `niú ròu miàn` | `niúròumiàn` |
| 9_18 | 好吃 | `hǎo chī` | `hǎochī` |
| 9_19 | 吃飯 | `chī fàn` | `chīfàn` |
| 9_20 | 不行 | `bù xíng` | `bùxíng` |
| 9_25 | 晚飯 | `wǎn fàn` | `wǎnfàn` |
| 10_5 | 一下 | `yī xià` | `yīxià` |
| 10_8 | 咖啡 | `kā fēi` | `kāfēi` |
| 10_12 | 自己 | `zì jǐ` | `zìjǐ` |
| 10_13 | 不錯 | `bù cuò` | `bùcuò` |
| 10_15 | 多少 | `duō shǎo` | `duōshǎo` |
| 10_16 | 差不多 | `chà bù duō` | `chàbùduō` |
| 10_18 | 練習 | `liàn xí` | `liànxí` |
| 10_19 | 說話 | `shuō huà` | `shuōhuà` |
| 10_20 | 寫字 | `xiě zì` | `xiězì` |
| 10_21 | 有一點 | `yǒu yī diǎn` | `yǒu yīdiǎn` |
| 10_22 | 聊天 | `liáo tiān` | `liáotiān` |
| 10_23 | 做飯 | `zuò fàn` | `zuòfàn` |

## Uncertain / style choices, not changed (review with teacher)

- **和 (3_23) `hé`**: Taiwan speech and some Taiwan textbooks use **hàn** for the conjunction 和. The MOE dictionary lists hàn as a variant reading. Kept `hé`. Change it if your teacher or textbook uses hàn.
- **喂 (7_3) `wèi`**: MOE gives wèi, but on the phone "hello" is usually said **wéi**, and many textbooks write wéi. Kept `wèi`.
- **噢 (8_8) `ō`**: interjection readings vary (ō / ò / òu). Kept.
- **Taiwan full-tone readings kept, not neutralized**: 先生 xiānshēng, 學生 xuéshēng, 喜歡 xǐhuān, 朋友 péngyǒu, 晚上 wǎnshàng, 麻煩 máfán, 時候 shíhòu, 多少 duōshǎo, 小姐 xiǎojiě, 哪裡 nǎlǐ. These are the Taiwan pronunciations; Mainland sources write them with neutral tones (xiānsheng, xǐhuan, péngyou…). This is a style choice, not an error.
- **名字 (1_8)** changed to `míngzi` (medium confidence): MOE and ACCC both use a neutral 字. Revert to `míngzì` if your teacher prefers it.
- **誰 (5_21)** changed to `shéi` (medium): shuí is a valid variant reading. Revert if your teacher prefers shuí.
- **Surnames 王 / 張 / 李 / 林 (single-character rows)**: capitalized because they are listed as surnames (medium). If the app compares answers case-sensitively, check that this still works.
- **O / 零 (7_17)**: the Characters column holds the Latin letter "O" (U+004F), which Taiwan uses for zero in phone numbers, read líng. The pinyin is now `líng / líng`. You could instead use the character 〇 (U+3007).
- **哪國人？ (1_13)**: left as the spaced phrase `nǎ guó rén?`, the way ACCC writes it. Some sources join it as `nǎguórén`.
- **Question marks in pinyin** (1_12, 1_13, 1_15): changed from full-width ？ to ASCII ?. If flashcard answers should not contain punctuation, remove them entirely.
- **一下 / 一起 / 有一點 / 不客氣 / 不錯 / 差不多 / 好久不見 / 好不好 / 不行**: written with base tones (see the tone sandhi convention above).

## Other data-quality notes (not changed)

- **Missing Order numbers**: Lesson 6 has no Order 8 (it skips from 6_7 to 6_9), and Lesson 8 has no Order 14 (it skips from 8_13 to 8_15). These rows may have been dropped.
- **Repeated characters with different senses** (fine, just noting them): 要 (8_10 "to want; to need", 9_4 "to want to") and 家 (6_15 "house; home; family", 9_15 measure word).
- **Traditional characters**: no simplified characters were found. The rows mix 臺 and 台 (臺灣/台灣 and 臺北/台北 are given as variants, but 台一銀行 uses only 台), which is acceptable. 念書 is the standard Taiwan form (唸書 is also used).
- **English, possible issues** (left unchanged): 上午 "later morning" usually means "morning, a.m. (before noon)". 哪 "which; who": 哪 means "which", and "who" only applies in 哪位. 哪國人？ "...used to ask what someone’s nationality" is ungrammatical ("to ask someone’s nationality"). 幾號 "What is the phone number?" literally means "what number / what date".
- **Unicode**: all tone-marked vowels are already precomposed (NFC), and no look-alike characters such as ɑ were found. The only non-ASCII punctuation in the pinyin column was full-width ？（） (now fixed). The English column uses curly apostrophes (’) in three rows (1_13, 8_19, 9_11) and straight ones elsewhere, which is cosmetic.
- **Formatting**: the last row (貴) was the only row without trailing spaces in the pinyin column.

---

## Cross-check against classmate's Anki deck ("Let's Learn Mandarin 1.apkg")

The Anki deck (225 notes) agrees with every correction above except the items below. Where the deck and the textbook convention agreed, the corrected CSV was updated.

### Applied from the Anki deck

| Lesson_Order | Characters | Before | After | Reason |
|---|---|---|---|---|
| 3_23 | 和 | hé | hàn / hé | Taiwan reading hàn, as in the deck |
| 5_17 | 好久不見 | hǎojiǔ bù jiàn | hǎojiǔ bújiàn | Spoken tone for 不 (textbook convention) |
| 7_3 | 喂 | wèi | wéi | Phone greeting, as in the deck |
| 7_30 | 不客氣 | bù kèqì | bú kèqì | Spoken tone for 不 |
| 9_7 | 一起 | yīqǐ | yìqǐ | Spoken tone for 一 |
| 10_5 | 一下 | yīxià | yíxià | Spoken tone for 一 |
| 10_13 | 不錯 | bùcuò | búcuò | Spoken tone for 不 |
| 10_16 | 差不多 | chàbùduō | chābùduō | Taiwan reading chā, as in the deck |
| 10_21 | 有一點 | yǒu yīdiǎn | yǒu yìdiǎn | Spoken tone for 一 |

**Decision:** 一 and 不 are now written with their spoken tones (bú, yí, yì), as in the textbook and the deck. The standalone headwords 一 (yī) and 不 (bù) keep their dictionary tones. 台一銀行 stays Táiyī because 一 is part of the name.

### Missing rows restored

| Lesson_Order | Characters | Pinyin | English |
|---|---|---|---|
| 6_8 | 和 | hàn / hé | and |
| 8_14 | 今天 | jīntiān | today |

The corrected CSV now has 225 rows, with no gaps in the Order numbers.

### Still different from the deck (not changed; ask the teacher)

| Lesson_Order | Characters | CSV | Anki | Note |
|---|---|---|---|---|
| 2_3 | 個 | gè | ge | The deck uses the neutral tone; as a standalone headword the dictionary tone is gè |
| 8_8 | 噢 | ō | òu | Check the textbook |

Formatting differences, such as word spacing (qǐng wèn vs qǐngwèn) and capitalisation, were ignored.
