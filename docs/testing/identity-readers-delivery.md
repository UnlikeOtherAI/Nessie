# Identity reader delivery

This backend slice is assembled on `4a0120f0c5ccda2ea14af5c93e08dace60846a9f`.
It includes invitation display, announcement confirmation display and selected-team
MCP reach/credential principals. No U3 self/account/avatar or historical readers,
moderation, background writers/invalidation, data migration or audit retirement
snapshot is included.

## Contracts and reachability

- The bell's existing invitation row consumes nullable `metadata.teamName`,
  `orgName` and `invitedBy`. Stable invitation/org/team ids and expiry survive
  absent labels. The registered alerts GET performs a side-effect-free admitted
  original-recipient `/org/me` projection; see [alerts](../standards/user-alerts.md).
  A slice-local `InvitationAlertDisplayError` preserves the established
  `UOA_DIRECTORY_ACCESS_REVOKED`/`UOA_DIRECTORY_UNAVAILABLE` response codes
  without importing the held directory refresh/cache machinery.
- The inline `AnnouncementConfirmationControl` opens the existing status panel.
  Its person DTO must accept `displayName: string | null`; stable identity and
  receipt/reminder fields are unchanged. The existing current ACTIVE roster and
  frozen receipt intersection remain the membership authority.
- Existing Apps detail/instance credential routes use one selected-team reach
  predicate. Owning an organisation or belonging to both teams does not expose
  a sibling team's credential principals. Invalid sibling mutations return 404
  before vault or audit writes; see [MCP connectors](../standards/mcp-connectors.md).

The shared schema and backend response changes are the prerequisite for the
Admin owner to update the two existing nullable-label consumers. This source
checkpoint alone is not a completed UI delivery; the parent coordinates the
consumer integration and headless rendered journeys.

## Focused verification

With an exclusive migrated `DATABASE_URL`, UTC, the hosted test encryption ring
and bounded build concurrency exported, run through the normal Turbo path:

```sh
pnpm exec turbo run test:identity-readers-delivery --filter=@nessie/api --filter=@nessie/mcp-manage --concurrency=1
```

The API gate includes eight pinned fake-HTTP invitation cases (including the
registered GET), three announcement producer/parser cases with scoped Prisma
fakes, one real-Postgres registered GET/PUT/DELETE credential regression, and
the existing actual PostgreSQL app-connection recovery consumer case plus its
typed-401 classification test.
The credential-principal case selects team A while its owner belongs to A and B, checks all seven
allowed and five sibling principal targets, retained rows, secret-reference
nondisclosure, exact audit writes and zero vault writes on denied mutations.
The MCP gate covers selected-team role/reach, credential selection, app
connection consumers and active autonomous channel scope. Its bound-caller
regression refuses to consult a local owner row when current delegated role
authority is missing. `lead` retains its established admitted admin mapping;
worker provisioning passes the selected team and normalized live role through
OAuth admission. A missing role in a bound organisation denies even personal
and organisation/system scope; an autonomous agent needs an active exact-team
channel rather than a synthesized human role. Fakes are not live UOA or
Postgres evidence.
The gate also includes the unchanged MCP `app-connection-recovery.test.ts`
consumer family, distinct from the API's PostgreSQL recovery file. It retains
the disconnect refusal when a local actor's stale owner claim disagrees with
the current local member row, including the assertion that nothing was deleted.

The first allocated combined-tree attempt stopped during a prerequisite build;
its exact failed-run evidence is below. Earlier audit evidence belongs to its
original frozen trees and does not validate this assembly. The reviewed corrected
tree subsequently passed the focused gate, actual worker build and API
production-source typecheck recorded below. Preserve both retained databases
and all failed fixtures. No running server or embedded worker was started here.

Source self-review checked that the full principal guard and product predicates
accompany the Postgres case, all additions preserve stable action/receipt keys,
the invitation projector has no writes/cache/reconciliation, and no held U3
directory refresh or unrelated OAuth public-origin refactor was imported.
The follow-up correction includes the complete scoped `5769e9a0a` guard
dependencies. The credential roster helper returns only stable `userId`
references: no unused display-name/role projection or local profile selection.
Its existing ACTIVE pagination, original signed proof and local membership
conditions remain unchanged. The no-local-owner and missing-active-channel
regressions and their app fixture update are included in the focused task.
Two preserved recovery consumers also pass selected team/current role to OAuth
admission; masked recovery credential submission supplies complete resolved
access to the secret writer. The focused API task includes the existing
`app-connection-recovery.test.ts` unchanged to exercise presenter/state and
credential submission together. Typed-401 classification and failed fixture
retention semantics stay intact. No recovery fixtures or behavior were replaced
at this checkpoint.
Changed code files remain under 500 lines. Source review and
`git diff --check` passed; neither is a behavioral pass.

