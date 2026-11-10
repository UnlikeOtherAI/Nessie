# Global agents — the Designer agents' mechanics

The invariants live in [standards/global-agents.md](standards/global-agents.md),
and the map entry in `AGENTS.md` → "Global agents". This file holds the
mechanics beyond both: what the Designer agents' tools stand on, how a
capability catalogue is generated, how `agent_handoff` delivers a briefing, and
how a specialist's owning surface becomes a doorway to its one home DM rather
than a second implementation of that specialist.

Spec and full history:
[plans/2026-09-02-agent-designer-global-agent.md](plans/2026-09-02-agent-designer-global-agent.md).

## Dashboard Designer

`dashboard-designer` is a per-organisation, per-user-DM global agent. Its home
is reached from the Dashboards screen's **Ask Dashboard Designer** doorway,
which opens the ordinary system-agent conversation before navigating there; the
empty dashboard state offers the same doorway. The agent can create and change
dashboards, discover a JSON API source, probe its declared table shape, and
present a completed dashboard back into the conversation.

An API token never goes through ordinary chat. After the agent has created the
source, it posts a custom card whose secret destination is that source. Pressing
the card uses the same write-only `setSourceCredential` operation as the normal
source credential route. The resulting chat message holds only a dashboard id;
each viewer fetches the normal entitlement-checked dashboard route, so a
preview is not a grant. The compact preview is the real dashboard canvas under
a CSS scale transform — not an iframe or a third-party page — and selecting it
opens that same canvas in the standard full-screen dialog.

## Where a global agent can be, and what it can do there

A global agent is **bindable to ordinary channels**, like any other shared
agent. Projects have no separate mechanism: a project's reach *is* its
channels, so putting the Agent Designer in a project's channels is what "add it
to the project" means, and there is deliberately no project-level agent picker
to build. The decision is `docs/plans/2026-08-30-agent-scopes-personal-team-global.md`
open question 1, resolved as recommended there.

**The agent-side refusal is not `systemManaged`.**
`isChannelBindableAgent` (`@nessie/team-admin` `agent-record.ts`) refuses
exactly two agents, each for its own reason:

- the **Personal Assistant**, whose presence is a per-user
  `AgentBinding.principalUserId` row written by
  `POST /api/channels/:channelId/personal-assistant` under its own partial
  unique — a plain binding would be a second, principal-less presence for an
  agent every one of whose runs resolves an owner;
- an **external-agent product** (`executionMode = external_mcp`), which proxies
  every turn to a *per-user* product instance over a DM key its integration
  provisions. A shared room has no such user.

Everything else about the bind is unchanged: `getChannelIfMember`, the private
-agent refusal, `requireOwner` and `checkPolicy('agent', 'bind')` at both the
route and the `agent_bind_channel` PA tool, and — untouched — the **system
channel** refusal. No second agent joins any single-agent system DM, ever: that
surface's sole membership is what makes `effectiveUserId = poster`, the
orchestrator's single-candidate fast path and the private design transcript
safe. `unbindAgentFromChannel` was widened in the same stroke (it filtered
`systemManaged: false`), because removal must be at least as wide as placement
or a placed agent is permanent.

**Placement at run start admits two surfaces, and only one carries identity.**
`assertGlobalAgentRunPlacement` (`worker/src/run/execute/global-agent-placement.ts`):

1. its own home DM, decided by `isGlobalAgentHomeSurface` — the same predicate
   the delegation gate and the identity-tool gate ask, so placement and identity
   cannot disagree about what "its own home" means;
2. an ordinary channel it is genuinely bound to, verified against
   `context.boundAgentIds` (the destination's live `AgentBinding` set, loaded
   once with the run context) rather than the channel's kind, so a stale job
   into a channel it was unbound from still fails closed.

A system channel is never the second arm: reaching that test means the first arm
already said no, so any `systemChannelType` there is somebody else's
single-agent surface. An unknown blueprint slug — one a deploy withdrew — still
runs nowhere at all, bound or not.

**A shared channel is advice-only, and that is the point.** The
`personalAssistantOnly` identity-delegated arm
(`resolveIdentityDelegatedToolIds`) requires the agent's own home DM, so in a
shared channel the Designer has no `agent_create`, `agent_update`,
`agent_bind_channel` or the rest — the tools are *omitted* from its schema, not
offered and denied. `loadGlobalAgentCatalogueBlock` reads that same resolved
toolset and picks the `read_only` closing instruction, which tells it to work
the design out in the room and say where it gets built. `agent_handoff` is
withheld from any `systemSlug` agent (loop bound), so it hands over in words.
The admin draws the same line: the home DM's Agent section carries the
`SystemAgentBanner` saying the agent works there with the reader's
permissions, and a room it is merely placed in does not
(`docs/navigation/page-types-and-motion.md`).

