# Conversation leases

**Parent:** [overview.md](overview.md) | **Sharing:** [../standards/executor-sharing.md](../standards/executor-sharing.md) | **Ticket access:** [../standards/ticket-work-machine-access.md](../standards/ticket-work-machine-access.md)
**Scope:** Keeps the **local-apps** pair (`mcp.tools` + `mcp.call`) reachable across follow-up messages in the same conversation for the launching person only. Live private chat uses direct multi-machine assignments (`(run_id, executor_id, operation_key)`) without a lease; browser, connected-browser, coding, and command bundles remain single-machine and never open or carry a lease.

## Invariants

- A lease never stretches a binding across runs: every carried run is bound **afresh** via `bindPinnedExecutorLocalApps` (`resolveExecutorAvailabilityCandidates` w/ internal `executorId` pin → `bindExecutorCandidateBundleInTransaction`).
- Opened **only** for exact `{mcp.tools, mcp.call}` (DB CHECK enforces non-NULL equality).
- `metadata.authorship = 'person'` (`PERSON_MESSAGE_AUTHORSHIP` in `@nessie/schemas`) is a strict allowlist set only by session-token composer route `POST /api/v1/messaging/threads/:threadId/messages` and agent conversation opening lines (`createSystemAuthoredMessage` strips it; request bodies drop unknown keys).
- Every lease end runs inside the causing fence's transaction under the executor advisory lock and queues `executor_coding_session_close_requests` unless the holder keeps another live lease for the same agent on that machine.
- Private executor's label appears **only** in a sole-human `dm` channel; anywhere else facts name servers only.
- Reach facts sit in their own system message **after the clock**, outside the byte-stable cache anchor (omitted on DeepWater handoff turns).

## 1. Lease Schema (`executor_conversation_leases`)

Opened by `launchExecutorRun` (`api/src/services/executor-run-launch.ts`) → `createExecutorConversationLeaseInTransaction` (`@nessie/executor-manage`).

| Column / Constraint | Meaning |
| --- | --- |
| `organization_id`, `executor_id`, `agent_id`, `actor_user_id` | Machine, agent, launching holder |
| `thread_id`, `root_message_id`, `launch_run_id` | Conversation root (launch msg) + launch run |
| `operation_keys` | CHECK: non-NULL, exactly `{mcp.tools, mcp.call}` |
| `idle_expires_at` | `last_used_at + 2 h` (moves on every carry & command under lease) |
| `absolute_expires_at` | `created_at + 12 h` (fixed; relaunch creates new lease) |
| `ended_at`, `ended_reason`, `ended_by_user_id` | CHECK: `ended_reason` set iff `ended_at` set |
| `executor_conversation_leases_one_live` | Partial unique index: 1 live lease per `(thread_id, root_message_id, agent_id, actor_user_id)` (relaunch ends old w/ `replaced`) |
| `executor_bindings.lease_id` | Nullable FK (`ON DELETE RESTRICT` semantics — lease cannot vanish while bindings reference it) |

## 2. Carry Rules (`carryForwardExecutorBindings`, `packages/executor-manage/src/executor-lease-carry.ts`)

Called right before `buildExecutorToolset`. Binds iff **all 8** hold (else binds nothing; `ExecutorError` and transient DB errors are caught & logged so unrelated turns never fail):

1. Run has no bindings yet (re-driven job is a no-op).
2. `actorContext.actor` is `user` = `actor_user_id`, not channel-policy authorizer; any `effectiveUserId` matches.
3. Interactive run (live requester; [../standards/global-agents.md](../standards/global-agents.md)).
4. Trigger carries `metadata.authorship = 'person'` (launch msg exempt — lease txn attests it). Never relays (`delegatedByAgentId`), workflows, email, integrations, triggers, or system msgs.
5. Drained batch (`batchMessageIds` from `packages/db/src/thread-serialization.ts`): **every** msg satisfies 4 and 7 (mixed batch carries nothing).
6. Continue/Restart actor = presser (`run-policy-replay.ts`) satisfying 2. Card/approval resumes as parked run's actor, so `resumeSuspendedRun` (`packages/team-admin/src/run-resume-core.ts`) stamps required UUID `resumedByUserId` which must equal holder (auto-continue has none → carries nothing).
7. Conversation root = `root_message_id` (agent DM = whole thread; elsewhere = `rootMessageId` or trigger itself).
8. Lease is live (not ended, neither expiry passed) and agent matches.

Dispatch rechecks lease liveness via `assertExecutorCommandBindingCurrent`.

