# UOA availability investigation

The four HTTP 500 responses in the assigned 28 October window were Prisma
transaction failures. The logs contain no HTTP 429 for those four requests.
A focused production-base PostgreSQL regression now proves the cross-pool
lock cycle with a passing control. The narrow UOA repair is pushed for review;
candidate verification, release and live acceptance remain separate gates.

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

## Measured source mechanism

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

The production-base PostgreSQL run below reproduces this source mechanism.
The existing same-pool checkout guard deliberately permits cross-pool reads,
so it does not detect this cycle. Increasing timeouts, replaying token POSTs,
downgrading writer locks or returning stale authority would leave the cause
unrepaired.

The regression uses the actual `/org/me` route and confidential
exchange with separate production-sized Prisma pools and a disposable database.
A barrier pauses the reader after its shared user lock, starts two exchanges
at the exclusive lock, then resumes the reader's admin lookup. The repaired
path must complete all three operations while retaining exact current epoch,
domain, team, assurance and one-use assertion checks.

The candidate in UOA commit `da95d352991e6d1031fe88781324ce0dba8f5295`
uses one shared-epoch-pinned admin transaction for the complete `/org/me`
projection, with every authority, assurance, role, policy, directory, invitation
and self read explicitly receiving it. UOA's RLS §10.15 documents the narrow
bootstrap exception. Explicit ACTIVE membership and lifecycle predicates bound
directory reads; ordinary product data APIs keep tenant RLS. Candidate tests
are authored but not yet executed.

## Production-base PostgreSQL proof

Maxis verified regression-only source
`a3893f65545a6640ff20b7c56d1bed8c7adc9a4a`, whose production inputs match
deployed base `f744cc177c974ad21e81647e9da20163a6dd12e3`. It used the assigned
`D:\Worktrees\uoa\ars-1028` worktree and disposable PostgreSQL 16 database
`uoa_ars_20261028`, with the production app/admin caps of three/two.

Lint, Prisma generation and the two API package prerequisite builds passed.
The first cold run failed its suite before either case executed. Its helper's
`unexpected_green` label is rejected: the actual report has `success=false`,
failed suites and two skipped cases. Those files remain immutable.

The warmed `warm-20261028T200222264Z` run completed one passing control and
one expected failing contention case, with no skipped cases. The control
verified real runtime RLS roles, same-proof GET reuse and one-use POST exchange.
The contention case measured `{sharedReaders:1, adminReaders:0, waitingWriters:2}`
before releasing the reader. `/org/me` then returned 500 where 200 was required,
with sanitized `P2028` errors on that read and both exchanges.

The files live in `D:\BuildArtifacts\uoa\agent-reliability-20261028`:

| File | SHA-256 |
| --- | --- |
| `warm-20261028T200222264Z-manifest.json` | `36f52ee2a80ce8d0d75e3e41d8b6338a53a24461e4a961c2fb89e27ae2bde542` |
| `warm-20261028T200222264Z-vitest.json` | `0df99bf99fbe33d49c309435dafe8abe45d73e7bfdcd45408a94ef2bbcc4a395` |
| `warm-20261028T200222264Z-regression.log` | `afbcb292bb9274e7d41c21925450742210f41cff0006c334008e17dd30fdb418` |
| `source-proof.json` | `5a7e4dee7cdae7b5ce349ff3f453149b40fa684a8511ac993696aae6c81961e2` |

The read-only refresh after reproduction confirmed `origin/main` remains
`f744cc177c974ad21e81647e9da20163a6dd12e3`; no newer implementation of the
affected path exists there. Cloud Run still reports `uoa-auth-00349-fxk` as both
latest ready and latest created, with the same image digest recorded above.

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

The source repair is pushed on UOA branch
`codex/agent-reliability-uoa-20261028` for coordinator/Astra review. The next gates
are candidate lint/typecheck/focused regressions on a newly assigned serial
Maxis slot, the UOA repository's green release workflow, and live recovery/denial
evidence under coordinator authority. The worker created no PR and made no live
state change. This 75-second window
does not establish that all 36 original authority failures share one cause.
