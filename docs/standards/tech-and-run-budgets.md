# Stack, advisory effort targets and run lifecycle

Authoritative standard, moved verbatim out of
the former `CLAUDE.md` so it is read when the work touches this area
rather than loaded into every session. `CLAUDE.md` carries the one-line
summary and points here; **this file is the rule**.

Fitting work to the real context window and waiting for a busy model service
follow [context capacity](context-capacity.md). Checkpoints, crash recovery,
drain and completion follow [run checkpoints](run-checkpoints.md).

Designed specialist jobs and their temporary branches share one root accounting state,
durable inference metering and cancellation. Their advisory targets, automatic return
and authority follow [specialist teams](specialist-teams.md).
Utility purpose and completion-review format diagnostics are attached in the
inference factory before eager usage persistence. The first ledger row is
immutable under the invocation's idempotency key; terminal writes cannot add
labels afterward.

UOA billing attribution uses the product's immutable admission metadata. The
`run.execute` queue insert captures `Run.createdAt`, the original UOA subject,
and the selected team plus its optional native project in `RunBillingOrigin`, in the admission
transaction. The shared `ai.invoke` signer reads that row and the captured
delegation root: `run_started_at`/`run_owner_sub` describe the physical run,
and `budget_run_id`/`budget_run_started_at`/`budget_run_owner_sub` describe its
root budget. Checkpoint continuations, continuation chains and restarts retain
that captured root budget; they cannot reset spending by creating a new run.
Queue retention and a changed session cannot replace this proof.
Project-free Clients activity rooms capture a null project without borrowing one
from another channel or the team's setup project. Null is an exact scope value
for the physical run: a projectful admission cannot be claimed as project-free,
or the reverse. Existing projectful origins remain immutable.
The root budget is found by its run id inside the same organisation, selected
team and UOA organisation and team. Its project may differ: a specialist works
in its own thread, often under another project, and still spends from the
coordinator's root budget.
After loading the physical run's channel, the worker replaces only the actor's
in-memory tenant project with that channel's project, including clearing it for
a project-free room. Provider attribution and persisted token usage therefore
match the captured origin even when the queued session carried another
project. The original actor object, opaque human authority receipt, organisation,
team and subject remain intact. Later original-authority refreshes retain that
current project routing instead of copying the captured session project back.
The stored queue payload and billing origin are never rewritten.
Verify admission, signed root proof and advisory cap admission with `test:run-billing-origin`
on `@nessie/api`, `@nessie/runtime`, `@nessie/db` and `@nessie/worker` through Turbo, with
`DATABASE_URL` exported for the dedicated migrated test database.
Historical or system work without a captured owner has no invented run origin.
These are stable UOA references and product run metadata, not a second identity store.
Paid dispatch registers the provable physical and same-owner root tuples under
the original run owner before issuing Ledger headers. That is the scope
evidence UOA's own budgets read; it sets no cap.