## Combined-tree attempt — 2026-10-15

Frozen source `c24a2c5ac87b7b4658f7b6ba72f2a654b5d32eb1`, tree
`5b396ee4ed3c93a10316035d039492e7d3d8ff8a`, was clean and pushed before
runtime. The sole allocated job ran locally on Maxis with serial Turbo,
`TURBO_CONCURRENCY=1`, 5120 MiB heaps, UTC, exported isolated `DATABASE_URL`
and the hosted test encryption ring. No browser, Admin or native check ran.

For a reused worktree, run the normal
`pnpm --filter @nessie/api prisma:generate` prerequisite against its frozen
source schema before normal Turbo builds. This generates only the local client;
it does not replace the exact read-only database migration preflight or authorize
a database migration/reset. Generation waited for parent review and a new
allocation after the failed attempt below; the successful rerun is recorded later.

Read-only preflight of the released `nessie_documents_delivery_20261015`
database on Fedora's existing `liveness-pg`, through retained SSH port 55456,
matched all 605 source migrations: missing 0, extra 0, checksum differences 0,
unfinished 0, duplicate 0, other database sessions 0. The retained original
606-migration database and Boundary's SSH port 55446 were unchanged. No
migration, reset, schema change or fixture deletion ran.

The normal focused Turbo gate started at `13:56:18.4449820Z` and exited **2**
at `14:00:19.7166468Z`: 28 successful / 31 total tasks, 4 cache hits,
4m0.644s. Its first failure was `@nessie/knowledge#build`, reporting
TS2353/TS2339 for missing `DisclosureGrant.knowledgeVersionId`, `teamId`,
`contentHash`, `basisHash` and the version/audience unique selector. A bounded
source comparison confirmed the local generated Prisma schema still had the
old message-only model while the reviewed source schema had these document
fields. No production change was made. The existing normal
`@nessie/api prisma:generate` repair was identified but not executed after the
failure; the chain stopped for parent review.

**No test process started**: executed tests 0; no TAP skipped/filtered totals
were emitted. The worker build was not reached and the subsequent API
production-source typecheck did not start. This attempt proves neither test
behavior nor a successful worker build/typecheck.

At `14:01:01Z`, the recursive release audit of root PID 50180 and its recorded
PowerShell/pnpm/node/Turbo/cmd/compiler/conhost wrappers found no remaining
owned descendants. Both retained tunnels remained listening (55446 PID 35564;
55456 PID 50340). The parent received an explicit ALL-CHILD release; no runtime
allocation is retained by this evidence checkpoint.

Full logs and diagnosis are outside the checkout under
`C:/Users/ondre/.codex/audit-evidence/identity-readers-delivery-20261015/`:

| Artifact | SHA-256 |
| --- | --- |
| `migration-preflight-c24a2c5ac.log` | `5A1B355A9DAF65C108ECD1708E0059058163AF6AC160538AFB6A0399000C0163` |
| `gate-c24a2c5ac.log` | `56C1F20E04A78A9C484BD87A0A9B0B0692832FF49ADE868A429615CB9A415E4B` |
| `gate-failure-diagnosis.json` | `84758917EC2209F6C6B4068924A70834EFD8EE1C2D1CB24E4AE42A35E0D465DE` |
| `release-after-gate-failure.json` | `987AB85035441FC5E6870B4AF783538FD18ACB9F60A6A8C70314C920DCCC3A52` |

## CI line-length correction

Parent-provided complete logs for CI run `38746646931` independently report
`packages/mcp-manage/src/mcp-tool-access.ts:71`: line length 125 exceeds 120.
That same lint error failed Lint job `116462438627`, Build `116462438718`
and Production Image app `116462438611`. Complete log hashes were checked
locally; the parent's initial empty capture is retained separately.

