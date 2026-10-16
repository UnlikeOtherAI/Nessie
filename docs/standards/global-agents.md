# Global agents, specialist delegation and agent_handoff

Authoritative standard, moved verbatim out of [`AGENTS.md`](../../AGENTS.md)
so it is read when the work touches this area rather than loaded into every
session. `AGENTS.md` carries the one-line invariant and points here; **this
file is the rule**.

Reusable teams of ordinary designed agents have their separate relationship,
invocation and diagram contract in [specialist teams](specialist-teams.md).
`agent_handoff` remains the doorway into a built-in agent's conversation.
The Delivery Manager's bounded background lead and Designer assignments follow
[outcome-led cooperation](outcome-cooperation.md). They use per-requester
conversations and existing return queues without widening identity-tool access.

- **A global agent is a blueprint in code, one row per organisation, and a
  single-agent DM.** App-provided agents (the Agent Designer is the first) live
  in a registry in `@nessie/team-admin`; `ensureGlobalAgent` instantiates
  each as one `systemManaged` row per organisation, keyed by `Agent.systemSlug` —
  unique on `(organizationId, systemSlug)` with a CHECK requiring `systemManaged`
  AND a non-null `organizationId`, so a cross-org vendor row is a database
  impossibility and a display name is never again the discriminator. The ensure function is
  `ensurePersonalAssistantAgent` verbatim in shape, with tool policy merged
  under `acquireAgentToolPolicyLock` *after re-reading the row* so a targeted
  grant committed in between survives, and the blueprint's own policy passes
  `assertGenericAgentToolPolicyInput` like user input: vendor config is not
  authority. Its home is a per-user, **per-team** private DM keyed
  `gagent:{slug}:{orgId}:{userId}:{teamId}` (`globalAgentHomeKey` in
  `@nessie/schemas`, the one module every home and DM key is spelled in),
  admitted by the channel-surface CHECK under its own `system_agent` type
  (never a widened pattern — the `extagent:` lesson) and held to exactly its
  encoded member (owner at **segment 4**, the team last so that position
  holds) by the deferred home-membership trigger. It hangs from that team's
  hidden "Global Agent System" team, which lives under the team's own
  channel-root project like every system team (`ensureSystemTeam`;
  [team-model](team-model.md) → "The exceptions"), so no project deletion can
  take it and no other team reaches it: a person in two teams has a home in
  each, and what they say in one is never in the other.
  The bootstrap clears both `archivedAt` and `deletedAt` on the DM it ensures:
  nothing legitimate stamps a system channel, so either is collateral.
  Sole membership is what makes `effectiveUserId =
  poster` and the single-candidate fast path safe, so it must hold at rest. Three
  refusals keep it true: no agent binds into ANY system channel
  (`bindAgentToChannel`, both routes, the PA tool; `canModifyChannel` likewise
  refuses rename, archive and re-membering), `createAgentTrigger` refuses a
  `systemSlug` target (a scheduled run re-arms its creator's identity), and
  `assertGlobalAgentRunPlacement` admits, before any inference, only the home DM
  or an ordinary channel the agent is genuinely bound to. A global agent IS
  placeable in ordinary channels — and so in projects, whose reach is their
  channels — under the ordinary bind gates: the refusal narrowed from
  `systemManaged` to the Personal Assistant (its own presence path) and
  external-agent products, and `surfacePolicy` moved to `shared` so the stored
  row stops claiming DM-only. A shared room is advice-only: the
  identity-delegated tools stay gated on the agent's own home DM, so it never
  acts as whoever happened to speak. Reachability is the point of the tier:
  `listAgentsForUser`'s
  `includeSystemManaged` arm is `{ organizationId, systemManaged: true }` and no
  longer channel-gated: an app-provided agent nobody can find is the
  unreachable-capability defect Rule zero names. Finding one has to lead
  somewhere, so it renders **the ordinary agent page with nothing to change** —
  the same page, filtered to About, Instructions, Access and Settings under a
  "Provided by Nessie" note — never a second read-only view beside it, while
  `isAgentAccessibleToActor` stays untouched:
  status, activity, messages and children still 404, a global agent's activity
  spanning every member's private DM. `docs/global-agents.md`; spec:
  `docs/plans/2026-09-02-agent-designer-global-agent.md`.
- **Dashboard Designer's integrated workspace owns its scheduled updates.**
  Each dashboard has one public-by-entitlement channel with one designer thread,
  outside the ordinary channel directory. Its self-scheduling tools capture the
  human authorizer and selected team, force that dashboard's destination, and
  recheck live dashboard access at fire time. This is the one blueprint declaring
  `allowsSelfTriggers`; generic global-agent trigger creation remains refused.
  Identity-delegated tools still require an interactive turn in the specialist's
  private home. Shared authoring, public HTTP acquisition and explicitly granted
  Browser/DeepWater capabilities use their existing narrower authorities; they
  do not gain that private identity-tool lane. See
  [dashboard capabilities](../dashboard-agent-capabilities.md) and
  [conversation lifecycle](../dashboard-conversations.md).
- **A capability can be moved to a specialist without being deleted.**
  `BuiltinToolDefinition.identityDelegatedOnly` narrows `personalAssistantOnly`
  to the identity-delegated arm alone — `agent_create`, `agent_read`,
  `agent_update`, `agent_tool_catalog`, `agent_avatar_generate`,
  `agent_avatar_update` are reachable only
  by a blueprint that declares them, in its own home DM, on an interactive human
  turn. Not even a Personal Assistant: it keeps the operational verbs on existing
  agents and hands over with `agent_handoff`, the design catalogue being large
  and belonging in one agent's context. A flag that removes an arm — the tool
  *omitted* from the PA's schema, not offered and denied — is the honest
  mechanism; deleting it would take it from the specialist too.
- **"This run delegates to its requesting person" is ONE predicate, and the
  identity-tool gate widens by exactly one arm.** The worker keyed delegation on
  `agentKind === 'personal_assistant'` in five places — memory scopes, realtime
  narrowing, reply attribution, the trigger binding waiver, the acting-member
  helpers — because the PA was the only delegate. A global agent is
  `agentKind: 'shared'` and delegates as completely, so all five would have
  treated it as ordinary with no failing check anywhere.
  `runDelegatesToRequestingPerson` (`worker/src/run/delegated-identity.ts`) is
  the one answer: the PA in its own DM, or a `home: 'per_user_dm'` blueprint in
  its own home DM, derived from agent kind + `systemSlug` → blueprint + the
  destination's `systemChannelType`/`dmKey`, never content. Both arms are
  surface-keyed — a PA presence in a shared room still carries its owner's
  identity, so the exemptions key on the surface, never the kind. Memory
  containment and realtime narrowing moved onto it; reply re-attribution and both
  *binding* waivers stay PA-only. `personalAssistantOnly` gains one arm
  beside the PA's: the blueprint's `identityToolIds` lists that id, the run is on
  the agent's own home DM, and `payload.interactive === true` with a live human
  requester whose id equals the stamped `effectiveUserId` — resolved **once** at
  run setup and passed to BOTH `resolveAgentTools` (the schema omits them, never
  offer-then-deny) and `authorizeToolCall` (a stale schema cannot be exercised),
  never to a delegate sub-agent. That interactive arm is the second of two locks
  with the `createAgentTrigger` refusal: remove either and an unattended run
  reconstructing an absent creator's `effectiveUserId` creates agents and
  channels as that person. Delegated reads it opens feed the disclosure sink.
- **An executor grant to an agent is whole-suite, never a per-operation pick by
  an agent.** If an agent has access to an executor, it has access to the whole
  suite of things available on that executor:
  `{ kind: 'agent_executor_grant'; agentId; state }` covers every operation key
  the executor's **active** capability revision names, intersected with
  `IMPLEMENTED_EXECUTOR_OPERATION_KEYS` and **excluding `workspace.promote`**,
  whose daemon path is real but which stays out of every model-facing toolset
  because only a person may issue a reviewed promotion. The stored change names
  no key: the set is derived at apply time
  (`resolveExecutorWholeSuiteOperationKeys`, over the one derivation
  `executorWholeSuiteOperationKeys` in `@nessie/schemas`), so a prepared change
  cannot grant an operation the reviewed revision does not offer.
  **"Active" means the LATEST revision, and only when its `reviewStatus` is
  `active`** — the definition `executor-binding.ts` and `executor-commands.ts`
  enforce, shared as `latestActiveCapabilityRevision`. Reviewing a revision
  never demotes the one before it, so superseded `active` rows persist: a
  reader that merely filters on status grants against a policy the daemon will
  refuse, and tells the person authorising it that a dead revision is live.
  **A revoke clears every grant row the agent holds on that executor, not the
  live policy's keys** — those two sets diverge the moment a revision narrows,
  and clearing only the live set leaves the dropped keys at `allowed`, dormant
  now and effective again the day a later revision re-adds them, with no
  confirmation and no fresh verification. For the same reason the
  no-live-policy refusal is an *allow* rule only: disabling an executor's last
  reviewed revision must never strand a grant with no way to take it back. An allow
  requires fresh verification exactly as one operation does, and confirming
  updates both halves — the logical executor tool policy first, so a failure is
  fail-closed — for every key in the set.
  **The two halves are scoped differently, and a revoke must respect that.**
  The logical tool policy is ORGANISATION-wide — one `executor.<operation>`
  registry entry, never a per-machine projection, because the machine is chosen
  later by the availability authority (`ensureExecutorLogicalTools`). The grant
  row is the per-machine half. The binding gate reads the policy entry with no
  executor dimension, so switching it off on a revoke withdraws the agent from
  EVERY executor, not the one whose owner withdrew consent. A revoke therefore
  disables the shared entry only for operations the agent holds nowhere else
  (`executorOperationKeysHeldElsewhere`), and that query excludes the executor
  being revoked, whose rows are still `allowed` at that point because the
  policy half is written first. Revoking a laptop once cut an agent off the
  server it was still granted on, and recovery needed a fresh prepare, confirm
  and password on the other machine. The per-operation kind and its tool
  stay: a *person* may still pick one capability on the Computers page. What no
  agent may do is issue that pick, because one confirmation per operation key
  is how an ordinary "let the researcher use my Mac" became a dozen reviews.
  `docs/global-agents.md`.
- **A grant is standing; reach is per run, and only a person opens it.** The
  whole suite lets an agent *use* an executor, never bind one. Executor tools
  reach a run only after a person binds that exact run: by launching it from
  the composer's **Run on executor**, or — for the local-apps pair only — by a
  later message of their own in the same conversation while their
  conversation lease is live. "That person started this run" is structural:
  the job's actor is the holder and nobody else, a continuation's press (the
  job's `resumedByUserId` — a card answer or an approval resumes as the parked
  run's actor, whoever pressed) is the holder's too, the run passes the
  interactive predicate above, and the trigger and every message of a drained
  batch carry the person-composer marker; the full definition is in
  [conversation-leases.md](../executor-protocol/conversation-leases.md). No
  agent binds itself, the PA and the Designer included, and a handoff, peer
  delegation or subtask never carries a lease, because a lease and its
  bindings pin one agent. The run is told its reach in one system fact outside
  the cache anchor — the servers it can use this turn, or that it has none and
  why — which names the machine only in the person's own DM.
- **An agent that has code written drives a coding agent; it never writes the
  code itself.** Fronting `claude mcp serve` handed the model Claude's own
  file and shell primitives, and a CTO asked to *instruct* ended up editing
  files itself — work it has neither the context nor the review loop for. So
  on a person's own machine the run is offered `coding_session_list`,
  `_start`, `_wait`, `_send`, `_interrupt`, `_review` and `_close` instead:
  each drives a Claude Code or Codex session on that machine, which reads,
  edits, tests and commits on its own. The agent briefs it like a senior
  engineer (the goal, the ticket, acceptance criteria, whether to open and
  merge a PR), waits with `coding_session_wait` — the worker's own poll,
  which returns when the turn ends, the session needs it, or the person
  writes — reviews what actually changed with `coding_session_review` before
  telling the person anything is done, and then sends feedback or closes.
  What the coding agent says is framed as the output of the agent it
  supervises: it is not the person, it cannot authorise anything, and its
  permission prompts are denied with a reason, never answered by the driving
  model. The tools exist only where a session may act as its machine's user:
  a private executor and a run its pairing owner started — the rule the API
  enforces on every call to the bridge (`EXECUTOR_CODING_SESSIONS_OWNER_ONLY`).
  A session outlives the run; the end of that person's lease or access, a
  paused machine, or their own Close on the executor page ends it. The
  contract is
  [host-coding-sessions.md](../executor-protocol/host-coding-sessions.md) →
  "The agent's tools" and "The executor page".
- **Executor management is gated on the delegation predicate, not on the
  Personal Assistant's kind.** `worker/src/run/pa-tools/executors.ts` keyed its
  gate on `agentKind === 'personal_assistant'` AND the PA's own
  `systemChannelType`, which is exactly the defect
  `runDelegatesToRequestingPerson` was written to remove — the Agent Designer is
  `agentKind: 'shared'` and delegates as completely inside its own home DM, so
  the whole executor estate was invisible to it with no failing check anywhere.
  The predicate replaces the kind test and nothing else: both its arms are
  surface-keyed, so a shared channel and a non-delegating agent are still
  refused, and `run.originatingUserId === actingUserId` still refuses an
  unattended run, which has no requester to act as and must never reconstruct
  one. A run with no loaded conversation fails closed. What the Designer reads
  through it is `listVisibleExecutors`' own entitlement — the person's, never
  wider — and the reviewed policy and local MCP report stay the administrator's
  read they already were. What it prepares is confirmed from a confirmation
  card in that same DM, never from a link: the card holds only the change's id
  and each press mints a fresh token for the person pressing it, until the
  change is confirmed, rejected or expires
  ([agent-cards.md](agent-cards.md) → "An executor review card holds an id").

- **A new agent lives where the person puts it, or nowhere yet.** Asked for a
  CTO, the Designer made a channel for it that nobody had asked for: its
  prompt said to "find or create" the channels the work happens in, the
  handoff summary named "the channel it works in", and the proposal card
  required "the channel it will work in" — so Accept, which builds exactly
  what the card says, built a room. The persona
  (`global-agent-blueprints.ts`) and the card section
  (`proposalCardSection` in `global-agent-catalogue.ts`) now say where an
  agent lives: the existing channels the person named, or nowhere yet, and
  the card's "Lives in" field reads exactly "nowhere yet — add it to any
  channel" when none was named. An agent with no binding is finished, not
  half-built — with one exception the persona states: an agent whose work is
  a project's board is lent its `ticket_*` tools only in a channel of that
  project it is bound to (`resolveProjectDelegatedToolIds`), so unplaced it
  holds grants no run ever lends. Such an agent lives in at least one existing
  channel of that project: the Designer asks which, or says plainly that its
  board tools do nothing until someone adds it to one. `channel_create` stays
  in the Designer's toolset and `identityToolIds` for a person who asks for a
  channel; it is never a default step. Pinned by
  `packages/team-admin/test/agent-designer-blueprint.test.ts`, the catalogue
  test and the proposal-card fixture suite (`admin/e2e/agent-proposal-card`),
  which renders both placements — the unplaced one a researcher, whose job
  needs no room, with no `#` anywhere on its card.
- **A tool policy is a sparse override map, not an allowlist.** Omitted keys
  retain their catalogue defaults on creation and remain unchanged on update.
  Enabling a research tool does not disable other tools. The Designer reads
  `agent_tool_catalog`, writes explicit false entries for requested restrictions,
  and verifies the resulting access before claiming that only named tools are
  enabled. Protected grants retain their separate admission and mutation path.
- **The Designer hands a person links, and its tools hand it data.**
  `agent_create`, `agent_bind_channel`, `agent_list`, `channel_create`,
  `project_create`, `project_list`, `team_create`, `agent_trigger_create`,
  `agent_trigger_list` and `agent_trigger_update` answer with markdown links —
  `[CTO](/admin/agents/<id>)`, `[#sales](/channels/<id>)`,
  `[Marketing](/projects/<id>)`,
  `[Daily digest](/admin/automations/triggers/<id>)`,
  built by the `format…MarkdownLink` helpers in
  `worker/src/run/pa-tools/tool-output.ts` — and `portrait: none (reason:
  "…")`, never `agentId=`/`channelId=`/`projectId=`/`triggerId=` pairs or an
  instruction addressed to the model. It relayed both verbatim: the person
  read UUIDs and "give them this reason word for word". A later call takes the
  id from the link's last segment, and the model is told so — in the
  Designer's prompt and in each of those tools' own descriptions — rather than
  left to guess; every tool that takes one of those ids takes it exactly as
  before. Trigger and agent links once shared one prefix, and
  `agent_trigger_create` prints the trigger's before the agent's, so the
  prompt and the descriptions name the agent's as `/admin/agents/<id>` and the
  trigger's as `/admin/automations/triggers/<id>`, and say a trigger link is
  never an agent's. A team has no page to link, so
  `project_create`, `project_list` and `team_create` name it as
  `"Core" (teamId=<id>)` — the one raw id they still print, because
  `channel_create` takes it — and `project_create` keeps it in its result so
  that call never depends on the model still holding its own arguments.
  Real-row tests parse the id out of a result and make the next call with it:
  `agent_create` → `agent_bind_channel`, `project_create` → `channel_create`
  (project and team both read from the result), `agent_list` →
  `agent_update`, and `agent_trigger_create` → `agent_trigger_list` →
  `agent_trigger_update` (`worker/test/db/designer-agent-placement.test.ts`).
  `project_create`'s "no second channel unless asked" (its description's rule
  and the prompt's) and `channel_create`'s next steps (its description's) are
  no longer lines in their results. `agent_bind_channel` and
  `agent_trigger_create` read the names they link, so each stamps those names
  exactly as `agent_list` stamps them; `agent_trigger_create` reads the room's
  through the caller's own `buildVisibleChannelWhere`, because
  `createAgentTrigger` checks only the agent's binding and resolves a thread's
  room itself — an owner outside a private room gets
  `[#channel](/channels/<id>)` and no stamp. `agent_trigger_delete`,
  `agent_unbind_channel` and the `channel_list`/`channel_find` reads still
  print raw ids. `agent_avatar_generate` reports a pinned style as
  `style: pinned at the <scope> level; the requested "…" was not applied`
  rather than "Say so". Quoting the portrait reason, reporting a pinned style
  and never showing a raw id are rules in the Designer's own prompt, where
  instructions belong.
- **A ticket-driven agent is set up from the project's real structure, and a
  refusal names the field.** `project_structure_read(projectId, agentId?)`
  (`worker/src/run/pa-tools/provisioning-structure.ts`) is the Designer's read
  of what a project is made of: its boards with every column and category,
  the live ordinary channels in it the person can read
  (`buildVisibleChannelWhere`) with their visibility and whether the named
  agent is in each, and the document spaces they can read (the knowledge
  viewer `kb_list` reads with) with their top-level folders (`kb_list`'s
  version gate). It is `identityDelegatedOnly`, like `agent_read`: it acts as
  the person in the home DM and a project they are not in reads as missing.
  The persona sets such an agent up in order — the agent, then a public
  channel of the board's project, then the `ticket_changed` trigger from those
  names — and drafts the trigger's sectioned instructions, from a neutral
  example, never promising a machine (none does ticket work before T4 of
  [the ticket-driven agents plan](../plans/2026-09-23-ticket-driven-agents/overview.md)).
  The catalogue's trigger section is generated from the typed trigger config
  union (`describeAgentTriggerTypes`, `packages/schemas/src/trigger-configs.ts`),
  as the agent tools' `type` enum and config prose are, and its ticket-work
  facts say only what ships; board tools reach a project's board on a
  person's turn in its channels or when a `ticket_changed` trigger wakes the
  agent there. `agent_trigger_create` and `agent_trigger_update` relay a
  ticket trigger's field-level refusal as it is and, on success, say back the
  board as a link and the columns it resolved by name and category. The
  proposal card gains a "Starts work when" field for such an agent. Pinned by
  `worker/test/db/designer-ticket-trigger.test.ts`, the blueprint and
  catalogue tests and the proposal-card fixture suite. The trigger rules
  themselves are [ticket-work.md](ticket-work.md)'s.

- **`agent_handoff` passes the person, and its bounds are structural.** Any
  agent may hand a conversation to a global agent: a hidden server-authored
  `system` brief — the trigger-kickoff mechanism, never the integration
  handoff's `role:'user'` message rendering model text as the person's own
  editable words — into the *requesting person's* home DM, plus one doorway
  message in the origin room. The requester is the **actor**, never
  `effectiveUserId` (a PA presence carries its owner's while another member
  asks); with `interactive === true` and a live membership re-read, that also
  refuses every unattended, trigger, subtask and agent-authored run. Bounds are
  **withheld, not asserted**: the tool is omitted from any `systemSlug` agent's
  schema and from `spawn_subtask` children in `authorizeToolCall`, and one
  cooldown row per `(requester, slug)` converges retries and continuations onto
  the one briefing. The brief's basis subtracts **every scope the requester
  satisfies**, or the DM's only member cannot read its own specialist. Delivery
  is the one shared `deliverGlobalAgentBrief`, which claims the slot with
  `claimThreadRunOrPend` and stamps the brief's own action purpose,
  `global_agent.brief` (`GLOBAL_AGENT_BRIEF_PURPOSE`). The purpose is what lets
  a brief that pends behind a busy DM **drain alone**. Folded into an ordinary
  batch, only the latest row drives the run and a hidden `system` row is never
  history, so the brief would be lost behind the person's next message.
  `docs/global-agents.md`.

- **A hidden kickoff that carries its own requester drains alone.** When the
  target slot is busy, `drainPendingThreadMessages` batches ordinary pending
  rows, and a batch runs under its *latest* row's prompt, actor context,
  principal, trigger and reply root. That is right for chat turns and for
  scheduled "check for work" kickoffs. It is wrong for any kickoff whose
  payload and identity are its own. `DRAINS_ALONE_PURPOSES` in
  `packages/db/src/thread-serialization.ts` is the one list of those purposes:
  `agent.peer_delegation`, `task_set.delivery` (a task set's receiver
  delivery, under its owner and `task-set:<id>` correlation),
  `mailbox.delivery` (any other agent mail, including plan and workflow step
  mail, whose follow-up is also linked to its step through the pending row's
  `mailboxMessageId`), `global_agent.brief` and `ticket.work`
  (`TICKET_WORK_PURPOSE`: a ticket's work-record wake, which acts as the agent
  with no effective user, so a person's message is never consumed by it).
  Each such row becomes a follow-up run of its own, in arrival order, and
  ordinary rows before it drain as their usual batch. The purpose is already
  in the pending row's stored actor context, so no column marks it. A new
  kickoff of this kind — a delivery, a wake, a brief — adds its purpose to
  that set in the same change. `worker/test/db/task-set-delivery-drain.test.ts`,
  `worker/test/db/agent-handoff-drain.test.ts`,
  `worker/test/db/mailbox-step-delivery-drain.test.ts` and
  `packages/db/test/thread-serialization-ticket-work.test.ts`.

- **Every path that starts a run in a single-member delegated system DM stamps that member as `effectiveUserId`, or the run silently loses its identity tools.** The gate above requires `effectiveUserId === actorId`, and an unstamped run does not fail: it resolves no requester, the tools are absent from the model's function set, and the agent truthfully reports it cannot create anything. The stamp lived inline in `thread-message-create.ts` and was missing from the agent-card press, so a *typed* message worked while a button press did not — in the one agent whose whole style is card-driven. `isDelegatedSystemDmChannelType` and `withDelegatedSystemDmIdentity` are now ONE definition in `@nessie/schemas` (the predicate had existed twice, once per process, each copy warning that the other must not drift), and `enqueueOrchestrateDecide` (`packages/db/src/queue.ts`, shared by the API and the worker's `send_message` tool, both of which wake the same `orchestrate.decide` topic) resolves the destination channel itself and applies it, so every human-turn wake path is correct without its author knowing this rule exists; a caller-supplied `systemChannelType` is exactly the argument a new path forgets. `enqueueRunExecution` gets no such chokepoint — its callers build actor contexts from six provenances and a blanket stamp would guess whose identity is in play — so each call site is classified `stamps`/`inherits`/`unattended` in `api/test/delegated-system-dm-enqueue-sites.test.ts`, which fails until a new one records a verdict. A resumed run is the case worth naming: a `wait: true` card parks its run and the press resumes from the *parked* run's actor context, so `run-resume-core.ts` re-asserts the destination's rule rather than trusting what it inherited. `docs/global-agents.md`.

## Detail

## Bounded ordinary-agent project collaboration

Ordinary shared agents do not wake one another by posting a chat message: the
channel orchestrator accepts human turns only. Any member of the project may
explicitly grant an ordinary agent `agent_peer_delegate` and the selected
project ticket tools. On a live project-channel turn, or a bounded durable peer
delivery from one, the worker re-reads the original requester. Peer delegation
and board creation require `canModifyProject` (any member of the project, or
an organisation owner or admin); ticket operations mirror
the existing live project-access gate. The target must be a
non-system shared agent already bound to that exact channel. The durable mailbox
row carries the requester capability, a maximum depth of four, and the source
basis from the delegating run; ordinary mailbox traffic has none of those. On
delivery, the mailbox service validates that durable basis, stamps it onto the
peer's prompt and run, and the usual reply-basis predicate re-evaluates current
audiences and disclosure grants when the coordinator's output is read. This
permits a researcher/coordinator review cycle without turning agent-authored
messages into unbounded orchestration, widening a source audience, or letting
ambient session scope decide what project an agent can change.

Peer deliveries use the authorized destination channel's project and team
attribution and retain the original human as the effective user. Their durable
mail also carries that action's captured UOA subject/org/team/epoch tuple only
as immutable run provenance: it is neither a credential nor a local identity
record, and Ledger revalidates it against the original human's live link at
admission. Missing or malformed provenance fails closed. When a target thread
is busy, peer briefs drain one at a time in FIFO order: a later schedule or
another peer cannot replace the selected hidden message, requester, or source
basis. Task-set receiver deliveries and global-agent briefs follow the same
rule (`DRAINS_ALONE_PURPOSES`, above). A terminal peer failure posts one useful result through the ordinary run
lifecycle for the waiting conversation; it does not retry or acknowledge itself.

An automatic continuation keeps the originating run's reply placement, so every
part remains visible in that same conversation and reloads the checkpoint keyed
to that placement. It does not create a second peer protocol or alter the
captured requester, UOA provenance, or disclosure basis.

The same project-channel binding is re-read for every delegated ticket call.
Content-bearing ticket, board, and checklist writes share
`assertProjectWriteDestination`: they refuse material the run consumed from a
scope the destination audience does not imply. Task-owned Checklist steps use
only ticket entitlement and never read an agent's private to-dos or templates.
The lendable set is `PEER_PROJECT_TOOL_IDS`; it now includes
`ticket_labels_read`, `ticket_label_create`, `ticket_comment_list`,
`ticket_comment_add`, `ticket_attachment_list` and `ticket_attachment_add`,
but not comment edit/delete or file removal. The full ticket tool list is in
[`docs/global-agents.md`](../global-agents.md) → "Project tickets from the
Personal Assistant"; the comment, file and label invariants are in
[ticket-activity.md](ticket-activity.md).

A lent tool is one the agent's policy sets `true`
(`resolveProjectDelegatedToolIds`); an absent key lends nothing. So every
catalogue that tells an author how to grant a tool treats a
`projectDelegatedOnly` builtin as allow-mode, off by default, exactly like an
explicit grant: the agent page's own catalogue
(`admin/src/facades/designer/tool-catalog.ts`, behind its Access tab and New
agent) and the member-safe projection
the Designer's prompt and `agent_tool_catalog` render
(`loadAgentToolCatalog`, which also marks each one `projectChannelOnly`). A
catalogue that derived the mode from `requiresExplicitGrant` alone told the
Designer these tools were "on by default", and it built a board-owning agent
without a single ticket tool. Only `ticket_board_create` is also
`requiresExplicitGrant`, so it alone stays with the owner grant verbs; the rest
are ordinary policy keys `agent_create` and `agent_update` accept.

A lent tool that takes a `projectId` does not require one: omitted, it is the
channel's project (`ticketProjectIdFor` in
`worker/src/run/pa-tools/ticket-context.ts`), which is the only project
`projectFor` lets a shared agent touch anyway. The agent holds no
`project_list`, so no refusal it can receive points there — a named project
elsewhere is refused with "omit projectId", and a requester who cannot open the
project is told exactly that. Do not "fix" a missing id by having the agent
call `channel_list`: it names a channel's project, never its id. (Listing
channels does not stamp the run's disclosure basis; reading a channel's content
does, and that stamp blocks the project write.) The Personal Assistant works
across projects and still names one.

**Unattended runs never reconstruct a requester — and the one unattended run
lent these tools acts as its agent instead.** A `ticket.work` run (a ticket's
work record waking its agent, [ticket-work.md](ticket-work.md)) has no
person behind it and no `effectiveUserId`: not the mover, not the trigger's
author. `isProjectDelegatedRun` admits it by its own arm — a shared agent
whose run serves a work record of the channel's own project, still bound to
the channel — and lends it only `TICKET_WORK_PROJECT_TOOL_IDS`, the tools
with an agent path, that its policy grants. They resolve the agent itself as
the acting member (`resolveTicketMember`), reach the project only through
that binding, and write through an `AgentTaskActor` credited `agent:<id>`
with the run; `requireActingUserId` is never consulted, so every tool that
needs a person — identity tools, setup verbs, the rest of the peer set —
refuses as it does on any unattended run, and schedules and mail, which would
fall back to the agent's own authority, are withheld and refused outright.
Standing machine access changes none of this: its author is read only by the
standing-policy binder and its dispatch fence, which bind the machine for the
author as its pairing owner and never put them in the run's actor context
([ticket-work-machine-access.md](ticket-work-machine-access.md)).
That is the two-lock rule's shape for ticket work: the arm admits only the
agent's own reach, and no path to a person's exists to be opened.

**Operator verbs are for the live requester only — the two-lock rule's third
application.** An ordinary agent holding the explicit `project_operator` grant
(a CTO setting up projects and flows) reaches `project_create`,
`channel_create`, board columns, document spaces, its own triggers and the
workflow writes through a third `personalAssistantOnly` arm. The first lock is
admission: `resolveRunProjectOperatorToolIds` opens the arm only for a user
actor's interactive turn with **no action purpose**, `effectiveUserId` absent
or the actor, in a live ordinary project channel (never an organisation-wide
one) the agent is bound to — and only when the turn is **the person's own**:
the message the run answers, and every message a drain folded in, is their own
composer message in that conversation, and a Continue, a card or approval
resume or a Restart was their own press. So a trigger fire, a schedule
reconstructing its creator, a `ticket.work` run, a peer delegation, a Restart
of a webhook run or of somebody else's, a card somebody else answered and a
drain that mixed in another member's message all get an empty set, and a
sub-agent is never handed one. The second lock is the call: each handler
re-reads the same facts from live rows (`assertProjectOperatorCall`) before
acting as the person, so a stale schema or a grant revoked mid-run opens
nothing. Authorship still grants nothing: a
trigger the operator creates records its author, runs as ever, and its machine
access stays the machines' owner's to set up. The rules are in
[personal-assistant-tools.md](personal-assistant-tools.md) → "The
project-operator capability".

A run lent any of these tools that writes recalls memory under project-write
containment: only organisation and same-project material, never a thought fed
by a private conversation (`requiresProjectWriteRecallContainment`,
`worker/src/run/execute/memory.ts`). Otherwise a memory of the requester's DM
put that DM in the run's basis before its first action and the write gate then
refused every ticket write. Its memory and history searches go deeper
(`CONTAINED_RECALL_DEPTH`) and keep the normal count of what passes, so the
narrowing does not leave the recall short. Every other contained run judges its
recall the same way against its own room rather than the project
(`recallLineageGate`). The rule and its trade-off are in
[disclosure-boundaries.md](disclosure-boundaries.md).

Moved verbatim out of the former `AGENTS.md` → "Global agents — one blueprint, one row per organisation".


App-provided agents (the **Agent Designer**, `agent-designer`, is the first) are
blueprints in `@nessie/team-admin`, instantiated by `ensureGlobalAgent` as
one `systemManaged` row per organisation keyed by `Agent.systemSlug`, reachable
through a per-user, per-team private home DM
(`gagent:{slug}:{orgId}:{userId}:{teamId}`, `systemChannelType='system_agent'`,
one member and one binding, both database facts). Bootstrap runs beside the
PA's at login and user provisioning but **best-effort**
(`attemptGlobalAgentsBootstrap`) — a global agent must never lock anyone out.
**Both tiers are one row per organisation, so every team of an organisation
has them; what a login or a team switch provisions is the person's home DMs
in the team they entered.** A person's first entry into an organisation is not always a login:
a team switch, a team or organisation they just created in-app, an accepted
invitation and an adopted refresh drift all land through `materializeUoaTeam`,
and a local-mode `POST /api/auth/switch-context` can cross organisations too —
so the same bootstrap runs there, best-effort for both tiers, because the
upstream credential is already consumed and the switch must land
(`attemptSystemAgentsBootstrap`, `api/src/services/system-agents-bootstrap.ts`,
which is also the one function the four login and provisioning sites call as
`ensureSystemAgentsForMember`). Before that, a brand-new team created as a new
organisation had no Personal Assistant and no Agent Designer until the person's
next interactive sign-in. Pinned by
`api/test/uoa-team-switch-system-agents-db.test.ts`. Invariants — the CHECKs, the ensure/policy-merge shape, the
binding, trigger and run-placement refusals, the un-gated list arm, the
delegation predicate with its one-arm identity-tool gate, and the handoff
bounds: stated above. The mechanics —
the Designer's toolset and shared reads (the three executor verbs included),
the generated capability catalogue and its executor section,
`agent_handoff`'s delivery, the sidebar's second face, the address book and
the read-only agent page: [docs/global-agents.md](../global-agents.md). Spec:
[docs/plans/2026-09-02-agent-designer-global-agent.md](../plans/2026-09-02-agent-designer-global-agent.md).

**Direct messages lists conversations, not a directory.** Every DM channel there
is provisioned before anybody speaks — a person's DM, a private agent's home, a
global agent's home the moment the account exists — so listing provisioned
channels made the section a roster of the team, with the Agent Designer
pinned in it from day one. A row appears once its channel carries a message,
plus the channel the viewer is standing in, so opening a fresh conversation
never pulls its own row out from under them
(`admin/src/layouts/admin-shell/sidebar-dm-lists.ts`). **A person's DM row then
lasts `DM_QUIET_DAYS` — 14 — from the last thing said in it**, because a list of
everyone they have ever messaged is the roster again a year later; messaging
that person again brings the row straight back, since the only thing that ages
out is the row. The channel, its history and its URL are untouched, and every
door back to it (the section's `+`, a project member row, any `useNavigateToDm`
caller) resolves that same DM through `POST /api/dm/:userId`. Two facts outrank
the window because hiding the row would cost the reader something: the channel
they are standing in, and a DM still holding unread messages. Agent DMs keep the
plain "has a message" rule — `ChannelRecord.lastMessageAt` is the default
thread's only, so an agent DM busy with conversations reads as silent and would
age out while in daily use (`docs/plans/2026-09-08-agent-conversations.md` →
Later). **The viewer's own DM is the one exception: always listed, directly
below the Personal Assistant — first in the section when the PA is starred —
and marked "you"** — before its first message and however long it has been
quiet, because it is where a person keeps notes to themselves and nobody else's
activity ever surfaces it. Starring themselves moves the row to Starred like
anyone else's. Selecting it before it exists provisions it through the same
`POST /api/dm/:userId`, with the viewer's own id (`personRow` in
`channels-menu/rows.tsx`, shared with Starred). Starring is otherwise unaffected —
it resolves through the full people directory, because starring somebody *is*
adding them, and a starred person renders in Starred rather than here, so an
explicit "keep this" never depends on recency. **A starred DM is drawn in
Starred by the very row Direct messages draws for it** (`directMessageRow` in
`channels-menu/rows.tsx`) — the Personal Assistant, an app's assistant, an
agent with its picture and its conversations under it, a group, a person —
never a channel's `#`, and never under the project that stores the channel (a
private agent's home DM lives in its team's project,
`useVisibleStarredEntries`). A starred agent DM resolves to its agent before
anything is said in it, so the row never falls back to a bare room. The section's `+` owns the combined doorway: one
address book with people and agents side by side, where choosing one starts a
conversation. Agent creation has its own doorway: **Create → Agent** — from the
native phone sheet too — opens New agent (`/admin/agents/new`), where the person
explicitly chooses **Private** or **Shared**. Shared means organisation-visible
and inviteable to any normal channel; Private means owner-only and DM-only.
**Create → Message** opens the same address book rather than maintaining
another creation path.

