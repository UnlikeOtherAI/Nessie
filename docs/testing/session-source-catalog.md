# Session source catalog

Status: authored implementation, not runtime-qualified. No install, build,
package test, database, dev server or browser was run in the source-only window.
T3 catalog and original-human/source producers remain unbound.

## Home and doorways

`ExecutorSessionCatalog` owns the source filter and catalog read. Dev home,
Dev sidebar, Admin Sessions and a computer's Sessions tab reuse it. The sidebar
uses `SidebarMenu`; pages use `DataTable`. The monitor has a Sessions tab at
`/dev/computers/:executorId?view=sessions`; monitoring is not polled while that
tab is selected. The existing monitor remains the default.

All and T3 also expose the shared [retained import doorway](retained-import-review.md).
It uses the admitted T05 issuer/grant APIs inside Computer Sessions, with
human-only UOA approval and a separate protected source-owner confirmation.
Pending or active import permission is never treated as published history.

The All / T3 / Codex / Claude filter lives in `?source=` through `useTabParam`.
All preserves separate source sections, and includes existing terminal reports.
Native sections retain their server order; no client-wide timestamp sort or
title/folder/alias deduplication is performed. Identity keys include source,
computer and canonical session ID. The existing detail URLs remain
`/dev/:executorId/:sessionId` and
`/admin/computers/:executorId/sessions/:sessionId`, with `?source=` retained.
That query is routing context, not authorization; the detail owner must compare
it against the admitted source before rendering source-specific capabilities.

Native rows are only the reports the canonical session index can disclose.
Their `reported` availability does not assert a complete native home. The UI
says this even when no reports exist. The T3 response is `unavailable` with
`required_retained_read_producers`, never a successful empty T3 inventory.
No native row becomes T3 because its provider is Codex or Claude. Native reads
exclude `ExecutorHostSession.t3Source` before pagination and driver filtering.
An admitted T3 identity is never replaced by a native alias.

Legacy native reports expose their canonical session UUID, not the exact
native conversation ID and admitted history/continuation home references.
Those source identities need a real producer extension before native catalog
completeness or cross-app association links can be claimed. The list does not
infer them from titles, folders or a T3 alias.

## Shared operation for WebMCP and MCP owners

| Contract | Value |
| --- | --- |
| Canonical operation | `listExecutorSessionCatalog(prisma, actor, input)` in `@nessie/executor-manage` |
| Browser transport | `GET /api/executor-sessions/catalog` |
| Input | `ExecutorSessionCatalogQuerySchema`: optional computer, explicit source (default All), limit 1–100, optional page source and cursor |
| Result | `ExecutorSessionCatalogSchema`: ordered source sections, native rows and each source's next cursor, or explicit T3 unavailability |
| Mode | Finite read; no streaming resource or command receipt |
| Authority | Existing `sessionAccessWhere`, selected team, current user, existing session grants; no ambient-project filter, org-admin bypass or alternate identity store |
| Retry | Repeats the read and re-admits the caller; no mutation, command ID or receipt |
| Cursor | Bound to version, caller, organization, selected team, optional computer and native source; mismatch/malformed cursor is refused, not reset to the first page |
| Refresh | Session activity invalidates the catalog; source order is read again, not synthesized from a native status event |

No tool is registered by this tranche. WebMCP and internal/external MCP owners
must call this operation with their canonical human authority. Computer-use or
agent identity alone must not be converted into human session access. Original
T3 streams, mutations and grants belong to their existing admitted operations.

## Unbound prerequisites

The integrated base has no canonical T3 shell/archive/family catalog reader.
The existing T3 database mapping does not retain the original ordering model.
Reconstructing it from `reportedAt`, import time or provider would violate the
source contract. T07/T08 must supply an admitted catalog with exact environment,
thread, physical-root, generation and canonical session mapping; each referenced
thread needs its own current access check, including nested and archived rows.

The source package must export the pinned mobile grouping code through its
normal verified resolver. At original revision
`25bf84ab07f53f141c20239c63e383823a9d5ea0`, the required functions include
`buildThreadListV2Items` / `buildThreadListV2ListItems` from
`apps/mobile/src/features/threads/threadListV2.ts` and
`buildArchivedThreadGroups` from
`apps/mobile/src/features/archive/archivedThreadList.ts`. They consume the
original `EnvironmentThreadShell` / `ArchivedSnapshotEntry` types. They are
not replaced here by a parallel reducer or flattened T3 DTO. Their package
export, server binding and original pinned/working/settled/snoozed/archive/nested
doorways remain required before claiming three-source delivery.

Parent integration also removes the legacy `sessionsFooter` pager in
`ComputerDetailPage.tsx`: its old page state does not own this catalog. Existing
Close and ticket details remain supplied by that page's admitted management
read; broader pages must hydrate those controls independently of its old page
limit. This composition is not yet verified.

## Focused verification

After the coordinator grants a serial heavy window, prepare this worktree's
own dependencies and generated declarations. Export a dedicated migrated
`DATABASE_URL`, `TZ=UTC` and `NODE_OPTIONS=--max-old-space-size=512`; then run:

```text
pnpm exec turbo run test:session-catalog --filter=@nessie/schemas --filter=@nessie/executor-manage --filter=@nessie/admin --concurrency=1
pnpm lint:translations
pnpm lint:navigation-surfaces
```

Package compilers retain their explicit 5 GiB cap. Tests retain a 512 MiB cap.
The database fixture covers actual index filtering before pagination, archived
T3 exclusion, source-scoped cursor refusal, denied readers and ambient-project
independence. It does not establish the pending original-custody cutover or live
UOA identity continuity. Schema and admin checks cover unavailable versus empty,
colliding app/computer identities, ordered page merge and encoded detail links.
Run scoped lint/typechecks as well; passing syntax is not a typecheck.

The local-only `pnpm --filter @nessie/admin test:e2e:session-catalog` journey
targets a real admitted app. Set `SESSION_CATALOG_URL` to its Dev or computer
Sessions entry, `SESSION_CATALOG_STORAGE_STATE` to disposable authorized browser
state, `SESSION_CATALOG_REVISION` to the exact revision, and
`SESSION_CATALOG_EVIDENCE` to the assigned evidence directory. The script starts
no server, intercepts no catalog and plants no fabricated T3 rows. Missing
prerequisites exit 2. It checks source filters/reload at 1280 and 390 pixels,
response semantics, overflow and a native detail cold link where a real row
exists. It records missing native rows as blocked, not passing that doorway.

The old Dev mock journey is retained for request/action regressions and updated
to the catalog response. Its synthetic screenshots are not real-source parity
evidence. Run it locally with `test:e2e:dev` after integration.

Before/After screenshots of actual base and final revisions at matching
theme/state/viewport are still required for Dev home/sidebar and computer
Sessions (including its new Dev-monitor doorway). None were captured in the
source-only window. No UI, original T3, native provider, MCP or WebMCP journey
is claimed as passed.
