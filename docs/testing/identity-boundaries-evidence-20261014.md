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
| 3bad86800 | Historical-author gate: 73/75 passed, two PostgreSQL fixture setup failures, zero skips/cancellations; 35/36 Turbo tasks, 31 cached, 4m57.646s. Both failures preceded projection: standard channels lacked a project reference. Actual team-admin, dashboard, mcp-manage and worker dependency builds passed. |
| d2f766728 | Narrow recovery: 5/7 passed, two setup failures, zero skips. Supplying the project reference exposed the standard-channel slug requirement. The complete handoff read fake removed the optional-display TypeError notices. |
| b59c30d1b | Narrow recovery: 7/7 passed, zero failures/skips/cancellations; 36/36 Turbo tasks, 35 cached, 9.38s. Both real PostgreSQL author cases and all five handoff cases passed. API typecheck: 36/36 passed, 31 cached, 1m36.926s. |
| 9c5aacd7a (reviewed agent-card source ccb2f9091 merged with parent 9aff8ab29) | Agent-card people: 28/28 passed, zero failures/skips/cancellations; 36/36 Turbo tasks, 35 cached, 1m11.637s. API typecheck: 36/36 passed, 35 cached, 45.416s, including the actual API compiler. |
| 6c4660553 (exact Git tree of reviewed parent 85032ef02) | Machine-access/shared historical people: 22/22 passed, zero failures/skips/cancellations; 36/36 Turbo tasks, 4 cached, 5m36.396s. API typecheck: 36/36 passed, 4 cached, 5m39.466s. Both gates compiled the required changed dependency chain; source remained frozen. |
| aac330978 (exact Git tree of reviewed parent 946098204) | DM/PA participant display: API 27/27 and schemas 2/2 passed, zero failures/skips/cancellations; 37/37 Turbo tasks, 4 cached, 5m10.01s. API typecheck: 35/36 passed, 4 cached, 5m12.441s; three branded-ID Set lookup type errors in the new channel projector. |
| 363d99101 | API typecheck: 36/36 passed, 35 cached, 37.815s after explicitly typing the DM lookup as Set<string>. This is a type-only correction; the preceding 29 passing runtime cases were not repeated. |
| 2a3295cff (exact Git tree of reviewed parent 8f80070d7; tree fb3c6f91927ed2b369a5c309616b2c276ca69ac8) | Ticket/source display: API 30/30 and team-admin 3/3 passed, zero failures/skips/cancellations; 37/37 Turbo tasks, 31 cached, 1m53.153s. API typecheck: 36/36 passed, 31 cached, 1m37.855s. Source remained frozen through both gates. |
| 269da1aa9 (exact Git tree of reviewed parent d5ea98ea5; tree af9d283e8e96cb527d57fd22e1cdafb3e777fa08) | Call person display: API 11/11 and schemas 1/1 passed, zero failures/skips/cancellations; 37/37 Turbo tasks, 4 cached, 4m43.286s. API typecheck: 36/36 passed, 4 cached, 4m56.72s. Both gates used the normal required dependency chain with source frozen. |

The call gate passed canonical/null/former/target-404 names, original-org/viewer
provenance, deduplication, viewer refusal and retryable outage. Pure API mapping
has no User profile joins; bound human/group-DM captions are structurally neutral
and product/local captions remain intact. Committed display performs no external
profile read; optional metadata failure retains accepted product facts with a
neutral caption, while known foreign scope stays forbidden.

Both real PostgreSQL HTTP cases passed: admission refusal precedes profile I/O,
the admitted GET uses original proof, replaced proof is denied, and a real cancel
acknowledgement does not depend on profile availability. Caller/participant/
invite IDs, revision/action facts, original start time and meeting URI are kept;
legacy User names and stored DM labels are unchanged. Genuine local no-IdP GET
and acknowledgement names passed. Existing call state/idempotency/race and signed
invite-action regressions plus the nullable incoming-event contract also passed.

