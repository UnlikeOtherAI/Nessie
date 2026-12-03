# Dev — the coding work running on your computers

The source-list implementation now uses the shared
[session source catalog](../testing/session-source-catalog.md) for Dev and
computer Sessions. That document supersedes the status-shelf and flat-index
descriptions below and records the exact verification limits. Native reports
remain readable through canonical authority; original T3 catalog integration
is unbound. This source change is not a claim of delivered three-source parity.

Dev is a top-level section, below Projects in the rail, that lists every piece
of coding work running on the computers this reader can reach, lets them
watch one as it happens, and lets its owner answer what it asks. It is the human-facing surface over a machinery that
was already complete: the executor has detected, inventoried, inspected and
streamed coding sessions for some time, and the only place a person could find
them was a machine-management page under Admin › Computers.

That is the gap this closes, and it is the Rule-zero one: a capability with a
home but no doorway on the screen where the question arises. "What is the CTO
actually doing right now" is a question people ask about their work, not about
their hardware, so the answer now lives beside Projects rather than inside the
settings for a laptop.

The planned full T3 coding-session experience, executor-owned runtime and shared
client contract are specified in [the implementation plan](../plans/2026-11-07-t3-coding-sessions/overview.md).
That plan records acceptance gaps; it does not change the shipped behavior described here.

The [detail recovery checkpoint](../testing/session-detail.md) adds computer-scoped
native drafts and exact action recovery across reloads, removes detail cost/turn
totals, and records the still-unbound original T3 client presentation. Its functional
and browser qualification remains pending; it does not establish three-source parity.

## What it is: a window the owner can answer through

A person opens Dev to see what is happening, to tell a stuck task from a
finished one, and to answer what a session asks of them. Coding agents stop to
ask their owner things — run this command, change these files, use this tool,
answer these questions, give me this key — and a session that waits on a
person who is not looking at the terminal waits for nothing. Dev is where that
person finds out and answers, modelled on T3 Code.

Who may do what is the session view's own answer (`canInteract`), never a
second decision in the admin:

- **The owner** — the person who connected the computer, whom every session on
  it acts as — answers each request from the session's page and may send input
  where the provider allows it (`sendMode`: send, queue or push) and interrupt
  a managed turn (`canInterrupt`).
- **Somebody the session is shared with** reads the same conversation and the
  same request cards, without a button or a field. The page says only the
  person who connected the computer can answer.
- **A raw terminal** is still only watched: the terminal viewer runs with stdin
  disabled and no route carries a keystroke
  ([terminal sessions](../executor-protocol/terminal-sessions.md));
  `admin/e2e/dev/run.mjs` asserts that the only field on that screen is the
  terminal library's accessibility helper, into which typing changes nothing.

Taking over a live session is still not Dev's job. Answering a request is a
bounded decision the provider itself offers; the wire contract for requests,
answers and delivery is
[live sessions](../executor-protocol/live-sessions.md).

### Request cards

A session's requests (`conversation.requests`, pending first, then recently
settled) are cards at the end of its conversation, directly above the
composer: settled ones first, oldest first, then one card per pending request.
They are `ChatCardShell` cards in the agent cards' own classes, and a question
or a secret uses the agent cards' own choice and secret blocks
(`AgentCardChoice`, `AgentCardSecret`) rather than look-alikes.

| Kind | What the card shows | The owner's controls |
| --- | --- | --- |
| `command` | The agent's justification, the exact command in a code block, its folder | The provider's `decisions`, in its order: Approve, Approve for this session, Decline, Stop the turn |
| `file_change` | Each file with its change kind; the diff behind Show the changes | The same decisions |
| `permission` | The tool and a readable rendering of its input | Allow, Allow for this session, Decline |
| `question` | One question at a time (Question N of M): options as radio buttons or checkboxes, a free-text answer where allowed, a masked field for a secret question | Previous, Next, Submit; Decline where the provider offers it |
| `secret` | What is asked, why, and where it will be saved (`destination`, `envName`) | A masked field, Save to the destination, Decline |

