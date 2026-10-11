# Local inference: overhead outside the model, and capability workers

Status: contract for implementation (2026-10-11). The code wins over this
document; a deviation is reported, not silently applied.

## Outcome

A person talking to an agent pinned to a local model (Strata on Maxis today)
waits for the model, not for Nessie. A warm greeting spends at most three
seconds outside model execution end to end. A tool-heavy turn no longer has to
load whole connector schemas into the main agent's context: a hidden capability
worker holds them and returns only results.

## Measured baseline (production, 2026-10-11 19:49 UTC, run `1b70956f`)

The Maxis agent (Strata 0.1.40.3, Qwen3.8 Flash Next IQ3_S, 262144 context,
one slot) answered "say hello back in one short sentence". Times come from the
message rows, the worker's `run.timing` event and Strata's own `/metrics`
request log on Maxis, which records each request's start time, prefill and
decode milliseconds.

| From | To | Seconds | Where it is spent |
| --- | --- | --- | --- |
| message committed | run row created | 2.6 | `orchestrate.decide` queue claim (1 s sleep), Jev decision (cloud, 4 s cap), window load, run create |
| run created | run claimed | 1.2 | `run.execute` queue claim (1 s sleep; one job at a time per worker process) |
| run claimed | first request reaches Strata | 10.2 | run setup (~40 sequential awaits incl. a live UOA read), dispatch (two more UOA reads, attempt insert), executor poll tick (1 s), coordinator slot, inventory read, request |
| main call | | 17.8 | Strata: 12,216 prompt tokens, 9,391 reused, 17.5 s prefill (cold expert cache), 0.26 s decode of 24 tokens |
| main result | review request reaches Strata | 2.4 | frames + result POST, worker 250 ms poll, review attempt insert, executor poll tick, inventory read |
| review call | | 6.3 | Strata: 12,582 prompt tokens, **0 reused**, 5.2 s prefill, 1.1 s decode of 107 JSON tokens |
| review result | reply committed | 0.9 | ledger write, ticket spend, terminal transaction, publish |
| **total** | | **41.3** | outside model execution: **17.2 s** |

Two earlier greetings the same evening: 15.6 s and 16.8 s outside the model.
One run that day waited 26.5 s in the queue behind another run.

Model execution itself is mostly Nessie's doing too: every call carries about
12,000 prompt tokens, and the review call's prefix differs from the main
call's, so Strata's conversation cache never helps it.

### Sites

- `packages/runtime/src/queue.ts` `subscribe`: sleeps 1 s between empty claims,
  no Postgres notify; `runClaimedJob` is awaited, so a subscription runs one
  job at a time. Production runs one `nessie-worker`, so **one agent run
  executes at a time for the whole deployment.** Two hops per message
  (`orchestrate.decide`, then `run.execute`).
- `worker/src/run/orchestrate-one-on-one.ts`: Jev (cloud decision model) is
  asked before the run exists, 4 s cap.
- `worker/src/run/execute/run-job.ts`, `run-setup.ts`: ~40 sequential awaits;
  `resolveRunLiveEntitlements` is a UOA `/org/me` read (10 s timeout,
  `uoa-org-request.ts`), shared only with an identical read already in flight.
- `worker/src/run/execute/local-inference-dispatch.ts`: two UOA reads (shared
  pair), attempt insert, then a loop that opens a transaction, locks the run
  and attempt rows, reads frames and sleeps 250 ms until the receipt lands.
- `executor/src/daemon-server.ts`: a 1 s `setInterval` ticks the command poll
  and the local-inference poll. `local-inference-host.ts` `pollOnce`: journal,
  terminations, coordinator slot (file locks shared by the two executors on
  Maxis), signed `POST attempts/poll`, `GET /v1/models` before and after the
  generation, then the chat request. During generation a signed `control`
  POST every 250 ms, a frame POST every 150 ms, then the result POST.
- `api/src/services/local-inference-daemon-intake.ts`: every signed POST is a
  host lookup, an executor lookup, a transaction with an advisory lock and a
  sequence upsert, before the route's own transaction.
