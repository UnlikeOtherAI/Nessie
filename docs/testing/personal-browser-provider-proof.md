# Personal shared-browser provider proof

The live fixture in
[`shared-engine-provider.live.test.ts`](../../packages/browser-cloud/test/shared-engine-provider.live.test.ts)
checks Browserbase behavior that the deterministic CDP unit tests cannot
establish: one live engine can hold multiple independently attached page
targets, their pages share a synthetic cookie, target commands and frame trees
stay scoped to their attached sessions, popup events retain opener lineage, and
a fresh session on a new temporary Context can read the saved cookie. It also
recreates two caller-saved page URLs after reopen. Browserbase itself does not
persist Nessie's tab ownership records; the live check proves the provider
storage and target primitives, while Nessie's durable tab-group restoration
needs its own product-level test.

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

The CDP routing primitive fences further sends immediately on explicit close.
An already-dispatched command interrupted by closure reports an unknown
outcome (`COMMAND_FAILED`), while a new command refused before dispatch reports
`NO_SESSION`. Neither local socket closure nor this routing test proves broker
takeover authority or provider-session termination.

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

This proves the one-engine target and cookie primitive against Browserbase. It
does not prove Nessie's durable tab-group records, broker takeover/restart,
lease fencing, expiry/revocation, or disconnect recovery. The fixture's pages
use `example.com` with an invented cookie and make no account sign-in or write;
the site is not controlled by Nessie, so a future owned test origin would make
the website boundary stronger.

One earlier run created a temporary Context but used the old delete request,
which Browserbase rejected with HTTP 400 because it had an empty JSON body.
That failed attempt's Context identifier was not recorded, so its cleanup
cannot be confirmed. No account inventory was read to locate it. The current
run used the corrected request and deleted its own Context successfully.
