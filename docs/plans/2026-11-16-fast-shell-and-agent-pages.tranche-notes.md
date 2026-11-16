# Tranche notes: fast shell and agent pages

Temporary working notes for the seven tranches of
[the plan](2026-11-16-fast-shell-and-agent-pages.md). The orchestrator deletes this file at
integration. Line numbers were read on 16 November and may have moved; treat them as pointers.

## Working rules

**Checkout and branch.** Your checkout is yours alone; write nowhere else. Run `git fetch origin`,
create `t3/agents-fast-<letter>` from `origin/t3/agents-fast`, and confirm it contains
`3f497f75de`. Then `git submodule update --init --recursive`, `pnpm install --frozen-lockfile`,
`pnpm prisma:generate`.

**Shared machine.** Minis has 16 cores for seven tranches and other sessions.
- Set `TURBO_CONCURRENCY=2` and pass `--no-daemon` to every Turbo command.
- Never run the whole repository's `pnpm test`, `pnpm build` or `pnpm typecheck`. Run Turbo with
  `--filter` for the packages you touched, and the focused gates in `docs/testing/focused-gates.md`.
- One heavy command at a time. If total CPU is above 85 %, wait a minute and look again.
- Keep the checkout on `C:`. Do not build, serve or test anything on another machine.

**Database.** Start your own throwaway Postgres container named `nessie-fast-<letter>-pg`, with the
same image as the existing `nessie-agents-speed-pg` container
(`docker inspect --format "{{.Config.Image}}" nessie-agents-speed-pg`), bound to `127.0.0.1` on your
tranche's port below. Apply the whole migration chain to it. Export `DATABASE_URL` for every test
run; without it the Postgres suites skip and a green run proves nothing. Never point anything at
the durable development database. When you finish, remove your container by its name and nothing
else.

**Ports.** `NESSIE_API_PORT` / `NESSIE_ADMIN_PORT` (and `NAV_E2E_API_PORT` / `NAV_E2E_ADMIN_PORT`
for browser suites), and the Postgres port:

| Tranche | API | Admin | Postgres |
| --- | --- | --- | --- |
| A | 5611 | 5612 | 55811 |
| B | 5621 | 5622 | 55821 |
| C | 5631 | 5632 | 55831 |
| D | 5641 | 5642 | 55841 |
| E | 5651 | 5652 | 55851 |
| F | 5661 | 5662 | 55861 |
| G | 5671 | 5672 | 55871 |

**Git.** Small commits, each subject ending ` [skip ci]`, pushed at once to your own branch. No
pull request, no merge, no push to any other branch, no rewriting pushed commits.

**Checks before you report.** Typecheck and lint through Turbo for every package you touched; the
package test scripts through Turbo with `DATABASE_URL` exported; the root `lint:*` scripts that
cover your files; for admin changes the headless browser suites that cover the surfaces you changed
(`@nessie/admin` `test:e2e:*`, evidence folders outside the checkout). Report each command with its
exit code. Never pipe a gate through `tail` or `Select-Object`; read the exit code.

**Decisions.** Do not stop to ask. Decide, write the decision and its reason in your report, and
carry on. If you need a change in another tranche's file, build up to the seam, describe the exact
change, and finish the rest.

**Report** (your last message, under 500 words): branch and final SHA; endpoints and files added,
changed, removed; numbers before and after (database queries, UOA calls, requests) and how you
measured them; every check with its exit code; what you did not verify; changes you need in other
tranches' files; traps for whoever integrates.

**Known traps.**
- A catalogue row (`AgentCatalogueRecordSchema`) is still assignable to `AgentRecord`, so typecheck
  will not catch a consumer reading a field the row no longer carries.
- Prisma `contains` does not escape `%` or `_`.
- Agent names are unique per team; ties in name order only happen between a team agent and system
  agents.
- A dev build doubles every shell read (React StrictMode). Measure requests on a production build
  (`vite preview`).
- A required field added to a schema must be added at every place that builds that object by hand,
  fixtures included, or `.parse` fails at runtime.
- A new realtime event kind must be inert for old clients during a blue-green deploy.
- A React Query mutation object is new on every render; never put one in a dependency array.

## A. Request path: code map

Pipeline (`api/src/index.ts:261-281`): knowledge context, request timing
(`api/src/lib/request-timing.ts:66`), rate limiter (`api/src/lib/global-auth-hook.ts:86`, only some
buckets; `/api/auth/me` and `/api/hosts/team` are checked, one upsert each on `rate_limit_buckets`),
account slot guard, then admission (`global-auth-hook.ts:195` →
`api/src/services/request-admission.ts:113-228`):