A request Nessie cannot answer — one held by the session's own client, found
open on the computer (`answerable: false`) — shows its card with no controls
and says to answer it in that program on that computer. A settled card keeps its
title and says what happened: approved, declined, answered (here or in the
program itself), cancelled because the turn was interrupted, or expired because
the agent stopped or the computer restarted. Which decision was made is known
only to the page that made it; after a reload the card says Answered.

**Answers travel as actions.** An answer is an `answer` action on the existing
actions route, named by an id the page chose, and shows the same delivery
states as a message: waiting for the computer to confirm, accepted, refused,
couldn't confirm, expired. When the server never confirmed it had the action,
Retry repeats the same id (`useTrackedSessionAction`, shared with the
composer). A refusal, an unconfirmable answer or an expired one brings the
buttons back while the request still waits, because the computer answers each
request once and refuses a second answer.

**When Nessie refuses an answer outright** (a 4xx with an error code, from
the actions route itself), nothing was stored and the same id would be refused
again, so there is no Retry (`actionRefusal`). The card says what happened and
what to do, and the page reads the session view again at once, so the card
beneath the sentence shows where the request really stands:

| Code | The card says | What the page then shows |
| --- | --- | --- |
| `EXECUTOR_SESSION_REQUEST_NOT_PENDING` | The request had already been answered, cancelled or expired | The settled card, saying how it ended |
| `EXECUTOR_SESSION_REQUEST_NOT_ANSWERABLE` | Only the session's own program can answer it; answer there | The card with no buttons, held by its client |
| `EXECUTOR_SESSION_REQUEST_ALREADY_ANSWERED` | Another answer, perhaps from another tab, is on its way; answer again if it still waits after that | The buttons, for when that answer fails |
| `EXECUTOR_SESSION_ANSWER_INVALID` | The answer does not fit what was asked | The buttons |
| `EXECUTOR_STATE_TRANSITION_INVALID` | The computer is not answering; answer again when it reconnects | The buttons, disabled until it does |

A refused answer is remembered as refused, never as the page's own
(`answeredHere`): a card that settles afterwards says what really happened
rather than "You approved this", and a message typed afterwards may decline it
again. A decline sent from the composer is refused the same way, and its text
stays in the field.

**A secret leaves the page as it is sent.** The field is cleared on Save, the
value is held only until the server has the action (for a Retry of the same
id), and nothing draws it again. The suite asserts the value is absent from the
page after sending.

**A message declines a waiting approval.** While an approval Nessie can answer
waits, the composer says that sending declines it and gives the agent the
message as its next instruction (`decline` with `feedback`), as the coding
clients themselves do.

### Live, not polled

Updated computers publish an encrypted transcript independently of open
viewers. The activity socket tells entitled viewers when a new sequence is
ready. The open detail reads only the missing events, and uses the same
cursor after a reconnect. Desktop web and the iPhone's Dev page use the same
renderer and composer. A queued message becomes delivered when the provider
reports its input ID. The person who connected the computer can send and
interrupt. A shared viewer can follow the transcript.
The page's `coding_session_read` tool uses the same authorized transcript
route to read one event by sequence.

The active turn's start time and provider-confirmed model come from the
computer. After a turn Nessie Computer reads the branch in the session's
working folder and includes a pull request if GitHub associates it with that
branch. Older computers keep their existing view and omit these fields.
See [coding session transcripts](disclosure-boundaries/coding-session-transcripts.md)
for retention and access.

Every change a computer reports about a session — its status, or what it waits
on its owner for — arrives as `executor.session.changed` on the tab's activity
socket, addressed to everyone who may watch the session and carrying no
content. The shell's executor subscription (`facades/executors/realtime.ts`)
patches the Dev column's row in place, reads the list again only for a session
it has not listed, and invalidates the session's page and the computer's
session lists. While the socket is connected the column re-reads every 60
seconds as a fallback; without it, every 10 seconds as before.

