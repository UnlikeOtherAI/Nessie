# Client next steps and reminders

Clients → Tasks (`/comms/tasks`) owns operational next steps. It defaults to
Mine and offers everyone, one current team person, overdue work and history.
The shared cursor pager reaches every page; current CRM access is checked for
each scanned page, so a CRM disclosure-filtered page can be short or empty
while Next remains available. The initial query applies canonical Task/project
visibility before choosing rows or cursor boundaries; hidden project IDs and
dates never enter another person’s pagination cursor.
Every CRM record's **Next steps** tab opens the same list, filtered explicitly
by that exact provider, object and record. **Add next step** creates work for
that record; every task links back to the canonical CRM record page, where its
business, location, people and relationships remain available.

Nessie's existing `Task` is the work authority, as decided in the
[Clients architecture](../plans/2026-09-28-comms/architecture.md). DeepCRM also
has native `crm_task_create`, `crm_task_update` and `crm_tasks_list`; those are
provider records, not a second copy of Nessie operational work. This workflow
neither writes nor mirrors those records. The Task stores a typed stable CRM
reference, its own title/detail, assignee, due date and optional reminder time.
It stores no CRM display name or customer field values, and no UOA profiles or
membership copies. The UI resolves linked names through a current CRM read.
Browser-created next steps are team-owned projectless Tasks. An agent creates
work on the actual bound conversation’s project and default board, resolved by
the API, so project-restricted chat/research stays inside its existing Task
audience. The Tasks home lists every entitled project in the selected team;
a session’s ambient project never narrows that list. Changing an existing Task
checks that saved destination rather than moving it into the current room.

The browser and `clients_tasks` agent tool use one API-owned service and the
existing Task creation, update, transition and event machinery. CRM reads check
the selected team's current authority and caller's record access before showing
or changing work. The assignee comes from the current selected-team directory;
UOA remains authoritative for signed-in people. Another team's person or record
cannot be linked. Missing records are withheld; provider outages remain visible
errors. Access to a CRM record does not grant another team's task access.

Tasks list, detail and creation use the existing Help/Chat current-page driver
and reviewed procedure framework. Procedure identities are the generic
`/comms/tasks` and `/comms/tasks/:taskId`; saved Task IDs and CRM references do
not enter those shared identities. The canonical Clients cache family lives in
`facades/comms/keys.ts` under the Task root, so ordinary Task events and mutations
refresh the list, detail and current-team people picker together. Back labels
use the shared navigation translation map in every supported locale.

## Chat contract

A person asks a permitted shared Clients agent in an appropriate conversation
to create a next step, name its responsible colleague, due date and reminder.
The model resolves the named customer with `clients_tasks { action: "search",
query, kind }`, reuses the returned stable reference, and resolves the colleague
with `clients_tasks { action: "people" }`, then calls `clients_tasks` to create.
Search and Task list continuations accept the returned opaque `nextCursor`
with the same query, so the agent can reach later matches.
List returns the saved Tasks and history; reschedule requires an exact task ID
and new date. Complete and cancel preserve history, with an optional reason.
The tool acts only on a live human-origin run in the selected team, through the
existing internal worker transport, current human/selected-team authority and disclosure gates.
The agent must explicitly hold `clients_tasks` and be bound to the actual project
conversation the person can currently open. Outbound channel grants are not
required for internal Task work; the identity and sending tools retain their
existing channel gates.
Customer-origin runs cannot hold it. Private source content cannot be published
into this shared Task surface. No permission, connector or disclosure fallback
is introduced to make an otherwise denied conversation work.

Times supplied by the model are explicit ISO timestamps with an offset. The
existing model clock context governs relative-date interpretation; no keyword,
regex or server-timezone interpretation is added. The browser's date controls
use its local timezone and name that zone above the form. UTC instants are
stored. Due date and reminder time are separate: a due date alone creates no
reminder. The reminder can precede the deadline. When rescheduling through chat,
omitting `remindAt` preserves its offset from the deadline; explicitly
provide another reminder time or null to choose otherwise. The browser shows
both controls. Reschedule and cancel reasons are optional.