- Five database reads in parallel (`:131-139`): user, session revoked (cached 30 s,
  `api/src/services/auth-session-registry.ts:87`), active session, organisation, team.
- Selected-team routes: `admitUoaSelectedTeam` (`:83-103`) →
  `packages/runtime/src/uoa-human-admission.ts:90-177`: three more reads (`:92-97`), a custody read
  and decrypt (`packages/runtime/src/uoa-assurance-custody.ts:21`), a decision cached per process
  for up to 60 s for GET and HEAD with one shared in-flight read (`:130-134`); on a miss
  `/org/assurance/validate` and `/org/me` in parallel (`:138-142`), then custody again (`:156`).
- **The gap:** a request that joins an in-flight admission read does not get the `/org/me` answer in
  its `uoaReadScope` (`:130-133`), so its handler calls `/org/me` again. Those repeats share one
  in-flight read per user (`packages/runtime/src/uoa-org-me.ts:100-115`), which is why half a burst
  answers together about 1.5 s late.
- Routes with `sessionAuthority: 'organization'` or `'billing'` call `authorizeUoaRequest`
  (`request-admission.ts:186`): a fresh `/org/me` every time.
- Billing gate (`api/src/lib/billing-access-hook.ts:15`,
  `api/src/services/billing-access-reuse.ts:42-89`): reuses an allowed answer for 30 s.

Handlers that go to UOA again:
- `/api/auth/me` (`api/src/routes/auth-me.ts:15`): admission `/org/me`, then `buildMeResponse`
  (`api/src/services/auth.ts:250`, `:256-264`) a second one, in sequence.
- `/api/organizations/current` (`api/src/routes/organizations.ts:158-192`): admission, then
  `resolveOrganizationAdministrationAccess`
  (`packages/team-admin/src/organization-administration-authority.ts:62`), then
  `organizationLiveSummary` (`api/src/services/organization-live-summary.ts:16-19`): three in
  sequence. The organisation and membership reads are also sequential.
- `/api/themes` (`api/src/routes/custom-themes.ts:33` →
  `packages/team-admin/src/selected-team-management.ts:27-39`): UOA team read, then `/org/me`,
  sequential, scope not passed.
- `/org/me` again in `packages/team-admin/src/team-directory.ts:34`,
  `api/src/services/tenant-host-team-access.ts:34`, `api/src/services/site-agent-authority.ts:83`,
  the archive access route, and `/api/billing/access` (`api/src/routes/billing-organisation.ts:20`,
  whose billing POST bypasses the reuse).
- Uncached: the roster read (`api/src/services/uoa-identity-directory.ts:135`, `listCurrent`) behind
  `/api/users`; the billing capabilities POST in `api/src/routes/alerts.ts:39,74`.
- The people-display reader (`packages/team-admin/src/live-person-display.ts`) already has a 30 s
  cache and a shared in-flight call; it is the pattern to match.

Database: one Prisma client per process, `connection_limit` 10
(`packages/config/src/config-schema.ts:225`, `api/src/lib/server-context.ts:91`), plus a `pg.Pool`
of 10 for realtime. `Server-Timing` bills UOA time only to the request that started the call; see
`docs/deployment/request-timing.md`.

## B. Boot: code map

Paths under `admin/src`. Provider order in `providers/AppProvider.tsx:53-131`:
`ShellEnvironmentProvider`, `QueryProvider`, `AuthSessionProvider` (startup `/api/auth/me`);
`TenantRouterBootstrap` waits for `/api/hosts/resolve` (`:89`; the comment says it runs beside
`/api/auth/me`, production shows it before); `ApiClientProvider`, `TeamOpeningProvider`,
`ThemeProvider` (`:117`), which holds every child until `/api/organizations/current` and
`/api/themes` answer (`providers/ThemeProvider.tsx:208-221, 314`); then `LocalizationProvider`,
`TenantHostGate`, the router and `AdminShellLayout` (`layouts/AdminShellLayout.tsx:102-149`), which
waits for an authenticated session and a team content key, then mounts `TeamQueryProvider` (a new
QueryClient per team generation) and the shell.

- `/api/hosts/resolve`: `facades/team/tenant-host.ts:40`. `/api/hosts/team`:
  `layouts/tenant/TenantHostGate.tsx:88`, `useTenantTeam` (`tenant-host.ts:86`); it waits for
  resolve and a bearer but mounts below `ThemeProvider`.
