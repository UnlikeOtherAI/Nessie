# Tranche D follow-up handoff from Minis

Code through `d94f9c2e3b`, branch `t3/agents-fast-d`. Merged the requested
integration base `078d734bb5` in `ce818282f9`. Implementation is ready for the
orchestrator's integrated qualification. Package tests, the strict HTTP budget
test and browser suites have **not run** under the current verification rule;
no passing result for them is claimed.

## Follow-up implementation

- E's first seam is `d2d38f10be`:
  `findEntitledAgentWithPreparedScope(prisma, agentId, scope, options = {})`.
  The supplied prepared scope is used for entitlement, includes and activity.
  `findEntitledAgent` is its thin prepare-and-call wrapper.
- E's second seam is `7cde41c576`: `prepareAgentEntitlementScope(prisma, scope,
  verified?: LiveEntitlements)` checks `liveEntitlementsMatchReader` for the
  exact organisation, person and selected team. A UOA result supplies the current
  manager role and brands the scope without consuming the actor again. The
  omitted-third-argument path retains its previous preparation.
- `AgentsList` calls `useAgentList(search, !useOverlayLayerCovered())`. Its
  generation-scoped key is covered by record-change invalidation; SQL owns the
  resulting order and footer. E owns the `/page` prewarm connection.
- Slim paging compiles the **canonical** Prisma entitlement into parameterised
  SQL using Prisma's model metadata. No second audience predicate is maintained.
  Unsupported operators fail closed. The ordinary selected-team and system
  tiers are disjoint bounded index streams joined with `UNION ALL` and merged
  by `list_sort_name, id`. The cursor tuple is an index condition inside each
  stream. Search retains escaped, case-insensitive name/role substrings.
- Common organisation/deletion/privacy fences enclose the audience once.
  Removing only structurally identical implied predicates avoids repeated
  website anti-joins and their member-count JIT cost. Shared channel/ownership
  audience clauses remain intact.
- Owner hydration uses one bounded SQL read, including caller proof custody.
  The existing live display resolver, exact-team identity checks, canonical
  assertion and bounded display cache still own UOA display data. UOA-owned
  profile mirrors never provide a fallback.
- Availability reads grants, bindings, hosts, computers, shares, resources,
  settings and standing-sign-in references as page-bounded sets in one SQL
  statement. The existing projector determines which rows reach its authority
  gate; paused, unshared and unconfigured rows do not admit their model owners.
  All required original owners/host custodians then use one application batch,
  with two set reads around canonical human admission to recheck exact stable
  references and custody. Standing alternatives stop at the first admitted
  proof. Matching caller admission is reused within its original deadline.
- This read-only projection returns no execution or mutation token. The locked
  preparation/consumption paths retain their existing authority checks. Shared
  structural source/principal checks were extracted for both paths. JSON table
  decoding preserves opaque product JSON, native dates and exact bigint epochs.
- The whole HTTP test now asserts six queries at 1/25/100 rows for ordinary,
  mixed, 100 distinct configured local sources, and real bound-owner resolution
  with encrypted custody and a counting UOA stand-in. The hosted configured
  cases assert exactly six statements and no duplicate current-owner UOA read;
  paused rows assert four. These are **test assertions, not measured passes**.
  Single/page parity covers personal sources, withdrawn account generations and
  selected-team computer sharing. New runtime tests cover source rechecks,
  rebinding, revocation and standing alternatives; an admin test covers list
  invalidation. Picture selection and coalescing from the first handoff remain.
  Four-reader parity now uses a frozen pre-D entitlement composition, so a
  mistake in the changed builder cannot agree with itself. The other-team
  reader also has a positive entitlement fixture of their own.

The intended handler read accounting is count + page + owner display + inference
facts + two original-owner source reads = **6**, independent of page size.
Local/unconfigured cases need fewer. Admission is excluded. Actual complete
HTTP counts must come from the integrated strict test; they were not measured
here after implementation.

## Final SQL evidence

Own throwaway `nessie-fast-d-pg` on Minis, port 55841, direct connection with no
tunnel. The final manager fixture contains 5,000 then 50,000 agents. Values below
are server `Execution Time` medians of nine measured runs after one warm-up per
query/phase. The same final SQL was explained with all D indexes present and
with only those indexes transactionally dropped and rolled back. GIN indexes
were rebuilt after seeding, matching creation over existing data. These are
shared-machine measurements, not an end-to-end latency claim.

| Agents | Query | Before D indexes, ms | After D indexes, ms |
| ---: | --- | ---: | ---: |
| 5,000 | Count | 1.858 | 1.836 |
| 5,000 | First page | 4.211 | 0.216 |
| 5,000 | Cursor page halfway through | 3.397 | 0.238 |
| 5,000 | `Needle` search count | 3.415 | 0.191 |
| 5,000 | Search page | 4.552 | 0.404 |
| 50,000 | Count | 23.708 | 18.108 |
| 50,000 | First page | 27.330 | 0.269 |
| 50,000 | Cursor page halfway through | 24.043 | 0.398 |
| 50,000 | `Needle` search count | 30.233 | 1.311 |
| 50,000 | Search page | 31.539 | 1.880 |

Key lines: `Merge Append`; `Index Scan using agents_list_team_name_idx` (the
planner also selects the compatible `agents_list_name_idx` on a one-team
fixture); `Index Scan using agents_list_system_name_idx`; cursor
`Index Cond: ... ROW(list_sort_name, id) > ROW(...)`. Unsearched page plans have
**no sort**, no sequential Agent scan, and consume 26 rows for a 25-row page.
After-index first-page shared hits are 161/162 at 5k/50k, versus 247/1594 before.
Search counts use bitmap scans of the name/role trigram indexes; search pages
choose an ordered scan or a selective trigram scan and small sort by cost.

Count plans still aggregate the entitlement in SQL: one Agent scan and one
website anti-join, with fixed-owner membership as an `InitPlan`. Before/after
counts use the same plans and shared hits (138 at 5k, 1354 at 50k), without JIT.
The first handoff's 9.7/12.2 ms one-shot count comparison was noisy and retained
redundant work; neither the final plan nor repeated measurements show an added
count scan from the indexes. Timing differences between identical count plans
should not be attributed causally to indexing.

A second fixture exercises a non-owner member through a public project room
and a projectless client room, with 5,000 unrelated private rooms. Final medians
(three runs after warm-up): at 5k agents, count **4.134 ms**, page **2.009 ms**;
at 50k, count **52.774 ms**, page **19.588 ms**. It also uses `Merge Append`
over ordered Agent indexes, with no page sort and no JIT. The formerly repeated
fences cost 700–900 ms of JIT/count work at 50k. Channel reads use two memoized
primary-key lookups for the two bound rooms; the additional channel indexes are
not chosen for that optimal primary-key path.

The standalone availability SQL executed successfully for 1/25/100 rows with
1/25/100 distinct bindings, hosts, computers and shares, one settings set and
one owner. It took roughly 11/8/15 ms including round-trip/JSON work in that run.
Bound standing-sign-in selection returned the exact owner/team proof candidate;
the authority-source SQL returned 1/25/100 valid reference rows and native
custody expiry dates. These jobs executed SQL only, not package tests.

## Migration and allowed checks

The initial migration was already integrated, so it remains immutable. One
**corrective follow-up migration**, `20261117003000_agent_list_ordered_branches`,
adds ordinary-team/system ordering indexes and channel indexes whose predicates
match entitlement. There are now two D migrations in total; no existing file
was edited. The database was first migrated from the archived `origin/main`
`6fd711ed7040a01b3a72fcdba4bb489035aa688d`, then each D migration was applied:
main chain **0**, initial D migration **0**, corrective migration **0**.
SQL verification **0**: `list_sort_name` is `ALWAYS / lower(name)`, all nine D
indexes exist, both migration receipts are finished, and measurement agents
were cleaned up.

- Scoped ESLint: **0**. All 52 scoped TypeScript files parsed and changed package
  JSON parsed: **0**. `git diff --check`: **0**.
- Runtime own `pnpm exec tsc --noEmit -p packages/runtime/tsconfig.json`: **0**
  including the final standing-alternative extension and admission reuse.
- Team-admin own `pnpm exec tsc --noEmit -p packages/team-admin/tsconfig.typecheck.json`:
  **2**, only stale runtime declaration exports (`decodePrismaJsonRow` and
  `HumanAuthorityAdmission.readMany`). The earlier own executor-source typing
  issue was fixed. No dependency package was built to bypass this boundary.
- Final manager EXPLAIN job, dense member EXPLAIN job, availability/reference SQL
  job, migration deployment and SQL verification: **0 each**. The first
  availability fixture attempt exited **1** on the real one-weights-host-per-
  computer constraint; fixtures were corrected to 100 distinct computers.
- No Turbo graph, package test, browser suite, production/native build or manual
  browser flow ran during this follow-up. No before/after screenshots were
  captured. API/admin qualification remains for the orchestrator.

Integration: include `test:agents-list` for runtime, team-admin, API and admin,
plus admin `test:ui:agents-list`, in the one qualified Turbo run with an isolated
`DATABASE_URL`. Keep the new list-root invalidation when integrating C's
`record-cache.ts` work. E's two reader seams and covered-phone call are complete;
E retains prewarm ownership. The exact browser commands and external evidence
variables remain listed at the end of the first handoff below; also run E's
`pnpm --filter @nessie/admin test:e2e:agent-page` for the covered-phone journey.

## First handoff (superseded)

Implementation revision: `da9d191cf6`, branch `t3/agents-fast-d`, based on
`e0fd44aa31`. This tranche is **incomplete** against the six-query contract.
All implementation commits are pushed. No PR, merge, native build, Maxis build,
browser suite or screenshot capture was performed.

## Delivered

- Paged `GET /api/agents?listTab=all&projection=list-row` returns
  `AgentListRowSchema`, owner picture source and embedded availability. Existing
  callers without the projection flag keep the catalogue response.
- `packages/team-admin/src/agent-list.ts` applies the unchanged entitlement
  predicate in SQL for count, search and bounded keyset paging. No full entitled
  ID array is fetched. Ordering remains `lower(name), id`; literal `%`, `_` and
  backslash search are escaped. The count and page now use independent snapshots;
  concurrent writes can make the footer count lag the rows.
- One migration adds a generated lower-name column and five indexes. Existing
  migrations were not edited.
- The hook moved to `admin/src/facades/agents/list.ts`; the table uses embedded
  availability. Owner rows choose attachment, UOA relay or no picture; existing
  blob reuse coalesces duplicate cells.
- Tests cover four-reader entitlement parity, selected-team isolation, retired
  and helper exclusion, mixed-case/literal search, insert-between-pages cursor
  stability, query counts at 1/25/100 rows, owner picture request selection and
  complete-handler response shape/budget. Focused package commands were added.

## Remaining implementation and integration work

1. **The complete response does not yet meet six queries.** The measured paging
   operation uses five; canonical owner display hydration adds reads. Initial
   availability agent facts and reader grants are batched, but configured local
   bindings still invoke the existing binding/host/share/authority/settings
   projection per row. This remains proportional to configured rows. The strict
   complete-handler test is deliberately not relaxed; its integration run is
   expected to expose this gap. It currently seeds ordinary and unconfigured
   built-in agents, so configured local rows also need full-response coverage.
   Do not substitute stale authority or omit an authorization check to meet the
   budget.
2. The unsearched plan still sorts; the new name, team and channel indexes were
   not selected on this fixture. The indexed-order goal remains unproven.
3. Tranche E must wire the table's existing `usePrewarm` seam to
   `GET /api/agents/:id/page` and pass its covered-phone activity state into
   `useAgentList(search, enabled)`. The hook supports that input; the owning
   navigation/prewarm surfaces were left alone.
4. Tranche C's `useAgents` and identity reads, and tranche E's single-agent
   handlers, were left alone. Shared hook imports and narrow row consumer types
   changed. Review conflicts in agent keys, hooks, schemas and Turbo tasks.

## Database evidence

Throwaway `nessie-fast-d-pg`, Postgres 16 with pgvector, on Minis port 55841.
No tunnel was used. Five thousand bulk agents plus nine mixed fixtures were
seeded; the visible unsearched owner set contained 5,005 rows. The existing and
new result sets matched for owner, admin, member and another team's member.

Prisma query-event counting, drained with an awaited SQL marker, measured
**5 / 5 / 5** paging queries for limits **1 / 25 / 100**. This excludes route
owner hydration and availability and must not be described as endpoint counts.
The old implementation failed the same 5,000-row test with its interactive
transaction timeout (exit 1); an old query count was not obtained. Full endpoint
query counts, hosted UOA calls and browser request reduction were not measured.

`EXPLAIN (ANALYZE, BUFFERS)` captured the actual Prisma count/page SQL. Indexes
were rebuilt after seeding to model migration-created indexes rather than a GIN
pending list. Before-index measurements dropped only the five new indexes in a
transaction and rolled back. These are single runs under CPU contention:

| Query | Before indexes, ms | After indexes, ms | Top-level shared buffer hits |
| --- | ---: | ---: | --- |
| Count, no search | 9.685 | 12.203 | 156 / 156 |
| Page, no search | 20.409 | 15.598 | 156 / 156 |
| Count, `Needle` | 5.893 | 0.888 | 156 / 86 |
| Page, `Needle` | 13.908 | 0.926 | 156 / 86 |

Key lines: unsearched plans retain `Seq Scan on agents` and page
`Sort Method: top-N heapsort Memory: 29kB`. Search after indexes uses
`BitmapOr`, `Bitmap Index Scan on agents_list_name_trgm_idx` (1 row) and
`Bitmap Index Scan on agents_list_role_trgm_idx` (52 rows); search page uses
`top-N heapsort Memory: 28kB`. No general unsearched speedup is claimed.

Upgrade check: archived Prisma schema/migrations from `origin/main`
`6fd711ed7040a01b3a72fcdba4bb489035aa688d` into an ignored fixture, created a fresh
temporary database, applied that complete chain, copied only D's new migration,
and applied it. Both `pnpm --filter @nessie/api exec prisma migrate deploy
--schema <fixture>/api/prisma/schema.prisma` invocations exited **0**. SQL
verification exited **0**, returning `ALWAYS|lower(name)` and all five indexes.
Temporary upgrade database removal exited **0**.

## Checks actually run

All on Minis. Earlier direct tests/builds below happened before the final rule
prohibited prerequisite builds and tests outside Turbo; none ran afterward.

| Command / selection | Exit | Evidence or limitation |
| --- | ---: | --- |
| `pnpm install --frozen-lockfile`; `pnpm prisma:generate` | 0 each | Installed/generated |
| `pnpm lint:layers`; `pnpm lint:admin-layers`; `pnpm lint:translations`; `pnpm lint:migrations` | 0 each | Seven locales; existing migrations intact |
| `pnpm exec eslint <changed TS/TSX/test/mjs files>` | 0 | Comprehensive changed-file selection, then changed test files |
| `node --check admin/e2e/agent-setup/list.mjs` | 0 | Syntax only |
| TypeScript `createSourceFile` parse diagnostics over 27 changed TS/TSX files | 0 | No dependency loading or execution |
| `pnpm exec tsc -p packages/schemas/tsconfig.json --noEmit` | 0 | Own package |
| `pnpm exec tsc -p packages/team-admin/tsconfig.typecheck.json --noEmit` | 0 | Existing declarations |
| `pnpm exec tsc -p packages/team-admin/tsconfig.build.json` | 0 | Earlier direct build |
| Direct executor-manage declaration build | 0 | Earlier prerequisite attempt; not repeated |
| `node --test --import tsx packages/team-admin/test/agent-list-paging-db.test.ts` with `DATABASE_URL` and `NESSIE_AGENT_LIST_EXPLAIN=1` | 0 | Parity, search, cursor, 5,000-row count and plans; no skips |
| Same paging test with baseline implementation temporarily restored | 1 | Old transaction timeout; current source restored byte-for-byte |
| Direct two added API test files, attempted twice | 1 each | Import failed before assertions: missing executor-manage, then knowledge declarations |
| Initial Turbo lint attempt | interrupted | Broad prerequisite scope; stopped |
| Four-package Turbo `lint --only` attempt | 1 | New mapper max-len; fixed and changed-file ESLint passed |
| Initial Turbo typecheck attempt | interrupted / 1 | Stopped when directed to move heavy work; no qualification claimed |
| `git diff --check` | 0 | Clean patch whitespace |

API/admin full typechecks, package qualification through Turbo, added API/UI
tests, browser flows, production build, request-budget suite and matching
before/after captures were **not run**. API imports still lack knowledge build
prerequisites here; final instructions prohibit building them. Manual use was
not verified and is not claimed.

## Integration verification commands

For the orchestrator's single integrated Turbo run, include `test:agents-list`
for `@nessie/team-admin`, `@nessie/api`, `@nessie/admin` and
`test:ui:agents-list` for admin, alongside the normal lint/typecheck scope.
Export `DATABASE_URL` to an isolated, migrated database. Leave
`NESSIE_AGENT_LIST_EXPLAIN` unset in shared qualification; its opt-in test does
transactional DDL and ANALYZE and belongs only on a dedicated database.

Browser commands, not run here:

```powershell
pnpm --filter @nessie/admin test:e2e:agent-setup --list-only
pnpm --filter @nessie/admin test:e2e:agent-setup --delete-only
pnpm --filter @nessie/admin test:e2e:pagination-preferences
```

Set `NESSIE_API_PORT=5641`, `NESSIE_ADMIN_PORT=5642`,
`NAV_E2E_API_PORT=5641`, `NAV_E2E_ADMIN_PORT=5642`,
`NESSIE_AGENT_SETUP_E2E_FIXTURE=1`, `AGENT_SETUP_SCREENSHOTS=<outside checkout>`
and `NESSIE_PAGINATION_ARTIFACTS_DIR=<outside checkout>`; use `CHROMIUM_PATH` if
Chromium is not discovered. Agent setup captures 1280x900 and 390x844. Capture
the actual base and final revisions with matching fixture state. The end-to-end
real-stack request budget remains tranche G's qualification.
