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
scope must name its project, its organisation, or this exact integrated channel.
One broad scope cannot declassify another private scope. An empty basis remains
refused. The same all-sources rule applies to presentations in conversations.
Widget locks are human decisions: shared deltas refuse agent lock/unlock
operations, including attempts to remove a lock before another edit.

## Verification

`api/test/dashboard-conversations-db.test.ts` exercises atomic creation,
concurrent lazy repair, one shared addressed thread, attributed human history,
hidden lists, generic lifecycle protections, direct view grants, revocation with
stale participant state, selected-team isolation for administrators, archive
preservation, and cascading deletion against Postgres. Dashboard delta tests
cover source-audience containment and human-only widget locks. Responsive
navigation and rendered chat flows are verified by the dashboard browser suite.