- `/api/organizations/current`: `facades/organization/hooks.ts:11`, session-level client.
  `/api/themes`: `facades/organization/themes.ts:11`, key `themeSettingsKeys.scope(user, org, team)`.
- `/api/billing/access`: `AdminShellLayout:155` (`facades/billing/access.ts`), blocks the content
  region while pending, `staleTime` 0, polled every 30 s, refetch on focus.
- `/api/site-agent/pilot`: `SiteAgentHostProvider:29` (`facades/site-agents/chat.ts:24`).
- `/api/auth/me` again every 15 s: `useSessionMe` (`facades/auth/hooks.ts:55`), mounted in
  `FocusModeProvider`.
- `/api/auth/me` already carries the team list (`teamsFromMe`); `/api/teams` overlaps it.
- `providers/ApiClientProvider.tsx:10-17` rebuilds the client when admission, context or token
  change; the presence heartbeat effect depends on it and fires twice.
- No combined boot endpoint exists. `/api/auth/bootstrap` is first-admin setup.
- Query defaults (`packages/client-core/src/QueryProvider.tsx:28-36`): `staleTime` 5 min, no
  refetch on focus, retry 1.

Appearance must resolve before the first content paint (`docs/testing/startup-appearance.md`).
Tranche C owns `AdminShellLayout.tsx`; seed the billing-access key so its gate resolves without a
request, and report any edit you need there.

## C. Shell reads, realtime and idle traffic: code map

Paths under `admin/src`.

- Stream: `lastEventId` starts empty (`facades/realtime/event-stream.ts:59`); the server replays up
  to 24 h, 5,000 events (`packages/runtime/src/realtime.ts:53-71`,
  `api/src/realtime/connection-hydration.ts:124-146`). `useMessageNotifications.ts:186` checks for
  replayed frames; `facades/threads/activity-hooks.ts:151-191` and `facades/alerts/hooks.ts:124-149`
  do not. The fanout waits for every subscriber before the next frame
  (`event-stream-fanout.ts:45-54`). `realtime-gap.ts:44` invalidates every query on a gap.
- `alerts/summary`: `useAttentionSummary` (`facades/alerts/hooks.ts:90`), key `['alerts','summary']`,
  six observers, every 15 s. `alerts?limit=8`: `useAlerts` (`hooks.ts:72`) from `AlertsBell.tsx:53`,
  rows of a closed dropdown, every 15 s.
- `direct-messages/unread`: `facades/threads/unread-direct-messages.ts:10`, every 15 s, invalidated
  by `message.new`, `message.reply`, `message.deleted`, `thread.read` (`activity-hooks.ts:162,187`,
  `read-invalidation.ts:12`). Each invalidation cancels the request in flight and starts another.
- `threads/activity`: `useThreadActivity`, `AdminShellLayout:177` (`activity-hooks.ts:101`), every
  15 s; `resetQueries` on replayed frames (`:185`).
- Directory reads in `layouts/admin-shell/useShellDirectoryReads.ts`: channels (`:15`, also
  `AttentionDisplayManager:52`, `useDirectConversationNavigation:25`), projects (`:16`), teams
  (`:17`), agents (`:18-19`), favourites (`:23`), users (`:24`).
- `agents?scope=all`: `useAgents`, key `agentKeys.allScopes` (`facades/agents/queries.ts:52`), from
  `useShellDirectoryReads`, `useAgentMenu`, `AgentIdentityProvider:33`, `useSidebarDms:74-75`,
  `HelperOf` on the agent page. `agents/retired-identities`: `AgentIdentityProvider:34`
  (`queries.ts:510`). `personal-assistant`: `AgentIdentityProvider:45` and `useAdminShell.ts:78`.
- `integrations/products`: `useAdminShell:67`. `workflow-runs?status=failed`: `AdminSidebarNav:56`.
  `teams/:id/archive/access`: `admin-menu/useAdminNavViewer.ts:13`, `AdminSidebarNav:41`, every 30 s.
- `billing/capability` then `billing/overview`: `BillingAttentionRefresh` →
  `facades/billing/organisation.ts:20,27`, nothing visible, every 60 s.
- `announcements/banner`: `facades/announcements/hooks.ts:53`, every 60 s. `news`:
  `UserMenuTrigger:53-54`, `NewsNotificationBridge:17`, every 30 s.
