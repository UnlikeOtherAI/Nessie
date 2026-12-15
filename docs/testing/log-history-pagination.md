# Owning log and history pagination

Automation trigger delivery history lives on `/admin/automations/triggers/:id`,
reached from Automations or an agent's trigger row. Its delivery table pages
through `GET /api/triggers/:id/history` with the shared pagination contract:
`limit` at most 100, opaque keyset cursor, forward/backward direction and a total.
Ordering uses creation time and id so tied timestamps do not lose deliveries.
The trigger reader gate runs before both the count and bounded delivery query;
private Personal Assistant schedules remain their author's in their selected team.
Ticket-trigger authors also need current board entitlement inside the selected
team; entitlement to a second team's board never permits reading its deliveries.
The agent panel shows no deliveries: a row links to this page for them. Its own
paged list is the agent's done one-off schedules
([done schedules](../standards/done-schedules.md)).

Dashboard History, opened from a dashboard's header action, pages its versions
instead of stopping at fifty entries. The panel pins the shared footer below its
scrolling history. Dashboard and retained-source access are checked on every read,
including when a cursor is supplied. The source-history security floor remains
unchanged: a version page never widens source visibility. Authorization scans all
retained versions as needed in bounded batches of 100, validates each batch and
discards its source set before reading the next; it never loads the whole history.
Versions keep descending logical revision order even when timestamps tie. The
opaque boundary is resolved by a single-row lookup inside the admitted dashboard;
a removed or another dashboard's boundary is refused rather than restarting a list.

An agent's Memories doorway owns two independently paged inventories: saved
preferences and learned memories. They use the shared footer with separate URL
state and remembered page-size keys. Both queries remain bounded by the selected
limit. Current source checks can remove candidates, so pages deliberately omit
totals, report rows on the current page and retain forward cursors even for an
empty page. Previous walks the visited cursor trail. A remote memory cursor is
an opaque provider offset; it grants no authority and every read rechecks the
person, selected team and source permission. Search/scope changes start a new walk.

Audit inventory: audit events, alerts, workflow runs/failed runs, computer sessions,
platform skill versions, import receipts and communication histories already use
bounded pagination. Conversation transcripts use incremental older-message reads
and are not administrative history tables. Dashboard's five-row summary is an
intentionally bounded in-context preview.
`ThoughtProcessTimeline` and `AgentActivityTimeline` display one run/message's
chronological account inside its conversation; they are detail transcripts,
not an owning history across runs. Finder columns, catalogue shelves and the
sidebar conversation tree remain their existing incremental navigation surfaces.

The contact History tab currently reconstructs at most ten merge operations and
its current CRM link from the contact record; it does not own a durable combined
event stream (earlier links are not recorded). A complete paged contact decision
history needs a durable event contract instead of paging that reconstruction.

Run `DATABASE_URL=… pnpm exec turbo run test:index-pagination --filter=@nessie/api
--concurrency=1` for stable forward/backward pages, private trigger author/selected
team refusal, dashboard team refusal and memory source/ownership boundaries.
Run `pnpm --filter @nessie/admin test:e2e:log-history-pagination` headless for
1280px/390px trigger, dashboard and memory pages, page traversal/reload, narrow
layout, page-size changes and scroll-independent footer placement. Set
`NESSIE_LOG_HISTORY_EVIDENCE_DIR` outside the checkout to preserve screenshots.
