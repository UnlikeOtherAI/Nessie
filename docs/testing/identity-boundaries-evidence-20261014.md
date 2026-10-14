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

Private artifact repair compared SHA256 for all 64 source files and package
metadata against the passing boundary worktree's pinned `@deep/agent`, identity
and memory packages. Only genuine compiled `dist` artifacts were copied into
this worktree's ignored dependencies; no stubs, cross-worktree links or tokens.

Migration `20261014223000_team_status_activation_scope` applied successfully to
the exclusive database (602 migrations). The actual PostgreSQL regression now
passes sibling-team presence/status isolation, active legacy handoff, competing
team claims, five edit/activation races, concurrent different-template activation
inside one team and clear isolation. Templates, rules and schedules are retained.

N03 remains incomplete: the canonical profile adapters have passing pinned
transport fixtures, but consumer retirement and the neutralization migration
are not delivered. See the [remaining migration](../plans/2026-10-14-uoa-identity-retirement.md).
Browser verification belongs to the admin owner; these results do not claim
production-provider, native bundle or rendered-flow verification.
