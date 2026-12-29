# Agent to-do lifecycle verification

The To-dos tab owns checklist instances and templates. A conversation's existing
progress card is the in-context doorway; normal completion stores its id-only
`todoRef` on the reply, and the client resolves that instance through its normal
access route.

In the agent setup fixture, `?scenario=settings&tab=advanced&pending=todos`
holds the to-dos switch write open. The selected value should be visible
with the switch disabled. In the normal case it becomes editable once the
agent detail refreshes. With `&refuse=web` it returns to the saved value
and offers another attempt. Both Advanced and To-dos use this switch.

Every agent receives one shared instruction to use available To-dos for repeatable
multi-step work, reuse or propose a template, and record progress against completed
deliverables. This stable prompt line does not depend on an existing template or
open instance and grants no tools or permissions. The separate, capability-gated
facts block still supplies the entitled inventory and tool-catalog doorway.

An executing step is running. A missing input leaves it pending, with the
blocker in a note when its provenance permits one. Failed means an attempted
operation failed; completed means its work is done. Progress counts measure
work within that step, never the checklist-wide completion fraction. The loaded
step-update schema states this distinction; it adds nothing to the always-present
system prompt. Live verification must check the persisted state as well as the
agent's prose description.

The loaded `todo_start` contract has three exclusive modes: `title` with
ordered `{ title, instructions }` step objects creates new work without an
existing id; `templateId` with an optional title copies a selected active
template; `todoId` alone adopts selected open work. An exact requested title
and step order survive persistence. Existing inventory does not force a new
checklist to adopt an unrelated id or template. Template proposals save
reusable instructions and do not create a pending instance.

When the request is to save pending work, its prerequisites remain unexecuted
and unread. Missing attachments or decisions belong in pending deliverables;
the checklist contract has no file or workbook association argument. Models
judge those instructions from the request. The handler cannot infer whether
a different but valid title, template choice or later read was intended.

Run the focused worker gate through Turbo with an exported, migrated disposable
`DATABASE_URL`:

```sh
DATABASE_URL=… pnpm exec turbo run test:todo-lifecycle --filter=@nessie/worker --concurrency=2
```

The gate includes real PostgreSQL start, step-update and successful-completion
services, existing private tool provenance tests, and reply-delivery regressions.
It covers:

- Malformed string steps, absent instructions, empty/oversized lists, mixed
  start modes, invalid ids and invented top-level file/workbook associations
  fail before the handler reads its context. The focused start-contract test
  persists exactly two ordered pending steps with exact English, Czech,
  Spanish and misspelled German titles, retains a missing-input note, and
  leaves unrelated inventory unchanged. These supplied-argument fixtures do
  not prove natural-language understanding. The frozen bank's two-step case
  remains separate from the three-step native conversation acceptance.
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

Step updates distinguish measured progress from checklist completion. Omitting
`progress` preserves the saved measurement; explicit `progress: null` clears it
without changing the step's status or note beyond the other supplied fields.
API and worker share the same bounded count validation. Clearing retains the
selected-team/private-home, live-run ownership and human terminal-status fences.
After consuming a source outside the saved checklist's allowed scope, only
status updates without notes or measurements remain writable; `progress: null`
may clear an old count. The loaded tool description reflects that numeric
measurements also carry provenance restrictions, even without a unit.
The worker lifecycle gate includes count preservation and explicit clearing;
the API `test:todo-lifecycle` gate covers the authorized write/read round-trip.
No renderer infers whether a measurement was erroneous or silently removes it.

The instance's Open thread link resolves the current entitled conversation and
uses its canonical channel/thread path. Missing, refused or previous-thread
placeholder reads expose no destination. Run `test:e2e:todo-doorway` on the
owned admin port for desktop/phone exact arrival, reload, Back and refusal.
Its HTTP/socket fixture renders the production shell and shared navigation;
it does not prove a live model corrects previously recorded measurements.

