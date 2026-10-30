# e2e: browser smoke tests

Puppeteer tests against the production build (guided lessons, Dexie upgrade, backups, offline). Kept separate from the app so deploy builds never download Chromium.

1. Prerequisite: `cd app && npm ci && npm run build` (tests serve `app/dist`).
2. Run: `cd e2e && npm ci && npm run smoke` (`smoke:lesson` = guided run only, `smoke:full` adds every lesson).
3. Screenshots go to `e2e/artifacts/`. Env: `E2E_PORT`, `E2E_LESSON` (e.g. `4-5`), `E2E_CHROME` (use an installed Chrome instead of the downloaded one).
