# XP and Gamification: what XP should build toward (TCTrainer)

Scope: web research, Oct 2026. Evidence tags: **[M]** measured and published (A/B result, peer-reviewed), **[C]** company claim with no method shown, **[A]** anecdote or secondary blog, **[K]** general knowledge not re-verified in this pass. I did not retrieve the S-1/10-K, so I make no claims from them. Duolingo numbers below come from Duolingo's own blog and an ex-CPO interview (Lenny's Newsletter), not independent audit.

## 1. Ranked mechanisms (retention benefit vs dark-pattern risk)

| # | Mechanism | Retention evidence | Quality | Dark-pattern risk | Fit for TCTrainer |
|---|---|---|---|---|---|
| 1 | **Streak with built-in forgiveness** (freezes, weekend/rest days, milestones) | Duolingo: 7-day streak = 3.6x more likely to finish course (correlational); streak-milestone animations +1.7% D7 retention; 2 freezes instead of 1 +0.38% DAU; "Weekend Amulet" +4% return next week, -5% streak loss [M, company A/B] | Medium-high (company A/B, no peer review) | Medium (loss aversion). Low if no repair-for-money and no guilt copy | High, already have it; add rest days |
| 2 | **Mastery/competence progression** (levels tied to skills learned, not raw XP) | Khan Academy mastery model; SDT competence need; Bai 2020 meta-analysis g=0.50 for gamified learning [M] | Medium (meta-analyses vary; Sailer & Homner 2020 g~0.49 cognitive/0.36-ish behavioral, small on motivation) | Very low | Highest fit |
| 3 | **Goal-gradient + endowed progress** (visible bars that start non-empty) | Nunes & Dreze 2006: 34% vs 19% completion of 10-stamp cards with 2 free stamps; Kivetz 2006 purchase acceleration near reward [M, field experiments, commercial context] | Medium | Low | High, cheap |
| 4 | **Daily/weekly quests with fixed, transparent rewards** | Duolingo quests/Monthly Challenge: no public effect size found [C] | Low | Low if deterministic; high if random chests | Medium |
| 5 | **Spaced-practice-linked rewards** (credit for reviews due) | Spaced practice is among the best-replicated learning findings [M]; reward aligns XP with learning | High (for learning, not gamification) | Very low | High |
| 6 | **Leagues (competitive weekly ladder)** | Ex-CPO Mazal: learning time +17%, highly engaged users tripled after leaderboard launch [C, interview]; Landers et al.: leaderboards raise time-on-task [M, small experiments]; low rankers report more stress (Sustainability 2021 experiments) [M] | Medium, mixed | Medium-high (loss aversion, shame, demotion, gem "league repair" for 2,000 gems) | Not feasible offline; avoid. Use personal-best ladder instead |
| 7 | **Friend Streak / Friend Quest** | Friend streak users 22% more likely to complete daily lesson (correlational, self-selected) [C/A]; Friends Quest rewards 100 gems + 30-min XP boost [A] | Low-medium | Medium (social pressure) | Needs accounts. Skip |
| 8 | **Streak Wager** (stake currency to hold streak 7 more days) | +14% D7 retention in A/B [C] | Medium | **High** (commitment/loss-aversion gambling flavor) | Avoid |
| 9 | **Collection/cosmetic reward** (pet, garden, badges; Finch-style) | Finch: anecdotal, no streak loss, pause feature [A]; no rigorous retention data found | Low | Low if no decay | Medium-high |
| 10 | **Shared daily ritual** (Wordle: one puzzle/day, shareable result) | No retention study found; cultural evidence only [A] | Low | Low | A "daily challenge" is possible offline, share via text |
| 11 | **Badges** | Mixed: small effects, novelty decays [Hamari 2014: 62.5% of 24 studies positive, context-dependent; Sailer 2017 found badges/leaderboards/levels vary] | Medium | Low | Fine as a record, not a driver |
| 12 | **Hearts as pay-to-continue**, **XP boosts sold**, **guilt notifications** | Raises conversions, not learning | n/a | **High** | Never |

Caveats worth keeping in mind:
- Duolingo's CURR finding: Mazal says CURR had "5x the impact of the second-best metric" on DAU and the team raised it 21% (≈40% lower daily churn of best users) [C]. It tells you retention of existing daily users is the lever, not that any single mechanic is responsible.
- Many Duolingo A/B wins are +0.4% to +14% on engagement. They measure **app return**, not language proficiency. Streaks and XP chase the same metric; nobody has published that either improves acquired Chinese.
- 66-day habit study (Lally 2010): median ~66 days to automaticity (range 18-254) and **one missed day did not materially hurt** habit formation [M]. That undermines the "never break the chain" premise.

## 2. Reverse-engineered specs

