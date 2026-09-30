# API, provisioning and disclosure audit: team isolation

Status: audit and proposed implementation scope only. No product code or live data was changed.

Audited base: `9f135a22ca13c2735366fbdc92b43af99a4a1703` (2026-09-30). Dedicated worktree: `.worktrees/team-isolation-api`; branch: `audit/team-isolation-api`.

## Required contract

The user reports that a newly created team inside the same UOA organisation sees existing team data. Their instruction replaces the older organisation-wide content contracts: the selected, live-authorized team is a hard data boundary, including when the same human belongs to both teams and when the human is an organisation owner/admin. Membership, identity and deliberately inherited organisation policy can come from UOA/organisation scope. Projects, conversations, agents' working state, documents, memory, files, connections, customer records, automation and operational data cannot cross teams.

The selected team is tenancy, not an optional list filter. First establish `(organisation, selected real team)`, then apply ordinary permissions *within* it. An owner, an explicit resource membership, ownership by the same person, an org/public visibility value, a system-managed marker, and a disclosure grant must never widen that tuple. A different team is reached by an authorized team switch and a new scoped request.

## What is confirmed, and the limits of this audit

This is source evidence, not a production-data claim. No live tenant contents, credentials or private messages were fetched. No heavy suite, server or database was started. The static registration pass identifies 863 literal HTTP registrations in 196 route files, across 114 top-level literal route families. The appendix enumerates all those families and sources. Constant-path and indirect route registrations require a final runtime registration audit; the regex inventory is not a claim that all 863 handler implementations were individually exercised.

The findings below trace the shared guards and representative handlers in each substantial content domain. The matrix marks a required boundary even where a subsystem already has narrower resource grants. A positive grant inside a team is still insufficient until the enclosing team is checked.

## Critical findings with exact evidence

### 1. The current product contract deliberately exposes sibling-team content

- `docs/standards/team-model.md:344-385` says every active organisation member can discover public projects, read their full records, and discover a protected project by explicit search/direct URL. It also records that migration `20260916130000_project_and_channel_visibility` backfilled every existing project to public.
- `packages/team-admin/src/project-structure.ts:98-132`: `ProjectViewer` has organisation/user/admin, no selected team; `listAccessibleProjectIds` returns the sentinel `all` for an org admin; the direct-ID predicate requires only same organisation and then admits admins or project membership.
- `packages/team-admin/src/project-structure.ts:160-202`: detail returns full for same-org public projects; list includes every public project in the organisation. `:216-259` applies the same org-level directory/search reach and can disclose protected name/description/member data.
- `api/src/routes/channels.ts:54-74` forwards only organisation plus an optional caller-supplied `?teamId`. `api/src/services/channels.ts:47-76` defaults to organisation-wide public-or-member channels, not the session team.
- `api/src/lib/request-helpers.ts:304-345` admits a guessed public standard channel ID on organisation equality, or any channel the user joined. `packages/team-admin/src/agent-record.ts:35-57` repeats that org-wide channel/thread predicate and has `includeAllOrgChannels` to remove even the ordinary reach filter.

**Effect:** a fresh second team naturally sees projects/public rooms from the first; hiding sidebar rows alone leaves direct URLs, search, resource-derived records and writes open.

**Required change:** replace these contracts together. Same-team public/protected/member behavior may remain, but sibling-team records, names, membership hints, counts, IDs and timestamps must be absent. Remove `all` as an organisation-content bypass; if a sentinel remains, its meaning is all *inside the selected team*. Rewrite the routed standard and Rule zero's old "ambient context" explanation to distinguish optional filters from mandatory team tenancy.

### 2. Request admission proves identity but downstream adapters discard the team

- `api/src/services/auth.ts:75-94` creates a tenant containing `organizationId`, `projectId` and `teamId` from signed claims.
- `api/src/services/request-admission.ts:99-136` checks a retained local org membership and current UOA org authorization, then assigns `uoaTeamRoles`; no shared data-scope object is attached for downstream database work.
- `api/src/services/uoa-request-authorization.ts:17-32` intentionally obtains fresh `/org/me` role/active membership rather than trusting the local access JWT alone. Keep this live authorization foundation.
- Scope adapters without selected team: `ProjectViewer` (`project-structure.ts:80-84`), `AgentEntitlementScope` (`agent-list.ts:31-37`), `VisibleAgentWhereInput` (`packages/db/src/agent-visibility.ts:4-14`), `SpaceViewer` (`packages/knowledge/src/access.ts:24-40`), attachment readers (`api/src/services/attachments.ts:200-210`), `AccountViewer` construction (`api/src/routes/accounts.ts:45-50`), and run lifecycle actor (`api/src/services/run-access.ts:56-60`).
- `api/src/lib/global-auth-hook.ts:83-131` has a separate voice-device credential admission and `:134` onward a separate paired-agent credential admission; these must establish the same mandatory tuple, not bypass it after human admission is fixed.
- A repository search over migrations/runtime/API found no `CREATE POLICY`, `ROW LEVEL SECURITY`, or team RLS context machinery. The existing `set_config` hit is the verified announcement sender trigger and is not tenancy RLS.

**Required change:** one mandatory `TeamDataScope`/equivalent carrying verified local org, real local UOA team, actor and live request proof; fail closed if absent, null, inconsistent or stale. Verify the local team's exact UOA org/team binding against the admitted identity/live entitlement. Every content service accepts it or executes through a scoped data client; shared API/worker/MCP functions cannot silently downgrade it to organisation/user. Database policy context must be transaction-local and applied to the actual connection performing ORM *and raw SQL* reads/writes. No global session SET on a pool; no HTTP query/header picks a team without authorization. The database tranche owns the final RLS implementation and restricted-role proof.

### 3. New-team provisioning has a canonical ownership gap

