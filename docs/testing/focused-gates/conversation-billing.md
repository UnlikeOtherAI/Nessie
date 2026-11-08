# Conversation project billing scope


Run `test:run-billing-origin` through Turbo on `@nessie/db`, `@nessie/runtime`,
`@nessie/worker` and `@nessie/api` with an exclusive migrated `DATABASE_URL`,
`TZ=UTC` and the hosted test encryption ring. The database admission cases
distinguish session, agent and conversation projects, cover uncapped and capped
admissions and project-free Clients rooms, and refuse five first-admission
scope mismatches. Home admission cases compare the SQL guard with the canonical
owning-team resolver for explicit project owners, legacy anchors and tied anchor
creation times; hidden placement and sibling teams are refused without capture.
They preserve actor/UOA authority and restart roots. Pending
drain and steering cases retain the selected team, scope queued execution to
the conversation project, and keep ticket, reminder and Clients wakes separate
from human messages and capped turns. Worker
cases cover orchestration, continuations and agent conversation launches with
the full admission-scope fixture. The preclaim instruction-recovery case retains
its original job, actor and cap while normalizing an ambient project, skips a
mismatched source, and keeps terminal requests excluded. Runtime cases refuse organization, team,
project, UOA-team and owner mismatches and prove immutable physical/root origins.
API cases exercise the existing Restart doorway with an ambient session project
and retain the failed run; this is new admission, never a replay or rewrite of
the terminal queue job. The home-team regressions also exercise private/global
agent handoffs and drains, dashboard and outcome workers, email reply delivery,
knowledge amendments and body release, CFO document homes, scheduled delivery
retry, API webhook/manual pending drains, board manager briefs, access-wait
resume, Designer Continue in chat, manual-fire dedupe namespaces and delegated
card continuation. Internal-event and document-trigger wakes in a team's shared
room admit with the room's owning team, never the channel root's hidden
`Channel.teamId`; the newsletter follow-up and document-trigger suites cover them. Ordinary retry fixtures record their
agent's actual project/team; a missing selected team is never inferred at drain.

The home-admission checks above do not establish complete financial-origin or
run-budget capture for homes. The existing financial-origin trigger still joins
the physical `Channel.teamId`; a hidden placement team without the matching UOA
binding can therefore leave that origin absent. This admission correction does
not change that trigger, backfill historical proof or claim physical/root budget
coverage for those homes. Existing captured origins remain immutable and paid
dispatch still rejects a mismatch.
