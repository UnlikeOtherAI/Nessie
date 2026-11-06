# Dev — the coding work running on your computers

Dev is a top-level section, below Projects in the rail, that lists every piece
of coding work running on the computers this reader can reach and lets them
watch one as it happens. It is the human-facing surface over a machinery that
was already complete: the executor has detected, inventoried, inspected and
streamed coding sessions for some time, and the only place a person could find
them was a machine-management page under Admin › Computers.

That is the gap this closes, and it is the Rule-zero one: a capability with a
home but no doorway on the screen where the question arises. "What is the CTO
actually doing right now" is a question people ask about their work, not about
their hardware, so the answer now lives beside Projects rather than inside the
settings for a laptop.

## What it is, and what it deliberately is not

**It is a window.** A person opens Dev to see what is happening, to tell a
stuck task from a finished one, and to stop something that should not be
running. The live view is read-only, as the executor's terminal viewer has
always been — *"the viewer is read-only… different viewers never resize or
type into the process"*
([terminal sessions](../executor-protocol/terminal-sessions.md)) — and the API
exposes no route by which a person could send input to a session. Nothing in
Dev offers to type, and `admin/e2e/dev/run.mjs` asserts that no field on the
watch screen does.

**It is not a cockpit.** Nessie's thesis is that agents are colleagues who
drive the work themselves; a person who wants to drive an agent directly
already has T3 Code, Conductor or their own terminal, and Nessie is an MCP
server those can read tickets from. Letting a person take over a live session
from a web page is a real capability and a real security decision — external
sessions are owner-only and excluded from sharing precisely because they are
somebody's own terminal — so it is made on purpose or not at all, never by
drifting into it one control at a time.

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

## What a computer says about itself — not yet

The Computers fold shows a machine's name, whether it is answering and how
much of this reader's work is on it. It does not yet say how hard the machine
is working, and the row is built to carry that the moment it can.

That reading — processor, memory, each graphics card and its video memory — is
the executor's to take, so its wire contract belongs in
`@nessie/executor-protocol` in the
[public executor repository](https://github.com/UnlikeOtherAI/nessie-executor),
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
time. `useDevTasks` takes the newest page (100) every 10 seconds and says so
when there is older work behind it; a computer's own Sessions tab pages through
the rest properly.

The watch screen reads the session view
(`GET /api/executors/:id/coding-sessions/:sid/view`) for the live screen, and —
only when the reader administers that computer — the machine's own session list
for the owner key a Close needs and for the ticket a task belongs to.

## How a status is sorted

The wire has seven statuses; a person sorts the work into four stages
(`admin/src/lib/dev-work.ts`). Needs you and Running are listed together under
Active sessions, Needs you first:

| Group | Statuses | Why it is its own group |
| --- | --- | --- |
| Needs you | `waiting_for_input` | The only group that is a request |
| Running | `starting`, `working` | Live work, no action needed |
| Idle | `unknown` | A saved conversation whose live state the computer cannot see |
| Finished | `interrupted`, `failed`, `closed` | History |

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
1280 and 390 px into `e2e/screenshots/dev`, and pins the two decisions the
column exists to make: live work is listed while parked work waits behind its
own fold, and the watch screen's only text field is the terminal library's own
accessibility helper, into which typing changes nothing.

This gate is catalogued here rather than in
[focused gates](../testing/focused-gates.md), which is at its 1000-line cap:
adding an entry there fails `lint:markdown-structure`, and the remedy the lint
names — splitting it into `focused-gates/overview.md` plus chapter files —
is its own change, with 43 documents linking to the file today.
