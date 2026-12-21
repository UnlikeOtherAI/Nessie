# Page-loading verification

These gates cover the reads used by the existing sidebar, agent home, Threads
inbox, Communications and Alerts surfaces. They preserve their selected-team
and disclosure boundaries while reducing history scans and model work during
an HTTP request. No new screen or control is added.

Export `DATABASE_URL` for a dedicated migrated PostgreSQL database, `TZ=UTC`
and the hosted test encryption ring described in the
[testing standard](../standards/testing.md). Without `DATABASE_URL`, the
PostgreSQL cases skip. Apply all three `20261104` index migrations before
running the gates; the run and trigger-message indexes are concurrent and
remain in their own immutable migrations.

## Sidebar and unread DMs

Run `pnpm exec turbo run test:boot-queries --filter=@nessie/api --filter=@nessie/team-admin --concurrency=1`.

`api/test/boot-queries-db.test.ts` compares channel recency, unread DMs and
agent activity with the previous queries as oracles. Fixtures include older
messages, per-conversation read cursors, private rooms, another team's DM and
another person's Personal Assistant home. Agent records retain the latest
visible message, run and tool call. The team-admin gate also covers agent
entitlement and team isolation. Exact unread counts still scan unread history;
the optimization does not introduce a second unread store.

## Agent pages and suggestions

Run `pnpm exec turbo run test:agent-page-queries --filter=@nessie/api --filter=@nessie/team-admin --filter=@nessie/worker --concurrency=1`.

The gate covers Threads activity, Communications and Conversations ordering,
keyset cursors, unread totals, other teams, foreign agents and withheld
replies. Real-row interleavings revoke room membership, remove an attributed
update, or delete the requested or foreign agent between candidate selection
and final hydration. Earlier candidate keys cannot preserve access.
Threads tests also insert private replies and change disclosure scopes between
preflight, SQL paging and hydration. Unapproved private replies affect neither
previews nor counts, including a restricted reply outside the preview page.
A changed selected reply is checked again; repeated changes return a conflict
instead of publishing the stale page.

Suggestion reads enqueue `agent.home_suggestions` without waiting for
the model; tests cover concurrent claims, cooldown, redelivery, superseded
claims, malformed output and source revocation during inference.

Run the existing `@nessie/admin test:e2e:agent-conversations` and
`test:e2e:agent-suggestions` commands locally and headless. Use
`NESSIE_COMMUNICATION_ONLY=1` for the focused real-stack
[communication reader](agent-communications-e2e.md). The suggestions journey uses
`admin/e2e/agent-conversations/suggestions.mjs`, real API/worker/PostgreSQL and
scripted inference. It checks desktop, tablet and phone, cached reloads,
the exact sent suggestion, its private destination, Back and outsider refusal.
Use this worktree's free `NAV_E2E_API_PORT` and `NAV_E2E_ADMIN_PORT`.

The admin retains its ten-second suggestion reuse window. While the server
reports an unfinished recent generation claim, it polls every three seconds;
otherwise it polls once per minute. Late observers must not restore
`refetchOnMount: 'always'` and duplicate the initial request.

## Alerts

Run `pnpm exec turbo run test:alerts --filter=@nessie/db --filter=@nessie/api --concurrency=1`.

The gate covers every visibility arm across the selected team, another team
and another organisation; sparse recipient windows and cursor ties; list
totals requested by the Alerts page; the one-query summary; mark-read;
announcement backfill; and conformance isolation. See
[reading the bell](../standards/user-alerts.md#reading-the-bell) for why the
recipient window is limited before applying the visibility predicate.

The two admin changes affect request parameters and polling only. Rendered
labels, layout and navigation are unchanged, so the PR has no visibly changed
screen requiring a Before/After pair. Inspect the existing desktop and phone
surfaces during the headless flows.

## Agent list to model settings

Agent profile intent preloads the same admitted, generation-scoped detail query
as `useAgentDetail`. It never requests generic activity status: that endpoint
deliberately withholds system-managed activity, and its 404 retires the agent's
cached family. Warming it used to replace a successfully loaded Personal
Assistant Settings page with “agent not found.”

Run `pnpm exec turbo run test --filter=@nessie/admin --concurrency=1` with
`DATABASE_URL` exported. `admin/test/prewarm.test.ts` covers the shared key and
fetcher, built-in status refusal, signed-out intent and late responses after a
team change. No database connection is used by these admin unit cases.

Run `pnpm --filter @nessie/admin test:e2e:agent-detail` locally and headless,
with free `NAV_E2E_API_PORT` / `NAV_E2E_ADMIN_PORT` and
`AGENT_DETAIL_EVIDENCE` outside the worktree. The existing Personal Assistant
fixture uses the real Agents list, detail page and refusal-retirement policy.
It keeps generic status unavailable while checking keyboard and phone row entry,
one detail request, the displayed model, the picker, reload, transient read
recovery and a genuine missing-agent refusal. No native build is required.

Telephone voice choices and settings wait for the first expansion of the
model options. The fixture checks that closing and reopening the disclosure
keeps the controls mounted without another pair of requests.

## Populated threads and tickets

On Threads, start with multiple screens of conversations. All headings,
open actions and read controls must be available immediately. The first
conversation mounts immediately. The others load their messages and editor
within 300 px of the scrolling pane or on keyboard focus. Jump to the last
card and return to a typed reply. Its text should survive without another
read. The UI test in `admin/test/seen-in-viewport.test.tsx` covers the
visibility, focus and observer cleanup rules.

From a project board, open a ticket in an epic. Check for one detail request
and no separate request for the displayed epic. Change tabs and return to
Details. Close and reopen the ticket inside one minute and check that a
fresh refusal removes the dialog and its conversation link.
