# Sessions and concurrent commands (Nessie side)

The wire contract is the executor's
[`docs/sessions-and-concurrency.md`](../../executor/docs/sessions-and-concurrency.md)
(contract §11); this page is how Nessie keeps its half.

## Sessions

`ExecutorRunSession` (`executor_run_sessions`) is one agent run's work on one
computer. Its id is the `sessionId` every concurrent command carries.

- **Whose:** `run_id` is the first run of the run's continuation chain
  (`nessie_executor_run_chain_root`), so a run that parks and resumes keeps its
  session and the commands in it. It carries the person the run acts for
  (`actor_user_id`, a reference) and the conversation lease its bindings were
  made under.
- **Open:** the chain's first command on the computer opens it
  (`openExecutorRunSession`, called where every command is created:
  `worker/src/run/executor-command-dispatch.ts` and the workspace promotion).
  At most one is open per chain and computer.
- **Close**, each with its reason, and each close rings the doorbell
  (`executor_run_sessions_close_daemon_wake`):
  - `run_ended` — the chain has no live run left. A deferred trigger on
    `runs.status` decides at commit (a resume ends the parked run and starts
    its continuation in one transaction). A session opened after its chain
    ended — a person approving a reviewed workspace promotion — closes when
    its last command answers (`closeExecutorRunSessionIfDone`).
  - `owner_stopped` — the poll named it in `stoppedSessions`. The chain stays
    off that computer: its later commands answer `EXECUTOR_SESSION_STOPPED`
    without being sent.
  - `lease_ended` — its conversation lease ended.
  - `team_paused` — the owner paused the team on the computer (the first
    heartbeat with `ownerPaused`), or Nessie paused or drained the computer.
  - `disconnected` — the computer was revoked, removed or paired again.
- A queued command whose session closed is answered without delivery:
  `EXECUTOR_SESSION_STOPPED` after the owner's Stop, `EXECUTOR_COMMAND_CANCELLED`
  otherwise.

## The poll

`pollAuthorizedExecutorControl` answers three shapes. Without `concurrency`
it answers exactly as before, and an envelope never carries `sessionId` or
`agentName`. With `concurrency: 1` (`executor-concurrent-poll.ts`):

1. The `poll`-domain signature is verified over every field the daemon sent.
2. Queued commands fill the free `capacity` by kind
   (`selectExecutorCommandsForCapacity`): the next one goes to the person,
   then the session, holding the fewest commands on the computer — what the
   daemon holds and what the answer has given — and creation order breaks a
   tie. A command the daemon names in `activeCommands` is never resent. Each
   envelope carries its `sessionId` and the agent's display name.
3. `waiting` is kept per command (`daemon_waiting_for`: `start` or `owner`;
   cleared while it runs and when it answers).
4. Cancellations are checked for the held commands only, in one read.
5. `sessionClose` carries every `stoppedSessions` id, then the sessions Nessie
   closed: until two minutes after an answer first carried the close, and for
   as long as the daemon still holds one of its commands.

Every `executor.command` queue job is announced at creation
(`notifyQueueTopic`), so a lane claims it — which makes it deliverable — at
commit. A worker holds 32 lanes, each checking its command every two seconds.

## Agents do not wait on the computer

A computer tool the agent loop calls waits up to ten seconds for its answer
(`EXECUTOR_COMMAND_ANSWER_WITHIN_MS`), and answers at once when the daemon
says the command waits for the owner. Work still running then comes back as a
handle — `{ handle, status, program?, next }` with status `running`,
`waiting_to_start` or `waiting_for_owner` — so the agent can start other work.
`computer_wait { handles, until: all|any, timeoutSeconds ≤ 600 }` waits for
them and answers each one's result, or what it is still doing. A handle is
accepted only from the same run chain. While a launch waits for the owner the
conversation's tool line reads "Waiting for the computer's owner to allow
`docker build`."

The owner's answers reach the model as Nessie's own sentences, never as
program output, and never count toward the circuit breaker
(`worker/src/run/executor-owner-outcomes.ts`): `EXECUTOR_OWNER_PAUSED`,
`EXECUTOR_COMMAND_DENIED` with `owner_declined` or `owner_did_not_answer`, and
`EXECUTOR_SESSION_STOPPED`.

`command.run`, and an `mcp.call` that starts a terminal through the
coding-sessions bridge, expire 15 minutes after their own run time
(`EXECUTOR_OWNER_ANSWER_WINDOW_MS`), so an owner's answer can take that long.

Calls outside the agent loop (Task Set search, coding-session tools, catalog
walks) still wait for the answer or the expiry.

## Where people see it

`GET /api/executors/:id/run-sessions` lists the open sessions and their
unfinished commands to the people who manage the computer. One component,
`ComputerNowWorking`, renders it at the top of the computer page's Sessions
tab and on the Dev section's computer page.

## Verification

- `packages/executor-manage/test/executor-command-capacity.test.ts` — capacity
  and fair shares (pure).
- `api/test/executor-concurrent-poll.test.ts` — the route against a migrated
  database: whole-payload signature, capacity, session-carrying envelopes,
  held commands, `waiting`, the owner's Stop, Nessie's closes and the old
  daemon's shape.
