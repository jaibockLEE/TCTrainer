# Review notes for the owner

**These documents are drafts written by an AI. They are not legal advice and have not been reviewed by a lawyer.** Have someone who advises the nonprofit review them, and the real behavior of the service, before the accounts and leaderboard features go live. Do not publish them as-is.

Drafted against the code on this branch (Worker in `worker/`, shared constants in `shared/`, migrations `0001` to `0003`, design in `research/accounts-leaderboard-design.md`).

## Claims verified in code

- Email, user id and created time are stored (`users`). Sign-in code is stored only as an HMAC, 10-minute expiry, 5 attempts (`otp`). Session = SHA-256 of a random token, 90 days, per-device label up to 40 characters (`sessions`).
- Session cookie: `HttpOnly; Secure; SameSite=Strict; Path=/api` (`worker/auth/session.ts`). No other cookie is set by the Worker.
- Progress syncs as packed pages: cards, mastery, days, lessons, reviews (`pages`).
- Profile: generated nickname, emoji, opt-in flag (default 0), hide-rank flag, optional custom nickname only when `ALLOW_CUSTOM_NAMES=1`. Board queries return nickname, emoji, weekly XP and active days; email is not selected.
- Groups: hashed join code, member cap 60, max 5 groups, owner can remove members and rotate the code, members can leave and report nicknames.
- Delete account needs an emailed code and deletes weekly scores, memberships, owned groups, profile, pages, sessions, codes and the user row in one batch (`worker/routes/account.ts`). Export returns the synced pages as a backup file.
- 13+ checkbox stored as `age_confirmed` / `confirm13`; no birth date.
- Rate-limit counters use an HMAC of the IP (not the raw IP) and are purged after about 2 days.
- Signed-out push reminders (`worker/push.ts`): endpoint, keys, time zone, reminder time, last done date, last seen. No email or study data.
- Sign-in and deletion emails contain only the code and plain text or simple HTML, with no links or tracking in the template.

## Claims NOT verified from code, or contradicted

1. **24-month inactive-account deletion and the warning email are NOT implemented.** I found no job that does either (the only cron is push reminders), and `users` has no last-active column (only `sessions.last_used`). The notice states it as policy. Build it or remove the claim.
2. **"Weekly scores kept 8 weeks" is NOT enforced.** `MAX_WEEKS_BACK = 8` only limits what is shown; no job purges `weekly_scores`.
3. "No voice recordings collected": the app has microphone tone checking. I believe analysis is on-device but did not audit it fully.
4. "No ads or trackers": I found no analytics code in a search of `app/src`, but did not audit dependencies or built output.
5. Cloudflare and Resend data locations, logging, retention and backups (e.g. D1 time travel) come from general knowledge, not code or contracts. The Worker logs lines like `auth: <event> <status> u=<4-byte hash>`; Cloudflare may keep request logs including IPs; observability settings were not checked.
6. Resend's own retention of recipient addresses and message content is unverified. Production `EMAIL_PROVIDER` in `wrangler.jsonc` is currently `dev` and must be changed at go-live.
7. Administrator powers (`ADMIN_TOKEN` routes) were not fully reviewed; check terms section 4 (admins removing groups, nicknames, accounts) against the real tooling.
8. The "[30] days" response time is a placeholder.
9. Whether sign out, export and Delete account are reachable in the shipped UI as described was not tested in a browser.
10. The textbook permission wording: nothing in the repo records the actual permission terms.

## Placeholders to fill

Legal name; postal address; privacy contact email; dates; response time for requests; breach process; backup description; publisher / rights holder; code license; governing law; liability wording; whether custom nicknames are enabled.

## Questions for the nonprofit's adviser

1. **Minors / COPPA:** Is a "13 or older" checkbox with no birth date enough for a US nonprofit with a global audience? What about GDPR-K ages (13 to 16, varying by country) and the UK Children's Code?
2. **Schools:** If teachers run groups, do we need FERPA or student-privacy agreements, parental consent, or school data-processing terms? Should teachers attest to having permissions?
3. **Jurisdiction:** Which laws apply (GDPR, UK GDPR, CCPA/CPRA, others)? Does nonprofit status or size change duties (thresholds, registration, an EU representative)?
4. **Data processing agreements:** Do we need DPAs and transfer mechanisms (SCCs, Data Privacy Framework) with Cloudflare and Resend? Is each vendor's standard DPA enough?
5. **Cookie law:** Is one strictly necessary session cookie, plus IndexedDB for app function, exempt from consent under ePrivacy, so no banner is needed?
6. **Retention:** Is 24-month inactivity deletion with a one-month warning reasonable? How should backups and logs be covered? Should weekly scores be purged at 8 weeks?
7. **Nicknames and minors:** Are there duty-of-care or moderation obligations for user-chosen nicknames visible to minors? Is generated-only the safer default?
8. **Terms:** Governing law, limitation of liability, and how to word the "used with permission" statement for textbook-derived and AI-drafted content accurately.