Only the owning project's `where` object line was wrapped. Removing whitespace
from the before/after source produces identical text: no predicate, assertion
or authority changed. The authorized file-scoped command
`pnpm exec eslint packages/mcp-manage/src/mcp-tool-access.ts --max-warnings 0`
exited **0**, with no output. Its empty output pipeline created no raw file;
the observed command/exit and source comparison are recorded in the complete
result manifest. This is a scoped lint pass, not a full CI/build/test pass.
Prisma generation, focused tests, worker build and API typecheck were not
retried. The prior ALL-CHILD release and retained database/tunnel state stand.

Additional artifacts in the same external evidence directory:

| Artifact | SHA-256 |
| --- | --- |
| `ci-38746646931-116462438627-complete.log` | `1F0CED634C27520A45F4AD8E1A0D1435E6BB504EB0AE007D148C9EE43714E20D` |
| `ci-38746646931-116462438718-complete.log` | `DA898B34D10E00AE650112683C56391E609F3304298B8264BE03893C65947901` |
| `ci-38746646931-116462438611-complete.log` | `1B33A4E00A0687E108CED1C3F9304A113F9DBD72367C8504528285F41E1E82D3` |
| `mcp-tool-access-scoped-lint-result-complete.json` | `5420DC2944C4970EB73589DEA36311B83074CA733CB836EC3F0CB00FC552D45A` |

## Current membership authority correction

The same CI run's executors job `116462438190` reported an additional
MCP consumer failure in its MCP segment: 539 tests, 538 passed, 1 failed,
0 skipped. In
`packages/mcp-manage/test/app-connection-recovery.test.ts`,
`disconnecting reads the live membership rather than a stale actor role`
expected a refusal before deletion; supplying the actor's stale owner claim
made the shared resolver skip the genuine local membership read. The complete
raw log is preserved as `ci-38746646931-116462438190-complete.log`, SHA-256
`45DBD2DBCAF3C6FAAE9103344DD67D9EFEA567C0D5F3B00EBAB0D2CD5668681B`.

The resolver now determines the organisation binding before choosing its
authority. Unbound local mode always uses the active local membership row,
regardless of supplied actor role; missing/deactivated membership denies every
scope. Bound UOA mode uses only the admitted current role and refuses omitted
or null standing without reading local membership. Team reach is derived only
after that decision. The actual disconnect test and its no-deletion assertion
are unchanged and its entire consumer file joins the focused MCP gate.

`instance-selected-team.test.ts` now names the correct authority explicitly:
local-owner reach is tested against current local membership, local demotion
and revocation defeat stale owner/null/omitted actor claims, and bound UOA
owner/member demotion and absent/null standing are tested with a bound
organisation whose local-role accessor fails if called. Scope, list and OAuth
denial assertions remain; no test is weakened to accept the stale-owner write.
At this source checkpoint, runtime waited for parent review and a new freeze;
the later allocated generation, test and typecheck results follow below.

Self-review confirmed the shared resolver is the authority-selection owner;
the management presenter/write still reuse it, current local demotion cannot
be overridden by a supplied actor claim, and bound resolution never reads a
local role mirror. Missing local membership now fails before scope derivation.
No endpoint, U3 reader, profile fallback, database mutation or additional UI
was introduced. The unchanged actual consumer file retains every case.
Changed source remains below 500 lines (`mcp-instances.ts`: 473).

File-scoped ESLint over `mcp-instances.ts`, `app-connection-management.ts`
and `instance-selected-team.test.ts` exited **0** with no output;
`git diff --check` passed. This does not claim test execution or a typecheck.
The external result manifest `mcp-local-authority-scoped-lint-result.json`
has SHA-256
`D17537DB3354141C93658A63F1EA7B9499BBD555C0788411B854ED076476D3EB`.
The prior failed local/CI artifacts, released allocation, retained databases
and tunnels are unchanged.

## Successful corrected-tree verification — 2026-10-15 UTC

After parent review and a fresh sole Maxis allocation, source
`68394420c3f2da750d905ca4d73ee27b16f7049c`, tree
`694af79f114f9f3bd96d734cb21dd8d130f38823`, was clean and pushed before
runtime and remained unchanged throughout it. The existing exact 605-migration
read-only preflight above was retained; no database schema change intervened.
The same released isolated database and SSH 55456 were reused. UTC, exported
`DATABASE_URL`, hosted test encryption ring, concurrency 1 and 5120 MiB heaps
were applied through the normal package/Turbo commands.

