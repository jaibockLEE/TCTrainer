# TCTrainer

Traditional Chinese trainer (React 19 / Vite PWA in `app/`, Cloudflare Worker in `worker/`).
See `app/README.md` for the app, `research/` for design notes.

## Shipping rule (standing instruction from the owner)

After making changes, run the tests and, when they pass, **push to `main` and deploy automatically**.
Do not ask first. If anything fails, fix it (use coding agents for non-trivial bugs), re-run,
and loop until green, then push. Use the `ship` skill (`/ship`), which encodes the loop.
**Everything runs locally** (since 2026-11-11, to save GitHub Actions minutes): commit, then `npm run ship` tests every suite,
pushes and deploys. GitHub Actions no longer runs on push (a self-hosted runner may be set up later).
Only interrupt the owner for things only they can do or decide: credentials/permissions,
proofreading of AI-written lesson content, real-device/microphone checks, licensing.

- `npm run check` (repo root) = Worker typecheck + tests, app lint + unit tests + lesson validation + build. On success it
  writes a stamp (`.git/tct-check-stamp`, a tree hash of the exact working-directory content); `.githooks/pre-push` skips
  re-running check only when every pushed commit's tree equals a stamped tree, otherwise it runs it. `scripts/check.mjs`.
- **Minimal testing (owner's rule, 2026-11-24):** push features through with the minimal tests: `check` plus only the
  affected browser suites. Run the FULL suite set only when a test fails more than twice. Don't run extra suites "to be safe".
- **Release = `npm run ship`** (`scripts/ship.mjs`; run it in the background): refuses uncommitted changes, a branch
  other than main or one behind origin/main; checks `wrangler` is signed in to Cloudflare first (owner runs `npx wrangler login`
  once, or sets `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID`); then `check` + only the AFFECTED suites (the gate's choice,
  changes since origin/main), each retried up to 3 tries; a suite failing 3 times escalates to the full run (`suite-map generate`:
  EVERY suite with coverage, ~30 min, which also refreshes the local suite map). `npm run ship -- --full` forces the full run;
  `npm run ship -- --suites=a,b` runs exactly those suites when the automatic choice is far too broad (e.g. a shared e2e helper).
  Then `git push origin main`, guide media from release `guides-latest` into `app/dist/help`, removes `.map` files and
  `npx wrangler deploy` of that tested `app/dist`. `npm run ship -- --no-deploy` stops after pushing. Nothing is pushed or
  deployed unless the tests passed. Tests run only on Windows (no Linux CI), so keep line endings and fonts in mind.
- **Local gate = `npm run gate`** (quick feedback while working, before `ship`): `check`, then only the browser suites the change can affect
  (`scripts/affected-suites.mjs`, changed paths vs `origin/main` + uncommitted files; `node scripts/affected-suites.mjs --explain`
  shows why). Selection: **core files** (`CORE`: App/main, db, sync, settings, sw, index.css/html, build and e2e plumbing,
  package files) run ALL; app source (`app/src`, `shared`) uses the **suite map** when one is usable: the suites that really
  ran the file (browser coverage) plus those that ran the files importing it, plus suites newer than the map (a file no suite
  ran is judged by its importers; reaching a core file or nothing runs ALL); otherwise the hand-written `RULES` (no match =
  ALL; docs/tooling-only = none). The **`canary`** suite (~10 s: boot, practice, a lesson's first steps, Progress, Settings,
  offline) is added to every app change. `npm run gate -- --all` runs every suite, `-- --no-map` uses the rules only.
  For big or cross-cutting changes the full local run is still `cd e2e && npm run smoke` (~30 min sequential).
  Add a rule in `scripts/affected-suites.mjs` for non-source files (CSS, lesson JSON, e2e libs) when adding a feature/suite.
- **Suite map** (`scripts/suite-map.mjs`, format in `scripts/coverage-map.mjs`): which app source files each e2e suite runs,
  recorded by `e2e/lib/coverage.mjs` (V8 function coverage mapped through hidden source maps; module top-level code does not
  count). The FULL ship run (`npm run ship -- --full`, or a ship that escalates) records it locally into `.git/tct-suite-map.json` (build with `TCT_SOURCEMAP=1`, `E2E_COVERAGE`)
  and deletes the `.map` files before deploying so the site never serves them. A CI run (manual now) publishes it to the GitHub
  release `suite-map-latest`; the gate refreshes from there every 6 h but keeps a newer local map, and ignores a map missing
  or older than 30 days (then the hand-written rules apply). `npm run suite-map -- show | fetch | generate` (generate = local full run with
  coverage, ~30 min).
- **GitHub Actions** (`.github/workflows/ci.yml`): **manual only** now (Actions -> CI -> Run workflow; on main it also deploys).
  `e2e-full.yml` (every lesson) is manual too. When run, CI runs the full suite in parallel: `check` and `build` (app/dist artifact)
  concurrently, then `e2e` as a 5-group matrix on that artifact, then `deploy` (main pushes only, needs check + e2e).
  The matrix must list every suite exactly once (`scripts/ci-matrix.test.mjs`).
- Never push red, never `--no-verify`, never weaken or delete a test to get green. If a failure
  persists after several fix rounds, or needs a human, stop and report.
- Do not start GitHub Actions runs (they cost the owner minutes) unless the owner asks.
- Deploys come from `npm run ship` on this PC (a manual Actions run on main can also deploy, with repo secrets
  `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`). Neither applies D1
  migrations: run `npx wrangler d1 migrations apply tctrainer --remote` by hand when `worker/migrations/` changes.
  **Migration `0008_teacher_requests.sql` (teacher access requests) must be applied manually BEFORE deploying** the code that
  uses it: without it `/api/teacher/request` and `/api/admin/teacher-requests` answer 503 (the rest of the app is unaffected;
  the Friends "Are you a teacher?" card simply stays hidden).
  **Migration `0009_feedback.sql` (user feedback) must likewise be applied BEFORE deploying** the feedback code: without it
  `/api/feedback` and `/api/admin/feedback` answer 503 and the app says "Feedback isn't available right now".
  **Migration `0010_admin_invites.sql` (one-time admin invite links) must likewise be applied BEFORE deploying** that code:
  without it `/api/super/admin-invites` and `/api/admin-invites/redeem` answer 503 (the Admin invites page and the
  "Become an admin?" dialog say invites aren't available; everything else is unaffected).
- **Changelog rule**: every user-visible change adds or extends an entry in `app/src/data/changelog.json` (newest first,
  `{ date: 'YYYY-MM-DD', title, items: [...] }`, plain friendly words for learners and teachers, one short sentence per item, no
  jargon or internal names) **in the same commit**. It shows under Settings -> Help and about -> About -> "What's new". A unit test
  (`app/src/lib/changelog.test.ts`) checks format, real dates, newest-first order and no empty items; it cannot know whether you
  forgot an entry, so that is on you. The entries are AI-written and not proofread by the owner.
- Commit author is already configured (`Jaibock Lee <jaibock@hotmail.com>`; remote account `jaibockLEE`).

## Conventions and gotchas

- Windows checkouts use CRLF; the repo and CI use LF. Anything that hashes or measures text files
  must normalise line endings (see `app/scripts/book-packs.mjs`, `build-lessons.mjs`). CI fails if the
  build would change the committed `app/public/books.json` or `app/public/lessons/index.json`.
- Lesson content (`app/public/lessons/*.json`, audio) is generated by `app/scripts/lesson-*.py` with
  per-lesson overrides in `app/scripts/lesson-overrides/`; the Python venv/ffmpeg live in git-ignored
  `.work/lessonmode/`. Raw PDFs and publisher audio (`sources/audio`, `sources/books`) are git-ignored.
- All English translations, grammar notes, comprehension questions and stage-direction pinyin in the
  lessons are AI-written drafts, not proofread. Don't describe them as reviewed.
- **User guides** (`guides/`, `npm run guides`): narrated videos (local Kokoro/Piper text-to-speech, config in `guides/tts.config.json`,
  models + venv in git-ignored `.work/tts/`), captions and PDFs are generated, **never committed**: `app/public/help/*` is git-ignored
  except `guides.json` (the manifest, which stays in git). After regenerating run `npm run guides:publish`: it uploads to the GitHub
  release `guides-latest` (jaibockLEE token via `gh auth token --user jaibockLEE`), replaces files with `--clobber` and deletes every
  release asset the manifest no longer lists (that is how old versions are removed). The CI `deploy` job downloads the release assets
  into `app/dist/help` before `wrangler deploy` (non-fatal; the Help page falls back to the written steps). The e2e `help` suite serves
  tiny placeholders from `e2e/fixtures/help/` instead of real media. Details: `guides/README.md`.
- **Tools tab** (`components/ToolsView.tsx`, `lib/labels.ts` TOOL_LIST): Dictionary (`lib/dictionary.ts`) and Camera (`components/CameraTool.tsx`,
  `lib/ocr/`). The Camera tool reads photos on the phone with Tesseract.js, vendored (not an npm dependency) in `app/public/ocr/<version>/`
  by `node app/scripts/vendor-ocr.mjs`, and looks words up in the book words first, then CC-CEDICT (CC BY-SA 4.0: attribution, with every other credit,
  in Settings -> Help and about -> Credits, `lib/credits.ts`; the adapted file `app/public/cedict/cedict-<date>.txt` stays CC BY-SA, see its README) made by `node app/scripts/build-cedict.mjs`.
  Both folders are kept out of the precache (`vite.config.ts` globIgnores) and cached on first use by `sw.ts` (`tools-media-v1`, not a
  `tct-` cache, so app updates keep it). Bumping either: update `OCR_VERSION` / `CEDICT_FILE` and delete the old files.
  The Camera marks each character on the photo (`lib/ocr/layout.ts`: keeps only Chinese words read with confidence >= 55
  plus nearby punctuation, so pinyin/English and shadow guesses are dropped; tidies Tesseract's unreliable CJK boxes) for
  brush/tap selection; `e2e/fixtures/ocr/textbook.jpg` is a photo-like textbook page for it. **Handwriting** (`components/HandwritingTool.tsx`, `lib/handwriting/`) recognises characters on the
  device by comparing strokes with stroke centre lines from hanzi-writer-data (Arphic licence): `app/public/handwriting/strokes-<version>-<tag>.txt`
  made by `node app/scripts/build-handwriting.mjs` (bump `HANDWRITING_FILE`), cached like the above. Study characters hanzi-writer-data
  lacks come from AnimCJK's zh-Hant set (also Arphic licence; `app/scripts/vendor-animcjk-strokes.mjs`, `app/public/hanzi/README.md`):
  嚐, 溼, and 遶 assembled from AnimCJK 繞 + 遠 (`COMPOSED` in that script). Never substitute a variant; characters with no source stay in `app/src/data/noStrokes.ts`. Both tools show text through
  `components/ReadOut.tsx`, whose English switch calls **`POST /api/translate`** (`worker/translate.ts`: Workers AI binding `AI`,
  model m2m100, per-address rate limit binding `TRANSLATE_LIMIT`, edge cache 30 days; without the binding it answers 503 and
  the app says translation is unavailable). Only text is sent. e2e fakes the endpoint in the page (`fakeTranslate` in `e2e/lib/tools.mjs`).
- **Feedback** (Study home header "Feedback" -> `components/FeedbackView.tsx`, `lib/feedback.ts`; owner's inbox in Super admin
  tools, `components/FeedbackInbox.tsx`): `POST /api/feedback` (`worker/feedback.ts`, needs only D1, works signed out) with CSRF
  check, JSON-only, 8 KB body cap, strict schema and text cleaning shared with the app (`shared/feedback.ts`), honeypot
  `website`, rate limit binding `FEEDBACK_LIMIT` (fails closed) plus daily caps in D1 (per HMAC'd address key, per account,
  global). Never logs or renders the message as HTML; the account comes only from the session. Kept 365 days (retention job).
  `/api/admin/feedback` (list, `/:id/read`, DELETE `/:id`) is super admin only, enforced on the server.
- **Admin invite links** (Super admin tools -> Admin invites, `components/AdminInvites.tsx`; redeem dialog
  `components/AdminInviteGate.tsx`, `lib/adminInvite.ts`; server `worker/routes/adminInvites.ts`, migration 0010): the owner
  makes a link `${SITE_URL}/#admin-invite=<token>` (256-bit token in the fragment, shown once; only an HMAC of it is stored),
  valid 7 days, single use (one conditional UPDATE). Redeeming grants exactly what "Add admin" does (an `admin_grants` row)
  and closes a pending teacher request. Someone already admin/super gets a no-op that does NOT use up the invite. Wrong,
  used, expired and revoked tokens all get one generic error; redeem is rate limited per account and per address.
  `/api/super/admin-invites` (create/list/revoke) is super admin only, enforced on the server. e2e: `e2e/lib/adminInvites.mjs`
  (run by the `board` suite, which also checks the one-row Admin tools / Super admin tools tiles on Friends).
- **Interface language** (`lib/i18n.ts`, plan and status in `research/localization.md`): Settings -> Display -> App language
  (English / 繁體中文（台灣）, setting `uiLang`). Read once at start-up; switching reloads. `L(en, zh)` wraps label objects in
  `lib/labels.ts` (TypeScript checks the Chinese keys), `tr(en, zh)` for one-off strings. Keep the English text byte-identical when
  wrapping (e2e runs in English); add Chinese checks to the screen's suite. Lesson content is not translated. All Chinese copy
  is AI-written and not proofread. Help guides have their own language: `guides.json` + `guides.zh-TW.json` (English | 中文
  switch on the Help page; Chinese falls back to English until generated with `npm run guides -- --lang=zh-TW`).
- **"Most active learners" feedback prompt**: `components/ActivePrompt.tsx` (+ `activePrompt.css`, inline SVG/CSS art), mounted by
  `Home.tsx` on the Today part, ~0.8 s after Study is ready, never over another `aria-modal` dialog/onboarding/update; "Give
  feedback" opens the Feedback view. **The rule** (all pure and unit-tested in `lib/activePrompt.ts`; change it there: constants
  `ACTIVE_DAYS_NEEDED` = 3, `WINDOW_DAYS` = 7, `PROMPT_WEEKDAY` = 5, `activePromptAudience`, `isPromptDay`, `alreadyShown`,
  `shouldShowActivePrompt`): any signed-in account (any role) that studied on at least 3 of the last 7 local days (today + 6 before;
  a studied day = counts for the streak, `goal.ts countedDays`/`streak.ts dayCounts`), only on Fridays (local `getDay() === 5`), once
  a week: opening it stores the date in localStorage `tctrainer.activePrompt.shownOn` and it does not open again on that date or
  within the 6 days after (plus a once-per-launch module flag). Signed out never; `'wait'` while auth or the day count loads.
  e2e: `e2e/lib/activePrompt.mjs`, run by the `feedback` suite; it sets "today" via `window.__TCT_NOW__` (ISO string, read by
  `promptNow()`, localhost only) and seeds complete days into IndexedDB `days`. `newPage` sets `window.__TCT_ACTIVE_PROMPT__ = false`
  (localhost only) unless `activePrompt: true`, so other suites that sign in are not interrupted.
- Don't add heavy dependencies to the root or `app/` `package.json` (Cloudflare installs the root;
  Chromium/puppeteer lives only in `e2e/`).

## Automatic updates

A new service worker that is installed and waiting is applied automatically; there is **no "Update now" banner or button** any
more (older installed clients still show theirs and keep working). While it applies, `components/UpdateModal.tsx` shows a full-screen,
indismissable dialog ("Updating TC Trainer", role=dialog aria-modal, focus trapped, no Close, Escape and backdrop do nothing) with a
role=progressbar and a plain label: "Downloading the new version... N%" (real file counts from the service worker's `progress`
messages, only when Check for updates caught a version still downloading), "Installing..." and "Restarting TC Trainer..." (honestly
indeterminate bars, never a fake percentage; no motion under reduced motion). It disappears when the page reloads. A failure or a 15 s
without progress turns it into "Couldn't update. We'll try again." with the only Close button (Escape works there too); the retry
waits for the loop-guard cooldown. The decision is the pure, unit-tested `shouldAutoApply` in `app/src/lib/autoUpdate.ts`: only when
the app is visible and online, on a quiet screen (Study home, Progress, Friends list, Settings list; never a guided lesson/review,
lesson page, Settings page, Help or while typing) and idle ~3 s, plus a loop guard (not again within 5 min, at most 3 per 30 min;
`tctrainer.update.applies`). The same apply runs at launch. Settings -> Help and about -> About has **Check for updates**, which
starts the same flow immediately. `src/sw.ts` is unchanged on purpose (it waits for `SKIP_WAITING`), so old clients keep working.
e2e (`update` suite) fakes a worker through `window.__TCT_PWA_TEST__` (localhost/127.0.0.1 only, see `lib/pwa.ts`); a real
waiting worker can only be verified on a real deploy.

## Two hosts (move to tctrainer.app)

- Canonical address: **https://tctrainer.app** (`www.tctrainer.app` 301s to it). Both are Workers **Custom Domains** declared in
  `wrangler.jsonc` `routes`; the zone must be on the same Cloudflare account. `SITE_URL` is the canonical origin.
- The old **https://tctrainer.jaibock.workers.dev** (`workers_dev: true`, var `OLD_HOST`) serves normally, with a dismissible
  in-app notice (`app/src/lib/moveNotice.ts`, `components/MoveNotice.tsx`), until **`MOVE_REDIRECT_AFTER` = 2027-01-04** (UTC).
  From that day GET/HEAD there 301 to tctrainer.app (path + query; `#join=` fragments survive) and `/api/*` answers 410 JSON
  `{error:'moved'}`. Logic: `worker/moveRedirect.ts` (pure, unit-tested); a missing/invalid date never redirects.
  `run_worker_first` is `true` so the Worker sees every request (needed for the redirects).
- The three constants exist twice and must be kept in sync: `wrangler.jsonc` vars and `app/src/lib/moveNotice.ts`.
- Cookies are host-only, so users sign in again on the new host (accounts restore progress); local-only progress moves with
  Settings -> Download a backup / Restore a backup. The audit of every SITE_URL/host/origin use is the comment block in `wrangler.jsonc`.
- After the date: remove the banner/constants if wanted; the redirect keeps working without code changes.
- **Deploy token**: the first deploy with `routes` makes Wrangler create the DNS records and certificates. If the Actions
  `CLOUDFLARE_API_TOKEN` lacks rights the deploy fails with an auth error on the route/custom domain. Needed token permissions:
  Account -> Workers Scripts: Edit (already), Zone -> Workers Routes: Edit and Zone -> DNS: Edit, with Zone Resources including
  `tctrainer.app` (Zone -> Zone: Read helps Wrangler find the zone). Edit the token in the Cloudflare dashboard (My Profile ->
  API Tokens), no secret change needed. Fallback: add the two Custom Domains by hand under Workers & Pages -> tctrainer ->
  Settings -> Domains & Routes -> Add -> Custom domain, then redeploy. An existing A/AAAA/CNAME record for `tctrainer.app` or
  `www` in the zone blocks the Custom Domain: delete it first.
