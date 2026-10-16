# Menu saved reads

MENU-D fixes the Projects directory's actual paged key and `{ data, meta }`
envelope. The previous policy recognized only the directory family root and an
array, so that screen never restored. Cursor, direction and page size remain
part of the key; the current no-filter directory is explicitly admitted.
Future search/filter persistence needs its own review.

Saved menu records are shared, explicit product projections. Full DTOs and live
authority are not weakened to accommodate disk snapshots. Agent menu records
and agent-DM channel bindings let expanded conversation names restore before
the canonical full reads answer. The bindings contain no human labels. The
people directory, current organisation, teams and Personal Assistant state stay
live. Project directory rows retain their names and normal destination links;
their people and membership labels wait for the live response.
Human DMs remain single conversations, without the agent-only expandable thread
list. Their profile labels wait for live people reads; the browser fixture proves
that boundary separately from the five restored titles under each of five agents.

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

- Final product source `694df35e8`: 100 unit and 2 local UI tests passed with
  zero skips; 11/11 focused Turbo tasks passed. Admin typecheck, scoped lint and
  all seven locale translation checks passed. These admin tests contain no
  database cases.
- Run `pnpm exec turbo run test:menu-loading test:ui:menu-loading --filter=@nessie/admin --concurrency=1`
  with `DATABASE_URL` exported. UI tests stay local and never run in CI.
- Local headless `@nessie/admin test:e2e:read-cache` uses synthetic HTTP data,
  including held canonical reads. It does not establish production latency or
  server-side entitlements.
- `MENU_SAVED_READ_PHASE=board` resumes the real board/card, task detail,
  transition refusal/rollback, unknown-filter, account and directory-refusal
  journeys at both widths. Results explicitly name the phase; it does not claim
  the earlier agents/directory-paging phases passed. The default `all` runs every
  journey and remains the combined verification command.
- Strict board phase `3fcb2b779` passed at 1280×800 and 390×844, including the
  actual held transition/refusal/failed rollback/immediate reload sequence.
- Default all phase `cc71d6c11` passed both widths, including each of 25 exact
  recent agent conversation names/order, More, directory paging/Retry/doorways
  and the full board phase. All four result records passed.
  Unexpected API routes and caught React exceptions fail the browser result;
  every mounted fixture response has an explicit contract.
- Evidence and exact phase/source limitations are recorded in
  [MENU-D evidence](../evidence/2026-10-16-menu-loading/MENU-D/README.md).

The `review` browser phase recaptures settled cold loading, visible Retry with
the last directory row in view, and the full board journey at both widths. It
forces the real title input's first layout focus to blur synchronously, asserting
its initial live value before passive effects, then checks create-draft reopen
and same-task edit continuity through a live refresh.