- Presence: `PresenceProvider:60` every 20 s; heartbeat `PresenceProvider.tsx:97-113` fires twice;
  `bridges/PushSurfacePresenceHeartbeat.tsx:111,174` every 25 s.
- `site-agent/installations/:id/bootstrap`: `hooks/useSiteAgentEmbedSession.ts:26`, inside the
  helper iframe (`SiteAgentHostProvider:82-84`).

Tranche B owns the providers above the shell and seeds `me`, organisation, themes, billing access,
tenant team and the pilot. Tranche D owns the paged agents list; you own `useAgents` and the
identity reads in `facades/agents/queries.ts`.

## D. Agents list: code map

- Hook: `useAgentList` (`admin/src/facades/agents/queries.ts:503`):
  `GET /api/agents?scope=all&listTab=all&limit=&q&cursor&direction`. Availability: one batched
  `/api/agents/availability?ids=` (`AgentsTable.tsx:39`).
- A row shows avatar, name, the pill, role, status, availability, owner, delete, from
  `avatarAttachmentId`, `name`, `role`, `status`, `visibility`/`agentKind`/`systemManaged`,
  `provider`/`localInferenceBindingId`, `owner{displayName,avatarAttachmentId,userId,ownerState}`,
  `ownerUserId` (`AgentCatalogueRecordSchema`, `packages/schemas/src/team-records.ts:491`).
- Per row: `AgentAvatar.tsx:64` fetches `/api/attachments/:id`; `UserAvatar.tsx:74,82` fetches both
  the custom attachment and the `/api/users/:id/avatar` relay.
- Server: `api/src/routes/agent-index.ts:52-86` → `listAgentsPage`
  (`packages/team-admin/src/agent-list.ts:227`). `prepareAgentEntitlementScope` (`:48`) reads the
  organisation and the request's UOA authority. `listByName` (`:284-312`), in one transaction:
  `agent.findMany select id` over the whole entitlement filter (unbounded), a raw query ordering by
  `lower(name)` over those ids with `LIMIT`, then `agent.findMany` with `ownerPrincipal` and
  `bindings`. The total is the id array's length. `hydrateAgentOwnerNames`
  (`api/src/services/agent-owner-display.ts:11`) is one batched read.
- Batch availability (`api/src/routes/agent-activity-routes.ts:105`): per id, a reach check and the
  local-inference projection, as `Promise.all`.
- Indexes (`api/prisma/schema.prisma`, Agent near `:4108`, indexes near `:4300`): Agent has
  `[organizationId]`, `[organizationId, projectId]`, `[organizationId, agentKind, systemManaged]`,
  `[organizationId, ownerUserId]`, `[organizationId, visibility, ownerUserId]`,
  `[avatarAttachmentId]`, `[localInferenceBindingId]`, `[routingProfileId]`, and a partial unique on
  `(team_id, nessie_agent_name_key(name))`. Not indexed: `agents.team_id` outside that unique,
  `deleted_at`, `parent_agent_id`, `lower(name)`, the `ILIKE` search, `channels.visibility` and the
  channel's team (filtered through project). `Channel` has only `[organizationId, type]` and
  `[projectId]`.
- The list page measured 20 → 17 queries and 47.6 → 21.6 KB after the last round.

Tranche C replaces the unpaged catalogue with an identity directory and owns `useAgents`; you own
the paged list only. Tranche E owns the single-agent handlers in `agent-activity-routes.ts`.

## E. Agent page: code map

- Only the active tab body mounts (`admin/src/components/features/agents/page/AgentPage.tsx:83-128`),
  but every tab module is imported statically (`:11-25`); the route chunk is
  `router-lazy-pages.ts:121`.
- `/api/agents/:id`: `admin/src/pages/AgentDetailPage.tsx:37`, `useAgentDetail`, key
  `['agents',id,'detail',gen]` (`queries.ts:65`), prefetched on a row press (`prewarm.ts:162`).
- `/store`: `AgentPageHeader.tsx:40` and `AgentStoreSection` (`AgentAboutTab.tsx:360`), one key.
- `/availability`: `AgentPageIntro.tsx:74`, `useAgentConfigForm.ts:191`, the sidebar row
  (`channels-menu/rows.tsx:113`); `refetchInterval` 30 s (`queries.ts:209`).
- `/status`: `AgentPageIntro.tsx:58`, every tab; feeds Stop and the "using tool" text.
- `/mailbox`: `WhereItWorks` (`AgentAboutTab.tsx:266`), for the address line only.
- `/attention`: `AgentAboutTab.tsx:67` (`api/src/routes/agent-attention.ts:23`). It reads the full
  live-trigger list and 20 runs with their events only to count.
