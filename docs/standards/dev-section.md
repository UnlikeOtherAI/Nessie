# Dev — tickets being developed, and the machines they run on

[Builderella in Machines](../testing/builderella-builds.md) covers the trusted fleet connection,
build observations, agent access and confirmed stops. Availability remains a separate control.

Dev is the top-level section below Projects where a team follows software
development: which tickets are being developed, which coding sessions work
them, on which machines, and how much those machines can take. Its home is
**Work**, a list of tickets, not of sessions or computers.

Coding sessions come from two places. **T3 Code** ([pingdotgg/t3code](https://github.com/pingdotgg/t3code), MIT)
runs coding agents as threads on a developer's own machine; each developer
installs it and signs in to it. Nessie connects to a developer's T3 Code
environment from outside, as an app, when that developer chooses, and contains
none of it. A thread Nessie starts for a ticket is an ordinary T3 Code thread
and appears in T3 Code's own apps; a person answers or steers it there, and Dev
shows its log and its session organization actions. **Nessie Computer's own sessions** (`native`) keep
the session screen Dev has always had, where their owner answers requests.

Dev lists local T3 Code sessions by default for the owner of an online private
Nessie Computer in the selected team. The computer must be paired and T3
Code must be running under the same user account. The first list read opens
a renewable feed. Pause, session hours, local app settings and explicit
command restrictions still apply. Turning off **Show T3 sessions** clears
the list and pending exchanges. Re-enabling it starts a fresh feed.

Opening a listed session requests T3's bounded snapshot over the signed
Nessie Computer connection. No T3 Connect tunnel, separate Dev environment
or per-session grant is needed. The web view polls the latest window, pages
back with the conversation cursor and uses each work section's own cursor
to expand it. The session routes under
`/api/v1/executors/:id/t3-sessions/:threadId` include `/history`,
`/items?itemId=…`, `/send`, `/interrupt`, `/respond` and `/inspect`.
The computer resolves the workspace and diff from the session itself.
The native views show paged messages, sending, steering and stopping.
The web view also supports approvals, input requests and work details.
Ticket pages keep their own controls and organization holds.

On Windows the T3 server may run elevated, for example from an S4U scheduled
task, from release 1.1.30. The computer then reports it only when T3's
`userdata` folder is inside the owner's profile, nobody but the owner, the
administrators and Windows can change it, and the server process is older than
its `server-runtime.json`. Earlier releases report neither for an elevated T3.

The decisions, routes, storage and tranche ownership are in
[the Dev on T3 Code plan](../plans/2026-12-07-dev-on-t3/overview.md); the T3
wire contract, stage precedence and launch receipts are in
[S1 notes](../plans/2026-12-07-dev-on-t3/s1-notes.md); defaults, capacity,
pause and agent grants are in [S2 notes](../plans/2026-12-07-dev-on-t3/s2-notes.md).
This file states the rules someone changing the section must keep.

## Pages and addresses

| Address | Page | What it answers |
| --- | --- | --- |
| `/dev` (wide), `/dev/work` (phone) | `DevWorkPage` | Which tickets are being developed, and which need me |
| `/dev/work/:taskId` | `DevTicketPage` | What is happening on this ticket, and where it may run |
| `/dev/work/:taskId/sessions/:sessionId` | `DevSessionLogPage` | What a T3 Code session did and how to organize it |
| `/dev/machines` | `DevMachinesPage` | Where work can go now; T3 Code connections |
| `/dev/machines?view=builds` | Builds | Which visible builds are running or waiting, and what each worker can take |
| `/dev/builds/:buildId` | Build detail | Which attempt ran, what the readings mean and whether to confirm a stop |
| `/dev/machines?view=monitor` | `DevMachinesPage` → `ComputersDashboard` | Live load of every machine |
| `/dev/computers/:executorId` | `DevComputerPage` | One machine: Monitor, Computer sessions, Availability, Pause all work |
| `/dev/:executorId/:sessionId` | `DevSessionPage` → `ExecutorSessionWatch` | One native session, where its owner answers |
| `/dev/builderella` | Builderella | Choose a local controller by fleet and open its signed-in dashboard |
| `/dev/failing-ci` | `DevCiPage` | Pull requests with failing checks ([GitHub CI](../testing/github-ci.md)) |
| `/dev/model-preferences` | `DevModelPreferencesPage` | Team model and effort priority table, live computer discovery, and compiled prompt preview |

`/admin/computers/:executorId/sessions/:sessionId` renders the same
`ExecutorSessionWatch` as `/dev/:executorId/:sessionId`; only Back differs.
A second implementation of either view is the defect Rule zero names.
`/dev/dashboard` is retired: the fleet monitor has the one address above.

### The menu

`buildDevMenuModel` draws, in order: the four pages (**Work**, **Machines**,
**Failing CI**, **Model preferences**), then **Needs you** (tickets in `needs_you`) and **Tickets in
progress** (every other open ticket), each row saying the ticket's key and its
stage reason or stage. **T3 Sessions** follows as one section that starts
folded (`useT3SidebarGroup`): open sessions first, then Working, Snoozed and
Settled folded inside it. Each group folds and remembers its fold in a cookie.
Work, Machines and Failing CI are peers: no page Back beside the
pinned menu; on a phone the shared Back returns to the menu.

A reader who can reach no computer and has no open work sees the shared
`SetupDoorway` on Work and on Machines (one button to Admin › Computers, per
[setup flows](setup-flows.md)); Failing CI keeps working, because it reads the
team's GitHub app, never a computer.

### Other coding sessions

Dev lists T3 Code sessions only. Sessions the Nessie Computer runs itself
(Codex, Claude and terminals) are behind the UnlikeOtherAuthenticator feature
flag `other_coding_sessions`, off unless UOA answers `true`
(`isOtherCodingSessionsEnabled`). `GET /api/v1/executors/dev/features` tells
the page and both phone apps; a missing answer means off. While it is off:

- the session catalog endpoint returns no Codex, Claude or terminal section,
  whatever source or page is asked for;
- the source filter, the reported groups in the menu and **New session** are
  not shown.

An agent's own sessions keep running. Their addresses, alerts, ticket rows and
MCP tools work as before, so nothing already linked breaks.

## Work

`GET /api/v1/executors/dev/work` (`DevWorkList`) lists tickets that have an
`AgentTicketWork` record or a T3 thread link, plus `other`: the reader's own
native sessions that belong to no ticket. **In progress** and **Done** are the
`view=open|done` tabs. Tickets in `needs_you` come first, then latest change,
then ticket id; the cursor keeps that order across pages. Below the list,
**T3 Sessions** is the shared session catalog, so sessions started without a
ticket stay reachable. With `other_coding_sessions` on it is headed **All coding
sessions** and offers the sources All, T3, Codex and Claude.

### Organizing T3 sessions

**T3 Sessions** on Work and in the Dev menu groups open T3 sessions by their T3 group ID.
Rows without an ID use the folded group name. Different IDs stay separate even
when their names match. Creating a group reuses a visible group with that name.
Each row names its computer. Snoozed, settled and archived sessions have their own
folded sections. Archived sessions stay reachable from Work, where **Restore**
returns them to the live list. The local feed includes the 100 most recently
archived top-level sessions. A retained history import is a copy and has no
organization actions.

An entitled person can open the session's action menu from Work, the Dev menu,
the session, its ticket or its log. Ticket views offer **Settle**, **Group** and
**Archive**, with the matching restore actions. The main writer of a ticket in
progress or in review cannot be settled or archived. This applies to the HTTP
and MCP tools and workflow actions. An agent must name a session linked to its
ticket and the exact work unit when one exists. Retiring a superseded writer
before Done requires an explicit retirement request.

For standalone sessions the paired computer confirms the action on its signed
T3 session feed. Up to five actions per computer are delivered in submission
order, with a bounded wait. If a command was sent but its answer was lost,
the list is refreshed and the result is reported as unknown. A computer that
pauses or stops sharing before delivery reports that the command was never sent.
A connected ticket session uses the T3 Connect credential
already bound to that ticket and keeps the granted permissions when invoking
`t3_thread_organize` and `t3_thread_group`. Standalone actions use the verified
local T3 server's `orchestration.dispatchCommand` with a short-lived owner
session scoped to `orchestration:operate`. Both issuing and revoking that
session must be permitted on the computer. Turn on Thread Groups under Settings
→ Labs in T3 Code. Workflow authors choose **Current session** or
**Superseded sessions of this work unit**. Current primary sessions still
follow the ticket's settle and archive hold.

Each row carries one `DevWorkStage` and an optional `stageReason` code. The
page words the stage with `workStage.*` and the reason with `stageReason.*`
through `stageReasonText` (`dev-work-words.tsx`), which shows nothing for a
code outside its list; the menu shows the reason in place of the stage. Every
code the server sends has words; there is no generic `failed` code.

| Stage | Words | Reasons it carries (`stageReason.*`) |
| --- | --- | --- |
| `waiting` | Waiting to start | `pending_request` Waiting for someone's answer; `waiting_machine` Waiting for a machine; `queued` Queued; a machine reason; none while a session waits on background work |
| `working` | In progress | None |
| `needs_you` | Needs you | `pending_request`, worded on the row by the session's wait (Needs approval, Has a question, Asks for a secret) |
| `review` | In review | None |
| `merge_checks` | Checks before merge | `awaiting_delivery` Merged; waiting to be marked done |
| `paused` | Paused | `work_paused` All work on its machine is paused |
| `blocked` | Blocked | `hold` Merge is on hold; `work_failed` The work failed; `checks_failed` Pull request checks fail; `session_failed` A session failed |
| `done` | Done | `cancelled` Cancelled |

A machine reason uses the admission codes below, worded for a ticket:
`offline` Its machine is offline, `turned_off` Its machine is turned off,
`owner_paused` Its machine is paused on the computer, `sessions_off` Coding
sessions are off on its machine, `outside_hours` Outside its machine's hours,
`slots_full` No free slot on its machine, `not_lent` Its machine is not lent to
the team, `platform_mismatch` No machine with the right platform,
`pinned_elsewhere` Another machine is chosen for it, `no_access` The agent
cannot use a machine, and `no_machine` No machine can take it. Precedence,
highest first: [S1 notes](../plans/2026-12-07-dev-on-t3/s1-notes.md#work-list-stages-and-paging), `dev-work-stage.ts`.

The work list checks run disclosure in batches before computing stages. It
resolves board names, columns and visible agents for the returned page only.
The board and pin reads use the same placement rule as a single ticket,
including the exact Linear route and state binding. A ticket detail limits
native session reads to the session ids recorded on that ticket. Each match
still needs the reader's session grant and the original machine binding.

The session catalogue resolves current native access once per request. It
reads at most one page per provider concurrently with T3 discovery, keeping
the original section order and a cursor for each provider. Every continuation
rechecks access. Catalogue and work-list scans only need the next cursor.
The full session list retains its exact total. Directory reads select summary
fields and leave screen frames and conversations for the session viewer.

Reads of T3 state are bounded: a list or detail read refreshes at most four of
the least recently checked links, and a database claim allows one sample per
link per 30 seconds across API replicas (`dev-thread-refresh.ts`). A failed
sample keeps the last known session and marks the environment `signed_out` or
`unreachable`.

## A ticket's page

`GET /api/v1/executors/dev/work/:taskId` (`DevWorkDetail`). The header offers **Open
ticket** (`ticketPath`) and **Open work conversation** (`threadPath`, only when
the conversation's own read gate admits the reader). Then:

- **A waiting notice** when a session waits on this reader: the sentence from
  `ticket.waiting.*` and **Answer in T3 Code** (`openUrl`) for a T3 session, or
  **Answer it** (`watchPath`) for a native one. `waiting.answerableHere` is
  always false for T3: its requests are answered in T3 Code.
- **Working on it**: one row per session (`DevSessionsTable`) with role (Main,
  Review or Helper session), source, state, machine and model. A T3 row opens
  its log and offers **Open in T3 Code**; a native row opens its session screen.
- **Tokens used**: what the ticket's T3 Code threads used, [below](#tokens-used).
- **Where it runs**: placement, below.
- **What happened**: `events`, newest first, worded by `ticket.events.kind.*`.

### Tokens used

T3's MCP tools return no usage. The local T3 app stores the provider's exact
counters for every turn, so the paired Nessie Computer reads them there and
answers in its signed heartbeat (`t3ThreadUsageRequest` → `t3ThreadUsage`).
Nessie never estimates a count from text.

- **What is asked for.** `dev_usage_threads` lists the ticket's threads: session
  links are listed on a heartbeat, a T3 reviewer when `reviewTicket` launches it.
  A thread with changes in the last day is read every five minutes, a quiet one
  once a day.
- **What is accepted.** Only threads Nessie asked for, from an unpaused private
  computer that is still the verified host of that T3 environment.
- **What is stored.** `dev_run_usage` holds one row per ticket and finished T3
  run, so repeated reads and several API replicas count it once. A later read
  replaces an earlier one, except that a partial read never replaces a complete one.
- **What is unknown stays unknown.** A counter the provider left out is null.
  A row with `incompleteRuns` is shown as a minimum. `missingRuns` counts runs
  T3 had already dropped from its window. Threads a session started itself are
  not linked to the ticket; T3 reports only the part it folds into the parent run.
- **Who reads it.** `usage` on `DevWorkDetail`, after the ticket's own read rules,
  and `ticketUsage` in the agents' `dev_thread_read`. Both are grouped by role,
  model and effort. Account names, balances and prices are not part of it.

A computer reports nothing until it runs a Nessie Computer release with this
field. Until then the section says that no counts have arrived.

## A T3 Code session's log

`GET /api/v1/executors/dev/sessions/:sessionId/log` (`DevSessionLog`) serves T3 links only.
It always reads T3, pages with `before`/`after`, and shows instructions, agent
messages and tool steps with their status and output. Long entries are marked
Shortened. Only items whose source is the linked thread enter the log; T3's
inherited fork history is discarded. The page says it is a record and offers
**Open in T3 Code**; nothing on it writes to T3.

Errors use the API envelope: `signed_out` (502), unreachable or unrecognised
(502), an unresolved launch (409), a disconnected environment (410).

**Who reads a ticket thread's log:** anyone who may read the ticket, inside the
selected team, after task visibility and run-derived disclosure. A developer's
own T3 threads that Nessie did not start are never listed or read: Dev never
calls `t3_thread_list`.

## Native sessions: the screen their owner answers on

Sessions Nessie Computer runs itself keep `ExecutorSessionWatch`. The wire
contract for requests, answers and delivery is
[live sessions](../executor-protocol/live-sessions.md); transcript retention
and access are in
[coding session transcripts](disclosure-boundaries/coding-session-transcripts.md).

Who may do what is the session view's answer (`canInteract`), never a second
decision in the admin. The **owner** (the person who paired the computer,
whom every session on it acts as) answers requests, sends input where the
provider allows (`sendMode`) and interrupts (`canInterrupt`). Somebody the
session is **shared with** reads the same conversation and cards without
controls. A **raw terminal** is only watched: stdin is disabled and no route
carries a keystroke ([terminal sessions](../executor-protocol/terminal-sessions.md)).

### Request cards

Requests are `ChatCardShell` cards at the end of the conversation (settled
first, then pending), using the agent cards' own choice and secret blocks.

| Kind | The card shows | The owner's controls |
| --- | --- | --- |
| `command` | Justification, the exact command, its folder | The provider's `decisions` in order: Approve, Approve for this session, Decline, Stop the turn |
| `file_change` | Each file and change kind; Show the changes | The same decisions |
| `permission` | The tool and its input | Allow, Allow for this session, Decline |
| `question` | Question N of M; options, free text, masked secret field | Previous, Next, Submit; Decline where offered |
| `secret` | What, why, `destination`, `envName` | Masked field, Save, Decline |

A request held by the session's own client (`answerable: false`) shows no
controls and says to answer it in that program. A settled card says how it
ended; which decision was made is known only to the page that made it.

An answer is an `answer` action on the actions route, under an id the page
chose, with the message delivery states. Retry repeats the same id
(`useTrackedSessionAction`) only when the server never confirmed the action. A
4xx refusal (`actionRefusal`: `EXECUTOR_SESSION_REQUEST_NOT_PENDING`,
`…_NOT_ANSWERABLE`, `…_ALREADY_ANSWERED`, `EXECUTOR_SESSION_ANSWER_INVALID`,
`EXECUTOR_STATE_TRANSITION_INVALID`) has no Retry: nothing was stored, so the
card says what happened and the page re-reads the view at once.

A refused answer is never remembered as the page's own (`answeredHere`). A
secret is cleared on Save, held only until the server has the action, and never
drawn again. While an approval Nessie can answer waits, sending a message
declines it with the message as feedback.

**Live, not polled.** Computers publish an encrypted transcript; the activity
socket tells entitled viewers a new sequence is ready, and the page reads only
what it lacks.
`executor.session.changed` (live-only, content-free) patches rows in place
through `facades/executors/realtime.ts`; every socket handshake re-reads every
executor query. Lists fall back to re-reading every 60 seconds with the socket,
10 without. A wait the reader can answer sorts first and carries the alert
badge; the shell toast (`DevSessionNotificationBridge`) tells the owner once
per wait, finish or failure, unless they are on that page, the session is
shared with them or focus mode is on.

### The bell and the push switch

The server writes an `executor_session` alert for the computer's pairing owner
when a native session starts waiting on them, finishes its turn, fails or
closes ([live sessions](../executor-protocol/live-sessions.md#alerts)).
`AlertRow` names the reason, session and computer; `getAlertLink` opens
`/dev/:executorId/:sessionId`. Settings › Notifications › **Coding sessions**
(`pushCodingSessions`, absent means on) silences the push, never the bell row.
Work's **Needs you** shows waiting T3 Code threads. For a thread started by
`dev_thread_start` from active ticket work, the worker also checks for pending
requests every ten seconds, up to eight due links per worker per pass. The
worker claims checks independently of page refreshes so reading the log cannot
delay a notification. These reads run without a model. A coordinated writer
wakes the ticket agent for an eligible engineering question, a turn ending
after reported background work finishes or one prolonged period of inactivity.
The quiet interval starts at 15 minutes. The worker sends protected questions
directly to the eligible person's private decision card. Legacy writers keep
their request notification. Idle writers leave the sweep until there is work
to deliver. See [ticket supervision](ticket-writers.md).
A developer's computer catalog and threads started
through local MCP carry no ticket-work link and cannot trigger this wake.

## Starting a session

The pairing owner of a private computer starts a native session from
`/dev/computers/:executorId` with **New session**: a reviewed folder
(`codingSessions.rootNames`), an optional subfolder, the coding agent, model and
effort the installed CLIs advertise (catalog tied to the configuration digest,
five-minute expiry) and the first prompt. It is offered only while
`other_coding_sessions` is on. Nobody else is offered it; the routes
tell anyone else the computer does not exist. A computer that cannot take one
says why instead of offering the button.

A start is the person asking their own Personal Assistant, in its home
conversation (`launchExecutorRun`): `POST …/coding-sessions/starts` writes
their message under the page's id and queues the run with
`preparedToolCalls: [coding_session_start …]`, which the worker runs before the
model under its own authorization, approval gates and tool-effect ledger. The
same id reads the same start; the same id with different input is refused.
`GET …/starts/:id` reports `starting`, `waiting_approval`, `started`, `refused`
or `not_started`. A start beyond the limit or during a Dev pause is refused with
its admission code. Checks: [Dev New session](../testing/focused-gates/dev-new-session.md).

Agents start T3 Code threads with `dev_thread_start`, not this route (below).

## Machines

`GET /api/v1/executors/dev/machines` (`DevMachinesResponse`, at most 200, no paging). A
machine is a paired computer (`Executor`); its Dev settings live on the same
row. **Capacity** groups machines as **Team machines**, **Your computers** and
**Shared with you**, each row with its coding sessions in use of the limit, its
builds answer and its load. On the web and desktop, a green platform icon means
the machine's monitor confirms it is online, even if it has no load reading.
**Live load** is the existing fleet monitor
([computer dashboard](../testing/computer-dashboard.md)). Load is null when the
capture is older than 30 seconds, the heartbeat at least 60 seconds old, or the
machine offline, and the row says No reading. A computer sends its load only
while someone reads its monitor, so while Capacity is on screen the page reads
every listed machine's monitor (`useExecutorMonitors`). The Capacity read names
no process or account, and lists `work` only for the viewer's own computers and
team machines.

### What a machine is, when, and how many

`DevMachineSettings`, edited on the machine's **Availability** tab
(`DevMachineAvailability`) through `PUT /api/v1/executors/:id/dev-settings`:

- `kind`: `personal` (its owner's work first) or `team` (kept for the team's
  work; tickets go there first). Existing machines are `personal`.
- `sessions` and `builds`: each on or off, with optional hours. `within` means
  only during the listed hours; `outside` means every other time, which is how
  "nights and weekends" is written. One same-day interval per weekday. At the
  end of a window nothing new starts and running work finishes.
- `maxSessions`: 1–64, helpers included. Without an explicit value the server
  allows the smaller of one per four logical cores and one per 8 GiB of RAM
  (at least 1).
- `lendToTeam`: a personal computer takes team tickets only while this is on.
  The owner's own work is never refused for not being lent.

Who may change them (`viewer.canManage`, `machineViewer` in
`packages/executor-manage/src/dev-machines.ts`): the computer's owner, someone
with Admin access to the computer, and, for a team machine, a team admin.
Others who may see the computer get the tab read-only.

### Admission

`evaluateDevAdmission` (`packages/executor-manage/src/dev-admission.ts`) is the
one decision. It answers `DevUseNow` for a use, with the first reason that
applies and when the answer next changes:

| Code | Words (`admission.*`) |
| --- | --- |
| `no_access` | The agent cannot use it (no grant on this machine) |
| `pinned_elsewhere` | Another machine is chosen (the ticket is pinned to a different machine) |
| `platform_mismatch` | Wrong platform |
| `turned_off` | Turned off (paused in Nessie) |
| `owner_paused` | Paused on the computer (Nessie Computer's own pause) |
| `offline` | Offline |
| `work_paused` | All work paused |
| `not_lent` | Not lent to the team |
| `sessions_off` / `builds_off` | Coding sessions are off / Builds are off |
| `slots_full` | No free slot |
| `outside_hours` | Outside its hours |

The limit is enforced in code when a session starts, never by the agent's
judgement alone. The command delivery transaction locks the executor row,
counts sessions and reserves a slot; two starts competing for the last slot get
one envelope and one `slots_full`. T3 Code threads linked to tickets count
against the same `maxSessions` as native sessions, each durable launch receipt
once (`devRunningCount`). The Machines page, the placement list, a refused start
and the `dev_machines` capacity read all use these codes.

### Placement

`GET|PUT /api/v1/executors/dev/placement/:taskId` (`DevPlacementView`). A person may say
which platform a ticket needs, or choose one machine for it (**Run only on**); a
chosen machine overrides the platform. Options list team machines first, then
the viewer's own, then lent ones, eligible first, each with its reason. The pin
persists while the machine is offline or full: the ticket waits rather than
moving. Writes need the board edit check (`canEdit`); others see the section
read-only. A pin makes every other machine answer `pinned_elsewhere`, never
`no_access`. Agents start work only where admission says yes.

### Pause all work

`POST|DELETE /api/v1/executors/:id/dev-pause`. **Pause all work** on the machine's
page offers For 1 hour, Until tomorrow at 08:00, and Until I resume it. A pause
records who started it (shown by name, resolved live) and until when. The page
says so in one sentence chosen whole, so each language can order it:
`pauseAll.byUntil` ("Ondrej paused all work on this machine until 8 Dec 2026,
08:00."), `byOpen`, or `onUntil`/`onOpen` when no name can be shown, then
`pauseAll.kept`. Admitted, it interrupts running turns of native sessions and of
T3 Code threads linked to tickets on that machine; sessions and their folders
stay. Nothing new starts until **Resume work** or the deadline; its tickets show
the `paused` stage. A new native session or follow-up checks the pause first.

People pause a machine they manage. An agent may always pause a session it
started itself (`dev_pause` with the session). Pausing a whole machine needs delegated management plus the machine-specific `dev.manage`
grant: on the computer's page in Admin › Computers, the **Agents** tab has one
switch per agent for using the computer, and each allowed agent has a second
switch, **May pause all work**, which sends `manageDevWork` with the assignment
(`PUT /api/v1/executors/:executorId/agents`); removing the agent removes it ([S2 notes](../plans/2026-12-07-dev-on-t3/s2-notes.md#pause-and-grants)).
This is separate from Nessie Computer's own pause (`owner_paused`) and from
Turn off for now (`turned_off`).

## T3 Code environments

A developer connects T3 Code in Admin › Apps and connections (app `t3-code`):
they enter their public T3 Connect host and approve the sign-in in T3 Code
through the ordinary OAuth customer-host flow. T3's sign-in lasts 30 days. Dev's
**T3 Code** section on Machines (`DevEnvironmentsSection`, `/api/v1/executors/dev/environments`)
then lists the viewer's connected but unused instances (**Use for Dev**),
registers one for the selected team, and lets its owner say which computer it
**Runs on**. Binding and subsequent admission require a fresh signed report
for the same T3 Connect endpoint and pairing owner in the selected team. A
registration is personal: only its owner sees its T3 projects or changes it;
others see its connection state and the names of agents allowed to use it.

Agents are allowed through the one Accounts grant: the app projects a single
local descriptor, `nessie_ticket_thread_access`
(`packages/mcp-manage/src/dev-t3-grant.ts`), granted in **Agents with access**.
Registering a T3 Code connection for Dev (**Use for Dev**) pre-approves reachable
shared team-visible agents in the selected team that hold the `project_operator`
capability (or the `cto` recruit key) and have not disabled `dev_thread_start`,
through the same grant writer so the owner can revoke or adjust access in
**Agents with access** at any time. Ticket writer brief lineage permits the
running shared team-visible coordinator or cited specialist's own published
documents alongside the project's sources, while continuing to refuse private
agents, cross-team agents, channel transcripts and host output.
Agents never receive T3's raw tools, because a T3 approval covers every
project in the environment. They get Nessie's own builtins:

| Tool | Does |
| --- | --- |
| `dev_thread_start` | Starts a T3 thread for the run's ticket in a granted environment, after admission and the ticket's pin, and records the link |
| `dev_thread_recover` | Recover the original launch by ticket, environment and request key |
| `dev_thread_review` | Request a separate T3 review of the verified PR head under the delivery policy. Without a policy the ticket's own session launches its reviewer ([one session per ticket](ticket-writers.md#one-session-per-ticket)) |
| `dev_thread_publish` | Reconcile the pushed branch and open or recover the writer's single PR |
| `dev_thread_provision` | Ask the Computer owner to approve a specific operator setup |
| `dev_thread_coordinate` | Coordinate specialists, read and answer an eligible question or escalate it to the ticket owner |
| `dev_thread_send` / `dev_thread_interrupt` | Message or interrupt a linked thread |
| `dev_thread_read` / `dev_thread_wait` | Read a linked thread's log; wait up to 30 seconds |
| `dev_machines` | Capacity read: machines, kind, platform, availability now, slots, load, allowance (no account names), and where to start (below) |
| `dev_t3_readiness` | Lists granted T3 projects, model and effort choices and checks a proposed selection without starting work |
| `dev_pause` / `dev_resume` | Pause or resume, as above |

`dev_machines` also lists, per machine, the T3 Code environments registered on
it that the agent was granted, with their T3 projects, and the ticket's platform
and chosen machine. The agent picks the environment and project from that list;
no person types either.

`dev_thread_start` commits a launch receipt before dispatch and uses its id as
T3's `clientRequestId`, so a retried or concurrent start fills one thread.
Every T3 thread Nessie starts for a ticket or its review is named `<project>: <task>` by
`t3SessionTitle`, without a ticket key or an id. The title is saved with the reservation, and
recovery of a lost reply matches the title and then the issued branch.
Removing a registration revokes its grants and keeps the ticket history and original connection ID.
Withdrawal blocks sends and publication immediately. The worker interrupts the original T3 thread,
archives it and checks that it is archived with no active run before releasing the reservation.
Dev Machines treats a reserved ticket thread as read-only, including after withdrawal.
OS-level Git credential revocation on a person's own Computer is outside the stock Computer contract.
Ticket placement exposes a versioned project catalogue. Raw activity remains scoped to the
originating conversation. Dev logs and ticket wakeups require a matching authorised turn receipt.
[Ticket writer policy](ticket-writers.md) describes workspace isolation, quota, recovery, PR publication and evidence.
The ticket and Dev Work use the same session lineage. A missing run effort stays unknown.

### Standalone T3 Code on a Computer

From the CTO conversation, check **Dev › Machines** and choose a Computer that grants
local apps to that conversation. The pairing owner is the only person who can drive
the Computer's local T3 Code bridge. Ask for the live model choices and check the
project checkout before asking the CTO to start a separate T3 thread. The direct
route is `executor_mcp_call` on that Computer with server `t3-code` and tool
`t3_thread_start`. Use an approved Nessie project and a checkout returned by
`t3_project_checkout`. Verify and enable the project's repository webhook with an
existing pull request linked to a ticket. That verification supplies the approved
base. Before a first pull request can be verified, standalone T3 launch is unavailable.
When the project has several verified repositories, pass `repository` as
`host/owner/repo` and use the approved base listed for it.
The Computer generates an isolated branch from the launch key. Retry with
that key on the selected Computer if the receipt is lost.
Only the Computer owner's own request can start one: a chat message they typed, or a
**Run on a computer** launch. A run started by a trigger, schedule or webhook gets
`t3_project_access_required`.

A cold capacity check requests a fresh signed sample. CPU, free memory, active
T3 runs and tool availability stay unknown when the Computer cannot report them.
`standaloneT3` uses the same admission rules as dispatch. The host checkout
probe confirms the selected Git repository and resolves its base before launch.
The bridge checks requested executables on the Computer's own PATH. The owner
can approve setup through the existing card. Installation is an operator action.

### Read-only T3 planning

Only the connection owner can read the planning report. Register T3 Code in **Dev › Machines**, grant
the shared agent access in **Agents with access**, then ask it in your DM with the agent or a project room you joined. Send the request yourself.
A DM without a project ID reads your registered environments in the selected team. A project room uses
its own project. Only T3 checkouts approved for that Nessie project can appear.
Project-specific history needs full project access. Reports retain the owner, Dev, project and host conversation scopes. Supervised runs, assistants,
system agents and inline workers cannot use this machine-only tool.
Each call rechecks the requesting member's Dev access and supervision before looking up their granted
T3 instances or reading credentials. Only those instances count toward the eight-environment preview.
Ticket runs get `ticket_run_unsupported` without reading an environment. Setup reports machine `capacity`
when available, including current session availability. It cannot admit or launch a ticket.
The ticket worker repeats the project and catalogue reads before `validateDevT3Selection` and dispatch.

One 20-second deadline covers access checks, discovery, capacity, T3 reads and launch history.
Run cancellation or earlier run expiry stops discovery. A catalogue timeout leaves the environment unknown.
If history times out after the catalogue arrives, keep the choices with `historyIncomplete: true` and
`recordedLaunches: "unknown"`.
Only a confirmed 401 before cancellation or expiry records a credential rejection.
Discovery previews 50 projects and reads a requested ID directly. An invalid default leaves only the default unknown.
Counts cover dropped providers, models, controls, effort values and quotas. Lists flag project and environment cuts.
Checks use all usable records before display limits. External `orchestrator_capabilities` has no caller
workspace. Its catalogue has `scope: "machine"` and `t3ProjectCompatibility: "unconfirmed"`.
An announced model marked `not_listed` is absent from the usable machine list and cannot be selected.
Preflight refuses a missing model with `model_unconfirmed` and never substitutes another one.
Only `t3_thread_launch` checks the target workspace snapshot. Incomplete records can also give
`choice_unconfirmed` or `effort_unconfirmed`. Unknown provider diagnostics do not prove unavailability.
Preflight checks the environment, project, choice, model and effort again. The caller supplies `observedAt`.
The planning timestamp is advisory. Dispatch uses the worker's own check time.
Authentication and catalogue age remain unknown. `no_adapter` concerns child tasks. T3 decides admission at launch.
`recordedLaunches` counts nonfailed links with thread IDs for that pair in this project and environment
on tickets visible in Dev Work, including its run disclosure checks. Dev Work uses the member's projects
and tickets they own or are assigned. Only the general Tasks route adds `includePublicProjects`.
Full read access to an unjoined public project alone therefore adds no launches.
Instance IDs of 60 or more characters and model IDs of 120 or more are ambiguous. Execution remains unconfirmed.
Quota requires the pairing owner's registration. Incomplete or ambiguous data stays unknown. For each machine
and provider, take the lowest window (low below 15%, some below 50%, otherwise plenty). Never add shared readings.

## In the phone apps

The app core resolves Dev addresses with the shared `@nessie/screen-bar` matcher
(`packages/screen-bar/src/dev.ts`). SwiftUI parses them with `DevRoute` and
Compose in `DevPage`. Phones from before the core advertise the ones they draw
in `nativeDev`. A phone opens the Dev menu at `/dev`, drawn from the core's menu
model like every other section's. A tablet opens Work beside it. Switching a machine tab replaces the same entry.

| Destination | SwiftUI | Compose |
| --- | --- | --- |
| Work and the session catalogue | DevWorkPage, DevCatalog | DevWork, DevCatalog |
| Ticket, placement and session log | DevTicketPage, DevSessionLogPage | DevTicket, DevLog |
| Local T3 session | DevT3SessionDetailPage | DevT3 |
| Computer session and new session | DevComputerSession, DevStart | DevComputerSession, DevStart |
| Capacity and availability | DevMachinesPage, DevMachinePage | DevMachines, DevMachine |
| Live load and machine sessions | DevMonitor | DevMonitor |
| Builds and build detail | DevBuilds, DevBuildDetail | DevBuilds, DevBuildDetail |
| Failing CI and model preferences | DevCI, DevModels | DevCI, DevModels |
| Builderella fleets, dashboard, jobs and logs | DevFleets, DevFleetPanel | DevFleets, FleetPanel |
| DeepTest access, agreement and ticket progress | DevDeepTest | DevDeepTest |

Both apps send `x-nessie-build-evidence: 1` when they read builds, a build or a
ticket's work, as the web does. Without it the API leaves out revisions,
coverage and set-up needs (`applyBuildHeaders`, `buildReadHeaders`).

Both mobile apps open a selected fleet at `/dev/builderella?fleet=flt_…`.
They refresh the saved fleet directory before accepting a token and check the
controller’s identity and the signed-in role before showing controls. The
controller exchange uses the same encrypted envelope as the web dashboard.
Tokens stay in memory for the selected connection. Controller responses,
including build logs, are excluded from Dev snapshots.

When a computer's T3 Code cannot be read, the session read carries
`bridgeError` (English) and `bridgeErrorCode`. The web shows the sentence; the
apps word the code in the reader's language (`interface/dev-bridge-strings.json`)
and use a general sentence for a code without words of its own.

DeepTest reads access and agreement status live. Project and ticket progress
require a verified identity, a signed agreement and an unlocked response.
The identity and signing flow opens the hosted form. Neither access details
nor project responses enter the Dev cache.

### Resuming Dev

The browser binds `dev-snapshots.ts` to the admitted team query client. Each
read opts in with its schema. The origin, person, organisation and team
identify the store. A generation limits live writes to the current document.
A single timer coalesces updates, with an immediate flush on page hide.
The browser keeps up to 96 records within 2.5 million characters. Native
`DevSnapshots` keeps a scoped, epoch-fenced in-memory cache alongside up to 128
records and 32 MiB in protected iOS cache files or Android private storage
excluded from backups. Screens paint synchronously from memory (and from
`ChatReadCache` / `NativeReadCache` for eligible routes), coalesce concurrent
in-flight reads, prefetch sibling sections in parallel (ticket placement and
machine environments), and flush unchanged-skipped disk writes asynchronously.
`GET /api/v1/executors/dev/machines/t3-sessions` emits a stateless weak `ETag`
(`W/"t3l-..."`) after live authorization so unchanged polls answer
`304 Not Modified` with an empty body. All three discard snapshots after 24
hours, except the list of T3 sessions and the sessions opened from it: they
stay readable while their computer is off, as in T3 Code. Losing the session
removes every snapshot. Missing or unreadable storage leaves live reads
working.

The T3 session list follows T3 Code's own client cache. The saved list paints
at once and has no age limit. A computer that stops answering keeps its last
rows, read-only and without a working state, because nobody can say they still
run. A late answer never replaces a newer list: it is dropped only when it is
for the same environment with an older `observedAt` and a lower sequence, so a
restarted feed is accepted. Switching the list off for a computer or losing the
computer removes its rows (`resume-t3-lists.ts`, `DevSync.swift`,
`DevSnapshots.kt`). A session read answers 503 `COMPUTER_NOT_ANSWERING` while
its computer is off, so a saved conversation stays.

Reopening a session can paint saved text while the app confirms access.
A cached view cannot submit input, answer requests or supply a build stop
proof. Viewer addresses and the pairing owner's close key are always read
live. Session owners can add and remove read-only viewers. The Close action
requires the computer's current permission and a matching open session.
The computer detail endpoint must confirm the identity before a new
conversation read. Version 2 transcripts resume after the saved cursor.
Local T3 history joins overlapping pages by source thread and item, within
one environment. On the web, iOS and Android, a session opens at the newest
message. Scrolling towards the start prefetches older pages and preserves
the visible row. Faster gestures look further ahead. A short page can
continue up to four requests in total, stopping on reversal, error or
exhaustion. Keep the earlier-messages control for explicit retry. Work
details have their own cursor. A stale sequence cannot replace a newer timeline. A
temporary outage retains readable history. An authoritative refusal drops
the corresponding saved read. Foreground refresh and the web socket
reconnect check for missed changes.

- **Reads and writes** are the page's own endpoints, with the page's own pace:
  lists re-read every 10 seconds while the screen is in front, a log every 4
  seconds while its session works, and a pull reads at once. A switch or a choice
  is saved when it is made; a machine's settings are sent one after another, and
  a schedule the server would refuse (a day ending before it starts, no day at
  all) waits. The Machines screen reads each listed machine's monitor every 5
  seconds for the same reason the page does (`DevLoadDemand`,
  `useDevLoadDemand`).
- **Words.** `ios/Dev.xcstrings` holds the admin's own Dev keys and wording in
  every app language, built by `node interface/dev-strings.mjs` from the admin's
  `dev` namespace (plus the few words only the apps need). The Android build
  reads the same catalogue (`android/page-copy.gradle`). `pnpm
  lint:navigation-surfaces` fails when it is behind; `pnpm lint:translations`
  checks it.

## Boundaries and where each is enforced

| Rule | Enforced in |
| --- | --- |
| The selected team is the data boundary for every Dev read and write | Each Dev route and service, through `selectedTeamIdOf`, `executorInSelectedTeamWhere` and `projectInTeamWhere`, before any other check ([team model](team-model.md#the-team-is-the-data-boundary)) |
| A ticket, its sessions and its log are read by whoever may read the ticket | `api/src/services/dev-work.ts`, task visibility and disclosure before any T3 read |
| A native session's answers and input belong to its pairing owner | `executor-session-view-authority.ts` (`canInteract`) |
| An agent touches only threads Nessie started for a ticket | `worker/src/run/dev-thread-authority.ts`, per call: registration, team, agent, run, active ticket work, project, grant |
| Capacity, hours, lending, pause and platform | `evaluateDevAdmission`, at delivery and at `dev_thread_start` |
| Machine settings and pause | `machineViewer` (`viewer.canManage`) in `packages/executor-manage/src/dev-machines.ts` |
| Placement | `canActorEditProjectBoards`, in `api/src/routes/dev-placement.ts` |
| What a personal computer shows to others | The machines read lists `work` only for the viewer's own computers and team machines |
| Model preferences read/write & prompt injection | `api/src/services/dev-model-preferences.ts` (`resolveSelectedTeamManagement`, `ScopedSetting` at `scope='team'`, `dev.modelPreferences`), `api/src/mcp/tools/dev-model-preferences.ts`, and `worker/src/run/execute/dev-model-preferences.ts` (strict selected-team load, fenced data compiler) |

## Verification

[Dev checks and limits](../testing/dev-work-and-sessions.md) cover the desktop and phone fixtures,
database checks and the remaining live Computer evaluation.
