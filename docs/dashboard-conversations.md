# Dashboard conversations

Each dashboard owns one shared public conversation. Public means readable and
contributable by everyone entitled to that dashboard inside the selected team.
The dashboard workspace is its home; its Designer action opens the same chat
on every visit. The normal chat feed, attributed messages, composer, attachments,
replies, read cursors and streaming transports provide the conversation.

## Ownership and provisioning

`Channel.dashboardId` is a nullable unique foreign key to `Dashboard` with
`ON DELETE CASCADE`. An integrated channel has ordinary `standard`/`public`
storage, no directory slug and one permanent container `Thread` addressed to
Dashboard Designer through `Thread.agentId` and a principal-less agent binding.
It is a shared context; `startedByUserId` is null and the thread metadata records
the owning dashboard id. Human turns address the agent structurally. They never
start another person's private Designer conversation.

`createDashboard` creates the dashboard, channel, thread, binding and first
participant in one transaction. Existing dashboards provision their conversation
on first use. `POST /api/dashboards/:id/conversation` is an idempotent authorized
door returning `{channelId, threadId, agentId}`. The dashboard row lock serializes
concurrent first visits and dashboard deletion. Each visitor gets an ordinary
`ChannelMember` for notification and participant state; this row grants no
independent right to read the conversation.

`GET /api/channels/:channelId` returns the ordinary full directory entry for an
entitled dashboard viewer. `defaultThreadId` names the Designer thread and
`viewerCanPost` is true. The caller then uses the existing thread/message,
attachment and streaming routes. General-thread resolution reuses the integrated
thread instead of creating a second conversation.

The workspace resolves its Designer from the conversation endpoint's `agentId`.
Integrated channel ids are deliberately absent from ordinary directory bindings;
they must not decide whether this workspace has its Agent, Triggers or tool controls.

## Live access and lifecycle

`resolveDashboardAccess` checks the selected team's ownership before the creator,
grant or organisation-manager arms. Lists and creation follow that same boundary.
`canReadDashboardConversation` reuses that resolver for channel/thread reads,
message attachments, scoped search, run controls and realtime subscription and
delivery checks. Bound organisations resolve current UOA membership and role;
delivery rechecks may use the existing linked subject assertion, never a durable
copy of the human's profile or membership. Grant revocation or project removal
takes effect on the next read, even while the visitor retains `ChannelMember`.

Integrated conversations are excluded from Channels lists, directory search,
global message search and generic agent conversation lists. They have their
own dashboard doorway. Generic channel editing, joining/leaving, membership and
agent-binding management, archiving/deletion and new conversation creation cannot
reshape them. Archiving a dashboard preserves its conversation and history.
`deleteDashboard`/`DELETE /api/dashboards/:id` require dashboard lifecycle authority,
end standing machine policies, remove schedules targeting its conversation and
delete the dashboard and its channel/thread/message chain atomically. A schedule
cannot survive with a nulled destination and later fire somewhere else.

## Scheduled work and source audiences

`GET /api/dashboards/:id/triggers` returns the existing redacted
`AgentTriggerRecord[]` for Dashboard Designer work targeting this dashboard's
channel. Dashboard view authority permits reading this shared list; authorizing,
changing and cancelling scheduled work follows the normal trigger/tool gates.
Webhook keys and launch identity assertions are absent from this projection.

Static material's complete access basis must cover the dashboard audience: every
scope must name its project, its organisation, its selected team, this exact integrated channel, or
another public project in the same selected team. That project's existing
visibility is the proof that every dashboard reader already has its audience;
foreign protected projects remain refused when containment cannot be proved.
One broad scope cannot declassify another private scope. An empty basis remains
refused. The same all-sources rule applies to presentations in conversations.
Widget locks are human decisions: shared deltas refuse agent lock/unlock
operations, including attempts to remove a lock before another edit.

## Source ownership and legacy remediation