- `api/src/services/team-target.ts:124-151` creates a `Project` with only name and organisation, then creates `Team.projectId` and a public `Channel` triple; it does **not** assign the new canonical `Project.teamId`.
- `:157-207` correctly resolves an existing team by stable external binding and rejects external org/team mismatch. Preserve that exact-binding behavior.
- `api/src/services/team-context.ts:167-186` ensures an org-wide channel root on entry and projects verified membership into org/project/team rows.
- `api/src/services/team-principal.ts:136-171` creates retained org/project/team membership projections. The standard already calls durable UOA role/membership copies a migration gap (`team-model.md:589-640`); do not create a new one in an isolation patch.

**Required change:** provisioning must atomically establish canonical Project ownership and all content roots under the new *real* team. A second team starts empty apart from its own seeded content/system blueprints. Keep one UOA organisation -> one local organisation; do not fake isolation by duplicating an organisation or human. The reviewed schema/backfill must refuse contradictory/orphan/multi-team ownership rather than choose by oldest team, name, session or timestamp.

### 4. Org roots and system homes intentionally join teams

- `packages/team-admin/src/channel-create.ts:82-170` seeds memberless public `general`/`random` into one organisation `channelRoot` project and a synthetic system-managed team. `:49-78` permits placement through system-managed status, arbitrary team/project membership, or org-admin standing.
- `packages/team-admin/src/system-teams.ts:25-75` creates one hidden team per surface per organisation beneath that same root and moves older system channels there.
- `api/src/services/system-agents-bootstrap.ts:1-28` explicitly accepts only org+user and describes shared agent rows for all teams of the org.
- `api/src/services/uoa-team-switch.ts:182-193` bootstraps by org+user after a switch, so a second team inside the same organisation reuses these homes.
- Personal Assistant key: `packages/team-admin/src/approval-card.ts:33-36` and `api/src/services/personal-assistant.ts:154`: `pa:{org}:{user}`. Global home key: `packages/team-admin/src/global-agent-blueprints.ts:329-338`: `gagent:{slug}:{org}:{user}`. Neither names the real working team.
- Global Agent row resolution: `packages/team-admin/src/global-agent-bootstrap.ts:82-105` is `(org, systemSlug)`. PA agent resolution: `api/src/services/personal-assistant.ts:70-85` is organisation+kind.
- Suggestions cache `api/src/services/agent-conversation-suggestions.ts:71-85` keys `(org,user,agent)` and reuses history from the resolved home.

**Required change:** static blueprint/catalogue definitions may be global code. Writable agent rows/state, system-agent docs, home conversations, suggestions, triggers/todos and runs belong to a real team. Use `(org,realTeam,user[,slug])` homes and per-team agent identities/state; system provenance does not confer org-wide reach. A per-team channel-root Project under the actual UOA Team avoids confusing a synthetic placement Team with the data-owning Team. Stop using the organisation root as a user-content home.

**Migration consequence:** legacy org-root histories do not prove one owner team. Never copy their messages/memories/approvals/files into every team or assign them to whichever team the migrating person is in. Quarantine ambiguous roots/rows until an evidence-backed owner mapping is reviewed; preserve originals and audit the mapping. A user's separate team is empty rather than automatically inheriting old conversations. Existing ordinary/private-agent homes can be assigned only from proven canonical ownership.

### 5. Direct IDs and mutation references have org-wide bypasses

- `packages/team-admin/src/resource-authority.ts:123-180` loads a guessed channel by ID, checks organisation/deletedAt only, and admits an org admin across all standard channels. `canModifyProject` delegates to the org-wide project predicate (`:54-58`).
- `packages/team-admin/src/channel-agent-authority.ts:87-131` authorizes binding management on organisation and role; the row selected does not contain its team. `api/src/lib/request-helpers.ts:375-377` returns true for an owner before validating trigger target reach.
- `packages/runtime/src/agent-access.ts:66-105` gives an org owner every non-system team-visible agent by org equality. `packages/db/src/agent-visibility.ts:54-82` discovers through org-public bindings or stewardship; neither enforces selected team.
- `api/src/routes/tasks.ts:122-161` derives lists/mutations from the org-wide project sentinel; owner/assignee/projectless arms in the underlying task domain must also remain inside the mandatory team predicate.
- `api/src/services/run-access.ts:56-74` gates cancel/restart/continue through org-public-or-member channels; being the same person in both teams currently keeps these actions open.
- `api/src/services/thought-audience-access.ts:18-25` admits an org owner before validating any named audience. Non-admins can target every team/project membership they have (`:43-61`), independent of selected team.
- `api/src/routes/secrets.ts:89-116` validates named user/agent/project/team grant principals against organisation, not exact active team.
- `api/src/routes/meeting-links.ts:42-43` accepts a body team ID with org scope; existing membership alone is insufficient for a sibling team when the person belongs to both.

**Required change:** perform the mandatory tuple/ownership check *before* every visibility/admin/ownership/grant arm. Require all referenced parents and children to match the request tuple: source/destination project, board/task/type/epic, agent/specialist/binding, attachment, channel/thread/message, workflow/trigger, knowledge source/destination/share/version, mailbox, browser/executor grant, secret principal and call link. Refuse sibling content IDs exactly like missing IDs (normally 404), without mutation responses or conflict messages that confirm existence. Same-team equal-rights and author-only rules still apply afterward.

### 6. Knowledge, memory and disclosure cannot use the union of all memberships

