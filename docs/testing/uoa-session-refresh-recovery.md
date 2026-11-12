# UOA session renewal and response recovery

Nessie's refresh cookie and encrypted UOA credential must advance together.
A timeout does not undo an upstream rotation: abandoning its response and
waiting until the next access-token renewal leaves Nessie holding a consumed
UOA predecessor. UOA then correctly classifies the late retry as token reuse.

## Renewal contract

`api/src/services/uoa-session-refresh-request.ts` allows 60 seconds per refresh
attempt for UOA cold starts. A network failure, unreadable successful response
body or `5xx` triggers one immediate retry with the exact URL, client headers
and opaque credential. UOA's deterministic successor can then be recovered
inside its two-minute replay window. Both attempts finish outside Nessie's
database transactions. After two failures, renewal retains its existing
transient `503` behavior.

Definitive refusals, rate limits and redirects do not retry. A generic `400`
from configuration discovery is transient: only explicit `INVALID_REFRESH_TOKEN`
or authentication `401`/`403` ends an ordinary renewal's family. Subject, epoch,
team-switch and token-reuse checks remain enforced by the session parser and
refresh-family finalizer; a transport retry grants no additional authority.
The 60-second local cookie replay barrier is unchanged for a request first
presenting an already-rotated token. A request admitted while its predecessor
was live captures that row and admission time in server-local memory. If a
concurrent renewal wins during upstream I/O, the admitted request may converge
after 60 seconds under the family lock. It must still prove the deterministic
successor chain, unchanged family binding, unexpired predecessor and successor,
and live original assurance custody. This exception is never client input and
does not admit a new late replay; that replay still revokes the family.

## Production incident, 2026-10-13

At 08:09:06 UTC, two refresh requests from the Nessie host reached new UOA
instances. They completed successfully after 17.29 and 28.36 seconds, exceeding
Nessie's former ten-second timeout. UOA's token records advanced at 08:09:23
and 08:09:34, while the corresponding Nessie Windows and Mac desktop families
retained their earlier upstream credentials. At 08:25:13 and 08:36:13, the
next renewals failed with `INVALID_REFRESH_TOKEN`; UOA security-revoked the
families and Nessie required sign-in. Their expiry dates were still in November.
The coincident billing background-cycle logs were not the refresh caller.

At 20:20:06 UTC, a separate logout followed a successful renewal. UOA's
`/org/me` check failed with `400 CONFIG_FETCH_FAILED`, internally diagnosed as
`CONFIG_URL_NETWORK_ERROR` / `AbortError`; Nessie translated it to access
revocation and answered concurrent requests with `403`. Production's generic
error body omitted the diagnostic code, so classification cannot depend on it.
Request admission now treats `400` configuration failures and `408`/`429`
timeouts/rate limits as unavailable, denying the request with `503` while
keeping the saved session. Token renewal likewise preserves its family on a
generic `400`, while explicit invalid-token and authentication refusals still
require sign-in. Both browser and desktop use these boundaries.

## Focused verification

Run with an exclusive, migrated test database:

```sh
DATABASE_URL=… TZ=UTC pnpm exec turbo run test:auth-refresh --filter=@nessie/api --concurrency=2
```

The transport regression honors the real abort signal while delaying a response
for 28 seconds. Other cases cover a committed rotation's lost response,
truncated JSON, `5xx` recovery, bounded persistent failures, and non-retryable
refusals and redirects. Existing session tests verify subject/epoch/team gates;
the PostgreSQL suite verifies concurrent family rotation and user revocation.
The error suite covers named and production-redacted configuration failures;
authorization tests verify that the next live UOA read can recover after them.

`test:refresh-original` on `@nessie/api` also runs
`uoa-refresh-original-postgres.test.ts`: two requests pass live preflight, one
commits, and a controlled clock advances 70 seconds before the other completes.
The suite checks convergence and retained custody, then a new late replay's
revocation, plus revoked original proof and expired, tampered or revoked
successors. Run it with the same database and timezone requirements.
