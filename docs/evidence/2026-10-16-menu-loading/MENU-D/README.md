# MENU-D saved product reads — final evidence

Current production source: `01c1b6c0f09761dc30c57588576420d645cf0ac8`.
The current accepted inventory is **42 PNGs**: 40 in `review-proof/` at
`5300a76e3f6bb7c4addd54716d30dccc9107e1c1`, and two in `cold-proof/` at
`975c5215c7214f1f33b19ad6b36037b75ac1e132`. Each artifact hash, byte count,
classification and source pin is in `manifest.json`. Later commits changed only
fixtures, runner and evidence; the production source stayed fixed.

## Executed checks

- Focused Turbo at `2048fe6aae3a57bdb9b4f4256d3c1dc0bf4dd0f0`: 120 unit + 2 local UI tests,
  zero failures/skips; 11/11 tasks passed (9 cached). Command:
  `pnpm exec turbo run test:menu-loading test:ui:menu-loading --filter=@nessie/admin --concurrency=1`.
  DATABASE_URL was exported for the isolated local database. These admin tests
  contain no database cases; this is not database coverage.
- Admin typecheck, changed TS/TSX/MJS ESLint and all seven translation checks
  passed at production source above. Subsequent changed runner/fixture MJS
  passed scoped ESLint through `975c5215c`. Logs are retained here.
- `pnpm --filter @nessie/admin test:e2e:read-cache`, with
  `MENU_SAVED_READ_PHASE=review` at 5300, then `MENU_SAVED_READ_PHASE=cold`
  at 975, passed both 1280×800 and 390×844. Each phase has two passing results.
  Both used fixed ports 5924/5925 and MENU_SAVED_READ_EVIDENCE_DIR pointing to
  its respective proof directory. Local headless Chromium loaded actual Vite
  HTML; synthetic HTTP fixture responses were explicit and strict.

## Current rendered proof

Review proves visible retained-row refresh error/Retry while Project 25 is
actually scrolled into view (nonzero PageBody offset and both viewport bounds),
create draft close/reopen, valid existing-task first-layout blur before passive
reset, and same-ID canonical refresh preserving local edits. The existing Cancel
confirmation displays the changed canonical title while the connected input
keeps its local title. Clicking Cancel naturally triggers title-blur autosave;
its exact PATCH is held, then released and restored through real PATCH/GET.
Dismissing confirmation sends no task transition; this is not a no-mutation claim.

The full board journey also proves saved safe cards/body exclusion, live detail
GET doorway and Back, held transition → board refusal → failed transition → no
rollback revival → immediate held reload, retry recovery, unknown-assignee
loading/error/Retry, different-person scope and directory refusal/reload.
Cold-only frames replace the earlier poorly framed cold captures: the actual
held agent Loading marker is scrolled into the viewport and animations settle.

Projects sidebar now distinguishes unresolved loading/error from successful
empty, retains valid cached rows, and uses existing status/copy primitives.
The retained-data directory error is one surface above the scroller. Existing
TaskDialog editor state starts at actual task identity before layout focus;
same-ID edits and new-task persisted drafts retain their lifecycle.

## Historical and diagnostic evidence

`fixed-board-proof/` is the separate 24-frame supporting matched fixed-board
proof at 43ec, not a duplicate current accepted inventory. `diagnostics/`
retains the isolated old-unkeyed hunk and expected first-layout failure (empty
input), exact restored-source fixed counterpart, required-label fixture failures,
old cold framing, ready-state type error and row-ID fixture error. Experimental
old source was never committed and exact production bytes were restored.

`all-proof/` at cc71 and `board-proof/` at 3fcb, plus earlier attempts, are
historical. The original default ALL passed both widths, all four result records,
25 recent agent titles/order, More and paging. Later visual review led to the
production corrections above; the integrator must run ALL on the combined tree.
Earlier startup-only pooled-fetch ECONNRESET cause remains unproved. Generic
fixture arrays previously violated work/comments contracts; strict explicit
contracts now reject unknown routes instead of hiding them. Failed attempts are
not accepted results.

## Boundaries and cleanup

Current proof results have empty unexpected-route and caught React-error arrays.
Expected 403/503 resource errors and unload heartbeat proxy refusals exist;
this does not claim zero console errors. No production latency or server-side
entitlement proof is claimed. Human profiles/membership/permission authority
remain live UOA data, never persisted. Saved epic titles exclude purpose/excerpt
fallbacks. Restored task editing/dragging waits for live authority. Ambiguous 404
retires same-project and potentially containing aggregate displays without
creating a durable permission verdict; unrelated explicit projects survive.

No native or production admin build was needed. All Chromium/Vite/compiler jobs
ended; port 5925 had no listener after the final phase. No foreign process was
killed. Required exact combined-tree CI remains the integrator's responsibility.
No worker PR is created; the run uses one final integrated PR.