`clients_tasks_read` is the read half for any agent on a Clients channel:
`search`, `list`, `read` and `people`, through the same operations. It is
`safe`, needs no live person and no `clients_tasks` grant; its access is a
Clients channel row that still stands, and the conversation rule is the one
above (`clientTaskReadProject`). In a scheduled run it reads as the person the
run carries, verified afresh on every call, and a refused person pauses the
schedule for reauthorization
([CRM record reads](clients-crm-records.md#reads)). What it returns is what
that person may read, so every result stamps `user:<person>` beside the team,
attended or scheduled, as a record read does: a reply built from it stays
restricted in a room with other readers, and a team-wide write after it (a
next step with no project, the Outbox) refuses. `clients_tasks` keeps every
action, and the writes keep needing a live person. A next step with no
project is the team's to read, so a write after the run read anything beyond
the team's material is decided by
[requester authority](disclosure-boundaries/requester-authority.md) in the
handler: the person whose live turn the run serves must be able to read every
source right now, their direct conversation with the agent included, whoever
wrote in it; otherwise nothing is changed. A next step in a project keeps that
project's destination check. A customer's wake and an untrusted event's wake
hold neither.

Reply or decline meaning is the model's decision. A person can ask the agent
to cancel or replan obsolete follow-ups after it reads that evidence; there is
no text-matching automation or automatic customer send. The workflow does not
change the CRM provider, HubSpot sync, customer communications or standing grants.

## Reminder delivery and history

A reminder uses the existing delayed PostgreSQL queue, topic
`client-task.reminder`. Task creation or rescheduling writes its time and
monotonic generation together with the queue receipt inside the Task write
transaction. The queue receives the stored absolute UTC `remindAt`, independent of transaction
start time; an unexpectedly early receipt defers through the queue retry contract
instead of being acknowledged. The queue key is `client-task-reminder:<taskId>:<generation>`.
The handler locks the Task and rechecks generation, exact stored time,
assignment, archive and terminal status before inserting one recipient-private
`task_due` UserAlert. This is an in-app bell reminder, not an agent inference
run, push notification or customer send. The alert opens the exact saved Task for its assignee. Its bell row stays
generic: no task title, body or CRM label is hydrated. Normal alert reads
recheck recipient/team access, and the destination repeats Task and current
CRM record admission before revealing details.

Rescheduling retires earlier unread task reminders. Old queue rows remain
intact and settle harmlessly when their generation no longer applies.
Completion, cancellation and failure suppress pending delivery and hide old
alerts. Queue retries and the unique user/event key prevent duplicate reminders.
No stuck or superseded receipt is hand-deleted to hide a failure.

Task events retain creation, date/reminder changes, completion and cancellation.
A date change records both old and new dates and optional explanation; a status
change records its optional explanation. The task detail shows that history and
the current next due date, with the latest 200 events displayed. All earlier
events remain stored. CRM and UOA labels are resolved for the current viewer
rather than copied into history.

## Verification

Run `test:client-tasks` through Turbo on API and worker with an exclusive,
migrated `DATABASE_URL`; export the standard hosted test encryption ring.
The API gate checks saved Task/queue/alert rows, rescheduling and cancellation
fences, selected-team assignment/read boundaries, CRM availability and optional
reasons. Worker tests check the agent's exact structured request and stable
run/tool-call idempotency key. `test:client-tasks-chat` exercises ordinary
human messages through scripted inference, real tool dispatch, the internal
HTTP transport, actual API sponsor admission and PostgreSQL. It resolves a
company name and assignee from admitted tool results without any outbound
endpoint, creates a project-owned Task, reschedules with and without a new
reminder, cancels without a reason, and reads back saved state. It checks
stale-generation suppression, durable queue receipts and a near-term reminder
claimed and acknowledged by the normal PostgreSQL queue consumer. This
proves the pipeline contract, not live-provider language interpretation.
The local headless `@nessie/admin test:e2e:client-tasks` journey uses synthetic
intercepted CRM/task responses at desktop and phone sizes. It checks every
supported Task control through the shared current-page SDK and changes the
overdue filter through an observed `page_select` reference. Live model and
signed-in production acceptance must be reported separately from those fixtures.

Person Overview shows the first three open follow-ups, their owner, due date and
reminder time. Add follow-up uses this same task editor; All follow-ups opens
the record-scoped Next steps tab. Preview queries ignore list filters elsewhere.