No fixture failed and no failed records or schemas were deleted/reset. All owned
compiler/test processes ended before explicit slot release; the intentional SSH
helper and exclusive 606-migration database remain available. No earlier broad,
worker-runtime, native, DM or machine gate was repeated. Admin incoming attempt,
scope/revision/ring and rendered evidence is separately owned and recorded in
[the Admin ledger](admin-audit-remediation.md). Shared call-start, realtime/push
profile copies and their background-writer retirement remain explicitly open.

The ticket/source gate passed ordinary canonical/null/former/target-404 names,
original viewer proof and task/source provenance checks, private-agent
concealment and per-projection owner deduplication. The unchanged default worker
mode, local no-IdP display, neutral committed acknowledgements without external
profile I/O, sanitized optional metadata failure and MCP refusal/retryable-outage
cases passed. The real PostgreSQL fixture retained its old local User name and
task assignment/title while returning canonical null presentation. Existing task,
comment, attachment and private-work route cases passed in the same focused gate.

No fixture failed and no failed records or schemas were deleted or reset. Owned
compiler/test process inventory was empty before explicit slot release; the
intentional SSH helper and exclusive database remain available. Only the API and
team-admin focused tasks and API typecheck ran; no broad worker/native/DM/machine
suite was repeated. The Admin owner's separate controlled rendered-flow evidence
and pending owner-specific checks are in [the Admin ledger](admin-audit-remediation.md).
Raw task/source profile joins, worker/background consumers, writers and migration
remain explicitly open N03 work; these 33 passing cases do not retire them.

The DM/PA focused runtime gate verifies canonical/null/target-404 people,
original proof and channel membership, refusal/outage, deduplication, group
and local no-IdP presentation. The actual channel-list group-key regression
passed with canonical and null labels; it does not supply a precomputed group
flag. The real PostgreSQL case passed neutral generic ACK/omitted participant
projection, admitted null display, retained stored labels and unchanged message
history. Existing channel visibility, PA presence, DM creation and recency cases
passed in the same run. The two schema cases preserve unresolved participant
and PA binding/principal references.

Both gate sources were frozen during execution. The compiler-only correction
changes no runtime behavior; only the failed API compiler task was repeated,
with its normal cached dependency prerequisites. No fixture failed and no
failed records or schemas were deleted or reset. Owned compiler/test processes
ended before explicit slot release; the intentional SSH helper and exclusive
database remain. Admin consumer/render/cache-merge verification is recorded
separately; neither these server checks nor the type-only fix completes wider
N03 mirror/writer/background/provisioning retirement.

The expanded gate passed deferred compatible/incompatible cold-read,
repeated-refusal and exact verified-recovery regressions. Compatible cold
requests wait for one signed read before returning canonical metadata;
incompatible subject/org/team/epoch proofs perform independent admission.
Twenty repeated refused reads remain 403 without another upstream call, and a
renewed proof cannot clear the old proof's refusal. A verified exact-proof
login/rotation restores its own entry. All affected account, landing, host,
funding and directory fixtures use the exact proof they hold. The earlier
42-case result remains a separate, narrower checkpoint.

The historical message-author gate passed authority, original-org/viewer,
null/retired/404, refusal/outage, bounded-concurrency and committed-outcome cases.
Its two PostgreSQL fixtures then passed in the narrow recovery gate after their
standard-channel setup was corrected. That run verifies HTTP refusal/outage/
recovery, unchanged legacy rows and content, stable author references, and local
no-IdP names/images. The five handoff cases passed with the complete scoped read
fake. The unchanged 73 passing cases were not repeated. The final API compiler
gate passed on b59c30d1b; the earlier 103-case result remains a separate checkpoint.

