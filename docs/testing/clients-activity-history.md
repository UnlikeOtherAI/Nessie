# Clients Activity history

The owning home is **Open agent activity** in a Clients account's Agents
section. Inbox's agent line continues to open its exact work thread. History
and its thread/reply routes remain inside Clients; ordinary Channels,
favorites and project navigation never discover these internal rooms.

`GET /api/comms/endpoints/:id/activity/threads` uses the same live selected-team
and endpoint admission as the exact Activity read, then counts and reads only
that room's threads with a non-deleted, top-level, non-system update. It uses
the shared keyset cursor, stable `createdAt DESC, id DESC`
order and `limit + 1` records. PostgreSQL then groups message timestamps
only for that bounded page of ids, returning at most one latest non-deleted
top-level non-system timestamp per thread. A nested Prisma relation `take: 1`
is deliberately avoided: its default query strategy reads all matching
messages before applying the per-thread limit in memory. No prompt, message body or identity
profile is copied into the history contract. Previous reverses the same bounded
query. The bare Activity read also prefers reviewable work before an empty
thread fallback. Foreign cursors cannot widen the room. Original thread ids
remain intact.

The DataTable opens that exact thread through the existing ChannelWorkspace.
History has the shared bottom PaginationFooter and its own scoped size
preference. URL page state survives reload and Back. The history row carries
that pagination state into its exact thread URL, so
the shared Back resolver can restore it after a full document reload too.
Legacy `?thread=` links replace themselves with the canonical thread path. A kickoff-only thread says
**No agent updates yet.** The same wording describes an empty history: work
may have started before its first reviewable update. Neither state invites a send.

Export an exclusive migrated `DATABASE_URL`, then run:

```sh
pnpm exec turbo run test:clients-ownership --filter=@nessie/api --filter=@nessie/admin --concurrency=1
```

The API history regression creates eight retained threads with tied dates,
a kickoff-only newest thread, an older agent notice and a deleted-only thread.
Only the five reviewable threads become table rows; no records are removed.
One contains 251 visible messages; a SQL-shape regression rejects raw message
row materialization and requires the page-id-bounded timestamp aggregate.
It checks
forward/backward pages, exact links, foreign room/thread rejection, selected-team
isolation even with membership in both teams, and revoked/foreign admission.
The existing ownership suite also checks ordinary directory/favorite exclusion.

Run the existing owning browser fixture locally, headless:

```sh
pnpm --filter @nessie/admin test:e2e:clients-activity
```

At 1280 and 390 pixels it retains the account doorway/manager-versus-reader
checks, walks two bounded history pages across reload, opens a kickoff-only
thread by exact link, returns to history, opens the older retained approval
notice, checks deep links/replies, Back and the independently saved page size,
and asserts no composer, Join or favorite. Twenty-six mocked reviewable
history rows force the standard footer. API tests
own database admission and paging; browser screenshots prove rendering and
interaction with mocked HTTP responses, not live provider delivery.

Set `COMMS_SHOTS_DIR` outside the worktree to preserve screenshots. Keep this
UI evaluation out of CI; ordinary admin units remain render-free.