- `packages/db/src/knowledge-space-visibility.ts:18-44` grants `visibility=organization`, creator, explicit membership or project/agent reach over the whole organisation; no selected team is required.
- `packages/knowledge/src/access.ts:123-166` returns true for organisation-visible reads and unrestricted writes; creators and explicit members are additional cross-team doors. Agent `orgBound` grants organisation spaces (`:90-120`).
- `api/src/routes/knowledge-base-access.ts:185-221` resolves organisation-only live entitlements/viewer and calls `loadSpaceViewer` without a selected team.
- `KnowledgeSpace.teamId` is nullable (`api/prisma/schema.prisma:7324-7334`); visibility/audience and tenancy are currently conflated.
- `packages/runtime/src/disclosure-viewer.ts:72-118` unions all channel memberships, every live UOA team, project memberships and visible agents in the organisation, then adds user and organisation scopes.
- `api/src/routes/search.ts:38-49` omits team. `api/src/services/message-search.ts:77-88` determines eligible rooms org-wide; lexical/hybrid vector SQL then searches those room IDs (`:99-156`). Excluding restricted messages is good but cannot repair wrong room tenancy.
- Thoughts capture accepts body project/team/channel overrides (`api/src/routes/thoughts.ts:45-89`); those are audience placement, not a safe tenant proof.

**Required change:** immutable content tenancy precedes audience/disclosure. Organisation/user/public visibility values cannot mean all sibling teams for content. Restrict user/project/channel/agent scopes to the request/run's one team, including same-user private memory. Hard-stop any source or grant from another team before inference, preview, recall, external send or persistence. Stamp and validate tenant ownership separately from the existing finer disclosure basis; an empty basis cannot remove the team floor. Scope lexical/vector SQL and every source/cache/cursor key by team. Page sharing, copy/transfer/export and task-set artifact handoffs may not circumvent this boundary.

### 7. Connected accounts, mail and Clients aggregate all teams

- `api/src/services/comms/access.ts:7-41` explicitly resolves *every* UOA/live/local membership independently of active team, and `:58-64` discovers all those teams' endpoints. Conversation access (`:172-193`) accepts every stream reachable through that union.
- `api/src/routes/accounts.ts:45-50` drops team from AccountViewer. `:70-95` lets an org admin name any same-org team for account listing.
- `api/src/services/accounts/account-reads.ts:78-123` reads all viewer memberships and lets managers read every shared mailbox and non-user browser connection in the org. `:61-69` aggregates every team for company overview.
- `api/src/routes/browser-cloud-connections.ts:81-99` validates a body team only by organisation; direct update `:116-128` applies organisation+scope/user standing.
- `api/src/routes/comms/persist.ts:66-83` deduplicates personal provider connections by org+owner+provider+external account, with no team; the same person's second team therefore shares a connection row and sync state.
- Mail route adapters pass org+user only (`api/src/routes/connected-mail.ts:106`, `:212-249`). Existing mailbox owner and per-agent access checks remain necessary after team scoping.

**Required change:** account/link/credential ownership, OAuth state, sync state and every downstream resource/row/grant have one content team. Personal ownership does not make a login/session/content shared across teams. Static app/provider catalogues can be global, and selected inherited org policy can govern availability, but custom connectors, credentials, cookies, open browser sessions, mailbox content, ticket-source connections and customer/CRM histories must not. Restrict conversation merge/multi-stream relationships to same team. OAuth/callback state is pinned to the initiating tuple and must not switch destination from the person's later session. Upstream single-owner Meta account and CRM identity constraints need explicit fail-closed transfer behavior rather than duplicating credential/content stores into siblings.

### 8. Uploads and avatar/publication arms currently widen byte access

- `api/src/routes/uploads.ts:224-232` stores an upload with org and uploader only (attribution carries team but access ownership does not).
- `api/src/services/attachments.ts:200-260` checks org, then parent ACLs; pending upload owner always passes, even after a team switch. Published org assets include *any* agent/project avatar and feedback attachment (`:30-44`), regardless of owning team.
- Message attachment reach is org-public/member (`:47-70`). `api/src/routes/uploads.ts:253-275` lists those attachment records; `:278-302` authorizes generic download and calls FileService by org only. Thumbnail and signed URL lanes need the same boundary.

**Required change:** store upload tenant at creation; attaching/relinking never changes it. Check team before author/uploader/asset publication, and before metadata/ETag/preview/thumbnail/signed URL generation. UOA personal profile avatars and org branding may be deliberate shared identity assets; product agent/project/feedback avatars are team content. Do not use a published sibling avatar to publish arbitrary bytes or private agent identity across teams. Storage object keys, processing queues and transfer accounting preserve the immutable tuple.

### 9. Logs, telemetry and operational control expose sibling work

- Audit list/export/direct-entry: `api/src/routes/audit-log.ts:23-45`, `:93-143` always starts with organisation and optional caller filters; summary/chain endpoints use org only (`:50-87`). A row's actor working team is not necessarily its resource's team, so audited ownership must be explicit.
- Ledger operational usage/timing/outcomes: `api/src/routes/ledger.ts:80-160` uses org or optional filters and names teams/agents/people. Budget target validation `:291-311` admits arbitrary same-org project/team.
- Owner-only mailbox transport list/create `api/src/routes/mailbox.ts:15-52`, resource-lock list/acquire/release `api/src/routes/resource-locks.ts:19-76`, workflow installation list `api/src/routes/workflows/installations.ts:149-171`, plan list/detail `api/src/routes/plans.ts:20-84`, and execution usage/runner/lease reads (`api/src/routes/execution-environments.ts:185-219`) retain org-level adapters.
- `api/src/routes/admin-overview.ts:67-77` composes company connections and operational decisions by org+user.

**Required change:** content-derived audit rows, logs, run/usage summaries, counts, failures, identifiers, approvals, locks, transport queues, automation and export metadata are team-owned. Org policy/balance/pricing inputs may inherit downward only through a specifically classified control-plane route. Keep audit hash integrity without revealing sibling entries or treating an org-wide chain walk as an ordinary team content reader. A maintenance verifier can use a narrowly named maintenance scope with content-free output; it cannot become a general user DB bypass. Preserve exact financial authority and avoid rendering sibling run/item metadata through billing statements or account overviews.

