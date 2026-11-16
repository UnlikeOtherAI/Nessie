# Private conversation lineage

Chapter of [the disclosure-boundaries standard](../disclosure-boundaries.md).

- **A private conversation's author, rather than its agent's owner or another
  reader, decides export.** `MessageDisclosureSource` carries the source
  channel and each human author whose private turn entered a derived message.
  A one-message grant needs that exact single author; a multi-author private
  conversation therefore stays withheld until each author has a deliberately
  scoped route. Standing grants never cover private conversation lineage. An
  explicit request can create the existing one-message grant automatically,
  but only after the utility model judges the current author-authored request
  against the exact proposed content and destination and the server proves the
  requester is that recorded source author. Read-time grant evaluation repeats
  that author check, so grants made before lineage existed cannot release a
  private conversation and a valid author can renew the same one-message grant.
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
