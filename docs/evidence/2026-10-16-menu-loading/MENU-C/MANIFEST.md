# MENU-C Documents evidence

Branch: `codex/menu-c-documents`. All browser runs are headless on Windows 11
(Minis), with this worktree's fixed API/admin ports `5904`/`5905`. Browser
fixtures intercept HTTP; they render the real app, navigation, shared Finder,
Project Docs and document reader. They do not establish server authorization
or production response times. PostgreSQL tests establish those service/query
contracts separately, against the migrated, disposable
`nessie_menu_loading_20261016` database on the existing local Postgres instance.
Every fixture owns random organization rows and removes only those rows.

## Documents loading journey

Tested source: `817c6aa16e658a6fe9c3a9a295f2e54d2a3e1c6c`.
Command: `node admin/e2e/document-menu-loading/run.mjs`, with
`NESSIE_DOCUMENT_MENU_ARTIFACTS_DIR` pointing to this directory.
Result: both 1280×900 desktop and 390×900 phone passed, with no browser script
errors or unhandled fixture requests. Network paths are in `journey.json`.

Fixture IDs: space `…0091`, folder `…0092`, nested folder `…0093`, report `…0094`,
other space `…0096` (document UUIDs use prefix
`00000000-0000-4000-8000-000000000`); project
`33333333-3333-4333-8333-333333333333`. Each screenshot exists at both widths,
named `<scenario>-1280.png` and `<scenario>-390.png`:

| Scenario | Route and assertion |
| --- | --- |
| `cold-loading` | `/knowledge-base/spaces/…0091?view=tree`; held summary read, loading visible, no fabricated rows or zero-item claim. |
| `finder-ready` | Same route after releasing the read; real folder appears. |
| `document-open` | `/knowledge-base/spaces/…0091/items/…0092/…0093/…0094?view=tree`; opened full report, headings and body rendered. |
| `destination-loading` | `/knowledge-base/spaces/…0096?view=tree`; held destination read, no previous-space folder. |
| `destination-ready` | Same destination after releasing its own read. |
| `project-docs-detail` | `/projects/33333333-3333-4333-8333-333333333333/docs/spaces/…0091/items/…0092/…0093/…0094`; reload retains the full reader inside Project Docs. |
| `error-retry` | `/knowledge-base/spaces/…0091?view=tree`; synthetic 503 exposes Retry and accurate failure status. |
| `retry-ready` | Retry returns the entitled folder. |
| `successful-empty` | Successful empty summary response; desktop shows zero items, phone shows the existing empty state. |

The displayed-space component regression separately switches spaces in place
with the next response held. The browser journey uses a cold destination;
these are distinct cases. These reads are memory-only and add no body or
identity snapshot persistence.

## Native root and listing measurements

`root-benchmark.mjs` extracts the exact baseline root service from Git revision
`9696a7830910b372d79786cd8d9fd00cc6d65f45` and compares it with committed source
`817c6aa16e658a6fe9c3a9a295f2e54d2a3e1c6c`. Command from repository root:
`node --import tsx docs/evidence/2026-10-16-menu-loading/MENU-C/root-benchmark.mjs 9696a7830910b372d79786cd8d9fd00cc6d65f45`.
The database must be the disposable task database. `root-benchmark.json`
contains all five alternating pairs, exact revisions and the first-use sample.
The test asserts identical reachable space IDs and 32 project folders.

| Fixture/path | Before | After |
| --- | --- | --- |
| 32 existing project Documents folders | 141 SQL statements, 33 advisory locks | 15 SQL statements, 1 advisory lock, in every pair |
| 32 missing project folders, first use | Not timed separately | 239 SQL statements, 33 advisory locks; all folders provisioned |
| 28 pages, 197 versions, 32 KiB ordinary bodies | 123 SQL statements | 16 SQL statements; only one 56-byte published-caption body read |
| 284 entitled pages | 1,147 SQL statements | 16 SQL statements, zero version body reads, all 284 rows retained |

The root measurement excludes live UOA and legacy agent repair. Timings are
illustrative: this host was running another compiler/browser workload and
reported 100% CPU. Query/lock counts are the stable comparison; no production
latency claim follows from these samples. Prisma query events are drained
through an explicit marker query, with only that marker excluded.

Listing command: `pnpm exec turbo run test:menu-loading --filter=@nessie/knowledge --concurrency=1`,
with `DATABASE_URL`, `TZ=UTC` and the documented deterministic test encryption
ring exported. At the same source revision: 2 passed, 0 failed, 0 skipped;
6 prerequisite builds were cached. Checks include every historical source
proof, hidden draft metadata, reviewed caption/body separation, full detail
body retention, exact entitled row IDs and no large-space truncation.

## Remaining verification record

The existing reader/editor journey, Project Docs create/save journey, API
disclosure/root-retry gate, focused admin regressions and final request-proof
seam verification are still running or queued. Their results and screenshot
paths will be added before this branch's review handoff. No pending item here
is evidence of a pass.

No production requests, live UOA timing, native installer/bundle, or complete
repository-wide UI suite was run for this tranche. Browser screenshots prove
rendered fixture flows; live authorization/revocation and SQL claims require
their separate tests. The root orchestrator owns the combined branch rerun.
