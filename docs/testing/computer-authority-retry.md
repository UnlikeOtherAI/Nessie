# Computer authority retry

The Computer human-authority helper distinguishes an authoritative refusal from
an unavailable or expired request receipt. Refusal returns no role or sharing
scope. Unavailable and expired results throw the existing
`AgentAccessUnavailableError`, which the API maps to HTTP 503 and the session
push path maps to `HumanAuthorityDeferredError`. Neither result grants access.
Retries must prepare the same original identity and credential again; a later
login cannot replace them. JSON copies and bearer roles cannot supply a receipt.

## Integration requirement

The browser/session candidate `1bc1d4765b4c5b6f22547e9c101d52714c529681`
adds a second consume in `sessionWatcherWhere`. That consume must call
`consumeExecutorHumanAuthority` from `executor-human-authority.ts`, replacing
its direct runtime consume. Otherwise expiry between the organisation-role
check and the selected-team check can still become a permanent denial.
The worker candidate `c439fb50e7b7366a6a87ac193f33e79fe8966db5` already maps
the resource error to deferred delivery. Retain both halves during integration.

## Checks on Maxis

With an isolated migrated `DATABASE_URL`, `TZ=UTC` and the existing test ring:

```powershell
pnpm exec turbo run test:executor-identity --filter=@nessie/executor-manage --concurrency=1
pnpm exec turbo run test:push-authority --filter=@nessie/worker --concurrency=1
pnpm exec turbo run test:computer-data --filter=@nessie/executor-manage --filter=@nessie/api --concurrency=1
```

The authority unit regression uses the real opaque actor carrier and an injected
admission factory to exercise allowed → unavailable/expired → retry → allowed,
then revocation. It asserts original custody and zero local membership reads.
Also run affected package lint/typecheck/build and rebuild the worker before
using an embedded dev API.

On the combined candidate, extend the existing session-push database regression
to expire the receipt between the two resource consumes. Verify no provider send
occurs, the job remains retryable, and recovery uses the endpoint's original
credential. Genuine grant or credential revocation must still refuse delivery.
Use the existing Dev session, bell and device notification flow to confirm
temporary verification failure recovers without removing the session or changing
its grants. No new control or sign-in flow is introduced.

Inspect the changed `/docs/development` Good to know paragraph on desktop and
phone, under English and another language's header. Only that visible guide
change needs matched screenshot evidence. All package, database and browser
checks remain unrun; source checks on Minis do not establish runtime acceptance.