Shared template proposals reject scoped context before creating a draft. A fresh
human conversation can itself carry scoped sources, so the refusal must not
promise that another fresh conversation will succeed. The existing human
authoring doorway is this agent's To-dos tab → New to-do → Save as template.
Manual creation and later agent reuse are separate acceptance cases from an
agent-authored proposal; neither is evidence that the blocked proposal worked.
On web, iOS and Android, **Open to-dos** on a proposal card opens the proposing
agent's To-dos tab (`?tab=todos`) without answering the request. The agent page
journey checks the visible draft and the absence of a link when the approval
does not identify an agent.
An ordinary agent's exact one-person home can save requester-private templates
and instances. The existing To-dos inventory shows the caller's private rows
beside entitled team rows; another member or organization admin cannot read
those private rows. A team template can be copied into a new private instance.
The home admission checks the live single member, single agent binding, DM
type, non-archived lifecycle and owning project team, not only its key.
The additive database trigger admits ordinary-agent private principals only
for that exact home and permits a shared template to seed a private instance;
built-in private-only rules, legacy shared rows and immutable ownership remain.
Existing team rows retain team ownership, including when addressed by id from
a private home. The worker refuses text-bearing starts, dated titles, notes and
progress measurements when their consumed sources do not fit the persisted
target scope; status-only updates remain writable. No legacy row is reowned
from its conversation, and mixed private sources cannot be saved into a private
checklist. The create editor offers Only you in a verified private home and
Shared with team when team creation is allowed.
Run `pnpm --filter @nessie/admin test:e2e:todo-private-visibility` on the owned
admin port for desktop and phone proof of the private badge and default
visibility control. Its HTTP fixture proves rendering, not backend ACL.
An agent may start an active template with an optional instance title, for
example a dated handover. That changes only the new instance title; it does not
rename the template, change its version or steps, or rename an existing to-do.
The title passes the same private-text provenance check as standalone steps.

In the web template editor each change replaces the whole draft. Clearing a
required field must retire the preceding pending edit, including on blur and
close. When another window saves a newer revision, the editor displays that
revision and retires pending edits from the older one. The next intentional
edit saves against the new revision. The personal-todos browser journey
checks both cases with a controlled clock and a versioned fixture.

The conversation card counts only `completed` steps as completed. Failed and
skipped steps retain their distinct marks. Pending notes remain visible outside
the fold so waiting for input is not hidden. The same accessible step mark is
used in the To-dos instance detail: only structural `running` steps animate,
with the existing reduced-motion convention; waiting steps stay still.

The existing `run.updated` announcement follows successful ownership cleanup.
The admin refreshes the mounted conversation cards and the affected agent's
inventory on settled or waiting dispositions, cancelling any pre-event initial
read before the entitled refetch. It never derives checklist or step state from
the run outcome. `agent.todo.updated` uses the same ordering for step updates.
The focused admin `test:deepwater-research` gate includes the count, mark,
pending-note and delayed-read regressions; browser acceptance is recorded
separately from these controlled source checks.

Run the production chat card boundary evaluation with
`pnpm --filter @nessie/admin test:e2e:todo-progress` on the owned admin port.
It doubles only authorized HTTP records and activity events, and verifies actual
CSS animation and reduced motion, completion refresh from Running to persisted
Open, unchanged waiting steps, step completion ticks and reload at 1280/390.
The same run opens the owning To-dos detail and checks its shared mark and
terminal refresh. The final 1280/390 pass at `59a2285b5` records actual `spin`
with a one-second duration and `none` under reduced motion; page errors, console
errors and unhandled boundary requests are empty. This fixture does not prove a
live model records running statuses correctly.

## Approval status on a shared draft

The template detail reads `GET /api/v1/workflows/approvals` with `agentId`,
`todoTemplateId` and `limit=1`. The server applies the template ID and
`agent.todo_template.publish` action inside the existing approval audience
before counting and paging. The reader must have access to the proposal.
The conversation card remains the only place to answer it.

Open the shared draft with more than 50 newer, unrelated approvals. Check
the status on web, iOS and Android. Edit the draft or archive it. The old
request no longer describes the version on screen. In the personal-todos
fixture, use `?persona=admin&proposal=pending` and `&proposal=rejected`.
Open **A draft for review** and check that another revision clears the badge.

## Repeated template steps

Create a private template with one step titled `New 1`. Reopen it, add a
second step and move the blank row above the saved one. Give both rows the
same title and instructions. After the edit saves, reopen the template and
create a to-do from it. Completing the first step must leave the second
pending. Repeat with the added row below the saved one. The API must preserve
the original step key in both orders and still reject duplicate explicit keys.
