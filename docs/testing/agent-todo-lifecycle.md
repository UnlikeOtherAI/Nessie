# Agent to-do lifecycle verification

The To-dos tab owns checklist instances and templates. A conversation's existing
progress card is the in-context doorway; normal completion stores its id-only
`todoRef` on the reply, and the client resolves that instance through its normal
access route.

An executing step is running. A missing input leaves it pending, with the
blocker in a note when its provenance permits one. Failed means an attempted
operation failed; completed means its work is done. Progress counts measure
work within that step, never the checklist-wide completion fraction. The loaded
step-update schema states this distinction; it adds nothing to the always-present
system prompt. Live verification must check the persisted state as well as the
agent's prose description.

Run the focused worker gate through Turbo with an exported, migrated disposable
`DATABASE_URL`:

```sh
DATABASE_URL=… pnpm exec turbo run test:todo-lifecycle --filter=@nessie/worker --concurrency=2
```

The gate includes real PostgreSQL start, step-update and successful-completion
services, existing private tool provenance tests, and reply-delivery regressions.
It covers:

- A run cannot start a second open checklist, but can finish one and start the
  next. Shared and requester-private replies reference the current checklist,
  even if someone subsequently edits the older finished one.
- When all checklists are finished, the reply retains the latest completion
  timestamp from that run, even after a later title edit to older work. Update
  time and id break ties. Completed results rank ahead of cancelled rows; if
  no completed result exists, the latest cancelled instance remains visible. Terminal instances remain associated until the
  existing terminal follow-up releases them.
- Reply association uses the existing agent, organization, selected-team and
  private-home owner predicates. Another run's work is excluded. Fixture rows
  with mismatched team/principal correlations are also excluded even though the
  database's single-column run FK permits those correlations.
- Terminal cleanup leaves unfinished work open. An explicitly created
  continuation must claim that exact instance before updating it; persisted
  progress and the completion reference then use the new run. This case verifies
  the service handoff, not the checkpoint admission or model's choice to reclaim.
- Ordinary run completion leaves `goalOwnerId` empty and creates no OutcomeJob.
  Private free-text provenance and realtime invalidation remain covered by the
  existing private tool cases.

These are controlled persistence and delivery checks. They do not prove that a
live model discovers checklist tools from ordinary requests, writes every
claimed progress update, resumes the correct instance without coaching, or
creates reusable templates spontaneously. Those require separate real-provider
conversation evidence. One active checklist and the absence of agent-authored
step-text editing remain intentional contracts.
