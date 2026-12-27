# Conversational connection recovery evaluation

The Apps page owns connections; the card is the doorway in an ordinary agent's
conversation. Sign-in repairs credentials. Resuming saved work is a separate
explicit press.

Recovery presentation requires the saved person's current authority and selected
team, including the recovery thread and affected routines. Claim/grant callers
prepare an opaque authority receipt before taking locks and consume it with
current subject/binding/epoch checks. Probes carry the admitted selected team;
the no-team credential chain and effective-user-only OAuth behavior are retained.
The source-only N-42 delivery and its narrower, currently unrun acceptance are
recorded in [recovery delivery](app-recovery-delivery.md).

Export a dedicated migrated `DATABASE_URL`, then run through Turbo:

```sh
pnpm exec turbo run test:app-recovery --filter=@nessie/api --filter=@nessie/worker --concurrency=2
pnpm exec turbo run test --filter=@nessie/mcp-client --filter=@nessie/mcp-manage --filter=@nessie/team-admin --concurrency=2
```

The real database suite covers exact-credential isolation on a shared instance,
deliberate pauses, concurrent failure and offer dedupe, ordinary-agent card
metadata, wrong-user reads and secret presses, revoked agent binding, channel-scoped invocation denial, replacement
key submission, failed health probes, explicit resume and concurrent catch-up
idempotency. The worker checks live-turn admission and existing tool dispatch;
the client HTTP fake proves that a provider 401 retains its numeric status.
403 and prose errors do not trigger credential recovery.

Run the headless browser journey on this worktree's unused port pair:

```sh
NESSIE_API_PORT=5486 NESSIE_ADMIN_PORT=5487 pnpm --filter @nessie/admin test:e2e:app-connection-recovery
```

The fixture drives the real card and query/mutation hooks with controlled API
responses. It verifies the real locale files load without changing browser
sign-in, masked key entry, key clearing after failure, a failed resume keeping
work paused, successful resume, phone overflow and phone/desktop rendering.
It also holds the read after Resume, checks that Resume stays disabled,
fails the read and checks that Try again reloads the card without another write.
For a manual pass, open the fixture with `?failReadAfter=resume` and use
only dummy input. On iOS and Android, simulate the same sequence with a
mocked app connection request in chat. Hold the first GET after the successful
resume POST, then return an error. Check the old action is unavailable.
Retry the read and return the resumed card. Check for a single resume POST.

The runner starts its own hot-reload server and refuses to
adopt another checkout's server. Screenshots default to
`/tmp/nessie-connector-recovery-evidence`; set `NESSIE_RECOVERY_EVIDENCE` to a
path outside the disposable worktree. This is controlled-provider proof, not
live Linear OAuth or physical-device proof.

## 2026-10-08 OAuth presentation regression

The dedicated Minis fixture used a migrated database and headless Playwright.
Its AppSetupCard case renders a learned OAuth requirement and a typed
post-sign-in MCP probe failure on desktop and phone. The callback-page case
renders the actual OAuth return HTML at both widths. The screenshots show the
approved sign-in completion wording, an actionable connection failure, and no
stale “No sign-in required” label or horizontal clipping. They do not prove a
live Data Parrot connection or provider-side HubSpot linking.

Durable, content-free fixture evidence is on Minis outside the worktree at
`C:/Users/ondre/Projects/nessie-evidence/app-auth-presentation/`:

- `browser-final-tip2.log` and `callback-visual.log`: final headless assertions.
- `screenshots-final/desktop-oauth-probe-failed.png` and
  `screenshots-final/phone-oauth-probe-failed.png`: connection card.
- `screenshots-final/desktop-oauth-return.png` and
  `screenshots-final/phone-oauth-return.png`: callback page.
- `api-final.log`: `test:app-recovery` through Turbo, 45 passed, zero skipped.
- `mcp-final.log`: MCP management tests through Turbo, 528 passed, zero skipped.

At source `02125ab9fcb1cee6cd4563ee4d491224faaa85d8`, the final Minis
`static-final-rerun.log` records 40/40 Turbo typecheck tasks passed and
`lint-final.log` records 40/40 Turbo lint tasks passed with zero warnings.
`translation.log` records the seven-locale translation lint pass. The final
headless card and callback runs above passed at desktop and phone widths; the
four screenshot paths above are the visual evidence. These are fixture and
source gates. Live Data Parrot OAuth code exchange completed, but its MCP
probe did not establish a ready connection because the provider requested
HubSpot account setup. No Data Parrot tool read or provider-side transaction
repair is claimed.