## Designer discovery and communication

The conversational Designer, form sidebar, and shared-room advisory face use
the same `tool_catalog` contract. A bounded initial brief points to the
`agent-design` reference guide. That guide pages the current tool options,
model choices, computers, setup limits, and design workflow. A shared-room
read-only run can inspect that reference without receiving a write verb;
opening a person's private reference records its disclosure source. Callable
read and write operations remain subject to their own authorization.

When a person continues from New agent into the Designer's DM, the hidden
handoff carries the inline conversation as well as the unsaved form. The
Designer resumes the person's stated job even if the form is still blank;
it does not recite empty fields or model/provider identifiers. The New agent
intro asks for the work in ordinary language. A form-side model response with
no visible text reports an error instead of ending as an empty reply. The
Create mode does not show missing-form-field warnings; Configure shows those
beside the manual fields.

The callable tool catalogue distinguishes what an ordinary agent can receive
from operations this run can perform with the requesting person's authority.
It names every tool the organisation has and never drops one: a builtin
switched off in the tool registry is `turned_off`, a connected app's tool
awaiting review or switched off is `app_tool_inactive`, and a paired
computer's operation is `machine_operation` under Computers — granted with that
computer's access, never offered as a policy key (`loadAgentToolCatalog`), so
the Designer never tells a person a tool does not exist when it is only off.
Restricted tool labels never override the resolved callable toolset. Integration
schemas stay deferred even when Designer's blueprint grants them explicitly.

