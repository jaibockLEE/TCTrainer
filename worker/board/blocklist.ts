// STARTER blocklist for leaderboard nicknames and group names. ENGLISH ONLY and deliberately small.
//
// OWNER: this is a starting point, not a complete moderation system. Before a pilot with learners,
// extend it for the languages your learners and teachers use (Chinese, Spanish, ...) and review it
// with whoever moderates. Custom nicknames are OFF by default (ALLOW_CUSTOM_NAMES), so for most
// deployments only group names pass through these lists.
//
// Entries are lower-case letters only. The matcher normalises both sides the same way (NFKC, leetspeak,
// no spacing, repeated letters collapsed), see names.ts.

/** Strong terms: blocked even inside a longer string or when spaced out ("f u c k"). */
export const BLOCK_SUBSTRING: readonly string[] = [
  'fuck', 'shit', 'bitch', 'cunt', 'asshole', 'bastard', 'whore', 'slut', 'nigger', 'nigga',
  'faggot', 'retard', 'pussy', 'dickhead', 'cocksucker', 'wanker', 'twat', 'bollocks',
  'hitler', 'nazi', 'molest', 'jihad', 'suicide',
]

/** Short terms that appear inside harmless words ("class", "cocktail"): blocked only as whole words. */
export const BLOCK_WORD: readonly string[] = [
  'ass', 'arse', 'dick', 'cock', 'sex', 'sexy', 'porn', 'penis', 'vagina', 'boob', 'boobs', 'tits',
  'cum', 'fag', 'rape', 'rapist', 'pedo', 'paedo', 'damn', 'hell', 'piss', 'crap', 'nude', 'nudes', 'kill', 'die',
]

/** Words nobody but the owner or a teacher should look like. Checked for nicknames, not for group names. */
export const IMPERSONATION_SUBSTRING: readonly string[] = ['admin', 'moderator', 'teacher', 'tctrainer', 'official']
export const IMPERSONATION_WORD: readonly string[] = ['mod', 'mods', 'staff', 'owner', 'support', 'system', 'root', 'tutor', 'instructor']