The later agent-card gate verifies canonical/non-English/null waiting labels,
unchanged respondent eligibility, stable resolver IDs, chat-answer attribution,
target-only 404, viewer refusal, dependency outage and local no-IdP names. Its
real PostgreSQL case retains stale User fields and original message content while
showing canonical/null presentation. Existing chat-answer, choice, browser-field
and model-replacement flows passed in the same 28-case run. No earlier message,
profile or full identity suite was repeated. Source stayed frozen during both
gates, and all owned compiler/test processes ended before the slot was released.
That checkpoint supplied server/runtime and compiler results only. Subsequent
rendered-card proof is recorded separately in the Admin ledger linked below.
Wider N03 writer/migration/background retirement remains open.

The subsequent 22-case gate verifies the extracted shared resolver on existing
message/card authority fixtures, plus trigger author/ended-by, executor policy
list and ticket-session attribution. Original viewer proof, exact organization,
nullable/canonical/former/target-404 names, refusal/outage, bounded deduplication,
stable owner keys and local no-IdP behavior passed. The new real PostgreSQL case
retains stale local names and original policy IDs/state/digest while returning
canonical null; existing historical policy/session HTTP routes also passed.
No fixture failed, so the failure-retention path was not exercised by this run.
Its source retains failed records and logs stable IDs, with unconditional client
disconnect. No failed records or schemas were reset or deleted.

The compiler/test process inventory was empty before explicit slot release;
the intentional SSH database helper and exclusive database remain available.
The 75/103/156-case broad gates and native/UI suites were not repeated. Admin's
separate controlled HTTP/headless card and Computers presentation evidence is in
[the Admin ledger](admin-audit-remediation.md); it is distinct from these server
authority and PostgreSQL checks. The legacy trigger setup renderer stays retired.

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

## Clients historical assignee GET verification — 2026-10-15

Frozen source `428383ab338440221cdc8d75ce87a3f281a7e568`, tree
`b7497689603f05718d6cc7b90ee029d6501ee426`, exactly matches parent
`27e013883`. The allocated serial run used Maxis Windows, normal Turbo
prerequisites, concurrency one, maximum 5 GiB Node heaps, `TZ=UTC`, the hosted
CI test encryption ring and exported `DATABASE_URL` for the exclusive
`nessie_audit_identity_20261014` database through the existing SSH port 55456.
The database already had 606 applied migrations; no migration/schema/source
change or regeneration was needed for this run.

| Check | Result | Turbo tasks | Cached | Time |
| --- | --- | --- | --- | --- |
| `test:comms-assignee-display --filter=@nessie/api --concurrency=1` | 8/8 tests, zero skips/failures/cancellations | 36/36 | 35 | 13.167 s |
| `typecheck --filter=@nessie/api --concurrency=1` | Pass; API compiler executed | 36/36 | 35 | 41.092 s |

The seven helper cases verify original org/viewer proof, stable deduplicated
references, canonical/null/former/unresolved display, local no-IdP names, empty
pages, foreign provenance refusal and sanitized provider refusal/outage.
The eighth case actually executed PostgreSQL and registered both Clients GET
routes with the shared API error handler. Its display transport alone was
stubbed. Both list and detail retained the assigned user ID, row, topic,
revision and manager action under canonical null, returned explicit sanitized
403/503 envelopes on refusal/outage, recovered without losing assignment and
read genuine local names without another external request. PostgreSQL case
duration was 2,595.0636 ms; total test runtime was 9,405.1291 ms.

API `tsconfig.json` includes production `src` only: the typecheck covers the
changed routes/services and does **not** establish static typing of test files,
including N42/reorder tests. Their own focused runtime/lint evidence remains
separate. No earlier identity, call, ticket, N42, reorder, ordinary broad, browser
or native suite was repeated; no UOA execution was performed.

Raw logs are durable outside the removable worktree, under
`C:/Users/ondre/.codex/audit-evidence/identity-20261014/`:

- `clients-assignee-428383ab3.log`, SHA256
  `087756966B7E4AD81BAFAA948A8D9B75C55D1E7448F7DAC82304776A42774AF3`.
- `clients-assignee-typecheck-428383ab3.log`, SHA256
  `243A1044F360E8987B797A2F478A271CFD0756D27EDCD5B9C92157B875D79511`.