The Designer preserves accepted choices and completes creation and grants in
one workflow. Full DeepWater setup uses its bundle control; individual protected
grants follow the existing dependency checks. See the
[prompt review](../plans/2026-09-27-agent-prompt-review.md) for the remaining
workflow-guide and sidebar-discovery work.

Computer facts in the guide use the same ticket-work eligibility projection as
executor inspection. They retain pairing ownership, active capabilities,
per-turn spending limits and online state. Ordinary computer grants use the
Allow access card; separate standing ticket policies retain their own
verification. Signed capability reports activate automatically.

## System agent read projections

The shared agent record and compact directory distinguish ordinary agents from
system-managed singletons. Ordinary records require real operational facts.
System records omit `status`, `lastActivityAt`, `updatedAt`, `currentRunId`,
`currentToolName` and `currentToolStartedAt`; their schemas reject those fields.
The singleton's update clock can change when someone else's run changes status,
so it cannot stand in for a public configuration revision. Never invent idle or
timestamp values to satisfy a display type. Read-only configuration uses the
same existing agent page, with its operational sections absent.

Directory placement is the caller's selected-team, participant-readable
bindings through the existing channel predicate, including for administrators.
It must not expose another person's private home. Directory realtime patches
cannot reintroduce singleton operational fields; entitled per-conversation
working/presence projections remain separate and keep their existing authority.

