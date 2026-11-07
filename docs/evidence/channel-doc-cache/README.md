# Channels and Documents cache verification

The Before images use base `2683d745e8`; After images exercise application source
`92c10945a3`. Both
captures run the real admin through headless Chromium on Maxis with matching
1280×900 and 390×900 viewports, English, the default theme and deterministic HTTP
fixtures. Each screenshot follows a successful first visit and reload while all
Knowledge API responses remain held. Before has no restored document row; After
has the saved row before those responses finish. `results.json` records the
held paths, visible row counts and browser errors for each capture. The separate
base agent capture is in `before/results-selected.json`.

The changed loading states are Documents root, a space tree, Project Docs,
Latest, Shared with me and the Docs panel in an agent's Instructions tab.
No channel layout change is introduced. Its browser
checks assert preserved rows rather than requiring screenshots of unchanged UI.

Run from `admin` with this worktree's `NESSIE_API_PORT`/`NESSIE_ADMIN_PORT` and
`CHROMIUM_PATH`:

```powershell
$env:CHANNEL_DOC_CACHE_EVIDENCE_DIR = '../docs/evidence/channel-doc-cache/after'
pnpm test:e2e:channel-doc-cache
```

Set `CHANNEL_DOC_CACHE_BASELINE=1` only when capturing the actual base revision.
The recovery journey checks five restored channel branches at both widths,
narrow room refusal, a missed document rename after WebSocket reconnect without
replacing its row node, automatic exact-read retry after 503, and real touch
pull-to-refresh plus foreground recovery with simulated iOS/Android bridges.
Installed native shells and live server authorization are not exercised. No
native source changed. These fixtures use no production content or credentials.

## Review findings

| Verified issue | Correction |
| --- | --- |
| Documents metadata never entered the saved-read allowlist. | Separate, sanitized navigation projections restore root, space, tree and virtual rows. |
| A single channel-detail 403/404 retired every channel and agent menu. | Retire that room and its bound summaries; prune its doorway while preserving other confirmed rows. |
| Phone pull-to-refresh used the outer session QueryClient. | Resolve the mounted team's QueryClient from its provider. |
| Reconnected directory subscriptions did not reconcile missed changes. | Refresh mounted Channels/Documents reads and invalidate inactive ones on reconnect, return and online signals. |
| A failed exact directory read was dropped until another event arrived. | Retry transient failures through the existing coalescer; retire queued work with the team generation. |
| Shared-folder patching recognized the old full-list key but missed summary keys. | Match both corpora, including saved summary trees. |
| Every pending mutation paused the entire disk cache, including exit flushes. | Save confirmed reads during mutations while holding optimistic changes off disk. |

Restored labels and addresses never grant access. Write actions wait for live
space/page facts, and Project Docs attention clearing waits for live completion.
The cache retains its existing 60-entry/1,000,000-character budget and 24-hour
age for these reads. A cold, expired or evicted entry still needs the live API.
Only the first conversation/virtual page is saved. Startup and gap reconciliation
fetch full entitled reads; exact directory events patch individual records.
No server delta cursor, offline editing or native asset-cache change is claimed.

## Cold channel history

These captures also compare base `2683d745e8` with source `92c10945a3`.
The `history/` captures use 1280×800 and 390×844 viewports and a fresh browser
context, entering the channel from Appearance. Metadata requests wait 150–1300 ms
and a 55-message history remains held for a further 1300 ms. The outer message
viewport stays fixed. Before, an already mounted empty transcript changes from
zero-sized contents to the visible history and records 0.0989 desktop / 0.1924
phone shift after release. After, the transcript mounts with its initial rows:
history-release shift is zero at both widths, and cached Back/Forward still
shows the latest message. Full traces retain the separate 0.0151 phone header
action-row shift that occurs before history arrives. No shared header change is
included. Held and settled screenshots use matching states and viewports.

Focused checks passed: admin typecheck, `test:chat-virtualization` (8),
`test:ui:channel-history` (3), and `test:ui:channel-doc-cache` (38). The broader
`test:ui:chat-virtualization` command has one mailbox-only failure in
`mailbox-workspace.test.ts`: its server-rendered email body calls `useLocation`
without a Router. The same failure reproduces on base `2683d745e8` (6 passed,
1 failed); mailbox code and that test are unchanged here.