| Stage | Actual result |
| --- | --- |
| `pnpm --filter @nessie/api prisma:generate` | Exit 0, `14:12:06.6050946Z`–`14:12:13.5652555Z`; generated Prisma Client 6.19.3 from the frozen source schema. |
| Focused API + MCP `test:identity-readers-delivery` | Exit 0, `14:12:41.4386107Z`–`14:15:56.9899618Z`; Turbo 37/37 successful, 28 cached, 3m14.934s. |
| Normal API `typecheck` with `^typecheck` intact | Exit 0, `14:16:11.7821086Z`–`14:22:30.8145809Z`; Turbo 36/36 successful, 4 cached, 6m18.365s. |

The generated-client DMMF explicitly contains `DisclosureGrant.knowledgeVersionId`,
`teamId`, `contentHash`, `basisHash` and the version/audience unique selector.
This repairs the stale local generated artifact; no production-source workaround,
database migration or reset was used.

The focused MCP gate executed **75/75 passing** tests (27,871.0934ms),
including the unchanged actual stale-owner disconnect refusal and every local
and bound authority case. API executed **14/14 passing** tests
(36,803.6912ms): eight pinned fake-HTTP invitation cases, three announcement
producer/parser cases, typed-401 classification, and both real-Postgres consumer
cases. The actual recovery case took 15,365.0354ms; the registered selected-team
credential GET/PUT/DELETE case took 4,576.8859ms. Total **89 passed, 0 failed,
0 skipped, 0 filtered**, with no test-name filter. These are scoped fake-provider
and database results, not live UOA/provider evidence.

The gate's normal `^build` performed an **actual cache-miss worker build**
(`19707b99c10e7a0b`) in this owned worktree, using the bounded production
`tsc -p tsconfig.build.json`, before API tests began. It was not built again.
The subsequent API check covers production `src/**/*.ts`/`src/**/*.d.ts`
and the normal dependency typechecks; it does not claim static typing of API
test fixtures. No browser, Admin, native, old broad suite, call-start or held
U3 execution ran in this allocation. Admin rendered-consumer proof remains
with the parent before delivery.

At `14:23:18.7511335Z`, before writing this evidence, the parent received
ALL-CHILD release. Recorded gate root 46168 and typecheck root 65460,
PowerShell/pnpm/node/Turbo/cmd/compiler/conhost ancestry, PID creation times
and owned-path engine/runtime searches had **remaining `[]`**. SSH 55446
(PID 35564) and 55456 (PID 50340) remained listening with their original
command lines. No allocation is retained. Both databases and earlier failed
fixtures/logs are preserved; successful tests used their normal scoped fixture
lifecycle, with no manual cleanup or alteration of failed rows.

Raw artifacts remain outside the checkout in the same evidence directory:

| Artifact | SHA-256 |
| --- | --- |
| `prisma-generate-68394420c.log` | `CAC02E6C48BB07109279EF80C7E6FB1363B1F243108E0956CCD82090221FBB7B` |
| `prisma-verified-68394420c.json` | `1BB407E35396B7CBD38082CA4B8D7EB610BE638B0CB542A4D0D1CF85FF4F7482` |
| `gate-68394420c.log` | `976F7D7E0DC3728709AAA78DE2488F044719BF71E866419B55112E5D9755F42B` |
| `api-typecheck-68394420c.log` | `7C5FE98034812432E968918825BEF59F55D9942DDAFABC4FF333C4DCD17013BC` |
| `release-68394420c.json` | `4CC2B0EBB2119346C710B8A6641ECB3E8056381C015291AC327BDDB3F152AAEB` |
| `run-68394420c-summary.json` | `BBBAF3491B3F897963C3EBAD5B132ED71408BD32116722D997EE73B7ABFC0184` |

Evidence self-review matched package totals, worker build provenance and
production-source typecheck scope to the retained raw logs, and retained the
earlier failed attempts without relabelling them as passes. Only this guide
changes after the runtime freeze; generated artifacts stay untracked. Source,
test cases and database schemas were not edited during verification.

## Deferred call-start dependency

The reviewed call-start profile-join removal cannot land independently here:
base `api/src/services/calls.ts` `mapCallRecord` reads `startedBy.displayName`,
`participant.user.displayName` and `invite.user.displayName`; the calls POST
maps the returned row directly. Removing those joins needs the held U3 neutral
mapper and post-commit display projector first. The removal and its producer
test are omitted together; no replacement mapper or fallback is introduced.