The legacy unpaged full-agent wire cannot represent that truthful absence to an
already-open strict client. It therefore withholds system rows, preserving real
ordinary records. Such a client needs a reload for built-in directory/config
access. Current compact discovery, bounded built-in pages and exact configuration
reads retain those doorways. PA shell GET/bootstrap also omit the optional full
configuration summary; the internal voice reader retains actual instructions,
voice and style. See [shell read verification](../testing/interface-shell-reads.md)
for provenance, compatibility controls and the scoped acceptance state.

## Private internal checklists

The shared blueprint is configuration, not a working-state or permission owner.
Personal Assistant, Agent Designer, Dashboard Designer, Delivery Manager and
Project Manager have requester-private to-do instances and templates in their exact home DMs.
The trusted actor context supplies `principalUserId`; model arguments cannot
choose it. Queued/restored runs keep that actor context, and admission, prompt
facts, kickoff adoption and writes enforce the same home owner. Other members,
including administrators, receive no inventory or direct-ID access. Realtime
invalidations go only to the principal. Templates cannot change principal or be
copied into shared ticket checklists. Legacy unscoped records are inaccessible.

Personal template creation uses the same private route authority as its owner's
UI and saves active; ordinary shared-agent templates retain admin publication.
Ordinary agents also use requester-private checklist state in an exact
one-person agent home. The To-dos page joins the caller's private rows with
entitled team rows without granting other members or admins private access.
Ordinary agents can copy an active shared template into a new private instance;
an existing shared instance remains shared when addressed from a private home.
Private-source content never enters that shared row. Private template authoring
belongs to the home owner, while shared template administration retains its
existing admin gate.
Private prompt facts and tool receipts stamp the principal's user disclosure
scope. Agent-authored personal templates may reuse only that owner's user scope
and exact home channel, with private conversation sources authored by the owner
there. Other scoped material and unknown authors refuse the write. Shared
agent templates continue to refuse all scoped sources. The activity socket
subscribes to the authenticated user's scope so private progress invalidations
reach that user's To-dos tab and conversation cards.
Checklist tools are withheld in shared rooms or without a matching principal.
Global agents still cannot create schedules; existing PA schedules require their
validated personal execution origin. The To-dos tab in each private conversation
reuses the same instance, template editor and progress-card surfaces.