- `/docs`: `AgentPage.tsx:203`, every tab; decides the assistant rail and the remount key (`:229`).
- `agents/models?agentId` (`useAgentConfigForm.ts:103`) and `inference/tiers` (`:111`): every tab,
  shown only by About's Model section. `/model-funding`: built-in or read-only agents; the page
  waits on it (`AgentPage.tsx:205-213`).
- `local-inference/hosts`, `/executors`: `LocalModelNotice.tsx:25,29` through `AgentModelField.tsx:96`,
  inside a closed `<details>`; hosts polls every 30 s.
- Already gated: `settings/scoped` (avatar dialog), telephone voice and models ("More options"),
  `/api/tools` and `/api/mcp/tools` (Access, or after the assistant is asked).
- About also reads channels, projects and the organisation (`AgentAboutTab.tsx:264-265`,
  `ModelDoorways`, `CapabilitySection`) and `agents?scope=all` (`HelperOf`, `:320`), normally cached
  by the shell.
- The rail mounts `DesignerChat` when the reader manages the agent, instructions are readable and
  the view is not Skills or Memories (`AgentPage.tsx:134`). Autosave and the assistant load nothing
  on open.
- Invalidations of `agentKeys.all` reach the list under a phone's page: `mutations.ts:142,178,193,265`,
  `realtime.ts:172`, `model-funding.ts:39`, `useAgentAutosave.ts:254`.

Server:
- `GET /api/agents/:id` (`api/src/routes/agent-index.ts:35`): entitlement, `agent.findFirst`, then
  `loadAgentActivity` (`packages/team-admin/src/agent-activity.ts:46`): every channel the reader can
  access plus two raw queries.
- status (`agent-activity-routes.ts:53`): authority resolved twice; one `findFirst` whose nested
  `take: 1` reads all related rows (`agent-activity.ts:37` says so).
- availability single (`:119`). attention (`agent-attention.ts:23`). store
  (`api/src/routes/agent-store.ts:330` → `publish/publication.ts:116`): six or seven queries, two
  entitlement resolutions. mailbox (`agent-mailbox.ts:33`). docs (`agent-documents.ts:38`).
- `agents/models` (`agent-model-catalog.ts:16`): the subscription listing loops one subscription at
  a time (`agent-model-options.ts:33-40`); with `agentId`, `readAgentModelFunding` lists them again
  (`api/src/services/agent-funding-presentation.ts:71`) and the first result is discarded (`:74`).
- `inference/tiers` (`model-tier-plan.ts:86`): team and access again, then residency, plan, and the
  Ledger catalogue and prices (`model-tier-sources.ts:20-36`).

Tranche F owns the tab panels and their reads; you own the page shell, header, band and About.
Tranche D owns the list handler in `agent-index.ts`; you own its single-agent handler.

## F. Agent page tabs: code map

- Triggers (`admin/src/components/features/agents/AgentTriggerPanel.tsx`): live triggers `:121`,
  email trigger sources `:123` (admins only), dashboard triggers `:125`, done schedules `:126`,
  trigger activity `:130`, trigger registry `:338`, channels `:341`.
- Skills: policy, catalogue, categories, and a skill document when opened
  (`platform-skills/agent-hooks.ts:25,60,68,90`).
- Sub-agents: `useSpecialistTeam` (`specialist-teams/hooks.ts:7`); the outcome job and graph when a
  run is in the address; candidates when adding; tool calls per run.
- To do: paged `/todo-items` (`agent-todos/queries.ts:8`), only when to-dos are enabled.
- Advanced: nothing of its own.

Tranche E turns the static tab imports in `AgentPage.tsx` into lazy ones; keep each panel's default
export and props stable, and report a change if you must make one.

## G. Request-budget gate: notes

- Existing real-stack recipes to build on: `docs/testing/agent-store-real.md`,
  `admin/e2e/navigation/lib/` (`servers.mjs`, `config.mjs`, `browser.mjs`), the mock-LLM harness in
  `docs/standards/testing.md`.
- The stand-in for UOA must count calls by path so the table can show UOA round trips per page.
- Record `Server-Timing` from each response (`docs/deployment/request-timing.md`).
- Pages for `budgets.json` now: `/admin/agents`, `/admin/agents/:id` (About), each other tab of an
  agent, and an idle minute. Keep the format open for more pages; sign-in and team switching come
  next.
