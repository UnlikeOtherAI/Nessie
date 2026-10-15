# Identity boundary verification evidence

Portable jobs ran locally on Maxis with Turbo concurrency 1 and a 5 GiB heap.
Database suites used an exclusive PostgreSQL database in the existing Fedora VM
container over an SSH tunnel; `DATABASE_URL` and `TZ=UTC` were exported.

| Revision | Actual result |
| --- | --- |
| d72acfece | Runtime 9/9, team-admin 11/11, MCP 42/42 passed, zero skips. Worker build stopped on missing private package artifacts; API/worker tests not reached. |
| 5b1654b17 | Worker build passed; worker 7/7 and shared 9/11/42 tests passed, zero skips. API 132/147 passed, 15 failed, zero skips. Failures identified duplicate presence binding, unnecessary empty-directory assertion, incomplete scoped fixture and unrealistic EOF counter. |
| c9a346015 | API 155/156 passed, one failed, zero skips. All prior failures, final replay/catch/late-pending/no-later-event cases and original-proof organization-wide doorway cases passed. Real N09 activation exposed the old organization-wide active-status unique index. |
| ef5912e1a (source 7f2354250) | API 156/156 passed, zero failures/skips; 36/36 Turbo tasks, 35 cached, 2m25.842s. API typecheck passed all 36 tasks, 6 cached, 7m19.702s, including actual worker/API checks and the required dependency chain. |
| 9ddb9213e | Profile-consumer gate: 41/42 passed, one failure, zero skips. All required dependency builds, including worker, passed; the unbound-team avatar miss overwrote private/no-store with the old cache header. |
| 9dd8a6a84 | Profile-consumer gate: 42/42 passed, zero failures/skips; 36/36 Turbo tasks, 35 cached, 23.817s. API typecheck: 36/36 passed, 4 cached, 5m21.97s, including actual worker/API checks. |
| b6edaa3b8 (reviewed parent ec4c74b21 merged with 2e63f1d4c) | Expanded profile-consumer gate: 103/103 passed, zero failures/skips/cancellations; 36/36 Turbo tasks, 35 cached, 54.894s. API typecheck: 36/36 passed, zero cached, 4m44.088s. All 606 exclusive-database migrations applied; genuine Prisma 6.19.3 generation passed in 5.12s. |

The expanded gate passed deferred compatible/incompatible cold-read,
repeated-refusal and exact verified-recovery regressions. Compatible cold
requests wait for one signed read before returning canonical metadata;
incompatible subject/org/team/epoch proofs perform independent admission.
Twenty repeated refused reads remain 403 without another upstream call, and a
renewed proof cannot clear the old proof's refusal. A verified exact-proof
login/rotation restores its own entry. All affected account, landing, host,
funding and directory fixtures use the exact proof they hold. The earlier
42-case result remains a separate, narrower checkpoint.

The subsequent historical message-author tranche has authored authority,
original-org/viewer, null/retired/404, refusal/outage, bounded-concurrency,
committed-outcome and two real-PostgreSQL HTTP/local-mode fixtures. Its focused
`test:message-author-authority` runtime and API compiler gate remain pending;
the earlier 103-case and compiler results do not verify this later source.

Private artifact repair compared SHA256 for all 64 source files and package
metadata against the passing boundary worktree's pinned `@deep/agent`, identity
and memory packages. Only genuine compiled `dist` artifacts were copied into
this worktree's ignored dependencies; no stubs, cross-worktree links or tokens.

Migration `20261014223000_team_status_activation_scope` applied successfully to
the exclusive database (602 migrations). The actual PostgreSQL regression now
passes sibling-team presence/status isolation, active legacy handoff, competing
team claims, five edit/activation races, concurrent different-template activation
inside one team and clear isolation. Templates, rules and schedules are retained.

The profile-consumer gate verifies fresh self fields beside unchanged stale
local rows, nullable names, missing/replaced/cross-org original proof, sanitized
refusal/outage/recovery and local no-IdP behavior. The existing account route
uses each held refresh family's original proof, retaining cookies and sibling
accounts on refusal. Canonical self/exact-org avatar requests carry actual
signed subject assertions in headers, return no bytes on refusal and preserve
private/no-store on successes, errors and misses. This is pinned transport and
HTTP admission evidence, plus a real selected-team PostgreSQL fixture; it does
not claim a live upstream production connection.

N03 remains incomplete: current self, signed-in accounts and human avatar GET
consumers now use canonical authority, but historical/hierarchy/background
consumers, remaining profile writers, invalidation coverage, client durable
caches, avatar PUT/DELETE cutover and the neutralization migration remain open.
See the [remaining migration](../plans/2026-10-14-uoa-identity-retirement.md).
Browser verification belongs to the admin owner; these results do not claim
production-provider, native bundle or rendered-flow verification.
