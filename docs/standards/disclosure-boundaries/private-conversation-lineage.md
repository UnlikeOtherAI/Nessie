# Private conversation lineage

Chapter of [the disclosure-boundaries standard](../disclosure-boundaries.md).

- **Lineage names the private conversations a derived message came from.**
  `MessageDisclosureSource` carries the source channel and each human author
  whose private turn entered a derived message. A one-message grant lifts it
  while its granter can read each of those conversations as well as the rest
  of the basis, whoever wrote there
  ([requester authority](requester-authority.md#shares-and-grants)); a
  granter who leaves one stops lifting it on the next read. Standing grants
  never cover private conversation lineage. A `send_message` into another
  room creates the same one-message grant on
  [requester authority](requester-authority.md#messages-into-another-room),
  with no model call. A private channel in the basis with no lineage row (a
  message from before lineage existed, a partial backfill) is never lifted by
  a grant and cannot be shared. The acknowledgement submits the exact rendered
  reply body; a concurrent replacement revokes earlier grants and a stale
  acknowledgement is refused, so a grant never covers content its granter did
  not inspect.
  Missing lineage fails closed for sharing. Transcript, attachment, checkpoint,
  memory and conversation-search reads carry known lineage forward and mark an
  older/agent-derived source with no durable author as unknown; a known turn in
  the same channel cannot re-attribute it. An unknown private author does not
  revoke an entitled reader's access to conversation history. Nor do authors
  decide what a computer running a local model is sent: it shows the prompt to
  nobody, so the one rule there is that the person asking can read every source
  ([local models](../local-ollama-agents.md#execution-and-storage) → "What a
  computer may be sent"). Lineage is recorded the same either way. Context receipts
  retain that marker and require its channel in the currently readable basis;
  whether it may be shared or written elsewhere follows the section below.
  The source sink snapshots only channel and author, so database join fields
  such as `messageId` cannot change a receipt's hash after schema validation.
  `RunCheckpointDisclosureSource` and
  `ThoughtDisclosureSource` retain only server-derived channel-and-author
  provenance; a checkpoint writes its body, basis, and source rows atomically,
  while a legacy checkpoint or thought without source rows remains unknown on
  recall. Thought capture may union provenance from its actual input, but never
  invent an author from channel membership, an actor, or metadata. A handoff
  brief, delegated subtask assignment, or peer-delegation mailbox brief is a
  hidden trigger message, never an untracked prompt override:
  it stamps the inherited basis and these same original authors before the child
  run receives its bytes. Public conversations create none. A DeepWater wake
  kickoff is the same kind of hidden trigger: it carries the research run's
  full, unsubtracted `source_scopes` and `disclosure_sources`, and the woken
  run admits them as its trigger's lineage.
- A queued trigger owns its author provenance even after it leaves the recent
  transcript window. `admitTriggerMessageLineage` reads the trigger's own
  channel, role and raw-human author fields before its content or pinned
  instructions enter a prompt; hidden system briefs keep their stored lineage.

## Where a private conversation's material may go

After a shared agent read private conversation, a write that carries it
somewhere else is allowed when one of these holds:

- the destination keeps the run's basis, so its readers are filtered (a
  reply, a draft version, a DeepWater brief and its report);
- the destination's only reader is the person asking (their own DM, their
  own CRM watch);
- the live person asking is in the destination's audience and can read every
  source right now, whoever wrote it
  ([requester authority](requester-authority.md)). That decides the Outbox,
  outreach batches, tables, newsletters, Clients team writes, tickets and
  every other project write, document comments and notes, project-operator
  writes, messages into another room, shares of a reply, and sends to people
  outside the team, which then wait for their own approval.

Anything else is refused. A run nobody is asking in, a source the person
asking cannot read and automatic recall of another room keep every limit.

**Still decided by authorship.** These compare who wrote the private words
with one person, and an unknown author fails them:

- **DeepWater** opens to the live person asking while they wrote every
  private source (`requesterOwnsPrivateSources`,
  `worker/src/run/execute/private-conversation-write-gate.ts`, with their own
  turn open on the run). The brief starts with the run's consumed sources and
  every content-bearing call unions the run's sink in
  ([DeepWater](../deepwater.md)); its report keeps them.
- **A personal MCP account** takes only its owner's own private words
  (`blocksPrivateMcpDestination` and `privateSourcesAuthoredBy`,
  `worker/src/run/mcp-private-destination.ts`); a shared credential takes
  none.
- **The browser**: a personal session stays open while its owner wrote every
  private message the run read, a private session names no owner so any
  private read closes it, and the team session is closed.
- **A wireframe package edit** shares only its editor's own instructions from
  the package's private editing conversation (`sharedWireframeOutputBasis`).
- **A published document body's share** with its project needs the one
  author of any private conversation behind it
  ([document body sharing](../document-body-sharing.md)).

**Other rules that stay.**

- **Workflow writes** (`workflow_create`, `workflow_update`) stay refused: a
  workflow is the organisation's catalogue, read across teams.
- **`kb_publish_request`** is not gated: its handler already answers a run
  with private sources with the draft's review link and writes no approval,
  so no title or reason is copied. Publishing keeps the version's restrictions.
- **Clients records and watches** are admitted in the person's own DM with a
  team agent holding the grant (`prepareClientsManagementActor`): its key names
  them and they are its only member. Writes are released on requester
  authority. Client Tasks from that DM join the team's root project
  (`clientTaskAgentProject`).
- **`schedule_task`** saves its instructions with no basis or lineage, and the
  fire posts them as an unstamped kickoff (`worker/src/control/trigger-run.ts`).
  So after a shared agent read private conversation, a task, and an amendment
  of one, may report only into the room the words came from, and only when
  every private source came from that room. The fired run reads them again
  from the room's own history, with their lineage. `schedule_message` carries
  its sources on the saved message and is not held to this.