### 10. Identity directory carries product state across teams

- `api/src/services/users.ts:157-178` reads the live UOA roster but joins channel IDs and Nessie-authored statuses by organisation. Member projection retains `activeStatus` and shared-channel hints (`:132-139`).
- `api/src/services/presence.ts:32-49` upserts one UserPresence by `userId`; `:160-195` reads every presence/status in the organisation, including free-text status labels. A single-user lookup (`:200-212`) also uses user/org, no team.
- `api/src/routes/statuses.ts:46-61` identifies the content owner by org+user. Status rules include free-form instructions and project/channel/agent references (`api/src/services/user-statuses.ts:36-49`).
- `api/src/routes/favorites.ts:16-43` keys reads/writes org+user and carries owner-wide access. `api/src/services/favorites.ts:126-160` lists persisted raw target IDs without team scoping/revalidation.
- `packages/team-admin/src/project-structure.ts:310-340` organisation team-directory output contains product-owned `callProvider` and project IDs for all teams, beyond UOA hierarchy metadata.

**Required change:** retain UOA subject/profile/org/team membership authority and carefully shaped roster/hierarchy records. Split product state from identity: per-team presence, authored status/schedules/rules, favourite targets, channel memberships/unreads, recent activity and project placement do not ride an organisation roster. A roster route must not return sibling product hints even to an org owner. Pure user UI preferences/authentication/device installation bookkeeping can remain identity-owned when they contain no tenant content. Push registration can be a delivery capability, but deliveries remain team-owned and old registrations do not widen audiences.

### 11. Alternate credentials and public callbacks require exact tuples

- Paired credentials currently allow `teamId: null` (`api/src/services/mcp-agent/agent-credential.ts:58-61`), then omit the team from the actor when absent (`:258-263`). That explicitly means unscoped today and must be removed for content capabilities.
- Voice credentials have a stored team (`api/src/services/voice/voice-device-credential.ts:84-87`, `:236-238`); after admission, all voice home/history/tools/call records must use that immutable team instead of org singleton PA resolution.
- Global auth permits explicit public callbacks (`api/src/lib/global-auth-hook.ts:53-59`, `:83-86`). OAuth, inbound mail, Meta/board-source webhooks, signed integrated-product events, executor enrollment/daemon jobs and hosted call links cannot get tenancy from an untrusted request field or latest ambient human session.

**Required change:** verify token/state/signature, resolve its pinned owner tuple, enter that exact DB/RLS scope, then perform narrow resource authority. Unscoped legacy paired/voice credentials fail closed/re-enroll rather than silently inheriting a current team. Account-slot refresh/switch behavior stays intact; data caches, sockets and async work need the new team identity/epoch. Callback ownership and grant revocation are rechecked immediately before writes or external sends.

## API boundary and route-family action matrix