Every data source belongs to one selected team through `DashboardDataSource.teamId`.
Creation, static import, registry discovery, probes, credentials, endpoint edits,
binding, notes and live/frozen projection use that owner before any role or
audience decision. Source names are unique within a team. An organisation
administrator standing in another team cannot discover, fetch or alter the
source. Static registry discovery additionally requires every immutable material
basis scope; dashboard projection requires every scope to cover that dashboard's
audience and the viewer to hold each source entitlement. A dashboard grant never
declassifies a protected source, even when it belongs to that dashboard's own
project. Public cross-project data is rechecked on every read: narrowing its
project withholds the whole report, including list titles and insights, as well
as live/frozen data, source notes and the shared conversation.

Retained dataset and original-material attachments are classified by their
actual source references before the generic attachment predicate's uploader
shortcut. They are source data, even when they have no message or knowledge-page
link; their uploader cannot fetch them from a different selected team. All blob
downloads and signed redirects pass through that same predicate. A view grant
admits retained bytes only when their source entitlement and complete audience
basis still hold.

Migration `20261002160000_dashboard_source_teams` derives ownership from actual
widget, presentation, version and frozen-snapshot references and material's
project/channel/team scopes. It assigns a team only when every ownership-bearing
reference resolves consistently to one team. Unreferenced, unresolved and mixed
team sources retain their configuration, encrypted credential reference,
materials, datasets and attachments, with a null owner and
`SOURCE_TEAM_UNRESOLVED`; their refresh mode becomes manual and scheduled claims
are disabled. No creator membership or default team is inferred, and no secret
is copied.

Resolving quarantined sources is an explicit operator data migration. Inventory
references and immutable basis inside the organisation, establish the intended
owning team and verify each surviving dashboard reference belongs to it. For an
unattached source, obtain that ownership decision directly. Assign `team_id` only
after that proof and check the destination team's name uniqueness; clear the
migration error only after revalidating its endpoint, authority and audience.
Restore a refresh interval only as a separate authorized scheduling decision.
For a mixed-team source, retain the original until its references have been
resolved; create separate authorized sources for the other teams and rebind their
dashboards through ordinary deltas. Re-enter credentials through the write-only
credential path rather than cloning references, and preserve frozen lineage and
retained bytes. Merely choosing one team must never make the other team's data
visible there.

## Verification

`api/test/dashboard-conversations-db.test.ts` exercises atomic creation,
concurrent lazy repair, one shared addressed thread, attributed human history,
hidden lists, generic lifecycle protections, direct view grants, revocation with
stale participant state, selected-team isolation for administrators, archive
preservation, and cascading deletion against Postgres. Dashboard delta tests
cover source-audience containment and human-only widget locks. Responsive
navigation and rendered chat flows are verified by the dashboard browser suite.
`api/test/dashboard-source-teams-db.test.ts` verifies same-name independence,
cross-team source/credential/probe refusal even for administrators, quarantined
source refusal, and complete static provenance containment.

The whole report and its permanent conversation retain the source restrictions
from every saved dashboard version, even after a widget or attribution is removed.
The first structural delta preserves an existing dashboard's pre-edit version if
one is absent. A source becoming private, crossing teams, or being archived hides
report titles, insights, history, and conversation until its original audience is
again provable. Editing the current grid cannot discard that historical floor.

A verified team-shared Browser session may supply immutable `team` provenance
for the selected owning team. Personal user scopes and private agent/session
scopes remain narrower and cannot feed the shared report. Every material scope
must fit; a team scope never overrides another private scope.

Dashboard transaction contexts rebind database membership predicates to the
transaction client while retaining the same selected team and external identity
authority. Conversation provisioning and delta reads therefore complete under
small connection pools without borrowing another connection while holding a
dashboard lock. The concurrency test admits eight visitors through two connections.

Personal Assistant presence placement also excludes dashboard-owned channels;
its principal-bearing binding exception applies to ordinary shared rooms only.
