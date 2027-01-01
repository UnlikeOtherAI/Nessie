# Ticket workflows

**Scope:** Ticket triggers, private/shared work, DM cards/news/steers, coding sessions, GitHub merge completion, provider-backed tickets, retirement.
**Gate:** `pnpm exec turbo run test:ticket-source-work --filter=@nessie/team-admin --filter=@nessie/board-source-linear --filter=@nessie/api --filter=@nessie/worker --concurrency=1` (migrated `DATABASE_URL` + CI encryption ring).

- **Home/doorway:** Project Manager (private global-agent DM) via **Projects → board → Configure Board Settings → Project Manager** (server brief, no edit on open; team/read/modify checks; delegation keeps requester rights).
- No column-heading config menus; start-rule badges read-only; Triggers surface edits rules; no second setup dialog or machine-access form.

## Project setup

- `project_setup_read`: machine-only (CTO w/ Project operator, Project Manager, Agent Designer; no HTTP endpoint); requester's live turn only (no background/restart/resume-run/continuation).
- CTO: DM or joined project room only (same check as `dev_t3_readiness`). All 3 check team + live board editor; read native board/column/agent IDs, public bindings, enabled ticket tools (missing board → creation flow). Connected GitHub repo = source only, no write.
- Private CTO DM issues 24h ref (ID+version) → pass as `resume` w/ project+agent IDs in project room (stores IDs/scope/version/expiry only; never forwards messages). Rechecks person, team, grant, dest, board, columns, repo, env, T3 project, Computer (must match env).
- T3 client compares fresh Git remote vs GitHub source (never returns URL): ID match = reachable; authorised remote match = confirmed; mismatch blocks save/resume.
- Plan/manual needs no start column. Check private assigns + org Computer grants in team, then Dev build admission. Owner assigns in Computers; requester grants T3 Code in Accounts. Never opens thread; visible route/Computer/workspace ≠ launch auth; replies stay private.

## Configuration

`ticket_changed`: 1 board + 1 public project channel agent is bound to (saving never starts work).

| Field | Contract |
| --- | --- |
| `admission` | Default: independent. `manual`: `onAssignment: false`, no pickup. `assignment_and_column`: `combinedColumnIds`, `onAssignment: false`, `pickup: null` (blocks old dispatchers), auto-assign off. |
| `onAssignment` | Board editor assigning agent starts work. |
| `pickup.columns` | Editor create/move into columns starts work (`To Do` ok). `assignOnPickup` assigns unassigned ticket in mutation. |
| `typeIds` | Empty = all (epics: legacy auto only). `manual`/`assignment_and_column` exclude epics, external links, managed boards. |
| `follow` / `endOn` | `follow`: continuing events (opt. source). `endOn`: end columns (default `Done`). |
| `instructions.general` | Single prose workflow; no event-specific fields, wake ceilings, daily quotas, quiet timers, wait-hours ([ticket-stalls.md](ticket-stalls.md)). Budgets advisory. |

