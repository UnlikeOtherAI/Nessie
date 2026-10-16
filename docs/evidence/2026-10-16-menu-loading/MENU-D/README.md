# MENU-D verification

Production source: `694df35e882bcabc786b2d62074bcb44c5d3d23e`.
Final browser fixture/runner: `cc71d6c11` (subsequent changes are evidence/docs).
Host: local Minis Windows; headless Chromium, Vite source, fixed ports
API 5924/admin 5925. HTTP is synthetic and no API server runs on 5924.

The current accepted screenshot inventory is **only `all-proof/*.png`**.
`board-proof/` is historical isolated-phase evidence; root-level screenshots and
attempt logs are historical diagnostics. They are excluded from the accepted
inventory. `manifest.json` records the distinction and hashes every artifact.

## Checks

- Final focused Turbo: 100 unit tests and 2 local UI tests, zero skipped;
  11/11 tasks passed (9 cached), 42.762 seconds. `focused-final.log`.
- Admin typecheck passed with a 5 GiB heap. `typecheck-final.log`.
- Scoped TypeScript/TSX/MJS ESLint and all seven locale translation checks passed.
  Unit/UI/type/production TS lint/locale coverage pins to corrected product
  source `694df35e8`; the unit fixture clock correction is `e2e026ddd`.
  Later changes are browser MJS fixtures/runner and docs; scoped MJS lint passed
  on `cc71d6c11`. Required CI checks on the final integrated tree are pending.
- Strict `board` browser phase at `3fcb2b779` passed at 1280×800 and 390×844;
  `board-proof/browser-results.json` and `board-proof/console.log`.
  Both widths exercised restored cards, held exact task detail, live dialog,
  Back, real held Cancel mutation → board 403 → disk retirement → mutation 503
  → failed rollback → immediate held reload, unknown-assignee loading/error/Retry,
  a different live reader, and directory 403 followed immediately by held reload.
  Unexpected fixture route inventory and caught React errors were both empty.
- Default `all` browser proof at `cc71d6c11` passed both widths, all four result
  records, zero unexpected routes and zero caught React errors. See
  `all-proof/browser-results.json` and `all-proof/console.log`.
  It verifies each of 25 exact visible ordinary conversation names and their
  order while canonical/summary reads are held, More, live human profiles,
  exact Projects paging/Retry and the restored overview → Boards doorway,
  followed by the complete board phase above. The raw row text in results
  includes unread badges (`conversation 1` plus badge `2` appears as `12`);
  name assertions themselves use exact visible labels, separately from badges.

Commands (run with the isolated local `DATABASE_URL` exported for Turbo):

```powershell
pnpm exec turbo run test:menu-loading test:ui:menu-loading --filter=@nessie/admin --concurrency=1
pnpm --filter @nessie/admin typecheck
$env:NESSIE_API_PORT='5924'
$env:NESSIE_ADMIN_PORT='5925'
$env:MENU_SAVED_READ_PHASE='board' # 'all' is the complete journey
$env:MENU_SAVED_READ_EVIDENCE_DIR='<absolute evidence directory>'
pnpm --filter @nessie/admin test:e2e:read-cache
```

## Meaning and limits

Saved titles/placement/status/labels/counts/stable references restore. Bodies,
arbitrary field data, profile names, hierarchy/membership authorities and
permissions remain live. Epic headings restore only from an actual saved task
title; the API's possible purpose/excerpt fallback is excluded. Restored cards
cannot drag until live data arrives; their ordinary detail doorway waits for
the exact live task read. Human DMs remain single conversations and people
labels require live profile data.

403 and ambiguous 404 retire same-project task displays plus aggregate/listed/
search displays that may contain them; unrelated explicit projects survive.
This is a conservative cache display boundary, not a durable permission verdict.
500/transient reads retain successful data and normal optimistic rollback.

These admin gates contain no database cases; exported `DATABASE_URL` does not
turn them into database coverage. Synthetic HTTP does not prove production
latency, server entitlement checks, or the original session-specific Channels
failure. The old baseline restored six titles; the Projects key/envelope
mismatch was reproduced. No native or production admin builds were needed.
Unload heartbeat proxy refusals to the intentionally absent API are expected.

## Retained failed attempts

Earlier desktop agent/directory screenshots belong to their attempt SHA, not
the final proof. Attempts 1–2 corrected table member/persistence wait selectors;
4 corrected the real restored Project overview destination; 6 corrected the
default Lines epic wrapper selector. Attempts 3 and 5 were startup-only Node
pooled-fetch ECONNRESETs. The independent Node readiness diagnostic passed;
the reset cause remains unproved. The approved runner retains full HTTP startup
readiness and checks the actual browser document's `/@vite/client` script,
without retries or suppressed navigation errors.

Attempts 7–12 exposed caught route exceptions while reopening task detail.
Console capture proved the fixture returned a generic array for the task work
record; attempt 13 then exposed the same issue for paged comments. The fixture
now constructs the real work/comments/attachment/type envelopes and validates
available shared schemas. Attempt 14 deliberately inventoried unknown routes
as 501, completed desktop flow assertions, then failed the strict inventory.
All mounted responses were audited before the accepted strict proof. No
production workaround or forced click was used.

The first strict default-all attempt at `3fcb2b779` additionally inventoried six
Channels reader contracts. Its final inventory assertion rejected the attempt;
`15bf00067` models channel detail, call, reminders, document streams, thinking
and message attachments explicitly, using shared schemas where available.
The next strict all attempt rejected the Project overview's tasks/recent-pages/
dashboards list reads. The entire overview tile dependency set was audited;
`cc71d6c11` explicitly models those three list contracts.

Attempt logs and named attempt failure screenshots retain their actual failures;
they are not accepted results.

Both accepted runs exited 0. Their Chromium/Vite processes stopped normally and
port 5925 had no listener after completion. No other worktree's process was killed.
