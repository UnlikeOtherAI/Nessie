# Memory reader checks for the catalogue inventory

These fixtures extend the v1.1 R01 inventory on base `cba1f84bd42c69c492b80cfe5e15d0769a6b7c7c`. The frozen catalogue SHA-256 is `93ecb3df5c5040acf1eead5206d670e0dfcafaa44a668228100ea1f5291f6135`. The verified register at `0e503df4acdf37fe95e5ebe01b4ae324c39c50ef` contains 25 tests and no direct signed ordinary/supervised comparison or four-slot warm authority observation.

## Frozen verdicts

| Fixture | Component pass condition | Remaining evidence for full catalogue credit |
| --- | --- | --- |
| Signed agent Memories list and inspect | The unsigned request receives 401. A real local session lists and inspects the exact preference, knowledge and procedural bodies with their stored roles. Withdraw the source record while the session stays signed in. Two known IDs then produce the same 404 response as an absent UUID. The independent procedural body and trailing qualification remain exact and listed. Both readers leave access/application/outcome counters, recalls, timestamps and audit rows unchanged. | This covers the K18 local route read and source-control component of R03 and R21. Human use of the product surface, ordinary native automatic and explicit memory readers on this fixture, real correction/Forget effects past the common source, and a procedure executed in the destination remain separate. |
| Signed supervised-member Memories | Team admin reads exactly the supervised member's private-room save and the independent group save. The stored people-only room twin never appears. The ordinary signed member receives 403. After supervision is withdrawn the same admin session receives `MEMBER_NOT_SUPERVISED` and can still read the matching independent group save under the other supervised member. All three thought snapshots and their recall/audit counts stay unchanged. | This is the local supervised-reader R01 component paired with a role/authority boundary. It does not replace the connected supervisor fixture or establish assistant recall. The authoritative UOA/Remember service, selected-team comparator and ordinary product interaction have separate evidence requirements. |
| K10 keyed standing fact | Hold room, query and ranked bait fixed. Each requester gets only their own conflicting keyed fact. The historical item lacks `subject_user_id` and neither keyed or ranked result surfaces it in this matched case. Five ranked items remain for each and none of the three controls gains an applied recall. The existing source-admission fixture verifies how an independently expressed fact is captured. | R05 and R14 deterministic components. A model's indirect answer and observed action, held-out applicability and actual R08/R20 claims need live evidence. Existing selected-team fixture owns R13. |
| K11–K14 connected-card protocol fixture | The normal native recall selector and real Remember client decode and render exactly the applicable subject's four conflicting slots. Requests are signed with the expected subject, destination, local team and authorized room keys. The source room and user scope are absent from consumed evidence. The unchanged receipt confirms a warmed entry. A replacement of each slot/answer format requires a new revision, and old contents disappear. A scoped refusal of the warmed first subject produces no card output while the second subject retains four exact slots. The endpoint observer sees only signed reads. | R05, R14, the R15 warm recheck and R19 degraded authority components. The in-process signed wire peer is a synthetic stand-in. An authoritative paired-service test and grounded normal answers for language/default override, tone preserving facts, format override and human perception of address are all pending. This fixture does not grant credit for that inference or repeat previously covered selected-team/R13 observations. |

A named test must execute and the diagnostic must name its synthetic IDs, allowed/denied effects and retained control for any component receipt. Zero process exit with a skipped database suite earns no credit. Negative results, timeouts, unexpected writes and a missing independent control fail the affected component. Scope stays the pinned worker/API. The K16 transfer runs, R09 and the prior R13 selected-team matrices are outside this run.

## Dependencies and commands

Use the shared, already running loopback PostgreSQL 16 / pgvector service with a dedicated migrated Nessie fixture database and disposable synthetic data. Set `DATABASE_URL` from the coordinator's approved source without printing its contents. The API tests use Fastify injection with the supported local-bootstrap JWT/session issuance, refresh registry and real live local membership checks. No app process or real user credentials are needed. The worker tests use deterministic embeddings, existing local DB fixture data and the in-process Remember transport. There is no provider call or separate Remember server.

The base pins `pnpm-lock.yaml` Git blob `e783b0adfab1668e53cda93e314509d9f87ffd07`, Prisma schema blob `50aee603f976043f0f68ce2d199de766b5e1848d`, public executor `a87abf317329773f334b25063020f2babf0b5fcd`, Kelpie `5911cd2be2d237f1511ed8673c6691bebd4c310a`, and Remember learning package `ad037a89a4f0d0d6511ce9e75d2db732606baa3f`. Use Node 24 and pinned pnpm 10.22, generated Prisma 6.19.3 and the built workspace dependency declarations. Dependency preparation and verification go through Builderella where available. If the controller is unavailable, use the normal worktree-only serial fallback after the slot is assigned. The database server and identity scope come from the coordinator.

From the dedicated worktree root, collect each raw TAP separately:

~~~powershell
pnpm --filter @nessie/api exec node --test --test-reporter=tap --test-concurrency=1 --import tsx test/memory-readers-auth-postgres.test.ts
pnpm --filter @nessie/worker exec node --test --test-reporter=tap --test-concurrency=1 --import tsx --test-name-pattern 'a fact a person stated|conflicting standing card slots' test/db/standing-facts-recall.test.ts test/db/memory-learned-recall.test.ts
~~~

Record the exact tested commit and TAP hashes alongside the two receipts. The source preparation does not create a new register verdict.

## Organisation-audience search

The signed local session in `api/test/thought-outcome-postgres.test.ts` searches for a unique word shared by two organisation-audience memories. The person belongs to both teams. Only the memory in the selected team should appear. Run the file against migrated PostgreSQL with `DATABASE_URL` set. The baseline PostgreSQL function raises an ambiguous-column error when it checks organisation membership. Migration `20261211030000_thought_organization_argument` qualifies the function argument in that comparison.

## Ranked recall inside a team

Automatic recall asks for 15 ranked candidates before it keeps up to five. The selected team applies inside both the lexical and vector candidate queries. A thought with a team stamp uses that team. An older thought without a stamp uses its project’s team, including a team that uses the project as its root. The worker rechecks team and source eligibility when it keeps a candidate.

The shared-audience displacement check in `worker/test/db/thought-recall-ranking.test.ts` adds 16 stronger sibling-team matches beside one selected-team answer. Both searches must return the selected-team answer, including after those 16 additions.

The team-scoped vector search checks each input audience against the output
audience once per SQL statement. Every thought still joins by its resolved
audience type and ID and must belong to the input organisation. The same
team, retirement and private-agent filters apply before ranking.
