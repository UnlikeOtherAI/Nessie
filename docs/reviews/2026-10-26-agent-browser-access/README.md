# Agent settings and Browserbase connection recovery

The agent detail read and browser connection directory retain the original
admitted human authority. A listed UOA agent opens normally, and a successful
browser-account read restores the existing API-key form. No UI component,
permission policy, model prompt or user-visible wording changes.

Before captures come from production revision
`7242a4f345ecad66726b77bf18c5c254d6fe0abc`, using the affected KiloMayo account.
After captures use source revision `25535f7cdb` on Maxis with a disposable local
test organisation and agent. Both use Nebula at 1280 × 900 and 390 × 844.
The different tenant labels, avatars, sidebar preference and platform fonts are
fixture differences. The UOA authority boundary is tested separately against
real PostgreSQL rows and a signed fixture provider.

The affected journey is Agents → Settings → Access → Browser off → Browser on
→ reload, then Company connections → selected team → API key and Connect.
Before, the agent's detail is unavailable and the failed account read hides the
key form. The second key-form capture shows the Connect control and remaining
fields after scrolling on phones. No Browserbase key is entered by this local
journey, and it creates no provider session.

Verification on Maxis:

- `test:route-size-boundaries` through Turbo: 15 tests passed, none skipped,
  with a dedicated migrated database on the existing Mac PostgreSQL service
  over an SSH tunnel. Covers UOA original/copy/revocation, selected-team
  isolation and an unbound local install's current membership.
- `node admin/e2e/agent-browser-access/run.mjs`: headless Chromium passed both
  viewports, including a real protected grant write and persistence after reload.
- Changed-file ESLint and all seven translation locales passed. The worker and
  required shared dependencies were rebuilt on Maxis. Native inputs did not change.