A normal reply's `todoRef` uses those same agent, organization, selected-team
and private-home owner predicates. It references open/running work owned by
the replying run first, otherwise the latest completed result from that run
(`completedAt`, then update time and id). Cancellation-only work has no
completion timestamp and ranks after completed results; if no completed result
exists, the latest updated cancelled instance remains visible. Failed/skipped
steps retain their recorded status in the existing all-terminal completed-list
rollup. Finishing one checklist and starting another in the same run must not
leave the final reply
pointing at the older completed instance. Terminal cleanup releases unfinished
work to `open`; a later run must claim it before writing its progress.


Model-authored private standalone checklist titles/steps, step notes and
non-null progress measurements use the same intrinsic owner/home source
predicate as personal templates. This prevents foreign-source text or numbers
from becoming an owner-stamped fact on a later run. Existing same-principal
template/to-do claims, status-only updates and explicit measurement clearing
remain available after other reads. The step-update schema has no
title/instruction editing or other free-text write surface.

When a private home run is offered any checklist write tool, automatic thought
recall admits only that same intrinsic owner/home lineage, including its
private authors. Legacy home memories without represented authors are not
injected. The floor applies to offered tools, including runs that only reuse a
template or update status, so automatic recall cannot disable a private text
write before the agent chose a read. Other entitled resources remain reachable
through explicit tools; those reads retain their provenance and the private
text guard. Current conversation and checkpoint lineage remain intact.

## Project Manager

The `project-manager` blueprint is a built-in global agent with one private home
conversation per person. Configure Board Settings opens it with a server-authored
brief naming the authorized project and board. It discovers and configures ticket
workflows, agent instructions, tools and project bindings through the normal
identity-delegated operations. Opening the chat is not authorization to change
configuration. Its saved rules and execution model are specified in
[ticket workflows](ticket-work.md); machine grants remain in Computers.

## CFO

The `cfo` global blueprint is available through the ordinary Agents directory
and each person's team-scoped Direct messages home. It asks for drafts or full
bookkeeping and follows the person's editable rulebook. Its Access tab exposes
the existing browser grant; there is no permanent financial mode or Money row. Connecting Xero grants only the requesting agent through the
connection card. No browser or connector access is granted at bootstrap.

The bookkeeping method lives in `packages/team-admin/src/cfo-prompt.ts` and
uses the person's My Docs rulebook and purchase register as durable progress.
`sheet_create` may omit `spaceId` only in the requesting person's own private
home, resolving My Docs in the run's selected team before the normal write
gate. In other conversations an explicit destination is required. CFO uses
the organisation's model with high effort and the limits specified in the
[finance plan](../plans/2026-10-05-finance-agent/xero-evidence-and-cfo.md).
