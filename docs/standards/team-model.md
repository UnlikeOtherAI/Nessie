# The team model: organisation, team, project

**Scope:** Hierarchy (`Organisation → Team → Project → Channel`), team data boundary, project/channel/message authority, soft delete, visibility, channel slugs, UOA relays, people/roster routes, automatic domain access, ownership handover.
**Gate:** `api/test/system-teams-db.test.ts`; `api/test/team-boundary-homes-db.test.ts`; `api/test/team-boundary-placement-db.test.ts`; `scripts/inspect-team-shape.sql`.

## The model

```text
Organisation  = UOA organisation   (the tenant)
  Team        = UOA team           (people are members; one person is in many)
    Project   (Nessie-only)        (a body of work, in exactly one team; boards/knowledge/tasks/approvals)
      Channel (Nessie-only)        (a room in a project)
    agents    (team-scoped)
```

- **Three facts:** (1) A team IS a UOA team (same entity, different word; `Team.externalTeamId` holds UOA's team id). (2) A project is Nessie-only; project and team renames never change each other ([rename guide](../testing/team-organization-profile.md)). (3) A project belongs to exactly one team.
- **Expand-phase placement:** Write `Project.teamId` for new projects, `createTeamEnvironment`, and `db/seed.ts` (`Team.projectId` remains only for legacy anchor rows/fixtures). Explicit placement takes both `projectId` + `teamId` and resolves via `Project.teamId` (never defaults to old anchor; team-only homes/system surfaces keep temporary anchor default).
- **System exceptions:** Each team's non-deletable `channelRoot` Project (`Project.teamId` = that team) hosts shared rooms and `systemManaged` Teams (`ensureSystemTeam`, [system-teams.ts](../../packages/team-admin/src/system-teams.ts): root's own resolved by name `STANDALONE_CHANNEL_TEAM_NAME`, PA, global agents, external-agent surfaces). A home's `Channel.teamId` is the hidden system team; owning team is always `Project.teamId`. Missing/invalid team throws `TeamHomeUnavailableError` (`409 TEAM_REQUIRED`, never 500); `ensureSystemAgentsForMember` skips homes; `loadLocalSessionScope` stands in org's home team.

## The team is the data boundary

