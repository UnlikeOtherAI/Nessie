# Disclosure boundaries — what an agent read decides who may read its answer

UOA-bound shares, canonical recipient snapshots and original-reader admission
follow [UOA disclosure authority](uoa-disclosure-authority.md).

Authoritative standard, moved verbatim out of [`AGENTS.md`](../../AGENTS.md)
so it is read when the work touches this area rather than loaded into every
session. `AGENTS.md` carries the one-line invariant and points here; **this
file is the rule**.

Task-set processors and receiver handoffs retain the same source chain. See
[task-set artifacts](task-set-artifacts.md) for pinned file reads, completion
claims, machine permissions and the explicit mailbox provenance discriminator.

## Memory and sharing — the rules

Decided by the owner on 2026-10-02
([memory gating and learning](../plans/2026-10-02-memory-gating-and-learning.md)).
Where a paragraph further down disagrees with this section, this section wins
and the paragraph is the one to correct.

**The budget.** Every rule below holds to it, and a change that cannot stops
and says so before anything is built:

- **One gate, in one place.** "Can this person open the source?" — the check
  that already decides whether they can open the project, channel or
  conversation — asked where recalled content enters a run. No second
  permission model, no memory-specific grant, no per-scenario rule.
- **Nothing new to grant.** Memory follows the access a person already has.
  Nobody is asked to approve a memory, a recall or a share.
- **No generative model call to read.** Reading is one indexed query, plus at
  most one embedding call per new question.
- **No tracking after a legitimate share.** Once information is in a room by
  right, it is that room's. Nothing follows it around.

What is deliberately not defended, so it is not chased: a person with access
choosing to share; anyone in a room repeating what the room already knows; a
person's own preference being wrong.

**The six rules.**

1. **A memory records where it was learned, by reference** — the project,
   channel, private conversation or document, never a copied list of who may
   see it. Removing a person from the source removes its memories from them.
2. **The gate is the person asking, enforced in the API.** What an agent can
   retrieve in a run is what the person who asked can open. A model is never
   trusted to hold something back: what it must not reveal is never handed to
   it and is out of reach of its tools.
3. **Automatic recall is limited to what the whole room may see.** What an
   agent brings to mind unprompted is common to the room. Anything beyond that
   is fetched only on request, as the person who asked, in that person's own
   turn — so another member's earlier message cannot steer a privileged run
   into pulling content nobody asked for.
4. **A person with access may share in front of people without it.** The CEO
   asks the documentation agent, in the developers' room, what has been spent;
   the agent retrieves it as the CEO and answers there. That answer is new
   information belonging to the room — a boss telling staff — posted as the
   room's own content, with no placeholder and no link back to the finance
   project. It may be word for word what the source says. No bookkeeping of
   what was "meant" to be shared: by rule 3 the only content in the run beyond
   what the room may see is what that person's own request fetched.
5. **Unknown means private.** A memory whose source is gone or unclear belongs
   only to the person it was learned with. With no such person it belongs to
   nobody: unknown ownership grants nobody access.