Both commands exited zero. The owned compiler/test process inventory was empty
before explicit ALL-CHILD slot release; no server was started. The exclusive
database and intentional SSH helper remain. No failed fixture was deleted or
reset; the successful producer fixture cleaned up normally. Failure retention
is present in source but was not exercised. Admin null-state/rendered evidence
is maintained separately in [the Admin ledger](admin-audit-remediation.md).
This bounded reader pass does not close broader N03 writers, background readers,
Clients message/preview copies, moderation authority or the storage migration.

## Clients human message author GET verification — 2026-10-15

Frozen source `b2ecbb58f080f4aea4c7d1c70d3d0083d27546d8`, tree
`6497c34a169af0876853fab561b04f5b5f7546fa`, exactly matches reviewed parent
`7228ba4c5`. The allocated serial run used Maxis Windows and normal Turbo
prerequisites with concurrency one, maximum 5 GiB Node heaps, exported
`DATABASE_URL`, `TZ=UTC` and the hosted CI test encryption ring. The exclusive
606-migration identity database and existing SSH port 55456 were reused.

| Check | Result | Turbo tasks | Cached | Time |
| --- | --- | --- | --- | --- |
| `test:comms-message-display --filter=@nessie/api --concurrency=1` | 6/6 tests, zero skips/failures/cancellations | 36/36 | 4 | 4m46.507s |
| `typecheck --filter=@nessie/api --concurrency=1` | Pass; API compiler executed | 36/36 | 4 | 5m33.141s |

Five helper cases verified deduplicated original-viewer reads, canonical null
without snapshot resurrection, retained author IDs/content, former/renamed and
unresolved targets, foreign-org refusal, local no-IdP display, sanitized
refusal/outage, and separate customer/provider/product-agent authority.
The actual PostgreSQL case registered detail, cursor history and sender GETs
with the shared API error handler. It read 201 retained messages across all
three entry points and continuation cursors, checked one historical read per
page rather than per message, preserved null author labels and stable ordering,
returned explicit 403/503 on refusal/outage, recovered, then verified genuine
local display with no external lookup. Stored human snapshots remained unchanged.
The PostgreSQL case took 9,709.093 ms; total test runtime was 17,089.4365 ms.

API typecheck covers production `src` only, not static typing of test files.
Normal dependency builds/typechecks ran as prerequisites; no prior focused
suite, ordinary broad suite, browser/native suite or UOA action was repeated.
Latest-message content previews have no author fields and were not expanded.
Admin renderer/browser evidence remains separate in
[the Admin ledger](admin-audit-remediation.md).

Durable external raw logs under
`C:/Users/ondre/.codex/audit-evidence/identity-20261014/`:

- `clients-message-b2ecbb58f.log`, SHA256
  `FE9858E7F8244D98F065760AA7587B08AD54FCF1DC7EAF3C12D00594BDCB1272`.
- `clients-message-typecheck-b2ecbb58f.log`, SHA256
  `81A875BC70488FB09C3793658F952036E15D9D625F11445A2957EA3EF939E259`.

Both sessions exited zero. Before ALL-CHILD slot release, the process inventory
was empty for this worktree's compiler/test command lines and observed wrapper
ancestry; this is an ownership-scoped check, not a claim about other agents'
jobs. No server was started. The successful fixture cleaned up normally; no
failed data was reset or deleted and failure retention was not exercised. The
exclusive database and intentional SSH helper remain. N03 writer/background,
moderation-purpose authority and stored-copy migration dependencies remain open.

## Announcement confirmation display verification — 2026-10-15

Frozen source `68dd914c3bf35fddb74d392db8c6477b5cd35838`, tree
`6ffa35e2238518b5ffb8a34da0126ce09915f1ae`, exactly matches reviewed parent
`9698b4feff6538b5455ae368ba296233a4425657`. The allocated serial Maxis Windows
run used normal Turbo prerequisites, concurrency one, maximum 5 GiB Node heaps,
exported `DATABASE_URL`, `TZ=UTC` and the hosted CI test encryption ring.
The existing exclusive 606-migration identity database and SSH port 55456 were
preserved, but these scoped fixtures use fakes: **no PostgreSQL or live UOA
coverage is claimed**.

