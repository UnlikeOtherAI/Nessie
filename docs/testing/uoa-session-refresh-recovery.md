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

Definitive refusals, rate limits and redirects do not retry. Subject, epoch,
team-switch and token-reuse checks remain enforced by the session parser and
refresh-family finalizer; a transport retry grants no additional authority.
The 60-second local cookie replay barrier is unchanged.

## Production incident, 2026-10-13

At 08:09:06 UTC, two refresh requests from the Nessie host reached new UOA
instances. They completed successfully after 17.29 and 28.36 seconds, exceeding
Nessie's former ten-second timeout. UOA's token records advanced at 08:09:23
and 08:09:34, while the corresponding Nessie Windows and Mac desktop families
retained their earlier upstream credentials. At 08:25:13 and 08:36:13, the
next renewals failed with `INVALID_REFRESH_TOKEN`; UOA security-revoked the
families and Nessie required sign-in. Their expiry dates were still in November.
The coincident billing background-cycle logs were not the refresh caller.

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