| `ExecutorLeaseRefusalReason` | Conditions |
| --- | --- |
| `actor_not_holder` | 2, 6 (other actor or presser) |
| `not_interactive` | 3 |
| `trigger_not_person` | 4 (incl. replayed trigger) |
| `batch_not_person` | 5 (batched msg not holder's or outside reply thread) |
| `lease_ended` | 8 (ended or expired; records lazy expiry) |
| `executor_unavailable` | Fresh resolution/binding refused or agent left room |

Refusals on a **live** lease (rechecked under executor lock) write audit `executor.run.carry_refused` (outcome `denied`; never fails run). Ended leases are not re-audited on later turns.

## 3. Ending & Coding-Session Closes

| Trigger | `ended_reason` | Location / note |
| --- | --- | --- |
| Holder or manager presses End | `person` | `endExecutorConversationLease`, `POST /api/v1/executors/executor-leases/:leaseId/end` (non-holder/unknown → `404 EXECUTOR_NOT_FOUND`) |
| Executor paused / drained / revoked | `executor_paused` / `executor_drained` / `executor_revoked` | `executor-lifecycle.ts` (resume never restores leases; drain closes live holders' sessions incl. active turns) |
| Re-pair / cancel / reject / code expiry | `executor_revoked` (actor `executor-pairing`) | `revokePairingExecutor` (`executor-code-proof.ts`); `POST /api/executor-pairing/start` notifies post-commit |
| Suite deny, `mcp.tools`/`mcp.call` deny, private roster removal | `access_revoked` | `executor-access-mutations.ts` |
| Descriptor review drops either `mcp.*` key | `descriptor_narrowed` | `reviewExecutorDescriptorInTransaction` (keeping both leaves lease live; next carry binds new revision) |
| Relaunch by same holder/agent/conversation | `replaced` | `createExecutorConversationLeaseInTransaction` (withdraws open `lease_ended` close, preserves fence/`person` closes) |
| Idle (2 h) or absolute (12 h) window passed | `expired` | Lazy at carry/dispatch + worker `executor-lease-expiry` sweep (`expireExecutorConversationLeases`, every **5 min**, actor `executor-lease-expiry`) |

`endExecutorConversationLeasesInTransaction` maps fence ends to `access_revoked`/`executor_paused`/`executor_revoked` (beating any incidental `expired` found in same sweep) and all other ends (incl. drain) to `lease_ended`. Applies only to private executor's pairing owner on machines offering the bridge ([host-coding-sessions.md](host-coding-sessions.md)).

## 4. Visibility & Realtime

- **Holder:** sees own live leases as toolbar chip **only** in the composer whose messages carry the lease (`wholeThread` → main composer beside **Run on a computer**; ordinary room → reply-thread composer only). Non-holders get empty list.
- **Managers:** Activity tab lists live leases with End (agent name/conversation label respect normal visibility).
- **Realtime:** `executor.lease.changed {leaseId, threadId}` sent strictly to holder's scope. Full routes/UI: [management.md](management.md).

## 5. Agent Reach Facts (`loadExecutorReachFacts`, `buildExecutorReachBlock` in `worker/src/run/execute/executor-reach-facts.ts`)

| Variant | Rule |
| --- | --- |
| **Bound** | Only if toolset actually contains `executor_mcp_tools` + `executor_mcp_call`. Names reviewed servers minus coding bridge. Adds lease expiry sentence only under live lease. If `coding_session_*` offered, names agent/folders + ≤5 open owner sessions from heartbeat (titles + machine label in sole DM only, stamping disclosure basis; id+status elsewhere). Terminal-only executors are bound (`terminal_session_start`, `terminal_session_read`, `terminal_session_write`, `coding_session_close`) and never get the offline sentence. |
| **Lease did not carry** | `"You have no machine tools this turn."` + refusal reason line (ended lease → ended; dropped carried pair → unavailable). |
| **Other bundle bound** | Lists preloaded `launchedExecutorOperationIds` (files/command/browser); says nothing about local apps. |
| **Granted, unbound** | Only if agent holds both keys `allowed` on ≥1 non-revoked executor: points to composer *Run on executor → Local apps on this machine*. |

Base prompt invariant: *"Report only what your tool calls returned. Never say you started, ran or finished something you did not."*

## 6. Audit & Verification

| Audit action | Resource | Key metadata |
| --- | --- | --- |
| `executor.lease.created` | Lease | agent, executor, launch run, launch bindings, root message, thread |
| `executor.run.carried` | New run | lease, predecessor run (continued/restarted, else newest bound, else launch), new run, binding ids, trigger msg, holder, agent |
| `executor.run.carry_refused` | New run (`denied`) | lease, reason, holder, `resumedByUserId`, trigger msg, agent, executor (no label) |
| `executor.lease.ended` | Lease | reason, actor, holder, agent, executor, thread |

- **Commands:** `executor-manage` (`executor-lease-{carry,ending,pairing}.test.ts`), API (`executor-conversation-lease-postgres`, `executor-lease-routes`, `executor-lease-resume-paths`), worker (`executor-reach-facts`, `prompt`, `test/db/executor-reach-facts`), admin (`test:e2e:executor-lease`).