- **`assignment_and_column`:** Editor explicitly assigns AND places in column set (either order; assign on create counts incl. in set). Start/resume parked needs both events matching current rule rev + start generation under lock. Clearing mover's auto-assign allows first assign; remove+reassign needs fresh column entry. Latest human move in set completes pair before delayed dispatch. Superseded events write no skip.
- **Re-entry/Goal lock:** Active re-entry needs current column event + editor (even w/o assign proof); starting entry can't wake on replay; parked resume needs both proofs again. End-column move requests final wake (`allowsEndedWork: true`); live-only wakes (`reminder`, `t3_request`, `repository_feedback`, live `ticket_moved`, etc.) queued behind an active run or pending execution are withdrawn cleanly (`no_longer_applies`, wake refunded) if the work ends before they run. Under Goal lock check proposed state before resume/answer/history (closed/suspended skips; legacy recovery waits).
- **Conflicts:** Disjoint `typeIds` share columns; competing assign-only or overlapping pickup/type refused across shared agents under board lock. Private assign rules never block/identify themselves.
- **Private triggers:** **Agent → Schedule → New trigger → Ticket change** (private home + explicit project/board). Explicit human assign only, never column pickup; home ≠ authority.
- **Private execution (`Run.ticketWorkId`):** Binds 1 live work, trigger, task, board, owner home. Admission/continuations/tools recheck live UOA org/team entitlement + project/board access (no effective human actor/identity store). End or revoke drops mutation authority; owner deactivation closes sessions + cancels reminders/runs.
- **Disclosure:** Kickoff ticket = work project basis; private instructions = agent basis. Reads = work project + agent docs (no unrelated history). Public comments/files need canonical disclosure + publication approval. Non-owners get delegated view; reminders owner-cancellable only; reassignment stays editor control.
- PM uses UI services, reads back, preserves unrelated duties. Reusable process → agent Documents skill doc ([agent-documents.md](agent-documents.md), [global-agents.md](global-agents.md)); system core instructions code-owned.

## Execution and authority

The [CTO CLI](../../cli/README.md) uses the same person session, project channel,
Goal controls and Run now confirmation. The work chip includes `startedByEventId`
only for the starter while they can still edit the board. This machine-readable
correlation lets the CLI distinguish acceptance from pickup without exposing
the proof, private workers or Computer names. It grants no permission to launch,
link imported sessions, answer requests or override a hold.

