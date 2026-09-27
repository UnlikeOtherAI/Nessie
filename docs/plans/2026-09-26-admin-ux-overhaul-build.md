# Admin overhaul: build plan and route map

**Status:** in progress · **Plan:** [2026-09-26-admin-ux-overhaul.md](2026-09-26-admin-ux-overhaul.md) ·
**Integration branch:** `feat/admin-overhaul` ·
**Task branches:** `feat/admin-overhaul-<task>`, each in its own worktree ·
**Landing:** one pull request to `main` per phase, merged when CI is green.

This file is the contract every build task follows. The plan says what the
admin becomes and why; this file says exactly which route becomes which, who
does what, and how each task proves it is done. It also records the decisions
taken after two independent pre-build reviews (Kimi K3 and Codex) checked the
plan against the code.

## Table of Contents

- [Rules for every task](#rules-for-every-task)
- [Decisions from the pre-build reviews](#decisions-from-the-pre-build-reviews)
- [The route map](#the-route-map)
- [Query intents that move with their route](#query-intents-that-move-with-their-route)
- [Sidebar, menus and roots](#sidebar-menus-and-roots)
- [Phase 1: structure](#phase-1-structure)
- [Later phases](#later-phases)
- [Phases 2 to 6 in parallel](#phases-2-to-6-in-parallel)
- [Verification of a phase](#verification-of-a-phase)

## Rules for every task

1. **Worktree and branch.** Work only in your own worktree, on a branch from
   `feat/admin-overhaul`. Commit as you go with the attribution line, push the
   branch after every commit, and never touch another worktree.
2. **Read first.** `AGENTS.md` (Rule zero, Workflow, Code Quality),
   `docs/navigation/overview.md` and the chapters it lists,
   `docs/standards/design-system.md`, the plan's §6 to §8, and this file.
3. **Greenfield, no redirects.** Old routes are deleted, including every
   legacy redirect row in `router.tsx` and `navigation/surfaces.ts`, and pages
   that no longer exist are deleted. Every in-app `Link`, `navigate()` target,
   `parentOf` in `navigation/surface-parents.ts` and the registries, alert deep
   link in `facades/alerts`, header Back target, menu item and test assertion
   moves to the new route in the same change. Nothing may link to a path that
   no longer exists: a grep of `admin/src` for `'/settings/`, `'/agents`,
   `'/apps`, `'/tokens`, `'/audit`, `'/policy` and `'/ops` must return only
   the new families.
4. **The navigation framework is the only way.** A route exists in
   `router.tsx` and in the surface registry with depth, parent and identity;
   page and filter state is a query param written with `replace`; one
   `ScreenHeader` per screen; every strip is `TabBar`; no new overlay family;
   phone roots are `contextualList` rows. `node scripts/lint-navigation-surfaces.mjs`
   passes.
5. **One component per surface.** A thing shown at two scopes is one
   component with a scope prop. `SecretsPanel`, `MembersRosterPanel`,
   `ModelAvailabilitySettings`, `CloudBrowserPanel`, `LocalInferenceEnablement`
   and `MailboxConnectionsPanel` already are; reuse them, never copy them.
6. **Code quality gates.** Files under 500 lines; `node scripts/lint-admin-layers.mjs`
   passes; colours are tokens; no nested cards; no `any`; no default exports.
7. **Vocabulary.** Every label you add or touch follows the plan's §7 table.
   "Organisation" in labels, never "Organization". No infrastructure vendor or
   protocol name (UOA, Infisical, Ledger, Browserbase, MCP, IMAP, OAuth) in a
   label or heading; the services people connect (Google Workspace, Microsoft
   365, Slack, Jira, Linear, GitHub, Trello) are named by their names.
8. **Docs move with routes.** Any document that describes current behaviour
   and names a route or label you changed is updated in the same change:
   `docs/standards/*`, `docs/navigation/*`, `docs/testing/*`, the guides at
   `docs/*.md`, `CLAUDE.md`, `AGENTS.md`, and `web/`. Historical records
   (`docs/done/*`, dated `docs/plans/*` other than the two overhaul documents)
   are not rewritten.
9. **Prove it.** Before reporting, run from the repository root and report the
   real exit code of each:
   - `node scripts/lint-navigation-surfaces.mjs`
   - `node scripts/lint-admin-layers.mjs`
   - `node scripts/lint-markdown-structure.mjs`
   - `pnpm exec turbo run typecheck --filter=@nessie/admin`
   - `pnpm exec turbo run lint --filter=@nessie/admin`
   - `DATABASE_URL=postgresql://nessie:nessie@127.0.0.1:55432/nessie pnpm exec turbo run test --filter=@nessie/admin`
   - a headless Playwright screenshot of every route you added or moved, at
     1280 px and 390 px, using the harness in `admin/e2e/navigation/lib`
     (`startApi`, `startAdmin`, dev-login) on the port pair this file
     assigns to your task, and read each screenshot before claiming it renders.
10. **Report.** Files changed, what moved where, what you could not finish and
    why, the commands above with their results, and the screenshot paths.

## Decisions from the pre-build reviews

Two reviewers read the plan against the code before this build started.
These are the decisions taken on what they found; each is binding on the
tasks below.

- **No redirects, and every emitter changes.** The plan's earlier sentences
  about redirects are superseded. Every place outside `admin/src` that mints,
  links, asserts or documents an admin route changes in T4 (the list is in
  that task). A paired-agent verification URI printed before the deploy is
  restarted; `docs/standards/paired-agents.md` drops its old-route redirect
  contract and names the new route.
- **Every query intent moves with its route.** The table below is part of the
  route map; a row is not done until its intents resolve at the new address.
- **Members keep their team roster.** Any member on an SSO session reads their
  own teams' rosters today; People keeps that. `/admin/people` carries a scope
  switch from T1 (Organisation for organisation administrators, plus each team
  the viewer belongs to), and the Organisation sidebar group renders whenever
  any of its items is visible, so a member sees "Organisation · People".
- **Security is not owner-only as a page.** The audit log stays owner-only;
  the programs-signed-in-as-people list, Allow pairing and revocation stay
  reachable by organisation administrators, as today.
- **"Apps and accounts" is renamed "Company connections"** (`/admin/connections`)
  so it cannot be confused with Apps.
- **Voice stays in the agent's Settings; manner moves to Instructions.**
- **Usage and limits never shows credits.** It shows local usage (tokens,
  estimated cost) and budgets in local units; credits stay on Credits and
  billing; the `?uoa_billing=` checkout return lands on `/admin/billing`.
- **Budget modes keep Inherit.** Off means inherit; the plain names are
  Inherit · Warn · Stop automations · Switch to a cheaper model · Unlimited.
- **A mailbox keeps two decisions.** The access row and the agent's mailbox
  tools stay two writes shown together; no write rewrites the other.
- **A person's own app install reaches their own requests without a grant**;
  shared installs stay pending until approved and off per agent until granted.
- **Agent assignment and sharing on a computer apply immediately**; only
  lifecycle changes take the password or code confirmation.
- **Identifiers.** The ban on ids outside Advanced does not cover security
  confirmations: "This device" shows the session id, pairing shows the
  fingerprint.
- **Reviewed drafts stay reachable across machines.** The Computers list keeps
  its Reviewed drafts header action (it shows reviews from machines the person
  can no longer open) as well as the per-computer Activity entry.
- **Local AI without a paired computer** stays where it is reachable: the
  Local AI section (Find Ollama on this computer, host status) lives on the
  Connected accounts page's AI plans tab, whether or not a computer is paired.
- **Held for later phases** (not lost): audit export needs an API route
  (phase 3); "agents still using a disabled model" needs a filtered agents
  read (phase 3); an ordinary member's Schedule tab stays read-only while
  trigger writes are owner-only (phase 2 copy); the conversation Details panel
  and the project overview route choice are phase 5.

## The route map

Old routes are removed without redirects. "Same page" means the existing page
component moves to the new route with its label changed as noted.

### Your settings (avatar menu; `/settings/*`)

| Old | New | Page |
|---|---|---|
| `/settings` | `/settings` | Phone: the Your settings list. Desktop: redirects to `/settings/profile` |
| `/settings/account?tab=profile` | `/settings/profile` | `SettingsProfilePage` without the Session card |
| `/settings/account?tab=notifications` | `/settings/notifications` | Same page |
| `/settings/account?tab=appearance` | `/settings/appearance` | Same page |
| `/settings/account?tab=security` | `/settings/security` | Sections: Active sessions · Programs signed in as you (today's personal Paired agents list, Pair an agent, `?code=` opens the decision dialog) · Password (local accounts) · This device (session id, issued, auto redirect) |
| `/settings/paired-agents/:credentialId` | `/settings/security/programs/:credentialId` | `PairedAgentDetailPage` |
| `/settings/account?tab=agents` | `/settings/accounts?tab=browsers` | Cloud browser panel and browser sign-ins, as a tab of Connected accounts |
| `/settings/connections?tab=…` | `/settings/accounts?tab=…` | `ConnectionsPage` (T3 re-tabs it) |
| `/settings/connections/:id` | `/settings/accounts/:id` | `ConnectionDetailPage` |
| `/settings/secrets` | `/settings/keys` | `SecretsPage`, titled Saved keys |
| `/settings/statuses`, `/settings/statuses/:id` | `/settings/status`, `/settings/status/:id` | `StatusesPage`, `StatusDetailPage`, titled Status |
| `/tokens` (member) | `/settings/usage` | `TokenUsagePage` (member projection); the row is shown only when the billing capability is available |
| (new) | `/settings/computers` | The computers list filtered to Mine · Shared with me, Pair a computer; rows open `/admin/computers/:id` |
| `/settings/agent-access` | removed | |
| `/settings/profile`, `/settings/security`, `/settings/notifications`, `/settings/appearance` (old redirects) | real routes now | |

### Admin (rail; `/admin/*`)

| Old | New | Page |
|---|---|---|
| `/settings` (Admin landing) | `/admin` | Phone: the Admin sidebar list. Desktop: redirects to `/admin/agents` |
| `/agents` | `/admin/agents` | `AgentsPage` |
| `/agents/designer`, `/agents/designer/:id` | `/admin/agents/designer`, `/admin/agents/designer/:id` | `AgentDesignerPage` (phase 2 folds it into the agent page) |
| `/agents/:id` | `/admin/agents/:id` | `AgentDetailPage` |
| `/agents/:id/mailbox` | `/admin/agents/:id/mailbox` | `AgentMailboxPage` |
| `/apps`, `/apps/:slug` | `/admin/apps`, `/admin/apps/:slug` | `AppsPage`, `AppDetailPage` |
| `/agents/executors` | `/admin/computers` | `ExecutorsPage`, titled Computers; "Pair a computer"; Reviewed drafts and Sessions header actions kept |
| `/agents/executor-sessions` | `/admin/computers/sessions` | `ExecutorSessionsPage` |
| `/agents/executors/:id` | `/admin/computers/:id` | `ExecutorDetailPage` |
| `/agents/executors/:id/sessions/:sid` | `/admin/computers/:id/sessions/:sid` | `ExecutorSessionPage` |
| `/agents/triggers` | `/admin/automations?tab=triggers` | `TriggersPage` inside the Automations page |
| `/agents/triggers/:id` | `/admin/automations/triggers/:id` | `TriggerDetailPage` |
| `/agents/task-sets` | `/admin/automations?tab=batch-jobs` | `TaskSetsPage`, titled Batch jobs |
| `/agents/task-sets/new`, `/agents/task-sets/:id` | `/admin/automations/batch-jobs/new`, `/admin/automations/batch-jobs/:id` | Same pages |
| `/agents/workflows` | `/admin/automations?tab=workflows` | `WorkflowsPage` unchanged inside |
| `/agents/workflow-designer`, `/agents/workflow-designer/:id` | `/admin/automations/workflows/designer`, `…/designer/:id` | `WorkflowDesignerPage` |
| `/settings/members`, `/settings/team/members` | `/admin/people?scope=organisation|team:<id>` | `MembersRosterPanel` with the scope switch; the local-install roster (`SettingsMembersPage`'s local sections, each person's agents, the agent buckets, Add member) at organisation scope; Automatic team access as its tab |
| (new) | `/admin/teams` | Teams list: name, picture, members count, Open |
| `/settings/team` | `/admin/teams/:teamId?tab=general` | `TeamProfilePage` content, plus the team's call provider (from Organisation › Agents) |
| `/settings/team` (Agents tab) | `/admin/teams/:teamId?tab=overrides` | T1: `TeamAgentsPage` content (cloud browser, AI on own computers) · T2: the team's effective values with inheritance chips, each opening `/admin/models` or `/admin/connections` at `?scope=team:<id>`, where the controls now live |
| `/settings/team/models` | T1: `/admin/teams/:teamId?tab=models` · T2: `/admin/models?scope=team:<id>` | `ModelAvailabilitySettings` with `teamId` |
| `/settings/team/secrets` | T1: `/admin/teams/:teamId?tab=keys` · T2: `/admin/keys?scope=team:<id>` | `SecretsPanel scope="team"` |
| `/settings/organization?tab=profile` | `/admin/organisation?tab=profile` | `OrganizationProfilePage` |
| `/settings/organization?tab=appearance` | `/admin/organisation?tab=appearance` | `OrganizationAppearancePage` |
| `/settings/organization?tab=agents` | `/admin/connections` | Company connections. T1: the former `OrganizationAgentsPage` content (shared mailboxes, company cloud browser; the call provider moves to the team page) · T2: the scope-switched page |
| `/settings/organization/models` | `/admin/models` | `OrganizationModelsPage` content, titled AI models |
| `/settings/organization/secrets` | `/admin/keys` | `SecretsPanel scope="organization"`, titled Keys |
| `/settings/organization/paired-agents` | `/admin/security?tab=programs` | `OrganizationPairedAgentsPage` content incl. Allow pairing, titled Programs signed in as people |
| `/settings/organization/paired-agents/:credentialId` | `/admin/security/programs/:credentialId` | `OrganizationPairedAgentDetailPage` |
| `/audit` | `/admin/security?tab=audit` | `AuditLogPage` content |
| `/ops/usage` | `/admin/usage` | `OperationalTelemetryPage`, titled Usage and limits (phase 6 splits telemetry and pricing out) |
| `/tokens` (manager) | `/admin/billing` | `TokenUsagePage` |
| `/agents/tools`, `/agents/tools/:id` | `/admin/advanced/tools`, `/admin/advanced/tools/:id` | `ToolsPage`, `ToolDetailPage`, titled Tool registry |
| `/policy` | `/admin/advanced/access-rules` | `PolicyPage`, titled Access rules |
| `/ops` | `/admin/advanced/health` | `OpsHealthPage`, titled System health |
| `/settings/push` | `/admin/advanced/push` | `PushCredentialsPage`, titled Mobile push setup |
| avatar menu › Debug | `/admin/advanced/debug` | The session-debug dialog's content as a page |
| `/workflows`, `/workflows/tools`, `/chats`, `/work`, `/settings/tools`, `/settings/agents` | removed | |

Unchanged: `/channels/*`, `/projects/*` (the project section labelled Executors
is retitled Computers), `/knowledge-base/*`, `/documents/*`, `/mail/*`,
`/alerts`, `/feedback`, `/search`, `/threads`, `/unread-messages`, `/login*`,
`/bootstrap`.

## Query intents that move with their route

| Old address | New address | Emitted by |
|---|---|---|
| `/settings/account?tab=profile|notifications|appearance|security` | the four `/settings/<page>` routes | shell, tests |
| `/settings/account?tab=agents` | `/settings/accounts?tab=browsers` | `api/src/routes/browser-cloud-agent-session.ts` banners |
| `/settings/organization?tab=agents` | `/admin/connections` | same banners |
| `/settings/organization?tab=appearance` | `/admin/organisation?tab=appearance` | `ColoursPanel`, docs |
| `/settings/connections?tab=<id>` | `/settings/accounts?tab=<id>`, T3's ids: `email` and `calendar` → `mail` (the default, so the bare address) · `slack` → `chat` · `tools` → `tickets` · `inference` → `ai` · `browsers` unchanged | alerts, model picker (`?tab=ai`), PA tool copy |
| `/settings/connections?connected=&error=&provider=` | `/settings/accounts?connected=&error=&provider=`, consumed intents of the Your settings row; the notice lands on the provider's tab (`slack` → `?tab=chat`, `google` and `microsoft` → `mail`) | `api/src/routes/comms/oauth-routes.ts`, `board-sources/callback-page.ts` |
| `/settings/connections?tab=inference#local-inference-host-<id>` | `/settings/accounts?tab=ai#local-inference-host-<id>` | `facades/alerts/hooks.ts` |
| `/settings/members?membersTab=automatic&automaticMembershipRule=<id>` | `/admin/people?scope=organisation&tab=automatic&automaticMembershipRule=<id>` | `facades/alerts/hooks.ts` |
| `/settings/paired-agents?code=<code>` | `/settings/security?code=<code>` | `api/src/routes/mcp-agent-auth.ts` verification URI, `well-known-mcp-resource.ts` |
| `/apps?filter=installed` | `/admin/apps?filter=installed` | catalogue |
| `/apps/:slug?tab=overview|capabilities|accounts|agents&connect=true` | `/admin/apps/:slug` with the same params | app cards, custom-app discovery, setup cards |
| `/apps/:slug` → project `?section=sources&connect=<provider>` | unchanged project intent | `AppBoardSourceAction` |
| `/agents/:id?agentTab=<t>` | `/admin/agents/:id?agentTab=<t>` | alerts, e2e |
| `/agents/designer?designerSection=&designerMode=&visibility=&parentId=` and `returnTo` state | `/admin/agents/designer` with the same | Create menu, agent rows |
| `/agents/:id/mailbox?conversation=&mailboxFilter=` | `/admin/agents/:id/mailbox?…` | Email tab |
| `/agents/executors?create=personal|team|project`, `#confirmationToken`, `?accessChange=`, `?promotion=` | `/admin/computers?…` | avatar menu, cards, e-mails |
| `/agents/executors/:id?tab=agents|sessions|permissions|activity` | `/admin/computers/:id?tab=…` | executor cards, alerts |
| `/agents/triggers?create=&status=&type=&search=&trigger=` | `/admin/automations?tab=triggers&…` | agent Activity, alerts |
| `/agents/triggers/:id#machine-access` | `/admin/automations/triggers/:id#machine-access` | `facades/alerts/hooks.ts`, worker trigger-health dispatch |
| `/agents/tools?status=&source=&search=&instance=&deepWaterInstance=` | `/admin/advanced/tools?…` | app pages |
| `/agents/task-sets/new?sourcePageId=&sourceVersionId=&format=` | `/admin/automations/batch-jobs/new?…` | Documents doorway |
| `/agents/task-sets/:id?item=` | `/admin/automations/batch-jobs/:id?item=` | `worker/src/run/task-set-tools.ts` |
| `/agents/workflows?template=&installation=&run=&failedRuns=&demonstrationDrafts=` | `/admin/automations?tab=workflows&…` | worker workflow-failure dispatch, channel Automations |
| `/tokens?uoa_billing=<v>` | `/admin/billing?uoa_billing=<v>` | `facades/billing/checkout-return.ts`, root redirect |
| `/ops/usage` | `/admin/usage` | `worker/src/control/budget-alert-dispatch.ts` |
| `/settings/push` | `/admin/advanced/push` | `api/src/services/push-credentials.ts` test push |
| `/settings/executors` (never existed) | `/admin/computers` | `packages/team-admin/src/task-set-processors.ts` |

## Sidebar, menus and roots

- **Rail.** `NAV_ITEMS` ids unchanged (`channels`, `projects`, `knowledge`,
  `admin`, `search`); Admin's `to` is `/admin`; `ADMIN_ROUTE_PREFIXES` is
  `['/admin']`. On `/settings/*` no rail item is active and the sidebar column
  shows the Your settings list.
- **Admin sidebar** (`admin-nav-items.tsx`), three groups; a group renders
  whenever any of its items is visible:
  - `agents` "Agents", everyone: Agents `/admin/agents` (also active for
    `/admin/agents/…`), Apps `/admin/apps`, Computers `/admin/computers`,
    Automations `/admin/automations`.
  - `organisation` "Organisation": People `/admin/people` (any member on an
    SSO session, owner or can-manage-org otherwise), Teams `/admin/teams`
    (owner or admin), Organisation `/admin/organisation` (can-manage-org), AI
    models `/admin/models` (owner or admin), Company connections
    `/admin/connections` (owner or admin), Keys `/admin/keys` (owner), Usage
    and limits `/admin/usage` (owner), Credits and billing `/admin/billing`
    (owner or admin), Security `/admin/security` (owner, admin or
    can-manage-org; the audit tab keeps its owner gate inside).
  - `advanced` "Advanced", collapsed by default, visible when owner or
    super-admin: Tool registry (owner), Access rules (owner), System health
    (super-admin), Mobile push setup (super-admin), Session debug (owner or
    super-admin).
- **Your settings list** (new `settings-nav-items.tsx`): Profile,
  Notifications, Appearance, Status, Connected accounts, Your computers, Saved
  keys, Usage (only when the billing capability read says it is available),
  Security.
- **Avatar menu:** Availability · Status · Your settings · Send feedback ·
  Sign out. The Executors rows and Debug leave the menu. The panel shares the
  Channels project menu's border, radius, surface, shadow and 32px row rhythm;
  action icons sit on the left as 14px outline glyphs with a 2px stroke.
- **Roots.** `/admin` and `/settings` are `contextualList` roots: on a phone
  the list is the page; on desktop each redirects to its first page. Back from
  a Your settings page returns to where the person came from (`parent:
  'origin'`), as `/alerts` does today.
- **Create menu, team switcher, top bar:** unchanged in phase 1.

## Phase 1: structure

Sequential unless marked parallel. Port pairs are per task so worktrees never
collide: T1 5470/5471 · T2 5472/5473 · T3 5474/5475 · T4 5476/5477 · T5 5478/5479.

### T1 Navigation skeleton (Opus)

Everything in "Sidebar, menus and roots", every row of the route map, and
every intent row above, with these compositions built from existing
components:

- `/settings/security`: sections in this order: Active sessions
  (`ActiveSessionsTable`), Programs signed in as you (the personal paired
  agents table, Pair an agent action, `?code=` handling from
  `PairedAgentsPage`), Password (`SecuritySettingsPage`'s form), This device
  (the Session card from `SettingsProfilePage`).
- `/settings/accounts`: `ConnectionsPage` with one added tab, Browsers,
  holding `CloudBrowserPanel scope="user"` and `MyBrowserLoginsPanel` (from
  `UserAgentsPage`, which is deleted); `MyBrowserLoginsPanel` renders whether
  or not a personal browser account exists.
- `/settings/computers`: the executors list component with a
  `?filter=mine|shared` strip defaulting to mine, Pair a computer.
- `/admin/security`: `TabBar` Audit log · Programs signed in as people.
- `/admin/automations`: `TabBar` Schedules and triggers · Batch jobs ·
  Workflows, each tab rendering the existing list page's body with its own
  intents; the three list pages' own headers collapse into the one
  Automations header.
- `/admin/organisation`: `TabBar` Profile · Appearance.
- `/admin/connections`: the former `OrganizationAgentsPage` content minus the
  call provider, titled Company connections.
- `/admin/people`: `MembersRosterPanel` behind a scope switch (Organisation
  when can-manage-org; each team the viewer is in), the Automatic team access
  tab at organisation scope, and the local-install roster sections at
  organisation scope on a local install.
- `/admin/teams`: a list from `useTeams` (name, picture, member count when the
  roster read allows, Open); `/admin/teams/:teamId` with `TabBar` General ·
  Overrides · AI models · Keys built from the existing team pages' content
  (T2 has since folded AI models and Keys into the scoped pages, leaving
  General and Overrides);
  the call-provider select from `CallProviderSettingsPanel` for this team on
  General; the team's People is a link to `/admin/people?scope=team:<id>`.
- `/admin/advanced/debug`: a page rendering the session-debug dialog's content.
- Delete: `UserSettingsPage`, `UserAgentsPage`, `TeamSettingsPage`,
  `TeamMembersPage`, `TeamModelsPage`, `TeamSecretsPage`,
  `OrganizationSettingsPage` (replaced), `OrganizationAgentsPage`,
  `OrganizationModelsPage` shell (content moves), `OrganizationSecretsPage`,
  `SettingsRootRoute` redirect, `AgentAccessRedirect`, every legacy redirect,
  and `admin-nav-items.tsx`'s User, Team, Organisation, Governance and
  Platform groups.
- Tests: update every test that pins nav items, routes, parents or labels
  (the reviews listed: `agents-nav-designer`, `billing-ops-boundary`,
  `instance-admin-nav`, `members-nav-doorway`, `native-touch-navigation`,
  `phone-navigation-routes`, `phone-navigation-transition`,
  `phone-navigation-stack`, `navigation-surfaces-total`,
  `navigation-redirect-route`, `navigation-layout`, `navigation-intent`,
  `navigation-controller`, `prewarm`, `route-code-splitting`,
  `screen-header`, `push-surface`, `owner-gate`, `super-admin-gate`,
  `team-models-page`, `apps-*`, `alert-row-*`, `trigger-url`,
  `uoa-billing-checkout-return`, `secrets-settings`, `team-invite-*`,
  `member-roster-confirmations`, `model-subscription-device-link`,
  `caller-call-dialog`, `knowledge-local-back`, `local-inference-host-status`,
  `executor-*`, `sidebar-rail-product-surfaces`, `tool-picker-groups`,
  `governance-actor-names`, `agent-*`, `deep-water-research-render`), and
  the `admin/e2e/navigation` cases that visit moved routes.
- Docs: `docs/navigation/*.md` examples, `docs/standards/*.md` and the
  guides that describe current routes, `CLAUDE.md`; amend the plan's own
  tree and mapping where this file changed a decision.

### T2 Organisation group consolidation (Opus, after T1)

- `/admin/models?scope=organisation|team:<id>`: one page, scope switch
  (`TabBar` of Organisation plus each team the viewer administers),
  `ModelAvailabilitySettings` with the matching `teamId`, the AI-on-own-
  computers policy (`LocalInferenceEnablement`) for the selected scope.
- `/admin/keys?scope=…`: `SecretsPanel` with the matching scope.
- `/admin/connections?scope=…`: organisation scope shows the company cloud
  browser (owner) and the install locks list (read-only in phase 1); team
  scope shows that team's shared mailboxes and cloud browser.
- `/admin/teams/:teamId`: the AI models and Keys tabs become links into the
  pages above with the team preselected; Overrides shows the effective values
  with "Set by organisation" chips and links.

As built:

- **One switch.** People, AI models, Company connections and Keys share
  `useAdminScope` (rules in `admin/src/lib/admin-scope.ts`, each page's scopes
  in `admin/src/pages/admin/scope-entitlements.ts`). People moved onto it, so a
  member now sees its Organisation scope disabled with the reason instead of
  absent. An address naming a team the page does not offer is an error on
  screen; a viewer without the organisation lands on their working team (else
  the first offered), written into the address with a replacing redirect.
  `useTabParam` returns the named value as a third element for this.
- **Scopes follow the API gates.** AI models: the organisation for its owner,
  every team for any owner or admin; Test is the owner's at either scope and
  is shown disabled, with the reason, to an admin; the own-computers policy
  is shown only to the organisation-administration standing its reads need,
  read from the server's one answer (`useOrganizationAdministration`), which
  on an unbound local install already allows a local owner or admin. Keys:
  the owner at every scope; anybody else is refused with a
  doorway to Saved keys. Company connections: owner or admin at every scope;
  a shared cloud browser account (company or team) is the owner's to connect,
  so an admin sees its form and Disconnect greyed and saying so (`InertGate`,
  the `ScopedSettingGate` treatment extended as R9 asks) while setting the
  lock and home page, at the organisation's scope as well as a team's.
  The team catalogue's pagination no longer writes its own `?scope=`, which
  collided with the switch, and the page's provider filter is
  `?modelProvider=`, because T3 made `?provider=` Connected accounts'
  consumed OAuth return and a name is state or consumed, never both.
- **Company connections.** The organisation's scope holds the company cloud
  browser and Locked apps. The lock list is read from the catalogue's
  Installed view, the only read that reports a lock and can be read whole:
  `/api/apps` has no lock filter and `/api/mcp/catalog` stops at 500 of the
  roughly 6,700 entries. So a locked app nobody here connected is not listed,
  and the section says so; a complete list needs a filtered read, held with
  the app page's Lock for phase 2. A team's scope holds that team's shared
  mailboxes (listed and connected for it alone) and its cloud browser; a mail
  surface's "Open mailbox settings" finds a shared mailbox's team when pressed.
- **The team page** keeps two tabs, General and Overrides, as the route map
  names them (the plan's §6.9 would make fewer than three concerns sections).
  Overrides reads the team's narrowing, own-computers policy, shared
  mailboxes, cloud browser account and home page, and keys, with "Set by
  organisation", "Set by this team", "Locked by organisation" and "Locked by
  this team" chips; each row opens the owning page at `?scope=team:<id>`, or
  is greyed with who holds it — Keys for anyone but the owner, and the
  own-computers row for anyone without the administration standing.
- **Open, outside T2:** `GET /api/browser-cloud/connections` never returns a
  team's own connection, so a team's cloud browser panel cannot show a
  connected team account. It predates this change and needs the backend.

### T3 Connected accounts re-tab (Opus, after T1, parallel with T2)

`/settings/accounts` tabs: Mail and calendar (today's Email tab plus the
Calendar & Meet connect action and the Google capabilities), Chat (Slack),
Tickets and code (Project tools), Browsers (T1's tab), AI plans (model
subscriptions and Local AI). Each tab keeps every control it has today,
including the OAuth landing (`?connected=`, `?error=`, `?provider=`) and the
`#local-inference-host-<id>` anchor; the connection detail stays at
`/settings/accounts/:id`.

As built: a connection detail opened from a cold link on a phone Backs to the
bare Connected accounts address (the Mail and calendar tab), while a warm Back
returns to the provider's own tab, because the framework's cold fallback is
page-level and cannot know the provider.

### T4 Old routes outside `admin/src` (Opus, after T1, parallel with T2)

Every emitter of an admin path outside `admin/src` moves to the new route,
with its tests. The reviews found these; grep for more before finishing:

- `api/src/routes/mcp-agent-auth.ts` (verification URI and `?code=`),
  `well-known-mcp-resource.ts`, `comms/oauth-routes.ts`,
  `board-sources/callback-page.ts`, `browser-cloud-agent-session.ts`,
  `call-link-error.ts`, `api/src/services/push-credentials.ts`.
- `worker/src/control/budget-alert-dispatch.ts`, `trigger-health-dispatch.ts`,
  `workflow-failure-dispatch.ts`, `push-delivery-core.ts`,
  `web-push-delivery.ts`; `worker/src/run/executor-coding-sessions.ts`,
  `task-set-tools.ts`, `pa-tools/tool-output.ts`, `workflow-authoring.ts`,
  `agent-conversations.ts`, `calls.ts`, `executors.ts`, `gmail-send-tool.ts`,
  `google-access.ts`.
- `packages/runtime/src/browserbase-setup-prompt.ts`, `credits.ts`,
  `builtin-agent-tools.ts`, `builtin-email-account-tools.ts`,
  `budget-admin.ts`; `packages/team-admin/src/global-agent-blueprints.ts`,
  `global-agent-executor-catalogue.ts`, `task-set-processors.ts`;
  `packages/schemas/src/agent-pairing.ts`; `packages/mcp-manage` app paths.
- `mobile/src/lib/tabs.ts` (`/settings` → `/admin`) and its test;
  `desktop/src-tauri/src/local_inference/origins.rs`;
  `executor/tray-windows/src-tauri/src/service_identity.rs`, `commands.rs`;
  `executor/menubar-macos/Sources/Core/ApprovedAPIOrigin.swift` and its tests.
- `web/src/home/content.ts`, `web/src/pages/mcp.tsx`.
- Every `admin/e2e/*` suite that visits or asserts an old route.
- The docs that describe current behaviour and name old routes:
  `docs/standards/paired-agents.md`, `inference-model-availability.md`,
  `calls.md`, `comms-connector.md`, `connected-mailboxes.md`,
  `design-system.md`, `personal-model-subscriptions.md`, `mcp-connectors.md`,
  `global-agents.md`, `deepwater.md`, `customer-billing.md`,
  `capability-health-alerts.md`, `app-store.md`, `agent-ownership.md`,
  `agent-email.md`, `tech-and-run-budgets.md`, `team-model.md`,
  `task-sets.md`, `task-set-agent-tools.md`; `docs/navigation/*.md`;
  `docs/web-push.md`, `docs/token-ledger-spec.md`, `docs/secret-management-spec.md`,
  `docs/functionality.md`, `docs/external-tool-integration.md`,
  `docs/connected-mailboxes.md`, `docs/agent-email.md`,
  `docs/organization-governance-spec.md`, `docs/knowledge-base-requirements.md`,
  `docs/deployment/*.md`, `docs/testing/*.md`.
Run the unit tests of every package touched (`pnpm exec turbo run test --filter=<pkg>` with `DATABASE_URL`).

### T5 Vocabulary pass (Sonnet, after T2, T3, T4 merge)

Labels, titles, eyebrows, tab names, button labels and empty-state copy in the
pages the restructure touched, per the plan's §7: Computers, Pair a computer,
Programs signed in as you, Saved keys / Keys, AI models, Your AI plans, AI on
your computer, Usage and limits, Access rules, System health, Mobile push
setup, Status, People, Batch jobs, Schedules and triggers, Organisation,
Automatic team access, Prevent overrides, Sign out this device. Raw status
enums to sentences belongs to phase 2.

## Later phases

2. The agent page's six tabs with the designer folded in (parent agent shown
   read-only on About; voice in Settings); Apps in two tiers with the
   Capabilities list, Installed filter, Remove all accounts, Refresh
   capabilities, the project-source handoff and DeepWater's cancel-research
   controls kept; the computer page's four tabs; Automations polish; raw
   enums to sentences.
3. Admin › Overview; the local-install roster fix; Security's audit filters,
   an export route and Verify integrity; a filtered agents read for "still
   using this model".
4. The accounts read model and one grant write; the Integrations pages;
   Check access; Used in.
5. Project settings consolidation; the conversation Details panel (keeping the
   Conversations and Browser tool doorways and the single-agent tabs); one
   project overview route with the Channels-origin Back decided.
6. Usage and limits split (Telemetry and Model pricing to Advanced); the
   deletions in the plan's §9; Alerts on every shell.

## Phases 2 to 6 in parallel

Phases 2 to 6 are built at the same time, one agent, worktree, branch and
pull request each, all from `main` after phase 1 (`f2e2176a1`). The rules
for every task above apply; these are the additions.

| Phase | Branch | Ports (API / admin) | Database |
|---|---|---|---|
| 2 The Agents group | `feat/admin-overhaul-p2` | 5482 / 5483 | `nessie_p2` |
| 3 Overview, the roster, Security | `feat/admin-overhaul-p3` | 5484 / 5485 | `nessie_p3` |
| 4 Accounts | `feat/admin-overhaul-p4` | 5486 / 5487 | `nessie_p4` |
| 5 Project and conversation settings | `feat/admin-overhaul-p5` | 5488 / 5489 | `nessie_p5` |
| 6 Usage and limits, Advanced, the deletions, Alerts | `feat/admin-overhaul-p6` | 5490 / 5491 | `nessie_p6` |

**Ownership.** Each phase owns the pages, components, API routes, tests,
browser suites and docs of its area and edits nothing another phase owns; a
change needed in another phase's file is named in the report and routed by
the orchestrator. Shared files (`router.tsx`, the surface registries, the
Admin sidebar items, `AGENTS.md`, `CLAUDE.md`, this document) take each
phase's own rows and sections only.

- Phase 2: the agent page and list, the Apps catalogue and app page, the
  computer page and list, Automations, the status-sentence helper.
- Phase 3: Overview, People and the roster (the people read model), Security's
  audit log, the "still using this model" read.
- Phase 4: the accounts read model and grant write, Connected accounts and
  Company connections lists, the Integrations pages
  (`/admin/apps/integrations/:slug`), Check access, Used in.
- Phase 5: the project Settings page and single overview route, the
  conversation Details panel.
- Phase 6: Usage and limits with Telemetry and Model pricing under Advanced,
  the §9 deletions no other phase owns, Alerts on every shell.

**Boundaries decided up front.** The Integrations shelf on the Apps
catalogue (phase 2) links to `/admin/apps/integrations/<slug>` with the slugs
`google-workspace`, `microsoft-365`, `slack`, `jira`, `linear`, `github`,
`trello`, `deep-water`, `cloud-browser`, `local-ai`, which phase 4 builds. The
shared "Allow" grant component and Check access are phase 4's; phase 2 keeps
today's per-object panels and mounts phase 4's after both land. The agent
page's own §9 deletions are phase 2's; the Statuses fields, seats section,
Compare plans, tool grant switch and `/api/triggers/upcoming` are phase 6's.
Admin still lands on Agents; Overview is the first row of the Organisation
group. Decisions still owed (plan §12) are not taken by any phase.

**Landing.** Each phase merges `origin/main` before its final gates and
whenever another phase has landed; each pull request is reviewed
independently (a kimix review against the merged tree, as in phase 1) and
merged on green; the next phase to land merges `main` again first.

### Phase 2: the Agents group

_(the phase writes its task list and as-built notes here)_

### Phase 3: Overview, the roster, Security

Plan, in build order; each step lands with its tests and docs.

1. **Security › Audit log.** `GET /api/audit-log/export` (owner): the
   list's filters, every matching entry as CSV, newest first, streamed in
   keyset pages, cells that a spreadsheet would evaluate written as text; the
   export records `audit.exported` with its filters. `GET /api/audit-log/verify`
   adds `unchainedCount` (entries older than the hash chain, which cannot be
   checked), so the answer is a true sentence ("All 12,431 entries verified,
   none altered"). `/admin/security` gets its own registry row declaring the
   filter state (`actor`, `action`, `outcome`, `from`, `to`, `team`,
   `project`); the audit tab gains those filters, Export and Verify integrity.
   New route `/admin/security/audit/:entryId` (depth 2, parent Security): one
   entry, with doorways to the same actor's and action's entries. Tests:
   `api/test/audit-log-export.test.ts`, the conformance audit test, admin
   unit tests for the filter address and the verify sentence.
2. **The people read model.** `GET /api/people[?team=<id>]`
   (`api/src/routes/people.ts`): on a bound organisation the provider's roster
   (the organisation's behind the administration standing; a team's with the
   caller's subject assertion, so the provider authorises that exact team),
   each person with their teams and role, the teams read from the
   organisation's per-team rosters and held in process memory only, keyed by
   organisation, subject, active team and credential epoch, for 30 seconds,
   dropped on every roster write (the cache machinery is extracted from
   `uoa-identity-directory.ts` and shared, not copied); on an unbound
   install the local rows. `/api/team/members*` and `/api/team/invitations*`
   take `?team=<id>` naming the team a read or write targets (absent: the
   working team, as before; unknown: 404), and their audit rows name it; a
   team's automatic access rules (`/api/team/automatic-membership*`) take it
   too, so People offers a team's Automatic team access tab on every team the
   viewer administers.
3. **People.** `/admin/people` reads the model at both scopes: an
   organisation administrator can open every team, anybody else their own,
   and the "listed while you are working in it" notice is gone. The provider
   roster shows each person's teams; a team's roster and every action on it
   target the team the address names. On a local install the local roster
   renders both scopes (organisation: role, deactivate, Add member and each
   person's agents; a team: its people and Add to team, no agents, since an
   agent record names no team), replacing `LocalTeamRoster` /
   `TeamMembersSection`, which read the provider relay and could only fail.
   Adding somebody already in the team is `409 USER_ALREADY_IN_TEAM`, and
   Add to team reads its lists again on it.
4. **"Still using this model."** `GET /api/agents/pinned?provider=&model=[&teamId=]`
   (`api/src/routes/agents-pinned.ts`): the caller's entitled agents on one
   pair, excluding deleted agents and subtask helpers, which the catalogue's
   `agentCount` stops counting so the two agree. On AI models every count is a
   button, a disabled row's reading "Still used by N agents", opening those
   agents in a dialog that says how many more are private to their owners.
5. **Admin › Overview** at `/admin/overview`, the Organisation group's first
   row (owner, admin or the administration standing); `/admin` still lands on
   Agents. `GET /api/admin/overview` returns counts only, each item under the
   gate of the page it opens and omitted when it is not the caller's:
   invitations not yet accepted (the provider feed, administration standing),
   schedules stopped (owner), work waiting for an offline computer with
   standing access (owner, per trigger), shared mailboxes needing a new
   sign-in (per team) and the company cloud browser needing attention (owner
   or admin), automatic team access rules needing re-authorisation
   (administration standing), models turned off but still used (organisation:
   owner; per team: owner or admin). An item that could not be checked is
   named, never read as zero. Credits come from the existing billing reads
   (zero or debt, automatic top-up needing action), for billing managers.
   Tests: `api/test/admin-overview.test.ts`, admin unit tests for the
   sentences and doorways.
6. **Docs and suites.** `team-model.md`, `audit-trail-spec.md`,
   `scoped-settings.md`, `inference-model-availability.md`,
   `docs/testing/member-management-e2e.md`, the navigation tables; the
   member-management fixture targets a named team; screenshots of every
   changed screen at 1280 and 390 px.

Left as today, with the reason: team administrators without organisation
standing do not see Overview (§12.2 is owed); a local install still has no
route to remove somebody from a team or change a team role, so its team
roster offers Add to team only; "Accounts needing sign-in" counts the company
connections that exist today until phase 4's accounts read replaces them.

### Phase 4: accounts

Worktree `.worktrees/p4`, branch `feat/admin-overhaul-p4`, ports 5486/5487,
database `nessie_p4`. Plan §6.7, §10.1, §10.2 and §10.13. This list is
kept true as the work lands and becomes the as-built record.

**The account id.** Every account is addressed as `<kind>:<id>`, the
`team:<id>` shape the scope switch already uses. The kinds are `comms`
(Google, Microsoft, Slack), `mailbox` (another email provider, personal or a
team's shared one), `app` (a person's own app connection), `tickets` (Jira,
Linear, Trello, GitHub), `ai-plan` (a personal AI plan) and `browser` (a
cloud browser account at any level). `computer:<id>` is accepted by the grant
routes only, so the computer page can use the same grant component. It is
never listed as an account. The bare comms id at `/settings/accounts/:id`
is retired, and its three emitters move with it: the list page,
`resource-links.ts`'s `connection` kind, and `phone-navigation-routes.test.ts`.

**API, tests first** (`api/src/routes/accounts*.ts`, `access-check*.ts`,
`api/src/services/accounts/`; row types in `packages/schemas/src/accounts.ts`):

1. **One status mapper** (`account-status.ts`). It maps each source's raw
   status and health reason to one of five words, Connected, Needs attention,
   Turned off, Not finished and Error. Each word comes with a sentence that
   names the remedy, and the remedy is a code, not prose. Unit tests cover
   every value of every source.
2. **`GET /api/accounts?scope=me|team:<id>|organisation`.** It projects the
   six sources into one row: service, account label, owner, scope, status,
   capabilities, agents with access (the rule and the count), actions, and
   the integration the row belongs to. `me` is any member's own accounts:
   comms connections, personal mailboxes, board-source connections, AI plans,
   a personal cloud browser and personal app connections. `team:<id>` is that
   team's shared mailboxes and cloud browser account. `organisation` is the
   company cloud browser account. Team and organisation scopes use Company
   connections' gate (owner or admin). A team or organisation the viewer may
   not read is refused, never narrowed silently. The projection reads team
   cloud browser accounts itself, which closes T2's open gap
   (`GET /api/browser-cloud/connections` never returned a team's own).
3. **`GET /api/accounts/:id`**: the row plus **Used in**, meaning the agents,
   projects, automations and browsers that depend on the account. Sources are
   access rows, `Agent.modelSubscriptionId`, board sources, agent browsers,
   standing send grants and triggers that name the account. Only what the
   viewer may already see is named; anything else is counted without names.
4. **`GET /api/accounts/:id/agents` and `PUT /api/accounts/:id/agents/:agentId`.**
   The grant write fans out to whichever table applies:
   - a mailbox writes `setMailboxAgentAccess`, under
     `loadManageableMailboxConnection`;
   - an app writes the Agent.toolPolicy entry for every tool the connection
     provides (`setAgentToolPolicyForRegistryEntry`, owner-only as today);
   - a computer writes the executor's agent assignment under its manage check.
   Any other kind answers `409 ACCOUNT_NOT_GRANTABLE`, with a sentence naming
   where that decision lives. A mailbox's second decision, the agent's own
   mailbox tools, is read and returned beside each row and never written here
   (`connected-mailboxes.md`).
5. **`GET /api/accounts/:id/access-check?agentId=&context=direct|unattended|channel:<id>`.**
   It returns ordered steps. Each step has an outcome, a reason code, a
   sentence and at most one remedy the viewer is allowed to take. It composes
   the runtime's own evaluators rather than restating them:
   - the status mapper;
   - the Google capability catalog;
   - `listReachableMailboxes`;
   - the Google account selection, extracted from
     `loadUserGoogleCommsCredential` into `selectUserGoogleConnection` so the
     check selects without decrypting;
   - `isMcpRegistryRowExposed`, moved from `worker/src/run/mcp-tool-access.ts`
     to `@nessie/mcp-manage`, with the worker importing it back;
   - channel access through `buildAccessibleChannelWhere`;
   - the approval each send tool declares.
   A refusal never names another person's account or a conversation the
   viewer cannot open.

Tests: `api/test/account-status.test.ts` (pure),
`api/test/accounts-routes.test.ts` and `api/test/access-check.test.ts`
(database), plus the refactored evaluators' own tests in their packages.

**Admin** (facade `facades/accounts`; components in
`components/features/accounts/`):

6. `AccountStatusPill`, `AccountsList` (the one list: service, account,
   status sentence, "N agents may use this" as a link, Open), `AllowAgents`,
   `CheckAccess` with its own dialog, and `AccountUsedIn`. `AllowAgents`
   takes either an account (Agents with access) or an agent (the mirror an
   Access tab mounts). A mailbox row shows both of its decisions side by side.
7. **Connected accounts** (`/settings/accounts`, every tab) and **Company
   connections** (`/admin/connections`, both scopes) render their lists from
   the read model. Each tab's connect flows stay: Connect mailbox, Connect
   Calendar or Meet, Connect Slack, the ticket tools' sign-ins, the cloud
   browser form, AI plan linking and Local AI. Tab ids and the OAuth landing
   intents are unchanged. The landing notice and the mailbox form's success
   line end with what is still missing ("Connected. Choose which agents may
   use this mailbox.").
8. **One account page for every kind** at `/settings/accounts/:accountId`
   (depth 2, parent Connected accounts, unchanged row), and the same page at
   `/admin/connections/:accountId` (new; depth 2, parent Company
   connections). Sections: status and the kind's own actions, then its own
   settings (for Google: Permissions, Acting on your behalf, Included
   channels and labels, all moved from `ConnectionCard`), then Agents with
   access, Check access and Used in.
9. **`/admin/apps/integrations/:slug`** (new; depth 2, parent Apps) for
   `google-workspace`, `microsoft-365`, `slack`, `jira`, `linear`, `github`,
   `trello`, `deep-water`, `cloud-browser` and `local-ai`. There is one page
   and one registry (`pages/admin/integrations/integrations.ts`). Each page
   says every way the service can be connected (for you, for a project or
   channel, for the company) and lists that service's accounts with their
   status. It never offers a community app beside a first-party sign-in; it
   names the community app once, in words. Google Workspace has:
   - Sign in with Google, with read mail, send mail, calendar and Meet as
     checkboxes;
   - Permissions;
   - Let an agent act without asking;
   - Other email provider (IMAP) as the fallback.
   DeepWater reuses `DeepWaterTeamControls`, and Local AI reuses the Local AI
   section. The catalogue page is phase 2's and is not touched.
10. Registry rows: `settings-surfaces.ts` (unchanged pattern, note the id
    form), `admin-organization-surfaces.ts` (the company account page) and
    `admin-surfaces.ts` (the integrations rows). Nothing else in the shared
    files changes.

**Order:** this list; the schemas; the status mapper and the list route with
tests; the detail and Used in; the grant read and write; the two evaluator
refactors and Check access; the facade; the components; the pages and rows;
the integrations; the docs (`connected-mailboxes.md` both copies,
`google-workspace.md`, `comms-connector.md`,
`personal-model-subscriptions.md`, the navigation tab-host table and
intents); the gates, screenshots, the kimix review and the pull request.

**Left for later, by name:** phase 2 swaps the app page's and the computer
page's grant panels to `AllowAgents`, and mounts `CheckAccessDialog` on the
agent's Access tab, after both phases land. Project and channel app installs
in Company connections are not in the read model (§10.1 names person-scope
app connections only). The vault as the one key store is §12.3's decision.
Admin › Overview (phase 3) still counts signed-out shared mailboxes and the
company's cloud browser account from their own tables, and misses a team's
cloud browser account. `scope=organisation` alone is only the company's own
browser account; switching Overview means reading every `team:<id>` scope as
well, or a company-wide read the accounts service can offer from the two
readers it already has, counting rows whose status word is Needs attention.

As built. The list above landed as written; where it differs:

- **Who may use an account is the store's own rule, not always a switch.**
  Only a mailbox (its access rows), a shared app connection (its explicit
  capabilities) and a computer have a per-agent switch.
  - A person's own app connection, like a Google account, reaches any agent
    that person talks to in their own conversations. Its capabilities carry
    no explicit-grant marker, so the policy-target writer refuses them.
  - No agent tool reads a Microsoft or Slack account (only the sync and the
    automations it wakes do), so those rows say "Not used by agents" and
    offer no Check access.
  - The grant write answers every kind without a switch with `409
    ACCOUNT_NOT_GRANTABLE` and the sentence that says where the decision
    lives.
- **Disconnected AI plans are not listed.** Disconnecting keeps the row but
  tombstones its credential, as the AI plans section always hid. A
  disconnected Google, Microsoft or Slack account stays listed, because its
  imported data is still there to delete.
- **The mirror read lists mailboxes only.** `GET /api/accounts/for-agent/:agentId`
  returns the accounts with a per-agent switch the viewer can see: their own
  mailboxes, and the shared ones of their teams, or every team's for an owner
  or admin. Computers and apps keep their own pages.
- **Refactors so every write and check shares one piece of code.**
  - `selectUserGoogleConnection` is extracted from
    `loadUserGoogleCommsCredential`.
  - `isMcpRegistryRowExposed` moves from the worker to `@nessie/mcp-manage`,
    and the worker imports it back.
  - The computer route's assignment sequence becomes
    `applyExecutorAgentAccessChange`.
  - The mailbox route's acting member and refusal mapping are exported.
- **The admin.**
  - Connected accounts gains an Apps tab (six tabs, R8's limit) for a
    person's own app connections.
  - `MailboxConnectionsPanel`, `MailboxAgentAccess`, `ConnectionCard`,
    `ConnectionsTable` and the comms-only `ConnectionDetailPage` are deleted.
    Their controls now live on the account page: `MailboxAccountControls`,
    `CommsAccountSections`, `TicketsAccountControls`, `AiPlanAccountControls`.
  - The cloud browser panel renders inline only where a scope has no account
    yet; otherwise it is on that account's page.
  - An account's app connection page links to the app page, which keeps its
    lifecycle.
- **Every emitter moved.** `nessie_link`'s `connection` kind takes the
  `accountKind` the email account list returns, and forms
  `/settings/accounts/<kind>:<id>`.
- **Browser coverage.** `test:e2e:accounts` walks every screen above at 1280
  and 390 px against the real API and database. `test:e2e:mailbox-onboarding`
  answers the accounts read, and the DeepSeek fixture mounts the new section
  props under a router.
- **One finding, left as it is.** A throwaway cloud browser session resolves
  its account from `Run.principalUserId`, which only a Personal Assistant
  presence run sets, so an ordinary agent's run never reaches a person's own
  cloud browser account. Check access reports this as the worker decides it
  ("Runs here use the company's account instead"); whether it is intended
  belongs to the cloud browser plan, not this phase.

### Phase 5: project and conversation settings

Plan §6.5, §6.6, §8.7, §10.7. Ports 5488/5489, database `nessie_p5`.

**Routes.**

- `/channels/projects/:projectId` is deleted (row, registry row,
  `ChannelProjectOverviewPage`); the Channels sidebar's project rows open
  `/projects/:projectId`. **Channels-origin Back:** no `parent: 'origin'`. The
  overview keeps its declared parent (the Projects list) for a cold link; a
  push from the Channels sidebar crosses sections, so §8's origin rule seeds
  the channel beneath it and Back pops there, labelled "Back". `'origin'`
  would also send Back from a project reached from another project to that
  project rather than the list, which nobody asked for.
- `/projects/:projectId/executors` is deleted with its section; its list is
  Settings › Computers.
- `/projects/:projectId/boards` (the board directory) is deleted; its list is
  Settings › Boards, `?create=board` moving with it as a consumed intent. The
  sidebar's Boards row and the Overview's Boards tile open the working board.
  `/projects/:projectId/boards/:boardId/settings` is unchanged in content and
  becomes `parent: 'origin'` (reached from Settings › Boards, the board's
  Configure menu and a new board), falling back to Settings on a cold link.
- `/projects/:projectId/settings?section=` `general` (default) · `people` ·
  `boards` · `fields` · `sources` (labelled Connected tools) · `computers`.
  The legacy `?section=labels` / `?section=boards&board=` redirects go.
- The conversation's three routes stay: `/channels/:id/info` is Details
  (`?section=` `general` · `agents` · `notifications` · `responses` ·
  `automations`), `/channels/:id/info/members` is Details › People, and
  `/channels/:id/info/members/add` adds people. `/info` and `/info/members`
  are one identity at depth 2 (a section switch replaces, never animates);
  `/add` is depth 3 under People.

**Components.** `components/features/channels/details/`: `ConversationDetails`
(on `single` the pushed screen itself, in place of the conversation; on
`split` a right `Sheet` over it, whose every close is the route's own Back
through a new `PhoneNavigationApi.performRouteBack`), a pure
`detailsSections` (a room gets all six; a direct message General, People and
Notifications; the Personal Assistant's home none), and one file per section:
General (name, topic, description, visibility with its consequence said
before saving, Archive, Delete; a direct message's facts and its tool and
Files doorways), People (roster, remove, Add people, the one line on who
places agents), Agents (placed and available agents, the Personal Assistant
presences), Notifications (mute), How agents respond (the policy editor
whole), Automations (`ChannelAutomationsPanel`). The gear ("Details", every
conversation but the assistant's home) and the Members count open it; a
control needing more standing is shown disabled with who can change it (R9).
Deleted: `ConversationInfoFlow`, `ChannelSettingsDialog`,
`ChannelMembersPopup`, `MemberManagementPopup`, `ProjectMembersDialog`,
`EditProjectDialog`, `ProjectBoardsPage`, `ProjectExecutorsTab`, the two
legacy settings redirects. Project settings sections live in
`pages/project/settings/`; the header's Members and the Overview's People
tile open Settings › People; the sidebars' Edit / Rename & icon open Settings
and Delete moves to Settings › General.

**API.** `PATCH /api/projects/:id` already takes `visibility`: a route test
pins a member's change, an outsider's 404 and a refused `private`. The admin
gains `useDeleteChannel` (the existing `DELETE /api/channels/:id`, which the
old dialog's Delete never called — it archived). The worker's policy notice
names Details › How agents respond.

**Order.** Project routes and Settings; the overview route; Details and its
routes; unit tests; the four owned browser suites plus `channel-decisions`
and a new overlay-layer case; docs; gates, screenshots, review.

**Left as today.** Projects have no archive (delete is a soft delete with no
restore), so the section offers Delete only. Muted conversations on Your
settings › Notifications are phase 6's page. The agent and person info
drawers stay as they are (phase 2 links them to the agent page).

**As built.** The Channels-origin Back is pinned in
`phone-navigation-routes.test.ts`, and `project-team-channel.mjs` walks it on
the real stack. Board settings names its Back from the resolver: "Back to
Settings" when it pops to Settings, "Back" when it pops to the board; its own
cold fallback is Settings › Boards, where the registry's (a parent cannot
carry a query) is Settings' first section. Settings › Boards' New board is a
section action, 44px under a coarse pointer as the header action it replaces
was. In the sheet, Details' section strip folds into a menu, which takes
`menuLayer="modal"` so it opens above the sheet. Three behaviours changed
beyond the plan's list: Connected tools reads its selected tool from
`?source=` directly (the old `useTabParam('source', [], '')` validated
against nothing, so a deep link never selected one); an agent's Add and
Remove are shown disabled with the reason instead of hidden (R9, in the shared
`MemberAgentRow`); and the Personal Assistant is offered in a room only to its
members, whom the server's own route requires. The sidebars' project menus
hold one item, Project settings. Files outside this phase's list that
changed, each for a retired import or a renamed doorway only: the shell's
project rows, dialogs and `useAdminShell`, `PhoneNavigationProvider`
(`performRouteBack`), `prewarm.ts`, the two lint scripts' lists, the unused
`compute` tile tone in `styles.css`, the projects and channels facades, the
worker's policy notice, and phase 2's `executor-detail` fixture, which
rendered the deleted Computers tab. The announcement settings `main` added to
the retired settings dialog while this phase was built (read-only posting and
mandatory announcements) live in Details › General behind their own gate
(`viewerCanConfigureAnnouncements`), so a team admin changes those two and
nothing else of the room; Notifications says "Notifications always on" for a
room with mandatory announcements, where the info screen did.

### Phase 6: Usage and limits, Advanced, the deletions, Alerts

Plan §6.4 (Usage and limits, Advanced), §9, §10.9, §10.11, §10.12, §10.14.
Port pair 5490 / 5491, browser database `nessie_p6`.

**Routes.**

| Route | Change | Screen |
|---|---|---|
| `/admin/usage` | changed | Usage and limits: local usage by team, agent or person (`?by=team\|agent\|person`) for this week, month or year (`?period=week\|month\|year`), in tokens and estimated cost; Budgets with New budget as the one primary action |
| `/admin/advanced/telemetry` | new | Telemetry: the token breakdowns (`?by=model\|provider\|channel\|run`), Monthly projection, Spend by run outcome, File usage and transfers, Connector usage (`?connectorBy=`) |
| `/admin/advanced/pricing` | new | Model pricing: your own prices, which win, and the model service's published prices, read-only |

Both new routes get surface-registry rows (depth 1, parent Admin) and rows in
the collapsed Advanced group, owner-only: Tool registry · Access rules · Model
pricing · Telemetry · System health · Mobile push setup · Session debug.

**Usage and limits (`pages/admin/UsagePage.tsx`, `components/features/usage/**`).**

- Usage rows come from a new named read, never raw ids. Another person's
  private agents are one unnamed row (an organisation owner never sees
  another person's private agent), and usage no person or agent drove is its
  own row. Every figure says "estimated", and tokens with no known price are
  counted in a line that links to Model pricing.
- Budgets: modes Inherit · Warn · Stop automations (with "Also stop people's
  requests") · Switch to a cheaper model (a picker over the model service's
  models) · Unlimited; period; caps in tokens and estimated US dollars; the
  storage cap. The form is a `Dialog` opened by New budget and by a row's
  Edit. Rows read as sentences, and the scope picker reads as the hierarchy.
- Copy and resolver agree: a project's budget applies first, then its team's,
  then the organisation's.
- Removed: "Internal operations only" and the statement-architecture
  paragraph, both written for developers. The two-page split says it.
- Telemetry and Model pricing move out, as above. `OperationalTelemetryPage`,
  `BudgetManager` and `PricingManager` are deleted rather than kept beside
  their replacements.

**API, with tests in the package that owns each.**

- `GET /api/ledger/usage?by=&period=` (owner): named rows and unpriced
  tokens (`api/src/services/local-usage.ts`).
- Model-service prices: the catalogue reader in `@nessie/team-admin` keeps the
  `pricing` its listing already publishes. `syncModelServicePricing` writes
  them as `provider-default` profiles: token-priced US dollar models only, a
  row replaced only when its rates change, one advisory lock per
  organisation. It then re-prices past usage that still has no estimate. It
  runs when an owner reads usage, prices or the token summary and the
  organisation has no model-service prices yet or recent unpriced usage with
  no price at all. `POST /api/ledger/tokens/pricing/sync` is the explicit
  refresh.
- Precedence: an owner's price, exact before `*`, beats a model-service price.
  That is one exported selector in `@nessie/runtime`, which the worker's
  cache-read weight also reads instead of a copy of the query. Owners can
  neither create nor delete a `provider-default` row, and replacing their own
  price never closes one. Re-pricing never prices personal-plan or
  own-computer usage.
- Budgets: the resolver is project → team → organisation (it was team first);
  `GET /api/ledger/budgets` carries each scope's name.
- Budget alerts as an alert kind (§10.9): enum value `budget_alert` plus
  `user_alerts.budget_alert_id` (foreign key to `budget_alerts`, cascade),
  one migration. The dispatch writes a durable row for each active owner
  before any push, keyed like its enqueue
  (`budget-alert:<scope>:<id>:<periodStart>:<kind>`), so once per budget,
  period and kind is unchanged. The visibility arm requires a live owner, and
  the record carries scope, kind, percentage and period. Nothing publishes it
  realtime, so it is written in the deploy that adds it.
- Deletions: `GET /api/triggers/upcoming` and its `dueBefore` option.
- Access rules: deleting a seeded default that reconcile does not restore,
  or removing its binding, is refused (409 `POLICY_RULE_PROTECTED`). A rule
  record says whether it is such a default or one reconcile restores.

**The other deletions of §9.** The seats row and its comment, and Compare
plans, on Credits and billing; the ordinary-tool grant switch
(`ToolAgentAccessPanel`; `ToolGrant` rows are read only for explicit-grant
connector tools, so an ordinary tool's detail says where its access is
decided); the Feedback eyebrow; Status's response agent, agent instructions
and contact rules, hidden and not sent on save (the data stays, §12.7);
Access rules' Actor ID becomes a Role picker. The Profile Session card left
in phase 1, so nothing remains.

**Alerts on every shell.** The bell stays on the desktop top bar and in the
desktop app, which draws the same bar. It joins the mobile-web home header
and stays visible, muted, in focus mode. The account menu, which every shell
opens (desktop rail and top bar, mobile web, the iPhone, iPad and Android
avatars), gains an Alerts row with the unread count. The native toolbar
protocol gains an `alerts` action and `unreadAlerts` in
`nessie:toolbar-state`, handled on the web now; `mobile/` gains the type and
parser with unit tests. A native bell button waits for a native release and
is not built here.

**Order.** Plan · runtime, team-admin and API pricing, budgets, usage · the
admin pages, registry and sidebar · the deletions · the alert kind · the
shells · docs · merge `main`, gates, screenshots, kimix review, pull request.

**Left as today, or later.** §12.6: instance-operator pages stay under
Advanced. §12.7: Status's hidden fields keep their data. The readable
role matrix for Access rules is left for later. So is the native bell
button.

As built:

- **Usage and limits.** `/admin/usage` reads `GET /api/ledger/usage`: named
  rows, work no person or agent drove and removed scopes as rows of their own,
  and another person's private agents as one nameless row with a count.
  Unpriced tokens are a warning line that links to Model pricing, and a row
  whose every token is unpriced reads "No price", never $0.00. Its tables use
  `DataTable`'s fixed layout with widths for the figures and fold the Tokens
  column into the name below `sm`, so the estimate stays on a 390 px screen.
  Budget rows are sentences in the row body; on a phone, Edit and Delete sit
  under them.
- **Published prices.** The model catalogue's `pricing` is read by
  `listLedgerModelServicePrices` (service models priced per token in US
  dollars). The catalogue needs a person's sign-in identity, so no background
  job can seed it: an owner's read of Usage, Model pricing or the token summary
  does, when the organisation has no published prices or recent usage with no
  price at all. Update from the model service and Value past usage are the
  explicit refreshes. The active-profile unique index allows one row per
  organisation, provider and pattern, so an owner's exact price and a published
  one cannot coexist: the sync skips owner-priced models, and deleting an
  owner's price syncs again so the published one returns.
- **Telemetry** counts unpriced tokens as Usage does:
  `GET /api/ledger/tokens/summary` gains `totalUnpricedTokens` and a
  per-group `unpricedTokens`, the cost tile says what the estimate leaves out,
  and an unpriced group reads "No price".
- **Budget alerts in the bell.** The dispatch writes one `budget_alert` row per
  active owner before it looks for push credentials, so an owner with no
  registered device still sees it. A team or project is named with its kind
  unless its name already ends in it ("Default Team", not "the Default Team
  team"). The push text is unchanged apart from saying "estimated".
- **Alerts on every shell.** The account menu's Alerts row, with the unread
  count and muted in focus mode, is how `/alerts` is reached from the iPhone,
  iPad and Android apps without a native release. The bell joins the phone
  browser's home header, which now holds three round buttons, so a team name
  of more than about twelve characters truncates sooner than before. The
  desktop app draws the web top bar and needed nothing. `mobile/` gains the
  `alerts` action and the `unreadAlerts` parse with unit tests; nothing native
  was built or run.
- **Access rules.** Deleting a seeded default that reconcile does not restore,
  or removing its binding, is refused (409 `POLICY_RULE_PROTECTED`) and the row
  says "Cannot be deleted"; a default that reconcile restores can be deleted,
  and its confirm says it comes back. Rules read "Applies to every role". The
  Role picker keeps Viewer (§12.5 is owed).
- **Credits and billing** says when the billing service cannot be reached.
  Before, with the seats row gone, the add-ons heading stood over an empty
  list. The statement and credits panels are otherwise unchanged.
- **Status** hides the response agent, its instructions and the contact rules
  in the list, the detail and the create dialog, and saves only the icon and
  label; the table keeps its icon beside the label.
- **Your settings › Notifications** (§9, routed here from phase 5): Muted
  conversations lists only the muted ones, each with Unmute, instead of every
  conversation with a switch and a raw visibility word; with none muted it
  points to Details › Notifications' "Mute this conversation". The "notify me
  about" Budget alerts toggle is shown only to an owner.

## Verification of a phase

Before a phase's pull request: the gates in rule 9 across the integration
branch, `pnpm --filter @nessie/admin test:e2e:navigation` on the integration
worktree's own port pair, a screenshot sweep of every route in the map at
1280 px and 390 px read by the orchestrator, and a grep for every old path
across the repository returning nothing outside `docs/done` and dated plans.