6. **Public is common knowledge in its team.** Anything in a public channel is
   open to every person and agent of that team. The team boundary
   ([team model](team-model.md#the-team-is-the-data-boundary)) sits outside
   every rule here; only an organisation-wide team reaches further.

**A run with nobody behind it** — a schedule, a trigger, ticket work, one agent
asking another — has no live person asking. It acts on its saved authoriser
limited to its destination, never on its creator's whole personal reach: what
it recalls, and what it finds when it searches memory, is what its room may
read, and rule 4 never applies to it.

**Three settled choices.**

1. **How a person wants to be treated follows them everywhere they speak.**
   Four slots — form of address, language, tone, answer format — load for the
   person asking in any room, shared rooms included, because they are that
   person's own to use and telling an agent once must be enough. Nothing else
   on or about the person follows them: every other entry passes the room's
   source gate. A fixed list, no judgement at read time. (Not built yet: the
   keyed card read is step 7 of the plan.)
2. **One shared query embedding for a new question** when no compatible vector
   exists, reused by every retrieval consumer. One embedding call, no
   generative call; lexical-only is the fallback when it fails, not the
   default.
3. **Raw conversation history is searched on request, not automatically.**
   Automatic recall is the keyed card read plus one indexed query — until the
   card exists, the one indexed memory query alone — and a keyed read of the
   asking person's standing facts in the same audiences
   ([agent memories](agent-memories.md#standing-facts-about-the-person-asking)). Earlier conversations stay
   reachable through `message_search`, `message_history` and `history_lookup`,
   which stamp the run like any other deliberate read.

## How the rest of this file applies them

- A private mailbox read retains its owner’s user basis on the answer, including in the owner's conversation with an agent. This lets the existing disclosure check withhold the answer if a supervisor later opens that conversation. The same rule covers a shared room, an attachment and a draft card.

- **A read that enters a run's context feeds the disclosure sink, in the same
  change.** An agent reaches material its audience cannot, and what stops it
  laundering that into a shared room is provenance: `ConsumedSourceSink`
  (`worker/src/run/execute/disclosure-basis.ts`) collects the scoped sources a run
  consumed, `computeReplyBasis` subtracts what the destination already implies,
  and the remainder is stamped on the message and the run by the one write
  chokepoint (`agent-message.ts`). **An empty basis means unrestricted**, so a
  read path that forgets to feed the sink does not fail loudly — it publishes to
  everyone. That is the whole defect class, and it is why the obligation sits on
  the *read*, not on the reply. Adding a tool that puts content in the window and
  not adding its scope is the same defect as skipping the `FileService`.
  Corollaries, each learned from a real gap: resolve a source's scope with the
  shared `scopeForVisibility` rather than a second mapping beside your reader,
  since a thought's `(audience_type, audience_id)` and a knowledge space's
  `visibility` + chain are one fact in two shapes; record a channel scope only
  when the channel is **not public**, because viewer channel scopes come from
  `ChannelMember` rows alone and stamping a public channel withholds the reply
  from people entitled to read the source (host program output, whose source
  is not the room's history, is the one exception — see "Detail"); record
  another public room, or a connector the whole organisation reaches, as
  organisation-wide material, apart from the basis, rather than as nothing,
  because an email recipient is outside the organisation and the external send
  gates see only the sink (see "Organisation-wide reads"); and make
  search **fail closed**
  (exclude anything carrying a basis) rather than withhold, because a snippet
  list has nowhere to render a placeholder. On the read side every path asks the
  one predicate — list, single message, and the durable thought log alike, since
  reasoning inherits the provenance of what the reply was built from. The live
  SSE lanes cannot filter per viewer, so `runReplyIsRestricted` cuts them the
  moment a run consumes a source beyond its destination; that predicate is
  monotone by construction, which is what makes it safe to call per delta.
  Separately, all content-bearing realtime activity for a non-public channel
  uses its channel scope alone: a destination's own channel basis must never
  reopen organisation or agent broadcast lanes. Containment
  (`constrainScopesToDestination`) is always on and is a floor under all of
  this, but it constrains **recall only** — never treat it as "nothing
  crosses". Context the platform assembles on a run's behalf — recall, which
  takes only what the whole room may read (rule 3), and the room history of a
  run no person is live in — never restricts that run's reply in its own room;
  only what the run chose to read, or was explicitly handed, does (see
  "Assembled context never restricts a reply"). And when the person asking
  chose that read in their own turn and may open what it returned, the reply
  is the room's own content (rule 4).
  Details: `AGENTS.md` → "Disclosure boundaries"; spec and build status:
  `docs/plans/2026-08-11-disclosure-boundaries-build.md`.

## Supervised members: the one exception

Everything above makes the asking person the gate. The one exception is
[supervised members](member-supervision.md): a team's admins may read,
read-only, a supervised member's conversations with agents, through an arm of
its own (`buildSupervisedConversationChannelWhere`) that is never part of
`buildAccessibleChannelWhere`, `resolveDisclosureViewer`, recall or search.

## Detail

Moved verbatim out of the former `AGENTS.md` → "Disclosure boundaries — what an agent read decides who may read its answer".


Provenance, not redaction: every read that enters a run's context feeds the
`ConsumedSourceSink` in the same change. The rule and its corollaries (empty
basis fails open, shared `scopeForVisibility`, channel scopes only for
non-public channels, organisation-wide reads recorded apart, search fails
closed, every read path asks one predicate,
live lanes cut by `runReplyIsRestricted`, containment = recall only, assembled
context never restricts a reply): stated above.
Facts not restated there:

- **A viewer's reach is one team's.** `resolveDisclosureViewer` takes the
  selected team as a required `teamId` — a request's `tenant.teamId`, a run's
  owning team — and returns that team's channels, projects and visible agents
  with the person's own and the organisation's scopes; it never unions every
  team a person is in; direct messages and homes are in their team's channel
  root like any room, and without a team nothing remains. A message's basis
  is judged in its room's team (`canUserReadDisclosureBasis`, a granter's
  recheck) — and memory recall
  and listed memories keep to the run's or reader's team — a thought is the
  team it was stamped with, exactly (`thoughtIdsInTeam`;
  [team model](team-model.md#the-team-is-the-data-boundary)).
- Thread reach is the channel's read audience: only public standard non-system
  channels are browsable without joining. DMs and system rooms require actual
  channel membership even if stored as public; deleted channels are unreadable.
  `buildAccessibleChannelWhere` supplies this rule to thread, conversation and
  agent-history readers, and the request visibility helper applies the same rule.
- **System messages are internal run instructions, never conversation history.**
  Thread feeds, search (human and agent), agent history and direct message reads
  exclude `role: system` even when the row has no disclosure basis. Hidden roots
  are not followable. The executing run reads its exact trigger through the run
  admission path, which separately checks and inherits its provenance; hiding a
  row is not a substitute for stamping its canonical basis and source authors.
- The remainder after `computeReplyBasis` is stamped as `MessageBasisScope` +
  `RunBasisScope` in the same transaction as the message; `agent-message.ts`
  opens that transaction itself rather than trusting callers. A server-authored
  message that relays gathered content (a DeepWater research card, result or
  notice) is stamped only inside its own create:
  `SystemAuthoredMessageInput.basisScopes` / `disclosureSources` go through the
  shared `insertMessageBasis` / `insertMessageDisclosureSources` helpers in the
  row's transaction, with the remainder computed against the destination
  thread's live chain and bound agents. A notice about a person's DeepWater
  brief that was never launched is not posted in the room at all, withheld or
  otherwise: it goes to the requester's own Personal Assistant conversation,
  stamped against that thread, because a placeholder in the room would still
  say that a private brief exists ([deepwater.md](deepwater.md) → "Delivery").
- The run ledger is monotone and is persisted before any run plan, tool
  summary/preview, or crash checkpoint records derived content. A run that has
  not replied yet is therefore still protected at every metadata read path.
- Basis vocabulary is `user | channel | team | project | organization | agent`.
  `agent:<id>` means exactly the people who pass the shared live agent-visibility
  predicate. A destination implies agents bound to its channel; those ids are
  loaded once into the run context so `runReplyIsRestricted` stays synchronous
  on every streamed delta. Tool-posted messages resolve the bindings of their
  own target channel instead.
- **Being in the destination is not access to everything an agent knows.** An
  `AgentBinding` says the agent may participate in that channel; it does not
  publish the agent's private conversations, documents or other source scopes
  to the channel's readers. A public-channel reply derived from a private DM is
  therefore still restricted even when the agent is visibly in the channel —
  unless the person asking fetched it in their own turn and wrote that DM
  (rule 4; see "A requested share is the room's own content").
  The shareable placeholder describes that exact fact — its sources are not
  available to everyone who can read the channel — rather than claiming that
  the agent or the readers are missing from the channel roster. Such a reply
  comes only from a read the run made or a lineage it was handed: recall and
  an unattended run's room history never produce one on their own (see
  "Assembled context never restricts a reply").
- **A sole reader's own scope, team and projects are implied by their room.**
  A person's Personal Assistant DM, a global agent's home, a private
  agent's home and a person's DM with a shared agent can be read by that one
  person and nobody else, and the agent
  reads as that person — it sees what they see. So their own `user` scope and
  the team the run works in, with the projects they hold there, restrict
  nothing there: a Gmail,
  calendar or personal-mailbox read, a team connector's answer such as
  DeepCRM's, or a project's documents, answered in that room, carries no
  basis, streams live, and shows no "sources that aren't available to
  everyone" notice. The PA DM sits on its own system team, so without the
  team rule every DeepCRM answer there was stamped with the CRM's team and
  carried the notice. The destination chain carries the person as
  `soleReaderUserId` and their reach as `soleReaderScopes`, and
  `impliedByDestination` subtracts `user:<them>` and each of their `team:` and
  `project:` scopes like the room's own channel — never a `channel:` scope,
  so a reply built from a private room they later leave is still withheld from
  them. The reach is resolved when the run starts, the way the read predicate
  resolves it (`resolveSoleReaderScopes`, UOA's live `/org/me` where UOA is
  configured); a person UOA cannot vouch for then gets none, which keeps the
  stricter stamp. The trade-off, accepted: a reply built from a team's or
  project's material stays readable in that person's own room after they
  leave the team.
  `soleReaderOfChannel` (`@nessie/runtime`) decides it on two proofs: the
  room's key names the person (`soleReaderCandidateOf`: `pa:{org}:{user}:{team}`
  or `gagent:{slug}:{org}:{user}:{team}` on a delegated system DM,
  `agent:{org}:{owner}:{agent}` on a private agent's home, or
  `{org}:{team}:{user}:agent:{agent}` on a person's DM with a shared agent),
  and its live membership is that person alone. Only a room nobody can join qualifies.
  Nothing adds a member to a system channel: `canModifyChannel` refuses every
  one, and `createUserForOrganization` (`POST /api/users`) places a new member
  in standard rooms only — it used to take any requested channel, and without
  a request the organisation's oldest channel of any kind, which could be
  somebody's assistant DM. A private agent's home and a person's DM with a
  shared agent are held to exactly the person their key names by the database
  (`channel_members_private_agent_home_owner_trg`); the shared-agent DM joined
  it because a one-on-one with an executor-running shared agent showed every
  machine answer as "sources that aren't available to everyone" with a Share
  button that reached nobody. A private room or a person-to-person DM with one
  member today can gain a second tomorrow. A run loads both once with its context
  (`RunContext.soleReaderUserId`, `RunContext.soleReaderScopes`), because the
  stream gate is synchronous; a tool post and a DeepWater origin build their
  chain through `disclosureDestinationOf`, which carries no reach and so keeps
  the stricter stamp. A reply read in a room whose sole reader is the reader
  never offers the share card (`message-read-model.ts`), whatever it is
  stamped with: there is nobody else to share it with, which also clears the
  notice from replies stamped before this rule. Nothing that carries content elsewhere is
  affected: `send_message`, hand-offs, delegation, DeepWater launches,
  documents, tickets and send gates all stamp from the full sink, never from
  the reply's destination-relative basis. `agent_handoff` and
  `agent_conversation_start` separately subtract the requester's whole reach
  when a new run starts in the requester's own room; neither is this rule.
  Task-set delivery into an owner-only private room subtracts the owner's
  `user` scope and the same team and project reach before its gate
  (`assertTaskSetDeliveryDestination`); the receiving run's reply is stamped
  against its own room as ever. Replies
  stamped before it keep their basis (see "Fixing future runs" below). Pinned
  by `packages/runtime/test/disclosure-reply-basis.test.ts`,
  `api/test/message-read-disclosure.test.ts`,
  `worker/src/run/execute/stream-disclosure-gate.test.ts`,
  `worker/src/task-sets/finalize.test.ts`,
  `api/test/users-channel-placement-postgres.test.ts` and, end to end
  through the run executor with a Gmail read, by
  `worker/test/db/personal-assistant-own-mail-disclosure.test.ts`.
- Sink writers today: the transcript window (transitive), memory recall and
  `memory_search`,
  every knowledge-base read, the conversation searches, attachment
  reads, every connector's metadata and output, every
  executor `mcp.*` result, an admitted checkpoint — and a checkpoint on resume
  is a read path too — and every DeepWater read of a research this team opened
  (`research_scope_get`, `research_scope_reply`, `research_status`,
  `research_report`), which first requires that its requester still reaches
  everything the research was built from and then adds that whole basis and its
  private-conversation authors ([deepwater.md](deepwater.md) → "Agents and
  briefs"). Hosted agent mail reads stamp two types beyond the basis
  vocabulary above: reading a conversation `email_conversation:<id>`, the
  mailbox listing `email:<mailboxId>`. No viewer holds either, so outside the
  operations thread of the one conversation it read, a reply built from mail
  is withheld from every reader unless shared
  ([agent-email.md](agent-email.md)).
- **Host program output is the launch conversation's.** A local program an
  executor fronts (`mcp.tools` / `mcp.call`) answers from the person's own
  machine — a signed-in browser profile, private repositories — so it is not
  public web. Launching local apps in a conversation — a person-launched
  executor run in it, from the launcher's **Local apps on this machine** — is
  the person's consent to show that machine's program output to that
  conversation's audience, and nowhere else. In a person's own private agent
  chat, a direct assignment also permits run setup to bind available machines
  on that person's live composer turn. It grants no new audience and no
  unattended authority. Outside that path the launch remains the person's;
  for a standing policy, the
  author's confirmation is that consent, host output comes only from the
  ticket's own coding sessions (no other program on the machine is offered
  to it), and it is admitted only to the ticket's comments and its work thread
  ([ticket-work-machine-access.md](ticket-work-machine-access.md) → "Host
  output stays on the ticket"). Every `mcp.*` result
  stamps the run's sink with the launch conversation's scope before its
  command is sent (`worker/src/run/executor-host-output.ts`; today the run's
  own channel).
  Executor access itself is the machine authorization boundary. Once a run
  holds an authorized executor binding, private conversation context does not
  impose an additional write veto or require another approval. This applies to
  terminal, coding-session and other executor tools. Binding validity, reviewed
  machine policy and dispatch checks still apply; standalone MCP connectors
  retain their separate private-conversation write gate. Output provenance and
  restrictions on publishing that output elsewhere remain in force.
  A shared agent may use the requester's personal MCP account with private
  material only when the actual admitted credential belongs to every private
  source's original author. This follows the personal-browser rule below,
  without assuming a tool is read-only from its name or upstream hints.
  A user-scoped instance default and the requester's personal override can prove that
  destination; shared principal overrides, managed-product and unresolved credentials cannot.
  The worker rechecks live account, connection scope, grants and original
  authors immediately before transport dispatch. A schema loaded earlier is
  not authority, and unknown or foreign private authors remain a refusal.
  The channel is stamped **even when it is public**, the one exception to the
  public-channel rule above: that room's history is the organisation's to
  read, but the program's output was consented to that room alone.
  - A reply into the same conversation is unaffected: the destination
    implies its own channel.
  - A write onto a project board is allowed when the launch conversation is a
    live, ordinary, public channel of that very project, because every project
    reader can already read it: `assertProjectWriteDestination` treats that
    channel scope as implied only as a host-output stamp — the sink keeps
    those apart (`addHostOutputScope` / `hostOutputScopes`) — and still
    refuses one that carries private-conversation lineage. The same public
    channel scope from any other source, such as a recalled memory's channel
    audience, stays refused as before. A protected channel's or a DM's host
    output never lands on a board.
  - Anything else — another channel, a DM to someone else, another project's
    board — is restricted by the basis like any other privileged source.
  - A run resumed after its worker died is stamped when its toolset is built
    if the pair already has ToolCalls, because its window replays those
    answers.
  - A checkpoint continuation ("keep going", an auto-continuation, a resume
    after an approval) inherits the stamp, because the note may quote program
    output verbatim. The checkpoint's persisted basis cannot carry it — the
    writing run's reply basis subtracts its own channel, which is the stamp —
    and persisting the channel into `RunBasisScope` would withhold a public
    room's own run records from the people who can read the room. So
    `loadRunCheckpointForRun` re-derives it structurally
    (`loadCheckpointHostOutputScopes`): the writing run, and every run whose
    checkpoint it consumed back along the chain, stamps its own channel if it
    has a ToolCall on an `mcp.*` operation, and `admitRunCheckpoint` adds
    those to the resuming run's sink as host output. The viewer check that
    admits the checkpoint reads its basis alone: the person resuming is in
    the conversation the output was consented to.
  - Task Set processor search binds its own `ollama-search` and is no launch
    in a conversation; it passes no scope, and its results travel under the
    set's classified disclosure.
  - A program's images are files of their executor command
    ([file-storage.md](file-storage.md)) and are served to a person only as
    the run is: `canAccessAttachment` asks the run's conversation through the
    disclosure-readable thread predicate, then `canUserReadRunDerivedRecord`,
    and nothing else — not the uploader, not an organisation admin. A surface
    that lists them (the thought log's tool lines, `ToolCallEntry.attachments`)
    asks the same run-level question first (`canReadRunExecutorImages`), so a
    reader who may see the call but not the image is shown no ref at all.

  `worker/test/db/executor-host-output-disclosure.test.ts` pins the three
  board outcomes and the sales walkthrough's refusal of a protected planning
  channel's research; `executor-host-output-checkpoint.test.ts` pins that a
  continuation, and the one after it, still restricts another room and
  refuses another project's board.
- **A channel directory read stamps its non-public rooms — except a DM named
  by its label alone.** `channel_list`, `channel_find`, the channel labels
  `agent_list` names, the room `agent_bind_channel` links and the record
  `channel_update` echoes all resolve channels through the acting person's
  own memberships, so a private or protected room among them is scoped
  material and stamps (`recordChannelDirectoryRead`,
  `worker/src/run/pa-tools/message-search-basis.ts`). The one exemption is a
  direct message the requester is in, named by its label and nothing else:
  stamping every DM a list returned put each of the person's conversations
  with their assistants into the run's basis, and the project write gate then
  refused every ticket write for the rest of the run although no word of
  those rooms had been read. A DM row that prints free text its members wrote
  — `channel_list`'s `topic=` — stamps like any other room, and
  `channel_update` echoes a topic or description only when that call wrote
  it. The trade-off, accepted: the label of a DM the requester is in (for a
  person-to-person DM, who it is with) can reach a reply that people outside
  it read, when the requester asked for their own channel list in a shared
  room. What a channel *holds* always stamps, DM or not: its messages, its
  attachments' names and bodies, the conversation searches (whose channel
  matches also carry a thread title), and the decision policy and agent
  participants `channel_list` returns for one `channelId`.
- **Organisation-wide reads are recorded apart, for the one audience outside
  the organisation.** A public room is readable by everyone in its team and a
  connector installed for the organisation (`organization`, or the
  org-bound `system` scope) reaches every run in it, so neither restricts
  anything inside the organisation, and both used to record nothing. That left
  the external send gates, which measure a run's sources against a recipient
  outside Nessie (`sourcesBeyondOutsideRecipient`,
  [agent-email.md](agent-email.md)), blind to them: an `auto_reply` mailbox
  could mail another public room's history or an organisation connector's
  answer out unasked. Each such read now goes through
  `recordOrganizationWideRead` (`worker/src/run/execute/disclosure-basis.ts`)
  into the sink's own lane, `organizationWideReads()`, as
  `organization:{id}`: `recordMessageChannelRead` for every message tool,
  attachment read and directory read that returns a public room; and
  `recordMcpSourceScope`
  for an organisation or system connector's guide page, loaded schema and
  output, and for a connector installed on another public room. The external
  send gates read the lane beside `list()`; nothing else reads it.
  - **A lane, not `organization:{id}` in `list()`.** Every person and agent
    viewer holds that scope and every in-organisation destination implies it,
    so as a basis it restricts nobody entitled — but `list()` is persisted, and
    some readers of a stored basis treat any row as a restriction or accept
    any single matching row. Peer and subtask delegation write the raw list
    into the child run's `RunBasisScope` and hidden trigger, after which
    person-less ticket readers and ticket search refuse that run's tickets and
    an approval-resume notice copied from it drops out of message search; and
    a dashboard static source's embed check (`dashboard-embeds.ts`) accepts a
    basis when any one row is the organisation, so `[organization,
    channel:private]` passes as organisation-wide. An organisation knowledge
    space or organisation-audience memory already puts `organization:{id}` in
    `list()` with those effects; recording every public-room read the same way
    would make them routine.
  - **The room the run answers in is exempt.** Its transcript is every run's
    own context, its replies imply it, and the external send gates imply it
    too; a hosted mailbox answers in its own backing room, which is stored
    public, so recording it would park every reply for approval. The
    transcript (`conversationTurnLineage`) reads only that room and is
    unchanged, as is author lineage, which a public room never carries.
  - **The trade-off, accepted: it does not leave the run.** The lane is not
    persisted, so a checkpoint continuation, a delegated or handed-off run, a
    document version and a post in the run's own room carry no trace of it; a
    later run that reads another public room or an organisation connector
    records it afresh. A checkpoint and a post in the room drop team and
    project material the same way, because both are stamped relative to the
    room.
  Pinned by `worker/src/run/pa-tools/message-search-basis.test.ts` and
  `worker/src/run/mcp-disclosure.test.ts`, and at the send gate by
  `worker/test/email-send-gate.test.ts`.
- **Recall under private checklist writes follows their intrinsic source floor.**
  A run in its requester's exact built-in home, offered `todo_start`,
  `todo_step_update` or `todo_template_propose`, automatically recalls only the
  owner's user scope, current home and exact agent audience, with known owner
  authors in that home. The server-resolved canonical parent is also implied
  when its instructions are admitted. Agent scopes remain in the source sink;
  all narrower document-version basis and private authors must still pass. Thought
  recall judges complete lineage before injection using the private text write
  predicate. A legacy home-channel thought missing its private authors is
  refused. The bounded deeper search and recall ledger record only retained
  items. This offered-tool floor applies even to template reuse/status-only
  turns and in a delegate's home, which destination containment exempts:
  automatic context cannot disable an offered private write.
  Explicit reads, conversation history and checkpoints keep their existing
  provenance; a chosen foreign read still blocks private checklist text and
  templates. Ordinary/shared runs retain their existing recall rules.
- **A person may put their own material on a board.** A `user:<id>` scope is
  one person's own reach — their personal app account's output, say. The
  project write gate (`assertProjectWriteDestination`) treats it as implied
  only when that person is the run's open asker (`consumedSources.requester()`),
  because on their own live turn the write is that person sharing it (rule 4).
  Another person's user scope, and any user scope on a run nobody is live in,
  stays refused. Pinned by `worker/src/run/pa-tools/ticket-context.test.ts`.
- **Recall under a project write is narrower than containment.** Containment
  admits the destination's team and channel audiences, which a reply may carry
  but the project write gate (`assertProjectWriteDestination`,
  `worker/src/run/pa-tools/ticket-context.ts`) refuses, and a thought whose
  audience passes it can still carry the private conversation it was captured
  from. So when containment applies **and** the run was offered a
  project-delegated tool that writes (`holdsProjectWriteTools` in
  `run-tool-admission.ts`: lent, offered, not `safe`), recall admits only lineage scopes
  `{organization, project:<channel.projectId>}` —
  `constrainScopesToProjectWrite` narrows the search, and
  `isWithinProjectWriteScopes` judges each recalled thought's whole lineage,
  so a team, channel or user audience or any private-conversation source is
  simply not recalled for that run
  (`requiresProjectWriteRecallContainment`, `execute/memory.ts`). That
  judgement runs after the search, so such a run's search goes
  `CONTAINED_RECALL_DEPTH` (3) times deeper — 15 thoughts instead of 5 — and
  keeps what survives, in rank order, up
  to the normal count; only those enter the basis. Every other contained run
  judges and searches the same way against its own room instead of the
  project (`recallLineageGate`; see "Assembled context never restricts a
  reply"). Searching at the normal depth, a requester whose best matches had
  all been fed by a private DM got nothing back while project knowledge sat
  just below the cut
  (`worker/test/db/project-write-recall-depth.test.ts`). Only the thoughts it
  keeps are marked accessed and logged as recalled
  (`searchAndLogThoughtsInScopes`'s `retain`, `packages/memory/src/search.ts`):
  `last_accessed_at` feeds the recency term of every later ranking, so bumping
  the DM-fed thoughts the run refused would keep lifting exactly those — into
  the next non-write run's basis, and back above the cut of the next
  project-write one. The gate is unchanged, and a delegate in its own home is
  not contained at all. The
  trade-off, accepted: such a run does not remember what the requester said in
  a private DM, nor its own room's channel memories, even where its reply
  alone could have carried them. The alternative — letting the gate accept a
  source when every member of it can read the project — compares sets of
  people, which this machinery deliberately never does.
- **Assembled context never restricts a reply.** Some of what enters a run is
  put there by the platform rather than chosen by the run: recall, and the
  room's own history. Provenance cannot tell whether the model used such
  context, so admitting it stamps the reply either way — and in a shared room
  a stamp withholds the reply from everyone who cannot reach the source. Seen
  live: a "Morning Joke" agent's daily post in a public room, run as its
  schedule's owner (`disclosure-viewer.ts`), recalled that owner's DM with the
  agent. Every joke was withheld from the rest of the room, and deleting the DM
  would not have helped: each joke then inherited the stamp from the one before
  it through the room's history, for as long as the room kept a stamped post in
  its window. So, for a contained run (`requiresMemoryDestinationContainment`):
  - **Recall** takes a thought only when the whole room may read its whole
    lineage (rule 3; `recallLineageGate` → `roomRestrictionOf`,
    `execute/agent-message.ts`, the reply stamp's own subtraction and nothing
    else). Material the room may read is still recalled from any conversation
    — another public room, the destination's team or project. What the run
    already holds is no licence: recall used to take more of a private
    conversation once a live requester's restricted post had brought some of
    it into the window, and that is exactly the unrequested content rule 3
    keeps out. A private conversation elsewhere is not recalled into a shared
    room; reaching it is a deliberate read — a conversation search such as
    `team_search` — which stamps as ever,
    for the agents whose tool policy offers one. A run lent project
    writes keeps the narrower project-write floor above. Both search
    `CONTAINED_RECALL_DEPTH` times deeper, as that paragraph describes.
  - **A run no person is live in reads its room as the room does**
    (`readsRoomHistoryAsRoom`): a schedule, an event trigger, a channel policy
    acting on its saved authorizer. It still reads *as* that person — the
    viewer decides what it may read — but what it writes is a contribution to
    the room, so a transcript turn whose lineage would add to its reply basis
    is withheld from it like an unreadable one (`loadConversation`'s
    `addedRestriction`). A turn whose lineage the run already carries — a
    DeepWater wake's research card, whose kickoff hands the run that same
    basis — is admitted as before.
  - **A live requester keeps their history.** A person's own interactive turn
    in the room still reads the restricted posts they may read and inherits
    their stamp: continuing a restricted answer with the one person entitled to
    it is what the shareable placeholder exists for. The trade-off, accepted:
    that person's own follow-ups in the room stay restricted while such a post
    is in the window — the window is assembled context, so it never makes a
    requested share (rule 4), even when a read in the turn fetches the same
    source again.
  - **A checkpoint goes only to the run it was claimed for, or to a person's
    reply** (`loadRunCheckpointForRun`). Its note quotes the stopped run's
    sources verbatim, so admitting it stamps the reply. A reply in the
    conversation it stopped in — same agent, principal, thread and reply root
    — takes one only if its person may read it, asked before the one-shot
    claim, so a member who may not read it leaves it for one who may; no other
    run takes one by conversation at all. A schedule used to take a person's
    "keep going" and post from their notes with their stamp
    ([tech-and-run-budgets.md](tech-and-run-budgets.md) → "Who resumes one").
  A delegate in its own home is not contained and is unaffected. Deliberate
  reads — knowledge pages, conversation searches, attachments, executor
  output — and a trigger's own handed lineage stamp exactly as before. Pinned
  end to end, through the real trigger fire and run executor, by
  `worker/test/db/scheduled-post-disclosure.test.ts` and
  `checkpoint-resume-scope.test.ts`; the recall depth and lineage cases by
  `project-write-recall.test.ts` and `project-write-recall-depth.test.ts`.
- **The memory tools go through the same entry point.** `memory_search` and
  `memory_save` (`packages/runtime/src/builtin-memory-tools.ts`, handlers in
  `worker/src/run/pa-tools/memory-tools.ts`) are ordinary default-on builtins
  in the `knowledge` category, so `tool_catalog` lists and loads them like any
  other; nothing new is granted. A customer's wake and an untrusted event's
  wake are never offered them (`CONFINED_RUN_MEMORY_TOOL_IDS`), since such a
  run recalls nothing, and the handlers refuse there too.
  - **`memory_search` is the recall entry point, asked on request**
    (`recallMemories`, `execute/memory.ts` — the function automatic recall
    calls). On a live person's own turn (`ConsumedSourceSink.requester`, the
    same turn rule 4 reads) it reaches what that person may open, their own
    `user:` memories included, with the output audience set to them
    (`outputAudience`, `packages/memory/src/search.ts`) and no room
    containment; what it takes enters the sink as a read of their request,
    so a reply built on it is theirs to share. With nobody asking it searches
    exactly like automatic recall: what the room may read. Either way the
    team filter, the reach check and the lineage loader below apply. Each
    result names its memory id, the day it was learned and where it was
    learned (`sourceLink` for a conversation). A search that cannot run is an
    error, never "nothing found". One embedding per call, no generative call.
  - **`memory_save` files where it was learned.** Knowledge and procedures are
    filed under the current room (`channel:<room>`, the room's own private
    conversation sources kept as lineage) and are refused while anything the
    room may not read restricts the run's reply (`roomShareOf` — a requested
    share is the room's already and may be filed; a grant-shared post's
    lineage may not, because a memory carries no basis). A preference is the
    asking person's own (`user:<them>`): it needs a live person and nothing in
    the run they cannot open. A preference about how the agent itself should
    work belongs in its `AGENTS.md` or `personality.md` through the agent
    page's field authority; that writer is not built yet, so such a
    preference is kept as the person's own preference memory for now. The
    model already wrote the memory, so the save embeds it and runs no
    extraction (`CaptureThoughtInput.skipExtraction`).
  - **Guidance follows the tools.** `buildMemoryToolsBlock` names only the
    memory tools the run holds; the trigger kickoff no longer tells every run
    to "store the key findings in your long-term memory", which named no
    tool (`buildTriggerPrompt`).
  Pinned by `worker/test/db/memory-gating.test.ts` (the finance and developer
  rooms: a CEO's request shared as the room's, a CFO's words staying the
  CFO's, a developer finding nothing of finance, a schedule finding only the
  room's, filing under the room, refusing what the room may not read, and a
  preference kept as its person's).
- **Learning after a run is one answer, and only a procedure may widen.**
  [Post-run learning](disclosure-boundaries/learning.md) defines extraction,
  source-bound episodes and outcomes, widening, preferences and corrections.
- **Unknown means private (rule 5), at the one place recall admits a memory.**
  `loadThoughtDisclosureLineage` (`packages/memory/src/disclosure-sources.ts`)
  returns each recalled thought's lineage as recall admits it: a thought whose
  recorded audience is missing, or whose source is gone — its channel or
  project soft-deleted, its team removed — is filed under the one person it
  was learned with (`user:<id>`: the person a personal memory is for, else the
  single known author of the private conversation it came from, else a person
  who owns it), and with nobody it was learned with its audience stays null.
  `retrieveRelevantMemories` then takes a thought only when that audience is
  in the run's own reach (`thoughtWithinReach`) and its lineage passes the
  room gate, so a deleted room's memories are recalled only in their person's
  own delegate home and a memory nobody can place is recalled by nobody. The
  search itself still resolves a missing audience from the thought's
  visibility, as far up as the organisation; the lineage loader is what keeps
  that from reaching a run. Knowledge spaces follow the same rule through
  `scopeForVisibility`: a space that names no id at its own visibility level is
  its person's (`user:<userId>`), and with no person it stamps
  `unknown_source:<organizationId>`, which no viewer holds — it used to return
  null, which a reader takes as "nothing to be outside of", so the source
  nobody could place was the one that published to everyone. Pinned by
  `worker/test/db/memory-gating.test.ts`,
  `packages/memory/test/scope-for-visibility.test.ts` and
  `worker/src/run/execute/memory.test.ts`.
  A newly created or updated team-visible knowledge space records its owning
  team ID from its project, never from the request body. The 2026-10-17 team-space
  migration fills missing team IDs on existing project-owned spaces. Without
  that ID, a legitimate website answer read acquires `unknown_source` and its
  retained context is refused before the agent can reply.
- **Fixing future runs does not repair already-stamped replies.** After a
  disclosure incident, verify the deployed revision, the affected messages'
  persisted basis, and a fresh run separately. The September 2026 Morning Joke
  incident had both historical stamps and a remaining explicit read: the
  agent's duplicate check called `message_search` without `channelId`, found
  its owner's private conversation, and correctly acquired that source's
  restriction even after the recall fix was live. For a channel-only recurring
  task, its saved instructions must scope duplicate searches to the destination
  channel and use that channel's supplied history. Do not weaken deliberate-read
  provenance or silently narrow the general search tool to solve this case.
  `message_history` reads one conversation in order and defaults to the run's
  own, and a `history_lookup` sub-agent is bound to one conversation: the
  runner sets `channelId` on each of its reads, whatever the model wrote. Both
  return only what `message_search` may return and stamp the run the same way
  (`worker/src/run/pa-tools/message-history.ts`,
  `worker/src/run/history-lookup.ts`).
  Historical repair requires reviewing the exact output, its attachments,
  metadata and source authors; back up the affected rows outside the checkout
  and use an explicit message allowlist with exact-content and source guards.
  Remove a stale message basis and its matching disclosure-source rows only
  for the reviewed, authorized output. Do not clear the producing run's basis,
  checkpoints, memories, other messages or private source conversation: those
  records may still contain the original private context. Verify both the
  channel and reply-thread rendering, then exercise the real scheduled path
  and check its tool arguments, final reply and persisted basis. A code deploy
  alone, or an expiring share grant, is not evidence that historical warnings
  are gone.
- **Document versions retain their source boundary.** A `KnowledgePageVersion`
  stores its own basis scopes and private-conversation source authors. A reader
  first passes the document home's ordinary entitlement, then must satisfy the
  exact version basis before the title, body, search snippet, download, comment
  surface, historical version, recent-page row, summary, or live document
  output can be returned. A version created from a run stamps the consumed
  basis and private source rows; a successor unions rather than discards its
  predecessor's rows. An explicit body-only amendment may instead select the
  still-current published version as its base under the page lock; its lineage
  and current consumed sources are retained, and other pending versions survive.
  Until comments, labels and page cards are individually version-bound, full
  metadata, history, export and mutations require every retained version to be
  readable. List/search and detail may expose an authorized published rich-text
  body with a caption derived from its own text, without newer metadata, labels,
  counts, annotations or write controls. Search selects that authorized version
  before matching or ranking, never hidden-draft text or labels. Recent remains
  strict. Reading requires every retained basis and explicitly referenced current
  source room, even for an unknown original author. That unknown author still
  fails closed for release, while versions with no private-derived marker remain
  unrestricted. The database unique index treats a null author as equal so an
  unknown marker cannot multiply into ambiguous lineage. A source channel must
  be present in the retained basis and both channel and known author must belong
  to the document organisation before persistence. Existing message grants do
  not widen document versions; publication retains source restrictions and wider
  disclosure/export awaits exact-content authorization. Private draft review uses
  the existing source-entitled document Review surface, without copying private
  metadata into broader approval records. A run reading a version records its persisted
  `sourceContentHash` when present. For Markdown files that hash names the
  attachment's original bytes; the stored HTML body is only a derived view.
  Provider-boundary revalidation compares the receipt with that same persisted
  source hash, plus current home, team, version-basis and deletion authority.
  Page-tree listings omit bodies but retain an exact body integrity hash for
  legacy versions with no persisted source hash. A title returned by `kb_list`
  can therefore be admitted without turning its omitted body into a false
  revocation at the next provider boundary. The original body and all access
  checks are still re-read there; a changed body or revoked entitlement fails.
- Worker runs distinguish a current UOA refusal from a UOA check that could not
  complete. A 401/403 or changed subject remains a denial. An unavailable
  check admits no source, tool result or checkpoint and retries the same run
  through the bounded queue path with a fresh authority check; it never uses a
  cached grant. If all attempts fail, the run reports that access could not be
  confirmed, rather than claiming revocation. This does not change the
  selected-team, private-audience or source revalidation rules.
- A withheld row carries no metadata, reactions, or reply participants; the
  share affordance goes only to a reader who satisfies the basis directly,
  never a grant recipient. The WS/SSE terminal events carry `restricted: true`
  instead of a preview.
- The agent page's "Message details (technical)" fold, under Advanced → Activity,
  merges at most 100 ordered candidates from two
  independently indexed history arms. Direct messages read at most 101 rows;
  run-derived messages read at most 101 rows for each distinct conversation the
  agent ran in, then merge in the database service. This bounds work by the
  agent's conversations rather than by any conversation's complete history; a
  very widely deployed agent therefore costs proportionally more per page. It
  resolves the viewer once, checks destination-channel reach in that same
  bounded read, and uses the runtime's page-wide grant accessor, including
  histories whose rows land in different destination channels. Its encrypted
  continuation is bound to the current agent, organization and user, so it may
  advance past withheld candidates without exposing their keys, counts, or
  metadata. A later page always re-evaluates live membership, grants and grant
  expiry; a revoked grant therefore withholds the row on that request rather
  than trusting a prior page.
- **A requested share is the room's own content (rule 4).** When a person,
  live, asks an agent in a room and the agent reads as them, everything that
  enters the run's sink after setup is what their request fetched: run setup
  opens their turn on the sink once everything the platform assembles — the
  window, recall, a checkpoint, a trigger's lineage, the toolsets — is in
  (`openRunRequestedReads` in `disclosure-viewer.ts`, called by `run-setup.ts`),
  and only for a live requester reading
  as themselves (`viewer.userId` is the actor; never a delegated identity,
  never a delegated assignment, never a run nobody is live in). `roomShareOf`
  (`agent-message.ts`) then makes the reply the room's when every scope that
  would restrict it entered only through those reads (`requestedScopes` — a
  scope the platform had already assembled never counts, however often a read
  fetches it again), the asker may open every one of them (their disclosure
  viewer's scopes, captured with the turn; hosted mail's scopes, which no
  viewer holds, never qualify), and every private conversation behind it
  outside this room is the asker's own words — the author rule below is
  unchanged, and an unknown author fails it. The asker's own estate is
  shared the same way (decided 2026-10-03): their mail, their calendar, their
  personal memories carry `user:<asker>`, which their viewer holds, so their
  own answer in a room — even a DM that has somehow gained a second member —
  is the room's. Another person's `user:` scope is never in the asker's reach
  and always restricts; a Google read acts only as the person asking anyway.
  What never lands in a shared room is a card addressed to a person — a
  connect or permission card names their missing account and opens their own
  settings: it goes to their own Personal Assistant conversation, and the
  answer in the room says the connection happens privately
  (`requestGoogleCapability`; [google-workspace.md](google-workspace.md)).
  `createAgentMessage` then writes
  the reply with **no basis and no private source outside the room**, and no
  grant: there is no placeholder for anyone who reads the room, it streams
  live, and nothing links it back to where it came from, so a later reply,
  search or memory built from it treats the room as its source and nothing
  re-checks it. The message records who asked and in which message
  (`metadata.requestedShare`). The run's own records — its `RunBasisScope`,
  thought log, tool previews and checkpoint — keep everything it read, so they
  stay withheld from the room as before. A watch status edited in place
  (`replaceAgentMessageContent`) keeps the union stamp. No model call judges
  intent and nothing tracks the copy: by rule 3 the only content in the run
  beyond what the room may see is what the asker's own request fetched.
  Pinned by `worker/src/run/execute/requested-share.test.ts`,
  `worker/test/db/memory-gating.test.ts`, and end to end through the run
  executor by `worker/test/db/google-card-disclosure.test.ts` (the CEO's own
  calendar answer in a room with a developer is the room's, a developer asking
  for the CEO's calendar reads none of it, a connect card lands only in the
  asker's own conversation) and `personal-assistant-own-mail-disclosure.test.ts`.
- **A post shared into a room is the room's.** When a person with access to a
  source asks an agent to take something out of it and share it with a room —
  through the reply card's **Share this reply**, or the explicit request
  `send_message` judges — that one post is shared into that room for good (a
  reply the asker's own request built is the room's own content instead, as
  above; these two older routes still grant):
  a message grant has no expiry unless its caller asks for one
  (`grantMessageDisclosure`). It still ends when its text changes (the
  content-change trigger) or when its granter can no longer read its sources
  (re-checked on every read). From then on the post is room material:
  - An agent answering a person in that room reads it as the room does.
    `loadConversation` asks `resolveRoomSharedMessages` which turns in the
    window are shared into the run's room (a live `channel` grant to it, whose
    granter still satisfies the whole basis under the author rule) and admits
    them for any viewer who reads the room — before, a teammate's run saw only
    a placeholder for the post everyone could read. A run no person is live in
    (`readsRoomHistoryAsRoom`) still withholds them, so a scheduled post never
    carries a shared post's source out of the room, into search or memory.
  - Their lineage enters the sink through `addRoomSharedTurn`, kept apart from
    what the run read directly. `roomShareOf` (`agent-message.ts`) then decides
    the reply: when everything that restricts it entered only through posts
    shared into this room, and one person shared all of it and is the only
    author of any private source behind it, the reply is stamped with its
    whole basis and shared into the room by that person in the same write
    (`shareIntoRoom`) — so it streams live, reads like its post, and stays
    withheld everywhere else and out of search. The live text and tool lanes
    follow that decision; the thought log and a document stream stay on the
    whole basis, because a share into the room lifts neither record.
  - The source stays shut. A scope any direct read brings in — the locked
    document, the private conversation itself, a recalled memory — is not
    room-shared, the reply is restricted as before, and sharing more takes a
    new approval. Recall treats room-shared scopes as not held, so it never
    pulls more of the source into the reply. A reader who cannot open the
    source cannot have an agent open it for them: every read runs as its
    requester.
  - An edit closes the share like any other; a follow-up whose sources were
    shared by different people, or that also carries another author's private
    words, is not shared automatically. In a private room several people have
    spoken in, a reply already carries each of them as a source, so it cannot
    be shared one reply at a time either — unchanged by this rule.
  A post already shared into its room offers no share card
  (`message-read-model.ts`). Pinned by `worker/test/db/room-shared-post.test.ts`
  and `worker/src/run/execute/stream-disclosure-gate.test.ts`.
- A manual share publishes the content-free `message.disclosure.changed` event
  to the destination channel scopes. Open readers refetch the reply through
  the current predicate; granting it never puts its text on the realtime wire.
- A delivered DeepWater research is retained output of its product run. The
  Knowledge version it imports carries the run's full `source_scopes` and
  `disclosure_sources`, and its stored `report.md` / `sources.csv` are served
  only behind `isDeepWaterRunVisible` — the same predicate as the run's list,
  detail and card ([deepwater.md](deepwater.md) → "Artifacts").
- A task, plan, or child-agent activity row linked to a run is a retained run
  output: its reader must satisfy both the run channel entitlement and that
  run's disclosure basis. A task without a run keeps ordinary task visibility.
  That holds on every read that returns the row, list or single: the task list,
  the task detail, the board task list (`listBoardTasksForUser`,
  `api/src/services/tasks.ts`, used by `GET
  /api/projects/:projectId/boards/:boardId/tasks` and the MCP
  `nessie_board_get`) all leave an unreadable row out. `listBoardTasks`
  (`@nessie/team-admin`) is unscoped placement and must not be returned to a
  viewer directly.
- Message search reach is the same for every role — organisation and team
  owners and admins included — and follows Slack/Teams: public standard
  channels plus the conversations the searcher is a member of. A direct message
  or a system room (`systemChannelType` set: Personal Assistant, agent mailbox,
  external agent) is participant-only even when its visibility says public
  (`searchMessages`, `api/src/services/message-search.ts`). The channel read
  predicate (`getVisibleChannel`, `api/src/lib/request-helpers.ts`) must stay
  aligned with this rule. Both leave out a soft-deleted channel
  (`Channel.deletedAt`, stamped by a channel delete and by its project's
  delete) for every searcher, members of it included.
- `buildVisibleChannelWhere` (`worker/src/run/pa-tools/access.ts`) returns a
  top-level `OR`. Combine it with other predicates through `AND: [...]`, never by
  spreading it beside a second `OR`: the later key replaces the visibility rule
  and the query returns private channels the person never joined (this is how
  `channel_find` leaked). It also carries `deletedAt: null`, so every worker
  reader built on it — `channel_list` with `includeArchived`, attachments,
  message destinations, conversation search — never reaches a soft-deleted
  channel.
- Private-conversation material reaches an external browser URL or page
  (`browser_open` and `browser_act`) by the session the call targets, since
  those verbs have no original-author-bound, exact-content disclosure grant
  (`private-conversation-write-gate.ts`): a person's **personal session** stays
  open only while that person wrote every private message the run read; a
  **private session** follows the same author check, and since it names no
  owner any private read closes it; the **team session** is closed once any
  was read. No arm exempts the Personal Assistant, and a target that cannot be
  resolved is closed. The target is read from the database before any browser
  code runs (`browserWriteTarget`).
- A private source closes every project-operator write but `project_create`,
  which, like a personal browser session, takes only the asker's own private
  words (`blocksOperatorWrite`;
  [Create projects](personal-assistant-tools.md#create-projects-project_creator)).
- A person alone with a shared agent may export their own private words where
  the destination keeps the basis, reaches only them, or their exact request
  is judged and permitted (`requesterOwnsPrivateSources`, the exact-request
  permit, the DM arm for Clients records and the `schedule_task` room rule):
  [own words](disclosure-boundaries/private-conversation-lineage.md#own-words-what-a-person-alone-with-a-shared-agent-may-export).
- **A team-wide write with no basis of its own takes only the team's
  material.** The Outbox and an outreach batch are read by every member of the
  channel's team, so `teamAudienceBeyondTeamReadable` (`crm-write-disclosure.ts`)
  refuses any scope the team and organisation do not imply — a person's, a
  protected project's, a restricted room's, a private agent's, a document's —
  and only the exact-request permit
  releases a private conversation's own scope, never the others
  ([Outbox source admission](clients-outbox.md#agent-tools)). What every
  member of the team may read is implied: a public project, an ordinary public channel
  and a team-readable agent. A run carries its own room and its own agent as
  sources before it reads anything, so without this no run in a project's
  public channel could prepare a message. A document keeps the sources of the
  run that wrote it, and reading it brings them into the next run.
- **Scheduled tasks.** `schedule_task` saves the creating run's complete basis
  and private lineage beside its instructions (`config.taskDisclosure`), and an
  amendment adds its own; listing a task reads them back into the run. The fire
  stamps both on the hidden kickoff (`stampScheduledTaskKickoff`, the same rows
  `schedule_message` stamps on its saved message), which the fired run admits
  before its first turn, so its reply is restricted as the creating run's would
  have been — for every agent kind, the Personal Assistant included. A shared
  agent's private conversation is still held to the room rule above. The key
  is server-owned: no client edit sets or clears it.
- **A password entered through a secure-entry card is never a source and
  never reaches a model.** It is not something a run read, so it feeds no
  disclosure sink and stamps no basis; it is held out of every run's context
  instead (docs/plans/2026-10-05-finance-agent/handoff-and-secure-entry.md).
  The value exists in the person's browser until the press settles, the press
  request and API memory, the sealed `browser_secret_fills` row, worker memory
  during the one fill, and the page; it is absent from the card, its spec and
  resolution, every message, the run transcript and checkpoints, tool
  arguments and results, realtime frames, audit metadata and log lines. What a
  browser verb returns passes the session's scrub — every exact occurrence of
  a value entered into that session becomes `[secure entry]` — in an
  observation's node names and values before their 256-byte bound, and in the
  verb's whole result where `cloudBrowserTool` settles it (address, title, tab
  lists, a download's file name, an error), so a new verb cannot forget it. A
  short password or PIN receives the same exact-match protection; page text
  may become less readable when it contains many short matches. Independently
  of the scrub, an observation withholds the value
  of every node whose DOM element is a password input, whatever Chrome reports;
  a saved tab's address and title are scrubbed before they are kept; the
  session's origin gate persists the page's origin, never its address; and
  `browser_download` refuses on the document a value went into until the tab
  navigates, because page script holds the value there and a downloaded file
  is read back whole. The scrub is exact-match — a page that transforms the
  value before showing it defeats it — and when the deployment cannot open an
  entry to compare against, the verb returns nothing of the page rather than
  unscrubbed text.
- Private conversation authors decide export. Read the
  [private lineage contract](disclosure-boundaries/private-conversation-lineage.md)
  for author grants, unknown lineage, retained context receipts and queued briefs.
- Since viewer channel scope comes from `ChannelMember` rows alone, adding or
  removing one of those rows is itself a disclosure decision: it takes
  `canModifyChannel` (`packages/team-admin/src/resource-authority.ts`, applied
  in `api/src/services/channel-members.ts`), the same gate renaming and
  archiving take — any member of the channel, or an organisation owner or
  admin — with one carve-out: a person may always remove themselves.
- Spec and build status:
  [docs/plans/2026-08-11-disclosure-boundaries-build.md](../plans/2026-08-11-disclosure-boundaries-build.md).
- `@nessie/runtime`'s `publishMessageEnvelope` (`packages/runtime/src/message-envelope.ts`)
  is the one `message.new`/`message.reply` envelope for both the API and the
  worker — six literal payload objects used to retype it at each call site.
  What stays with the caller is the scope set, because who may see this is a
  disclosure decision the destination owns, and the failure policy, because only
  the caller knows whether a dropped announcement costs a refresh or a run.
- Subscription-time authorization is only half the rule: realtime delivery
  (`api/src/realtime/delivery-entitlements.ts`) re-authorizes organization,
  agent and thread-stream scopes **per event**, the same way channel and
  dashboard scopes already did, because revocation takes effect on the next
  request and a WebSocket or SSE stream may never make one. Each predicate is
  memoized for `REALTIME_ENTITLEMENT_TTL_MS` (5 s) so a token-per-delta stream
  costs one query per window rather than one per token; a revocation stops the
  stream within that same 5-second window, not at connect time.
- Deactivation keeps `ChannelMember` rows as history, and `getVisibleChannel`
  asks only "public, or a member". So the per-connection channel gate in
  `api/src/realtime/notification-delivery.ts` — which the WS, user-SSE and
  thread-stream lanes all ask — first requires the memoized organisation gate
  (`canAccessOrganizationEvent`: an `OrganizationMember` row with
  `deactivatedAt: null`). A deactivated member's open stream stops within one
  window, at the cost of at most one extra membership query per window per
  connection.

## Coding session transcripts

Managed coding sessions on updated computers report messages, tool input and
output, and file changes to Nessie. Nessie Computer scrubs known secrets and
recognised credential formats before writing or uploading those events. Tool
output may still contain sensitive project data, including paths and code.

Each upload must pass the current signed connection and match the original
session's private pairing. In a UOA organisation it must also match the
accepted session start and owner generation. Terminal screens, external native
sessions and retained T3 sources use their existing paths.

Events are encrypted at rest and expire 30 days after acceptance. Reconnecting
continues from the last accepted sequence, including after expiry, so a retry
cannot restore expired events. People can read only sessions they can currently
open from their selected team. Ending a share withdraws access to subsequent
reads and sends a content-free inventory refresh. Removing or revoking the
computer deletes its transcript events and retained controls.

## Folder sync disk mirror

Folder sync copies a person's documents onto their own computer, where no access check runs once a file lands, so the mirror holds only what that person may read now and leaves out what a disk copy would newly disclose: it runs only on a `private` computer and only for its pairing owner (a shared computer would hand one person's reach to everyone who uses it); `sensitive` and `restricted` spaces and pages the owner can read are mirrored like any other, because they are the person's own documents and the owner's computer is theirs (the product ruling that syncing means syncing all of them); agent homes and agent-private spaces and pages are left out, being an agent's store rather than the person's; a page with any version whose disclosure basis the owner cannot satisfy is absent and never named, unless its released published body can be mirrored read-only; and pages reachable only through a per-page share are absent, because a share has no folder to live in. Losing access moves the mirror into the computer's owner-only sync trash on the next pull. The mirror is never an executor workspace folder, so agents cannot read documents through it around the knowledge tools and their source sink. See [the folder sync standard](folder-sync.md#what-is-mirrored).

## Agent queue history

The legacy `/api/mailbox` operator read and its claim/deliver actions use the original thread's live conversation audience, selected team and both agents' current visibility before returning a body. Organisation administration does not grant private-conversation access. Persisted mailbox `basis` and `disclosureSources` are checked by the same disclosure predicate as replies; malformed provenance and records without an original readable thread are withheld. Queue delivery state is never a permission to read its contents.

Agent Store memory seeds are published text filed under the installing agent,
with no private conversation sources. A seeded experience may use its new
shared agent's team audience because it is a publication being copied, rather
than private learning being widened. Private installs retain their home
conversation audience. Their recall and memory-service admission still cross
the ordinary selected-team and source-scope gates.

Autonomous project disclosure revalidation uses the same live bound-project
predicate as ticket access (`@nessie/db.agentBoundProjectWhere`). A configured
agent project is not a project-read grant. Only a binding to a current channel
in the selected team's undeleted project admits that project's context;
removing, archiving or deleting the binding channel revokes it on the next read.

Private source-room scopes require current membership or agent binding in a nondeleted room.
Retained membership/binding rows after soft deletion never admit historical document bytes.

### Exact search and owner-memory source proofs

See [exact source-version and owner-memory proofs](source-provenance.md) for
retrieval, native page locking and the focused source-provenance gate.

## A teammate's calendar, shown by its owner's choice

The team's week (`GET /api/calendar/team-week`) is the one place a person's
connected calendar reaches another person, by the owner's own choice
(`calendar.teamVisibility`) and nothing else. On the page it is not a run and
feeds no `ConsumedSourceSink`; an agent reads it only as the person it works
for (`calendar_events_list` with `scope: "team"`, the same function), and that
read stamps its basis. The rules are in
[the team calendar](team-calendar.md#an-agent-reading-the-week).
