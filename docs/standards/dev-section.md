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

## Two halves: Computers and Sessions

The column holds two folds, both open by default.

**Computers** is every machine this reader can reach that is past pairing,
busiest first, each saying what it is doing with itself: processor, memory and
the busiest graphics card, as percentages, with the number of live tasks on it
beside the name. A machine that is not answering says so in place of a load,
because a reading from before it went quiet is a number a person would act on.
A computer's row opens the computer's own page under Admin › Computers — that
page is the machine's home, and Dev is a doorway to it rather than a second
copy of it.

**Sessions** is the work itself, in the four groups below.

## What a computer says about itself

`ExecutorMachineStatsSchema` (`packages/schemas/src/executor-machine-stats.ts`):
processor load and core count, memory used and total, each graphics card's
load and video memory, the disk the executor's state lives on, and uptime. The
daemon samples it (`executor/src/machine-stats.ts`) and it rides the heartbeat
beside `localMcp`, for the same reason that one does — it changes constantly
and without a policy change, so putting it in the signed descriptor would cost
a reviewed revision every twenty seconds. It is stored on the executor row the
same way, with the control plane's clock beside it.

Three rules hold throughout, and they are the whole design:

1. **Absent means the machine did not say, never zero.** A probe that fails,
   times out or does not exist leaves its field out. A silent "0% GPU" on a
   machine that is pinned is worse than an empty space, because a person acts
   on a number. The probes, none of which needs elevation:

   | Platform | Load | Video memory | Adapter name |
   | --- | --- | --- | --- |
   | NVIDIA, anywhere | `nvidia-smi` | yes | yes |
   | macOS | `ioreg` IOAccelerator `Device Utilization %` | in-use only (one shared pool) | `model`, e.g. "Apple M4" |
   | Windows, other | busiest GPU engine performance counter | no | busiest PCI video controller |
   | Linux, AMD | `gpu_busy_percent` | yes | card number |
   | Linux, Intel | time out of the RC6 idle state | no | "Integrated graphics" |

   Two of these are easy to get subtly wrong, and both were:

   - **Windows lists virtual display drivers as video controllers.** Taking
     the first one named a build box's AMD Radeon "USB Mobile Monitor Virtual
     Display". A real card is on the PCI bus and reports its memory; the
     busiest such one is the answer.
   - **macOS `model` is the chip, `IOGLBundleName` is its renderer.** The
     second reads "AppleMetalOpenGLRenderer", which tells a person nothing.
2. **It never reports what is running.** No process names, no window titles,
   no paths, no per-application figures — only the machine's own totals.
   People share build boxes, and the load is what answers "can I send work
   there now" without saying whose work is already there. That is why anyone
   who may see the computer is answered it, not only its administrators.
3. **Memory is asked for properly, because `os.freemem()` lies on two
   platforms.** macOS counts only untouched pages as free, so `total - free`
   reads 99% on an idle Mac; Linux has the same problem with cache. macOS is
   read from `vm_stat` as active + wired + compressed, which is Activity
   Monitor's figure, and Linux from `/proc/meminfo` `MemAvailable`. Windows'
   `os.freemem()` is already the available figure and matches
   `Win32_OperatingSystem` exactly. A machine reported as out of memory when
   it is idle is the worst kind of wrong number, because somebody would route
   work away from it.
4. **It costs the heartbeat nothing it cannot afford.** Everything cheap is
   read in-process from `os`; the graphics probe, the one thing that needs a
   child process, runs on a slow clock of its own, is answered from its last
   reading in between, and stops trying after three failures in a row.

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

## The four groups

The wire has seven statuses; a person sorts the work into four, and the column's
groups are that reading (`admin/src/lib/dev-work.ts`):

| Group | Statuses | Why it is its own group |
| --- | --- | --- |
| Needs you | `waiting_for_input` | The only group that is a request |
| Running | `starting`, `working` | Live work, no action needed |
| Idle | `unknown` | A saved conversation whose live state the computer cannot see |
| Finished | `interrupted`, `failed`, `closed` | History |

`unknown` is idle and never running. Counting it as running once filled a
computer's "running" list with days-old Codex history, which is also why Idle
and Finished are folded shelves below the live groups rather than rows mixed
in among them.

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

The sampler has been run against real hardware on macOS (`Apple M4`, GPU 34%,
2.7 GB in use, memory 80% rather than the 99.7% `os.freemem()` claimed) and on
Windows (`AMD Radeon 780M Graphics`, 11%). **The Linux paths — AMD
`gpu_busy_percent` and the Intel RC6 fallback — have not been run on a real
machine**; umac was offline.

This gate is catalogued here rather than in
[focused gates](../testing/focused-gates.md), which is at its 1000-line cap:
adding an entry there fails `lint:markdown-structure`, and the remedy the lint
names — splitting it into `focused-gates/overview.md` plus chapter files —
is its own change, with 43 documents linking to the file today.