- `worker/src/run/follow-up-review.ts` through `run-loop-lifecycle.ts`: on the
  local lane `decide` is undefined (`run-inference.ts:140`, the transcript
  stays off the cloud), so the generative review always runs, with its own
  system prompt and a JSON digest the cache has never seen.
- `local-inference-dispatch.ts` `decodeReceipt` records `latencyMs: 0`, so
  `run.timing` reports `inferenceMs: 0` for local runs and cannot attribute.

## Targets

| Measure | Now | Target |
| --- | --- | --- |
| Outside-model time, warm greeting | 15–17 s | ≤ 3 s |
| Review call prefill | 5–6 s (uncached) | ≤ 1 s (prefix reused) |
| Concurrent runs per worker process | 1 | 4 (configurable) |
| Signed host requests per generation | ~10/s | frames only, plus one result |
| Prompt tokens, greeting | ~12,000 | measured per adapter, then trimmed (wave 2) |

## Decisions

### A. Stage timing is the first thing that ships

The worker records one `run.stages` `TaskEvent` per run beside `run.timing`,
wall-clock only, as millisecond offsets from the trigger message's `createdAt`:

```ts
type RunStageTiming = {
  version: 1
  triggerMessageAt: string // ISO
  decideClaimedMs?: number; decidedMs?: number; runCreatedMs?: number
  runClaimedMs: number; setupDoneMs: number
  attempts: Array<{ // one per model call, in order
    purpose: 'main' | 'utility' | 'reviewer' | 'follow_up_review' | 'worker'
    lane: 'local' | 'cloud' | 'subscription'
    dispatchedMs: number       // request persisted / sent
    leasedMs?: number          // local: host took it (attempt.leaseExpiresAt set)
    acceptedMs?: number        // local: attempt.acceptedAt
    firstFrameMs?: number
    resultMs: number
    promptTokensByAdapter?: Record<string, number> // estimate, see E
  }>
  deliveredMs: number
}
```

The decide-stage values travel on the run row the orchestrator creates
(`Run.decideClaimedAt`, `Run.decidedAt`, both nullable; migration). Local
attempts get `latencyMs = terminalAt − acceptedAt`, and the host reports its
own `generationMs` in the receipt (`LocalInferenceResultSchema`, optional) so
transport and model time are told apart. `inferenceMs` becomes true for local
runs.

Home: the Run details dialog gets a **Timing** section listing these rows in
plain words (queue, setup, each model call with lane and prompt size, delivery).
Doorway: the existing Run details entry on the message and on the agent
Activity page. `GET /api/ledger/runs/timing` returns the stage record too.

### B. Wake-ups replace polls; polls stay as slow fallbacks

One Postgres `LISTEN` connection per process, reusing the realtime transport's
reconnect discipline (`packages/runtime/src/realtime.ts`). Two channels:

```text
channel nessie_queue            payload: "<topic>"
channel nessie_local_inference  payload: {"attemptId":"<uuid>","hostId":"<uuid>",
                                          "resourceId":"<uuid>|null",
                                          "event":"queued"|"frame"|"result"|"cancelled"}
```

Notifies are issued inside the transaction that makes the fact durable, so a
listener never wakes before it can read the row (horizontal-scaling rule).

- **B1 Queue.** `enqueueQueueJob` notifies `nessie_queue` with the topic.
  `PgQueueProvider.subscribe` claims immediately on a notification for its
  topic, otherwise polls every 5 s (was 1 s). A subscription runs up to
  `concurrency` jobs at once (new option, default 1; `run.execute` and
  `orchestrate.decide` use `NESSIE_WORKER_RUN_CONCURRENCY`, default 4). Drain,
  abandon and lost-lock semantics apply per job exactly as today.
