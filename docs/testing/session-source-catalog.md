# Session source catalog

Status: authored implementation, not runtime-qualified. No install, build,
package test, database, dev server or browser was run in the source-only window.
The production catalog now composes the admitted finite broker and held reader.
Its positive UOA/native/source journey remains unqualified. Original historical
human ownership and native execution are not inferred.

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

While `other_coding_sessions` is off, which is the default
([other coding sessions](../standards/dev-section.md#other-coding-sessions)), the
catalog holds T3 only and shows no filter. With it on:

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
says this even when no reports exist. The T3 section is an admitted source-grant
directory, not a successful history read. Each environment opens the actual
finite reader. Denied, offline, stale and unavailable reads withdraw loaded rows.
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
| Canonical operation | `listExecutorSessionCatalog(prisma, actor, input, publicOrigin)` in `@nessie/executor-manage` |
| Browser transport | `GET /api/executor-sessions/catalog` |
| Input | `ExecutorSessionCatalogQuerySchema`: optional computer, explicit source (default All), limit 1–100, optional page source and cursor |
| Result | `ExecutorSessionCatalogSchema`: ordered source sections, native cursors and admitted T3 environment directory |
| Mode | Finite read; no streaming resource or command receipt |
| Authority | Existing `sessionAccessWhere`, selected team, current user, existing session grants; no ambient-project filter, org-admin bypass or alternate identity store |
| Retry | Repeats the read and re-admits the caller; no mutation, command ID or receipt |
| Cursor | Bound to version, caller, organization, selected team, optional computer and native source; mismatch/malformed cursor is refused, not reset to the first page |
| Refresh | Session activity invalidates the catalog; source order is read again, not synthesized from a native status event |

No tool is registered by this tranche. WebMCP and internal/external MCP owners
must call this operation with their canonical human authority. Computer-use or
agent identity alone must not be converted into human session access. Original
T3 streams, mutations and grants belong to their existing admitted operations.

## Production T3 composition

The shared component loads `T3CatalogDirectory` lazily. Dev sidebar uses its
existing SidebarMenu content slot and scroller. Dev home and Computer Sessions
use the same renderer. Active and Archived tabs retain separate original
selectors. Related threads calls the original family reader, including idle
nested children omitted by the initial shell. Watch uses the admitted Nessie
session UUID with `?source=t3`; original environment/thread IDs stay independent.

`readExecutorT3Catalog(deps, actor, query, signal)` is the human UI entrypoint;
`readExecutorT3CatalogForTool` selects the actual MCP grant consumer. The browser
uses `GET /api/executor-sessions/catalog/t3`, with query
`{executorId, environmentId, view: 'active'|'archive'|'family', threadId?, cursor?}`.
The tool function is server composition, not a caller-selectable ingress flag.
Both are finite, no-store reads without command receipts. Retries consume current
authority again. No callback, published row or injected ready state grants a read.

The reader opens actual sealed actor/UOA admission, signed runtime lease and
broker. Original HTTP shell/archive/family/older-settled values retain their lane
codecs, bypassing only the tool formatter's 128 KiB truncation. The initial shell
omits older settled and idle nested rows as the original client does. Older
settled reads retain the original timestamp plus thread-ID cursor at 50 rows per
request, without a 5000-row cap or OFFSET. The original `/client` selectors own
membership, pinned/working/snoozed/settled ordering, archive grouping and ties.
Family results retain original row order. Titles come from original shell rows.

Metadata publication only maps admitted original rows to Watch UUIDs. Every
mapping must exist in the exact completed publication and capture. Queries batch
at 100 IDs without a total cutoff. Before and after the finite read, current
source authority and latest publication are consumed under locks. Continuations
bind caller/team/environment, source-grant binding digest, publication, capture,
selection, connection epoch, runtime generation and original snapshot sequence.
Mixed generations, missing mappings and publication replacement withdraw the
list. Family reads consume whole-source authority because they disclose related
threads; exact-thread operations retain their narrower scope.

Tool owners compose the canonical functions. HTTP shell's explicit internal
grant key is `t3_session_http_orchestration_shellSnapshot` plus
`coding_sessions_read`; archive/family/older-settled retain their original RPC
keys. Registry and UI tool registration belong to workers20/21. Retained import
approval remains human-only and private to current-page automation.

### Limits requiring positive qualification

Original shell/archive/family contracts are finite snapshots, not paged archive
protocols. The broker's 8 MiB frame bound remains enforced. An oversized snapshot
fails unavailable; it is never truncated into ready rows. If the real >5000
archive fixture exceeds that bound, T07 must provide bounded correlated finite
frame reassembly or an original-codec held-reader page contract before that size
is qualified. The older-settled chain has bounded pages and no total row cap.

Whole-source grants supply this catalog. Selection-only imports still require
canonical selection-scoped environment admission before an aggregate catalog
can disclose their groups. Neither missing contract is replaced by admin,
pairing or original-authorship assumptions.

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
The original-codec fixture adds 5101 equal-time identities, original home/family
membership, missing Watch mappings and mixed publication/capture/runtime fences.
These fixtures are authored, not run; they do not establish native read authority.
Run scoped lint/typechecks as well; passing syntax is not a typecheck.

The local-only `pnpm --filter @nessie/admin test:e2e:session-catalog` journey
targets a real admitted app. Set `SESSION_CATALOG_URL` to its Dev or computer
Sessions entry, `SESSION_CATALOG_STORAGE_STATE` to disposable authorized browser
state, `SESSION_CATALOG_REVISION` to the exact revision, and
`SESSION_CATALOG_EVIDENCE` to the assigned evidence directory. The script starts
no server, intercepts no catalog and plants no fabricated T3 rows. Missing
prerequisites exit 2. It checks source filters/reload at 1280 and 390 pixels,
response semantics, overflow, actual T3 finite availability/family/Watch reload
and a native detail cold link where a real row exists. It records missing native rows as blocked, not passing that doorway.

The old Dev mock journey is retained for request/action regressions and updated
to the catalog response. Its synthetic screenshots are not real-source parity
evidence. Run it locally with `test:e2e:dev` after integration.

Before/After screenshots of actual base and final revisions at matching
theme/state/viewport are still required for Dev home/sidebar and computer
Sessions (including its new Dev-monitor doorway). None were captured in the
source-only window. No UI, original T3, native provider, MCP or WebMCP journey
is claimed as passed.

The catalog MCP registration and shared WebMCP contract are described in
[coding-session tools](../plans/2026-11-07-t3-coding-sessions/mcp-tools.md#fenced-t3-catalog-tools).
Four named operations use the canonical catalog producer and original method
grants. The tool envelope preserves source rows, Watch mappings and all fences;
it refuses output above 131072 UTF-8 bytes without truncation. That is separate
from the 8 MiB archive/family transport ceiling. Tool fixtures are authored and
unrun; source/UI availability alone does not qualify tool delivery or full
history accessibility above those finite limits.
