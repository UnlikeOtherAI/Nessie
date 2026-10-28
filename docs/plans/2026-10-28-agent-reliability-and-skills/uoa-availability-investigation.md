# UOA availability investigation

The four HTTP 500 responses in the assigned 28 October window were Prisma
transaction failures. The logs contain no HTTP 429 for those four requests.
Source inspection identifies a plausible cross-pool lock cycle; a focused
PostgreSQL reproduction is still required before treating that mechanism as
proven or changing UOA source.

## Verified scope and revision

The read-only investigation covers Cloud Run service `uoa-auth`, project
`gen-lang-client-0561071620`, revision `uoa-auth-00349-fxk`, from
`2026-10-28T16:04:00Z` through `2026-10-28T16:05:15Z`. The bounded query returned
420 records, below its 2,500-record limit. Only fixed diagnostic fields were
retained. Request bodies, headers, tokens, emails and raw payloads were never
printed or saved.

The revision serves image digest
`sha256:81cdbad0595d291124e724fdb342c5f292c04d2ad24d22619732971f5e5258eb`.
Artifact Registry ties that digest to source commit
`f744cc177c974ad21e81647e9da20163a6dd12e3`. The clean read-only source checkout
was `93bc79bb13e22fb8ab8f8fc867af56a2013768ca`; the inspected route, tenant
authority guard, tenant plugin, confidential exchange and refresh-lock files
have no diff between those revisions.

The window reproduces the original request counts:

| Endpoint | HTTP 200 | HTTP 500 |
| --- | ---: | ---: |
| `GET /org/me` | 231 | 1 |
| `POST /auth/token` | 1 | 3 |

## Internal failures

All four internal errors are `PrismaClientKnownRequestError`, code `P2028`.

| Logged at UTC | Application request ID | Sanitized class | Source frame |
| --- | --- | --- | --- |
| `16:04:25.198755` | `req-9v2` | Interactive transaction acquisition timeout | `routes/auth/token-exchange.js:111:19` |
| `16:04:25.199925` | `req-9v4` | Interactive transaction acquisition timeout | `routes/auth/token-exchange.js:111:19` |
| `16:04:28.196549` | `req-9v3` | Interactive transaction not found while acquiring the canonical user lock | `services/refresh-session-lock.service.js:9:5` |
| `16:04:28.214181` | `req-9v1` | Expired interactive transaction: 5,000 ms timeout, 5,062 ms elapsed; `OrgMember` | `services/org-context.service.js:26:27` |

Cloud Run request records supply these independent trace references:

| Request started at UTC | Endpoint | Duration | Trace |
| --- | --- | ---: | --- |
| `16:04:22.800794` | `/org/me` | 5.412961043 s | `ee2ce249b661d1489790c5e94883a513` |
| `16:04:22.822642` | `/auth/token` | 2.375629321 s | `9b2d7cd3bb83dd8d0891b1b8f53d94fc` |
| `16:04:22.830617` | `/auth/token` | 5.364510713 s | `568488cd5987f240f5f19c6caea785c9` |
| `16:04:22.832428` | `/auth/token` | 2.366007710 s | `0d0dcb87d3a5b114c5301c1f843f41df` |

Application records do not carry Cloud Trace fields. Their timing and stack
frames correlate with these request endings, but the logs do not provide a
direct request-ID-to-trace join. The two acquisition failures cannot be
individually assigned to their near-simultaneous traces with certainty.

The other application errors in this window are HTTP 503 service-unavailable
classes: three product API bulkhead refusals and eight billing provider
failures. Their source frames distinguish them from the four transaction
failures. The latest observed `/org/me` success began at
`16:05:14.996944Z`; this is historical recovery evidence, not proof of a repair.

## Source mechanism to reproduce

`API/src/routes/org/me.ts` opens an app-pool tenant transaction through
`request.withTenantTx` with a shared user epoch lock. The tenant authority
guard and subsequent platform-role, product-policy, cross-product directory
and pending-invitation reads check out connections from the global admin
pool while that shared lock remains held.

`API/src/services/confidential-token-exchange.service.ts` opens an admin-pool
transaction, then acquires the canonical exclusive user/domain epoch locks.
With the documented production limits of three app connections and two admin
connections, two exchanges for the same user can occupy both admin connections
while waiting for the reader's shared user lock. The reader then waits for an
admin connection held by those writers. Prisma's default transaction timeout
ends the cycle with the observed expiry and acquisition failures.

This is a high-confidence source explanation, not yet a measured reproduction.
The existing same-pool checkout guard deliberately permits cross-pool reads,
so it does not detect this cycle. Increasing timeouts, replaying token POSTs,
downgrading writer locks or returning stale authority would leave the cause
unrepaired.

The proposed regression uses the actual `/org/me` route and confidential
exchange with separate production-sized Prisma pools and a disposable database.
A barrier pauses the reader after its shared user lock, starts two exchanges
at the exclusive lock, then resumes the reader's admin lookup. The repaired
path must complete all three operations while retaining exact current epoch,
domain, team, assurance and one-use assertion checks.

An implementation decision remains pending. One candidate is a single
shared-epoch-pinned admin transaction for the `/org/me` authority and directory
projection, with every admin read explicitly receiving that transaction.
This would need a narrow documented exception to UOA's existing tenant-client
rule; it must not become a general RLS bypass for product data APIs.

## Subject assertions and bounded GET retries

The current `/org/me` assertion path is
`resolveOrgUserClaims` → `resolveSubjectAssertionClaims` →
`verifyConfidentialSubjectToken`, followed by current shared-epoch and exact
org/team checks. Neither that path nor its credential/assurance registry
consumes the assertion `jti`. A still-valid 60-second assertion can therefore
authenticate a bounded GET retry. Signature expiry, live credential epoch,
membership, assurance and domain checks still run on every request.

The confidential `POST /auth/token` exchange separately calls
`consumeConfidentialAssertion` inside its issuance transaction. Its `jti` is
one-use across instances and must not be automatically replayed. No token POST
or live authenticated request was sent during this investigation.

## Evidence and remaining gates

The writing worker's ignored `.nessie/uoa-availability/safe-log-proof.json`
contains the sanitized records. Its SHA-256 is
`e32dc5bb2cad8c8f8f7aa93220a63e26b64f202e70382b42674ccbe4bd7557b7`.
The fixed-field extraction script's SHA-256 is
`48be29674f90572e651393e0b87557b165c388fc439e52a90ea7b2c5d52b1e8f`.
The coordinator must copy and hash both files outside the removable worktree
before cleanup.

No heavy job has run and no upstream source has changed. The remaining gates
are the bounded-pool reproduction, reviewed narrow implementation, focused
regressions on Maxis, the UOA repository's green release workflow, and live
recovery/denial evidence under coordinator authority. This 75-second window
does not establish that all 36 original authority failures share one cause.