| Check | Result | Turbo tasks | Cached | Time |
| --- | --- | --- | --- | --- |
| `test:announcement-confirmation-display --filter=@nessie/api --concurrency=1` | 3/3 tests, zero skips/failures/cancellations | 36/36 | 35 | 5.168s |
| `typecheck --filter=@nessie/api --concurrency=1` | Pass; API compiler executed | 36/36 | 35 | 45.726s |

The accepted roster parsers leave an absent/null name absent without inventing
`Member`. The bound status producer, with an injected accepted live audience,
retains nonmaterialized UOA subject keys and canonical nullable/renamed display
while preserving the current eligible-roster/frozen-receipt intersection and
reminder facts. The genuine local status test calls the actual local recipient
producer over a scoped Prisma fake and retains locally owned names. Total test
runtime was 3,512.5757 ms. These cases do not validate network authentication,
database durability or the broader announcement/confirmation lifecycle.

API typecheck covers production `src` only, not static typing of test files.
No earlier Clients gate, broad announcement suite, UI/native suite or UOA action
was repeated. The bound audience producer, eligibility, optional alert references
and receipt/reminder actions were not modified; the response alone now preserves
null instead of an English fallback. The existing **View confirmations** consumer
needs its separate nullable rendering verification under the Admin owner.

Durable raw logs under `C:/Users/ondre/.codex/audit-evidence/identity-20261014/`:

- `announcement-display-68dd914c3.log`, SHA256
  `D40BEDD2BAA0321598CF005E2DFA334F16A7558452294E134384A40159967787`.
- `announcement-display-typecheck-68dd914c3.log`, SHA256
  `4BD8841A5F913F1A71A8E5707C7C3E1526751FFFADE628396C16B3FB5DCFA26A`.

Both sessions exited zero. The inventory was empty for this worktree's owned
compiler/test command lines and observed wrapper ancestry before explicit
ALL-CHILD slot release; no server was started. No database fixture was created,
deleted or reset. Broader N03 writers/background consumers, moderation authority
and stored-copy migration remain open.

## Invitation alert read-projection verification — 2026-10-15

Frozen source `359316f546216363145eb8c7c1ef380c1a90fac4`, tree
`0836516c27510459d634e93686cb2d6175f7bae4`, exactly matches reviewed parent
`f817f2ffb`. The allocated serial Maxis Windows run used normal Turbo
prerequisites, concurrency one, maximum 5 GiB Node heaps, exported
`DATABASE_URL`, `TZ=UTC` and the hosted CI test encryption ring. The existing
exclusive 606-migration identity database and SSH port 55456 were retained.
These fixtures use scoped Prisma fakes and pinned fake HTTP: **no PostgreSQL or
live UOA validation is claimed**.

| Check | Result | Turbo tasks | Cached | Time |
| --- | --- | --- | --- | --- |
| `test:invitation-alert-display --filter=@nessie/api --concurrency=1` | 8/8 tests, zero skips/failures/cancellations | 36/36 | 4 | 4m26.965s |
| `typecheck --filter=@nessie/api --concurrency=1` | Pass; API compiler executed | 36/36 | 4 | 5m0.908s |

The focused cases verify original-recipient subject/org/team/epoch assertions
through the pinned request helper, one pending-invite read per page, canonical
current/null/verified-empty display with stable action/history references,
missing/partial/malformed/duplicate/foreign-context responses, conflicting
invite-target provenance, refusal/outage without copied fallback, and genuine
local/no-invitation paths without HTTP. The registered GET case exercises actual
alert metadata decoding, scoped list/total, response schema, private/no-store
success/error headers, refusal/outage/partial failures and recovery. Missing old
display fields do not erase valid invite/org/team/expiry action references.
The registered GET fake case took 70.3514 ms; total test runtime was
3,573.0827 ms. These tests do not prove real database persistence, upstream
deployment/provisioning or invitation acceptance.