**Nothing else in the run path keyed on "system agent" needed widening.**
Memory containment and scope resolution (`execute/memory.ts`), realtime scope
narrowing (`execute/scopes.ts`), reply attribution (`execute/completion.ts`) and
the orchestrator's `isSingleAgentSystemDm` fast path are all keyed on the
*surface* — `systemChannelType` and the home `dmKey`, through
`runDelegatesToRequestingPerson` / `isDelegatedSystemDmChannelType` — never on
`systemManaged`. In an ordinary channel every one of them therefore already
gives a global agent ordinary shared-agent treatment, and engagement there is
the ordinary model-judged decision.

**The stored row stopped claiming `dm_only`.** `surfacePolicy` is the
storage-level statement "this agent lives only in a per-user private DM", so
`ensureGlobalAgent` now writes `shared`; migration
`20260902230000_global_agents_bindable_to_channels` sanctions that fifth tuple
in `agents_system_managed_invariants_chk` and re-states existing rows.
`delegationMode` stays `act_as_requesting_user` and is unchanged in meaning —
*where* that delegation is exercised was always the surface predicate's call.
The admin reads `surfacePolicy` as exactly this question:
`useChannelPlaceableAgents` merges the system tier into the channel pickers and
drops `dm_only` rows, so one sentence serves both sides.

**The admin surfaces.** `GET /api/agents` omits every `systemManaged` row, so
the members popup, the channel roster and the @mention typeahead were all
structurally blind to a global agent — the address-book defect again.
`ChannelsPage` reads `useChannelPlaceableAgents()` instead of `useAgents()`
(the `?scope=all` query the identity directory already holds, so no extra
request), which fixes the picker, the roster and the typeahead together. The
`AvailableAgentRow` / `CurrentAgentRow` clone button is hidden for a global
agent — `cloneAgent` refuses a `systemManaged` source, and a button whose only
outcome is a 404 is worse than none — and a `global` pill names the tier.
Server-side, `message-create.ts`'s pending-invite candidate query dropped its
`systemManaged: false` filter (keeping `agentKind: 'shared'`, which excludes the
PA, and adding an `external_mcp` exclusion), so @mentioning the Designer in a
channel offers the same Invite & reply chip every other agent gets. Portraits
need nothing: `AgentAvatar` already resolves through `AgentIdentityProvider`,
which runs at `scope: 'all'`.

## The model a global agent runs on

Each blueprint declares a tier of the organisation's models (`modelTier`), and
its agent row stores that tier with no provider or model, so it runs on
whatever the installation's plan assigns the tier under each team's residency.
The Agent Designer, Dashboard Designer, Delivery Manager and Project Manager
are Medium, the CFO is High and the Wireframe Designer is Low. A person may
choose a private tier, or a model of their own, for their copy (model
funding). The page sidebar's Designer answers on the deployment's configured
chat model.

## The Designer's toolset

The toolset is the blueprint's `identityToolIds`: the five Personal Assistant
provisioning verbs, the three team-structure verbs below, the three executor
verbs (`executor_list`, `executor_inspect`, `executor_agent_grant_prepare` —
see "The executors an agent can be given"), plus
`agent_read`, `agent_update`, `agent_tool_catalog`, `agent_avatar_generate` and
`agent_avatar_update` — `personalAssistantOnly` builtins whose handlers live in
`worker/src/run/pa-tools/agent-config.ts` over shared
`@nessie/team-admin` functions.

