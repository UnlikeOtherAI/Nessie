# Stack, advisory effort targets and run lifecycle

Authoritative standard, moved verbatim out of
the former `CLAUDE.md` so it is read when the work touches this area
rather than loaded into every session. `CLAUDE.md` carries the one-line
summary and points here; **this file is the rule**.

Designed specialist jobs and their temporary branches share one root accounting state,
durable inference metering and cancellation. Their advisory targets, automatic return
and authority follow [specialist teams](specialist-teams.md).
Utility purpose and completion-review format diagnostics are attached in the
inference factory before eager usage persistence. The first ledger row is
immutable under the invocation's idempotency key; terminal writes cannot add
labels afterward.

UOA credit caps use the product's immutable admission metadata. The
`run.execute` queue insert captures `Run.createdAt`, the original UOA subject,
and the selected native project/team in `RunBillingOrigin`, in the admission
transaction. The shared `ai.invoke` signer reads that row and the captured
delegation root: `run_started_at`/`run_owner_sub` describe the physical run,
and `budget_run_id`/`budget_run_started_at`/`budget_run_owner_sub` describe its
root budget. Checkpoint continuations, continuation chains and restarts retain
that captured root budget; they cannot reset spending by creating a new run.
Queue retention and a changed session cannot replace this proof.
Historical or system work without a captured owner has no invented run origin;
UOA must hold an enforced run cap until the evidence is complete. These are
stable UOA references and product run metadata, not a second identity store.
When a billing manager or the immutable physical owner writes a run cap, the
billing relay verifies the selected team's captured physical and original root
origins, registers the physical birth/owner tuple and the root tuple when its
owner matches, then writes the policy against the physical run. Another
owner's original root and its existing ceiling remain unchanged. Missing root
proof prevents the policy write. Paid dispatch independently registers the
same provable tuples under the original run owner before issuing Ledger
headers. A cap selected at launch
uses a `budget_held` execution row and an atomic preparation job. The worker
registers the immutable physical scope and any same-owner root, then requires UOA policy
readback before changing the execution row to pending. The held row has no
scheduling deadline or time-based release. Its original owner, or a current
billing manager for that team, can inspect and reauthorise failed preparation
without changing the original run owner or cap.

An agent may set `defaultRunCreditCap`, an exact decimal credit ceiling for
each newly admitted run. Every `run.execute` producer goes through the same
queue insertion: admission reads the stored default, chooses the smaller of it
and an explicit launch cap in integer microcredits, and freezes that choice in
the held execution job and its preparation job. A later edit cannot relax an
already admitted run. Manual, scheduled, delegated and other background runs
all use this path; absent a provable original human authorizer, a finite cap
remains held rather than being installed under a service or ambient actor.
Nessie forms do not offer per-run or agent-default credit cap inputs: chat
composers, new conversations, computer-run launchers and agent settings omit
them. New form submissions send no credit budget intent and agent edits leave
any stored default untouched. API/tool credit settings and UOA enforcement
remain available; an older unresolved message keeps its original frozen intent
when retried. The worker's historical `Agent.runLimits` JSON supplies advisory effort targets;
it never blocks chat or tools and is never converted to customer credits.
Outcome-job approval cards and customer detail APIs expose team, action and
delivery decisions without the planner's private token ceilings, USD estimates
or provider price sources. Those estimates remain internal planning evidence;
actual customer spend and limits come from UOA credits and credit budgets.

Ledger may refuse a model request before provider dispatch when it has no
eligible upstream-key candidate. Its HTTP 503 carries the fixed
`error.code: ledger_upstream_key_unavailable`; the connector preserves that as
`providerCode`, and the worker fails the run without a futile provider retry.
The member notice directs a service administrator to the configured provider
connection. This code does not establish why the key is unavailable and never
means the person's UOA credits are exhausted. A provider's own untyped 503
keeps the ordinary bounded transient retry.
Run the focused connector and worker regression with `DATABASE_URL` exported:
`pnpm exec turbo run test:provider-admission --filter=@nessie/runtime
--filter=@nessie/worker --concurrency=1`.