API typecheck covers production `src` only, not static typing of test files.
No earlier Clients/announcement suite, ordinary broad suite, UI/native suite,
writer/reconciliation operation or UOA action was repeated. Admin's existing
shared invitation row/label nullable rendering requires separate verification;
the writer's copied payload fields and eventual storage retirement remain open.

Durable raw logs under `C:/Users/ondre/.codex/audit-evidence/identity-20261014/`:

- `invitation-display-359316f54.log`, SHA256
  `BD99E7EE0462C917BF3D5587BB05559E0B9717D99B7514E68A9C457AD0ECD879`.
- `invitation-display-typecheck-359316f54.log`, SHA256
  `79CEE8CDAB27122DD37174FB815F209D124F1C0506494E142594A935D4671A05`.

Both sessions exited zero. The inventory was empty for this worktree's owned
compiler/test command lines and observed wrapper/descendant PIDs before explicit
ALL-CHILD slot release; no server was started. No database fixture was created,
deleted or reset. The database/tunnel remain. Broader N03 identity-authority,
background, moderation-purpose and migration dependencies remain open.

## Shared call-start result minimization verification — 2026-10-15

Frozen source `651d47d43cb04a783f405f09e7d77b91174475ec`, tree
`c582adfb7247c35cce05c20892b215fd56033d39`, exactly matches reviewed parent
`8c4eed5af`. The allocated serial Maxis Windows run used normal Turbo prerequisite
chains, concurrency one, maximum 5 GiB Node heaps, exported `DATABASE_URL`,
`TZ=UTC` and the hosted CI test ring. The existing exclusive 606-migration
identity database and SSH port 55456 were retained; the new test uses a scoped
Prisma fake and creates no database fixture.

| Check | Result | Turbo tasks | Cached | Time |
| --- | --- | --- | --- | --- |
| `test:call-start-facts --filter=@nessie/team-admin --concurrency=1` | 1/1 test, zero skips/failures/cancellations | 17/17 | 16 | 10.424s |
| `typecheck --filter=@nessie/api --concurrency=1` | Pass; shared package, worker and API compiler tasks executed | 36/36 | 31 | 1m35.398s |

The actual start/provider/transaction/queue producer ran over a scoped fake.
It refused a starter or nested invitee/participant profile relation, retained
scalar invitation order and call/provider/time/room/revision facts, rechecked
organization/channel membership inside the transaction and enqueued the same
timeout and per-invite ring facts. Case duration was 1.8814 ms; test runtime
was 8,935.8553 ms. This is not PostgreSQL, live provider or UOA evidence.
Production typecheck includes no test-file static typing. No earlier call suite,
broad test, UI/browser/native suite or UOA action was repeated.

Durable raw logs under `C:/Users/ondre/.codex/audit-evidence/identity-20261014/`:

- `call-start-facts-651d47d43.log`, SHA256
  `90D5A00F649748C6D342FCA30FE20E7298881B9D3D53C416F228F603269CA665`.
- `call-start-facts-typecheck-651d47d43.log`, SHA256
  `9841111DEFB02061A0F4EF5878A26F9C1144012A7704813A2707F0FC91443E16`.

Both sessions exited zero. Owned node/pnpm/Turbo/compiler/test command lines and
observed wrapper ancestry were absent from the process inventory before explicit
ALL-CHILD slot release; no server was started. No failed data/schema was reset
or deleted; the database/tunnel and unrelated processes remain. Realtime/push
copied caller/channel presentation, shared/background membership authority and
stored-copy retirement remain open. This pass does not close N03.

## N-11 selected-team credential targets — registered-route PostgreSQL proof

