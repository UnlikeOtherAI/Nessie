# Personal shared-browser provider proof

The live fixture in
[`shared-engine-provider.live.test.ts`](../../packages/browser-cloud/test/shared-engine-provider.live.test.ts)
checks Browserbase behavior that the deterministic CDP unit tests cannot
establish: one live session can hold several independently attached page
targets, their pages share a synthetic cookie, target commands and frame trees
stay scoped to their attached sessions, popup events retain opener lineage, and
a fresh session on a new temporary Context can read the saved cookie. It also
recreates two caller-saved page URLs after reopen. Browserbase does not keep
Nessie's record of which agent owns which tab; that needs its own
product-level test.

Run it only with the dedicated authorized Browserbase test account and a clean
environment where the key is available through the protected secret store. Do
not paste a key into a command, prompt, test fixture, report, or source file.
The optional project id can be supplied as `BROWSERBASE_PROJECT_ID`.

```sh
test -n "$BROWSERBASE_API_KEY" || { echo 'Browserbase test credential unavailable'; exit 2; }
test -n "$DATABASE_URL" || { echo 'Dedicated migrated test database unavailable'; exit 2; }
pnpm exec turbo run build --filter=@nessie/browser-cloud^... --concurrency=2
NESSIE_BROWSERBASE_PROVIDER_PROOF=1 pnpm exec turbo run test --filter=@nessie/browser-cloud --env-mode=loose --concurrency=1
```

Without `NESSIE_BROWSERBASE_PROVIDER_PROOF=1`, Node reports the provider case
as **skipped**. That is not provider evidence. With the flag set, a missing key
fails the case. The fixture creates a new temporary Browserbase Context and
uses only a random synthetic cookie on `example.com`; it never reads or opens
an existing Context, website account, or saved browser. It disables provider
recording/logging, gives each session a 120-second provider lifetime, and has a
270-second test deadline. A successful run releases and confirms each session,
waits briefly for provider persistence, and deletes the temporary Context in a
`finally` block. If a process is forcibly killed, Browserbase's session TTL is
the bound on its live-session lifetime; check the provider dashboard for any
temporary Context that remains after an interrupted run.

The ordinary package suite includes deterministic target tests and real
database tests; export the dedicated migrated `DATABASE_URL` first. It needs
no provider secret and leaves the optional provider case visibly skipped:

```sh
pnpm exec turbo run test --filter=@nessie/browser-cloud --concurrency=1
```

Report the live test only as **passed** when the explicitly enabled case
finishes successfully and confirms cleanup. An omitted or skipped live case,
mock response, provider-shaped fixture, or CI result is not live provider proof.

## Live provider evidence — 2026-10-01

The opt-in Browserbase run passed in 13.1 seconds. It reported all four
assertion stages before cleanup: two target groups shared the synthetic login
cookie; page commands and distinct child frames stayed target-scoped; the
popup target and target events retained the exact opener lineage; and a new
session on the same temporary Context restored the cookie while the fixture
recreated both caller-saved tab URLs. Browserbase confirmed both session
releases and accepted deletion of the exact temporary Context. No account-wide
Context listing was used, and no cookie value, provider key, session URL, or
resource identifier was emitted.

This proves the provider primitive the
[team and personal browser sessions plan](../plans/2026-10-01-personal-browser-grants-and-shared-profile.md)
builds on: one live session, several attached tabs, one shared cookie jar. It
does not exercise Nessie's own sessions, grants, per-agent tabs or sign-in
flow. The fixture's pages use `example.com` with an invented cookie and make
no account sign-in or write; the site is not controlled by Nessie, so a future
owned test origin would make the website boundary stronger.

One earlier run created a temporary Context but used the old delete request,
which Browserbase rejected with HTTP 400 because it had an empty JSON body.
That failed attempt's Context identifier was not recorded, so its cleanup
cannot be confirmed. No account inventory was read to locate it. The current
run used the corrected request and deleted its own Context successfully.

## Step 4 cases

Six more cases in the same file answer what
[step 4 of the plan](../plans/2026-10-01-personal-browser-grants-and-shared-profile.md)
waits on: whether several owners can use one live browser at the same time.
They run with the same flag and command as the case above. Each one uses a
session of its own, with no Context and no cookie, and ends it in its cleanup
step. One case forks a second Node process (`provider-proof-child.ts`, loaded
through `tsx`) to hold a second connection, the way a second worker or the
API's canvas would. That process reports outcomes only.

A case **passes when its experiment completes and its session is confirmed
closed**. Its answer is the `answers` JSON in the case's TAP diagnostic, and
the answer may be "no". Record the answers here next to the date, and read the
answer, not the pass.

