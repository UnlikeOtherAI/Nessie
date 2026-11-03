# Session token mechanics

The [authentication contract](authentication.md#43b-session-token-contract-jwt)
owns the session fields and authority. `api/src/auth/session.ts` uses `jose`
for asynchronous signing and verification, with an explicit HS256 allowlist
and `typ: JWT`. Secret bytes remain UTF-8, so existing correctly formed HS256
sessions keep working. Imported HMAC keys are reused in a bounded four-secret
cache; verification performs no key discovery or network call.

Every admitted token has exactly three compact segments and typed finite
`exp`/`iat`, nonempty scope/subject/session/provider identifiers, a supported
provider type, string roles, and a valid optional `tv`, `pv` and immutable UOA
proof. Unsupported critical headers and unencoded payloads fail closed.
`jose` also enforces registered time claims on ordinary admission.

Logout deliberately accepts an expired access token to identify its exact
session. It uses `compactVerify` to authenticate the signature and the same
claim schema before reading `sub`/`sid`; access expiry does not waive signature
authentication. Live refresh-session revocation, `User.tokenVersion`, UOA
membership and UOA credential epochs retain their existing authority. The
library supplies token mechanics only.

## Verification and performance

Run `test:jwt-auth` through Turbo on `@nessie/api` with a migrated
`DATABASE_URL`. It includes legacy-signature compatibility, malformed claims
and headers, key reuse, exact-session logout, refresh/revocation and UOA/team
request admission. Gmail Pub/Sub verification is covered by the same gate.

After building that dependency closure, compare the actual request-admission
service against an earlier revision with:

```sh
node --import tsx api/scripts/benchmark-jwt-admission.mjs --baseline-ref <commit>
```

The benchmark asserts the same live session, revocation, membership and UOA
calls in both revisions, then measures sequential and concurrency-16 latency,
throughput and CPU. Its database and UOA collaborators resolve asynchronously
with fixed data. It excludes HTTP, PostgreSQL and upstream network latency;
its results do not establish end-to-end request latency.

On 2026-10-16, Windows Maxis with Node 24.19.0 compared this implementation
against `9f9e25f79` in three alternating rounds of 5,000 sequential and 10,000
concurrent admissions. Imported HMAC keys were cached in the candidate.

| Measurement | Previous HMAC implementation | jose implementation |
| --- | --- | --- |
| Sequential mean | 8.60–11.43 µs | 37.97–42.46 µs |
| Sequential p95 | 9.5–15.1 µs | 72–83 µs |
| Sequential CPU per admission | 6.2–9.4 µs | 34.2–46.8 µs |
| Throughput at concurrency 16 | 113,406–127,109 admissions/s | 52,059–55,563 admissions/s |
| p95 at concurrency 16 | 132–169 µs | 307–341 µs |

The change adds about 0.03 ms to mean sequential admission and 0.06–0.07 ms
to its p95 in this fixture. Sequential CPU work increases roughly four to
eight times; saturated concurrency-16 throughput drops about half. These
are measurable costs, even though the absolute sequential increase is below
0.1 ms. Production request latency and network-bound capacity remain
unmeasured; these results do not claim that the migration preserves them.

Token mechanics are a small part of an admitted request in a UOA-bound
organisation; UOA round trips dominate. On 2026-11-03 production paid three
serial UOA phases per selected-team request (about 1.1 s). Admission now reuses
the human admission's bounded verdict: one assurance validation and one
`/org/me` per identity per recheck window (at most sixty seconds), with roles,
the selected-team check and Me's directory and profile served from that one
answer ([request admission](../standards/uoa-session-assurance.md#request-admission)).
Local token, session and custody checks stay per request. Every response's
`Server-Timing` header reports `admission` and `uoa` durations, so production
cost can be read from the browser's network panel. The benchmark script above
predates this change and the removed UOA directory cache; it does not run
against the current tree.