| Area and route families | Existing boundary/evidence | Required reviewed implementation and verification |
| --- | --- | --- |
| Projects, project directory/search/member/avatar/delete; `/api/projects*` | `project-structure.ts:80-259`, `routes/projects.ts:70-95` | Mandatory canonical team before list/count/direct-ID/mutation; validate member and avatar refs; same-team public/protected behavior only. |
| Channels, human/agent DM, standalone directory, members, announcements; `/api/channels*`, `/api/dm`, `/api/direct-messages`, `/api/messages*`, `/api/threads*` | `channels.ts:47-76`, `request-helpers.ts:304-345`, `resource-authority.ts:123-180` | Per-team standalone root and homes; all histories/reactions/replies/follows/unreads/mentions/search/read marks/streams/content refs team-scoped. Membership never outranks team; no sibling protected metadata. |
| Agents, Designer, global/PA, docs, children/specialists, suggestions/todos, models/bindings; `/api/agents*`, `/api/global-agents`, `/api/personal-assistant`, `/api/designer`, `/api/todos` | `agent-visibility.ts:54-82`, `agent-list.ts:31-84`, system keys above | Agent owner/home/run/tool grant state belongs to selected team. Static blueprints separate. Validate specialist graph, parent, model-subscription/local binding, docs/avatar/source refs on both ends. |
| Tickets, boards, types/epics/fields/checklists/labels/comments/files/iterations/watchers, board-source connections | `routes/tasks.ts:122-161`, project gates | Project and all children share exact owner team. List, single-ID, search/export, move/merge/archive and external sync use one tuple. No owner/assignee shortcut into sibling task or source credential. |
| Knowledge native pages/files/spreadsheets/comments/shares/transfers/summary/Finder/recent/library/triggers; `/api/knowledge-base*` | `knowledge/access.ts:123-166`, API viewer `:185-221` | Team tenancy before creator/member/agent/visibility/page grants. Every copy/export/read/version/annotation/stream/transfer/cursor/feed indexed by team. No direct foreign page ref via grant/share/linked doc. |
| Thoughts, experience/memory recall | `thought-audience-access.ts:18-61`, disclosure viewer `:72-118` | Tenant team mandatory independently of audience. Validate structural scope chain before owner arm; recall/search/summarization and links retain immutable source team. |
| Runs, trigger lifecycle/intake/re-authorization/machine grants, approvals/cards/app requests, workflows/installations/steps/plans/outcome jobs/task sets/mailbox transport/resource locks | `run-access.ts:56-74`, `request-helpers.ts:357-397`, org-only routes above | Tuple required for CRUD, cancel/restart/continue/resume, previews and prepared actions. Source, destination, agent, authorizer and all prepared refs cannot cross teams. Durable callbacks retain original scope. |
| Accounts, apps/custom MCP instances/library/OAuth/credentials/tools, secrets, model subscriptions | `accounts.ts:45-95`, `secrets.ts:89-116`, `mcp/instances.ts:115-148` | Global catalogues/schema safe; custom state/login/grant/secret/subscription/use state team-owned. Credential content unavailable to siblings even for same person. All grant principals/resources exact tuple. |
| Connected mail, hosted agent email/Gmail drafts/approvals | `connected-mail.ts:106`, `attachments.ts:89-111`, org agent visibility | Connection/mailbox/message/draft/approval/attachment/send grant bound team; preserve effective-user and per-agent checks. Sends recheck team and provenance, not creator alone. |
| Clients customer endpoints/conversations/messages/replies/automation/contacts/merges/CRM authority/Meta | `comms/access.ts:7-64`, `:172-193`, `comms/persist.ts:66-83` | Replace union of all membership teams with selected team. No sibling scopes/overviews/counts/contacts/merges/dispositions/endpoints or upstream credentials. Each webhook pinned to owning endpoint tuple. |
| Cloud browser connections/session controls/canvas/cookies/grants/live views; executors/pairing/share/session/coding-session/lease/standing-policy/promotion; local inference; execution environment | `browser-cloud-connections.ts:81-128`, org-bound management adapters | Machine identity can remain stable infrastructure reference; team-use/admin grants, sessions, cookies/history/artifacts, policies, pairing config and access changes are team-scoped. Per-team sessions/conversation leases cannot use sibling grants. Privileged daemon dispatch must name pinned command tuple and narrow capability. |
| Calls/meeting links/voice enrollment and transcript/tool/session records | body team and PA singleton above | Resolve exact selected/pinned team, channel and participants; hosted call token has exact team. No sibling PA history/memory, missed-call transcript, avatar or device credential reuse across team. |
| Upload/download/thumbnail/message attachment and avatar publication | `uploads.ts:224-232`, `attachments.ts:200-260` | Immutable team at upload. Same-team parent/uploader checks before all metadata/bytes/caching/signing. Identity/brand assets use explicitly classified UOA/org authority lane. |
| Audit/ledger usage/telemetry/admin overview/feedback | org-only routes above | Mandatory team filters for content operations; org authority/financial policy projected without sibling work metadata. No query filters widening limits. Feedback and files preserve source team; operational maintenance role isolated. |
| People/users/orgs/teams/identity/avatar/roster/invitations/automatic membership/team host directory; policy/settings/model availability/billing | `users.ts:157-178`, `project-structure.ts:310-340`, UOA admission | Explicit authority-only allowlist. Live UOA identity/membership decisions may target UOA-managed teams. Strip product state for siblings. Team-local rules/settings/availability exact team; organisation inheritance does not expose sibling settings or rules. |
| Status/presence/favorites/alerts/devices/push | org/user keys above | Product rows and all derived hints team-scoped. Pure registration/identity preference capability classified separately; notification source tuple determines delivery and rendering. |
| Activity/events/stream/replay/document streams | events stream resolves org+user only (`routes/events.ts:30-36`, `:87-97`) | Flow audit owns detailed evidence. Bind live connection/replay/cursor to one immutable selected team; on switch/revocation close old scope. Content-free nudges still must not disclose sibling IDs/counts/activity. |
| Health/static provider/catalogue/capability descriptors/public brand/UOA hosts/platform public announcements | explicit public/metadata routes | Separate global/authority response schemas; no tenant payload nested inside broad route. Platform tenant/user read state and authored content still require team boundary. |

## Concrete plan decisions required before implementation

1. **Scope taxonomy and enforcement:** approve a small explicit allowlist of global static metadata, UOA identity/control-plane operations and inherited org policy. Every other route/job is team content by default. Mixed namespaces need per-route classification, never a blanket namespace bypass. Document what a route may return, not merely which middleware it skips.
2. **Canonical ownership and bootstrap:** finish proven Project->real Team ownership for provisioned and existing projects; choose real-team ownership for standalone/system homes; per-team PA/global agent state and home uniqueness. Do not preserve org-shared content as a compatibility fallback.
3. **API/RLS execution boundary:** request admission, all alternate credentials and callback resolvers produce one immutable tuple. ORM/raw SQL, nested transactions, lazy/batched reads, SSE polling and fire-and-forget jobs keep it on the actual connection. Root Prisma is limited to a named bootstrap/authority/maintenance lane and cannot be reached through an ordinary content handler.
4. **Graph integrity:** enforce parent/child tenant equality and immutable ownership using composite keys/FKs and write checks, including polymorphic/audience/grant references. Validate all supplied IDs before spending on inference/network/avatars or leaking response/conflict metadata.
5. **Legacy ownership:** preflight report and evidence-backed mappings; quarantine rows with no unambiguous team, including personal org-wide chats/memory/uploads/connections and mixed Clients conversations. No migration guesses, copies into both teams or drops. Archive mapping/audit outside removable worktrees.
6. **Authoritative UOA access:** current live entitlements remain the authority. Existing durable identity/profile/membership duplication is highlighted above as a known gap; new enforcement must not depend on extra durable mirrors. Keep stable org/team/subject references and product-specific data, with bounded process caches only.
7. **Release gate:** both Astra and Kimix review this map plus database/flow audits and the integrated plan before product writes. Verify exact same-org two-team flows and restricted-role RLS before opening the one final integrated PR. Green CI/merge alone is insufficient proof of isolation.

## Comparison with the integration plan

The integration plan in `plan.md` was checked through its implementation tranches. Its canonical real-team ownership, immutable scope, restricted signed-RLS runtime, quarantine, exact callback/job ownership and transition gates cover the structural findings above. Keep the family matrix and literal manifest as implementation completeness checks. Make three details explicit in the implementation: personal provider-connection deduplication and OAuth state include the owning team; authored presence/status/favourite state is team-owned and stripped from sibling UOA roster/directory projections; published team agent/project/feedback assets do not inherit the deliberately global UOA profile/org-brand asset lane. This source comparison does not replace the requested independent Astra and Kimix reviews.

