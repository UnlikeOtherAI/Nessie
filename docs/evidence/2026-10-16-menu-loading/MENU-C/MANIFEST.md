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

Tested source: `0930969a1` (runtime implementation unchanged by the subsequent
`f2ce5f12d` read-only fixture assertion). Empty-state PNGs were refreshed for the
translated New action and neutral desktop empty state.
Command: `node admin/e2e/document-menu-loading/run.mjs`, with
`NESSIE_DOCUMENT_MENU_ARTIFACTS_DIR` pointing to this directory.
Result: both 1280×900 desktop and 390×900 phone passed, with no browser script
errors or unhandled fixture requests. Network paths are in `journey.json`.

The phone `successful-empty-390.png` is historical copy from this run. The final
seven-locale wording removes the phone's unavailable file-drop instruction;
`project-docs/writable-empty-{1280,390}.png` proves that final copy beside New.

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
| `successful-empty` | Successful empty summary response; desktop shows zero items and neutral empty copy, phone names the visible translated New action. |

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
with `DATABASE_URL` and `TZ=UTC` exported. The original run also exported the
documented deterministic test encryption ring. At `817c6aa16`: 2 passed, 0 failed, 0 skipped;
6 prerequisite builds were cached. Final Maxis run at `f2ce5f12d`: 2 passed,
0 failed, 0 skipped, 7 tasks successful, 43.575 seconds. This run repeated the
query/body budgets above after the finite admission reuse changes. Checks include every historical source
proof, hidden draft metadata, reviewed caption/body separation, full detail
body retention, exact entitled row IDs and no large-space truncation.

## Reader and Project Docs regressions

Reader command: `node admin/e2e/document-reader/run.mjs`, with the same ports and
`NESSIE_DOCUMENT_READER_ARTIFACTS_DIR` set to `reader/`. The complete 390px
journey passed at `ff668dc16678ac55d21cbd761d5884c350724f10`; the complete 1280px
journey passed at `4da117712505e854e52e52492b503af106bbc53c`, selected through
`NESSIE_DOCUMENT_READER_WIDTHS=1280`. No browser errors, console errors or
unhandled fixture requests occurred. The report body and Sources sidebar each
have their own final-link check. `reader/final-reference-{1280,390}.png` follows
scrolling the actual report reference into view and trial-clicking it; both
references are above the floating action bar. Further frames are
`report-sources`, `markdown` and `saved-query-link` at both widths. The journey
also checks hierarchical reloads, Back/Forward, close then Back, rich text,
legacy query links, Project Docs reload and agent/other-space document paths.

Project Docs command: `node admin/e2e/project-docs/run.mjs`, with
`PROJECT_DOCS_SCREENSHOT_DIRECTORY` set to `project-docs/`. All three views
(columns, tree, list) passed creation/save at both widths on source
`e3d8c85b671ea4d79460d7b74343b7d647d8898b`; retry and read-only checks passed
at both widths, with zero page errors. Every create uses the canonical project
space omitted from the paged general list, exactly one creation POST and two
receipt GETs; no space-create POST occurs. The real editor's successful save
executes `flush({ requireLocal: true })`, whose store requires exact write/readback,
and the recovery hook derives its non-null scoped key before the receipt read.
This is an inference from the real guarded path plus the observed successful
requests, not a direct dump of stored drafts. Fixture admission is explicitly
synthetic; it does not establish real-server authentication or relax a gate.

The 24 Project Docs frames are `writable-empty`, `readonly` and `retry` at both
widths, plus `new-<view>`, `editor-<view>` and `saved-<view>` for each of the three
views at both widths. Writable emptiness names the visible New action without
claiming a phone file-drop action. Read-only emptiness is neutral and has no New.

## Final focused checks

Exact commands, sources, hosts, counts, raw-log hashes and all 50 accepted PNG
hashes are in `verification.json`; extracted result lines are in
`verification-output.txt`. Maxis ran the real-DB checks and bounded compiler
chain. API `test:document-links` passed 39/39 with zero skips at `f2ce5f12d`:
published-body release/revocation, shared subtrees, selected-team disclosure,
incomplete repair retry and a real HTTP one-UOA-call request proof with next-request
revocation. Knowledge `test:menu-loading` passed 2/2 with zero skips at that SHA.
The corrected pending-cutover fixture represents a valid count-zero/no-document
state; production integrity rules were retained.

API typecheck passed at `ff668dc16` (36 tasks). Admin typecheck passed at
`4da117712` (11 tasks), and the later receipt-fixture route correction passed
direct admin typecheck at `446e5a3e2` on local Minis because Maxis was released
to the sibling queue. The final admission/trace fixture change's exact-SHA CI
Type Check is still pending at the time of this evidence preparation.
Focused admin tasks at `4da117712` passed: `test:documents-menu-loading` 8,
`test:ui:documents-menu-loading` 6, `test:documents-draft-identity` 1 and
`test:ui:documents-recovery` 9, all with zero skips. All package tests used Turbo
with the actual disposable `DATABASE_URL` exported. UI tasks ran locally, never
in CI. C-owned ESLint passed all 46 changed code files at `fb28a4e04`; the later
Project Docs fixture/runner pair passed at `e3d8c85b6`. Final seven-locale
translation lint passed after the copy update at `96656e381`.

Sanitized failed/incomplete attempts and their diagnosis live in `attempts/`.
They are deliberately excluded from the accepted screenshot inventory. The
three inherited Channels lint findings were handed to the integration owner;
this tranche does not claim its broad merged diff passed lint before those
separate corrections. The integrated branch owns the final combined rerun.

No production requests, live UOA timing, native installer/bundle, or complete
repository-wide UI suite was run for this tranche. Browser screenshots prove
rendered fixture flows; live authorization/revocation and SQL claims require
their separate tests. The root orchestrator owns the combined branch rerun.