- **Origins:** Only `session` human board edits start work; agent/token/system/source never do (source follows only if enabled). Direct connected-app edit = `token` (starts/steers nothing). Relayed convo answer = `session` even via app (rechecks board right; audits `ticket.work_steered` post-commit w/ app cred).
- **Origin-skipped pickup:** Offers editor assign action (checks assign rule, board, type, existing work; board picker writer). `nessie_task_get` (`includeWork: true`) returns status + skip reason.
- **Concurrency:** ≤1 live work/ticket; ticket lock serializes pickup/reassign/teardown; thread run slot serializes execution. Dupes dedupe; pending coalesce. Reassign ends old work + requests session-scoped closes; stale assign checked vs current assignee.
- **Identity/kickoff:** Agent actor, purpose `ticket.work`, no effective human, own work/thread ref. Kickoff rebuilt from ticket/workflow/reminder; follows/steers/reminders/session results reuse thread. Ticket data ≠ authority.
- **Verification across tickets.** When a run has read machine output, record shareable evidence on the assigned verification ticket by source ticket, criterion, tested revision and result. The run cannot tick the source tickets or reopen them. A verification brief grants no implementation authority.
- **Separate defects.** A ticket run has no person behind it to create tickets or edit dependencies. Reuse visible results or call `ticket_list` once without a status for up to 200 recent tickets across statuses. Narrow a partial list as needed. With `needsAttention`, Nessie checks the 200 In progress tickets with the oldest updates for stalls. Private work sees only the assigned ticket. Report routine findings and requested links together without asking for an answer. The [project drive read](project-autonomous-drive.md#verification-outside-backlog-pickup) flags active Review questions for the assigned agent. Flag urgent risks separately and immediately, with `awaitsAnswer` when a person must act. Any new agent comment replaces the pending question. Repeat a still-open question with `awaitsAnswer` set. Continue independent checks.
- **Documents:** A ticket run may write the project's documents until it has read a computer or session; after that it writes only to its own ticket. It has no person to embed the text for, so the save is searchable by its words and is embedded with a person's next save.
- **Rules a person sets on a ticket:** "From now on…" in a comment outlives the ticket. A ticket run cannot keep its own words (nobody asks in it, and after host output they stay on the ticket), so `memory_save` takes `fromComment`: Nessie keeps what the person wrote (`ticket-rule.ts`, `comment-passage.ts`), never the call's text. Part of a comment can say the opposite of it, so a comment of up to 500 characters is kept whole, and of a longer one the paragraph the quote is in, with everything above that leads into it and everything below that goes on with it. A comment that quotes someone or holds code keeps nothing; the agent asks for the rule as a comment of its own. The work must be live. The comment must be this ticket's, unedited, and its delivery must show it steered this work, which only a board editor's session comment does. A wake skipped for `trigger_paused` retains this proof when its original follow payload still names the same work. Other skips do not. It becomes a project correction ([development-docs.md](development-docs.md)): told to every later run on the project's tickets and added to every new coding session's brief. ≤500 characters each, ≤10 per project within the 5,500-character delivery budget, so all of them are always told; at the count or size limit the refusal lists them and the agent asks which to replace (`replaces`). Saving, the limit and the replacement are one locked step per project (rolling back the retirement if the replacement still exceeds the budget); a rule that is known already replaces nothing. A session that already runs gets it from the agent.
- **Wakes:** Ended T3 turn requests review (even failed; completed parent w/ running child excluded); running writer checks once after 15m idle. Workflow writers use progress observer. Routine progress/Computer connects never wake coordinator. While a ticket's T3 writer is actively `starting` or `working`, `check_back_in` raises shorter delays to 30 minutes (`TICKET_WORK_ACTIVE_SESSION_CHECK_BACK_MIN_MINUTES`) so orchestration relies on automatic wakes instead of busy-polling. Follow-up wakes read latest comments via `ticket_comment_list` `order: "newest"` and bounded `dev_thread_read` tails (default 15 items).
- **Interrupted writer:** When a pickup grant change withdraws a writer, Nessie records the cause on that writer. Once T3 confirms the archive, the minute sweep can advance an automatic check created before withdrawal on active In progress work. Other tickets firing the same trigger do not reset this evidence. The original trigger still checks permissions. The agent verifies current work before deciding whether to continue. Explicit reminders, parked work, holds and later sessions keep their own schedule. This is internal scheduling only.
- **Questions:** Every writer can wake its coordinator for a classified engineering question; scope/spend/approvals/secrets/uncertain go to eligible person. Legacy notices point to T3 Code. Each checks launch run, assign, project, trigger, grant; keyed delivery commits w/ wake; repeats silent. A private card can quote the verified scope or spending question. The delivery and approval records omit the text.
- **Teardown:** `endOn`, archive, trigger off, access loss → tx teardown (`Review` doesn't park). Ended work can't mutate or bind computer. Shared thread: readers read, editors steer; private: owner-only.

## Started-work acknowledgement

Code writes one quiet card and replies for questions in one person’s DM project conversation ([D2](../plans/2026-12-17-agent-conversation-organisation.md)), never the model.

- **Recipient:** Private → owner home. Shared (`agentKind: shared`, `surfacePolicy: shared`, `visibility: team`, non-system) → starter's DM (unprompted → nowhere). Hosted: live UOA roster pre-lock; guest matches newest accepted team invite (backend mode, ID only; rechecks identity/binding/setup under work lock). Local: active org member. Both check `ticketWorkAccessFor`. Lost access → nothing; outage → retryable.
- **Card:** `startTicketWork` enqueues `ticket-work.started-ack` (`{organizationId, workId}`, key `ticket-work-started-ack:<workId>`) in pickup tx → `ensureTicketWorkCard` (`@nessie/team-admin/ticket-work-conversation`) → `ensureBoundConversation` (advisory lock) → 1 `assistant` msg, reusing the existing card ID or creating `ticketWorkCardMessageId(workId, threadId)`: ``Started work on `<title>` (<key>) on `<board>` in `<project>`.``
- **Meta:** Names 1-line, ≤120 chars, backticks→quotes, under ticket lock. `metadata.ticketWorkStarted = {schemaVersion: 1, workId, taskId}` ([agent-cards.md](agent-cards.md)); basis = project + ticket (+ agent if private); no push, toast or automatic unread count. Reuses undeleted General card (`id = workId`). Ended / unprompted shared queues none.
- **News:** `ticket-work.news` (`enqueueTicketWorkNews`, key `ticket-work-news:<workId>:<key>`) → `postTicketWorkNews` ensures the card even if the end beats pickup. Only a current question replies with `ticketWorkNewsMessageId(workId, key)`, `metadata.ticketWorkNews` (quiet card if first). Lang: `localLanguage` (hosted: `en-GB`).

| News | Guard |
| --- | --- |
| `question` | `applyTicketWorkAgentComment` w/ `awaitsAnswer` (key = comment time); live & matching `awaitingAnswerAt` under card+work locks. |
| `stuck` | `stuck:<parked at>` (`endTicketWork` blocked Goal / `board-research-crm.ts` uncertain research). Matches `agent_ticket_work.stuck_at`; quiet→stuck queues, repeat doesn't, trigger-off clears `stuck_at`. Nothing ends `failed`. |
| `finished`/`cancelled`/`merged` | `endTicketWork` (`news: 'post'`). Bulk teardowns pass `news: 'quiet'` (trigger off/delete, agent delete/health, policy fence, archive, owner deactivation, source removal, retired-queue migration). |

- **Progress:** All agents use the Projects rule. Record progress on the ticket. The worker suppresses duplicate commentary on unattended writes. A quiet finish needs no classifier. Only ambiguous prose can reach Jev. A confident duplicate stays quiet, otherwise the agent’s answer passes through without a second generative call. The worker mirrors running ticket work as 👀 on its card and clears it when suspended or finished. Direct answers and decisions can still reach the person. Ordinary chat reuses a ticket pointer per agent and thread (v2, no work authority). Assignment binds an existing pointer in place. Restarting after the previous work ends preserves the card and replies. The event journal queues `ticket-progress.refresh` only for tickets with cards. The worker advances the card’s transcript position (`created_at`) to the event time, preserving its ID and using a silent `message.updated` refresh. Late deliveries cannot move a card backwards or beyond newer messages. Expand Activity to see the current visible comments, changes and work milestones, newest first. Explicit unread marks remain possible.
- **Delete card:** `softDeleteMessage` allows DM's person only (`loadViewerDirectRoom`, `isPersonsOwnSession`) on top-level `ticketWorkStarted` msg (refuses group DM, others, token/app, non-DM owner/admin, other msgs). `lockTicketWorkCard` first, re-read (2nd → not found). Audits `ticket_work.card_deleted` under room's team (never `Channel.teamId`). Mutes news/cards/pushes; Delete shown in that DM only.
- **Moves/locks:** Moved project convo → fresh card in new binding (old news kept once). Unreadable moved ticket → no new card/text; no end reply. Lock order: ticket then work (`FOR SHARE`, `lockTicketWorkRows`).
- **Answers (`forwardTicketSteer`):** Card reply gets `ticket-card-exchange-facts.ts`; `agent_conversation_send`/`send_message` forward verbatim as `ticketWorkSteer`. Requires:
  - `personsOwnChatTurn` (`own-chat-turn.ts`, shared w/ `agent_conversation_move`): `liveRequesterOf`, no purpose/delegation/parent, lineage via `run_restart`/Continues to `conversation_message` for exact msg+person; every batched/drained/steered msg = own composer msg (app counts).
  - `personsOwnTypedTurn` (`ticket-steer-turn.ts`): exactly 1 msg (incl. drained/batched/steered + thought steers across turn runs).
  - Anchor: reply root matches/lacks `RunContext.replyRootMessageId` (top-level uses Jev anchor, `ticket-card-exchange.ts`; differing stored refused). Live-room admission checked before naming ticket.
  - Refuses: other card/ended work, non-editor, restricted words (own basis, private source, `mailSurfaceDoorway`), non-person words, blank/attachment-only (post-word compare), mismatched `agent`.
  - Receipt `ticket-steer:<messageId>:<workspace thread>`: repeat returns first work unless edited (deleted = not their turn).
  - Digest: `RunContext.triggerContentDigest` (`trigger-words.ts`) from `RunRequest.messageWords` (in crash checkpoint; excludes email/Sentry suffix). `promptOverride`/rewritten/response-policy turns carry none (policy-fail fallback in `orchestrate.ts` does). Diff = change of mind; missing = unverifiable; no time compares. Msg locked+re-read; concurrent receipt checked identically; pre-send edit/delete = change of mind. Dispatch skips ended work.
- **No fold / backfill:** Distinct reply roots drain separately (`thread-serialization.ts`). `runReconcile` adds card + open question to live private work w/o push (skips if any card exists in DM incl. General).

## Computers and waiting

- Ref [ticket-work-machine-access.md](ticket-work-machine-access.md). All assigned available computers offered; unreachable doesn't queue separately (`check_back_in` note+delay; don't assume done).
- Permitted agents/models/efforts (older: defaults). Multi CLI profiles: reports single/ranked/unranked only (no names/balances); follow-up uses pinned connection.
- ≤1 implementing + ≤1 `role: "reviewer"` session/computer (post-PR; same model ok; findings sent back). No `sessionId` → implementing (`worker/src/run/ticket-work-coding-sessions.ts`). Turn end/fail/interrupt/close wakes ticket. 1 reminder/work, editor-cancellable.

## Completion after a GitHub merge

When briefing an implementation writer, name who can confirm the merge. If the writer reports a need for confirmation, check the original instruction. An agent that told a writer to wait for its own confirmation can give that confirmation only within existing policy, after checking the exact head, required checks and independent review. A repeated instruction grants no authority. Respect human approvals and delivery holds. If the source or authority is unclear, keep the PR open and clarify it.

- Opt-in: `Delivery reviewer: codex gpt-6.2-sol` in agent `AGENTS.md` (recorded at admission; missing/malformed keeps gate).
- CTO moves to Review, runs separate reviewer session (provider confirms turn w/ model). New finding/replacement/head change/new grant withdraws approval.
- Open PR: `coding_session_wait` (`role: "reviewer"`, `delivery: "authorize_merge"`) checks repo ID, main target, head, ticket link, required status checks (configured GitHub App; Actions for name-only). Unreadable stays in Review.
- Hold: `Hold merge` comment (even offline) or `coding_session_review` (`delivery: "hold"`); withdraws auth, blocks Done. Release while open: `Release merge hold` (also non-CTO hold). Pre-auth merge stays in Review.
- Post-auth re-read orders same-second merges. Reconnect needs fresh review+check. Sync rediscovers PRs post-run; first merge queues durable wake.
- `coding_session_wait` (`delivery: "done"`) rechecks verdict/merge/hold/access. Move + audit (repo ID, PR, target, head, reviewer session/turn, auth run, merger, commit, pre-merge auth w/ grant+checks) + requester msg commit together. Reassign/archive/disable/access loss/disconnect wins. Provider-managed keeps provider flow.

## Upgrade and retained records

- Migration merges instructions → `instructions.general` (cadence as prose), strips limits/wait settings, retires standing policies (refs kept for audit/session ownership; no new policy/pool). `wakeCount` observational.
- Sweep drains legacy queued/waiting once (rechecks trigger/flow); namespaces/origins intact; lost delivery recovery independent of machines.

## Verification

- **Pickup tx:** Read event/author/membership via tx client (never root client); 3-pickup DB regression uses 3-conn pool.
- **Matrix:** Origins, To Do pickup, all/disjoint types, stale events, concurrent pickup/reassign, reminders past old ceilings, multi-computer, revocation, upgrade provenance, desktop+phone board/triggers/PM doorway (no column menus or retired controls).

### Workers on provider-backed tickets

- `TaskExternalLink.remoteAssigneeExternalId` + identity map keep provider assignee; `localAgentAssignment` tracks `Task.assigneeAgentId` (migrated `false`; no worker/owner map; uses `AgentTicketWork` gates).
- Private worker: `handProviderIssueToWorkerOwner` writes owner's provider account first, records local worker vs echo (refusal = unchanged; skip read-only/unlinked/already owner; shared never writes upstream).
- Local assign/clear work read-only; clear restores mapped assignee w/o upstream clear or old agent map. Unchanged upstream keeps work; handoff/unassign/archive/verified delete ends work under lock. Source events ≠ human authority.
- Final update rechecks team, project, nonarchived, prev assign, owner snapshot post-lock. Canonical agent access excludes deleted agents (even admins); clear never restores deleted/cross-org map. Signed removal needs live provider read (restored wins; fail/poll/unsigned ≠ delete). Local assign keeps original owner snapshot.

### Private workers on shared tickets

- Non-owners (incl. admins) see UOA owner + `★` + status + localized label (also history, comment/file-removal actors). Never expose agent id/name, work id, home/thread, trigger/config, goals, reminder notes. Stored authorship/audit stays agent.
- Owners see detail; shared normal view. REST/MCP/worker share projection; team boundary covers historical refs; no provider comment attribution. Read gates pass live display reader into `getTask`. UOA directory: no persistence/fallback.

### Private work and machine disclosure

- Machine binding or any coding session blocks web/browser/connectors/delegate/sub-agent (from turn 1 if setup-bound). Owner-approved publication is separate.
- Private thread metadata: owner only while able to read BOTH historical work project AND current canonical project in team (live UOA; survives end/move/rename).
- Uncertain publication never auto-resent; past deadline unblocks routes, keeps private copies + evidence. Late receipt settles delivery only (no Nessie comment/file link/access/route; owner told Linear only). Timely post reconciles locally.
- No token/call/tool/time/wake/cost ceiling; `ticketHours`/`ticketUsd`/`dailyUsd` inert ([tech-and-run-budgets.md](tech-and-run-budgets.md)); `wakeCount` observational; `costUsd` metered. Finite tool deadlines + Stop/cancel/authority intact.
- `ownerOrigin` kept in local & UOA (prep via app admission factory pre-lock; tx compares source + consumes receipt; local checks team member + project edit; missing held; agent ≠ editor).

### Paused and retired ticket triggers

- Resumed rule admits events post-cutoff only; assign matches current assign rev.
- **Run now** (manual/active assign): preview + confirm; 10m proof binds person, team, board, rule rev, agent, assign, column entry, type, title, purpose, detail, Eval versions, start gen. Consumes gen under lock (`work_start_confirmed`; older workers ignore). Goal stop/complete bumps gen (invalidates queued pairs). Other tabs re-review; retry returns receipt; dispatch rechecks.
- Guarded work records start gen; terminal consumes (even w/o ticket lock); first post-end assign/column event bumps gen (both fresh for combined).
- Claim locks: refresh roster → lock authorizer/editors local org/team/project memberships (user ID order) → exact trigger rev, ticket, Goal, thread slot, standing policies (ID order), work. Rechecks combined pair or manual snapshot. Brief/Eval edits bump rev even if restored; changed approvals cancel pending. Buttons excluded from page tools, ignore synthetic clicks; no agent/MCP/card can issue/confirm.
- Delete retires trigger, ends work + machine access, keeps history ref, attributes to deleter. Assign records matching rules even when paused (Cards/List/details show reason; pickup badge; no-rule stated).

### Live verification after delivery

- Required if project mandates or ticket has live Eval ([live-verification.md](live-verification.md)). Stay in column; fail → In progress + wake; missing target/Live-Blocked stays open. Record deployed SHA + passing outcomes before Done or settling T3 thread.
