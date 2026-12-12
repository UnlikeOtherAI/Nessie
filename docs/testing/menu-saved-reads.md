# Menu saved reads

MENU-D fixes the Projects directory's actual paged key and `{ data, meta }`
envelope. The previous policy recognized only the directory family root and an
array, so that screen never restored. Cursor, direction and page size remain
part of the key; the current no-filter directory is explicitly admitted.
Future search/filter persistence needs its own review.

Saved menu records are shared, explicit product projections. Full DTOs and live
authority are not weakened to accommodate disk snapshots. Agent menu records
and agent-DM channel bindings let expanded conversation names restore before
the canonical full reads answer. Separate client-only channel and people
navigation projections also restore labels, destinations and avatar references.
The canonical people directory, current organisation, teams and Personal
Assistant state stay live. Channel navigation cannot enable posting or
management before its canonical read. Project directory rows retain their names
and normal destination links; membership labels wait for the live response.
Human DMs remain single conversations, without the agent-only expandable thread
list. Their scoped display labels can restore locally, while membership and
permissions remain live. Starred and the shared agent identity directory consume
the same saved navigation records; they no longer wait for the full agent list.
Both agent scopes share one display reconciliation rule. A live list outranks
every snapshot; otherwise the newer accepted read wins. The all-scope list
replaces the whole display inventory, while the default list replaces its
non-system portion and keeps the separate Personal Assistant/managed tier.
Successful empty lists remove the same scope's saved rows. Transient failures
retain the last accepted data without letting the other scope's snapshot
replace a newer live name or home-channel destination.
Display projections retain the canonical read's success timestamp. A failed
refresh cannot make older metadata look newer on the next process restart.

The Projects sidebar carries the canonical query state into the existing shared
loading/error renderer. Only a successful empty read declares an empty team;
cached project rows remain visible during refreshes. Task detail mounts its
stateful editor by the actual task identity, so its initial focused title is
seeded from the live task before layout focus/blur can validate it. New-task
draft persistence and same-task reopen behavior remain unchanged.
Transient directory errors keep the existing QueryState notice and Retry outside
the scrolling saved rows, so recovery stays visible on long pages.

Board definitions and current prewarming remain eligible. Full board task DTOs
stay live. A dedicated saved-card query retains typed product titles,
placement, labels, priorities and stable assignment references. The board and
card pipeline accepts an explicit full-or-summary display type; it never casts
a summary into a full task. Excerpts, arbitrary field chips and assignee names
wait for the live response. Cards still open their ordinary detail by ID;
drag/edit waits for live facts. Remote/unassigned filters need unsaved external
assignment details, so they show pending or unavailable/Retry until that read
answers. All/Me/user-reference filters retain their saved cards. No knowledge
data is added to snapshots.

Epic API display titles can fall back to purpose text, so they are excluded.
Saved epic headings use only a matching card's actual title; otherwise their
translated loading text remains until the live read answers. Hierarchy and
progress still restore. The browser fixture includes a body-derived epic title
to prove it never reaches disk or a restored heading.

Snapshot v2 purges every previous v1 file on startup, including other teams and
the original unscoped cache. Its authority scope is a SHA256 digest of live
binding/entitlement material, never a serialized membership tree. This is a
browser display fence; UOA and the API remain authoritative.

The focused unit gate covers recursive forbidden-field injection, actual page
keys/envelopes, first-page continuations, scope changes, denial, storage limits,
mutation fencing, migration and write counts. Unchanged projection writes are
deduplicated; a successful refresh renews the age at half the maximum lifetime.
The UI gate covers StrictMode hydration and real generation retirement.
The navigation regression covers process-equivalent query-client replacement,
starred agent/channel/person resolution without canonical records, exclusion of
permission and membership data, and canonical refusals that prevent restoration
on the next startup.
Task transition rollback captures only arrays it actually patches, with the
exact query and its installed data update counter. Refusals, query replacement
and newer successful reads outrank that receipt, including deeply equal reads
whose data object React Query structurally shares. Untouched board/card
envelopes never become rollback snapshots. Ordinary failed transitions still
roll back their own unchanged optimistic arrays.
The board endpoint reports a missing board and lost project access as 404.
A canonical board refusal therefore retires that project's task prefix,
including its ordinary arrays and saved cards; other project prefixes survive.
Unscoped task arrays, listed-ID arrays and ticket-search arrays can contain the
same project's rows, so they retire too. The dedicated unrelated project reads
remain independent. A 500/transient read keeps successful data and normal rollback.

## Verification ledger

- Returning-navigation product source `d6e877b2d` passed admin typecheck,
  lint, 136 focused unit tests and eight local UI lifecycle tests on Maxis,
  with zero skips. The selected admin suites contain no DB cases. The
  [compiled desktop/phone journey](native-admin-cache/evidence/returning-navigation/README.md)
  reproduces the baseline gap, restores the saved rows while their live reads
  remain held, opens a saved person and verifies refusal/account retirement.
- Production source `01c1b6c0f`: admin typecheck, scoped lint and all seven
  translations passed. Focused gate `2048fe6aa` passed 120 unit + 2 local UI
  tests, zero skips, 11/11 Turbo tasks. These admin tests contain no DB cases.
- Run `pnpm exec turbo run test:menu-loading test:ui:menu-loading --filter=@nessie/admin --concurrency=1`
  with DATABASE_URL exported. UI tests remain local, never CI.
- Local headless `test:e2e:read-cache` uses strict synthetic HTTP contracts and
  does not establish production latency or server entitlement behavior.
- The compiled native-wrapper navigation journey runs locally with
  `node admin/e2e/native-admin-cache/navigation-journeys.mjs`. Set
  `NATIVE_ADMIN_CACHE_BASELINE_DIST`, `NATIVE_ADMIN_CACHE_DIST`,
  `NATIVE_ADMIN_CACHE_EVIDENCE`, `CHROMIUM_PATH` and this worktree's
  `NESSIE_ADMIN_PORT`. It primes separate real browser profiles at the exact
  baseline/final bundles, closes each browser process, then holds the session,
  channels, agents, people and favourites responses during restart. Desktop
  and phone screenshots compare saved Starred and project-channel navigation;
  the final journey opens a saved person, exercises a live directory refusal
  and switches account while the replacement directory reads remain held.
  This is controlled fixture evidence, separate from physical-device timings.
- Review phase `5300a76e3` passed both widths: actually scrolled directory final
  row and viewport-visible Retry, create draft reopen, first-layout live-title
  blur, changed same-ID canonical title consumption with local edit continuity,
  real autosave PATCH, and complete board/refusal/rollback/reload/filter flow.
- Cold phase `975c5215c` passed both widths with the held Loading branch visibly
  scrolled into the viewport. Review and cold supply the current 42 PNG inventory.
- Board phase `43ec21bf8` is separate supporting proof paired with the isolated
  old-unkeyed expected failure; the old implementation read an empty initial
  title during first-layout blur. Experimental bytes were restored before proof.
- Default ALL `cc71d6c11` remains historical proof of unchanged 25 agent titles,
  order, More and paging. Final combined-tree ALL verification is still required.
- Unknown fixture routes and caught React exceptions fail proof; current arrays
  are empty. Expected resource and unload proxy errors are not counted as zero
  console errors. Exact source pins, commands, hashes and limitations live in
  [MENU-D evidence](../evidence/2026-10-16-menu-loading/MENU-D/README.md).