## Required durable API and database evaluation

Use one UOA organisation with Team A and Team B plus an unrelated organisation, not only different-org fixtures. Include an ordinary A-only user, B-only user, the same user in both, organisation owner, organisation admin, team owner/admin and an autonomous/paired/voice caller. Seed distinct team marker content in public/protected/DM/system/agent/private-user spaces and in every major resource family.

- In A, every list/detail/search/autocomplete/directory/count/export/feed/thumbnail/attachment/stream/signed URL returns only A; missing IDs and B IDs have the same external behavior. The same dual-member/owner/admin actor is still refused for B IDs until switching.
- Exercise all request references, not just route IDs: body/query team/project/channel/thread/task/board/epic/type/label/source/specialist/agent/subscription/browser/executor/connection/secret/audience/page/version/share/copy/move/merge/grant targets. Confirm a refused write changes neither A nor B and cannot return B metadata.
- Preserve same-team expected permissions after isolation: member equal rights, protected/private distinctions, private agent ownership, uploader/author checks, explicit mailbox/executor grants and delegated authorizer provenance.
- Repeated new-team creation and switch/recovery return different real-team homes with empty histories/suggestions/knowledge/memory/connections; idempotent retries and concurrent switches cannot attach the wrong seed/default root or swap tuple mid-request.
- Live UOA removal/demotion, unavailable proof, expired credential epoch and absent/null team fail closed. Test local no-IdP path separately; a local org still has an explicit team boundary. Identity control-plane reads do not carry sibling product state.
- Test the actual application DB role and production pool configuration: no context -> zero content/denied write; A context -> only A; B-context IDs/ref writes -> denied; raw SQL, joins, RETURNING, upsert/updateMany/deleteMany, child tables, previews/materialized reads and read-only transactions all covered. Reuse pooled connections with interleaved A/B requests, rollback/errors/timeouts/retries and nested service transactions; no leaked prior setting.
- Confirm database owner/superuser/BYPASSRLS maintenance credentials are not used by API/worker normal paths. FORCED RLS/privilege tests must be executed with the production-like non-bypass role. Missing table/operation policies fail the manifest gate.
- Agents in A cannot discover/read a B source, consume B memory/history/metadata, or emit B information through normal replies, reasoning, tool previews/errors, cards, streams, email/customer replies, export or durable continuation. User, org, agent and empty disclosure bases retain the team floor.
- Headless browser evaluations cover creation, switch, sidebar/new message/search/Finder/tickets/accounts/Clients/PA/global agent/run/alert deep links with unique marker strings and screenshots. Include two tabs/account slots, switch back, old requests arriving late, cached local drafts and disconnected/reconnected streams.

Run meaningful package and DB suites through Turbo with DATABASE_URL explicitly set, following the testing standard. Do not mutate the shared dev database globally or assume no other worker exists. Runtime registration inventory and all mixed-route classifications must be audited after integration.

## Coherent ownership tranches

- **Foundation first:** canonical team ownership, integrity/backfill/quarantine, restricted DB role, RLS scope/client and explicit authority lane, mandatory shared scope schemas. This blocks downstream teams; do not have content agents invent parallel wrappers.
- **API and content authority:** refactor the shared project/channel/agent/knowledge/disclosure/task/run/attachment/account guards and all family adapters, exact graph validation and callbacks, per-team system bootstrap; own corresponding API/DB negative evaluations and documentation.
- **Execution and delivery:** immutable run/job/credential tuple through tools, retrieval, scheduler, webhooks, prepared actions, realtime/replay/push/voice/executor/browser transport and caches; integrate after foundation/API contract stabilizes.
- **Person-facing switch and eval:** client/native cache/draft/navigation identity, reachable per-team homes/directories and headless rendered flows; write independent durable matrix after shared scope contract is integrated.

A small number of substantial agents with dedicated worktrees can own these areas. Database/runtime foundation is prerequisite work, not parallel speculative implementation. The orchestrator must integrate every branch and run the full same-org team matrix before the sole final PR.

## Literal route-family manifest

Classification legend: **T** = team-content boundary; **M** = mixed namespace, must classify each route into team content or explicit authority/static metadata; **G** = static/global-only contract still requiring response review. Callbacks, daemons and signed URLs classified T require an authenticated pinned resource tuple rather than a human session. This manifest is discovery evidence and an implementation completeness checklist; it is not an exercised-route claim.

All source paths in the table are relative to `api/src/routes/`.