The directly relevant `mcp-credential-routes`, `mcp-credential-audit` and managed
instance fixtures do not prove selected-team org-shared credential principal
containment: their actors have no selected team. The earlier foreign-user
pre-vault rejection and no-team instance tests are not acceptance evidence for
sibling user/team/project/channel/agent targets in a selected team.

`api/test/mcp-credential-selected-team-postgres.test.ts` now authors one focused
registered GET/PUT/DELETE PostgreSQL fixture for the existing integrated
`credentialPrincipalAccess` guard. The local org owner belongs to both fixture
teams/projects/channels but selects team A. A real org-shared instance has
overrides for own-user, same-team user/team/project/channel/agent and own-org
configuration, plus matching sibling-team targets. List must return only the
authorized set without vault refs; every sibling PUT/DELETE must be 404 before
vault writes or any override/audit changes. Authorized PUT/DELETE and retained
sibling rows are checked against the real database. All principal/access
predicates use PostgreSQL, not a fake that returns selected IDs regardless of
the actual `where`. Only the secret vault and rate-limit counter backend are
fakes; no provider or UOA operation is called or claimed.

All fixture IDs are allocated before setup. A failed run logs and preserves its
records; only fully successful execution cleans up its own catalogue, agents,
organization and people, and every path disconnects. No existing failed data or
schema is removed/reset. The exact gate is `pnpm exec turbo run
test:mcp-credential-targets --filter=@nessie/api --concurrency=1`, with normal
`^build`, exported exclusive migrated `DATABASE_URL`, `TZ=UTC` and CI test ring;
test caching is disabled. After parent review, the allocated focused run passed
1/1 with zero skips on the frozen source below. No production change or new
authority was needed. This local principal-target proof does not establish
live UOA admission or close the broader identity/UOA retirement.

Frozen source `1a154999d4af462d8ee9e79ab65c4fb2577a6326`, tree
`dd5b24ed2cb86856238789c8378b0bc1474519f4`, exactly matches reviewed canonical
`46e9b37e15dc1961dae6e820769e6c213257cc5e`. The run used the allocated Maxis
Windows slot, normal Turbo `^build`, concurrency one, maximum 5 GiB Node heaps,
exported `DATABASE_URL`, `TZ=UTC` and the hosted CI test ring. A read-only Prisma
check compared the existing database's applied migration names/checksums against
all source migrations: 606 applied / 606 source, no unfinished/missing/extra
migrations and no checksum differences. No migration, reset or schema change ran.

| Check | Result | Turbo tasks | Cached | Time |
| --- | --- | --- | --- | --- |
| `test:mcp-credential-targets --filter=@nessie/api --concurrency=1` | 1/1 actual PostgreSQL case, zero skips/failures/cancellations | 36/36 | 31 | 54.86s |

The PostgreSQL case took 5,420.213 ms; total test runtime was 11,754.7568 ms.
It verified seven authorized principal configurations and five sibling targets
across real registered list/PUT/DELETE routes. Sibling refusals retained the
exact override rows and produced no vault write or successful mutation audit;
authorized writes/deletes and the remaining sibling records passed. List did
not disclose sibling configuration or opaque vault references. The successful
fixture cleaned up normally. No failed fixture path was exercised and no
failed record/schema was removed or reset.

The durable raw log is
`C:/Users/ondre/.codex/audit-evidence/identity-20261014/mcp-credential-targets-1a154999d.log`,
SHA256 `DE077935DBE0FE9499C4CF6884697FB910D9F5198261870E9C40B44452AE7457`.
The gate exited zero; an ownership-scoped process check found no identity-tree
node/pnpm/Turbo/compiler/test command lines or observed gate-window wrapper/
descendant PIDs before explicit ALL-CHILD release. No server was started; the
exclusive 606-migration database and baseline SSH port 55456 remain.
No production typecheck, earlier identity/call/invitation suite, broad suite,
browser/native/UI or live UOA/IdP check was repeated. This test-only change
establishes local selected-team principal containment, not static typing of
test files or acceptance of unverified upstream identity contracts.
