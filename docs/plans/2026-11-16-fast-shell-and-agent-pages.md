# Fast shell and agent pages

Status: built, 17 November 2026, on `t3/agents-fast`. What was built and what was measured is in
"As built" at the end; the request-count measurement and the browser suites were still running when
the branch was handed over.

## Why

Production, nearly empty database, measured in a browser on 16 November
([evidence](#evidence)):

- Opening an agent fires 63 API requests. Opening the agents list fires 45. The list shows its rows
  after 4.1 s.
- About 35 of those requests belong to the shell and fire on every page. They start only after two
  earlier waits: `/api/auth/me`, then `/api/organizations/current` with `/api/themes`.
- An idle tab sends about 37 requests a minute, `/api/auth/me` every 15 s among them.
- On the server a lone request answers in 70 to 120 ms, but a burst waits on repeated UOA
  round trips: `/api/auth/me` makes two `/org/me` calls in a row, `/api/organizations/current`
  three, and a dozen shell reads one more each. Admission alone costs about eight database reads per
  request against a pool of ten connections.
- Every page load opens the event stream with no resume position, the server replays up to 24 hours
  of events, and three handlers refetch once per replayed frame. That is the doubled requests and
  the burst of 25 identical `/api/direct-messages/unread`.

The product pays for every request and every UOA call. The pages must be fast with an empty
database and stay fast with a full one.

## Budgets (what done means)

Measured on a local real stack seeded with 300 agents, production build of the admin, by the
request-budget suite (tranche G). "API request" excludes images, the event stream and the admin's
own static files.

| Moment | Today | Budget |
| --- | --- | --- |
| Cold load of `/admin/agents` until rows are on screen | 45 | 8 API requests, none repeated |
| Cold load of `/admin/agents/:id` (About) | 63 | 8 API requests, none repeated |
| Opening another tab on an agent | several | 1 request the first time, 0 after |
| Idle tab, one minute | about 37 | 4 |
| Requests that must answer before the first paint | 3 waits in a row | 1 |
| UOA round trips for one page load, warm process | 12 or more | 0 |
| UOA round trips for one page load, cold process | 12 or more | 1 (the admission pair, shared) |
| Database queries, paged agents list | 17 plus admission | 6 or fewer, the same for any page size |
| Database queries, agent page | 13 reads, each with admission | 12 or fewer in one request |
| Database queries, admission of a GET, warm | about 8 | 3 or fewer |

A budget that cannot be met is reported with the number reached and the reason. It is never
quietly relaxed.

## Rules for every tranche

1. **One owner per fact, unchanged.** A composite endpoint calls the existing domain operations and
   serialisers; it never restates a query, an access rule or a response shape. The client puts each
   part of a composite answer into the existing facade key for that data
   (`queryClient.setQueryData`), so every existing consumer, mutation and realtime update keeps
   working and nothing is fetched twice. The single endpoints stay for refreshes.
2. **Authority is not weakened.** No access rule, team boundary, disclosure rule or UOA freshness
   window changes. Reuse of a UOA answer stays inside the window admission already allows (GET and
   HEAD only, revocation honoured). Read `docs/standards/uoa-session-assurance.md`,
   `docs/standards/team-model.md` and `docs/standards/horizontal-scaling/overview.md` before
   touching a cache: per-process, bounded, short-lived, never an authority.
3. **Load on demand.** A page asks for what it shows now. Data for a closed tab, a closed menu, a
   collapsed section or a dialog is asked for when it opens. A native `<details>` mounts its
   children while closed, so gate the read, not the markup.
4. **Realtime before polling.** Where an event already announces a change, the event refreshes the
   data and the timer goes. A fallback timer is one request a minute at most and stops while the
   tab is hidden.
5. **No unbounded reads.** No query fetches every row to count or to take the first. Lists page in
   SQL. "Latest one" is `ORDER BY … LIMIT 1` on an index.
6. **Follow the house standards**: `docs/standards/api/architecture.md`,
   `docs/standards/admin/architecture.md`, `docs/navigation/overview.md`, `docs/standards/testing.md`.
   Files stay under 500 lines. No new user-visible strings are expected; if one is needed it ships in
   all seven admin languages.
7. **Stay in your files.** Each tranche lists what it owns. A needed change in another tranche's
   file is reported to the orchestrator, not made. Shared barrels (`index.ts`, route registration)
   take one appended line each.
8. **Prove it.** Each tranche adds tests that fail without the change: query and UOA call counts on
   the server, request counts in the browser fixture. Prove a new test fails by neutralising the
   change once.

## Tranches

### A. Request path (server)

One UOA answer per person per admission window, and a cheap admission.

- The `/org/me` answer that admitted a request reaches that request's read scope whether the request
  started the read, joined one in flight (`packages/runtime/src/uoa-human-admission.ts`, the
  joining path ignores `uoaReadScope` today) or hit the cached decision.
- Every handler reads `/org/me` through that scope. Known callers that go to UOA again:
  `buildMeResponse` (`api/src/services/auth.ts`), `/api/organizations/current` (administration
  access and live summary), `/api/themes` (`selected-team-management.ts`, also reads the team and
  then `/org/me` one after the other), `team-directory.ts`, `tenant-host-team-access.ts`,
  `site-agent-authority.ts`, `/api/teams/:id/archive/access`, `/api/billing/access`.
- Routes with organisation or billing authority call `authorizeUoaRequest` with no reuse at all.
  Give them the same window.
- The roster read behind `/api/users` (`uoa-identity-directory.ts`, `listCurrent`), the billing
  capabilities call in `api/src/routes/alerts.ts`, and the billing call in `/api/billing/access`
  share one in-flight call and the existing short reuse, like the billing gate does.
- Admission reads the user, session, organisation and team in one query, reads custody once, and
  meets the budget above.
- `Server-Timing` (`api/src/lib/request-timing.ts`) reports time spent waiting on a call another
  request started, so a shared wait is visible in production.
- Test: 25 concurrent GETs over the shell's routes against a counting fake UOA make one validate,
  one `/org/me` and one billing access call; a second burst inside the window makes none.

Owns: `api/src/lib/{global-auth-hook,billing-access-hook,request-timing}.ts`,
`api/src/services/{request-admission,auth,billing-access-reuse,organization-live-summary,uoa-selected-team-admission,uoa-identity-directory,tenant-host-team-access,site-agent-authority}.ts`,
`api/src/routes/{auth-me,organizations,custom-themes,billing-organisation,alerts}.ts` (UOA and
billing calls only), `packages/runtime/src/uoa-*.ts`,
`packages/team-admin/src/{selected-team-management,team-directory,organization-administration-authority}.ts`.

### B. Boot (one request before the first paint)

- New `GET /api/shell/boot` (`api/src/routes/shell-boot.ts`, schema `packages/schemas/src/shell.ts`).
  It answers `{ me, organization, themes, billingAccess, tenantTeam, siteAgentPilot }`, each member
  exactly what its own endpoint returns today (`/api/auth/me`, `/api/organizations/current`,
  `/api/themes`, `/api/billing/access`, `/api/hosts/team`, `/api/site-agent/pilot`), from one
  admission. `host` is an optional query input for `tenantTeam`.
- `me` is required. Every other member carries either its exact endpoint DTO or is absent with that
  endpoint's refusal under `refusals[member]` (`status`, `code`, `message`, and optional error
  details). Seed refusals as that facade query's error state; an unrelated helper, theme,
  organisation or billing-read failure must not block content its own endpoint would leave usable.
  Known typed failures use the endpoint's own shared mapper. Unknown member failures use the global
  handler's fixed 500, log and reporting path with the same request id, exactly once; other members
  still answer. Never turn a fault into an empty success or invent an error code.
- Payment-held boot stays reachable: `me`, `organization` and `billingAccess` still answer;
  `themes`, `tenantTeam` and `siteAgentPilot` do not run and carry the existing
  `402 BILLING_ACCESS_REQUIRED` refusal. Keep the current held-team appearance and recovery paths.
- The admin starts with that one request, in parallel with the unauthenticated
  `/api/hosts/resolve`, and seeds each member into its existing key. `ThemeProvider`,
  `TenantHostGate`, the billing gate and the helper doorway then resolve from the cache with no
  request of their own. Mind the two query clients: the session-level one and the per-team one
  (`TeamQueryProvider`).
- Team switch, account switch, sign-in and token refresh use the same boot and keep every existing
  fence (`docs/standards/team-model.md`, `docs/deployment-modes-and-auth-spec/multiple-accounts.md`).
- `useSessionMe` polls `/api/auth/me` every 15 s. Find what it is for and serve that from an event
  or from tranche C's one-a-minute attention read. The API client is rebuilt whenever session or
  context changes (`providers/ApiClientProvider.tsx`), which re-runs effects that depend on it; give
  it a stable identity.
- B's visible-tab fallback reads `me` and billing access once a minute. C's attention
  carrier can replace both by carrying `sessionMe: MeResponse` and
  `billingAccess: BillingAccess`: publish the former to the session client's `authKeys.me`
  and the latter to the selected team's `billingKeys.access(user, organization, team, session)`.
  Remove those two fallback intervals when the carrier is joined. The existing live-Me applier
  retains the preference and entitlement fences.

Owns: `api/src/routes/shell-boot.ts`, `packages/schemas/src/shell.ts` (boot part),
`admin/src/providers/{AppProvider,AuthSessionProvider,ThemeProvider,ApiClientProvider}.tsx`,
`admin/src/layouts/tenant/TenantHostGate.tsx`, `admin/src/facades/{auth,organization,team}/`,
`admin/src/facades/billing/access.ts`, `admin/src/facades/site-agents/chat.ts` (pilot read only).

### C. Shell reads, realtime and idle traffic

- **No replay on a fresh page.** A page that has just loaded reads current state, so its first
  stream connection starts at the head. Replay stays for a reconnect in the same page life, with the
  position held in memory (`admin/src/facades/realtime/event-stream.ts`,
  `packages/runtime/src/realtime.ts`, `api/src/realtime/connection-hydration.ts`). Keep the gap and
  chaos behaviour in `docs/standards/horizontal-scaling/overview.md`.
- **One refresh per burst.** Handlers that invalidate per frame (`facades/alerts/hooks.ts`,
  `facades/threads/activity-hooks.ts`, the unread direct-message key) coalesce to one refresh per
  key per burst and do not cancel a request already in flight.
- New `GET /api/shell/directory`: what the sidebar draws, in one answer seeded into the existing
  keys: channels, projects, teams, people, favourites, personal assistant, product surfaces, and
  agent identities. Agent identities are a new slim record (id, name, role, kind, visibility, owner
  id, avatar reference, retired flag) in `packages/team-admin/src/agent-identity-directory.ts`,
  replacing the unpaged `GET /api/agents?scope=all` catalogue (239 KB for 291 agents) and
  `/api/agents/retired-identities` for the sidebar, direct-message rows and `AgentIdentityProvider`.
  A consumer that needs more than identity reads that agent's record.
- New `GET /api/shell/attention`: every badge in one answer (alerts summary, unread direct
  messages, thread activity, failed workflow runs for admins, news, banner, archive access),
  refreshed by events and one timer a minute while the tab is visible. The 15, 20, 30 and 60 second
  timers on those reads go.
- Reads nothing shows at first paint wait for their surface: the alert dropdown's rows
  (`AlertsBell`), billing capability and overview (`BillingAttentionRefresh`), news, the helper
  iframe's bootstrap if `docs/testing/site-agent-pilot.md` allows it.
- One heartbeat. `PresenceProvider` fires its heartbeat twice and `PushSurfacePresenceHeartbeat`
  runs beside it; presence is also marked by the stream. Keep what each consumer needs with one
  request per interval.

Owns: `api/src/routes/{shell-directory,shell-attention}.ts`, `packages/schemas/src/shell.ts`
(directory and attention parts), `packages/team-admin/src/agent-identity-directory.ts`,
`packages/runtime/src/realtime.ts`, `api/src/realtime/`, `admin/src/facades/{realtime,alerts,threads,presence,channels,announcements,news}/`,
`admin/src/facades/billing/organisation.ts`, `admin/src/facades/agents/queries.ts` (`useAgents` and
identity reads only), `admin/src/layouts/AdminShellLayout.tsx`, `admin/src/layouts/admin-shell/` (`useShellDirectoryReads`,
`useAdminShell`), `admin/src/providers/{AgentIdentityProvider,PresenceProvider}.tsx`, `bridges/PushSurfacePresenceHeartbeat.tsx`,
the sidebar navs and `AlertsBell`.

### D. Agents list

- One request draws the page: `GET /api/agents` (paged) returns list rows, a new
  `AgentListRowSchema` holding only what a row shows: id, name, role, status, the "who it works for"
  source fields, owner display, avatar reference, and availability for the rows that have one. The
  separate `/api/agents/availability?ids=` request goes; its projection runs once for the page, not
  once per id.
- The server pages in SQL. Today `listByName` fetches every entitled id, then orders, then reads
  rows (`packages/team-admin/src/agent-list.ts`). The total comes from a count, the order from an
  index, the search from an index (`lower(name)`; trigram for `ILIKE '%q%'` on name and role;
  escape `%` and `_`).
- A new migration indexes what the entitlement filter uses: `agents.team_id`, `deleted_at`,
  `parent_agent_id`, the channel's team and visibility. Check each with `EXPLAIN` on 5,000 seeded
  agents and report the plans. Existing migrations are immutable.
- One image request per distinct picture: an owner avatar asks both the attachment and the
  `/api/users/:id/avatar` relay today (`UserAvatar.tsx`); the row says which one applies.
- The list hook moves to `admin/src/facades/agents/list.ts`. Pressing a row may prefetch the agent
  page (tranche E's endpoint) once.

Owns: `packages/team-admin/src/agent-list.ts`, `api/src/services/agent-owner-display.ts`, `api/src/routes/agent-index.ts`
(list handler), the batch availability handler in `agent-activity-routes.ts`,
`packages/schemas` list row schema, one migration, `admin/src/components/features/agents/{AgentsList,AgentsTable}.tsx`,
`admin/src/facades/agents/list.ts`, `UserAvatar.tsx`, `AgentAvatar.tsx`.

### E. Agent page (open and About)

- New `GET /api/agents/:id/page` (`api/src/routes/agent-page.ts`, operations in
  `packages/team-admin/src/agent-page/`): everything the header, the band above the tabs and About
  show, with authority resolved once: the record, instructions and core documents, attention,
  availability, running status, the mailbox address line, the publication state, the current model's
  label and funding. Seeded into the existing keys.
- The option lists (`/api/agents/models`, `/api/inference/tiers`, tools, MCP tools, voices,
  executors, local hosts) load when the control that offers them opens. `agents/models` lists
  subscriptions twice and discards the first (`api/src/services/agent-funding-presentation.ts`); fix it.
- Status and availability refresh from events where one exists; otherwise one combined request
  every 30 s while the tab is visible.
- The server reads behind this page stop being unbounded: `loadAgentActivity` reads every channel
  the reader can access; `status` uses a nested `take: 1` that loads every related row; the store
  publication read resolves entitlement twice.
- Tab bodies are code-split (`AgentPage.tsx` imports them all statically).
- On a phone the list stays mounted under the page (`PhoneNavigationLayer.tsx`); it must not
  refetch while covered.

Owns: `api/src/routes/{agent-page,agent-activity-routes (single-agent handlers),agent-attention,agent-documents,agent-model-catalog,model-tier-plan,agent-mailbox}.ts`,
`packages/team-admin/src/agent-page/`, `packages/team-admin/src/agent-activity.ts`,
`api/src/services/agent-funding-presentation.ts`,
`admin/src/components/features/agents/page/` except the tab panels of tranche F,
`admin/src/pages/AgentDetailPage.tsx`, `admin/src/facades/agents/` detail reads.

### F. Agent page tabs

One request the first time a tab opens, none on return.

- Triggers fires seven reads (`AgentTriggerPanel.tsx`): one `GET /api/agents/:id/page/triggers`.
- Skills fires policy, catalogue and categories (`platform-skills/agent-hooks.ts`): one read; a
  skill document still loads when opened.
- Sub-agents (`specialist-teams/hooks.ts`): one read for the team; a run's job and graph when a run
  is in the address.
- To do already pages in one request; confirm it does not load unless open.
- Each composes existing operations and seeds existing keys, as rule 1 says.

Owns: the tab panels (`admin/src/components/features/agents/AgentTriggerPanel.tsx` and its parts, the Skills, To do and Sub-agents tab
components), `admin/src/facades/{platform-skills,specialist-teams,agent-todos}/` and the trigger
facade, `api/src/routes/agent-page-tabs.ts`, `packages/team-admin/src/agent-page-tabs/`.

### G. Request-budget gate

- `test:e2e:request-budget` (`admin/e2e/request-budget/`): a headless walk over a real local stack
  (API, production admin build, throwaway Postgres seeded with 300 agents, a counting stand-in for
  UOA) that loads each page in `budgets.json`, records every API request with its `Server-Timing`,
  and fails on a count over budget, a repeated request, or idle traffic over budget. It prints the
  table a person reads. Local only, never in CI.
- A server helper (`api/test/support/query-count.ts`) that counts Prisma queries and UOA calls for
  one request, for tranches A, D, E and F to assert against.
- `docs/testing/request-budget.md` and a line in `docs/testing/focused-gates.md`.
- Run it on the base first and record the numbers; it must fail there.

## Integration

The orchestrator merges A, D, E, F, B, C, G in that order into `t3/agents-fast`, resolves
conflicts, runs lint, typecheck, the focused gates and the request-budget suite, takes the pictures,
adds the release note, and hands the branch to the PR coordinator. No tranche opens a pull request
or merges.

## Evidence

`prod-timings-2026-11-16.md` in the orchestrator's attachments (not in the repository) holds the
request tables. Summary numbers are in "Why" above. The three code maps the plan rests on (shell
reads, the two agent pages, the server request path) are quoted in each tranche's brief.

## As built

Seven tranches (A to G) were built in parallel by Codex sessions on Minis and integrated on
`t3/agents-fast`. Numbers below are measured unless they say otherwise.

| Budget | Result |
| --- | --- |
| Requests before the first paint: 1 | `GET /api/shell/boot` answers `me`, organisation, themes, billing access, tenant team and helper pilot. Not yet measured in a browser. |
| Agent page: 12 statements or fewer | Measured against Postgres at `65afabf821` (`agent-page-parity-postgres.test.ts`): owner 9, admin 9, read-only member 9, denied reader 4. Live-disclosure candidates: audience member 30, non-member 21, revoked grant 10. All seven cases have member-endpoint parity and 0 UOA calls. The 21 and 30 counts exceed the budget because each live grant candidate needs canonical independent revalidation; the prepared viewer cannot prove its audience channel. |
| Agents list: 6 statements or fewer | The full gate passed at `65afabf821`: hosted 6/6/6 for 1/25/100 rows, hosted-paused 4, ordinary 4/4/4, mixed 4/5/5, configured 5/5/5. The earlier 7 for 25 hosted rows at `ec63af9ee9` did not recur in two repeats; its cause remains unproven and the log is retained. At 50,000 agents a page went from 27.3 ms to 0.27 ms, a search page from 31.5 ms to 1.9 ms, the count from 23.7 ms to 18.1 ms. |
| Admission of a warm GET: 3 statements or fewer | 3, was 8 (tranche A). A burst of 25 requests cold: 1 validate, 1 `/org/me`, 1 billing, was 1/3/1. Warm: 0/0/0, was 0/4/0. |
| Cold page loads: 8 API requests; idle: 4 a minute | Cold-load request counts remain unmeasured; `test:e2e:request-budget` is queued. The production-bundle shell-traffic suite at `943663511a` measured 4 requests in 60.1 seconds idle: two heartbeats, one attention read and one agents list. |

What differs from the plan:

- **Boot has no fallback.** The deploy script rolls the API out before the admin, so a bundle never
  meets an API without `/api/shell/boot`. A boot that fails is a failed start. The directory and
  attention composites do fall back to their member reads, each keeping its own error.
- **Browser fixtures compose boot.** 104 fixture files answered `/api/auth/me` and not boot. The
  shared launcher and every suite that launches Chromium itself now build the boot answer in the
  page from the fixture's own answers (`admin/e2e/navigation/lib/shell-boot-composer.mjs`); see
  `docs/testing/startup-appearance.md`.
- **Access rules are compiled, not rewritten.** The agent page and the list read their facts in a
  few raw statements. The audience rules stay the Prisma predicates the rest of the code uses and
  are compiled to SQL by `agentReadSqlWhere` (`packages/db/src/read-predicate-sql.ts`), which
  refuses anything it cannot express.
- **People in the shell are a display list.** `GET /api/users` reads the current roster, as the
  identity rule requires. The shell uses `GET /api/users/display`, a 30-second display list that
  never seeds the addressing key and names only the selected team's live rooms.
- **Reads reuse a caller's UOA answer for up to 60 seconds, and billing access for 30.** Per
  replica, keyed by the exact caller, team and credential; writes always ask fresh. A role or team
  change in UOA can be invisible to reads for that long. This is what makes the warm budget of zero
  UOA round trips possible, and it is a product decision that has not been confirmed.

Known gaps at handover:

- Realtime, boot and attention code was not security-reviewed. The agent page's access checks
  were, with no widened access found.
- The request-budget suite has never produced a base table, so "today" in the budget table is
  from production timings, not from that suite.
- `GET /api/users` still carries the ids of other teams' rooms a reader shares with a colleague.
  The display list does not.