| Family | Literal registrations | Boundary | Source files |
| --- | ---: | --- | --- |
| `/.well-known/jwks.json` | 1 | G | `auth-core.ts` |
| `/.well-known/oauth-protected-resource` | 1 | G | `well-known-mcp-resource.ts` |
| `/api/accounts` | 6 | T | `access-check.ts`, `accounts.ts` |
| `/api/activity` | 1 | T | `activity.ts` |
| `/api/admin` | 3 | M | `admin-overview.ts`, `apps-registry.ts` |
| `/api/agent-app-connection-requests` | 2 | T | `app-connection-requests.ts` |
| `/api/agent-cards` | 2 | T | `agent-cards.ts` |
| `/api/agent-email` | 2 | T | `agent-email-draft.ts`, `agent-mailbox.ts` |
| `/api/agents` | 51 | T | `agent-conversation-suggestions.ts`, `agent-conversations.ts`, `agent-delete.ts`, `agent-documents.ts`, `agent-mailbox.ts`, `agent-specialists.ts`, `agent-todos.ts`, `agents-pinned.ts`, `agents.ts`, `browser-cloud-agent.ts`, `local-inference-consent-routes.ts`, `triggers.ts` |
| `/api/alerts` | 3 | T | `alerts.ts` |
| `/api/announcements` | 1 | M | `platform-announcements.ts` |
| `/api/app-connections` | 3 | T | `apps-connect.ts` |
| `/api/approvals` | 4 | T | `approvals.ts` |
| `/api/apps` | 6 | M | `apps-connect.ts`, `apps.ts` |
| `/api/attachments` | 3 | T | `uploads.ts` |
| `/api/audit-log` | 5 | T | `audit-log.ts` |
| `/api/auth` | 18 | M | `auth-core.ts`, `auth-login.ts`, `auth-logout.ts`, `auth-refresh.ts`, `auth-security.ts`, `auth-uoa-team.ts`, `profile-avatar.ts` |
| `/api/billing` | 14 | M | `billing.ts` |
| `/api/board-sources` | 10 | T | `board-sources/connections.ts`, `board-sources/webhooks.ts` |
| `/api/brand` | 1 | M | `organizations.ts` |
| `/api/browser-cloud` | 4 | T | `browser-cloud-agent.ts`, `browser-cloud-connections.ts` |
| `/api/browser-cookie-imports` | 3 | T | `browser-cookie-imports.ts` |
| `/api/browser-personal-access-grants` | 2 | T | `browser-personal-access.ts` |
| `/api/browser-sessions` | 9 | T | `browser-cloud-agent-session.ts`, `browser-cloud-canvas.ts`, `browser-cloud-controls.ts`, `browser-cloud-viewer.ts` |
| `/api/calls` | 2 | T | `calls.ts` |
| `/api/capabilities` | 3 | M | `capabilities.ts` |
| `/api/channels` | 23 | T | `agent-conversations.ts`, `calls.ts`, `channel-directory.ts`, `channel-members.ts`, `channels.ts`, `external-agent.ts`, `personal-assistant.ts`, `search.ts` |
| `/api/comms` | 68 | T | `comms-connections.ts`, `comms-meta-webhooks.ts`, `comms-webhooks.ts`, `comms/contact-merges.ts`, `comms/contact-suggestions.ts`, `comms/contacts.ts`, `comms/customer-authorities.ts`, `comms/customer-read.ts`, `comms/meta-connect.ts`, `comms/oauth-routes.ts`, `comms/overview.ts`, `customer-comms-automation.ts`, `customer-comms-conversations.ts`, `customer-comms-dispositions.ts`, `customer-comms-endpoint-agents.ts`, `customer-comms-endpoint-lifecycle.ts`, `customer-comms-endpoints.ts`, `customer-comms-messages.ts`, `customer-comms-replies.ts` |
| `/api/dashboard-embeds` | 2 | T | `dashboards.ts` |
| `/api/dashboard-grants` | 1 | T | `dashboards.ts` |
| `/api/dashboard-sources` | 5 | T | `dashboards.ts` |
| `/api/dashboard-widgets` | 6 | T | `dashboards.ts` |
| `/api/dashboards` | 10 | T | `dashboards.ts` |
| `/api/designer` | 2 | T | `designer.ts` |
| `/api/devices` | 2 | M | `devices.ts` |
| `/api/direct-messages` | 1 | T | `unread-direct-messages.ts` |
| `/api/disclosure-grants` | 1 | T | `disclosure-grants.ts` |
| `/api/dm` | 1 | T | `channels.ts` |
| `/api/events` | 2 | T | `events.ts`, `trigger-intake.ts` |
| `/api/execution-environment-instances` | 3 | T | `execution-environments.ts` |
| `/api/execution-environment-templates` | 2 | T | `execution-environments.ts` |
| `/api/execution-leases` | 1 | T | `execution-environments.ts` |
| `/api/execution-runners` | 1 | T | `execution-environments.ts` |
| `/api/execution-usage-ledger` | 1 | T | `execution-environments.ts` |
| `/api/executor-access-changes` | 5 | T | `executor-sso-verification.ts`, `executors.ts` |
| `/api/executor-availability` | 1 | T | `executors.ts` |
| `/api/executor-daemon` | 10 | T | `browser-cookie-imports.ts`, `executor-daemon-routes.ts`, `executor-session-views.ts` |
| `/api/executor-enrollments` | 1 | T | `executor-daemon-routes.ts` |
| `/api/executor-leases` | 2 | T | `executor-leases.ts` |
| `/api/executor-pairing` | 7 | T | `executor-pairing-codes.ts` |
| `/api/executor-sessions` | 1 | T | `executor-session-views.ts` |
| `/api/executor-workspace-promotions` | 4 | T | `executor-workspace-promotions.ts` |
| `/api/executor-workspace-reviews` | 1 | T | `executor-workspace-promotions.ts` |
| `/api/executors` | 16 | T | `executor-coding-sessions.ts`, `executor-leases.ts`, `executor-management-reads.ts`, `executor-session-views.ts`, `executor-sharing.ts`, `executors.ts`, `standing-policy-views.ts` |
| `/api/experience` | 1 | T | `thoughts.ts` |
| `/api/favorites` | 3 | T | `favorites.ts` |
| `/api/feedback` | 2 | T | `feedback.ts` |
| `/api/global-agents` | 1 | T | `global-agents.ts` |
| `/api/gmail` | 11 | T | `agent-email-draft.ts`, `gmail-drafts.ts` |
| `/api/health` | 2 | G | `health.ts` |
| `/api/hosts` | 4 | M | `team-provisioning.ts` |
| `/api/inference` | 26 | M | `inference-control-plane.ts`, `inference-model-catalog.ts`, `model-tiers.ts` |
| `/api/integrations` | 15 | T | `agent-email-inbound.ts`, `external-agent.ts`, `integrations/deep-crm.ts`, `integrations/external-agent.ts`, `integrations/handoffs.ts`, `integrations/products.ts` |
| `/api/iterations` | 2 | T | `iterations.ts` |
| `/api/knowledge-base` | 75 | T | `knowledge-base-files.ts`, `knowledge-base.ts`, `knowledge-comments.ts`, `knowledge-document-triggers.ts`, `knowledge-finder.ts`, `knowledge-librarian.ts`, `knowledge-links.ts`, `knowledge-recent-pages.ts`, `knowledge-shared-with-me.ts`, `knowledge-shares.ts`, `knowledge-spreadsheet-live.ts`, `knowledge-spreadsheets-filters.ts`, `knowledge-spreadsheets-io.ts`, `knowledge-spreadsheets.ts`, `knowledge-summary.ts`, `knowledge-tasks.ts`, `knowledge-transfers.ts` |
| `/api/ledger` | 15 | T | `ledger.ts` |
| `/api/local-inference` | 16 | T | `local-inference-attempt-routes.ts`, `local-inference-consent-routes.ts`, `local-inference-daemon-claim.ts`, `local-inference-desktop-enrollment.ts`, `local-inference-executor-host.ts`, `local-inference-resource-routes.ts`, `local-inference.ts` |
| `/api/mail` | 7 | T | `connected-mail.ts` |
| `/api/mailbox` | 4 | T | `mailbox.ts` |
| `/api/mailbox-connections` | 7 | T | `agent-email-draft.ts`, `mailbox-connections.ts` |
| `/api/mcp` | 40 | M | `mcp-agent-auth.ts`, `mcp/catalog.ts`, `mcp/credentials.ts`, `mcp/instances.ts`, `mcp/library.ts`, `mcp/oauth.ts`, `mcp/tools.ts` |
| `/api/meetings` | 1 | T | `meeting-links.ts` |
| `/api/messages` | 6 | T | `announcement-confirmations.ts`, `disclosure-grants.ts`, `search.ts`, `uploads.ts` |
| `/api/model-subscriptions` | 8 | M | `model-subscriptions.ts` |
| `/api/news` | 4 | M | `platform-announcements.ts` |
| `/api/ops` | 1 | M | `health.ts` |
| `/api/organization` | 15 | M | `automatic-membership.ts`, `organization-members.ts` |
| `/api/organizations` | 2 | M | `organizations.ts` |
| `/api/outcome-jobs` | 4 | T | `outcome-jobs.ts` |
| `/api/people` | 1 | M | `people.ts` |
| `/api/personal-assistant` | 2 | T | `personal-assistant.ts` |
| `/api/plans` | 4 | T | `plans.ts` |
| `/api/platform` | 12 | M | `platform-announcements.ts`, `platform-push.ts` |
| `/api/policy` | 8 | M | `policy.ts` |
| `/api/presence` | 3 | T | `presence.ts` |
| `/api/projects` | 44 | T | `board-sources/sources.ts`, `board-watchers.ts`, `boards.ts`, `iterations.ts`, `project-reads.ts`, `projects.ts`, `task-fields.ts`, `task-labels.ts`, `task-types.ts`, `ticket-work.ts` |
| `/api/push` | 4 | M | `web-push.ts` |
| `/api/push-surfaces` | 1 | M | `presence.ts` |
| `/api/resource-locks` | 3 | T | `resource-locks.ts` |
| `/api/runs` | 5 | T | `executors.ts`, `runs.ts` |
| `/api/secrets` | 5 | T | `secrets.ts` |
| `/api/settings` | 2 | M | `scoped-settings.ts` |
| `/api/standing-policies` | 1 | T | `standing-policy-views.ts` |
| `/api/statuses` | 13 | T | `statuses.ts` |
| `/api/tasks` | 23 | T | `task-attachments.ts`, `task-checklists.ts`, `task-comments.ts`, `tasks.ts`, `ticket-work.ts` |
| `/api/team` | 11 | M | `automatic-membership-team.ts`, `team-avatar.ts`, `team-members.ts` |
| `/api/teams` | 11 | M | `team-provisioning.ts`, `teams.ts` |
| `/api/thoughts` | 5 | T | `thoughts.ts` |
| `/api/threads` | 23 | T | `agent-conversations.ts`, `browser-cloud-agent-session.ts`, `browser-cloud-controls.ts`, `browser-cloud-viewer.ts`, `executors.ts`, `thread-activity.ts`, `thread-document-streams.ts`, `thread-message-create.ts`, `thread-replies.ts`, `thread-stream.ts`, `threads.ts`, `ticket-work.ts` |
| `/api/todos` | 1 | T | `agent-todos.ts` |
| `/api/tools` | 8 | M | `tools-bundles.ts`, `tools.ts` |
| `/api/triggers` | 15 | T | `standing-policy-views.ts`, `trigger-intake.ts`, `trigger-lifecycle.ts`, `trigger-machine-access.ts`, `triggers.ts` |
| `/api/uploads` | 1 | T | `uploads.ts` |
| `/api/users` | 6 | M | `users.ts` |
| `/api/voice` | 14 | T | `voice-call-record.ts`, `voice-conversation.ts`, `voice-enrolment.ts`, `voice.ts` |
| `/api/web-search` | 1 | T | `web-search.ts` |
| `/api/workflow-installations` | 6 | T | `workflows/installations.ts` |
| `/api/workflow-runs` | 4 | T | `workflows/runs.ts` |
| `/api/workflow-step-runs` | 3 | T | `workflows/runs.ts` |
| `/api/workflows` | 7 | T | `workflows/installations.ts`, `workflows/templates.ts` |
| `/icon.png` | 1 | G | `auth-core.ts` |
| `/mcp` | 1 | T | `mcp-endpoint.ts` |
| `/mcp/auth/device` | 1 | M | `mcp-agent-auth.ts` |
| `/mcp/auth/token` | 1 | M | `mcp-agent-auth.ts` |

Constant/indirect registrations to check in the final Fastify route inventory include auth accounts/landing-team discovery and plugin-provided MCP/WebSocket entry points. They inherit the same default-to-team classification when they expose product content.