- **B2 Attempt to host: long-poll.** `POST /api/local-inference/daemon/attempts/poll`
  with no queued attempt holds the request up to 20 s (the executor client
  times out at 25 s), and answers at once when `nessie_local_inference`
  reports `queued` for this host **or for any host on the same
  `inferenceResourceId`** (the sibling executor's held poll returns idle so
  it releases the shared slot and the addressed host can poll). The executor's
  loop issues the next poll as soon as one returns instead of on the 1 s tick;
  the tick remains the recovery path when no poll is in flight. The poll
  request id, the coordinator token and all replay rules are unchanged; a
  held request keeps its token, and the hold is cut short when the server
  observes the host's heartbeat lease is about to expire.
- **B3 Host to worker.** The frame and result routes notify `frame` / `result`;
  the worker's dispatch waits on the listener for its attempt id and reads
  frames when woken, with a 2 s fallback read. The per-iteration run-row lock
  stays only on the read that follows a wake-up.
- **B4 Control.** The frame POST response carries the attempt state
  (`active | cancelled | expired | fenced`); the host polls `control` only
  when it has sent no frame for 2 s (interval 2 s, was 250 ms). The run's
  cancel path notifies `cancelled` so a held poll or a waiting worker ends at
  once.

Not chosen now: a persistent executor WebSocket with in-memory relay. It
removes the per-frame row writes too, but needs cross-replica routing of an
open socket and a second durability story for frames; B1–B4 remove the same
waits with the durable model intact. Revisit only if the measured overhead
after B stays above target.

### C. The completion review reuses the main call's prefix

On the local lane the review is a continuation of the exact message list the
main call sent (same system prompt, same conversation, same tool descriptors),
followed by one user turn carrying the review task and the delivery facts, with
`response_format: json_object` and thinking off. Strata's conversation cache
then reuses the whole prefix and the review costs a short prefill plus about a
hundred decoded tokens. The decision schema, retry on malformed output, the
`follow_up_review` ledger purpose and the Jev-first rule on cloud lanes are
unchanged. `reviewFollowUp` takes the lane and the main call's messages from
`run-loop-lifecycle.ts`; nothing else learns about the lane.

### D. Setup critical path

Independent setup reads run together: live entitlements, recall, the MCP
toolset, the executor toolset and reach facts, the conversation load. Order
of effects is unchanged; only awaits that read are joined with `Promise.all`.
The three UOA reads per model call (setup, binding, recipient) stay as the
standard requires; A shows what they cost, and whether a per-run freshness
window is worth asking Ondrej for is decided on that number, not before.

### E. Prompt size is measured, then trimmed

Every provider-input component already carries a source adapter
(`provenanced-provider-input.ts`). The dispatch estimates tokens per adapter
(`length / 4`, the catalog's own estimator) and records them in the stage
event. Trimming the directory, documents and window is wave 2, from data.

### F. Capability workers (hidden tool-group sub-agents)

A capability worker is a disposable inline worker, like `delegate`, that holds
the **full schemas of one tool group** and returns only its result. The main
agent never loads a group's schemas.

- **Door for the model.** One builtin operation, `capability_use`, always
  active beside `tool_catalog`:

  ```json
  { "capabilityId": "connected-apps", "groupId": "<instance id>",
    "task": "Find the three most recent invoices for Acme and their totals",
    "context": "optional facts the worker needs, in plain words" }
  ```

  `tool_catalog`'s gateway text and the capability guide point large groups at
  it; `load` of single operations stays for small, repeated calls.
- **Execution.** `runCapabilityWorker` is `runDelegate` with: a catalog built
  from that group's operations only, `restore`d to all of them under the
  worker's own budget (`CAPABILITY_WORKER_SCHEMA_BUDGET` 96 KB / 24k tokens,
  refused with a plain message when a group exceeds it); a system prompt made
  of the capability brief, the group brief, the group's guides and the
  sub-agent rules; the parent's `inference.runWorker` (same lane, model,
  effort, local pin); the same `authorizeSubAgentTool`, denied-tool set,
  approval and card behaviour as `delegate`; no nested workers.
- **Kept alive within the run.** The worker's transcript is keyed by
  `(runId, capabilityId, groupId)` in the isolated worker context. A second
  `capability_use` for the same group appends a new user turn to that
  transcript instead of starting over, so Strata reuses the prefix and the
  worker keeps what it learned. The main context receives only results.