The set is derived, not listed (`DESIGNER_ACT_AS_USER_TOOL_IDS`): every
`personalAssistantOnly` builtin that is not an explicit grant. It therefore
also holds the project-operator verbs that are not explicit grants — the
workflow writes, `ticket_board_column_create`/`_update` and `kb_space_create`
among them — on its own arm, in its own home DM. The Designer never holds the
`project_operator` grant itself; it gives it to agents such as a CTO with
`agent_tool_access_set`
([personal-assistant-tools.md](standards/personal-assistant-tools.md) → "The
project-operator capability").

Six of them additionally carry **`identityDelegatedOnly`**: `agent_create`,
`agent_read`, `agent_update`, `agent_tool_catalog`, `agent_avatar_generate` and
`agent_avatar_update`.
That flag removes the PA's own arm from the `personalAssistantOnly` gate, so
creating and redesigning an agent is the Designer's work alone and the PA hands
the conversation over with `agent_handoff` instead. The tools are not deleted —
the Designer needs them — and they are *omitted* from the PA's schema array
rather than offered and then denied.

- `readAgentRecordForActor` applies exactly the list entitlement
  (`buildAgentEntitlementWhere`, factored out of `listAgentsForUser` so the list
  and the detail read cannot disagree) and answers a `systemManaged` target with
  a **config-only** projection.
- `updateAgentRecord` / `updateAgentAvatar` moved to `agent-update.ts` in
  `@nessie/team-admin` because the worker cannot import
  `api/src/services/*`, so chat inherits the one `canEditAgent` the PUT route
  uses rather than a second copy of it.
- `loadAgentToolCatalog` is a **member-safe** projection (`GET /api/mcp/tools`
  stays organisation-owner-only), assembled field-by-field from a narrow
  selection so no credential, endpoint or grant state can travel in it. It
  names what it cannot grant, with the reason: `explicit_grant`,
  `personal_assistant_only`, or `built_in_specialist_only`.
- `generateAvatarForNewAgent` serves both `POST /api/agents` and
  `agent_create`, and never throws — a failed generation leaves the agent
  faceless rather than failing the creation. It is never *silent* though:
  `agent_create`'s tool output states whether a portrait was drawn and, when it
  was not, why (`portrait: none (reason: "…")`), because the failure a person
  actually met was a blank tile nobody mentioned. The reason is data; the rule
  that the Designer quotes it word for word lives in its prompt, not in the
  tool output, where it was once relayed to the person as it stood. The prompt writer runs at `reasoningEffort: 'low'` with
  2 000 output tokens: at 500 a reasoning model spent the whole allowance
  thinking and answered nothing. An empty answer therefore names the
  provider's finish reason (`ModelClient.chatResult`), so "the model returned
  no text (finish reason: length)" is told apart from a refusal or a filter.
- `agent_avatar_generate` draws a replacement, mirroring
  `POST /api/agents/:agentId/avatar/generate` (accessibility read, then
  `assertAgentEditAuthority`, then the billed call) followed by the confirming
  `PATCH …/avatar` — both halves, because a conversation has no preview to
  accept. A built-in agent is therefore `Agent not found` here rather than
  `agent_avatar_update`'s "managed by Nessie itself": each mirrors its own
  route, and agreeing with a sibling tool's wording is not the rule.

### The portrait style a person keeps

`agentAvatar.style` is a `ScopedSetting`
([scoped-settings](standards/scoped-settings.md)), not a memory: a look stated
once in a design conversation has to be readable deterministically by the next
generation, which semantic recall cannot promise. `resolveAgentAvatarStyle` /
`writeAgentAvatarStyle` (`@nessie/team-admin`) are the one pair both processes
use, so `POST /api/agents`, the avatar dialog's regenerate, `agent_create` and
`agent_avatar_generate` all draw in the same look. An organisation may set a
house style and lock it; the personal write then refuses exactly as
`PUT /api/settings` does, including the **team** lock the shared writer cannot
see on a personal write (a person may be in several teams, so the caller that
knows which team is in play makes that check).

A lock decides the *picture*, not merely whether the preference may be stored:
`styleForGeneration` is the one rule, and enforcing the lock on the write alone
would draw the billed portrait in the style asked for and then refuse to
remember it — the house style pinned in name only, with the two faces
disagreeing, because the form path resolves the style server-side and cannot be
told otherwise.

The style reaches the image model as *descriptive data* — a field of the user
message's JSON, never a line of the prompt writer's system rules — for the same
reason the dialog's free-text box always has: they are the person's words about
a picture, not instructions to the run reading them. For the same reason the
catalogue block states only **that** a style exists, never its words: that block
is assembled into the Designer's system prompt, and an organisation-level style
would put one person's free text in instruction position inside every member's
run. `style` is durable and remembered; `instructions` describe one portrait and
are forgotten.

## The executors an agent can be given

The Designer could not see a paired executor at all. Asked to show the ones it
could assign to an agent, it answered that it could only see agents — truthfully
for what it held: the generated catalogue had sections for parameters, tools,
models, cloud-browser setup and the proposal card and none for executors, and
the blueprint listed no `executor_*` id.

Three ids are now in `identityToolIds` (and `toolPolicy`): `executor_list`,
`executor_inspect` and `executor_agent_grant_prepare`. None of them carries
`identityDelegatedOnly` — that flag *removes* the Personal Assistant's arm, and
the PA keeps its executor tools.

**An executor grant to an agent is whole-suite, never a per-operation pick by
an agent.** `executor_agent_grant_prepare` prepares one
`{ kind: 'agent_executor_grant', agentId, state }` change covering every
operation key the executor's **active** capability revision names, intersected
with `IMPLEMENTED_EXECUTOR_OPERATION_KEYS` and minus `workspace.promote` —
whose daemon path is real but which stays out of every model-facing toolset
because only a person may issue a reviewed promotion. The set is *derived when
the change is applied* (`resolveExecutorWholeSuiteOperationKeys`), not stored,
so a prepared change cannot name an operation the reviewed revision does not
offer; the executor's `authorizationRevision` fence refuses one prepared before
a review anyway. `executorWholeSuiteOperationKeys` (`@nessie/schemas`) is the
one derivation, and the confirmation dialog enumerates from it.

"Active" here means the **latest** revision, and only when its `reviewStatus`
is `active` — `latestActiveCapabilityRevision`, the same definition the binding
and command paths enforce. A superseded revision keeps its `active` row, so
reading "the highest-numbered active revision" would grant against a policy the
daemon no longer honours and name it as live on the confirmation screen.

Denying is deliberately not the mirror of allowing: it clears **every** grant
row the agent holds on that executor. A revision that narrowed since the grant
leaves rows for keys it no longer offers, and revoking only the live set would
leave those at `allowed` — inert while the narrow revision stands, live again
the day a later revision re-adds the key. That is why the no-live-policy
refusal applies to allow alone. Either way the whole suite costs **one**
authorization bump rather than one per key.

The per-operation kind (`agent_operation_grant`) and its tool
(`executor_agent_access_prepare`) are untouched: a person picking one
capability on the Computers page is still a thing to do. What no agent can do
is issue that pick — one confirmation per operation key is how "let the
researcher use my Mac" became a dozen reviews.

Confirming either kind updates **both halves**, policy half first so a failure
is fail-closed: an agent needs the exact executor-operation grant *and* the
matching logical executor tool policy, so `POST
/api/executor-access-changes/:id/confirm` walks the derived key set through
`setAgentToolPolicyForRegistryEntry` before `confirmExecutorAccessChange`
applies the resource grants.

The person's surface is the Agents tab of a computer's page
(`/admin/computers/:id?tab=agents`), which assigns or removes an agent
directly ([executor sharing](standards/executor-sharing.md)); a change prepared
in chat opens a confirmation (`ExecutorGrantedSuite`) that names the agent and
lists every operation it is about to be able to run. The stored change is
`{"kind":"agent_executor_grant","agentId":"…","state":"allowed"}` — a bare kind
string and a uuid — so this is the one kind whose JSON tells a person nothing.

**Confirming from chat.** A change the Designer (or the Personal Assistant)
prepares is confirmed from a card it posts in the person's own DM, not from a
link. The link carried the confirmation token in its fragment; the secret
scanner redacted the token from the tool output, so the review it opened could
not confirm and the person had to redo the grant on the machine's Agents tab.
The card stores only the change's id and answers only its preparer; every
press of Review mints a fresh token for that person and opens the same
confirmation dialog in place, where an allow still asks for their password.
The card stays open while the change is pending — closing the review early,
reloading or switching device only means pressing again — and closes when the
change is confirmed, rejected or expires. A workspace promotion prepared in
chat is confirmed through the same card. The mechanics are in
[agent cards](standards/agent-cards.md) → "An executor review card holds an
id".

**Standing machine access is one card, never five.** For a ticket trigger the
person set up, `executor_standing_policy_prepare` prepares ONE composite change
over one or two of their machines — each machine's agent assignment,
whole-suite grant and tool enablement, and the policy itself — and posts it as
one plain-words card in their own DM. The catalogue says for every executor
whether ticket work can run there (`pairedByYou` and `codingSessionsReviewed`,
"ticket work: yes / not yet / no"), so the Designer offers only machines that
qualify and says why the others do not. The rules are in
[ticket work: standing machine access](standards/ticket-work-machine-access.md).

### What the catalogue states, and what it withholds

`GlobalAgentCatalogueFacts.executors` has the model catalogue's three states
for the model catalogue's reason: `null` is "could not be read just now" and is
said out loud, `[]` is "this deployment has none you can reach, pairing happens
on the Computers page", and an array is the live list.
`listExecutorCatalogueFacts` (`@nessie/executor-manage`) builds it on
`listVisibleExecutors` plus `getExecutorAccessView` per executor — **the same
entitlement-scoped reads the Computers page and `executor_inspect` make, and no
wider**. "All executors" means all the requesting person is entitled to see:
organization scope, project scope they belong to or manage, private scope they
are assigned.

Per executor it states the label, the `executorId`, the scope kind and its
project, the status and status detail, last seen, the profiles, the operation
keys the active revision offers, and the last-observed local MCP report. That
report keeps the executor standard's absent-is-not-empty rule through one
shared renderer, `formatExecutorLocalMcp`, which the Personal Assistant's
`formatLocalMcp` now re-exports rather than duplicating.

The reviewed policy and the local MCP report are an **administrator's** read:
`executor_inspect` withholds both from somebody who may merely use a machine,
and so does this block. Somebody without that standing is told the detail is
*unreadable with their access* — never that the daemon has never reported,
which is a fact about that machine nobody established.

Both faces supply it best-effort with `.catch(() => null)`:
`worker/src/run/execute/global-agent-catalogue.ts` in its existing
`Promise.all`, and `api/src/services/designer.ts` beside
`loadAgentToolCatalog`. The sidebar face is the load-bearing one — it can call
no tools, so the block is the only way it ever learns an executor exists.

## Standing up a place to work: project → team → channel

A channel hangs off a team and a team off a project, so "give this agent its own
channel" can need all three. Three builtins cover it, all
`personalAssistantOnly` (**not** `identityDelegatedOnly`): provisioning a
container is the same tier as `channel_create`, so the Personal Assistant
reaches them too — `identityDelegatedOnly` stays the narrow marker for the
*design* verbs.

| Tool | Mirrors | Authorization |
| --- | --- | --- |
| `project_list` | `GET /api/projects` (+ `GET /api/teams` for the teams inside) | any active member; owners see every project, everybody else the ones they are a `ProjectMember` of |
| `project_create` | `POST /api/projects` | **organisation owner** (`requireOwner`) |
| `team_create` | `POST /api/teams` | **organisation owner** (`requireOwner`) |

The two writes are owner actions, so they stay **visible** to non-owners and
refuse in words naming who can do it — the `connector_*` precedent, never "I
have no such capability". Role comes from the live `OrganizationMember` row at
call time (`resolveActingMember`), never the run's enqueue-time snapshot.
`project_list` exists for the same reason `agent_list` does: a tool that takes
an id ships with the read that resolves it, and a person hands the Designer
*names*.

There is deliberately **no** project-shaped shortcut inside
`createChannelForUser`. The Designer chains the three calls exactly as a person
chains the three clicks, so `loadChannelTeamProject`'s organisation/hierarchy
check stays the one path a channel is attached through, and creating a team is
an owner's visible act rather than a hidden side effect of asking for a channel.
`project_create`'s own output says so, so the model does not have to infer it.

Shared implementations live in `@nessie/team-admin`
`project-structure.ts` — `createProjectForUser`, `createTeamForUser`,
`listProjectsForUser`, `listTeamsForOrganization`, `listAccessibleProjectIds`,
`isProjectAccessibleToUser`, and the `defaultColumnCreateData` board seeding
that moved out of `api/src/services/board.ts`. The routes call them and
`api/src/lib/request-helpers.ts` wraps the two predicates, so the page and the
tool cannot answer differently. Audit events stay in the routes, which is where
`emitAuditEvent` and the request's `actorContext` live; the tools' own record is
the run's `ToolCall` and the rows themselves.

## Project tickets from the Personal Assistant

`ticket_list`, `ticket_read`, `ticket_board_read`, `ticket_create`,
`ticket_update`, `ticket_assign`, `ticket_move`, `ticket_transition`,
`ticket_iteration_set`, and `ticket_archive_done` are
`personalAssistantOnly`. They mirror the project-board routes through the
shared `@nessie/team-admin` task operations, so a ticket changed in chat has
the same validation, lifecycle event, assignment attention, and board placement
as one changed by clicking.

`ticket_checklist_read` (Checklist), `ticket_checklist_apply` (Checklist — Create),
and `ticket_checklist_step_update` (Checklist — Edit) use the same project gate.
A checklist belongs to its ticket: creation takes a title and ordered steps,
and editing renames, adds, relabels, reorders, checks or removes steps. Stable
step keys preserve completion and results through those edits. Private agent
to-dos and templates remain independent and are never read to create a ticket
checklist. Existing explicit Checklist grants remain valid; ticket read grants
include its read and ticket mutation grants include its writes, through the
shared `ticketChecklistPolicyValue` predicate. A write refuses material from
any source the ticket's project audience does not imply. `result: null` clears
a recorded result; omitted fields preserve it. Unattended ticket work uses its
agent actor and the same project binding and disclosure gates.

`ticket_labels_read`, `ticket_label_create`, `ticket_comment_list`,
`ticket_comment_add`, `ticket_comment_update`, `ticket_comment_delete`,
`ticket_attachment_list`, `ticket_attachment_add` and
`ticket_attachment_remove` are `personalAssistantOnly` too, and
`ticket_create`/`ticket_update` take `labelIds` (the whole set, ids from
`ticket_labels_read`). Each calls the `@nessie/team-admin` function the
comment, attachment and label routes call, and comments reach a mirrored
ticket's provider through the same `createTaskCommentWriteBackFromSource`
collaborator. A file reaches a ticket by `attachment_upload` then
`ticket_attachment_add`; an image is shown inline as
`![alt](/api/attachments/<attachmentId>)`. Label rename, recolour and delete
stay on the project's settings page. The invariants are in
[ticket activity](standards/ticket-activity.md).

A shared agent in a project channel gets the peer subset
(`PEER_PROJECT_TOOL_IDS` in `worker/src/run/execute/run-setup.ts`) only as
each tool is explicitly granted: of the ticket tools above, `ticket_list`,
`ticket_read`, `ticket_board_read`, `ticket_board_create`, `ticket_create`,
`ticket_update`, `ticket_assign`, `ticket_move`, `ticket_transition`, the
three checklist tools, `ticket_labels_read`, `ticket_label_create`,
`ticket_comment_list`, `ticket_comment_add`, `ticket_attachment_list` and
`ticket_attachment_add`. Editing or deleting a comment and removing a file
are not lent. A Personal Assistant writes a comment as its person; a shared
agent writes it as itself, so only that agent can later change it.

Every ticket tool is project-scoped. It resolves the acting user's live project
membership before it reads or writes; projectless and merely assigned tickets
are deliberately outside this surface because they have no project disclosure
scope. `ticket_list` resolves ticket IDs, and `ticket_board_read` resolves
column IDs before `ticket_move`; neither model nor caller guesses UUIDs. Ticket
and board reads add that project to the consumed-source basis for non-owners.
Owners read every project through their organisation role, so their own PA does
not acquire an unsatisfied membership-only basis.

There is no hard-delete ticket API. `ticket_transition` to `cancelled` is the
reversible board action, and a cancelled ticket can transition to `inbox` to
restore it. `ticket_archive_done` always takes an explicit project ID and can
archive only that project's completed work; it cannot silently archive another
project's board.

**What a created container contains is one person.** A project, a team and a
channel created this way get exactly one membership row — the requester, as
owner. And a `channel_create` call that names no `visibility` inside a global
agent's home DM (`systemChannelType === 'system_agent'`) lands **private**, not
public: an omitted argument must not publish a room to the whole organisation.
That default is structural — the destination's channel type — and the Personal
Assistant's own `public` default is untouched. The blueprint prompt carries the
rest: confirm a consequential creation as a plain question, say who will be able
to see it, then do the whole thing without re-asking at every step.

## Every path that starts a run in the home DM stamps the member

Admission to those tools is `resolveIdentityDelegatedToolIds`
(`worker/src/run/delegated-identity.ts`), and it requires three structural
facts: an interactive turn, a `user` actor, and
`actionContext.effectiveUserId === actor.actorId`. The third is the one that
gets lost. A single-member delegated system DM — the Personal Assistant's, and
a DM-homed global agent's home — is the only surface where stamping
`effectiveUserId = the poster` is true, and it is true there because the DM
holds exactly one member.

**So every path that starts a run in one of those DMs must stamp it, or the run
silently loses its identity tools.** Nothing throws when it does not: the gate
returns the empty set, the tools are absent from the model's function set, the
capability catalogue renders its `read_only` variant, and the agent truthfully
reports that it cannot create anything. That is exactly what shipped — the
stamp lived inline in `thread-message-create.ts` and was absent from
`POST /api/agent-cards/:cardId/respond`, so a *typed* message worked and a card
press did not, in an agent whose whole interaction style is card-driven.

The rule now lives in two places, in descending order of strength:

- **One chokepoint for the human-turn wake path.** `enqueueOrchestrateDecide`
  (`packages/db/src/queue.ts`, shared with the worker, whose `send_message`
  tool wakes the same `orchestrate.decide` topic; re-exported from
  `api/src/queue/pgqueue.ts` for existing API import paths) resolves the
  destination channel itself and
  applies `withDelegatedSystemDmIdentity` (`@nessie/schemas`). A typed message,
  a card press and an invited agent's mention replay all go through it, and so
  does a fourth wake path whose author has never read this section. The
  predicate `isDelegatedSystemDmChannelType` now has one definition, in the same
  module — it previously existed twice, on each side of the process boundary,
  each copy carrying a comment saying the other must not drift.
- **An enumerated list for the run-level enqueues.** `enqueueRunExecution` has
  no equivalent chokepoint: its callers build actor contexts from six different
  provenances, and a blanket stamp there would be a guess about whose identity
  is in play. `api/test/delegated-system-dm-enqueue-sites.test.ts` therefore
  classifies each call site as `stamps`, `inherits` or `unattended`, and fails
  until a new one records a verdict. Resume (both the card and approval paths,
  through `run-resume-core.ts`), continue, restart and the executor launch
  stamp; `deliverGlobalAgentBrief` re-asserts it for both of its callers.

A resumed run is the case worth naming: a `wait: true` card parks its run in
`waiting_input` and the press resumes it from the *parked* run's enqueue-time
actor context, so an unstamped original stayed unstamped through the resume.

## The capability catalogue is generated, never written

`buildGlobalAgentCatalogueBlock` (`@nessie/team-admin`) renders parameters
from the contracts that validate them, tools from `BUILTIN_TOOL_DEFINITIONS`
plus the organisation's live registry rows, and models from the same two
sources the model picker reads. Hand-written parameter or tool prose is
forbidden: a new tool is in the Designer's knowledge the deploy it ships.

**Models are the picker's list, both halves of it.** The home-DM face reads
`listAgentModelOptionsForUser` — the deployment's Ledger catalogue minus the
pairs the organisation or team switched off, plus the plans the person linked
under Your settings › Connected accounts › AI plans — exactly as `GET /api/agents/models`
does; it used to read `listLedgerAgentModels` alone, which is how a person
who had just linked Kimi was told no such connector existed. The section
(`global-agent-model-catalogue.ts`) keeps the two apart: the deployment list
is shortlisted to twenty, the person's own plans are listed in full in their
own group with both fields named (`provider subscription/kimi, model
kimi-for-coding` — the `provider/model` shorthand would read as three
segments), the id that tells two accounts at one provider apart is printed
only when there are two, and a Ledger failure with the plans still readable
is said as exactly that (`ledgerCatalogueUnavailable`) rather than as a
deployment with no models. The plans are read only for the face that acts
as the person: a shared room's Designer advises everyone and holds no write
verb. The page sidebar receives the browser's own picker list, plans
included. `agent_create` takes `modelSubscriptionId` beside the pair, as
`agent_update` already did. Pinned by
`packages/team-admin/test/global-agent-catalogue.test.ts` and
`worker/test/db/designer-model-catalogue.test.ts`.

`executors` follows `models`' three-state discipline exactly, and its own
section lives in `global-agent-executor-catalogue.ts` because the main file was
already at the size where a sixth subject would push it past the cap; the
model section and the proposal card moved out for the same reason.

Its `writeSurface` decides the one closing instruction, because the two faces
genuinely differ — `agent_tools` for a run holding the write verbs,
`designer_form` for the sidebar (which must never claim an agent was created,
since the form is unsaved), `read_only` otherwise.

The worker half (`worker/src/run/execute/global-agent-catalogue.ts`) resolves
the blueprint from the run's agent and reads this organisation's catalogues; it
is injected at one `run-job.ts` call site as its own `system` message after the
cache-stable anchor.

## `agent_handoff`

`worker/src/run/pa-tools/agent-handoff.ts` is default-on for every agent,
`{ target: <slug>, brief }`, registry slugs only. The requester is the actor,
never `effectiveUserId`, on an `interactive` run with a live membership re-read;
the loop bound is structural in `authorizeToolCall` (the tool is omitted from
any `systemSlug` agent and from subtask children); `AgentHandoffRequest`
converges repeats under an advisory lock (10-minute cooldown, 60-minute expiry).

Its basis is `computeReplyBasis` then `subtractImpliedScopes` against the
requester's live disclosure viewer, and `run-job.ts` feeds the trigger message's
basis into the run's sink — `loadConversation` excludes `system` rows, so a
hidden brief's restriction would otherwise leave through an empty-basis reply.
The origin doorway renders as `AgentHandoffDoorway`.

## One delivery, two callers

`deliverGlobalAgentBrief` (`@nessie/team-admin`) is the only way a briefing
reaches a global agent's home DM, and every property that makes it safe is a
property of the delivery: a hidden `system` message (never a `role: 'user'` row
written under the person's id, the integration-handoff mistake),
`claimThreadRunOrPend` so a busy DM pends instead of double-running the agent,
the brief's own action purpose `global_agent.brief` so that pended brief later
drains alone as its own run (batched, it would be lost behind the person's next
message: only a batch's latest row drives the run, and a hidden `system` row is
never history), `replyPlacement: 'channel'` because a reply threaded under an
invisible root would never appear, and an idempotency key on the enqueue. It takes the two
queue functions as parameters, exactly as `startAgentTodoRun` does: this package
is loaded from its build output by processes that resolve `@nessie/db`
differently.

Callers keep only what is theirs — the metadata shape, the disclosure basis, the
cooldown row and the doorway message.

## The sidebar is the same agent

`POST /api/designer/chat` keeps its own transport (in-process SSE, form-filling
`set_*` / `toggle_tool` calls, ephemeral): it drives the open form
control-by-control, which the DM cannot. What no longer differs is the
definition. `buildDesignerSystemPrompt` renders
`AGENT_DESIGNER_BLUEPRINT.buildSystemPrompt` plus the shared catalogue block,
and the hand-written "expert AI agent designer" persona that used to live there
is gone.

- The service reads `loadAgentToolCatalog` itself. `availableTools` was removed
  from `DesignerChatBodySchema`: the browser must not be the source of what this
  team has, and while it was, the two faces could enumerate different
  tools.
- `web_search` is the Ledger Serper route — `runWebSearch`, moved into
  `@nessie/runtime` so both processes call one implementation, with
  `LEDGER_PROXY_TOKEN` and signed identity headers. The DuckDuckGo HTML scrape
  it replaced predated and violated the Ledger-only rule. A deployment without
  Ledger says so in the prompt and returns no results; there is no fallback.
- The panel renders the Designer's own name and portrait, resolved from
  `AgentRecord.systemSlug` (read-only and server-written) through the identity
  directory — never by matching a display name.
- **Continue in chat** (`POST /api/designer/continue-in-chat`) hands the open
  draft to the person's own Designer DM through `deliverGlobalAgentBrief`, so it
  is the same hidden server-authored briefing a handoff writes.
- New agent (`/admin/agents/new`) presents this same assistant and the agent
  page's own fields as the **Create** and **Configure** modes (`?mode=`).
  Create is the default, prompt-first route; Configure exposes every setting.
  Both stay mounted over one typed draft, so switching modes never discards the
  conversation or produces a second creation path, and **Create agent** lands
  on the new agent's page. An existing agent's page has no creation-method
  decision to make: the assistant is docked beside every tab for whoever
  manages the agent, and shows the tab whose control it is about to change.

## The agent page: the ordinary one, with nothing to change

A global agent renders **the same** agent page every other agent renders
(`components/features/agents/page/AgentPage.tsx`), its fields in `readOnly`
mode: About (role, model, what it may use, its state from the record), then
Instructions (instructions and manner), Access (tools and apps) and Settings
(name, role, visibility, model and limits) — every input, select, combobox and
switch `disabled`, no Save bar rendered at all (there is nothing to save), and
no Design Assistant dock (it exists to fill in a form this reader cannot
submit). A "Provided by Nessie" note (`BuiltInAgentNote`) leads each tab and
stands in the header where another agent names who manages it: the agent ships
with Nessie and changes only when the deployment is updated. Nobody is offered
a copy, because the clone route refuses a built-in agent.

This replaced a bespoke `SystemAgentConfigPanel` card, deleted 2026-09-02: it was
a second implementation of a view that already existed, re-rendering name, role,
model, effort, limits, prompt and tools in its own layout — the defect Rule zero
#4 names. With it went `GET /api/agents/:agentId/config` and
`readAgentConfigView`, its only consumers. `agent_read` (the Designer's own tool)
still answers configuration for a `systemManaged` agent through
`readAgentRecordForActor`, and `agent_tool_catalog` still describes the reserved
blueprint tools; the admin needs neither, because `GET /api/agents?scope=all`
already returns the whole record — prompt, policy, model, effort, limits — for a
system agent, and the agent page seeds the form from it.

**Which tabs a global agent has is structural, stated once** in
`agent-page-tabs.ts` (`agentPageTabs`): About, Instructions, Access and
Settings, and nothing else. `isAgentAccessibleToActor` is deliberately
untouched, so status, activity, helpers, messages, to-dos, documents, the
mailbox, schedules and the cloud browser all 404 on a system agent — a global
agent's activity spans every member's private DM and must stay closed, and a
schedule may never target one. Schedule and Activity are not rendered; inside
the four tabs, where it works, its documents, checklists, cloud browser, email
address, to-dos and ownership are left out; and their reads are not issued.
Access's Tools and apps is `AgentAvailableTools`, which already resolves to its
read-only `ToolPicker` for an agent the viewer cannot edit — the same
catalogue, the same search, the switches disabled.

## Addressable, not bound — the Direct messages address book

The Direct-messages list shows *conversations*: a row appears once its channel
carries a message. Its `+` opens one address book with people and agents side by
side. It includes addressable system agents such as the Agent Designer and
Personal Assistant. Choosing one starts a conversation; agent creation has its
own doorway.

The recipient search matches names and people's email addresses, but its field
does not request browser email autofill: that native menu would cover the
address book while choosing a person or agent.

A DM-homed system agent is never *bound* into a new conversation:
`bindAgentToChannel` refuses every `systemManaged` agent and every system
channel, and a system DM holds exactly one member by database constraint. It
already owns one home DM per person, so addressing it **resolves** to that
channel.

- **One predicate, both sides.** `isDmAddressableSystemAgent`
  (`@nessie/team-admin`) is true for the Personal Assistant and for any
  global agent whose blueprint homes it `per_user_dm`. `mapAgentRecord` emits
  it — or a top-level private agent, which resolves to its owner's home the
  same way (`isDmAddressableAgent`; see
  [agent ownership](standards/agent-ownership.md)) — as
  `AgentRecord.dmAddressable`, present only when true, and the picker
  (`admin/src/lib/channel-compose-recipients.ts`) offers exactly the rows
  carrying it, so no client hand-names a slug and the picker cannot offer an
  option the route would refuse. It reads `GET /api/agents?scope=all`: the
  default list excludes every `systemManaged` row, which is why no global agent
  and no Personal Assistant could ever appear in that address book.
- **The server branch is structural and member-level.**
  `POST /api/channels/conversations` calls `resolveHomeAgentConversation`,
  whose first half is `resolveSystemAgentConversation`,
  which ensures the home through the one provisioning path each agent already
  owns (`openGlobalAgentHome` → `ensureGlobalAgentBootstrap`, or
  `ensurePersonalAssistantBootstrap` — never a second provisioner) and returns
  that channel with its `defaultThreadId`. No owner gate: that gate exists
  because binding an arbitrary agent into a new conversation is *placement*, and
  opening your own pre-provisioned home DM is not placement at all. It stands
  unchanged for every other agent recipient, which still reaches
  `requireOrgAdmin` + `findOrCreatePrivateConversationChannel`.
- **Combining one with anybody else is refused in words**
  (`SYSTEM_AGENT_CONVERSATION_EXCLUSIVE`), never half-honoured: there is no
  shape of channel that could hold it.
