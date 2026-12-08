# Private conversation lineage

Chapter of [the disclosure-boundaries standard](../disclosure-boundaries.md).

- **A private conversation's author, rather than its agent's owner or another
  reader, decides export.** `MessageDisclosureSource` carries the source
  channel and each human author whose private turn entered a derived message.
  A one-message grant needs that exact single author; a multi-author private
  conversation therefore stays withheld until each author has a deliberately
  scoped route. Standing grants never cover private conversation lineage. A
  `send_message` into another room creates the same one-message grant on
  [requester authority](requester-authority.md#messages-into-another-room),
  with no model call and no author check of its own. Read-time grant
  evaluation keeps the author check, so grants made before lineage existed
  cannot release a private conversation, a valid author can renew the same
  one-message grant, and a share by anybody else stays withheld.
  The acknowledgement submits the exact rendered reply body; a concurrent
  replacement revokes earlier grants and a stale acknowledgement is refused, so
  a grant never covers content its author did not inspect.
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
  sharing and external writes still require the original author's consent.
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

## Own words: what a person alone with a shared agent may export

A person talking to a shared agent can use everything they could use
themself, as long as nobody else's private words are in the run. A write from
a private room is allowed when one of these holds:

- the destination keeps the run's basis, so its readers are filtered (a
  reply, a draft version, a DeepWater brief and its report);
- the destination's only reader is the person asking (their own DM, their
  personal browser session, their personal MCP account, a new project whose
  only member they are, their own CRM watch);
- every private source was written by the live person asking, and the model
  judges that their raw message asked for exactly this call.

Anything else is refused as before. A private channel with several authors,
recall of another room, a legacy or unknown author and an unattended run keep
every limit.

The Outbox no longer asks who wrote the words. A prepare or revise is decided
by [requester authority](requester-authority.md):
the live person asking must be in the team and able to read every source,
private conversations included (`assertWriteReleasable`, in the handler). The
other tools here move to the same rule in turn.

- **One predicate.** `requesterOwnsPrivateSources(context, requesterUserId)`
  (`worker/src/run/execute/private-conversation-write-gate.ts`): sources
  exist, none has an unknown author, every author is that person, and their
  own live turn is open on the run (`openRunRequestedReads`). The plain author
  comparison behind it, `privateSourcesAuthoredBy`
  (`worker/src/run/mcp-private-destination.ts`), is the one test the personal
  browser, personal MCP, operator and CRM permit checks use.
- **The exact-request permit.** `ticket_create`, `ticket_update`,
  `kb_comment_add`, `kb_comment_reply`, `kb_note_add`, `clients_tasks` writes,
  `clients_workspace_change` and table writes pass the gate only
  while the predicate holds (`ownWordsExportTool`). The run authorizer then
  proves the same facts from the database (the raw request is the running
  run's trigger, the open turn is this message, nothing wider than the person
  was read) and asks the model whether that request asked for exactly this
  call (`authorizeOwnWordsExport`, `crm-write-disclosure.ts`). The permit is
  bound to the exact call, lasts 30 seconds and is used once; the handlers
  that consume it refuse a call without it at dispatch too. A second or
  unknown author, a replayed turn, a delegated child or a refused judgement
  gets none.
- **Sends to people outside the team** (`email_send`, `mailbox_send`,
  customer replies, public comment replies) open when the live person asking
  can read every source ([requester authority](requester-authority.md#sends-to-people-outside-the-team)),
  whoever wrote it, and then wait for their own approval.
- **Still refused.** Newsletter writes, workflow writes (the organisation's
  catalogue, read across teams), the team browser session and operator verbs
  into wider rooms.
- **`kb_publish_request`** is not gated: its handler already answers a run
  with private sources with the draft's review link and writes no approval,
  so no title or reason is copied. Publishing keeps the version's restrictions.
- **DeepWater** opens to the sole author's live turn. The brief starts with
  the run's consumed sources and every content-bearing call unions the run's
  sink in ([DeepWater](../deepwater.md)); its report keeps them.
- **Clients records and watches** are admitted in the person's own DM with a
  team agent holding the grant (`prepareClientsManagementActor`): its key names
  them and they are its only member. Writes keep the CRM permit. Client Tasks
  from that DM join the team's root project (`clientTaskAgentProject`).
- **`schedule_task`** saves its instructions with no basis or lineage, and the
  fire posts them as an unstamped kickoff (`worker/src/control/trigger-run.ts`).
  So after a shared agent read private conversation, a task, and an amendment
  of one, may report only into the room the words came from, and only when
  every private source came from that room. The fired run reads them again
  from the room's own history, with their lineage. `schedule_message` carries
  its sources on the saved message and is not held to this.