- **Visible exactly as much as `delegate`.** Thought-log steps name the
  capability label ("Working in HubSpot (team UnlikeOtherAI)"); no roster
  entry, no Sub-agents node, no settings. Budget: `DELEGATE_BUDGET` per call;
  all spend reserves from the root allowance as today.
- **Standards touched.** `generic-workers.md` (new adapter row),
  `personal-assistant-tools.md` (catalog guide), `tool-categories.md` (the
  builtin's category: `discovery`).

## Waves and ownership

Agents work in this worktree on exclusive paths, with no git commands. Builds,
typechecks and suites run on Minis.

Wave 1, in parallel:

| Agent | Owns | Paths |
| --- | --- | --- |
| timing | A, E (instrumentation only) | `worker/src/run/execute/run-timing.ts`, `run-job.ts`, `run-outcome.ts` (hook only), `worker/src/run/orchestrate-dispatch.ts` (decide stamps), `api/prisma/schema.prisma` + migration (Run decide columns), `packages/schemas/src/local-agent-inference.ts` (`generationMs`), `executor/src/local-inference-generation*.ts` (report it), `api/src/routes/ledger.ts`, `api/src/services/run-timing*.ts`, admin Run details dialog, `docs/standards/tech-and-run-budgets.md` |
| queue | B1 worker side of B3 | `packages/runtime/src/queue.ts`, `queue-contract.ts`, `packages/db/src/queue.ts`, a new `packages/runtime/src/pg-listener.ts`, `worker/src/worker-subscriptions-core.ts`, `worker/src/index.ts`, `worker/src/run/execute/local-inference-dispatch.ts` (wait loop only), `docs/standards/horizontal-scaling/` |
| transport | B2, B4, API side of B3, cancel notify | `api/src/routes/local-inference-attempt-routes.ts`, `api/src/services/local-inference-attempt-*.ts`, `api/src/routes/runs.ts` (cancel notify), `executor/src/local-inference-host.ts`, `local-inference-api.ts`, `local-inference-poll-pump.ts`, `local-inference-supervisor.ts`, `daemon-server.ts`, `docs/standards/local-ollama-agents.md`, `docs/plans/2026-10-09-executor-openai-endpoints.md` |
| review | C, D | `worker/src/run/follow-up-review.ts`, `worker/src/run/execute/run-loop-lifecycle.ts`, `run-inference.ts` (expose lane + last main messages), `run-setup.ts` (D), `docs/standards/local-ollama-agents.md` (one paragraph; coordinate wording with transport) |
| workers | F | `worker/src/run/capability-worker.ts` (new), `delegate.ts`, `execute/inline-workers.ts`, `tool-catalog-adapter.ts`, `packages/runtime/src/tool-catalog.ts` (budget parameter only), `packages/runtime/src/builtin-tools.ts` (definition), `packages/schemas` tool categories if needed, `worker/src/run/execute/prompt.ts` (guide sentence), `docs/standards/generic-workers.md`, `docs/standards/personal-assistant-tools.md` |

Wave 2, after wave 1 lands and a production greeting is re-measured: prompt
trimming from the per-adapter numbers; the UOA freshness question; the
WebSocket relay only if still needed.

## Verification

- Focused tests in each owned package through Turbo on Minis with
  `DATABASE_URL` exported; a red-then-green proof for each behavioural change
  (the wake-up claims before the fallback poll fires; the held poll returns
  on a sibling host's attempt; the review's first message list equals the
  main call's; a second `capability_use` continues the same transcript).
- Product path on the Minis local stack with the worktree's executor and the
  Strata endpoint forwarded from Maxis, exactly as the 2026-10-11 reliability
  pass did: one greeting and one tool turn, with the new stage table before and
  after.
- Production, after deploy: send one greeting to the Maxis agent, read the
  stage event from `GET /api/ledger/runs/timing`, and Strata's `/metrics` on
  Maxis for the model's own numbers. The target table above is the acceptance.
