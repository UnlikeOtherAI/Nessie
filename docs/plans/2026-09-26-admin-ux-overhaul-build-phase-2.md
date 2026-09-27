# Admin overhaul, phase 2: the Agents group

**Build plan:** [2026-09-26-admin-ux-overhaul-build.md](2026-09-26-admin-ux-overhaul-build.md) ·
**Plan:** [2026-09-26-admin-ux-overhaul.md](2026-09-26-admin-ux-overhaul.md) ·
**Branch:** `feat/admin-overhaul-p2`, ports 5482/5483, database `nessie_p2`.

Phase 2's task list, then the as-built notes: where the work differs from the
list, or adds to it. The build plan keeps a pointer to this file, so its
section stays short enough for the other phases' notes.

## Table of Contents

- [Routes](#routes)
- [Task list](#task-list)
- [As built](#as-built)
- [Left after this phase](#left-after-this-phase)

## Routes

`/admin/agents/designer` and `/admin/agents/designer/:id` are deleted (router,
registry row, lazy page, `AgentDesignerPage.tsx`); nothing redirects.
`/admin/agents/new` is the agent page's create flow (Flow, depth 2, parent
Agents, `flowOwnsBack` with the `returnTo` state the designer took; state
`mode` = `create|configure`). `/admin/agents/:id` (Detail, depth 2) takes
`?tab=about|instructions|access|schedule|activity|settings` (default About) in
place of `?agentTab=`, which existed only because the quick-view drawer
rendered the strip over a conversation's `?tab=`; the drawer becomes a summary
with "Open agent page". `/admin/agents?scope=mine|shared|built-in`.
`/admin/apps?tier=integrations|all` (default Integrations; `?filter=` kept on
All apps). `/admin/apps/:slug?tab=about|connect|accounts|agents|manage`.
`/admin/computers/:id?tab=overview|agents|sharing|sessions|activity`.
`/admin/automations?tab=triggers` gains `?agent=` and `?project=`. Every
emitter moves in the same change: the Create menu and shell
(`useAdminShell`), the agents list, the channel's create-agent and Agent-tab
doorways, the workflow designer's New agent, `AgentAvailability`'s Repair,
`ApprovalGate` and `TaskChecklistTab` to-do links, the e2e suites, and the
docs; outside `admin/src`, the Designer blueprint's and
`browserbase-setup-prompt.ts`'s "Tools tab" become "Access tab", and
`global-agent-chat.ts` stops naming the Agent Designer page.

## Task list

1. **Status sentences.** `admin/src/lib/status-sentences.ts`, exported and
   unit-tested: one `{ label, sentence, tone }` per state for agents,
   schedules and triggers, computers, connections and app installs
   (`needs_reauthorization`, `pending_setup` and kin), with the plan's five
   words (Connected · Needs attention · Turned off · Not finished · Error) for
   anything connected and a plain sentence, never the enum, for an unknown
   value. Adopted on every page of this group; other phases adopt it later.
2. **The agent page** (`components/features/agents/page/*`, one file per
   tab). About: what it is, Provided-by-Nessie note, model, where it lives
   (channels and projects linked), what it may use (chips into Access),
   attention items, recent activity, parent agent read-only. Instructions:
   `AGENTS.md` and manner, the agent's documents (the existing Knowledge
   workspace), checklists (to-do templates, Repeat on a schedule).
   Access: built-in and app tools (grouped, collapsed), cloud browser, email
   address, doorways to Apps and Computers; today's per-object panels stay
   until phase 4's grant component. Schedule: the agent's triggers with Run
   now, Pause, Resume, Reauthorize and Edit, and New schedule opening the
   editor in place (owner-only reads, so a member reads who manages them).
   Activity: conversations, current run, to-dos, run failures, mailbox link,
   helpers only when any, tool log and message details folded (§12.4 kept as
   a collapse). Settings: name, role, model (plan and admin doorways, local
   approval), effort, run limits in minutes and dollars, voice, visibility
   (fixed), to-dos, ownership, delete. One form state and one Save across
   Instructions and Settings; tools keep their own writer, so an edit never
   re-sends a stale tool policy. The Design Assistant docks on every tab for
   a manager and moves to the tab whose control it changes. A reader who
   does not manage the agent sees the same tabs read-only with Message and
   Create a copy you own (the existing clone route) and who to ask; a
   built-in agent shows only the tabs that work. The thought-stream
   placeholder is deleted.
3. **Create flow** at `/admin/agents/new`: Create (guided chat) and
   Configure (the Settings, Instructions and Access panels the page uses)
   modes, Create agent landing on the new agent's page.
4. **Agents list**: tabs Mine · Shared · Built-in with the Provided-by-Nessie
   note, New agent, the table with a status sentence and Message per row.
5. **Apps**: the Integrations tier (Mail and calendar · Chat · Tickets and
   code · Browsers · AI; one card per service linking to
   `/admin/apps/integrations/<slug>` for the ten slugs phase 4 builds) and the
   All apps tier (today's registry, search, Installed filter, category, Add
   a custom app, Community badge). The app page: About (hero, capabilities,
   links), Connect (for you, for a project or channel, for the company, in
   words; the connect dialog opens on the chosen audience; the project-source
   handoff and DeepWater's controls), Accounts (Reconnect, Refresh
   capabilities, Disconnect, Connect another, Remove all accounts), Agents
   with access (today's panel), and for administrators Manage: Review new
   capabilities (owner approval of pending capabilities through the existing
   registry status route) and Lock.
6. **Lock API.** `setCatalogEntryLocked` lets any organisation admin lock an
   instance-wide entry, which reaches every tenant. It becomes: an admin
   locks their own organisation's entries, the instance administrator any;
   `AppDetailRecord.canLock` carries the decision so the page greys and names
   it otherwise. Unit tests in `@nessie/mcp-manage`, the schema and the API
   route. A per-organisation lock of shared entries needs a table and is
   left as a named follow-up.
7. **Computers**: the computer page's Overview (status sentence, last seen,
   what it offers, local apps) · Agents · Sharing · Sessions (this
   machine's coding sessions with View and Close) · Activity (in use now,
   standing access, changes to review for this machine, recent work); the
   Computer menu unchanged; the list keeps Pair a computer, Sessions and
   Reviewed drafts (build decision in the build plan) with plain copy; the
   run launcher in plain words.
8. **Automations**: agent and project filters on Schedules and triggers,
   status sentences, schedules described without "cron", webhook headers and
   key and event names and filter under an Advanced fold in the editor, and
   the trigger page's copy without vendor names.

**Order:** 1, 2 with 3 and 4 (the designer's removal is one change), 5, 6,
7, 8, then docs, browser suites, screenshots, the kimix review and the pull
request. **Left for later phases at the start:** the shared Allow grant
component, Check access, Used in and the integration pages (phase 4);
`/api/triggers/upcoming` and the tool-grant switch (phase 6); the Messages
decision (§12.4).

## As built

Numbered as the task list.

1. `lib/status-sentences.ts` words agents, schedules and triggers, deliveries
   (status, the door a delivery came through, the run it started), computers,
   sessions and why one stopped, why no computer can take a run, the desktop
   app's own process, and anything connected in the five words; an unknown
   value reads "Unknown", never itself. `lib/schedule-words.ts` says a
   repeating schedule's timing in words ("Weekdays at 09:00 (Europe/London)"),
   and a timing it does not cover as "On a repeating schedule".
2. The agent page's Schedule panel is titled Schedules and triggers and links
   to `/admin/automations?agent=<id>`; the Design Assistant opens with the
   page and greets "On this page I can …"; a built-in agent shows About,
   Instructions, Access and Settings. The Instructions and Manner fields carry
   their own labels, so they sit on the tab without a second section title.
   Access opens Check access (phase 4's dialog) from its Tools and apps
   section, and a Check access remedy that says to turn a tool on opens that
   tab: `agentToolsHref` is `/admin/agents/:id?tab=access`
   (`api/test/access-check-hrefs.test.ts`). Its Tools and apps section is
   the one place an agent's tools are chosen, built-in ones by category: an
   ordinary tool's page in Advanced › Tool registry (phase 6) sends people
   here. A model list that cannot be read says why in words
   (`page/model-catalog-error.ts`), never its error code.
3. As listed.
4. The list's parameter is `?scope=mine|shared|built-in` (default Shared).
   The agents, computers and triggers tables opt out of the shared viewport's
   10rem cell floor (`data-layout="fixed"`), so a phone keeps each row's
   actions on screen. The Agents page's entitlement rule,
   `buildAgentEntitlementWhere` (`@nessie/team-admin`, shared by the computer
   reads and model pins), now leaves out a deleted agent on every arm, the
   owner's own included; `agent-list-deleted-db.test.ts` fails on the old
   rule. A spawned helper stays in it, because a helper's page is reached
   through its parent.
5. The app page is titled by the app's display name. Accounts appears once an
   account is connected; Manage only for an organisation administrator.
   Agents with access is phase 4's one grant control (`AllowAgents`) for each
   connected account, keyed `app:<connection>`; an app with no account of its
   own (a built-in, or a product-managed service such as DeepWater) keeps the
   app-wide list, which says how its access is decided. The Integrations
   shelf takes its ten slugs from `@nessie/schemas`, and a unit test pins each
   card's address to the integration pages' own path helper, which a
   component may not import.
6. `canLockCatalogEntry` (`@nessie/mcp-manage`): an instance-wide entry needs
   the instance administrator, an organisation's own entry its administrator.
   The per-organisation lock of shared entries and the locked-apps read
   (`GET /api/apps?locked=true`) for Company connections were left here and
   are built in the closing follow-up at the end of this file.
7. Local apps stay on the Sessions tab, as `docs/standards/executor-sharing.md`
   has them, rather than on Overview, which says what the approved permission
   set offers. Agents is the same grant control over `computer:<id>`.
   Activity's Changes to review lists the reader's own drafts from that
   machine, for anyone who has some, administrator or not. The list keeps
   Pair a computer, Sessions and Reviewed drafts, and a computer or session
   opened from anywhere goes Back to where it came from.
8. The unused `?create=` intent is gone (the Schedule tab opens the editor in
   place); a list narrowed to one agent creates for that agent. Trigger status
   reads On · Turned off · Needs attention · Error.

## Left after this phase

- `web/src/pages/executors.tsx` still describes an older computer page
  (Operations, Access and Attention tabs).
- `ExecutorAgentsPanel` and the `executor-agents` browser suite are no longer
  mounted anywhere, now that the computer page's Agents tab is the grant
  control; they can be removed.
- Two stale lines in files other phases own:
  `docs/running-the-apps/windows-desktop.md` ("review Permissions and grant
  agents access separately" is now Sharing, with agents on the Agents tab) and
  `docs/standards/personal-model-subscriptions.md` ("the Agent Designer model
  picker" is now the model picker on an agent's Settings tab and in New
  agent's Configure mode).

## Closing follow-up: copy and docs

Six retired-screen or vendor-name fixes, plus one flagged mid-task; copy only.

- `docs/running-the-apps/windows-desktop.md` step 4: Permissions → Sharing,
  agents on the Agents tab.
- `docs/standards/personal-model-subscriptions.md`: "the Agent Designer model
  picker" → the model picker on an agent's Settings tab / New agent's Configure.
- `web/src/pages/executors.tsx`: Operations/Access/Attention → Agents, Sharing
  and the header's Computer menu; access and sharing now read as immediate
  (`executor-sharing.md`), so the password list drops from four items to two.
- `admin/e2e/marketing-shots/snapshot.sql`: the Designer prompt's "Tools tab"
  → "Access tab".
- Build brief rule 5: `MailboxConnectionsPanel` → `AccountsList` /
  `MailboxConnectionForm scope="team"`; the phase 4 deletion note stays.
- Vendor name out of rendered notices: the automatic-access reauthorise
  notice and both `team-switch-message.ts` failures say "your sign-in
  provider" (test updated); Company connections' cloud-browser blurb drops
  Browserbase.
- Kept as genuine help text (reasons in the report): `AvatarPanel`,
  `MemberDetailsDialog`, `TeamAvatarPanel`, `TeamProfilePage.renameHelp`,
  `OrganizationProfilePage`, `CreateTeamDialog`.
- Grep sweep: only source-path/third-party-URL false positives and two
  historical records left alone — full list in the report.

## Closing follow-up: per-organisation app locks

- **Lock.** `McpCatalogOrganizationLock` (migration `20260927100000_mcp_catalog_organization_locks`):
  one organisation's lock on an app every organisation shares — organisation, entry, `lockedAt`,
  `lockedBy` (a user id only), unique on the pair. `McpCatalogEntry` is unchanged.
- **One rule.** `mcp-catalog-effective-lock.ts` (`@nessie/mcp-manage`): locked for an organisation
  is the flag or that organisation's row. The install and endpoint gate, the store's list, page and
  cards, both app-connection offers, `connector_library_search` and `/api/mcp/catalog` read it.
- **Who.** `catalogLockScopes`: `instance` for the instance administrator on a shared entry,
  `organization` for owners and admins; `/lock` and `/unlock` take `{ scope? }` and refuse a scope
  not held. `AppDetailRecord` gains `locks` and `lockScopes` beside `canLock`.
- **Read.** `GET /api/apps?locked=true` (`listLockedStoreApps`): every store app locked for the
  caller's organisation, whole, to owners and admins only (Company connections' audience).
- **Admin.** Manage › Lock (`AppLockControl`) says "Locked for every organisation on this Nessie"
  or "Locked for your organisation", when and by whom, offers the viewer's own lock and keeps
  anybody else's inert with who can lift it. Locked apps (`LockedAppsList`) reads the new list
  without the "not listed" note; rows link to the app and name each lock, the author through the
  people directory (`useLockerName`). Words in `app-lock-presentation.ts`.
- **Proof.** `catalog-locking` and `catalog-effective-lock` tests, `api/test/app-locks-postgres`,
  `admin/test/app-lock-presentation`; screenshots in `e2e/screenshots/admin-overhaul-followup-lock/`.
- **Left.** Manage is shown to organisation owners and admins only, so an instance administrator
  who is a plain member locks for everyone through the API. The hero still disables Connect on a
  locked app for owners and admins, who are exempt (phase 2's `appCardAction`). A lock on an entry
  the store does not list still gates installs but, having no page, is not listed.

## Closing follow-up: code loose ends

Branch `feat/admin-overhaul-followup-code`, after phases 2 to 6 landed.

- **Overview** counts `listCompanyAccounts` (every team's and the
  organisation's accounts, beside `listAccounts`) by status word: one
  `accounts_need_attention` item per scope, so a team's cloud browser counts.
- **`DataTable`** sizes a fixed table's Open column (4rem); `AccountsList`
  drops its breakpoint width.
- **Knowledge sharing** lists the team on a sign-in-provider session:
  `useTeamMembers` reads the route's `{ items, permissions }`; the unused
  `TeamMembersResponse` and `TeamInvitationsResponse` are gone, and the
  access readout's Open project members opens Settings › People.
- **Security** on a phone: Export and Verify integrity are compact.
- **Removed** `ExecutorAgentsPanel`, its dialog, hooks, suite and flags.
- **Suites:** tabbar-full, browser-cloud, agent-documents-disclosure,
  connected-mail (Windows start, News) and `phone-gesture-*` (the bar's Back
  once published).
- **Left:** the header overflow engine budgets a fixed 152px lane against the
  whole header width, so other phone headers still squeeze their title
  (Connected accounts, "Connecte…" at 390px); no browser suite presses an
  executor review card again after its review closes.