**Credit caps are advice.** Decided by the owner on 8 December 2026: a credit
cap a person sets never holds, refuses, stops or delays paid work. An agent may
set `defaultRunCreditCap`, a decimal credit figure for each newly admitted run,
and a message (`creditBudgetIntent`) or a computer-run launch may carry its own.
Every `run.execute` producer goes through the same queue insertion: admission
reads the stored default, chooses the smaller of it and an explicit launch cap
in integer microcredits, freezes that figure into the job and enqueues the run
as `pending` like any other. The run hears the figure once, beside its other
run facts (`creditCapAdvice` in `worker/src/run/execute/credit-cap-advice.ts`):
choose economical steps, finish the work, and say so when doing it well needs
clearly more. Nessie registers no UOA policy for it, so setting one needs no
billing authority. Runs admitted before this as `budget_held` are released to
`pending` by their own pending `run.credit-budget.prepare` job, without
contacting UOA. Nessie cannot yet alert when a run reaches its cap: customer
credits are rated by UnlikeOtherAI, Nessie never converts tokens or estimates
into credits, and UOA refuses a non-stopping `warn` policy and reports no
crossing ([customer billing](customer-billing.md), "Credit budgets never stop work").
Refusing paid work when the organisation has no paid credits left is funding
admission, not a cap, and is unchanged ([payment admission](payment-admission.md)).
Nessie forms do not offer per-run or agent-default credit cap inputs: chat
composers, new conversations, computer-run launchers and agent settings omit
them. New form submissions send no credit budget intent and agent edits leave
any stored default untouched. API and tool credit settings remain available as
advice; an older unresolved message keeps its original frozen intent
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
  cost estimates, iterations, tool counts, elapsed time and unknown usage never
  refuse a provider/tool invocation, shrink its output, suspend its owner, skip
  completion review or fail the run. This applies to existing finite roots as well
  as new ones; the former `GOAL_BUDGET_EXHAUSTED`, `GOAL_TOOL_LIMIT`,
  `GOAL_WALL_LIMIT` and `GOAL_USAGE_UNKNOWN` refusals no longer exist.
  - `Agent.effort` controls provider reasoning only; see [inference reasoning](inference-reasoning.md).
  - **Targets are never stored as limits.** A new root records usage with empty
    limits, and a delegation records no copy of its root's targets. Agent
    `runLimits` and `NESSIE_RUN_BACKSTOP_*` only feed the prompt suggestion; a
    malformed value is ignored. An outcome-job proposal needs no cost, token or
    tool-call figure. The model-replacement check has its own fixed 30-second
    transport deadline.
  - The one loop stop left (`token_limit`) is the model's real context window
    leaving no room for an answer. Older messages may show other stop reasons
    (`cost_limit`, `iteration_limit`, `tool_call_limit`, `time_limit`,
    `org_budget_blocked`, `repeated_tool_calls`), which still display and are no
    longer written.
  - Usage, reservations, immutable root identity and replay settlement remain
    durable across continuation, helpers and crash recovery. An invocation whose
    usage could not be counted (the call threw, came back without usage, or ran
    past its envelope) keeps its full reserved amount as `unknown` liability,
    never zero, on the aggregate and on its receipt, and late receipts may still
    enrich it. That is metering only: the next model and tool calls are admitted
    as usual. Stop, Pause, owner and executor fencing, replay of the same
    invocation, a model's real context capacity and UOA funding still prevent
    dispatch. Provider context capacity and required protocol output fields
    describe an actual model request, rather than a cumulative effort target.
  - Messages posted before these rules carry the `root_usage_unknown`,
    `root_allowance_exhausted` or `root_input_allowance` failure notice, or a budget
    notice with reason `root_allowance`. Those keys stay in
    `packages/schemas/src/agent-failure-notice.ts` and `agent-run-notice.ts`, with
    their translated copy, so history still displays; nothing produces them now.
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
    is checkpointed for accounting, never as a stop gate. A run that only
    re-answers is the one exception: after eight reviews in a row send it
    back with no tool call between them, its next answer is published without
    a review (`MAX_REVIEWS_WITHOUT_WORK`). Each review re-reads the whole
    run, almost none of it from the provider's cache, so a run stuck this way
    spent more on reviews than on work. In the fortnight to 11 November 2026
    the longest such streak that went on to do work was four reviews; four
    production runs never did, with streaks of 56, 324, 363 and 371, and
    their 1,082 reviews past the eighth were 54% of all inference cost.
    Existing cancellation,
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
    clock states the time in the zone the run keeps (its person's, else the
    team's or organisation's default, else UTC), with the zone, its UTC offset
    and the weekday, and preserves the exact run-preparation instant: rounding
    it down to the hour made short relative schedules resolve into the past.
    It is labeled as preparation time and remains outside the stable anchor and
    its cache key. Every conversation turn's label carries its send time in
    the same zone, a function of the message alone, so the cached conversation
    still matches; a working run is told the time again, appended at the end,
    once five minutes have passed ([person settings](person-settings.md#how-the-time-reaches-the-model)). Nothing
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
    The recalled memory block is bounded by one resolver,
    `memorySectionBudgetTokens` (`worker/src/run/execute/memory-budget.ts`:
    240 / 480 / 900 tokens for windows up to 32,768 / up to 98,304 / larger),
    filled whole entry by whole entry and allowed to be empty
    ([agent memories](agent-memories.md) → "Context"). The checkpoint note's
    generator is capped at 1,500 output tokens (`CHECKPOINT_NOTE_OUTPUT_TOKENS`,
    passed as the utility call's `maxOutputTokens`; a personal subscription,
    which cannot set a cap, keeps its natural capacity) and its mechanical
    fallback at 4,000 characters. `test:prompt-budget` renders four
    representative prompts through `buildModelPrompt` and
    `withProductAwareness`, with the tools `holdStartupTools` loads for a live
    person, and fails when any adapter passes its ceiling in
    `worker/test/fixtures/prompt-budget.json`, or the memory block passes its
    window's budget; a ceiling is raised only in the change that grows it.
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

    **Ticket work** has no cumulative ceiling of any kind. Its wait reads
    for at most a minute: the agent starts or steers the coding agent and
    ends its turn, and the turn's end wakes it (T5). Nothing stops, queues,
    skips or refuses ticket work because of a count, a duration or a spend:
    there is no wake or daily-start limit on a trigger, the retired standing
    policies' `ticketHours`, `ticketUsd` and `dailyUsd` are advisory numbers
    that no binder, heartbeat or `ticket-work.sweep` checks, and no machine
    needs a per-turn spending cap to take the work. On the computer, Nessie
    Computer never caps a coding turn's spend (`--max-budget-usd`) or
    interrupts a turn for its length; its idle-provider end and the
    30-second end of a provider that ignores a person's interrupt remain,
    as does `maxLiveSessionsPerOwner`, a concurrency guard. Cost stays
    metered: each ticket's `costUsd` is what the machine reports for each of
    its sessions on every heartbeat, whether or not a run reads the session,
    and what any coding answer carries (a send, a status read, a review);
    each is counted once ([ticket-work-machine-access.md](ticket-work-machine-access.md)).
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
    Jev also compares a memory with the ones already held before it is saved:
    the same thing said in other words is kept once, and a possible change or a
    wish about one answer is put to the agent
    ([agent-memories.md](agent-memories.md#before-a-memory-is-saved)). It adds a
    call instead of saving one: the alternative was a duplicate.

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
    descriptors under `tool_schemas`), with the sections the memory budget
    touches under labels of their own — `memory_cards`, `memory_procedures`,
    `memory_thoughts`, `memory_learned`, `todo_facts` and
    `admitted_checkpoint` (`PROMPT_SECTION_LABELS`) — and `memoryBudgetTokens`,
    the run's memory budget. Run setup measures those sections once
    (`measurePromptSections`) keyed by their exact bytes, because the working
    view re-admits every component as `managed_view`; a section compaction
    removed is no longer counted. The Timing section shows them per main call
    as one Memory group: the memory total beside its budget, then the six
    rows. `GET /api/v1/billing-platform/ledger/runs/timing`
    (super-admin, `?runId=` for one run) returns each row with its `stages`,
    and the Run details dialogs — the thought process opened from a reply, and
    a specialist assignment's Run details — show it as a **Timing** section to
    a platform operator only.

- **Local scoped spending targets are advisory.** `observeBudget` is the only
  read and returns usage against a target, never a verdict, so no run, automation
  or API tool can be blocked, reserved against or moved to another model by one.
  A scope is Inherit (`off`), Warn or Unlimited. Rows saved as the former
  `enforce` or `degrade` read as Warn. Actual usage remains ledger-backed.
  Observing a budget never writes a reservation or a usage event.
  Storage admission is separate: `withStorageAdmission` checks physical byte
  quotas atomically with storage usage writes, including upload and preview
  backfill. UOA remains the authority for purchased credits; no credit budget stops paid work.
- **Which target a run is observed against** (local ops only, never UOA
  credits). A run's budget is its project's, then its team's, then its
  organisation's (`budgetScopeCandidates`, `packages/runtime/src/budget.ts`) —
  the one hierarchy, most specific first. A scope set to Inherit (`off`) falls
  through to the one above; Unlimited stops the walk. These are private technical
  controls with no screen: `/api/v1/billing-platform/ledger/budget*` and `GET /api/v1/billing-platform/ledger/usage`
  require a verified instance super-admin, including direct API access. Customer
  Usage and limits (`/admin/usage`) instead shows UOA credit budgets, which never
  stop work; local stored-byte quotas have a separate control. The private telemetry breakdowns are in
  Advanced › Telemetry and private model estimates in Advanced › Model pricing.
- **Budget threshold alerts + failed-run attribution** (local ops only, never
  UOA credits). Before a run the organisation is paying for, `observeRunBudget`
  (`worker/src/run/execute/budget-alert.ts`) fires **at most once per budget
  scope per period** when cumulative spend first crosses
  `Budget.warnThresholdPercent` ('threshold'). Historical blocked markers remain
  readable. A failed read or alert is logged and the run carries on.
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
  `GET /api/v1/billing-platform/ledger/tokens/by-outcome`.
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
- **Checkpoints, crash recovery and completion.** A stopped, paused or
  suspended run leaves a model-authored handover; a crashed one leaves machine
  state so the same run resumes in place; a finished one completes in one
  transaction with a keyed follow-up. Who may resume, fencing, drain and
  completion replay follow [run checkpoints](run-checkpoints.md).
- Active run lifecycle controls (`api/src/routes/runs.ts` +
  `api/src/services/runs.ts`): org-scoped `GET /api/v1/agents/runs/active` lists live runs
  (+ recently-ended restartable ones); `POST /api/v1/agents/runs/:id/cancel` cancels — a
  queued/approval-suspended run flips straight to `cancelled` (never executes),
  a running run gets a cooperative `cancelRequestedAt` flag the loop polls
  between iterations and tool batches, exiting via the classified-stop
  machinery (`worker/src/run/execute/cancel-stop.ts`, mirroring budget-stop:
  partial text + a "cancelled" notice + `run.cancelled` `TaskEvent`). Stop
  abandons: it writes no checkpoint, so it cannot be continued.
  `POST /api/v1/agents/runs/:id/pause` keeps the run's place instead, under the same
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
  `POST /api/v1/agents/runs/:id/restart` re-runs a terminal `failed`/`cancelled` run,
  replaying the same trigger message and linking via `Run.restartOfRunId`.
  `POST /api/v1/agents/runs/:id/continue` (`api/src/services/run-continuation.ts`)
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
  (the `GET /api/v1/agents/runs/active` and `POST /api/v1/agents/runs/:id/restart` endpoints remain,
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
  its next boundary. An executor call records cancellation of its exact
  dispatched command, including an abort during creation. New daemons collect
  it through a signed one-second control check beside execution, terminate the
  command's process tree and report a journaled cancelled result; older daemons
  continue to the command's TTL. A late result never re-enters the stopped run.
  A catalog read while restoring a resumed run also cancels its command and
  proceeds to the loop's Stop/Pause boundary, never the run-failure path.
  A cancellation receipt that beats the worker's watch is classified from the
  run's durable flags as the same interruption, so it adds no circuit-breaker
  failure, completed-call checkpoint, evidence or unknown root reservation.
  See [command cancellation](../executor-protocol/command-cancellation.md).
  A DeepCRM, DeepWater or first-party (Xero) request is
  left to its own request timeout the same way. Nothing waits for the far side
  to acknowledge. A Goal's own pause or amendment raises the same flag, so it
  ends the old turn's call in flight too. An
  interrupted call's root reservation closes at exactly what was admitted for
  it (`confirmed`: its time and admitted amount are known here), so the Continue
  after a Pause is metered exactly. The watch is disposed when the
  loop returns, so a paused run's own handover is never cut short.
- **Idle, never total.** Nothing that is still producing data is cut off by a
  clock. One limit, `WORK_IDLE_LIMIT_MS` (thirty minutes,
  `packages/runtime/src/work-idle-limit.ts`; a deployment that needs longer sets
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
  minutes.", naming the tool or the model. A cloud provider's inference
  request travels on its own transport (`inferenceTransport`,
  `packages/runtime/src/inference/inference-transport.ts`): undici's fetch on
  one shared dispatcher whose own clocks — `headersTimeout`, the wait for the
  response's headers, and `bodyTimeout`, the wait between two of its chunks —
  are this same limit instead of undici's five minutes, so a non-streamed
  answer that takes ten minutes to write, or a model that thinks for minutes
  without streaming, is waited for; a request to a host a person names (a
  personal DeepSeek key, a subscription lane) passes the same clocks through
  `safeFetch`'s `dispatcherTimeouts`. A non-streamed call's only clock is that
  transport's, and Stop and Pause still reach it. Health checks, model lists and
  embeddings keep undici's defaults.
- **What keeps its own clock.** A deadline that is a tool's own published
  contract wins over the idle limit: an executor command's TTL plus margin
  (130 s for `mcp.call`), the coding-session wait's 10.5 minutes, a connector's
  own request timeout (an MCP request's 30 s, DeepCRM's and DeepWater's own),
  Jev's ten-second decision window, and the run's wall-clock backstop and
  budgets. A local attempt keeps a five-minute pickup deadline, because a
  computer that never takes the request up is nobody being there, not slowness
  ([local-ollama-agents.md](local-ollama-agents.md) → "Execution and storage").
- **A message reaches a working run.** The person a run works for steers it
  while it works — a chat steer in the run's own exchange, or a thought steer
  typed into its thought process — and every run reads everything else that
  arrives in its conversation as context: extended, never replaced. Reach, the
  three boundaries, the live extension and its watermark, the framing, the
  claim, the thought log, unread thought steers, the steer route and the two
  doorways are in [working-run-messages.md](working-run-messages.md).
- MCP connector management (REST, not JSON-RPC): `api/src/routes/mcp.ts`
- MDNS/Bonjour — backend advertises `_nessie._tcp` for local network discovery

## Deep.Agent compaction

Nessie consumes only `@deep/agent`'s commit-pinned, pure
`runContextCompaction` helper. Nessie still owns utility inference and its
invocation sink, checkpoint persistence, disclosure basis and durable state.
The helper preserves complete tool groups, fences its rolling note and retains
source URLs.

When a run saves its work and condenses, and what survives, is in
[context capacity](context-capacity.md#saving-and-condensing). The note is
written by the run's utility model — the Low tier of the run's team
(`worker/src/run/execute/utility-model.ts`), or the run model on a person's
own model — and its input is bounded to that model's window. There is no
lifetime compaction count.
This is deliberately machine-only: no separate page, user action,
or HTTP service is required. People receive the normal answer or saved checkpoint;
the internal summary is context for the next inference.

CI and Docker install `@deep/agent` with the externally managed
`DEEP_AGENT_READ_TOKEN`; the token rules are in
[private Git dependencies](build-and-release.md#private-git-dependencies).

Which context window a run plans with is in
[working context](working-context.md#which-context-window-a-run-plans-with).

### Personal plan context capacity

Personal model admission reads the same owner-scoped account catalogue as the
picker, then persists the advertised context capacity with the account and
credential epoch on the run. Context planning, compaction, delegates and history
lookup honor the run pin. Kimi metadata that does not confirm capacity uses
262,144 tokens conservatively; a documented one-million-token tier alone never
grants that budget. See [personal model subscriptions](personal-model-subscriptions.md#account-model-discovery).

Task-worker model inheritance, durable assignment identity and lane restrictions
follow [generic workers](generic-workers.md). General task helpers use the
parent's admitted model and effort; the utility model (the team's Low tier on
the organisation's models) applies only to identified utility work. A shared root reservation may enforce a real output
bound independently of communication-length guidance.
Concurrent inline helpers record each provider invocation against the shared
root with its original identity. Captured numeric targets cannot deny a child,
reserve parent completion headroom or make siblings wait for a target to refill.
Per-invocation output capacities come from the caller/provider and active timers
only from an explicit transport deadline. Unconfirmed provider or tool effects
remain unknown liabilities that late receipts may still enrich; they never refuse
a later call. A Goal helper return is admitted by the Goal's own state alone: a
user pause or another suspension refuses it, recorded usage does not.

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
An unavailable receipt retains its full unknown liability; the takeover adopts it
and resumes from the checkpoint, asking only the lost turn again.
Native timeout and cancellation errors retain their classification while their
messages are redacted. A getter-only `DOMException.message` must not replace the
original timeout with a secondary handler error. A failed cloud request keeps its
full reservation as unknown liability and is retried only as its error
classification allows; an accepted personal attempt whose outcome is unknown is
never sent to the computer again.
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

## Product loops follow the same rule

- A [customer service run](clients-services.md#the-service-run) is told its
  usual effort; no call count or duration refuses, aborts or fails it.
- A [website chat](../plans/2026-10-16-website-chat/api.md)'s automatic replies
  a day tell its managers once and keep sending.
- A [task-set item](task-sets.md) has no step count, output ceiling of its own
  or per-call wall clock. It continues a cut-off answer and blocks only when
  its steps add nothing, its input no longer fits the model, or nothing arrives
  for the shared idle limit.
- The [Agent Designer and newsletter designer](newsletter.md) have no tool
  round count and no output ceiling of their own: each turn asks for the
  model's published completion capacity (`resolveDesignerOutputTokens` through
  `resolveModelOutputTokenCap`, the helper the worker uses), and rounds that
  only repeat themselves end.

## Advisory targets and authoritative receipts

All positive historical technical dimensions are advice, including captured
finite roots. New roots may omit dimensions without a numeric sentinel. Goal
activation and continuations retain every receipt, known usage and root identity;
there is no capacity reset to obtain or exhausted-target state to resume.

Inference/tool reservation serializes identity and live owner admission, then
records requested per-call capacity and measured usage. It never subtracts
cumulative targets from the next request. Missing authoritative usage, an
unconfirmed effect or a provider overrun beyond its actual per-call envelope
retains unknown liability. Unknown liability is metering: it never refuses the
next reservation, suspends a Goal or fails the run, and nothing produces the old
`root_usage_unknown` notice. Cancellation, pause and source authority remain live.
Omitted active deadlines install no timer; helpers and ordinary tools have no
blanket duration timer. Explicit transport contracts still expire independently.

Voice tool counts and call duration are advisory too, in the API and native
client, and no count of calls, reconnects or replies, and no length, refuses or
ends a voice or telephone call. A call lasts as long as its credits fund it: a
phone call reserves the longest time the credits cover (up to Twilio's four
hours) and a browser call renews its prepaid session until UOA has no credit
left. Then the caller hears three beeps a minute before the end and the agent
says goodbye. What ends a call is listed in
[voice calling](voice-calling.md#what-ends-a-call). Complete valid Gmail messages, threads and drafts have no cumulative
HTTP/body or MIME-read allowance; iterative traversal avoids stack exhaustion.
Human-facing mail cards retain bounded previews without refusing the underlying
read. See [connected mailboxes](connected-mailboxes.md).

Wake and call counts per period are metering too; none skips, refuses or delays
an agent's own work. DeepWater turn wakes, document-trigger page wakes, trusted
internal events, `schedule_task`, `check_back_in`, contact-name judgements,
customer screening, chat card text and home suggestions carry no such count;
each area's standard names its remaining guards. Kept, because they protect
people or break machine loops: untrusted events' `subjectWakeLimits`, three
pending reminders per conversation, Clients reply caps, subscriber and MCP mail
rates, public website-chat limits and per-customer service and record caps.

Focused regression: export `DATABASE_URL`, the hosted test encryption ring and
`TZ=UTC`, then run `pnpm exec turbo run test:soft-budgets --filter=@nessie/runtime
--filter=@nessie/team-admin --filter=@nessie/comms-google --filter=@nessie/worker
--filter=@nessie/api --concurrency=2`. Team-admin, worker and API database tests run in that order.
These are server/unit checks; browser/native UI suites never enter CI.

Physical-run takeover is fenced independently of technical caps: its unfinished
inference or tool receipt must settle, or its lease lapse and be adopted, before
the successor resumes. Inference
uses the existing opaque reservation identity to record its physical run, like
tool reservations; no additional budget JSON field is required. Unrelated
children may still run concurrently. A legacy anonymous inference hold remains
conservative at takeover and settles under its original identity.

Local-weights requests bind their usage reservation to the durable model attempt.
Completed local receipts settle before takeover admission. Historical closed
local executions may reconcile from a complete authenticated receipt set using
conservative retained bounds; this never clears unknown external effects. Pure
inline orchestration proven by that reconciliation resumes its existing worker
context without reserving another outer call; nested calls retain their own
admission and effect replay checks. See [local usage recovery](local-ollama-agents.md#usage-recovery-after-a-worker-restart).

The shared accounting-scope lock acquires goal then root locks without parsing
or admitting a budget. Receipt retirement uses that primitive before locking
runs and attempts. Accounting operations retain their original budget and owner
validation; maintenance never creates or repairs an allowance.