| Case | Answers | What it decides |
| --- | --- | --- |
| Two connections in separate processes drive different tabs of one session at once | `bothConnectionsDrove`, `pageTargetsSeenByFirst`, `sessionRunningAfterBoth` | If no, a shared live browser cannot be driven from several workers and the API, and step 4 is not viable as planned. |
| A `keepAlive=false` session outlives its opener while another connection stays | `joinerStillDrivesAfterOpenerLeft`, `sessionEndedAfterLastConnectionLeft` | If the joiner keeps driving, owners can share a run-opened browser without `keepAlive`. If it doesn't, every saved-login session needs `keepAlive`, which the last case checks. |
| A background tab paints and takes screenshots; a tab in its own window does | `frontPaints`, `backPaints`, `backVisibility`, the three `…ScreenshotBytes`, `ownWindowPaints`, `frontPaintsBesideOwnWindow` | If a background tab doesn't paint, owners cannot share one window. If a tab in its own window paints, each owner gets a window (`Target.createTarget` with `newWindow`). If neither does, only the tab in front works. |
| Typing and clicking reach a background tab | `backgroundTabTypedText`, `backgroundTabClicked`, `ownWindowTabTypedText`, `ownWindowTabClicked` | Whether an agent can act in its tab while another owner's tab is in front, or only in a window of its own. |
| A `rel=noopener` popup reports its opener | `popupOpened`, `popupReportsOpener`, `popupCanAccessOpener` | If yes, a popup joins its opener's owner from the tab list alone. If no, ownership has to be recorded when the popup is created (target events), or such popups belong to nobody. |
| `keepAlive` keeps a session with no connection, if the plan allows it | `keepAliveAccepted`, `keepAliveRefusalStatus`, `runningTenSecondsAfterLastConnectionLeft` | Whether the account's plan allows `keepAlive` at all; the person's resumed browser already depends on it. Also whether a shared browser can outlive its connections, so that only Nessie's release and reaper end it. |

### Live provider evidence for the step 4 cases — 2026-10-02

Run from a temporary worktree on the owner's Mac, with the live test file on
its own (none of these cases touch a database). All seven cases passed in
96 seconds, and every session was confirmed closed. The first case also
deleted its own temporary Context. No key, session address or identifier was
printed.

- **Two processes, one session:** both connections drove their own tabs at
  once. Each connection sees every page of the browser (three page targets),
  so Nessie has to filter tabs by owner itself.
- **`keepAlive=false`:** the session ended when its opening connection
  closed, although a second connection was still attached. A shared browser
  therefore cannot rest on run sessions without `keepAlive`. Whether closing a
  connection *other* than the opener also ends it was not asked.
- **Background tab:** it reported `visible`, painted, and took a normal
  screenshot of the same size as the tab in front. A capture with
  `fromSurface: false` returned nothing within 15 seconds. A tab in its own
  window behaved the same as one in a shared window, so owners need no window
  each.
- **Input into a background tab:** typing and clicking both landed, in a
  shared window and in a window of its own.
- **`rel=noopener` popup:** it reported its opener (`openerId`), with
  `canAccessOpener: false`.
- **`keepAlive`:** accepted on this account, and the session was still running
  ten seconds after its last connection left.

### Regression run against the merged step 4 — 2026-10-03

Run again on the owner's Mac from a fresh temporary worktree of `main` at
`3d6c17fbb` (all six plan steps merged), with the live test file on its own,
the same credential file and cleanup rules, and the worktree removed
afterwards. All seven cases passed in 100 seconds and every session was
confirmed closed. Every answer matched the 2026-10-02 run: two processes drove
their own tabs of one session and each saw all three pages; the
`keepAlive=false` session ended with its opener; a background tab and a tab in
its own window painted, captured and took typing and clicks; the `noopener`
popup reported its opener; and `keepAlive` was accepted and the session still
ran ten seconds after its last connection left. No key, session address or
identifier was printed.

### What the step 4 build rests on, and what is not proven live

Step 4 is built (plan step 4, "As built"). Its rules are pinned against
Postgres and a fake browser that every connection sees whole, in
`packages/browser-cloud/test/shared-live-browser-postgres.test.ts` and the
routes case in `api/test/browser-direct-routes.test.ts`. The live evidence
above covers these provider behaviours the build relies on:

- several connections, from separate processes, drive their own tabs of one
  session at once, and every connection sees every page — so ownership is
  Nessie's record and every list is filtered by owner;
- a `keepAlive=false` session ends with its opener, so every saved-login
  browser is created with `keepAlive`, which the account accepts and which
  outlives its connections;
- a tab behind another paints, captures and takes input, so owners share one
  window;
- a `rel=noopener` popup reports its opener, so it joins its opener's owner
  from the tab list.

Not proven against the live provider, and covered only by the fake browser:

- two owners' saved logins in one Browserbase Context staying intact through
  a session that several connections drove, and the Context persisting when
  the last owner's release ends a `keepAlive` session;
- `Target.closeTarget` on a leaving owner's tabs while another connection is
  attached, and the browser staying up with the remaining owner's tabs;
- a popup whose opener closed before any owner's next tab list (it joins
  nobody and is left until the browser ends);
- two owners' commands interleaving on one live session at the rate real
  verbs and a canvas generate, and screenshots of a background tab while
  another connection streams frames of its own.