- **Teams in one organisation are wholly independent:** Nothing crosses teams — not even for org owners/admins — without switching teams. Explicit exceptions: [board sharing](board-lifecycle.md#board-sharing), published Apps / [Agent Store](agent-store.md) prepared copies (drafts/mgmt/installs stay team-scoped), customer billing org overview ([organisation billing](organisation-billing.md)).
- **Only three things live at the organisation level:** (1) People (UOA identity/membership), (2) Org owner/admin role (management inside selected team only, never cross-team view), (3) Settings (flow down; content never flows up/sideways). Everything else (projects, channels, DMs, PA/global-agent convos, agents, memories, knowledge, files, boards/tickets, runs, approvals, connected accounts, Clients, alerts, search) is team content. **"Public" means public within the selected team.**
- **UOA-bound team membership:** Every team in a UOA-bound org — including local `organizationWide` — requires actual current UOA team membership (`join_creator` admits creator; open self-join policy ≠ membership). Local no-IdP installs keep local `organizationWide` projection.
- **Fresh exact-team roster:** Ordinary human resource routes require a fresh exact UOA roster verdict for the selected non-system team bound to local + external org (missing/malformed/empty fails closed). Identity/org ops opt into typed route admission purpose (no selected project/team or reusable receipt; never drops team filter).
- **`/auth/me` admission:** Content-capable — refused selection returns typed renewal response with no Me/bootstrap DTO; client retires generation, disk snapshot, and visible Me before awaiting renewal (held/unavailable renewal cannot restore it). Refresh forgets refused remembered team and recovers via fresh canonical UOA source context; rotation keeps new refresh handle if later check unavailable; definitive refusal keeps reauth policy; explicit team recovery validates target at UOA.

### How it is enforced

- **Required `team` claim (`tenant.teamId`, or run channel's owning team):** Checked **before** visibility, membership, ownership, or admin role. Body/query team id never replaces selected team; refused sibling-team id answers identically to missing id (`404`). `selectedTeamIdOf` fails closed when absent.
- **No second layer & no dynamic copies:** Enforcement lives strictly in existing access predicates — no RLS, extra DB roles, or signed/expiring tx scopes. Never snapshot mutable person/agent names into history tables.
- **Shared predicates & scoping:** `ProjectViewer`, `ChannelModifier`, `ChannelReachScope`, ticket visibility (`packages/team-admin`); `projectInTeamWhere`, `channelInTeamWhere`, `taskInTeamWhere`, `agentInTeamWhere`, `agentWorkingInTeamWhere`, `knowledgeSpaceInTeamWhere`, `teamContentProjectWhere` ([team-scope.ts](../../packages/db/src/team-scope.ts)).
- Org admin's "every project" is `listAccessibleProjectIds` (never `'all'`). Projectless tickets carry `Task.teamId` (`createProjectTask`). Worker uses `resolveRunTeamId` (never hidden system team). Home/DM keys live solely in `@nessie/schemas` → `system-home-keys.ts` (`personalAssistantHomeKey`, `globalAgentHomeKey`, `personDmKey`, `groupDmKey`, `sharedAgentDmKey`). `createProjectForUser`/`createChannelForUser` answer foreign team as missing; `?teamId=` on `GET /api/v1/messaging/channels` only narrows inside selected team.
- **Realtime:** Channel events publish on `[org, channel]`, filtered per delivery by `getVisibleChannel` with connection's selected team. Channelless events (`task.updated`, `task.activity`, `board.updated`) use `team` scope; agent/to-do/DeepCRM/approval/mail events use `agentRealtimeScopes`.
- **Agents, Knowledge, Disclosure & Memory:**
  - Direct and mixed private conversations can bind only active shared agents from the selected team. The same restriction applies when reopening an existing conversation.
  - Agents: `Agent.teamId`; `createAgentRecord` falls back to home team only for memberless seeds. `buildVisibleAgentWhere`, `isAgentAccessibleToActor`, `buildAgentVisibilityWhere` compose `agentInTeamWhere` / `agentWorkingInTeamWhere` (covers tool policy/grants, triggers, run lists, envs, mentions, model "In use", atomic delete/avatar/mailbox mutations). PA/global agents are org blueprint rows; homes/convos/memories are per team.
  - Knowledge: `knowledgeSpaceInTeamWhere`, `teamContentProjectWhere` (channel root holds no docs), `SpaceViewer.team` (`canReadSpace`, `canWriteSpace`, SQL search, page shares, per-team My Docs, Finder root).
  - Disclosure/Memory: `resolveDisclosureViewer` requires `teamId`. Every memory write stamps room's project team; `thoughtInTeamSql` filters recall, ranking search, single-thought reads, experience stats (hidden system team = no real team). `canUserReadDisclosureBasis`, `canUserReadRunBasis`, `canUserReadRunDerivedRecord` judge reader in room's team (`resolveChannelOwningTeamId`, push included).
- **Migration status (pending = defects, never licence):**
  - Moved: projects, channels, tickets/boards, msg search/realtime, agents, knowledge, disclosure/memory, per-team channel roots/DMs/homes, Clients, connected accounts, mail, browser accounts, secrets, approvals/bell, `CommsConnection.teamId`, `AgentTodo.teamId`, `agentRealtimeScopes`, event triggers, workflow installs, plans, `ResourceLock.teamId`, execution/audit/ledger reads (null-team org control-plane rows stay readable; monthly estimate stays org budget input).
  - Pending: executors & standing policies, agent/executor catalogues, local usage by team/agent/person, run timings & file usage, overview counts, presence/statuses, favourites, remaining alerts, uploads/avatars, roster product hints.

## Vocabulary

| Concept | UOA | Nessie (everywhere) |
| --- | --- | --- |
| Tenant | Organisation | **organisation** |
| Group of people | Team | **team** |
| Body of work in a team | — | **project** |
| Room in a project | — | **channel** |

- Never say "team" for a Nessie project (legacy strings like `CreateSpaceDialog` are known debt). `CreateProjectDialog` creates in `me.context.teamId` with no team picker. Budgets follow Organisation → team → project ([tech-and-run-budgets.md](tech-and-run-budgets.md)).

## What the schema does today, and why it is wrong

- `Team.projectId` is inverted (`Organisation → Project → Team`); do not add dependencies on it, do not assume multiple teams per project, and never add `@unique` on `Team.projectId` (would freeze the wrong direction). Fix is inverting to `Project.teamId` (sizing script: `scripts/inspect-team-shape.sql`).
- `POST /api/v1/tasks/projects` accepts existing `teamId` and writes `Project.teamId`. Backfill migrations already landed: `20261002090000_project_team_backfill`, `20261003090000_channel_root_per_team`, `20261002110000_task_team`, `20261003090100_channel_root_team_homes`, `20261002100000_agent_team_backfill`, `20260916130000_project_and_channel_visibility`, `20260914120000_default_shared_channels`.

## Who may change a project or a channel

Predicates live in [resource-authority.ts](../../packages/team-admin/src/resource-authority.ts):

| Rule | Contract |
| --- | --- |
| 1. Create | Any org member may create a project (`createProjectForUser`: selected team + membership) or channel (`createChannelForUser`: `canPlaceChannelInTeam` + `canModifyProject` for existing project → `ChannelProjectAccessError`; standalone lands in team's `channelRoot`). |
| 2. Equal members | Inside a project/channel, every member has equal rights (rename, settings, members, archive/delete, boards/columns/fields/sources/iterations/watchers). `ProjectMember.role` and `ChannelMember.role` grant nothing — never gate new decisions on them. |
| 3. Management ≠ participation | Org owner/admin manages any standard, non-system, non-group-DM channel and any project in selected team (may add self), via `canModifyChannel`, `canManageChannelAgents`, member/binding routes. Non-member admin gets NO composer (`ChannelRoomControls.canPost` = membership only), omits `lastMessageAt`/`unreadCount`, and writes no side-effect `ChannelMember` row. System channels closed to all; DMs closed to non-participants (`channel_not_found`, never `dm_members_fixed`; fixed member pair; among participants only channel/team/org owner/admin renames or archives). Team roles reach no ordinary channel. |
| Messages | Author-only soft delete (`softDeleteMessage`; takes no role). Exception: person in 1:1 agent DM deleting ticket work card ([ticket-work.md](ticket-work.md#started-work-acknowledgement)). |
| Read-only & announcements | Org owner/admin or exact UOA team owner/admin configures flags on standard non-system channel (bound: live subject-asserted roles; unbound: local). Read-only admits human posts from those admins only when also channel members (no agent/system path). Mandatory announcements need public channel; confirmation-required needs public read-only channel (receipt roster: sender + current admins; [user-alerts.md](user-alerts.md#mandatory-announcements-and-confirmations)). |
| Verified request role | REST callers pass `isAdminActor(actorContext)` into `canModifyChannel`, `updateChannel`, `setChannelArchived`, `createChannelForUser`, `mapChannelRecord`, `listChannelsForUser` (from `request-admission.ts`). Worker tools (`resolveActingMember`) still read `OrganizationMember` (migration gap). |
| Read vs Modify split | `canModifyProject` (member or org owner/admin; refusal `404 PROJECT_NOT_FOUND` via `requireProjectModifier`) is separate from `resolveProjectAccess` (`'full'` for member, org owner/admin, or `public`; `'limited'` for non-member `protected`; `'none'` otherwise incl. other team). `canModifyChannel` returns row (`404` invisible, `403` visible); drives `ChannelRecord.viewerCanManage`. |
| Project membership | Nessie-owned (`POST`/`DELETE /api/v1/tasks/projects/:projectId/members`; NOT gated by `requireUnboundMembershipManagement`). Exception: UOA-bound team anchor (`Team.projectId` with `externalTeamId`) is SSO-projected by `ensureTeamMemberships` → refuses local write with `409 TEAM_PROJECT_MEMBERSHIP_MANAGED_BY_SSO`. |

Agent binding, triggers, and workflows keep their own gates ([agent-channel-binding.md](agent-channel-binding.md)).

### Deleting a project or a channel

- Soft delete only (any member, no last-member guard; no restore UI yet; no project archive).
- `DELETE /api/v1/tasks/projects/:projectId` (`deleteProject`): stamps `Project.deletedAt` + channels' `deletedAt`/`archivedAt` atomically (archives empty Project Documents home; retains history). Blocked by live docs, separately managed active knowledge spaces, executors, UOA-bound team anchors, and `channelRoot` project (Settings › General lists every block with clearing doorway).
- `DELETE /api/v1/messaging/channels/:channelId` (`deleteChannel`, `canModifyChannel`): stamps `deletedAt` + `archivedAt` (Details › General; distinct from archive).
- All readers filter `deletedAt: null` (`isProjectAccessibleToUser`, `listAccessibleProjectIds`, `listProjectsForUser`, `listProjectDirectory`, `listTeamsForOrganization`, `loadUserMemberships`, ticket search, `canModifyChannel`, `getVisibleChannel`, `getChannelIfMember`, `buildAccessibleChannelWhere`, `listChannelsForUser` incl. `includeArchived`, `joinPublicChannel`, member routes). `api/src/services/message-search.ts` filters channel + message tombstones before FTS/semantic ranking.

### What a person outside a project may see

- Project `visibility`: `public` | `protected` (`private` reserved for DMs/system only).
- `GET /api/v1/tasks/projects/directory` (`listProjectDirectory`): selected team's live projects only; omits non-member `protected` projects (discoverable via direct URL or `/api/v1/tasks/projects/search`). Non-member receives `access: 'limited'` (`.strict()` schema: name, description, visibility, members `[id, displayName, avatar sources]` only — zero counts/avatar/boards/tasks/fields/sources/iterations/channels/settings/watchers). Member/org owner/admin gets `access: 'full'`.
- `GET /api/v1/tasks/projects/:projectId`: `full` (member, org owner/admin, or `public`), `limited` (non-member `protected`), or `404` (missing / other team). Lock icon derived from `visibility === 'protected'` via `RoomVisibilityGlyph` (no `locked` wire field). `PATCH /api/v1/tasks/projects/:projectId` edits `description` / `visibility`.

## Channel names, and what an archived channel keeps

- `validateChannelLabel` enforces lowercase slug-as-label (seeds bypass it, must write lowercase). Project/team names keep display case. Unique per project or per team's `channelRoot` (independent namespaces).
- **Default rooms:** `ensureSharedChannelRootInTransaction` ([channel-create.ts](../../packages/team-admin/src/channel-create.ts)) creates public memberless `#general` + `#random` only when root **never held** a shared standard room (archived counts; never "currently has" — runs post-claim in `resolveUoaTeamContext`/recovery + `ensureSystemTeam`). `createProjectForUser` ([project-structure.ts](../../packages/team-admin/src/project-structure.ts), `POST /api/v1/tasks/projects`, `project_create`) creates only the project's `#general`.
- **Archived releases slug:** Partial unique index `channels_project_slug_standard_key` (`WHERE type = 'standard' AND archived_at IS NULL`) and `ensureChannelSlugAvailable` (`archivedAt: null`) must stay aligned. Unarchive collision in `setChannelArchived` → `409 CHANNEL_SLUG_CONFLICT`.
- **Team standing for channel creation & calls:** `canPlaceChannelInTeam` ([channel-create.ts](../../packages/team-admin/src/channel-create.ts)) admits `TeamMember`, `ProjectMember` on team's project, org owner/admin, or `systemManaged` team (plus `canModifyProject` for existing non-root project); missing team → `400 CHANNEL_TEAM_CONTEXT_REQUIRED`. Named-team call link (`POST /api/v1/messaging/meetings/links`, `meeting_link_create`) requires `TeamMember` (`entitlement: 'team_member'`); channel call (`call_start`/`startCallForUser`) uses `channel_member` (`createCallLinkForTeamUser`, [calls.md](calls.md)).

## Changing what UOA owns, from inside Nessie

- Team profile (`/admin/teams/:teamId` → General) and legacy anchor project Settings → General relay name/address to UOA (org owner/admin + selected team + live `teams.manage`; no super-admin needed; invalidates live dir cache; bound Team keeps stable refs only; failed UOA write leaves local project untouched; retry reconciles project label if local write fails post-UOA). Org rename: `PUT /org/organisations/:orgId`.
- Creation runs in-app against UOA org API; local rows birth in `materializeUoaTeam` (except `organizationWide` → `materializeOrganizationWideTeam`) and bootstrap PA + global agents ([global-agents.md](global-agents.md)). A family is the one unseen org ([family](team-model/family.md)).
- **Route families:** `/domain/*` (domain-hash bearer only; origin-domain scoped → 404 on cross-domain orgs; keep for other-org team reads with local owner/admin backstop) vs `/org/*` (domain hash + `withUoaRosterSubjectAssertion`, [uoa-org-roster.ts](../../packages/team-admin/src/uoa-org-roster.ts): checks `active.orgId === :orgId` and live `active.teamId`; `:teamId` is NOT compared, so `/org/*` reaches sibling teams and services must authorize exact target).
- Organization section checks declared `nessie.organisation.manage` from fresh `GET /org/me` (`owner` holds all structurally; failed read fails closed retryably). Never gate team membership routes with `requireOrgAdmin`.
- **Durable projection gap:** `OrganizationMember`, `TeamMember`, UOA-derived `ProjectMember` remain migration debt. `reconcileUoaMembershipProjection` ([uoa-roles.ts](../../api/src/services/uoa-roles.ts)) deletes withdrawn bound `TeamMember` rows and sets `OrganizationMember.deactivatedAt` (`ensureTeamMemberships` clears on re-assert); absent `OrganizationMember` in bound org → `ORGANIZATION_MEMBERSHIP_REQUIRED`. Target state eliminates durable role/membership authorization. Live readers use `/org/me` `teams` + role, never `team_directory` ([uoa-reads.md](team-model/uoa-reads.md)).
- **Authority gate:** Check tenant binding (`Organization.externalOrgId` / `Team.externalTeamId`), never `config.mode`, via `requireUnboundMembershipManagement` ([membership-mode-gate.ts](../../api/src/routes/membership-mode-gate.ts)). Local `POST /api/v1/identity/teams` and `team_create` refuse bound orgs with `403 TEAM_CREATION_OWNED_BY_IDP` (use relay `POST /api/v1/identity/teams/teams`).

## What Nessie must not store

- Keep binding keys only (`Organization.externalOrgId`, `Team.externalTeamId`, `User.uoaSub`), never second authorities for org/team names or membership.
- `GET /api/v1/identity/users`: bound org reads live active UOA org roster (paginated to completion, joined by `User.uoaSub`, never email/name) via 30s bounded in-memory display cache (`uoa-live-cache.ts`: keyed org/actor/active team/epoch, coalesces misses, never auth input, dropped on invalidation/writes); owner gets management record, members get `toMemberDirectoryView` (`api/src/services/users.ts`, omits deactivated/`deactivatedAt`, narrows `channelIds`).
- `GET /api/v1/identity/people` (`?team=<id>` or org Everyone tab, `api/src/routes/people.ts`): bound org checks `requireOrganizationAdministrator` (`organization-roster-access.ts`) + per-team rosters (`uoa-team-memberships.ts`; unreadable team adds nothing; outage fails read).
- Unbound reads local `OrganizationMember`/`TeamMember` (`organizationTeamsWhere`; local writes use `requireOrgAdmin`, self-role change refused, Owner protected; duplicate add → `409 USER_ALREADY_IN_TEAM`). Foreign/system `?team=` → `404 TEAM_NOT_FOUND` (`api/src/routes/team-target-query.ts`). `?team=<id>` also works on `/api/v1/identity/team/members*`, `/invitations*` (audits `metadata.targetTeamId`), and `/automatic-membership*`.
- **Automatic team access by DNS-verified email domain:** Nessie holds policy; UOA authorizes every `addTeamMember` call with fresh 60s org-scoped subject assertion for the authorizing admin (no backend mode; never names a role or removes membership; skips existing members).
- **Organisation ownership handover:** `POST /api/v1/identity/organization/ownership-transfer` (`{ memberId }`: UOA sub or local user id). Owner rows cannot be removed/deactivated/altered by ordinary routes (pickers exclude Owner). Bound: UOA transaction with `previousOwnerRole: admin`; unbound: atomic promote + demote under ordered locks. UI refreshes outgoing owner session.

**Related:** [project-archives.md](../testing/project-archives.md).