### 2a. Duolingo league (reference only, mostly NOT recommended)
- Cohort: ~30 users, randomly assigned within the same tier, 7-day cycle ending Sunday. Ranking metric = weekly XP. (Sources: deconstructoroffun, secondary [A]; Duolingo's own help pages not fetched.)
- Tiers: Bronze, Silver, Gold, Sapphire, Ruby, Emerald, Amethyst, Pearl, Obsidian, Diamond.
- Promotion (of 30): Bronze 20, Silver 15, Gold 10, Sapphire-Pearl 7, Obsidian 5, Diamond 0. One tier per week max. Bottom slice (~rank 25+) demoted one tier; middle stays.
- Rewards: gems for top 3 (e.g. 60 gems); "league repair" costs 2,000 gems (monetised loss).
- Bots/anon handling, entry threshold: **not verified**.
- Why it works: social comparison, goal setting at top of the board (Landers), loss aversion on demotion. Why we skip it: needs a server and accounts, and demotion shame plus repair purchases are the problematic parts.

### 2b. Duolingo quests, boosts, gems (reference)
- Daily quests: 3 per day, reward chests (small/medium gem amounts, gold chest = 15-min XP boost). Monthly Challenge: 1 point per daily quest, 10 per friend quest, earn a monthly badge (thresholds ~20-100 depending on level) [A]. Friends Quest: 5 days, shared goal with a partner, 100 gems + 30-min boost [A]. XP boost = 2x XP for N minutes.
- Chests with varied contents edge toward variable reward; avoid.

### 2c. Recommended: "Mastery Path" (replaces raw-XP-as-end-goal)
XP becomes a **progress currency toward visible, learner-chosen milestones**, never a score to defend.
- **Levels (lifetime XP)**: level n needs `100 * n^1.4` XP (soft curve); each level unlocks something cosmetic or functional (see below). Level never decreases. Show "XP to next level" bar.
- **Endowed start**: new users begin the first level bar at 20% ("welcome bonus"); each new chapter/unit bar starts at ~10% for the first lesson completed. Based on Nunes and Dreze.
- **Goal gradient**: bar animates fuller as it approaches; no countdown timers.
- **Mastery milestones (not XP)**: per-unit "skill rings": learned (introduced), practiced (3 correct distinct sessions), solid (FSRS stability above threshold, e.g. S >= 14 days), mastered (S >= 60 days). Showing a "solid" count in a character/word tile map is the Khan-style mastery layer. Reward = visible growth of the map, not points.
- **Review-aligned XP**: reviews of due FSRS cards earn 1.0x XP; extra reviews of not-yet-due cards earn 0.25x (prevents grinding and over-practice). Cap XP-based rewards per day at ~3x daily goal; show "done for today, resting is part of learning."

### 2d. Recommended: "Rhythm" (forgiving streak, replaces strict streak)
- Primary metric: **active days in the last 7/30** (a "weekly rhythm" ring: target 5 of 7), shown beside the streak, so a missed day lowers nothing dramatically.
- Streak continues if the learner has studied >= 5 days in the trailing 7 (Weekend-Amulet-like): any single missed day is free; two consecutive misses use a freeze.
- Freeze earning: 1 per 7 active days, store up to 2 (Duolingo's cap-of-2 test: +0.38% DAU). Freezes consumed **silently and automatically**; message on return is positive ("Welcome back, your freeze covered you").
- Rest day: user can pre-declare up to 2 rest days/week (Strava/Fitbit/Apple ring "pause" analogy). Ring closes as "rested".
- On break: show "Longest streak: N, restart anytime" with no repair purchase and no sad mascot. A "comeback" lesson gives the same XP; do not penalise.
- Milestone moments at 7, 30, 100 days: a single non-blocking animation (Duolingo +1.7% D7 for animation, [M]).

### 2e. Recommended: "Personal best ladder" (offline substitute for leagues)
- Weekly XP vs. **your own** trailing 4-week median. Three bands shown as a gentle gauge: "warming up / on pace / beyond your usual". No ranks, no demotion. Reward: a weekly badge ("Steady week", "Personal best") that never expires.
- Optional local "ghost": compare to last week's cumulative curve.

### 2f. Recommended: "Garden/Study Room" collection
- Each level, completed unit, or Rhythm week yields one cosmetic item (e.g. a Chinese lantern, a bamboo plant, a calligraphy brush for the study-room scene; items themed to what was learned: a radical-themed seal per radical set mastered). Items never decay or wilt (no guilt mechanic; Finch-like tone). Deterministic unlocks only; no gacha, no random drops.
- Cosmetics tied to mastery milestones (e.g. a "seal" per word family at "solid") reinforce competence rather than output volume.

### 2g. Recommended: weekly "Reflect" card
- Local, on-device, once per week: hours studied, new characters at "solid", and one cited gain ("You can now read 40 more words than last month"). Satisfies competence/autonomy (SDT) and acts as the intrinsic-reward anchor. Offers to set next week's goal (autonomy; user chooses 3/5/7 days).

## 3. Dark patterns to avoid (and why)
1. **Guilt/personified-loss notifications** ("we haven't seen you...", sad mascot). Measured stress and "toxic ex" backlash [A]; matches confirmshaming (EU Digital Fairness Act consultation targets dark patterns, addictive design) [regulatory trend, outcome not final]. Duolingo's own rule was "protect the channel," i.e. cap volume.
2. **Paid streak/league repair, streak wager, gem-sinks that monetise loss.** Converts loss aversion to revenue; Wager's +14% D7 is exactly why it is risky.
3. **Hearts as a paywall / pay-to-continue.** Frustration engineered to sell; you already do hearts without a paywall, keep it that way (hearts that stop learning contradict spaced practice).
4. **Variable reward chests / gacha.** Gambling-style variable ratio schedules; Pokemon GO/Genshin-type progression is a contrast, not a model.
5. **Public rankings with demotion and shaming.** Low performers show higher stress; benefits accrue to the already-engaged [Sustainability 2021; Landers 2014/2017].
6. **Fake urgency** (countdown timers, "last chance" XP boosts, "streak ends in 2h").
7. **Over-justification risk:** expected tangible rewards for an already-interesting activity reduced intrinsic motivation (d = -0.40, Deci, Koestner and Ryan 1999, 128 experiments) while informational feedback raised it (+0.31 for verbal) [M]. Hence rewards should be informational ("you learned 40 words"), not contingent bribes. The meta-analysis is contested in details, but the direction is the design-relevant lesson.
8. **XP as the optimising target.** If XP can be farmed (easy lessons, repeats), users optimise XP over learning. Duolingo users report this [A]; mitigate with review-aligned XP caps and halving on repeats (you already do).
9. **Streak as sole identity.** Streaks produce performative practice and anxiety in some users [A: parent guides, trauma-centred design talk]; no rigorous prevalence study found.

## 4. Non-language references (what to borrow)
- **Khan Academy**: energy points kept as a side feature; mastery levels (Attempted / Familiar / Proficient / Mastered) drive the skill map. Borrow the skill-level ladder. (Support-page evidence; no retention study found.)
- **Brilliant**: streak plus level path; [K], not re-verified.
- **Habitica**: RPG with real HP loss for missed tasks; reviews mixed, buggy; punitive HP loss is the part to avoid.
- **Strava/Fitbit/Apple rings**: rest-day and "streak pause" concepts; ring closing is a daily-goal gradient. [K]
- **Forest**: tree dies if you leave; loss aversion on a harmless cosmetic; borrow the "growing" metaphor, not the dying.
- **Finch**: no streak loss, pause button, kind tone; strongest tonal reference [A].
- **Wordle**: one puzzle per day, shareable emoji result, no streak monetisation (NYT later added streak tools, not verified); the ritual comes from scarcity of the puzzle, which is a legit "daily challenge" idea.
- **Roguelike meta-progression**: permanent unlocks across runs; maps to "unlock with levels" without decay [K].
- **Competitor language apps** (Busuu, Memrise, Babbel, LingoDeer, HelloChinese, Drops, Mondly, Clozemaster, Anki, Skritter, Pleco): **not individually researched this pass**. From general knowledge [K, unverified]: Clozemaster has XP/levels per language with a "fluency" bar; Anki and Pleco deliberately omit gamification (Anki only has a heatmap); Skritter shows a study streak and a word count; Drops uses short timed sessions as a daily limit; HelloChinese uses XP/streak/leaderboard-lite. Verify before citing.

## 5. Academic evidence summary
- **Hamari, Koivisto, Sarsa 2014** (HICSS): of 24 empirical studies, 62.5% positive, mixed for others; effects depend on context and user [M].
- **Bai, Hew, Huang 2020**: 30 interventions; overall g = 0.504 for gamified vs non-gamified learning; no significant moderation by element type; effect varied with sample size and duration (novelty fade) [M].
- **Sailer & Homner 2020**: small to moderate effects (cognitive g~0.49, motivational and behavioural smaller) [M].
- **SDT**: competence, autonomy, relatedness. Gamification works when rewards give competence feedback and preserve choice; fails when controlling [M, theory with field support].
- **Goal-gradient, endowed progress**: field experiments in loyalty cards [M, commercial context; transfer to learning is plausible but not shown].
- **Spaced practice**: robust in cognitive psychology; supports tying XP to review quality, not volume.
- **Habit formation** (Lally 2010): missed days are not fatal; do not sell "never miss" [M].
- **Leaderboards**: increase effort for some, stress and disengagement for low rankers; effect depends on goal-setting and framing [M, small samples].
- **Streak anxiety**: plenty of anecdotal and popular accounts; I found no large peer-reviewed measurement of prevalence. Treat as a risk, not a quantified harm.

## 6. Recommendation: 5 healthiest mechanisms for an offline, no-account app
1. **Mastery map + lifetime levels** (XP fills a level bar that unlocks cosmetics; skills move learned, practiced, solid, mastered via FSRS stability). Never decays.
2. **Forgiving "Rhythm" streak** (5-of-7 weekly ring, auto freezes, pre-declared rest days, no repair purchase, no guilt copy).
3. **Endowed-progress and goal-gradient bars** at level, unit and daily goal (start non-empty, show near-completion).
4. **Personal-best weekly ladder** (compete with your past self; no ranks, no demotion).
5. **Deterministic collection ("Study Room")** with themed items tied to mastered content and a weekly on-device "Reflect" card.

Implementation notes: store everything in IndexedDB; cap XP per day (3x daily goal); weight XP by FSRS due status (1.0 due, 0.25 not due); notifications (optional worker) limited to one neutral reminder at the user-chosen time, never loss-framed; ship an "opt out of all gamification" toggle (autonomy).

## 7. Sources
- Lenny's Newsletter, "How Duolingo reignited user growth" (Mazal interview; CURR, leaderboard +17% learning time, 4.5x DAU): https://lennysnewsletter.com/p/how-duolingo-reignited-user-growth
- Duolingo Blog, streak and habit (freeze +0.38%, milestone animation +1.7%, 7-day streak 3.6x): https://blog.duolingo.com/how-duolingo-streak-builds-habit/
- Duolingo Blog, Friend Streak (22%): https://blog.duolingo.com/friend-streak/ and https://blog.duolingo.com/product-lessons-friend-streak/
- Duolingo Blog, Friends Quests: https://blog.duolingo.com/friends-quests/
- Duolingo growth model post: https://blog.duolingo.com/growth-model-duolingo/
- Streak Wager (+14% D7) and Weekend Amulet figures: reported via search summary of Duolingo's streak write-ups; exact page not confirmed in my fetch (the streak-habit page did not contain them). Treat as [C/A].
- League mechanics (secondary): https://duolingo.deconstructoroffun.com/mechanics/leagues
- Hamari et al. 2014: https://research.aalto.fi/fi/publications/does-gamification-work-a-literature-review-of-empirical-studies-o/
- Sailer & Homner 2020: https://link.springer.com/10.1007/s10648-019-09498-w (search showed Springer 10.1007/s11423-020-09807-z for a related meta-analysis; verify DOI)
- Bai et al. 2020: https://www.gbl.uzh.ch/quartz/references/Bai-et-al.-(2020)
- Landers leaderboards goal-setting: https://journals.sagepub.com/doi/10.1177/1046878114563662
- Leaderboard positions and stress: https://www2.mdpi.com/2071-1050/13/12/6608
- Deci, Koestner, Ryan 1999: https://journals.sagepub.com/doi/10.3102/00346543071001001 and https://depts.washington.edu/techdocs/papers/deciExtrinsicRewardsAndIntrinsicMotivation99.pdf
- Nunes & Dreze 2006: https://econpapers.repec.org/RePEc:oup:jconrs:v:32:y:2006:i:4:p:504-512
- Kivetz et al. 2006: https://business.columbia.edu/sites/default/files-efs/pubfiles/1200/goalgradient.pdf
- Lally et al. 2010 summary: https://www.thebehavioralscientist.com/articles/how-long-to-form-a-habit
- EU Digital Fairness Act consultation: https://www.osborneclarke.com/insights/digital-fairness-act-unpacked-dark-patterns
- Critiques of Duolingo notifications: https://webdesignerdepot.com/the-art-of-duolingo-notifications-the-subtle-manipulation-of-language-learners/ and https://www.universityxp.com/news/2025/7/25/we-havent-seen-you-in-a-while-duolingos-passive-aggressive-strategy-for-keeping-users-hooked
- Finch streak policy: https://help.finchcare.com/hc/en-us/articles/37780736136205-Understanding-Streaks
- Khan Academy mastery help: https://support.khanacademy.org/hc/en-us/sections/4404526387213-Account-Issues-and-Information

Not verified this pass: S-1/10-K text, Duolingo Score, badges, hearts economics, league bot handling, Busuu/Memrise/Babbel/LingoDeer/HelloChinese/Drops/Mondly/Clozemaster/Skritter/Pleco specifics, Brilliant, Zombies Run.
