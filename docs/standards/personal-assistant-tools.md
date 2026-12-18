# Personal-assistant tools and route mirroring

When a member uses **Add my assistant**, the channel placement retains the
owner's verified authority reference. The owner's interactive PA home can
place the assistant through `pa_join_channel` under the same checks. A
different room member can then ask that presence to answer. The message
identifies the requester and the binding identifies the owner. Both must
still be authorized in the selected team and room. Removing the presence
ends work tied to that placement, including queued work.

A prior placement without owner proof needs an explicit owner placement
before it can answer someone else. A room answer uses shared conversation
content. Private owner reads, including `kb_page_read`, remain withheld by
the shared PA tool policy. See the [paired verification](../testing/agent-permissions/ordinary-chat-evaluation.md#owner-placed-shared-pa).

Person-requested Clients catalogue/typed records/fields, outreach/templates,
personal watches and advanced machine-only profile operations share the
[internal management admission](outreach.md#internal-management-tools) and
[CRM product adapters](clients-crm-records.md#agent-and-public-mcp-adapters).
Their exact PA-home or explicitly granted bound-project source is re-read
before the canonical API application service runs. Native tools alone do not
configure typed field presentation.

Authoritative standard, moved verbatim out of [`AGENTS.md`](../../AGENTS.md)
so it is read when the work touches this area rather than loaded into every
session. `AGENTS.md` carries the one-line invariant and points here; **this
file is the rule**.

- **App connection offers belong to all agents.** `app_search` and the live-turn
  `app_connect_request` use the Apps catalogue; a card grants nothing. Its
  authenticated presses reuse connection services and recheck the intended
  person's access. `app_search` returns connected, Nessie-made or reviewed and
  organisation-owned apps, and unreviewed ones only after the low-cost helper
  confirms the service's own maker publishes them (failing closed). A
  `web_fetch` answering 401, 403 or 404 on a live turn points the agent at the
  card. Rejected credentials also produce server-authored recovery
  cards for ordinary agents and their saved routines. See
  [the Apps standard](app-store.md).
- **A verb's arguments are one input schema, parsed by every door that takes
  them.** `ticket_create` is the first: `CreateTicketInputSchema` in
  `@nessie/schemas` (`task-create.ts`) is what `POST /api/v1/tasks`, the builtin's
  handler and `nessie_task_create` parse; the builtin's `parameters` and the
  MCP tool's input schema are generated from it (`createTicketFieldsFor`) with
  each door's own words, and `createProjectTask` takes the schema's output as
  its arguments. A door may differ only where `CREATE_TICKET_SURFACE_DIFFERENCES`
  says why, and a name a caller may use for a field is declared in
  `CREATE_TICKET_ALIASES`. Four hand-written schemas for this verb dropped a
  field a door had not spelled without a word, so an agent's epic, points or
  assignee made a ticket without them. A test fails on a field that is on one
  door only, on a description naming an argument that door does not offer, and
  when a hand-written schema returns. Read
  [the ticket create sweep](../plans/2026-12-09-nessie-ontology/step5-verb-ticket-create.md)
  before adding a field to a ticket verb; the other ticket verbs still spell
  their arguments per door.
- **A personal-assistant tool that does what a person does by clicking calls
  the same function that person's button calls, and mirrors that route's
  authorization exactly — no weaker, no stronger.** The provisioning builtins in
  `worker/src/run/pa-tools/provisioning.ts` and `worker/src/run/pa-tools/team-structure.ts`
  are the pattern: `agent_list` and `channel_create` (`provisioning.ts`) and
  `project_list` (`team-structure.ts`) are member-level because their routes
  carry only `requireActorContext`, while `project_create` and `team_create`
  (also `team-structure.ts`) mirror the current creation routes: any active member
  may create a project in their selected team; team creation requires organisation
  administration. Binding reproduces all four gates of
  `POST /api/v1/agents/:agentId/bindings` (channel membership, the system-channel
  refusal, owner-or-admin, `checkPolicy('agent','bind')`); trigger creation parses the
  route's own `CreateAgentTriggerBodySchema` and refuses a schedule with no UOA
  identity on a signing deployment. Because `api/src/services/*` is unreachable
  from the worker, the shared functions live in **`@nessie/team-admin`**
  and the api services re-export them — never a second copy in `pa-tools`.
  `pa-tools/channels.ts` carried a "mirrored from api/src/services" comment over
  a duplicated `canManageChannel` for exactly that reason; on 2026-08-29 the
  predicate and the writes it gates moved to `channel-manage.ts`, which the api
  service re-exports and the PA tool imports. The predicate is now
  `canModifyChannel` in `resource-authority.ts`, beside `canModifyProject`. An administration-gated tool stays visible
  to members and refuses in words, following `pa-tools/connectors.ts`. Role
  comes from the live `OrganizationMember` row at call time, not from the run's
  enqueue-time `actorContext`. **A tool that takes an id ships with the read
  that resolves it**: in the UI the owner picks the agent from a list, so
  `agent_list` (→ `listAgentsForUser`, `GET /api/v1/agents`'s own entitlement
  scoping) is what makes `agent_bind_channel` / `agent_trigger_create` usable on
  an agent the user merely named. Details: `AGENTS.md` → "Personal assistant —
  team provisioning".
- **New acting-member mutations use current identity authority.**
  `resolveLiveActingMember` in `pa-tools/access.ts` reuses the worker's
  `resolveRunLiveEntitlements` boundary. Bound roles and active selected teams
  come from fresh UOA authority; denied or unavailable decisions never fall
  back to local membership mirrors. Only genuine unbound local mode uses the
  existing local member resolver. The returned `ActingMember` keeps canonical
  requester attribution and run-team scope for shared route predicates. Caller
  admission still decides whether the operation requires a live private turn.
- **Project cleanup mirrors the ordinary project delete.** `project_delete`
  is callable on the requester's live private PA or Designer turn, resolved
  with `project_list`; ordinary grants, schedules and shared-room presences
  cannot invoke it. It uses `resolveLiveActingMember`, `canModifyProject` and
  the same `deleteProject` transaction as the UI. Soft deletion, selected-team
  boundaries, project-member/admin parity and every knowledge/executor/UOA-team
  block remain canonical. The tool reports the full typed result and records
  `project.deleted` on success; it never erases blockers to hide a failed run.
  The worker's focused `test:agent-email-identity` gate includes live authority,
  tool admission and real-database dispatch coverage with `DATABASE_URL` set.
- **The Personal Assistant holds every builtin, whatever its policy says.**
  It is its person's own delegate, so its policy neither removes a builtin
  (a stored `false` is ignored) nor has to add one (`requiresExplicitGrant`
  needs no allow), and a builtin added later is held from the deploy that
  adds it. The rule is one predicate, `isPersonalAssistantToolEligible` in
  `@nessie/schemas`: everything except what a tool itself declares belongs to
  another kind of agent — `identityDelegatedOnly` (a specialist's verb, which
  the PA reaches through `agent_handoff`), `sharedAgentOnly` (an ordinary
  agent's own collaboration verb, today `agent_peer_delegate`, whose handler
  refuses every other kind). It is asked of callable builtins only
  (`PERSONAL_ASSISTANT_BUILTIN_TOOL_IDS`, over `BUILTIN_TOOL_DEFINITIONS`): a
  capability grant (`project_operator` — the PA reaches the operator verbs on
  its own arm) and a workflow-only step tool are registry rows no agent holds.
  The API resolves that set onto every `/api/v1/integrations/tools` row as
  `heldByPersonalAssistant`, and onto Admin › Tools' registry records under
  the same name, so no client re-derives it. The worker's gate (`authorizeToolCall`) applies
  it; every surface that reports whether an agent holds an explicit builtin
  asks `agentHoldsExplicitBuiltin` (`@nessie/runtime`) instead of reading the
  stored policy — the cloud browser's routes and private-access grant,
  `browserEnabled`, Check access's Gmail/Calendar, mailbox and browser steps,
  and the Designer's `agent_tool_access_inspect`. What still bounds the PA is
  structural: the organisation's registry switch, `requiresLiveRequester`, a
  presence's withholding in a shared room — a presence acts as its principal
  while anyone in the room may be asking, so it keeps the old rule and an
  explicit-grant builtin still waits for an explicit per-agent allow there
  (`isWithheldFromPersonalAssistantPresence`) — a sub-agent's limits, and the
  second decision a resource keeps for itself (a connected mailbox's access
  row, explicitly granted by the private owner to their Personal Assistant;
  other system agents and shared-team mailbox grants remain excluded). To-dos are enabled in the requester's exact private home. Instances,
  templates, prompt facts and realtime delivery carry that trusted principal;
  another member or administrator cannot read or mutate them. Shared-room PA
  presence receives no private to-do tools. Task-owned Checklist follows ticket access. Personal templates save active without
  organisation publication; shared-agent proposals still need admin approval.
  The PA's Access list
  (`usePersonalAssistantToolCatalog`) renders the same rule from `/api/v1/integrations/tools`,
  every row on and no switch, and says "every built-in tool": connectors,
  machines and connected-mailbox reach are decided elsewhere. Admin › Tools
  shows the PA's row on an explicit builtin on and disabled
  (`heldByPersonalAssistant` on the registry record). `ticket_board_create`
  works for the PA as `POST /api/v1/tasks/projects/:projectId/boards` does — the named
  project, through `projectFor`, the gate every ticket tool's PA arm uses —
  rather than refusing it as a non-shared agent. Like `project_create`, which
  already makes a project with its first board, it is not
  `requiresLiveRequester`: adding a board reshapes nothing somebody else set
  up, which is what the live-turn rule on the column verbs protects. A PA
  schedule holds the explicit-grant builtins too (it runs as the person who set
  it up, on their own instruction): `send_message` posts as them, Gmail,
  Calendar and Microsoft 365 act on their account, and the sends each tool declares
  `requiresApproval` still wait for their approval.
  Pinned by `packages/runtime/test/personal-assistant-toolset.test.ts`,
  `worker/test/tool-policy.test.ts`, `worker/test/db/personal-assistant-board-create.test.ts`
  and `admin/test/agent-tool-access-catalog.test.ts`.
- **Provider-linked call tools use this same route-mirroring pattern.**
  `meeting_link_create` and `call_start` are separate PA-only builtin ids:
  minting a provider link and ringing a channel have different blast radii, and
  only separate ids can later put `call_start` behind an explicit grant. They
  intentionally require no explicit grant today because a person's PA is their
  delegate. Both re-read the live acting membership and call
  `createCallLinkForTeamUser` / `startCallForUser` in
  `@nessie/team-admin`; never duplicate their gates. `call_start` leaves
  `expectedOrganizationId` unset so the shared start seam resolves the
  **target channel's** organisation and re-checks membership there, preserving
  the route's indistinguishable `Channel not found` refusal across UOA orgs.
  `meeting_link_create` names a team rather than a channel, so it passes the
  run's own tenant (`resolveActingMember`'s `organizationId`) as
  `createCallLinkForTeamUser`'s required `organizationId` with
  `entitlement: 'team_member'`, exactly as `POST /api/v1/messaging/meetings/links` passes
  the session's tenant; a team outside that organisation is the same
  indistinguishable `Team not found`.
  An unattended run has no requesting user and must refuse before minting.
- **An ordinary agent reaches the act-as-user setup verbs through one explicit
  grant, `project_operator`, and only for the live person talking to it.** The
  `personalAssistantOnly` gate in `worker/src/run/tool-policy.ts` has a third
  arm beside the Personal Assistant's and a global agent's identity arm: a
  definition flagged `projectOperator`, on a run
  `resolveRunProjectOperatorToolIds` admitted. Everything that makes it safe is
  structural and is stated in "The project-operator capability" below; the
  rule to keep is that the grant widens *who may ask*, never *what the asker
  may do* — every verb mirrors its route as the person asking.

## The project-operator capability

Asked for in the ticket-driven agents plan
([setup-and-ui.md](../plans/2026-09-23-ticket-driven-agents/setup-and-ui.md) →
"The project-operator capability (T6)"): a CTO, or any agent its owner chooses,
sets up new projects and flows for the person talking to it.

- **One grant, a registry entry that is not a tool.** `project_operator`
  (`packages/runtime/src/builtin-project-operator-tools.ts`) is in
  `CAPABILITY_GRANT_DEFINITIONS`, which `SYSTEM_TOOL_DEFINITIONS` includes and
  `BUILTIN_TOOL_DEFINITIONS` does not. So it is seeded in every organisation's
  tool registry, protected from generic policy writes like every
  `requiresExplicitGrant` key, listed on the agent page's Access tab and by
  `agent_tool_access_inspect` (with what it lets the agent do), and written only
  by the one explicit-grant writer — the owner's protected switch on that tab or the
  Designer's `agent_tool_access_set` — while no run is ever offered it as a
  function. An owner who switches its registry row off switches the arm off for
  the organisation.
- **The arm opens only on a live person's own turn**
  (`worker/src/run/project-operator-admission.ts`). One loader
  (`loadProjectOperatorFacts`) and one verdict (`projectOperatorRefusal`) serve
  run setup and every call alike, so a verb is never offered by one answer and
  refused by another. The verdict needs all of:
  - the grant `true` and the capability not switched off;
  - a live, ordinary channel of a real project — standard type, not archived,
    no system type, no DM key, and not an organisation-wide channel (its
    project is the invisible `channelRoot` container, which no one is in) —
    that the agent is bound to;
  - an ordinary shared agent (not the PA, not system-managed or a global
    agent, not a spawned child), a user actor on an interactive turn, **no
    action purpose at all**, and `effectiveUserId` absent or the actor.
    "No purpose" is an allow-list: `ticket.work`, peer delegation,
    channel-policy work, briefs and deliveries all carry one;
  - **the person's own turn** (`isPersonsOwnTurn`): the job's message is the
    run row's own trigger, and it and every message a drain folded in is a
    `user` message by the actor, in this conversation, not deleted, with the
    composer's person-authorship marker; and a run that replays another — a
    Continue, a card or approval resume, a Restart — names its presser
    (`resumedByUserId`, which `restartRun` now stamps as well) and that presser
    is the actor. "User actor + interactive" alone was not enough: Restart and
    Continue put the presser in as the actor and replay the original kickoff,
    a card resumes as the parked run's actor whoever answered, and a drain
    takes its latest person's actor while folding in others' messages. These
    are the executor conversation lease's own checks
    (`executor-lease-carry.ts`), mirrored.

  Trigger fires, schedules, worker checkpoint continuations, relayed posts and
  sub-agents never qualify. The verbs are resolved once at run setup and
  handed to both `resolveAgentTools` and `authorizeToolCall`, like the identity
  arm. On this arm the grant also stands for a verb's own explicit allow
  (`ticket_board_create`), on no other arm.
- **Every handler re-checks the arm** (`worker/src/run/pa-tools/project-operator.ts`).
  `actingFaceOf` reads the face from structural facts — the PA's kind, a
  global agent's own row in its `system_agent` home, or else the operator's —
  and on the operator face `assertProjectOperatorCall` re-runs the same loader
  and verdict before the verb resolves its acting member. A call off the
  person's own turn is refused with a sentence telling the agent to say what it
  finished and ask the person to repeat the request
  (`PROJECT_OPERATOR_LIVE_TURN_REFUSAL`) — a long setup turn that the worker
  continues after a checkpoint loses the arm midway, and the gate says the same
  (`liveTurnDenialMessage`). Every other refusal is one sentence naming no
  condition.
- **Standing work needs a live turn on every arm.** A definition flagged
  `requiresLiveRequester` — the workflow writes and the verbs this capability
  added (`ticket_board_column_create`/`_update`, `kb_space_create`) — is denied
  by the gate (`live_requester_required`) unless the run is a user actor's
  interactive turn, whichever arm admitted it. The Personal Assistant's arm is
  the one it matters for: it also opens on the schedules the PA fires for its
  owner, so a PA `schedule_task` fire can no longer install a workflow, arm a
  trigger, make a space or reshape a board as its owner with nobody there. Its
  handlers re-check it (`resolveOperatorAwareMember(context, toolId)`). The
  PA-only verbs this capability did not add keep the PA's arm as it was.
- **The verbs** (`PROJECT_OPERATOR_TOOL_IDS`), each the route's own function as
  the person asking: `project_list`, `project_structure_read` (what the person
  can see of a project: boards with their columns by id, channels, spaces),
  `project_create` (it answers with the board the project starts with, column
  by column, so the operator renames and recategorises that board rather than
  making a second), `team_create` (owner), `channel_create` (**protected** when
  no visibility is named), `ticket_board_create` (answers with its columns) and
  `ticket_label_create` (in this channel's project, or a project named that the
  person can change — `canModifyProject`; the lend of either keeps the
  channel's project), `ticket_board_column_create` and
  `ticket_board_column_update` (`requireProjectModifier`), `kb_space_create` (a
  project member, `knowledge_space:create`; Project Documents through its
  idempotent provisioning, or a named project space; audited `kb.space.created`
  as the route audits it), `agent_trigger_create` and `agent_trigger_update`
  (owner, and on this face only for itself or an agent in one of this
  project's channels, working in this project; refusals name the field), and
  the workflow writes `workflow_create`, `_update`, `_install`,
  `_trigger_create` and `_run`. **Project membership is not in the set**, nor
  is binding an agent to a channel: either would widen who can start work.
- **Workflow authoring moved behind it.** The workflow writes carried no flag,
  so every shared agent could author, install, arm (webhook, event, cron) and
  start workflows as the speaking owner, and on a scheduled fire as the creator
  it reconstructed. They are `personalAssistantOnly` + `projectOperator` +
  `requiresLiveRequester` now; the PA and the Designer keep them on their own
  arms, on live turns. `workflow_list`, `workflow_preview` and
  `workflow_run_status` stay ordinary: a list of names an owner may read, a card
  that re-reads the workflow under each viewer's own access, and a status-only
  read — none creates, arms or starts anything. Migration
  `20260924120100_project_operator_workflow_grants` grants `project_operator`
  to every live, top-level, ordinary agent whose policy named one of the five
  `true` (an agent that only had them by default is granted nothing; a spawned
  child is left alone). **Access narrows**: the grant keeps them only on a
  person's own turn in a project channel the agent is in, and loses them on
  its scheduled, interval, webhook and event fires, in a DM and on a peer
  delegation — while opening project, team, channel, board, space and trigger
  setup too. One `WARNING` names each agent granted and says both; a second
  names each whose use narrows today (an enabled unattended trigger, or no
  project channel at all). `createWorkflowTrigger` records its creator
  (`config.authorUserId`, authorship only), from the route and the tool.
- **Disclosure.** Every operator write names something a wider audience reads
  and acts with the person asking's own authority, so after a private
  conversation it opens only when that person can read every source the run
  used right now (`blocksPrivateConversationWrite`'s `operatorVerb`,
  [requester authority](disclosure-boundaries/requester-authority.md)); a run
  with nobody asking stays closed, and operator reads stay open. Board,
  column, label and space writes also pass `assertProjectWriteDestination` for
  their project. `workflow_create` and `workflow_update` stay closed after a
  private read. An operator run recalls memory under project-write
  containment, as a lent write does.
- **Machine access stays the machines' owner's.** A `ticket_changed` trigger
  the operator creates answers "Machine access: not set up" and raises a
  `trigger_machine_access` bell item for the person it acted for
  (`raiseTriggerMachineAccessAttention`), worded so it is true before the
  trigger page has its Machine access section: "<trigger> needs machine access:
  ask the machines' owner to set it up, from the trigger's page or the Agent
  Designer", opening the trigger's page. It surfaces while the trigger's agent
  is live, no standing policy for it is `preparing` or `live`
  (`executor_standing_policies`), and the recipient is still an organisation
  owner; it is written with no push and no realtime frame, which is why it
  ships in the deploy that adds the kind. T4 links the section.

Pinned by `worker/src/run/project-operator-admission.test.ts` (the predicates,
the verdict, the set, the gate and the live-turn flag),
`worker/test/db/project-operator.test.ts` (every refused shape through the real
loader, at run setup and at the call: fires, schedules, continuations, ticket
work, Restart and Continue of somebody else's or a trigger's input, a card
somebody else answered, a mixed drain, a relayed post, an unbound room, an
organisation-wide channel, a DM, a system conversation, an archived room, the
switch and the grant), `worker/test/db/project-operator-verbs.test.ts` (each
verb as the requester and refused beyond their rights, the Mobile board set up
from the one it starts with, the trigger scope and the attention item),
`worker/test/workflow-authoring-regression.test.ts` (a PA schedule starts no
workflow), `api/test/project-operator-workflow-grants-migration-postgres.test.ts`
and `admin/test/alert-row-trigger-machine-access.test.ts`; the Access tab entry
(`/admin/agents/:id?tab=access`) is screenshotted by `admin/e2e/tool-access-ui-proof`.

### Create projects (`project_creator`)

The operator arm opens only in a project room, which is exactly where a person
with no project for the work yet is not. `project_creator`, the second entry in
`CAPABILITY_GRANT_DEFINITIONS`, is the narrow grant for that: an owner or admin
switches it on as "Create projects" in the agent's Tools and apps (Projects),
or the Designer grants it with `agent_tool_access_set`, and it opens
`project_create` and `project_list` (`PROJECT_CREATOR_TOOL_IDS`) and nothing
that builds inside a project.

- **Same locks, one more room.** `projectCreatorRefusal` is the operator's
  verdict with its own grant and registry switch, and a room that is a project
  room *or* a live direct conversation the agent is bound to (`type: 'dm'`,
  a DM key, no system type — a global agent's home never qualifies, its agent
  is never an ordinary one). The turn rule is the operator's own:
  `isLiveRequesterTurn` is `isLiveRequesterRun` without the DM exclusion, and
  `isPersonsOwnTurn` applies unchanged. `admittedProjectOperatorToolIds` is the
  one answer run setup and every call read: the operator's set when that arm
  opens, else the creator's, else none — and a call through
  `assertProjectOperatorCall` names its verb, so only `project_create` and
  `project_list` are ever held to the creator's verdict.
- **A name is all it needs.** `project_create`'s `teamId` is optional: a
  project is created only in the team the run works in (`createProjectForUser`
  refuses any other), so it defaults to that team.
- **What the person can read.** `project_create` takes what the person asking
  can read right now — the name they gave it in their direct conversation
  with the agent, or a room they are in — whoever wrote it, and closes when
  nobody is asking or a source is one they may not read, like every operator
  write (`blocksPrivateConversationWrite` in
  `worker/src/run/execute/private-conversation-write-gate.ts`,
  [requester authority](disclosure-boundaries/requester-authority.md)). A
  shared agent's tickets and document comments follow the same rule.
- **Off by default, never a tool.** It is protected like every explicit grant:
  generic agent writes cannot carry it (`findProtectedExplicitToolPolicyKeys`),
  and `project_create` itself stays an ordinary identity-arm verb, so the
  Designer and Project Manager keep it without a grant.

Pinned by `worker/src/run/project-operator-admission.test.ts` (both verdicts,
both sets, the gate and the live-turn words),
`worker/src/run/execute/operator-write-gate.test.ts` (what the person
asking can read) and `worker/test/db/project-creator.test.ts` (a project made by name in
the person's direct conversation, every refused shape, and Project operator
keeping its project-room rule).

## Detail

Moved verbatim out of the former `AGENTS.md` → "Personal assistant — team provisioning".


Seven `personalAssistantOnly` builtins reach the PA
(`worker/src/run/pa-tools/provisioning.ts` and `team-structure.ts`), each
mirroring one REST route's
authorization — no weaker, no stronger — and calling the same service function
the route calls. The pattern, visible-refusal for owner-gated tools, the
tool-ships-with-its-resolving-read rule, and the one arm that also opens them to
a global agent on its own home DM are in the invariants above.
Per-tool facts:

- `agent_list` → `listAgentsForUser` (`safe: true`). Any active member, matching
  `GET /api/v1/agents` and scoped by the same entitlement the Agents page uses —
  never narrowed by the session's project/team. It exists because
  `agent_bind_channel` and `agent_trigger_create` take an `agentId` an owner
  would pick from a list. Output is name, role, `agentId` and bound channels;
  the read stamps the sink (private agents, and non-public bound channels).
- `channel_create` → `createChannelForUser`. Any active member, matching `POST
  /api/v1/messaging/channels`. The team defaults from the run context: explicit `teamId`,
  else the session tenant/action team, else the team of the channel the
  conversation is in — never an invented default.
- `agent_create` is in this file but **not reachable from the PA** — it carries
  `identityDelegatedOnly`, so only the Agent Designer calls it (above), and the
  PA hands the conversation over with `agent_handoff`. It maps to
  `assertAgentModelSelection` + `createAgentRecord`, is member-level like
  `POST /api/v1/agents`, accepts optional `visibility`, and exposes no
  `agentKind`/`systemManaged`/`surfacePolicy`/`delegationMode`/`parentAgentId`;
  private creation stamps the acting member as owner and atomically provisions
  the owner-only home DM. `assertGenericAgentToolPolicyInput` refuses every
  `requiresExplicitGrant` key and DeepWater marker, so chat cannot grant itself
  research.
- `agent_create` and `agent_update` choose an agent's model exactly as the
  routes do: `modelTier` for the organisation's models (refused when the
  team's residency does not offer it), or a person's own `provider` + `model`.
  A named organisation-paid pair is refused (`AGENT_MODEL_TIER_REQUIRED`), and
  the Designer's catalogue lists the offered tiers with the model each runs on.
- `agent_conversations_list` → `listAgentConversationsForUser` (`safe: true`),
  mirroring `GET /api/v1/agents/:agentId/conversations`, and
  `agent_conversation_start` → `startAgentConversation`, mirroring
  `POST` on the same path — both in
  `packages/team-admin/src/agent-conversations.ts`, both member-level, both
  scoped as the acting member. The list is to a thread id what `agent_list` is
  to an agent id, so `conversation_reference` never has to guess one. The start
  door writes only the `Thread`; the opening message goes through the **agent**
  door (`createAgentMessage`) rather than the person's, because the assistant is
  the one speaking, with the delegated-post basis
  (`computeDelegatedPostBasis` — the requester's own scopes are subtracted only
  when the destination's whole audience *is* the requester), and it claims the
  target's run in the same transaction as the doorway message it writes back
  into the origin thread. It is deliberately allowed on unattended runs: a
  scheduled "every morning, ask the researcher to…" is the point.
- `agent_conversation_move` calls `requestConversationMove`
  (`packages/team-admin/src/agent-conversation-move-request.ts`), which is
  the same service behind `POST /api/v1/agents/threads/:threadId/move-updates`.
  It moves what reports into a conversation of an agent DM to a new conversation
  or another one in that DM. Unlike `agent_conversation_start`, it is refused on
  every run that is not the DM person's own live turn. That turn is one rule,
  `personsOwnChatTurn` (`worker/src/run/pa-tools/own-chat-turn.ts`), which the
  ticket steer reads too: the run's lineage leads through Restarts the person
  pressed and Continues to chat ingress's `conversation_message` delivery of
  that message by them; a replay names them as the presser; and every message
  of the turn — its own, its batch, drained and steered ones on every run of
  it — is their own composer message. A message an app connected over MCP sends
  for the person is theirs: it is stored like any they type, and its run carries
  the app's credential (`actionContext.agentCredentialId`) for the move's audit
  row, not as a refusal. A routine, a trigger, a delegation, a handoff (which can
  carry that credential too, with a purpose), a confined run and a
  Continue or Restart someone else (or nobody) pressed are all refused; the
  run's note leaves the tool out on those runs too (`run-conversation-facts.ts`).
  It is also refused outside that DM and for anybody else. The tool is not always active (`requiresLiveRequester`, category
  `conversation`). The run's note names it only when something reports into
  the chat, so the cached tool prefix does not change. A missing id and a
  foreign id get the same answer. The person's message and the arguments key
  the new conversation and the card (the updates named sorted and deduplicated,
  so their order does not matter), so a restart writes nothing new.
  ([design](../plans/2026-12-17-agent-conversation-organisation.md), D3).
- `agent_bind_channel` → `bindAgentToChannel`. Reproduces all four gates of
  `POST /api/v1/agents/:agentId/bindings`: channel membership
  (`getChannelIfMember`), the system-channel refusal (any non-null
  `systemChannelType`), owner, and `checkPolicy(…, 'agent', 'bind', …)`.
- `agent_trigger_create` → `createAgentTrigger`, parsing the route's own
  `CreateAgentTriggerBodySchema`; scheduled/interval triggers build
  `launchOrigin` from the acting user and carry `actionContext.uoaIdentity`, and
  a signing deployment refuses a schedule without it, as the route does. Every
  type records the acting user as its `authorUserId`, which grants nothing. Its
  `type` enum and config prose are generated from the typed trigger config
  union (`AgentTriggerConfigInputSchema`), and a `ticket_changed` refusal
  (`TriggerConfigRefusalError`) reaches the model field by field, as the route
  answers it (`TRIGGER_CONFIG_REFUSED`); the other types keep the generic
  sentence ([ticket-work.md](ticket-work.md)).
- `agent_avatar_generate` (also `identityDelegatedOnly`, so the Designer's
  alone) → `generateAgentAvatar` + `updateAgentAvatar`, mirroring
  `POST /api/v1/agents/:agentId/avatar/generate` in its exact order — the
  accessibility read first, then `assertAgentEditAuthority`, and only then the
  billed Ledger call — followed by the confirming `PATCH …/avatar`. It runs both
  halves because a conversation has no preview to accept, and its refusals are
  therefore its route's: a `systemManaged` agent is `Agent not found` here, not
  the "managed by Nessie itself" wording `agent_avatar_update` gives from
  `canEditAgent`. Mirroring the route is the rule; matching a sibling tool's
  phrasing is not. A named `style` is remembered through the settings cascade
  (`agentAvatar.style`, see [scoped-settings.md](scoped-settings.md)) and a
  locked house style refuses that write exactly as `PUT /api/v1/workflows/settings` would;
  `instructions` describe one portrait and are never stored.

Three more (`worker/src/run/pa-tools/team-structure.ts`) cover the
containers a channel needs — a channel hangs off a team, a team off a project.
(That is the schema's current, inverted shape. The model is
Organisation → Team → Project → Channel; see
[team-model.md](team-model.md). These tools describe the code as it
is, so they are left as-is until the foreign key is flipped.)

- `project_list` → `listProjectsForUser` + `listTeamsForOrganization`. Any
  active member, matching `GET /api/v1/tasks/projects`, inside the selected team.
  Organisation owners and admins see that team's projects; other members see
  the projects their access permits. Associated non-system teams are narrowed
  by those projects and the selected team. It is the read that
  makes `team_create`'s `projectId` and `channel_create`'s `teamId` usable on a
  project the person merely named. It stamps `project:` scopes only on the
  membership arm: an owner reads by role, so stamping would compute a basis the
  requesting owner does not satisfy (the `recordVisibleAgentRead` reasoning).
- `project_create` → `createProjectForUser`. **Any active member with access to
  the selected team**, matching `POST /api/v1/tasks/projects`; defaults to that team and
  refuses placement in another. It creates the route's single owner-membership
  row, default board and General channel. Ordinary agents additionally need the
  live-turn `project_creator` or `project_operator` grant described above.
- `team_create` → `createTeamForUser`. **Organisation owner or admin**, matching `POST
  /api/v1/identity/teams`; a `projectId` outside the organisation gets the route's own
  indistinguishable "not found".

There is deliberately no project-shaped shortcut inside `createChannelForUser`:
project → team → channel is three calls, exactly as it is three clicks, so
`loadChannelTeamProject` stays the one path a channel is attached through. A
`channel_create` call naming no `visibility` inside a global agent's home DM
(`systemChannelType === 'system_agent'`) lands **private** — an omitted argument
must not publish a room to the organisation; the PA's own `public` default is
unchanged.

Owner-gated tools stay **visible** to non-owners and refuse in words (the
`connector_*` precedent). Role is re-read from the live `OrganizationMember` row
at call time (`resolveActingMember`), because a run's `actorContext` is an
enqueue-time snapshot while the API re-resolves per request; a deactivated
membership is refused. Deliberately **not** included: agent creation or
redesign (the Designer's, above), agent delete, policy-target mutation, or
anything touching the DeepWater bundle. `schedule_task` remains the un-gated "schedule *me*"
tool; `agent_trigger_create` is the owner action on *another* agent.

Who may **edit** an agent is its ownership state, not the organisation owner
role: private ⇒ the live owner alone, person-owned ⇒ the live owner plus org
owners, team-owned (`ownerUserId` null) ⇒ anyone entitled plus org owners,
`systemManaged` ⇒ nobody. Ownership transitions and `todosEnabled` keep their
own narrower gates. Full rule:
[docs/standards/agent-ownership.md](agent-ownership.md);
predicate: `@nessie/team-admin` `agent-edit-authority.ts`, mirrored for
affordances by `admin/src/components/features/agents/agent-edit-authority.ts`.

Private-agent transfer is deliberately unsupported: the owner-only home DM
encodes the steward, so an `ownerUserId` change is refused with
`AGENT_PRIVATE_TRANSFER_UNSUPPORTED` until the agent is published. When a
private owner is deactivated, the organisation-management Members surface receives only the
aggregate count from `GET /api/v1/agents/paused-private-count` — never rows or
names.

Private creation is one transaction: the agent, its
`agent:{org}:{owner}:{agent}` private DM, the sole owner membership, default
thread, and direct home binding either all commit or none do. Database
constraints independently refuse a second home member, a malformed `agent:` DM,
or a private-agent binding to any other channel. The worker re-checks the loaded
destination before inference and permits only that home DM or the agent's own
trigger thread. Owner deactivation disables only private-agent triggers in the
membership transaction, records one aggregate audit transition with no widened
recipient, and does not auto-resume on reactivation.

**Reuse, never fork.** `api/src/services/*` cannot be imported by the worker, so
the shared functions live in **`@nessie/team-admin`** (mirroring how
`@nessie/mcp-manage` is shared) and the api services re-export them, leaving the
routes untouched: channel create/records/slugs, agent create/list/record/
bindings and the tool-policy protected-key gate, trigger
create/core/config-identity, the Ledger agent-model catalogue, `checkPolicy`,
and the `getChannelIfMember` / `isAgentAccessibleToActor` predicates. The
records those functions return (`ChannelRecord`, `AgentRecord`,
`AgentTriggerRecord`, `CreateAgentTriggerBody`) moved to `@nessie/schemas` for
the same reason; `api/src/contracts` re-exports them.

**Knowledge: `kb_page_presence`** mirrors the participant strip a person sees
at the top of a document or spreadsheet — the same `collab.presence` lane,
read by the same collector `GET /api/v1/knowledge/pages/:pageId/presence`
uses, under `kb_page_read`'s admission. Every agent holds it where it holds `kb_page_read`;
a shared-channel PA presence does not (`PA_PRESENCE_PRIVATE_READ_TOOL_IDS`). See
[collaboration presence](collaboration-presence.md#agents).

## In a household

In a team whose interface is `family`, each adult's Personal Assistant is
introduced as **Nessie** and its instructions are followed by
`FAMILY_ASSISTANT_HOUSEHOLD_ADDENDUM`
(`packages/team-admin/src/recruits/family/assistant-instructions.ts`), which
says whose things are whose at home. Its tools do not change: it holds what
the work Personal Assistant holds. `personalAssistantInstructionsFor`
(`@nessie/team-admin`) makes the choice from the team's interface alone;
`loadRunContext` (`worker/src/run/execute/run-context.ts`) reads that interface
only for a Personal Assistant's run and puts the result on
`RunContext.interfaceInstructions`, which `buildModelPrompt` renders. A work
team's assistant, and every other agent anywhere, gets exactly the prompt it
had. The stored agent row keeps its name; the family's screens call it Nessie
and draw `admin/public/family/helpers/nessie-*.webp`. When the person the run
works for is supervised in the team, `FAMILY_ASSISTANT_CHILD_ADDENDUM` takes
the household addendum's place (`personalAssistantInstructionsFor(interface,
{ supervised: true })`, applied with the pinned member instructions by
`admitMemberRules`), and the supervision layer sits above the whole prompt
([member agent rules](member-agent-rules.md#in-the-agents-instructions)).
Focused gates: `test:family-helpers` on `@nessie/worker` and
`@nessie/team-admin`, `test:family-rules`.

`member_guidance_add` mirrors `POST /api/v1/identity/people/:userId/guidance` exactly: a
live requester who is one of the run's team's admins by their live role,
adding a line for an ordinary member of that team — never themselves, never
another admin — through the same `resolveSupervisionStanding` and the same
`addGuidanceLine`, which writes and audits it
([member agent rules](member-agent-rules.md#from-the-personal-assistant)).

## The Personal Assistant's own triggers

The Personal Assistant holds triggers like any other agent: a schedule, an
interval, a webhook, an event, or a manual run. One PA row serves the whole
organisation, and every fire of a PA trigger acts as the person who set it
up, so **a PA trigger is its author's own**. The rules live in
`@nessie/team-admin` `personal-assistant-triggers.ts`, and every surface reads
them from there:

- **It acts as its author, whatever wakes it.** `createAgentTrigger` stamps
  `createdByUserId` with the captured `launchOrigin` on every PA type, not
  only on a schedule, and the worker's `resolveTriggerExecutionOrigin`
  reconstructs that person for a webhook or an event exactly as for a
  schedule (`worker/src/control/trigger-identity.test.ts`). The fire is still
  not a live turn: `requiresLiveRequester` tools stay closed to it, as they
  do on a `schedule_task` fire. `POST /api/v1/workflows/triggers/:id/reauthorize` repairs
  a PA trigger of any type, since each carries the identity it re-stamps.
  On a local install, the fire checks its saved organisation, team and project
  membership before identity admission. Lost local access is a restore-access
  failure; reauthorization is offered only when the saved identity proof needs it.
- **Only its author sees or changes it.** `resolveAgentTriggerHolder` answers
  the PA with the caller's own triggers on it (`config.createdByUserId`), and
  `isAgentTriggerAccessibleToActor` gives every by-id route the same answer,
  so another owner's read, edit, pause or delete is "not found". It is also in
  the team of the conversation it posts into: from another team its author
  neither lists nor reaches it, and that team's own PA conversation is the only
  target there (`personalAssistantTriggerAuthorWhere`,
  `api/test/personal-assistant-trigger-routes.test.ts`).
  `GET /api/v1/workflows/triggers`, `/api/v1/workflows/triggers/scheduled` and the admin overview list a
  viewer's own PA triggers and nobody else's. Anyone else changing one would
  steer somebody's assistant as them. Managing triggers stays an
  organisation owner’s or admin’s action, as it is for every agent.
- **It posts only into its author's own PA conversation, and holds no
  agent-only type.** A create or a retarget anywhere else is refused
  (`TRIGGER_TARGET_INVALID` on `targetChannelId`), and so is a
  `ticket_changed` or `document_changed` trigger (`TRIGGER_TYPE_UNAVAILABLE`
  on `type`): those start work in a project channel.
- **Where a person reaches it.** The Triggers tab of their own PA
  conversation (`AgentTriggerPanel`, offered to an owner by
  `isConversationTriggersTabAvailable`, which mirrors the holder rule through
  `holdsTriggers`), and Automations, where the registry adds the viewer's
  own PA record because `GET /api/v1/agents` leaves it out. The editor offers
  the PA only the types it may hold, and a board column's or a folder's
  doorway never offers it (`agentsForTriggerType`). A global agent holds no
  trigger, so its conversation offers no Triggers tab. The PA's shared agent
  page has no Triggers tab: its triggers are personal and live in each
  person's own conversation.

`schedule_task` still writes the same rows from chat, for any member, and
they appear on their author's Triggers tab. `agent_trigger_*` still refuse
the PA: they act on another agent.

### Arrival watches

"Tell me when it arrives" is `watch_for`, with `list_watches` and `stop_watch`:
a private event trigger in the person's own PA conversation that wakes when a
matching email or Slack message arrives and ends itself once a wake tells the
person; a wake that finds it is not the awaited message says nothing and keeps
watching. Matching uses account, thread and sender without a model.
`watch_for` is always loaded beside `schedule_task`, so the request finds it
before a repeating check. Read [arrival watches](arrival-watches.md).

### Private mail arrival notifications

Mail notifications belong to the person's own Personal Assistant conversation.
Configure them as an **Event** trigger on that assistant in **Admin → Automations**,
with `events: ["comms.email.received"]` and an explicit `filter.connectionId`
from Connected accounts. The existing automation list and assistant trigger
controls provide the home and doorways; pause or edit the same saved trigger
to change notifications. Its **Instructions** field saves the agent's task in
`config.prompt`, reads it back on edit, and shows it on every wake. The event
names and account filter remain under Advanced; notes remain descriptive only.
Clearing Instructions saves an explicit empty prompt. Every admitted mail wake
appends bounded, structural account and message/UID references to its task,
including when a saved prompt replaces the default trigger description.

For a private SMTP/IMAP account, also filter `source: "mailbox"`. An established
IMAP UIDNEXT increase queues a content-free arrival receipt transactionally,
including `uidFrom` (inclusive), `uidUntil` (exclusive) and `uidValidity` so the
assistant can read every newly arrived message without replaying the inbox;
connecting the account, importing history, expunging mail or resetting
UIDVALIDITY does not notify. Each opted-in trigger supplies its captured team;
private accounts acquire no ambient team or shared audience. Gmail and Outlook
reuse their native arrival path. Dispatch and delivery retries recheck current
owner access, live UOA team authority and the owner's private destination.
Private arrivals also capture the ownership revision; transferring an account
away and back cannot revive a previous owner's queued notification or retry.
An existing failed delivery whose owner or private destination is no longer
authorized keeps its failure history and stops retrying. Temporary authority
unavailability remains retryable.
Shared mailbox listeners never infer a Personal Assistant subscription.
Native provider arrival queues likewise contain only account/message/thread
identifiers, time and structural attachment presence. Sender names, addresses,
subjects and message content are read from the provider under the owner's
authorization, rather than retained in queued wakes or trigger deliveries.

Notifications do not grant mailbox tools or sending authority. A notification
can name its configured account and link to the person's live Mail surface
without reading or copying its mail. The assistant reads or sends only through
the existing connected-account access and approval rules.

## Saved browser accounts and model plans

`account_connections_list` is a metadata-only read for the Personal Assistant
and Agent Designer on a live person's turn. It calls the same Browserbase
directory as Settings and `listUserSubscriptions` with inactive plans included,
so a broken connection is reported as needing attention rather than missing.
The directory rechecks UOA entitlement, includes permitted team accounts, and
never reads a key or key reference. The tool records the requesting user's
disclosure scope even for an empty inventory. Each source can fail independently;
failed reads mean unknown and never an empty list.

`account_connections_list({ area })` accepts `browser`, `model_plans`, or
`all` (the default). It reads only the selected family. Active browser rows
with no error reason carry no invented health warning; failed reads remain
unknown. Setup links appear only for a family with no active account.

Both assistants check this inventory before requesting a key or claiming that
Browserbase or Kimi is not linked. They reuse eligible shared or personal connections and
report the outcome and next action. Scope, setup and permission details appear
only when they change a decision. They preserve accepted model choices and
complete creation and its authorised grants together. An accepted design already authorizes its
listed tool grants. The Designer uses its existing protected grant verbs; the
Personal Assistant offers the existing Designer handoff. A Personal Assistant
is an editable protected-tool target, although its general configuration and
model remain managed by Nessie. Global specialists such as Agent Designer
retain their fixed toolsets. Connection discovery grants nothing and does not
change browser scope or model billing.

## Secure entry into a page

`browser_secret_request` and `browser_secret_fill` ride the Browser switch:
they follow `browser_open`'s grant and neither is granted on its own. The
request belongs to a live person's turn — a run nobody started in the
conversation is refused, and so is a team browser outside that person's
private conversation with the agent — and it posts the server-written
"Password for `<host>`" card to that person alone, then parks the run.
`card_post` refuses the card's `browser_field` destination, so no model names
an origin. The continuation's card note says only "provided for `<origin>`,
fill id `<uuid>`", and `browser_secret_fill` takes that id and the field's
`nodeId`, never a value; it answers in one sentence and types once, into a
password field on that origin. The card, the sealed row and its lifetime are
in [agent cards](agent-cards.md); what a model can and cannot read back —
the scrub, the withheld password values, the download refusal — is in
[disclosure boundaries](disclosure-boundaries.md).

## Integration setup on demand

### Amend recurring conversation work

The existing `schedule_task` accepts an optional `id` from
`list_scheduled_tasks`. With an ID it replaces the saved instructions on that
active task; without one it creates a task and requires `schedule`. An amendment
can omit `schedule` and `name` to retain the cadence, next run and label. A changed
cadence replaces the old timing fields and computes a new next run; restating
the same cadence preserves the next occurrence. Destination,
creator and launch authority stay unchanged. An amendment never creates a second
task, revives a cancelled one, or overwrites a concurrent configuration change.
An in-flight scheduler claim refuses the amendment for retry, so its old timing
snapshot cannot overwrite the new cadence when that dispatch finishes.
Already-dispatched work retains its admitted input; subsequent fires read the
updated prompt. List, amend and cancel stay inside the selected team and the
caller's ownership. Exact-ID listing returns complete instructions and the
destination conversation so the model can preserve requirements it did not change.

The owning surface remains the conversation's Triggers tab, with chat as the
in-context entry point. The shared agent guidance and both completion judges
distinguish saving a recurring amendment from performing the task once. A request
to start now and change later runs needs both actions. Intent remains model-judged;
no message-content matcher selects a schedule or interprets an amendment.

The focused `test:conversation-actions` Turbo gate covers amendments, local
delivery expiry, completion review, and the existing selected-team
`project_create` grant. See [testing](testing.md).

### Discover operations

Clients, social and newsletter lists preserve explicit filters and read-only intent;
their selected-team and prerequisite rules follow [communication list scope](agent-communication-scope.md).

Builtin and executor dispatch reject malformed whole-call arguments before
handlers or command queues run; invalid input never becomes an empty object.
Domain schemas retain their own strict or permissive unknown-key contracts,
and optional filters stay optional. Explicit filters must survive dispatch.
See [argument and scope verification](../testing/tool-argument-contract.md).

Every inference boundary carries the same execution-scoped `tool_catalog`
snapshot: bounded capability briefs, paginated guides, and only the exact
operations the model selected. Builtins, connected apps and local computers
use the same list/open/search/load/release gateway. A guide comes from the operation's
authoritative definition and grants no access; the per-call route and approval
gates still decide execution. The model chooses structured capability and
operation IDs, without code reading the user's wording. A Personal Assistant
discovers agent creation and redesign as a specialist-assisted capability and
uses `agent_handoff` to the Agent Designer; the Designer's protected verbs do
not become direct PA authority. Existing email, communication, app, secret and
permission cards remain the in-conversation doors; Settings remains their
owning surface.

`search` accepts short literal tool-name/description keywords chosen by the
model, with optional capability and group filters. It returns a compact,
byte-bounded index of exact operation IDs, individual schema costs and active
state; it never searches the person's message or chooses/activates tools for
them. A single underscore-separated identifier returns its exact authorized
operation when present. Otherwise search matches complete name segments or a
literal mention in metadata. For reviewed computer programs, those segments
can come from the original program tool name even when the callable ID was
shortened. The result gives the exact ID to load. Separate keywords support multi-operation
discovery. An omitted query pages the compact index. Full descriptions and exact
schemas enter context only after `load`; references remain available through
`open`. Search result metadata records the same connector disclosure sources
as an opened guide. This is a machine-only improvement to the existing chat
tool gateway, with no new user surface or grant.

Reference entries can belong to a catalogue group. Opening a capability lists
its ungrouped references and group doorways; opening a group pages its references
alongside any operations in that group. A reference-only group has no operation
to load, and a mixed group load activates only the operations. The Agent
Designer's `agent-design` capability uses a short workflow and authority overview,
with generated parameters, models, computers, triggers, access, browser setup,
and tool groups available on demand. Its form assistant still receives the
complete shared fact block. Opening any `agent-design` group records the
requester's user source for disclosure; grouped references never grant a tool.

The shared catalogue gateway gives every tool-using agent, including inline
and history workers, one discovery and recovery instruction: load exact
operations and wait for a successful load before calling them; inspect relevant
guides before declaring an action unavailable; after "not active", check the
catalogue, load the operation if available, and retry once. Loading and calling
in the same batch is insufficient because the batch prepares calls before it
executes the load. Inactivity proves neither missing permission nor a missing
credential. Agents report only evidenced blockers and respect actual denials
and authentication requirements; loading still grants no access.

`load` (`packages/runtime/src/tool-catalog.ts`) takes exact `operationIds`, as
many as the task needs, and needs no `list` or `open` first when the model
already knows them (a routing block may name them, as DeepCRM's does). With a
`groupId` and no `operationIds` it loads that whole group, inside
`capabilityId` when the call names one. Loaded schemas share a room sized from
the model's real context window (`catalogSchemaRoom`: a quarter of it, with no
fixed ceiling or floor). A load never fails because the room is full: the least
recently used operations (a load or a call counts as use) are released to make
room and named in `released`; when the selection alone is larger than the room,
its first operations that fit are loaded and the rest are named in `notLoaded`
with advice to load them when needed. Only an operation larger than the whole
room is left out (`reason: 'schema_too_large'`), which is the real window, not a
policy number. The capability door and the always-available scheduling tools
are never released. The prompt-cache reasoning stands: each change to the loaded
set voids the provider's cached prefix, so the room is wide enough to load a
task's whole set once and releases happen only when it is full. Discovery and a
long capability directory never refuse either: the directory shortens its
briefs, then lists IDs and points to `list` for the rest. Named `operationIds`
win over a `groupId`. A `load` with neither fails with a sentence saying to name
`operationIds` or a `groupId`. A successful load returns the ids it made active
(`ToolCatalogResult.loaded`), and that list — not the model's arguments — is
what records a connected app's source scope for disclosure.

Wrong-namespace and unknown-ID refusals return a typed `selectionError` and
the same JSON in `output`: `reason` (`wrong_namespace`, `unknown_id`, or
`reference_only`), the supplied field, its expected kind, exact authorized
`matches`, and explicit supported `recovery` calls. An operation supplied as a
`groupId` points to `load` with that exact operation ID; a reference points to
`open` with its capability and group. Recovery never activates or executes a
tool. An unknown search filter is a correctable refusal, distinct from a valid
search with no matches. Exact `operationIds` retain precedence over capability
and group fields; there is no spelling repair or semantic selection.

Refusals also page `availableChildren` from the current authorized projection,
with `availableCount` and `nextCursor`; repeat the same request with that cursor
to continue. Results stay within 8,000 serialized bytes. Oversized individual
metadata entries are counted in `oversizedChildCount` and advance the cursor;
exact IDs in recovery calls are never truncated. The result remains
`success: false`, `correctable: true`, with no `loaded` receipt. Connector and
Designer metadata actually exposed by a refusal feeds the existing disclosure
sink independently of success. Withdrawn and policy-excluded members provide
no matches or child metadata, and a dynamic refresh changes diagnostics with
the catalogue rather than retaining a separate index.

A main agent's catalogue also holds `capability_use`, always active beside
`tool_catalog` and never releasable. The gateway text, each group doorway in an
opened capability and a schema-budget refusal point work across a large group
at it: a capability worker holding that group's operations does the task and
returns only its result ([generic workers](generic-workers.md#capability-workers)).
`load` of single operations stays for small, repeated calls. Inline and task
workers never hold the door, and their gateway text never mentions it.

Catalogue selection and schema-budget refusals are correctable tool results:
the model can open the guide, choose available operations, or release schemas
and try again. They do not count as service failures in the tool circuit
breaker. Three malformed loads must never disable the discovery gateway for
the rest of a run; refusals still activate no operation and grant no authority.

Catalog guides label each entry `operation`, `group`, or `reference`. Only
operations are callable; reference parts are instructions. Follow `nextCursor`
until null to inspect a complete guide. Dynamic operation changes rebuild the
initial capability directory and reject an invalid or over-budget batch without
partially installing it. See [personal checklist scope](../plans/2026-09-30-personal-todos-and-tool-discovery.md).

Runs with resolved to-do tools receive concise guidance in the existing
bounded to-do facts block: for authorized multi-step work, discover To-dos and
start or reuse tracking before replying instead of offering to create it later.
Track the person's deliverables, not the steps of writing a plan. Missing inputs
stay pending; preserve stated dependencies and complete only finished deliverables.
This applies to every admitted agent; withheld runs receive neither the pointer nor the facts.
The model judges relevance. Full instructions and schemas remain on demand in
the catalogue; the pointer adds no tool authority or task-management operations.
The FullSend opening-dependencies evaluation checks this with an unchanged
ordinary employee request. A prose plan or a promise to create tracking later
does not prove a saved checklist; a prompt-string assertion cannot prove model behavior.

The loaded To-do schemas distinguish saving current pending work from reusable
instructions. A fresh checklist needs `title` and ordered `{ title, instructions }`
steps, with no existing id. Preserve an exact requested title and stated order;
use only a selected existing checklist or template when resuming or copying it.
Saving pending work does not authorize executing steps, reading prerequisites,
or adding file/workbook associations. Template proposals remain available for
repeatable work and do not start an instance. These are model-facing instructions,
not content classifiers. The handler validates structure and the existing scope,
source and run-ownership boundaries independently; see
[To-do lifecycle verification](../testing/agent-todo-lifecycle.md).

## Exact scheduled messages for every agent

`schedule_message` saves the exact agent-authored content for later delivery. Its
home is the existing scheduled tasks/Triggers surface; the in-context doorway
is asking the agent in its conversation. `list_scheduled_tasks` includes the
saved text and next delivery, and `cancel_scheduled_task` stops it. Replace a
saved message by cancelling and saving a new one; `schedule_task` amendments
cannot silently change the exact delivery into an instruction prompt.

The four scheduling tools (`schedule_message`, `schedule_task`,
`list_scheduled_tasks`, `cancel_scheduled_task`) are intrinsic to every agent,
including delegated workers. Saving a message requires a trusted human
authorizer carried by the run. Customer/website and ticket-work confinement
remain structural boundaries. Ordinary per-agent denies, registry switches and
temporary catalog selections cannot remove them. Their schemas remain active
in the tool catalog at startup, resume and release. Run-specific structural
withholding and destination/owner/team checks still apply.

No count of schedules refuses another. Once a person holds 25 active schedules
with an agent, a further `schedule_task` or `schedule_message` waits for that
person's Approve on a card in the conversation it came from (the agent owner's,
for a run nobody started), because loop detection only catches identical calls
and unattended runs continue on their own (`worker/src/run/schedule-count-gate.ts`).
A one-off that has run is `done` in `list_scheduled_tasks`, as it is on the
agent's Triggers tab, and is not counted; `schedule_task` with its id and a new
time makes it live again ([done schedules](done-schedules.md)).

Message text preserves whitespace and Unicode; detected credentials are redacted
before saving, and the tool result explicitly reports that change.

A recurring message requires the recipient's explicit IANA timezone. For
07:00 local time use `cron: "0 7 * * *"` with that timezone; DST follows the
recipient zone. Ask when that zone is unknown. A one-off requires an absolute
ISO timestamp with an offset. Different recipient timezones require separate
recipient conversations and schedules: one shared channel message appears once
for everyone. Neither operation infers local time from the server clock.

The existing leased AgentTrigger scheduler and fire-time admission dispatch
messages without inference. No visible message exists before its occurrence
is due. The occurrence receipt, message, disclosure basis/private conversation
lineage and publishing outbox commit together. Delivery retries reuse the
occurrence receipt, and realtime replay uses a deterministic publishing key.
Push notifications use the existing live membership, disclosure and preference
checks. Stopped workers recover overdue occurrences through the same scheduler
and retry paths. A cancelled schedule produces no future occurrence.

Focused verification: export an exclusive migrated `DATABASE_URL` and run
`pnpm exec turbo run test:scheduled-messages --filter=@nessie/worker --concurrency=2`.


Authorized system updates reuse `persistScheduledAgentMessage` in the worker.
The caller resolves and rechecks the human recipient, selected team, agent and
private destination first, then passes a stable receipt UUID as `messageId` and
commits its receipt in the same transaction. The helper persists the assistant
message, disclosure lineage and realtime publishing outbox; `push: 'none'`
provides quiet in-app delivery, while the default `normal` uses the existing
push entitlement/preference checks. It grants no authority by itself and
never interprets or composes content. Producer-specific batching, presence and
quiet-hour policies remain with their producer. Personal Assistant messages
use the existing team-scoped PA home; another selected agent uses its own DM.

Runtime cron calculation requires `cron-parser >=5.10.2`. The earlier 5.5.0
version skipped a valid 07:00 occurrence on the spring DST transition when
computed before the clock change. The focused gate pins both spring and autumn
07:00 recipient-local results and weekday scheduling.


## Ordinary agents managing their own triggers in chat

On a person’s own live composer turn, a shared agent holding `project_operator`
may use project discovery and trigger CRUD in its direct conversation. It may
manage only its own triggers and target only live channels in the selected team
that it already belongs to. The same grant, binding and person-authorship facts
are re-read at each call; unattended, relayed and borrowed turns receive no arm.
Project-channel setup retains its existing project limits. Project structure
readback includes connected board source IDs and write mode so agents configure
real sources rather than inventing event names or identifiers.
Create, retarget and resume require a live binding. Pausing or deleting a rule
in the selected team remains possible after its target was archived or unbound.
What the person asking can read may become their trigger instructions; a
source they may not read, or a run with nobody asking, still blocks that write
([requester authority](disclosure-boundaries/requester-authority.md)), and
recall containment remains.

- **`email_account_update` is the mailbox's Edit.** It calls
  `updateMailboxConnection`, the function behind the account page's and the
  Clients channel's **Edit**, on a live requester's turn. Its schema carries no
  password and no mail server: a stored password is only ever sent to the hosts
  it was proved on, so a new password or a move to another server is the
  person's own step in the form the result links to
  ([editing a connected mailbox](connected-mailboxes/private-accounts.md#editing-a-connected-mailbox)).