The event is live-only and never replayed, so a change made while the tab was
disconnected would otherwise wait for that fallback. Every handshake — the
first, and each one after the socket reconnects — re-reads every executor
query instead (`applyExecutorRealtimeMessage` on `subscribed`, the mechanism
computer presence already used), which puts the column and an open session's
page right the moment the socket is back.

A row that waits on its owner says so first on its second line — Needs
approval, Has a question, Asks for a secret, or Waiting for approval in Codex
when only the session's own client can answer — and sorts first in Active
sessions. Only a wait the reader can answer here carries the alert badge; a
shared session's or another client's is news, not a task.

When one of the reader's own sessions starts waiting on an answer they can
give, finishes its turn or fails, the shell's existing toast says so with Open
session (`DevSessionNotificationBridge`) — unless they are on that session's
page, the session is shared with them, or focus mode is on. Each wait is told
once.

### The bell and the push switch

The toast reaches a tab that is open. The owner's bell keeps what happened
for when they were away: the server writes an `executor_session` row for the
computer's pairing owner when a session starts waiting on them, finishes its
turn, fails or closes ([live sessions](../executor-protocol/live-sessions.md#alerts)).
The bell's own row (`AlertRow`) says why it rang first, then the session and
its computer by their current names — "Needs your approval: Rename the board
column menu on Studio Mac", or Has a question, Asks for a secret, Finished its
turn, Failed, Closed — and opens `/dev/:executorId/:sessionId` through the
bell's shared alert link (`getAlertLink`), so the answer is one press away.

Settings › Notifications carries **Coding sessions** beside the other push
switches (`pushCodingSessions`, absent means on); it silences the ring on the
person's devices, never the bell row.

## Starting a session

The person who paired a private computer starts a coding session from that
computer's Dev page (`/dev/computers/:executorId`): **New session** in its
header opens a dialog with the computer's reviewed folders (names only, from
the signed descriptor's `codingSessions.rootNames`), an optional subfolder and
the first prompt. The dialog reads the coding agents, model options and
per-model efforts advertised by the installed CLIs. The catalog is tied to the
reviewed configuration digest, expires after five minutes and marks the
owner’s model and effort restrictions. Older computers retain the previous
Codex form. Nobody else is offered it, and the routes tell anybody else
the computer does not exist. A computer that cannot take one — offline, paused
by its owner, coding sessions off, no Codex, no folders — says which in a line
on the page instead of offering the button.

If the computer cannot open the requested folder, the dialog names the
folder and keeps the task text. Edit the subfolder or choose another
reviewed folder, then press **Start** to make a fresh request.

A start is not a second way to reach the computer. It is the person asking
their own Personal Assistant, in its home conversation, through the same
launch the composer's Run on executor makes (`launchExecutorRun`):

- `POST /api/executors/:executorId/coding-sessions/starts` writes the
  person's message (their words, in their language, saying what they asked)
  under the id the page chose, binds the assistant's one availability choice
  on exactly this computer with the local-apps pair, and queues the
  conversation's ordinary run with `preparedToolCalls: [coding_session_start
  {agent, model?, effort?, root, path?, task}]`. The worker runs that call before the
  model is asked anything, through its own toolset, authorization, approval
  gates and tool-effect ledger; then the assistant reads the answer and
  replies as it would to the same request in chat.
- The session belongs to the assistant and the person
  (`{agentId: PA, actorUserId}`), the owner space of a session the assistant
  starts when asked in chat, so Close, follow-up and interrupt are the ones
  every managed session has.
- The id is the message's primary key: the same request again reads the start
  it made, a concurrent duplicate collides and reads it too, and the same id
  with a different folder, prompt or selection is refused. Nothing is granted: an
  assistant the owner has not given this computer has no availability choice,
  and the dialog says so with a way to the computer's **Agents** tab.
- `GET …/coding-sessions/starts/:id` says where it stands, read from the run
  the message started and the runs that continue it: `starting`,
  `waiting_approval`, `started` with the session id (from the start call's
  own command result, read with the worker's parser, after the daemon has
  indexed that session), or `refused` with the
  bridge's or the lane's code, or `not_started` when the run ended without a
  call. The page polls it, opens the session once it exists, and otherwise
  says why with a link to the conversation, where the assistant's reply
  explains. `GET …/coding-sessions/start-options` feeds the form.
- A start may be refused before anything is written: the computer went
  offline or was paused, the assistant cannot use it, or the assistant is
  already working in its conversation (`assistant_busy`). The bridge refreshes
  the choices before sending a prompt. If it rejects a disappeared selection
  at preflight, Dev keeps the task and lets the person choose again.

## Four sections: Computers, Active, Idle, Finished

The column is four sections at one level, drawn as Channels draws Projects,
Shared channels and Direct messages — one small header each, the rows under
it, and no title above them (`buildDevMenuModel`).

**Computers** is every machine this reader can reach that is past pairing,
busiest first, each saying how much of this reader's work is on it. A machine
that is not answering says so in place of a load, because a reading from
before it went quiet is a number a person would act on. A computer's row opens
its monitor at `/dev/computers/:id`.

**Active sessions** is the work that is alive — what needs the reader first,
then what is running. It starts open and says so in a sentence when nothing
is running.

**Idle sessions** and **Finished sessions** start folded, with their counts on
the header, so a hundred saved conversations cannot bury the two tasks that
are running. An empty one is left out. Older work behind the page that was
read is loaded from Finished, the section the oldest work belongs to.

## Before a computer is connected

A reader who can reach no computer — none of their own, none shared with them
— has nothing to watch, so Dev does not pretend otherwise. The dashboard is
the shared `SetupDoorway`: what Dev shows, that it needs a machine running
Nessie Computer, one button named for the place that sets one up (“Set up in
Admin › Computers”) and the guide. It opens the Computers home, whose
first-time guide holds the install and connect steps; Dev repeats none of
them. The menu keeps Computer dashboard and Failing CI, says that no computer
is connected, and leaves the session sections out, because they could only
say that nothing runs on computers the reader does not have. Failing CI still
works: it reads the team's GitHub app, never a computer, and shows the same
doorway to Admin › Apps and connections while GitHub is not connected. The
rules are [setup flows](setup-flows.md).

## What a computer says about itself — not yet

The Computers fold shows a machine's name, whether it is answering and how
much of this reader's work is on it. It does not yet say how hard the machine
is working, and the row is built to carry that the moment it can.

That reading — processor, memory, each graphics card and its video memory — is
the executor's to take, so its wire contract belongs in
`@nessie/executor-protocol` in the
[public executor repository](https://github.com/UnlikeOtherAI/nessie-computer),
which `executor/` is a submodule of. A sampler written against that contract,
and verified on real hardware, is described in
[the handover on the pull request](https://github.com/UnlikeOtherAI/Nessie/pull/1570);
it is not in this repository because nothing of the executor is any more.

Three rules it was written to, which the next attempt should keep:

1. **Absent means the machine did not say, never zero.** Platforms differ, and
   a probe that fails, times out or does not exist leaves its field out. A
   silent "0% GPU" on a machine that is pinned is worse than an empty space,
   because a person acts on a number.
2. **It never reports what is running.** No process names, no window titles,
   no paths, no per-application figures — only the machine's own totals.
   People share build boxes, and the load answers "can I send work there now"
   without saying whose work is already there. That is why anyone who may see
   the computer should be answered it, not only its administrators.
3. **It costs the heartbeat nothing it cannot afford.** Everything cheap is
   read in-process; the graphics probe, the one thing needing a child process,
   belongs on a slow clock of its own.

## What it reads

One route: `GET /api/executor-sessions`, the cross-machine list, asked without
a computer. The server decides which work this reader may watch — their own and
what somebody shared with them — so nothing in the section narrows it a second
time. `useDevTasks` takes the newest page (100), applies live changes as they
arrive and re-reads every 60 seconds while the activity socket is connected
(every 10 seconds without it), and says so when there is older work behind it;
a computer's own Sessions tab pages through the rest properly.

The watch screen reads the session view
(`GET /api/executors/:id/coding-sessions/:sid/view`) for the live screen, the
conversation and its requests, and —
only when the reader administers that computer — the machine's own session list
for the owner key a Close needs and for the ticket a task belongs to.

## How a status is sorted

The wire has seven statuses; a person sorts the work into four stages
(`admin/src/lib/dev-work.ts`). Needs you and Running are listed together under
Active sessions, Needs you first:

| Group | Statuses | Why it is its own group |
| --- | --- | --- |
| Needs you | `waiting_for_input`, or any open status with `pending` | The only group that is a request |
| Running | `starting`, `working` | Live work, no action needed |
| Idle | `unknown` | A saved conversation whose live state the computer cannot see |
| Finished | `interrupted`, `failed`, `closed` | History |

A session with `pending` needs its reader whatever its status says: Codex
waiting on an approval is still `working`, and a session found open on the
computer stays `unknown` until it is answered there. Inside the group, what the
reader can answer here comes first, then any other wait, then work that only
waits for its next message.

`unknown` is idle and never running. Counting it as running once filled a
computer's "running" list with days-old Codex history, which is also why Idle
and Finished are folded sections below Active rather than rows mixed in among
them.

## One screen, two addresses

`/dev/:executorId/:sessionId` and
`/admin/computers/:executorId/sessions/:sessionId` render the same
`ExecutorSessionWatch`; only where Back goes differs. A second implementation
of that view would be the defect Rule zero names. The machine-management
address keeps existing because a person standing on a computer's page is
asking a different question — *what is this machine doing* — and the Computers
list is where that question is asked.

## Verification

`pnpm --filter @nessie/admin test:e2e:dev` draws every state over mock data at
1280 and 390 px into `e2e/screenshots/dev`, and pins the decisions the section
is built on: live work is listed while parked work waits behind its own fold; a
raw terminal's only text field is the terminal library's own accessibility
helper; only the owner gets request buttons, and none appear for a request held
by its own client; approve, decline with a message, question navigation, a
secret absent from the page once sent, Retry repeating the same action id, and
every delivery state. With `live=1` the fixture runs the shell's executor
subscription and toasts over a stub activity socket, and the suite checks that a
change moves the column without a list re-read, is told only to the owner of
a session that is not on screen, and that a change made while the socket was
dropped reaches the column as soon as it reconnects
(`admin/e2e/dev/live-sessions.mjs`). With `refuse=<code>` the actions route
refuses each answer as the server does, and the suite checks each sentence,
the absence of Retry and the state the re-read finds. `bell=1` puts the real
bell over one row per reason and opens a session from it; `page=notifications`
draws the settings page and presses the Coding sessions switch
(`admin/e2e/dev/attention-checks.mjs`). The decisions without a browser are
unit tests: `admin/test/dev-live-sessions.test.ts` and
`admin/test/dev-session-requests.test.ts`; the bell row's wording in every
locale is the local-only UI test `admin/test/alert-row-executor-session.test.ts`
(`pnpm --filter @nessie/admin test:ui`).

The same suite drives New session (`admin/e2e/dev/new-session.mjs`, fixture
switch `start=`): start, the session page, a follow-up, an interrupt and
Close, then approval, refusal, a busy assistant, an offline computer and a
lost answer retried under the same id; its focused gates are listed in
[Dev New session checks](../testing/focused-gates/dev-new-session.md).

Pictures of the change, before and after, are in
`docs/evidence/dev-live-sessions/`.

This gate is catalogued here rather than in
[focused gates](../testing/focused-gates.md), which is at its 1000-line cap:
adding an entry there fails `lint:markdown-structure`, and the remedy the lint
names — splitting it into `focused-gates/overview.md` plus chapter files —
is its own change, with 43 documents linking to the file today.
