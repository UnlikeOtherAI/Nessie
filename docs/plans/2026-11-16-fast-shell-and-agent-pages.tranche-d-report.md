# Tranche D handoff from Minis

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