- Node/TypeScript (strict mode), Fastify, Prisma + PostgreSQL
- Multi-tenancy: Organisation → Team → Project → Channel ([team-model.md](team-model.md)) with `organization_id` scoping on all child tables
- RBAC policy engine with deny-overrides; OIDC SSO with PKCE
- **Chat and tool effort targets are advisory.** This supersedes the hard-stop
  design in the historical [run-budget plan](../plans/2026-08-05-run-budgets-context-and-research-routing.md).
  `Agent.runLimits`, deployment backstop fields, captured Goal/root limits and
  helper targets can trigger one efficiency suggestion in the prompt. Tokens,
  cost estimates, iterations, tool counts and elapsed time never refuse a
  provider/tool invocation, shrink its output, suspend its owner or skip completion
  review. This applies to existing finite roots as well as new ones.
  - `Agent.effort` controls provider reasoning only; see [inference reasoning](inference-reasoning.md).
  - Usage, reservations, immutable root identity and replay settlement remain
    durable across continuation, helpers and crash recovery. Unknown execution
    outcomes require reconciliation; authority, pause and cancellation still
    prevent dispatch. Provider context capacity and required protocol output fields
    describe an actual model request, rather than a cumulative effort target.
  - Terminal input repeats are counted per session until a different input is
    sent to that session. Enter after a new command must remain usable through
    the entire run. Reading the screen or using another session does not reset
    repeated identical input; counts survive checkpoint resume. Ordinary tools
    retain their cumulative repeat guard.
  - Main conversational turns do not set an application output-token cap.
    The common system prompt asks for complete, proportionate communication;
    real model context capacity and UOA-owned credit admission remain independent.
    Shared utility and task-worker inference also omit the former blanket 2,048
    output cap. Purpose-specific extraction limits remain explicit at their
    callers. Metering includes utility calls; exceeding an effort target never stops the next call.
    A protocol which requires an output field may use only its provider
    catalogue's advertised maximum. Kimi's Messages lane discovers `/v1/models`
    and uses `max_output_tokens`, or its advertised `context_length` when Kimi
    exposes no separate output maximum.
    Hosted calls read the exact service/model's `max_output_tokens` from the
    authenticated Ledger catalogue before reserving root inference liability.
    The per-call metadata is carried through main, utility and pinned worker
    dispatch; transport checks the same model identity and cannot increase the
    reserved output. Direct/personal lanes use their own connector metadata.
    A missing hosted completion field remains unknown, never borrowed from its
    context-window size. Native Kimi discovery retains the protocol contract above;
    its required output field still fails closed without metadata.

  - Normal text-only completion is checked by a metered utility-model
    `{needsFollowUp, reason}` decision. A true decision continues the same run
    until the requested work finishes or encounters a concrete blocker, without
    changing its permissions or replaying completed tools. The correction count
    is checkpointed for accounting, never as a stop gate. Existing cancellation,
    approval and provider-recovery stops take precedence. A malformed
    decision gets one strict protocol repair, metered against the same accounting root; it never counts as evidence that the work is done. The inference
    service forwards the caller's abort signal to both streamed and nonstreamed
    provider requests so timeout and cancellation reach the transport. See
    [agent voice](agent-voice.md) for the completion contract.
  - The cache-read weight resolves once per run from the price the ledger
    estimates the run's model at (`findActivePricingProfile`, `@nessie/runtime`:
    an owner's own price over the model service's published one;
    `cacheReadPerMillion / inputPerMillion`, clamped to [0,1]), else
    `NESSIE_CACHE_READ_WEIGHT` (0.25).
  - **A run opens with what the run before it opened with.** `buildModelPrompt`
    puts the stable anchor first, then the conversation, then everything that
    is this run's alone — recalled memory, checkpoint notes, the clock, machine
    reach, the reply plan — then the delivery fact and the request. The trailing
    clock preserves the exact run-preparation instant: rounding it down to the
    hour made short relative schedules resolve into the past. It is labeled as
    preparation time and remains outside the stable anchor and its cache key. Nothing
    that changes per run may sit in front of the conversation: recalled memory
    did, and no conversation ever matched a provider's prompt cache. The
    conversation itself is the newest 20 to 39 messages
    (`conversationWindowSize`, `worker/src/run/execute/conversation-window.ts`):
    its first message moves 20 at a time, so between moves a run's
    conversation is the previous run's plus what was said since. What falls
    out of the window is reached with `message_history` or `history_lookup`,
    not summarised: a summary is derived text and would have to carry the
    basis of every message behind it. The Anthropic-style connector marks the
    end of that conversation as a cache breakpoint, beside the anchor and the
    final message; prefix-caching providers need nothing. A provider's cache
    lasts minutes, so this pays in a live conversation and in a run's own
    calls, never in a once-a-day schedule. Only the verified instance operator
    may inspect cache-read telemetry; customer Usage and limits shows credits.
  - Non-interactive continuations retain their original root, authority and
    usage. `delegate` and `history_lookup` inherit cancellation and share that
    root; their former iteration, token, call and duration ceilings are prompt
    suggestions. Neither a cumulative helper count nor the effort reminder
    refuses new authorized helpers. Task-worker model inheritance follows
    [generic workers](generic-workers.md).
  - Tool results (builtin, MCP, `delegate`) are truncated **middle-out** at the
    single loop chokepoint (head ~70% / tail ~30%, idempotent). Per-tool caps:
    4,000 chars for `web_search`/`web_fetch`/`document_read`, 12,000 for raw
    `http_fetch` bodies, 32,000 as the ceiling (`worker/src/run/tool-util.ts`).
    A local program's answer through `executor_mcp_call` is shaped before that
    chokepoint and capped at 12,000 chars with a "narrower result" hint, its
    images and links reduced to placeholders
    (`worker/src/run/executor-result-presentation.ts`,
    [executor-local-mcp.md](executor-local-mcp.md)); the images it kept are
    shown in one turn after the batch, within the prompt's 6-image budget
    ([file-storage.md](file-storage.md)).
  - **Tool timeouts are per tool.** `executeToolBatch` asks
    `toolTimeoutMsFor(toolName)`: an executor tool gets its command TTL plus
    `EXECUTOR_TOOL_TIMEOUT_MARGIN_MS` (10 s), ordinary tools have no blanket application timer. Explicit executor command
    TTLs and provider/network timeouts remain transport contracts. An executor timeout raises the
    same fatal `ExecutorUnknownOutcomeError` as an expired TTL — the run is
    requeued and its replay reports an unknown outcome — never a retriable
    "timed out", because the command may still complete on the machine and a
    retry would repeat its side effect. Local-program inspection through
    `tool_catalog` can span several commands: the worker answers it with a
    catalog walk of up to
    `EXECUTOR_MCP_CATALOG_MAX_PAGES` (16) `mcp.tools` pages in sequence, each
    its own command on its own TTL and each waiting its own turn in the
    machine's lane, so its timeout is sixteen commands' worth; one command's
    worth fired before a second page's TTL did. The toolset chooses each
    command's ToolCall id before creating it, so the backstop's unknown outcome
    names that row and the batch ends it instead of opening a second one; a
    walk that throws also ends its first page's row, which its answer would
    have ended. `coding_session_wait` is the other: a worker-side wait of
    `session_status` reads every 5 s for up to 10 minutes
    (`CODING_WAIT_WINDOW_MS`, `worker/src/run/coding-session-wait.ts`), whose
    timeout is `CODING_WAIT_TOOL_TIMEOUT_MS` (10.5 min). Each read's command
    expires no later than the wait's own deadline, that timeout less the
    margin, so the backstop never fires on a wait that was only sleeping; a
    read whose own TTL runs out is an unknown outcome like any command, and a
    late read whose expiry the deadline shortened just ends the wait with what
    it has. Nothing is outstanding on the machine's lane between reads. The
    An advisory run-duration target never shortens that wait or refuses a later
    wait. Each completed observation still shares the run's normal context and
    durable accounting; the model receives proportional-effort guidance.

    **Ticket work** has no additional cumulative chat/tool ceiling. Its wait
    reads for at most a minute: the agent starts or
    steers the coding agent and ends its turn, and the turn's end wakes it
    (T5). Around the runs sit the ticket's and the policy's own limits —
    `wakesPerTicket` and `startsPerDay` on the trigger, `ticketHours`,
    `ticketUsd` and `dailyUsd` on the policy (the hours are the record's
    clock, which runs only while the work is active and owes nobody an
    answer), a turn bounded by the machine's signed per-turn `maxBudgetUsd` —
    enforced by the platform at every wake, by the binder, in the heartbeat
    intake and by `ticket-work.sweep`. The coding cost counted against
    `ticketUsd` and `dailyUsd` is what the machine itself reports for each of
    the ticket's sessions on every heartbeat, whether or not a run reads the
    session, and what any coding answer carries (a send, a status read, a
    review); each is counted once. The day's spend stops only running work:
    work that did not spend it is queued until the UTC day turns
    ([ticket-work-machine-access.md](ticket-work-machine-access.md) →
    "Server-side closes, limits and spend").
  - **Executor calls in one batch run in call order**, one after another; the
    batch's other tools still run in parallel beside them. A fatal executor
    call stops the ones queued behind it from dispatching (nothing claimed
    them, so the replay dispatches them). The worker holds
    `EXECUTOR_COMMAND_SUBSCRIPTION_CONCURRENCY` (4) `executor.command` jobs at
    once, so one machine's long call cannot delay another machine's command.
  - **Circuit breaker.** Three consecutive failures of one key disable it for
    the run (the counts ride the crash checkpoint). The key is the tool name,
    except internal executor transports, which retain their source-specific
    keys (`circuitBreakerKey`). A selected local-program operation has its
    own exposed name and key, so one program's flaky tool never disables
    the others behind the transport. The breaker and
    the loop detector count a call under the offered name, with a provider's
    `default.` / `functions.` prefix dropped (`normalizeToolName`), so a
    prefixed call is keyed and ruled like the bare one. A
    result marked `correctable` — a failure the model fixes by changing its
    call: `EXECUTOR_COMMAND_ARGUMENTS_INVALID`, `EXECUTOR_MCP_RESULT_TOO_LARGE`,
    `EXECUTOR_MCP_CURSOR_INVALID`, an executor tool name the run does not
    offer, or an MCP server refusing an unknown tool or arguments that fail its
    input schema, and the coding-sessions bridge's own refusals of a session
    or an argument (`coding_session_not_found`, `…_closed`, `…_failed`,
    `…_quota_exceeded`, `…_invalid_arguments`, a root or path it does not
    know) — goes back to the model and neither counts nor clears a
    count; replays keep the flag.
  - **Loop detection** (`worker/src/run/tool-loop-detection.ts`) is decided
    before dispatch. The third identical name+arguments call anywhere in the
    run is refused and the model told to stop and answer. Observation tools
    (`OBSERVATION_TOOL_NAMES`, including `browser_observe`,
    `coding_session_list`, `coding_session_review`, `coding_session_wait`) are exempt from
    that rule: only consecutive identical calls count, any other call resets
    the streak, and the fourth in a row is refused with "The result has not
    changed. Wait with a different call, or tell the person where things
    stand and end your turn." — for the two coding ones, with "The coding
    session's answer has not changed. If it is working, call
    coding_session_wait; if it is waiting for you, send it feedback or close
    it; otherwise tell the person where things stand and end your turn." A
    browser observation after navigation or a field change is therefore allowed
    even after earlier observations in the run; repeated actions still keep
    their cumulative guard. A wait (`WATCH_TOOL_NAMES`) reports after it ran whether the session moved
    and why it stopped (`AgenticToolResult.watch`: `progressed`, and a state
    of `watching`, `needs_model` or `end_turn`), and is judged by that:
    - **Watching** — the session was still working, or the machine did not
      answer in time. Waiting again is the tool working, so it is never
      refused; its streak counts only the waits that saw nothing move, and
      the third such wait in a row gets "The coding agent is still working;
      that is normal. Wait again, or tell the person where things stand and
      end your turn." after the batch instead of a refusal. The streak is
      the session's, like the refusal below: a wait written differently on
      the same session continues it.
    - **Needs the model** — the turn ended, or the session was interrupted,
      failed or closed. (A turn that ended with background tasks still
      running counts as watching: a task finishing starts a turn of its
      own.) The wait's own answer says what to do, and a second
      wait would return the same answer at once, so another wait on that
      session is refused ("Not run: your last wait on this session already
      returned because it needs you…") until a call that is not an
      observation — a send, an interrupt, a close, a start, or anything else
      that can change what the wait would see — ends it. The refusal is keyed
      by the session the wait names, not by its arguments' text, so an extra
      key or a double-encoded object does not get round it.
    - **End the turn** — the person wrote in the conversation or stopped the
      run, or an explicit transport deadline ended the observation. Every later wait in
      the run would stop for the same reason, so every one of them is refused
      with "Stop waiting and end your turn now with one line saying where the
      coding session stands…".

    Counts are checkpointed under `#repeat:` / `#observe:` keys, and the two
    wait markers under `#settled:` / `#ended:`; unprefixed counts from an
    earlier deploy are dropped on resume, and a wait's key written by its
    whole arguments object comes back under the session it names.
  - A provider `finish_reason: length` gets one bounded recovery. Partial prose
    uses a no-tools finalisation from completed evidence. Empty reasoning-only
    output retains tools to finish the already authorized work; a truncated tool
    frame is never dispatched and gets one tool-enabled regeneration under the
    same identity and effect ledger. Crash state carries the mode. Repeated length
    is `provider_output_limit`, never `token_limit`; empty recovery remains
    `empty_provider_response`. An empty success also retains tools for one
    bounded recovery, even after earlier tool calls: no visible answer is not
    evidence that the work is complete. A recovered text answer still passes
    the structured completion review; repeated empty responses fail visibly.
  - **Jev gates.** The structured completion review (`reviewFollowUp`,
    `worker/src/run/follow-up-review.ts`) sends conversation and work evidence
    to the utility model after every text answer, excluding known persona and
    prompt configuration (see [agent voice](agent-voice.md)). Jev is asked first, over a bounded
    digest (`completionDigest`, `packages/runtime/src/run-decisions.ts`):
    the latest request — the newest turn the person wrote, told apart by its
    provenance (`conversation` or `direct_prompt`), never a tool's pictures
    or a loop instruction, which are `user` turns too; with none left, as in
    a compacted or crash-resumed transcript, the full review runs — up to
    four turns before it, this turn's tool calls
    with excerpted results — the oldest dropped first to stay under 18 KB,
    with the number dropped said — and the proposed answer; never the system
    prompt or the agent's documents. At 0.9 or more on `complete`
    (`COMPLETION_MINIMUM_PROBABILITY`) the review is skipped. Jev never sends
    a run back to work: `unfinished`, doubt, a timeout (4 s) or a failure
    asks the generative review, whose written reason is what a continuing
    turn is told. The same evaluator answers a rolling watch's disposition
    first ([rolling-watch-status.md](rolling-watch-status.md)). The evaluator
    (`RunInference.decide`) is the installation's Ledger route attributed to
    the run; a run on a personal subscription or a local model has none, so
    its evidence stays in its own lane and it keeps the generative judges.
    On a local model the completion review is not a digest at all: it
    continues the main call's exact provider input, persona included, with
    the answer and one review turn appended, so the host reuses the prefix it
    already processed ([local-ollama-agents.md](local-ollama-agents.md)).
    Jev's usage is recorded in the installation's usage ledger, not in the
    run's invocation totals (about $0.00003 a call). The security judges —
    tool auto-review, the send boundary and disclosure sharing — stay
    generative: a confident classifier mistake there is a disclosure, not a
    wasted call.
    Prompt assembly and the loop share secret redaction that preserves the original source adapter. Object
    spread alone drops its non-enumerable marker and relabels every turn as
    redaction, making Jev unable to find the request and forcing the slower
    generative path. Preservation never gives an uncovered turn authority.
  - **Memory capture's extraction gate.** Every captured thought — each person's
    message, a run's consolidated memories, a remembered note — paid for two
    generative JSON extractions: metadata (people, topics, kind, action items,
    dates) and decision reasoning. Where the deployment reaches Ledger,
    `captureThought` (`packages/memory/src/capture.ts`) first asks Jev
    (`gateExtraction`, `packages/memory/src/extraction-gate.ts`), beside the
    embedding, over the same first 4,000 characters: is there anything worth
    indexing, what kind of note it is, and does it explain a decision. A sure
    "nothing to index" (0.8, `EXTRACTION_GATE_MINIMUM_PROBABILITY`) stores
    empty metadata of Jev's kind (a note when unsure) without generating it; a
    sure "no reasoning" skips the reasoning extraction. Anything unsure, and any
    failure, extracts exactly as before. The API's and the worker's capture
    configs carry the same Ledger decision client as the orchestrator.
    A finished run's memory consolidation is gated the same way: its
    candidate extraction, a generative call over the run's conversation
    after every completed run, is skipped when Jev is sure (0.9,
    `CONSOLIDATION_GATE_MINIMUM_PROBABILITY`) the conversation holds nothing
    durable (`gateCandidateExtraction`, wired in
    `worker/src/run/memory-consolidation.ts`). Only a conversation Jev can
    read whole, under 18 KB as the extraction sees it, is judged; a longer
    one, doubt or a failure extracts as before.

  - Every run uses an execution-scoped `tool_catalog` snapshot. Bounded
    capability briefs are always visible; list/open returns paginated guides,
    and load/release changes which exact schemas are included. The snapshot
    carries stable operation IDs, a descriptor revision, UTF-8 schema bytes
    and the token estimate. Context admission and the provider request use
    that same snapshot at each inference boundary, including after compaction
    and crash resume. Availability and grants are rechecked on restore;
    selection never creates authorization. A giant schema returns narrowing
    choices instead of truncated JSON. Earlier tool results remain subject to
    ordinary result caps and history compaction.
  - Every run records a wall-clock-only stage breakdown at its terminal state
    (completion, classified stops **and** a crash the failure path
    terminalized) as a `run.timing` `TaskEvent` — `{ outcome, runId,
    queueWaitMs, totalMs, inferenceMs, inferenceCount, toolMs, toolCount }`,
    no cost data (`run-timing.ts`), written after the status flip so it can
    never fail a finished run. A local call's inference time is its attempt's
    `acceptedAt → terminalAt`, the time the host held it, because its receipt
    carries no latency.
  - Beside it, `run.stages` (`run-timing-stages.ts`, `RunStageTiming`
    version 1) records each boundary as a millisecond offset from the trigger
    message's `createdAt`: the decide job's claim and decision
    (`Run.decideClaimedAt` / `Run.decidedAt`, written by the orchestrator's run
    create and null for runs made any other way), run creation, claim, end of
    setup, every model call in dispatch order, and delivery. A call's
    `purpose` is the label its invocation already carries for the ledger
    (`utilityPurpose`, `taskWorker`, else `main`). A local call is timed from
    its attempt row, matched on `invocationId` — dispatched (row created),
    leased and first frame (once the transport writes those instants on the
    row), accepted, result (`terminalAt`), and the host's own `generationMs`
    from the receipt; a local call that never returned is listed without a
    purpose, which lives only in the sealed request timing never opens. A cloud
    or subscription call has only its latency, so its result is when the run
    recorded it in its invocation sink and its dispatch that minus the latency;
    a call a resumed run carried over from an earlier execution has no such
    instant and is left out. Main calls carry `promptTokensByAdapter`, the
    prompt estimated per provider-input source adapter (`length / 4`, tool
    descriptors under `tool_schemas`). `GET /api/ledger/runs/timing`
    (super-admin, `?runId=` for one run) returns each row with its `stages`,
    and the Run details dialogs — the thought process opened from a reply, and
    a specialist assignment's Run details — show it as a **Timing** section to
    a platform operator only.

- **Local scoped spending targets are advisory.** `evaluateBudget`, `checkBudget`
  and `admitRunToBudget` share one observational policy. Historical `enforce` and
  `degrade` modes continue to select the configured scope and produce usage alerts,
  but they cannot block humans, automations or API tools, reserve a scope ceiling,
  or replace the selected model. Actual usage remains ledger-backed.
  Storage admission is separate: `withStorageAdmission` checks physical byte
  quotas atomically with storage usage writes, including upload and preview
  backfill. UOA remains the authority for purchased credits and its explicit policies.
- **Which budget governs a run, and where an owner reads it** (local ops only,
  never UOA credits). A run's budget is its project's, then its team's, then its
  organisation's (`budgetScopeCandidates`, `packages/runtime/src/budget.ts`) —
  the one hierarchy, most specific first. The resolver used to try the team
  first, the inverted `Team.projectId` foreign key's order, while the admin's
  copy described a third. A scope set to Inherit (`off`) falls through to the
  one above; Unlimited stops the walk. These are private technical controls:
  `/api/ledger/budget*` and `GET /api/ledger/usage` require a verified instance
  super-admin, including direct API access. Customer Usage and limits
  (`/admin/usage`) instead edits UOA-enforced credit budgets; local stored-byte
  quotas have a separate control. The private telemetry breakdowns are in
  Advanced › Telemetry and private model estimates in Advanced › Model pricing.
- **Budget threshold alerts + failed-run attribution** (local ops only, never
  UOA credits). The gate no longer only observes usage passively: `evaluateBudget`
  (`packages/runtime/src/budget.ts`) returns the byte-identical verdict PLUS an
  alert snapshot, and `applyBudgetGate` fires **at most once per budget scope per
  period** when cumulative spend first crosses `Budget.warnThresholdPercent`
  ('threshold'). Historical blocked markers remain readable. Alert failures
  never change the advisory allow decision.
  Durable crash-safe dedupe = a `budget_alerts` marker row unique on
  `(scopeType, scopeId, periodStart, kind)`; each alert emits a
  `budget.threshold_alert` `TaskEvent` and enqueues `budget.alert-dispatch`.
  The dispatch writes one `budget_alert` `UserAlert` per active organisation
  owner first — pointing at the marker (`user_alerts.budget_alert_id`) and keyed
  `budget-alert:<scopeType>:<scopeId>:<periodStart>:<kind>` like the enqueue,
  so a redelivery writes nothing twice — then pushes through the shared pipeline
  (`worker/src/control/push-delivery-core.ts`), respecting preferences and
  deep-linking `/admin/usage`. A push preference silences the push, never the
  bell row, so an owner with no registered device still hears. That preference
  (Your settings › Notifications › Budget alerts, `pushBudgetAlerts`) is shown
  only to an owner, the only person the alert goes to. The row surfaces
  while its recipient is still an owner (`visibleUserAlertWhere`) and reads the
  budget's kind, percentage, period and its scope's current name. A job enqueued
  by a replica of the previous build carries no `periodStart` and pushes only.
  The push calls its dollar figure an estimate. Every terminal run persists its inference spend —
  the generic failure/crash path too, via a caller-owned invocation accumulator
  threaded through `runAgenticLoop`, so a failed run's tokens stay attributable
  (idempotent on `inferenceInvocationId`). Owners read spend by run outcome at
  `GET /api/ledger/tokens/by-outcome`.
- **Retained evidence directories.** The single `context_view` reader resolves
  predecessor originals through persisted continuation edges and current source
  authority. An inline worker's outer receipt must originate in that authorized
  chain; its recorded physical run and `inline:<tool-call hash>` key must match
  the immutable outer archive. A technical-root peer is never a predecessor.
  All three directory routes (inherited, returned worker and inline) read at most
  sixteen rows, revalidate each row and any supplied cursor, and disclose only
  that page's `refs`, `count` and `countScope: "page"`. A full page's `nextCursor`
  permits a bounded next-page probe which may be empty. There is no archive total,
  unvalidated lookahead or assertion that more readable evidence exists.
  Ordinary message-version reads also require the source's current channel to
  remain inside the selected team, even when unchanged bytes have no disclosure
  basis. Explicitly shared room posts retain their separate live grant check.
  The focused regression route is `DATABASE_URL=… pnpm exec turbo run
  test:context-evidence --filter=@nessie/worker`.
- **Three kinds of checkpoint, one row per run.** All three live on
  `run_checkpoints`, which is unique on `run_id`; they never collide because
  they occupy different columns.
  - **Historical budget stop** and **pause** (`run-stop.ts`, a pause's reason is `paused`)
    and **suspension** (`run-suspend.ts`, reason `approval_required` /
    `card_response`, with `wound_down` retained for historical records) all write the
    model-authored `note` + `sources`: an affordance a *person* acts on, resumed
    by a NEW run through `POST /api/runs/:id/continue` or the worker's
    auto-continuation. Untrusted narrative, re-injected under an explicit
    untrusted framing. New effort reminders never write a stopped-work handover
    or Continue affordance, and they keep accepting in-run steering messages.
  - **Who resumes one** (`loadRunCheckpointForRun`). A continuation claimed
    for it — the Continue press, an approval or card resume, the worker's
    auto-continuation, each after its own gate — or a person's own reply in
    the conversation it stopped in: the same agent and Personal Assistant
    principal, the same thread and reply root, and a checkpoint that person
    may read, checked before the one-shot claim with the predicate run setup
    admits it by. Every other run leaves it alone — a schedule, an event
    trigger, a channel policy, a wake, another agent, a member who may not
    read it. It used to go to the next run in the thread, whatever that was:
    a schedule answered from a person's working notes and was stamped with
    their sources, and a member who could not read them consumed them and
    dropped them (`worker/test/db/checkpoint-resume-scope.test.ts`).
  - **A continuation waits for a busy thread.** An auto-continuation that
    finds its (agent, thread) slot taken queues itself again
    (`startAutoContinuation`, topic `run.auto_continuation`; 15 s doubling to
    5 min, twelve tries, about 45 min) instead of leaving the work to the run
    holding the slot, which no longer takes a checkpoint it was not handed. It
    stops once someone resumes the checkpoint, and after its last try leaves
    it for a Continue press or reply.
  - **Crash** (`worker/src/run/execute/crash-checkpoint.ts`, reason `crash`,
    empty note) is machine state that nobody renders: the assembled transcript,
    the loop iteration count, the live inference-invocation accumulator, spend
    and wall-clock consumed, compaction attempts, loop-detection counters, the
    tool calls already executed with their recorded results, and the tool batch
    that was dispatching. It is written at **every agentic-loop iteration
    boundary, immediately before each tool batch, and as each tool in that batch
    settles**, and its point is that the SAME run resumes IN PLACE — no
    continuation run, no new run id.
  - **Resume rules.** `claimRunForExecution` reports the status the run carried
    before the claim; a `running` one is a takeover, so `executeRunJob` loads
    the crash state and hands it to the loop instead of the prompt. The loop
    restores the transcript, iteration count, accumulator and budget; a tool
    call whose result is recorded is answered from the record without
    re-authorising or re-dispatching; a batch that was mid-dispatch is
    re-entered rather than re-asked of the provider (its assistant message is
    already the tail of the transcript). With no checkpoint the run starts from
    the prompt exactly as before and says so in a log line.
  - **Fencing and lifetime.** Every crash write is conditional on
    `runs.executor_token` still equalling the token this execution claimed with,
    so a fenced-out executor's write matches zero rows. `updateRunStatus` sheds
    the crash state on every terminal *and* suspended transition — a row that
    only ever held crash state is deleted, one a stop or suspension has since
    written its note into keeps everything but the crash columns. State up to
    4 MB of UTF-8 bytes uses JSON; larger state uses lossless gzip in the same
    checkpoint row and under the same executor fence. A 64 MB decoded-state
    budget bounds both encoding and archive reads. A write failure returns
    false and must never acknowledge a durable managed edit. A tool's images never count
    toward it: the transcript, and a recorded tool result, hold them as
    attachment refs, and a resumed or re-entered run reads them again from
    `FileService` when it next builds a provider input
    ([file-storage.md](file-storage.md)).
  - **Drain.** The queue's per-job `AbortSignal` reaches the loop
    (`worker/src/index.ts` → `executeRunJob` → `runAgenticLoop`). When it fires,
    whatever is in flight gets `NESSIE_RUN_DRAIN_GRACE_MS` (default 5 s) and the
    loop then throws `RunDrainedError`; the run keeps its `running` status, its
    executor token and heartbeat are cleared through the same fenced hand-back
    used by every intentional queue retry, so the next worker claims it on its
    very next poll, and the job is nacked with reason `worker_drain`. Nothing is
    announced in the thread: a drain is this worker stopping, not this run
    failing. A re-entered batch re-emits `agent.tool.start`/`end` and writes a
    second `ToolCall` telemetry row for a tool that did not re-run; the tool's
    effect on the world happens once, which is the invariant that matters.
  - **Completion.** The final answer/fold, reply metadata, completed run, done
    task, idle agent and a keyed completion-follow-up job share one database
    transaction. Realtime publication, terminal cleanup and parent
    plan/delegation/workflow transitions run from that durable job with stable
    per-audience event keys. A fault after the answer therefore redelivers the
    remaining work without changing the terminal status or posting the answer
    again; a newer run's active agent state is never reset by the replay. The
    worker verifies the completed run and its keyed follow-up after an ambiguous
    transaction acknowledgement before entering any failure path. Verification
    locks the run row and reads the follow-up in the same transaction, which
    waits for an in-flight COMMIT and cannot combine two snapshots. If that
    readback is unavailable, it hands the claim back and asks the queue for a
    delayed retry without spending retry capacity. The
    parent workflow's non-terminal continuation has its own stable queue key,
    so replay after finishing its step cannot schedule it twice. Mention alerts
    and interactive reply pushes use stable keys and retry transient persistence
    or publication failures without duplicate notifications. Workflow
    terminal event/card announcements retain the workflow subsystem's existing
    best-effort contract and are outside this completion guarantee. Memory-job
    enqueue failures redeliver the completion follow-up; only structurally
    missing user/team attribution is a permanent skip. Pending-message drain
    also has an independent `sweepPendingThreadMessages` recovery owner.
- Active run lifecycle controls (`api/src/routes/runs.ts` +
  `api/src/services/runs.ts`): org-scoped `GET /api/runs/active` lists live runs
  (+ recently-ended restartable ones); `POST /api/runs/:id/cancel` cancels — a
  queued/approval-suspended run flips straight to `cancelled` (never executes),
  a running run gets a cooperative `cancelRequestedAt` flag the loop polls
  between iterations and tool batches, exiting via the classified-stop
  machinery (`worker/src/run/execute/cancel-stop.ts`, mirroring budget-stop:
  partial text + a "cancelled" notice + `run.cancelled` `TaskEvent`). Stop
  abandons: it writes no checkpoint, so it cannot be continued.
  `POST /api/runs/:id/pause` keeps the run's place instead, under the same
  entitlement and hand-off guard as cancel: a running run gets a cooperative
  `pauseRequestedAt` flag the loop reads right after the cancel probe — at the
  top of an iteration (never on a pass re-entering a crashed or prepared
  batch, which is answered first) and after a settled batch — so a cancel
  requested as well wins. The paused exit takes the wind-down handover
  (`prepareRunPause`, `run-stop.ts`): a model-authored checkpoint with reason
  `paused`, a `run.paused` `TaskEvent` naming who asked and when, and the run
  completed with its partial text and a notice stamped
  `metadata.runStop = { runId, stopReason: 'paused', checkpointId,
  continuable: true }`, which Continue and a reply in the conversation resume
  exactly as they resume a budget stop. Only a
  working run can be paused: a queued, parked (`waiting_approval`,
  `waiting_input`) or finished run, and any run of a delegated job, answers
  `409 RUN_NOT_PAUSABLE`; a second request while one is pending answers
  `202 { status: 'pause_requested' }` again and keeps the first request's who
  and when.
  `POST /api/runs/:id/restart` re-runs a terminal `failed`/`cancelled` run,
  replaying the same trigger message and linking via `Run.restartOfRunId`.
  `POST /api/runs/:id/continue` (`api/src/services/run-continuation.ts`)
  resumes a terminal run from its unconsumed `RunCheckpoint`: same channel
  access that could have triggered the run, one transaction claiming the
  checkpoint (set-once `consumedByRunId`) + creating the continuation run
  (`Run.continuationOfRunId`) + task + enqueue; 409s: `RUN_BUSY`,
  `RUN_CHECKPOINT_CONSUMED`, `RUN_NOT_CONTINUABLE`. A run whose
  trigger message carries `integrationLaunch` metadata (DeepWater handoff) is
  rejected from cancel/pause/restart/continue with `409 RUN_HANDOFF_MANAGED` → use
  `research_cancel`; the
  handoff invariants are never touched. `Run.triggerMessageId` (populated by the
  chat orchestrator + integration handoffs) backs both the guard and the replay.
  Admin cancel is surfaced where a person watches a run — a **Stop** icon on
  every thinking bubble and beside the agent page's status pill
  (`admin/src/components/shared/RunStopButton.tsx`, `useCancelRun`) — and on
  the live document-stream dialog; Continue on budget-stop notices
  (`admin/src/components/features/channels/RunStopContinue.tsx`, `useContinueRun`).
  Stop is drawn only while its surface already knows the run is live: a bubble
  exists from `stream.start` to `stream.done` (a `running` run; suspension and
  cancel both publish the `done`), and the agent status read (and the
  realtime snapshot) names a `currentRunId` for a run the viewer may read in
  any live status — `pending`, `running`, `waiting_approval`,
  `waiting_input` — so a suspended run's Stop is the agent header's; a
  suspended run names no active tool. The
  press holds "Stopping…" until that surface drops the run, which takes about a
  second: Stop and Pause reach the work in flight (below). Stop never adds
  a line to the composer.
  `pnpm --filter @nessie/admin test:e2e:run-stop` pins the button, the pending
  state and the request. The organisation-wide activity page and its
  `RunLifecyclePanel` no longer exist,
  so the org-wide active-run list and the restart control have no admin surface
  (the `GET /api/runs/active` and `POST /api/runs/:id/restart` endpoints remain,
  API-only).
- **Stop and Pause reach the work in flight** (`worker/src/run/execute/run-control.ts`).
  One watch per execution reads `cancelRequestedAt` and `pauseRequestedAt` in
  one query every second while the loop runs and aborts one run-scoped signal
  with a typed `RunInterruption`; the boundary probes above stay and find the
  run already stopping, and Stop wins over a Pause pressed as well. Every tool
  call races that signal (`worker/src/run/tool-call-guard.ts`): an interrupted
  call answers "Stopped by the person before it finished." or "Paused by the
  person before it finished; it did not complete — call it again if it is
  still wanted." — never an error or a timeout — is not counted by the circuit
  breaker, and ends the executor's own ToolCall row. A result that arrives
  after the call was cut short is neither recorded in the crash checkpoint nor
  retained as evidence, so a Pause's checkpoint holds the call as not completed
  and Continue re-decides it. A call the run has not sent when it stops is never
  sent (an in-order executor call behind a Stop still answers "Not run: the
  person stopped this run…"). Every model call of the loop — streamed or not,
  cloud, Jev or local — listens to the same signal, and the loop turns an
  interrupted call into the same cancelled or paused exit its boundary checks
  take, never a failure. The far side is told where it can be: an MCP request's
  abort sends the protocol's `notifications/cancelled`, a local attempt is
  withdrawn (`cancelled`, so the host stops generating), a sub-agent stops at
  its next boundary. The executor protocol has no cancel for a dispatched
  command, so an executor command runs on to its TTL on the machine while the
  run is already free; a DeepCRM, DeepWater or first-party (Xero) request is
  left to its own request timeout the same way. Nothing waits for the far side
  to acknowledge. A Goal's own pause or amendment raises the same flag, so it
  ends the old turn's call in flight too. An
  interrupted call's root reservation closes at exactly what was admitted for
  it (`confirmed`, never `unknown`, which would refuse all later spending), so
  the Continue after a Pause can still spend. The watch is disposed when the
  loop returns, so a paused run's own handover is never cut short.
- **Idle, never total.** Nothing that is still producing data is cut off by a
  clock. One limit, `WORK_IDLE_LIMIT_MS` (thirty minutes,
  `worker/src/run/run-budget.ts`; a deployment that needs longer sets
  `NESSIE_WORK_IDLE_LIMIT_MS`, and there is no lower default), ends a tool call
  without a deadline of its own, a streamed cloud model call, or a local
  model's generation only after that long with no sign of life, and every sign
  restarts it: any streamed delta (text, reasoning, a tool call's arguments), a
  local host's acceptance and every frame — so the minutes a large model needs
  for its first token count under the rule, not against it — a watching tool's
  own update line, a nested call starting or ending, and a sub-agent's model
  call finishing inside a delegate call (`noteWorkActivity`,
  `worker/src/run/work-idle.ts`). A tool that surfaces nothing runs from its
  start. Reaching the limit fails the run with the typed `work_idle` notice,
  "{{agent}} stopped waiting: {{subject}} showed no sign of life for {{count}}
  minutes.", naming the tool or the model. A non-streamed model call carries no
  idle limit; Stop and Pause still reach it.
- **What keeps its own clock.** A deadline that is a tool's own published
  contract wins over the idle limit: an executor command's TTL plus margin
  (130 s for `mcp.call`), the coding-session wait's 10.5 minutes, a connector's
  own request timeout (an MCP request's 30 s, DeepCRM's and DeepWater's own),
  Jev's ten-second decision window, and the run's wall-clock backstop and
  budgets. A local attempt keeps a five-minute pickup deadline, because a
  computer that never takes the request up is nobody being there, not slowness
  ([local-ollama-agents.md](local-ollama-agents.md) → "Execution and storage").
  Node's `fetch` (undici), which carries cloud provider requests, still ends a
  request whose response sends nothing for five minutes — no headers, or no
  next chunk (undici's `headersTimeout` and `bodyTimeout`) — before the idle
  limit would.
- **A message reaches a working run** (`worker/src/run/execute/run-steering.ts`,
  `packages/db/src/thread-steering.ts`). A run whose person is live takes two
  kinds of steer from that person while it is `running`, at its next settled
  tool batch, as user turns its one final message answers; no second run
  starts for them. A **chat steer** is an ordinary message in the run's own
  exchange: a reply in the thread the run answers in (its
  `replyRootMessageId`), in any room, or a top-level message when it answers
  in the main chat — and then only in a one-on-one room, the orchestrator's
  own predicate `isOneOnOneAgentRoom`: a DM whose only member is the person
  talking, with exactly one agent. A **thought steer** is a
  `RunSteeringInput` typed into the run's own thought process: addressed to
  that run alone, it has no exchange and needs no room. The run must be
  interactive with that person as its live requester, and not delegated work,
  a row that drains alone or a DeepWater hand-off. A chat steer's waiting row
  must be provably an ordinary message: interactive, written by the requester
  with the composer's authorship mark (`isPersonAuthoredMessageMetadata`), in
  the run's exchange, not a card's answer, and not a row that drains alone,
  carries pinned instructions or its own credit cap, a trigger fire or a
  scheduled to-do. Every condition is structural; the orchestrator decided the
  message was this agent's when it pended it, and nothing reads it again.
  Everything else waits and drains exactly as before — another sender's row,
  a reply in another thread, a top-level message for a run answering in a
  thread, the main chat of a room with another person or another agent. The
  run takes nothing on a pass re-entering a crashed or prepared batch, once it
  is winding down or owes its no-tools finalisation, or when a stop, cancel or
  pause check has just ended it; a chat message it does not take drains into a
  run of its own, with a budget of its own.
  - **Framed, in arrival order.** A delivery adds one `loop_instruction`
    before the person's turns — "The person wrote while you worked; their
    message follows. Take it into account from here — change or drop what you
    planned if it changes the task — and answer everything in one final
    message." — pushed only when something is taken, and held in the same
    crash checkpoint as the turns. Both kinds come in one arrival order
    (`createdAt`, then `seq`), each a bare person turn under `steering_message`,
    which the completion review counts as the person's newest request; the
    instruction is not the request.
  - **Taken atomically with the crash checkpoint.** One transaction takes the
    rows — the chat rows under the slot's advisory lock (deleted, with the
    run's `run.steered` `TaskEvent` naming the messages), the thought steers by
    one guarded `UPDATE … WHERE taken_at IS NULL AND dropped_at IS NULL` that
    stamps `taken_at` — writes one thought-log chunk per steer, persists the
    run basis and writes the crash checkpoint whose transcript holds the new
    turns (`CrashCheckpointWriter.writeWithin`, fenced on `executor_token`). A
    worker that dies before the commit leaves every row waiting — taken at a
    later boundary, or drained or dropped when the run ends — and one that dies
    after resumes with the turns in its transcript, so a steer is answered once
    either way. A state too large to checkpoint takes nothing, and a commit
    whose acknowledgement was lost is decided by what landed: the `run.steered`
    event for a chat steer, `taken_at` for a thought steer. The drain never
    sees a taken row, and `claimThreadRunOrPend` answers `duplicate` for a
    message the run in flight has taken, so a redelivered decide job cannot
    pend it again.
  - **The thought log holds every steer the run read.** Each is one
    `RunThinkingChunk` of kind `message`, written by
    `ThinkingRecorder.appendMessage` inside the claim's transaction: it goes
    through the recorder's per-run queue and flushes buffered reasoning first,
    so the chunk sorts after the thought it interrupted, and a failure fails
    the claim rather than being swallowed. `content` is the text exactly as
    taken; `messageId` names the chat message, and is null for a thought
    steer, whose row names the chunk instead (`chunkId`). Only after the claim
    commits is `stream.thinking.message` published — chunk id and pointer,
    never the text, withheld like every chunk while the reply is restricted —
    and after a lost acknowledgement only for chunks that exist. A rolled-back
    claim leaves no chunk and publishes nothing.
  - **Admitted as a trigger is.** A chat steer's lineage
    (`admitTriggerMessageLineage`) feeds the run's `ConsumedSourceSink` and is
    persisted before the checkpoint that holds it, and its files, card state
    and pictures are rendered as the window renders a person's turn. A message
    whose lineage would restrict the run's reply in its room
    (`roomRestrictionOf`) is not taken. A thought steer is the requester's own
    words to their own run: it admits no lineage and carries only its text,
    redacted at the same boundary.
  - The 👀 working marker goes on a taken chat message when the claim commits,
    and the run's terminal cleanup takes it off with the trigger's; a thought
    steer has no message to mark. Budgets carry on: a steer is not a new run,
    so tokens, tool calls and wall clock keep counting against the run that
    took it.
  - **An unread thought steer is kept with its reason.** When the run's
    execution ends first, every thought steer still waiting is marked
    `dropped_at` with `drop_reason` — `stopped` for a cancelled run, `paused`
    for one that ended by its pause handover (its `run.paused` event),
    `suspended` for one parked `waiting_approval` or `waiting_input`, and
    `finished` otherwise — by the same guarded statement shape, so one taken at
    the last boundary keeps `taken_at` and never gets both (a `CHECK` backs
    it). Terminal transitions mark in `cleanupTerminalRun`; a suspension is not
    one, so `updateRunStatus` marks in its suspended branch. Nothing is
    deleted, drained into a follow-up run or folded into a continuation: the
    steer was addressed to a run that is over.
  - **The stored requester.** Whether a run takes anything mid-run, and from
    whom, is decided once (`steeringRequesterOf`) and written by the claim that
    marks it `running` as `Run.steeringRequesterUserId` (null when it takes
    nothing); the loop's steering, `stream.start` and the thinking bootstrap
    carry that one value, and a surface compares it with the viewer rather
    than re-deriving it.
  - **A thought steer's route.** What the requester types into the run's
    thought process goes to `POST /api/runs/:runId/steer` `{ id, content }`
    (`api/src/routes/run-steering.ts`, `api/src/services/run-steering-inputs.ts`),
    never to the thread: it is kept as a `RunSteeringInput` addressed to that
    run alone, and `id` — the composer's `clientMessageId` — is its retry key.
    The run is resolved inside the caller's selected team exactly as Cancel
    resolves it, and anyone who is not its `steeringRequesterUserId` gets the
    `RUN_NOT_FOUND` a missing run gets; a repeat of the same `id` by the same
    person for the same run returns that row whatever has happened to the run
    since (200), and the same `id` anywhere else is `STEERING_INPUT_ID_CONFLICT`
    (409). Then a run that is not `running` is `RUN_NOT_STEERABLE` (409) — a
    queued run has no bubble and a suspended run's continuation is a new run —
    an empty or over-length body is a validation error, and a credential gets
    the chat send's own `SECRET_INTERCEPTED` (422) before anything is written.
    The insert holds a share lock on the run row, so the run cannot leave
    `running` before the row commits and the terminal marking that follows
    always sees it. Both thinking reads return each person's own inputs as
    `steeringInputs` with `state` (`waiting`, `taken` with its `chunkId`,
    `dropped` with its `dropReason`) — the full log also for a finished run —
    and every `message` entry names its `authorUserId`: the chat message's
    sender, or the author of the input it was read from. A run whose thinking
    the viewer is withheld carries none of either.
  - **Two doorways, two kinds of message.** A *chat steer* is an ordinary
    message typed into the feed or a reply panel; it stays in the chat and the
    run answering that exchange takes it. A *thought steer* is typed into the
    run's thought-process dialog, goes to that one run
    (`POST /api/runs/:runId/steer`, `{ id, content }`, the composer's retry key
    as `id`) and is kept only in its thought log — never in the feed, in any
    room. Which composer promises what is one client predicate over the stored
    requester, `steeringReach` (`admin/.../channels/steering-reach.ts`): *next
    step* when the viewer's own live run answers the composer's exchange (any
    room for a reply thread, a one-on-one room for the main chat); *after it
    finishes* only in a one-on-one room whose agent is answering another
    exchange — the main chat's composer then says the agent is answering in a
    thread and links it; the plain placeholder everywhere else, because a
    shared room's engagement is the model's call. The same predicate draws the
    quiet line under the viewer's own newest message until the run's 👀 lands
    on it, and the thinking bubble's reply control puts the caret in the
    composer that reaches the run — the thread's under a compact marker, opened
    through `useReplyThread` with the `focusComposer` arrival, the feed's for a
    main-chat run. The dialog's composer is the same composer, bare (editor
    and Send, no toolbar, no files), drawn while the run streams for its stored
    requester alone, in any room (`useFeedSteering`). The dialog shows every
    message the run read as the person's row — picture, name, words, and a jump
    to a chat message — where it was read; the viewer's unread thought steers
    wait at its foot, and one the run ended before reading keeps its reason
    (finished, stopped, paused, waiting for an approval) with one "Send to the
    chat", which posts it with the steer's id as the message's key. In a room
    anyone else can open, the footer says the thought process is theirs to read
    too. The record stays readable after the run, from what it posted: the
    reply and any stop, pause or failure notice record the run
    (`metadata.postedByRunId`, [reply-threads.md](reply-threads.md)) and reopen
    its thought process, the people's rows and any unread steer included.
- MCP connector management (REST, not JSON-RPC): `api/src/routes/mcp.ts`
- MDNS/Bonjour — backend advertises `_nessie._tcp` for local network discovery

## Deep.Agent compaction

Nessie consumes only `@deep/agent`'s commit-pinned, pure
`runContextCompaction` helper. Nessie still owns utility inference and its
invocation sink, checkpoint persistence, disclosure basis and durable state.
The helper preserves complete tool groups, fences its rolling note and retains
source URLs.

Compaction runs automatically at the context threshold and when output admission
requires more space. It uses the run's utility model when configured, otherwise
the run model. There is no lifetime compaction count cap; the existing iteration
cooldown paces ordinary maintenance, and a context-capacity recovery can force it.
This is deliberately machine-only: no separate page, user action,
or HTTP service is required. People receive the normal answer or saved checkpoint;
the internal summary is context for the next inference.

CI and Docker require the externally managed `DEEP_AGENT_READ_TOKEN`: a
fine-grained token scoped only to `deep.agent` Contents:Read, rotated before
expiry. It is supplied only to installation and is never committed, persisted
in an image layer, or exposed at runtime.

### Personal plan context capacity

Personal model admission reads the same owner-scoped account catalogue as the
picker, then persists the advertised context capacity with the account and
credential epoch on the run. Context planning, compaction, delegates and history
lookup honor the run pin. Kimi metadata that does not confirm capacity uses
262,144 tokens conservatively; a documented one-million-token tier alone never
grants that budget. See [personal model subscriptions](personal-model-subscriptions.md#account-model-discovery).

Task-worker model inheritance, durable assignment identity and lane restrictions
follow [generic workers](generic-workers.md). General task helpers use the
parent's admitted model and effort; `NESSIE_UTILITY_MODEL` applies only to
identified utility work. A shared root reservation may enforce a real output
bound independently of communication-length guidance.
Concurrent inline helpers record each provider invocation against the shared
root with its original identity. Captured numeric targets cannot deny a child,
reserve parent completion headroom or make siblings wait for a target to refill.
Per-invocation output capacities come from the caller/provider and active timers
only from an explicit transport deadline. Unconfirmed provider or tool effects
remain unknown liabilities requiring reconciliation.
On Goal helper return, an actual unknown root reservation keeps the existing
usage-specific failure reason and member message; a user pause or other Goal
suspension is not described as unknown spend.

Task-set item processors use that same physical-run root admission before their
first model dispatch. Recovery reuses its persisted reservations; completed
journal receipts do not dispatch or charge again. The existing ordered task-set
driver and its customer-credit admission remain the owners of row progress and
billing authority.

A Goal coordinator awaiting helpers uses the existing delegation fan-in as its
only successor authority. Undelivered helper outcomes suppress independent Goal
settlement wakes and stale dispatch jobs, including failed and cancelled outcomes.
The parent wait derives from its durable assignments; the shared technical root remains
active so admitted helpers can finish. The Goal card derives waiting from those
same undelivered assignments. Canonical return claims the predecessor checkpoint
and preserves the existing context/model/root pins before marking results delivered.

After a provider response, the loop records observed usage and its meaningful text, then checks cancellation, pause and settled work in that order before completion review or new tool dispatch. A pause retains the canonical checkpoint classification; an amended or settled Goal closes its old physical turn normally.

Working transcript admission consumes the longest matching prior admitted projection before appending new interactions. A shorter raw prompt that prefixes a larger inherited view cannot cause already admitted exchanges to be admitted twice; duplicate tool-call identifiers still fail protocol validation.

New model-derived exchanges and terminal work retain the exact source receipts of their admitted working input, including pinned Goal revisions. Raw human requests retain only their own component receipts. Omitting a superseded protected revision in a later physical projection does not erase its dependency from work derived from that revision.

Working-view retention never determines transcript position. Initial admission preserves
the prompt's stable history prefix and keeps the current request after that history.
Inherited assignment context is inserted after the leading platform instructions;
requests and amendments retain their chronological boundaries through maintenance and
durable reload. Standard compaction replaces editable spans between those protected
boundaries. Managed edits may reorder retained groups within a span, but a historical
group cannot move past the request it preceded; newly derived notes and external
evidence spans describe the current invocation and follow its protected amendments.
Exact spans of an existing editable block retain that block's boundary. The production
controller/database regression is `test/db/context-request-order.test.ts`, included in
`test:context-state`.

The settled-work probe distinguishes queued effect dispatch from a physical inference boundary. A parent waiting for helper results closes its physical turn after the admitted batch; the wait alone does not block sibling helper spawns in that batch. Explicit owner completion, blocking and revision changes still stop queued effects.

A live executor drain can return its lease before a provider response settles.
The retained root reservation prevents a successor from dispatching while that
response still owns the capacity. Only its authoritative usage settlement makes
that capacity reusable; a process kill or lost receipt never becomes zero usage.
Pause/Continue fixtures must carry the same admitted technical state and observed
usage as a real worker, and a legacy checkpoint without that allowance fails closed.
Crash-takeover fixtures also hold the outstanding provider receipt explicitly:
the first takeover receives the existing delayed queue retry without dispatch,
and only confirmed settlement permits the next attempt against the same root.
An unavailable receipt retains its full unknown liability and fails closed.
Native timeout and cancellation errors retain their classification while their
messages are redacted. A getter-only `DOMException.message` must not replace the
original timeout with a secondary handler error; unknown usage still prevents
another physical inference request.
The database crash-resume suite verifies this alongside once-only first inference
and tool effects; elapsed mock latency alone does not prove that boundary.

Ordinary shared cloud work may continue under another currently entitled teammate.
The original manifest principal records provenance; it does not confer a new grant.
A handover requires the existing checkpoint claim and same agent, selected team,
room, reply root and technical root. Carried bytes and source receipts remain
immutable, with current source authorization before admission and each evidence
read. Only copied block scopes change to the actual successor actor. Private
agents, personal assistants, personal subscriptions, local devices, Goals and
delegated assignments retain their exact actor/owner boundaries. A never-executed
pending reply may adopt its claimed predecessor's context/model pins atomically;
changing Agent settings does not rewrite paused work or permit generic queued
policy mutation.

Checkpoint setup only reads a claim already committed by canonical predecessor
admission or Continue. It never repeats a conversation candidate claim after
early source or owner admission refused it. Rejected Goal-owned and revoked
checkpoints stay unconsumed while an ordinary new reply may proceed.

When early reply admission acquires existing cloud model pins after the RunContext
was loaded, it applies the same `pinnedRunCloudModelFields` projection used by
normal RunContext loading before funding. Persisted pins and the actual provider
request therefore agree even after the Agent model changes.

Local scoped usage targets never replace or refuse a pinned provider/model route.
The selected route retains its own actual provider and UOA admission contracts.

## Advisory targets and authoritative receipts

All positive historical technical dimensions are advice, including captured
finite roots. New roots may omit dimensions without a numeric sentinel. Goal
activation and continuations retain every receipt, known usage and root identity;
there is no capacity reset to obtain or exhausted-target state to resume.

Inference/tool reservation serializes identity and live owner admission, then
records requested per-call capacity and measured usage. It never subtracts
cumulative targets from the next request. Missing authoritative usage, an
unconfirmed effect or a provider overrun beyond its actual per-call envelope
retains unknown liability. Cancellation, pause and source authority remain live.
Omitted active deadlines install no timer; helpers and ordinary tools have no
blanket duration timer. Explicit transport contracts still expire independently.

Voice tool counts and call duration are advisory too, in the API and native
client. Complete valid Gmail messages, threads and drafts have no cumulative
HTTP/body or MIME-read allowance; iterative traversal avoids stack exhaustion.
Human-facing mail cards retain bounded previews without refusing the underlying
read. See [connected mailboxes](connected-mailboxes.md).

Focused regression: export `DATABASE_URL`, the hosted test encryption ring and
`TZ=UTC`, then run `pnpm exec turbo run test:soft-budgets --filter=@nessie/runtime
--filter=@nessie/team-admin --filter=@nessie/comms-google --filter=@nessie/worker
--filter=@nessie/api --concurrency=2`. Team-admin, worker and API database tests run in that order.
These are server/unit checks; browser/native UI suites never enter CI.

Physical-run takeover is fenced independently of technical caps: its unfinished
inference or tool receipt must settle before the successor resumes. Inference
uses the existing opaque reservation identity to record its physical run, like
tool reservations; no additional budget JSON field is required. Unrelated
children may still run concurrently. A legacy anonymous inference hold remains
conservative at takeover and settles under its original identity.
