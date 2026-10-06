# Book 2 pinyin review

Source: the class's Anki deck "Let's Learn Mandarin 2" (274 words, 10 lessons),
converted to `Book2.csv`. The reviewed list is `Book2_corrected.csv`. Only the
Pinyin column changed, plus one English fix.

The conventions are the same as Book 1 (see `Book1_pinyin_changes.md`): Taiwan
readings, spoken tones for 一 and 不, third-tone sandhi not written, and words
written joined.

## Summary

- **No pronunciation errors found.** The deck already uses Taiwan readings,
  e.g. 星期 xīngqí, 頭髮 tóufǎ, 假期 jiàqí, 網路 wǎnglù, full tones
  in 時候 shíhòu, 地方 dìfāng and 麻煩 máfán, and the spoken tones of 一
  (一定 yídìng, 一共 yígòng, 一樣 yíyàng, 一些 yìxiē, 一天 yì tiān). It keeps
  yī for the ordinal 一樓 "first floor".
- **32 formatting changes** (below): word joining made consistent with
  Book 1, where two-syllable verb-object words (xiàkè, chīfàn, pǎobù) and set
  nouns are written as one word. Phrases made of separate words keep their
  spaces (天氣預報 tiānqì yùbào, 百貨公司 bǎihuò gōngsī, 流鼻水 liú bíshuǐ,
  搬到 bān dào, 找到 zhǎo dào, 請進 qǐng jìn).
- **English:** 怎麼了 had an HTML entity left over from Anki
  (`What&#x27;s wrong?`); fixed to "What's wrong? What's the matter?".
- **Words also in Book 1:** 麻煩, 會, 給, 點, 看, 以後, 在, 快 appear again with
  new meanings, and 得 is now děi ("must") rather than the particle de. Each
  gets its own cards.

## Formatting changes

| Lesson_Order | Characters | Before | After |
|---|---|---|---|
| 1_22 | 太……了 | tài...le | tài…le |
| 1_23 | 下雪 | xià xuě | xiàxuě |
| 1_24 | 下雨 | xià yǔ | xiàyǔ |
| 2_22 | 上網 | shàng wǎng | shàngwǎng |
| 2_23 | 逛街 | guàng jiē | guàngjiē |
| 2_24 | 有空 | yǒu kòng | yǒukòng |
| 2_25 | 出門 | chū mén | chūmén |
| 3_22 | 豆沙包 | dòushā bāo | dòushābāo |
| 3_24 | 紅燒魚 | hóngshāo yú | hóngshāoyú |
| 3_25 | 酸辣湯 | suānlà tāng | suānlàtāng |
| 3_28 | 聽說 | tīng shuō | tīngshuō |
| 3_29 | 點菜 | diǎn cài | diǎncài |
| 4_23 | 咖啡店 | kāfēi diàn | kāfēidiàn |
| 4_25 | 冰水 | bīng shuǐ | bīngshuǐ |
| 5_20 | 長褲 | cháng kù | chángkù |
| 5_22 | 運動衫 | yùndòng shān | yùndòngshān |
| 5_28 | 付錢 | fù qián | fùqián |
| 5_29 | 中號 | zhōng hào | zhōnghào |
| 5_30 | 大號 | dà hào | dàhào |
| 5_31 | 刷卡 | shuā kǎ | shuākǎ |
| 6_14 | 游泳池 | yóu yǒng chí | yóuyǒngchí |
| 6_17 | 搬家 | bān jiā | bānjiā |
| 6_19 | 開車 | kāi chē | kāichē |
| 6_20 | 多久 | duō jiǔ | duōjiǔ |
| 6_21 | 買菜 | mǎi cài | mǎicài |
| 6_22 | 游泳 | yóu yǒng | yóuyǒng |
| 6_23 | 走路 | zǒu lù | zǒulù |
| 7_21 | 散步 | sàn bù | sànbù |
| 8_24 | 洗澡 | xǐ zǎo | xǐzǎo |
| 8_28 | 看書 | kàn shū | kànshū |
| 9_29 | 好多了 | hǎoduōle | hǎo duō le |
| 10_17 | 上課 | shàng kè | shàngkè |

## For the teacher to review (not changed)

| Lesson_Order | Characters | Deck | Question |
|---|---|---|---|
| 1_4 | 舒服 | shūfú | Full tone (as in the deck) or neutral shūfu? |
| 2_5 | 衣服 | yīfú | Full tone or neutral yīfu? |
| 3_5 | 豆腐 | dòufǔ | Full tone or neutral dòufu? |
| 10_8 | 過 | guò | As the experience particle (去過), the textbook may write neutral guo. |
| 5_11 | 了 | le | Fine as written. A voice can't say a lone neutral-tone particle naturally, so a teacher recording would help. |
| 5_12 | 得 | děi | Correct ("must"). Check the generated audio says děi, not dé; a teacher recording is safest. |

## Audio notes

Single characters a voice could misread on their own are spoken as a
same-sounding character (`app/src/data/speech-overrides.json`):
長 cháng → 常, 炸 zhá → 閘, and 一樓 yī lóu → 衣樓 (the voice otherwise said
yì lóu). Worth checking by ear: 洗頭髮 xǐ tóufǎ and 刷卡 shuākǎ, where the
last syllable sounded high and level (fā / kā) to the tone checker.
