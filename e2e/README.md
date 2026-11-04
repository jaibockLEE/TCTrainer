# e2e: browser smoke tests

Puppeteer tests against the production build (guided lessons, Dexie upgrade, backups, offline). Kept separate from the app so deploy builds never download Chromium.

1. Prerequisite: `cd app && npm ci && npm run build` (tests serve `app/dist`).
2. Run: `cd e2e && npm ci && npm run smoke` (`smoke:lesson` = guided run only, `smoke:full` adds every lesson).
3. Screenshots go to `e2e/artifacts/`. Env: `E2E_PORT`, `E2E_LESSON` (e.g. `4-5`), `E2E_CHROME` (use an installed Chrome instead of the downloaded one).

## Fast mode (default) vs DEEP (`E2E_DEEP=1`)

The default run is tuned for speed without dropping any assertion; `E2E_DEEP=1` keeps the original slow, exhaustive pace (intended for the nightly workflow, e.g. `.github/workflows/e2e-full.yml`). Both are read inside `lib/harness.mjs` (`DEEP`, and the `newPage` options `fast` / `reduceMotion` / `fastTimers`).

Fast mode:
- fixed sleeps become condition waits (sheet takes focus, card gone, Summary filled in, ...) or short naps (`nap(page, fastMs, slowMs)`); `networkidle0` navigations become `load` plus a selector wait;
- pages emulate `prefers-reduced-motion` (no sheet slide, confetti, count-up) and two of the app's fixed timers are shortened inside the page (10 s dialogue "Continue anyway" to 0.4 s, 650 ms pause after a written rep to 0.15 s). The primary pages keep real motion and timers: the lesson suite's R1 (dialogue gating, audio playback) and the XP suite's main page;
- review screenshots (`artifacts/`) are taken only by the primary light and dark guided runs (`shots: true`); deep takes all of them;
- the lesson suite's speak-line runs R6/R7/R8 resume the saved run R1 captured at its first speak-line step instead of replaying the lesson up to it, and skip R9b (a second partial run that only existed to leave a run to restart);
- writing strokes use 12 px pointer steps (deep: 5 px); real Hanzi Writer stroke validation still runs.

Profiling: `E2E_TIMING=1` prefixes every check with the elapsed seconds; `E2E_TRACE=1` logs each step the lesson driver answers.

## Real Worker suite (`realworker`, opt-in)

`cd e2e && node smoke.mjs --only=realworker` (about 75 s, of which 15-20 s is the Worker starting). It is NOT in the default set, the CI matrix or `--full`; the nightly `e2e-full.yml` runs it, and the local gate (`npm run gate`) adds it for `worker/**`, `shared/**` and `wrangler*.jsonc` changes.

Unlike `account`/`board`/`invite` (a fake `/api` answered by puppeteer interception) it runs the real `worker/index.ts` with `wrangler dev --local` (`lib/realworker.mjs`): a local SQLite D1 in a temp dir with `worker/migrations` applied, `app/dist` served through the assets binding, `EMAIL_PROVIDER=dev` and `ENVIRONMENT=dev` (the sign-in code comes back in the `X-Dev-Code` header), random ports, and a temp copy of `wrangler.jsonc` (the repo's is never touched; nothing is `--remote`). Needs the root `npm ci` (wrangler/workerd) and a built `app/dist`. The process tree is killed on exit, failure and Ctrl-C; set `E2E_REALWORKER_KEEP=1` to keep the temp dir and `E2E_DUMPIO`-style output is in the failure message (worker log tail). On failure screenshots go to `artifacts/realworker-fail-<device>.png`.

`lib/twodevice.mjs` drives several isolated browser contexts ("devices") through: A signs up and syncs, B (fresh) receives it, B changes ticks and plays a real guided run, A converges (last-writer-wins ticks), the super admin creates a group and invite link, a friend joins from the link and appears on the board with rank/XP, the admin sets a weekly focus and the Focus ranking shows it, B revokes A (401 handling), A signs in again and signs out (cookie cleared, sync stops), and no request is rate limited. Server state is asserted through the API with each device's own cookie. Not covered: real Resend email, real D1 (local D1 is the same SQLite engine but not Cloudflare's), cron triggers (disabled in the temp config).

