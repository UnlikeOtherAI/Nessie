# Per-Project Autonomous Drive

An agent with an active board pickup trigger (`ticket_changed`) can be throttled, paused, or bumped up per project simply by sending it a chat message (for example: *"bump ERP autonomous drive to max"*, *"throttle ERP to 1"*, *"pause autonomous pickup on ERP"*).

## Doorways (Web, iOS, Android, MCP, API)

- **Conversational doorway (all platforms):** `project_drive_get` and `project_drive_set` work in any chat conversation with the agent on Web, iOS, and Android. For agents with an active `ticket_changed` trigger, both tools are preloaded in live chat runs so requests are handled in a single turn.
- **API & MCP:** `GET/PUT /api/v1/tasks/projects/:projectId/autonomous-drive` and `nessie_project_autonomous_drive_get` / `nessie_project_autonomous_drive_set` expose the exact same service under `boards_read` / `boards_write` and live `canActorEditProjectBoards`.

## Modes and Effective Cap

| Mode | Default parallel active non-Review tickets | Behaviour |
| --- | --- | --- |
| `off` | `0` | Manual assignment/moves only; no autonomous backlog pickup. |
| `steady` | `2` | Conservative autonomous backlog pickup. |
| `high` | `4` | Accelerated autonomous backlog pickup. |
| `max` | `8` | Full-throttle pickup bounded by available Computer session slots. |

- `maxParallel` (`0..16`) optionally overrides the mode default (`mode: 'off'` always enforces `0`).
- **Active slots exclude `review`:** settled Review tickets waiting for human sign-off do not starve the backlog.
- **Throttling down never aborts running work:** lowering `mode` or `maxParallel` only prevents new pulls until active work drains below the new cap.

## Authority and Safety Invariants

1. **Human chat turn proof:** `project_drive_set` requires `personsOwnChatTurn` and live `canActorEditProjectBoards`. It is withheld from `ticket.work`, scheduled, and background runs so untrusted ticket text or webhooks cannot alter drive.
2. **Effect-time recheck:** Every autonomous pull re-verifies live `canMemberEditProjectBoards` for `authorizedByUserId` (via UOA when the organisation is UOA-bound) and re-verifies the trigger's own owner (`prepareTicketWorkOwner` / `consumeTicketWorkOwner`). Lost access fails closed.
3. **Computer capacity guard:** When the agent has granted Dev Computers, pulls are additionally bounded by free coding-session slots across online, non-paused Computers (`readAgentFreeDevSessionSlots`).
4. **Deterministic unblocked selection:** Pulls only native, non-archived, unassigned (or assigned to this agent), non-epic backlog tickets (`inbox`/`backlog`/`todo`) outside pickup/end columns with zero open non-archived prerequisites (`status` not in `done` or `cancelled`) in `task_dependencies`, ordered by priority (`urgent` → `none`), position, ticket number, and creation time.
5. **No weakening of `originRuleRefusal`:** Agent-origin board moves still never start ticket work; autonomous pulls execute server-side under a per-project advisory lock and record an audited `autonomous_drive_pickup` event and delivery.

## Verification outside backlog pickup

Closing a ticket ends its work reminders. An In progress label alone does not start work.
Both cases fall outside automatic backlog pickup, even with spare capacity.

The existing project drive read on Web, iOS and Android chat, REST and MCP includes
`followUp` counts for the agent's own assignments across boards and types.
`doneWithUncheckedEvals` counts Done tickets with unchecked ordinary Evals, and
`uncheckedEvalsOnDone` counts those Evals. Both exclude live criteria. Their proof
is stored on the ticket, independently of the checkbox. Read the
[live verification result](live-verification.md) for those criteria. `inProgressWithoutWork` counts In progress
tickets without queued, active, parked or machine-waiting work. These counts exclude
archived, human-assigned and run-derived tickets and security projects. A zero count
does not certify completion. The ticket-scoped chat read omits these project counts.

For Review tickets, `followUp.reviewQuestionTaskIds` lists up to five of the
agent's active assignments awaiting an answer, oldest question first. The same
assignment and disclosure exclusions apply. REST, MCP and personal drive reads
omit other people's private agents, even for administrators. The team and agent
visibility checks also apply to drive changes. No question text is copied. Review
does not use a pickup slot and the In progress stall scan skips these tickets.
Check the current ticket and comments in its project room with
`ticket_comment_list` in newest-first order. MCP callers follow `nextCursor` to
the last page of `nessie_task_comment_list` before deciding whether to act.
Ticket-scoped chat receives no project follow-up references.

On an authorized project conversation, the lead gets a reminder to inspect these
gaps, reconcile existing evidence and parallelize independent checks within its
permissions. The reminder is agent context only. It uses the existing conversation
and ticket tools on all clients and adds no separate UI or recurring model call.
No status, assignment, hold, pickup rule, session or Eval is changed by this read.
