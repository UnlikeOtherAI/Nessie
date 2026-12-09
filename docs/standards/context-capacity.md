# Context capacity and busy model services

Authoritative standard for how a run fits its work to the model's real context
window and what happens when the model service is too busy to answer. The
owner's rule (8 Dec 2026): budgets are soft; nothing stops, refuses or fails
work because a count, a size or a duration crossed a number. Advisory targets
and the run lifecycle stay in [tech-and-run-budgets](tech-and-run-budgets.md);
checkpoints and crash recovery follow [run checkpoints](run-checkpoints.md).

## Fitting work to the real context window

The model's real context window is the only hard limit on what a run carries.
Output admission (`worker/src/run/output-admission.ts`) still stops a run when
the transcript leaves no room for an answer; everything below is fitted to the
window by trimming, compaction or an index, and never refuses or fails work.

- **Agent core instructions** (`AGENTS.md`, `personality.md`). Their estimate
  above `NESSIE_AGENT_CORE_TOKEN_BUDGET` (default 2,000) is advice on the agent
  page (`core.state: 'long'`). Saves, new, resumed and voice runs admit the
  complete files. See [agent documents](agent-documents.md).
- **Loaded tool schemas** (`packages/runtime/src/tool-catalog.ts`). The room is a
  quarter of the model's real window (`catalogSchemaRoom`), half for a capability
  worker. A full room releases the least recently used operations (a load or a
  call counts as use) instead of refusing; only an operation larger than the
  whole room is left out (`schema_too_large`). Discovery and the capability
  directory never refuse: the directory shortens briefs, then lists IDs and
  points to `list`. Each change to the loaded set still voids the provider's
  cached prefix, which is why the room is wide and releases happen only when it
  is full. See [personal-assistant tools](personal-assistant-tools.md) and
  [generic workers](generic-workers.md).
- **Always-loaded skills.** Their roots share a quarter of the estimated input
  window with no fixed ceiling. A root that does not fit is named for an
  on-demand `skill_read` before work, never a failure. See
  [platform skills](platform-skills.md).
- **Run evidence.** The 32 MB evidence allowance retires the oldest originals,
  keeps a tool original that cannot fit as its receipts only, and keeps the
  live view's own archives past it. Working views and inline checkpoints are
  metered, not capped; a call's own originals keep the newest 32 MB. See
  [working context](working-context.md).
- **Automatic continuations** continue while each run makes progress (below).

Kept on purpose: output admission and the real window, the discovery
no-progress review, tool-result presentation caps, inference retries,
`MAX_REVIEWS_WITHOUT_WORK`, loop detection, the per-tool failure breaker, the
busy-thread wait of an automatic continuation, the pause after three
condensations with nothing new saved (below), and refusing to store a tool
original that cannot be safely redacted.

## Saving and condensing

A run condenses its context only when the whole request nears the model's
real window, and it saves its work first. Written after the 8 December 2026
Sales Director run, which condensed every few minutes, lost its unsaved
emails each time and spent four hours redoing the same research.

**The save line** (`worker/src/run/context-pressure.ts`). The measured request
is the provider's own count of the last main call's input (`inputTokens +
cacheReadTokens + cacheWriteTokens`, which already holds the tool schemas)
plus a chars/4 estimate of everything appended since, divided by 0.85. The
first call, and the first after a condensation, is the whole request
(transcript, schemas and projected instructions) estimated the same way. The
0.85 margin applies to estimates only, never to the window. The save turn
starts when the measure reaches `min(0.90 × window, window − answer room −
6,000)`; the answer room is 4,000 tokens on a hosted run (which reports no
output limit) and the lane's reported maximum, up to 8,000, on a local one.
That is 115,200 tokens on a 128k model and 945,000 on gpt-6.1-sol. Two
iterations always pass between condensations.

**The save turn** (`worker/src/run/save-turn.ts`,
`loop-context-pressure.ts`). The run's next turn opens with one notice naming
only the save tools it holds: `context_view` action `plan`, and
`clients_message_prepare` when loaded. It asks for about 2,000 tokens of
output; the real window bounds it, and no `max_tokens` cap is set, because a
cut tool call would spend the run's one length recovery
(`output-finalization.ts`) and a second would end the run. Reads in the save
turn still run: their whole result is retained as evidence, and the model
sees its handle, fetch time and first 1,000 characters. Condensation follows
straight after. When the measure already passes `window − 4,000`, the run
condenses first and the save turn follows inside the rebuilt context. A run
without a context controller condenses at the line with no save turn.

**What survives.** A condensation keeps the protected instructions and
request, the note, the recent tail, and one block holding the run's work log
and plan, rebuilt only at condensation so the cached prefix holds between
them ([working context](working-context.md#work-log-and-plan)). The note is
written by the utility model, and its input is bounded to that model's own
window (`noteInputBound`): on a 1.05M-token run the newest steps that fit are
summarised and the rest stay retained evidence that the work log lists, with
every source URL still carried in the note.

**Overflow is never silent.** When the provider reports a context overflow,
or the pre-dispatch check finds the admitted request above `window − answer
room` (`ContextManifestError` `capacity`), the run saves its log and plan and
condenses with its note, then asks the same call again
(`inference-retry.ts`). `trimConversationToFit` is never used for this. A
credit refusal classifies first and fails the run as
[payment admission](payment-admission.md) requires. Two condensations that
still leave the request too large mean it cannot fit the real window, the
provider's own maximum, and the call fails.

**No progress.** A condensation closes an epoch of the work log. An epoch
made progress when it saved something (an Outbox item, a changed item), ticked
a plan step, or reached a target no earlier epoch had; a repeat read and a
catalog miss are not progress. After two empty condensations in a row the run
gets a notice and the existing discovery review's verdict. After three it
pauses at a resumable checkpoint, the `paused` notice with reason
`no_progress` tells the person, and its `run.paused` event carries the reason.
No automatic continuation restarts it: a pause is never auto-continued. A
person's Continue or reply carries the log and plan on and starts the count
again. The count is never a budget: it measures saved work, not calls,
tokens or time.

## A busy model service is a wait, never a failure

A model service that says "not now" in so many words is waited for: an
overloaded answer (503, 529, Ledger's "Provider admission interrupted before
dispatch", an `overloaded` error) or a 429 or 5xx that carries `Retry-After`
(kept on the provider error as `retryAfterMs`). The inference call first
retries a few times within seconds (`worker/src/run/inference-retry.ts`). When
those are spent, the run does not fail: `waitForProvider`
(`worker/src/run/execute/provider-wait.ts`) turns the error into a
`QueueRetryAfterError` with reason `provider_overloaded`. The run keeps its
`running` status, hands its executor claim back at its crash checkpoint, and the
queue makes its job visible again after a delay that starts at one minute and
doubles to fifteen, or later when the service named a later time, without using
up the job's retry budget. It then resumes from the boundary before the refused
call, interactive and unattended runs alike, exactly as it does after a worker
restart. Each wait writes a `run.provider_wait` task event with its reason,
delay, resume time and when the unbroken wait began.

Everything else takes the ordinary quick retries and then fails, so a request
the service will never accept cannot keep a run waiting for ever: a plain 500,
a 429 without a retry time, credentials, permissions, billing and credit
refusals, a Ledger 503 that names a missing upstream key or billing
configuration, a rejected request, and any error that merely mentions a status
without coming from the model service.

- **Stop and Pause act at once.** The cancel and pause services bring the
  waiting run's delayed job forward (`wakeDelayedRunJob` in `@nessie/db`), so
  its claim ends it, or it resumes and pauses at its first boundary.
- **No credit is held while waiting.** Nessie takes no credit hold at run
  admission (credit caps are advice); a refused call's root reservation is
  local metering, and Ledger's per-request bound ends with the request.
- **No time limit ends the wait.** After two hours without a break
  (`LONG_PROVIDER_WAIT_MS`) the person the run works for, or the agent's owner
  for a run nobody started, is told once: a `provider_wait` notice in the run's
  conversation and a mention alert pointing at it
  (`worker/src/run/execute/provider-wait-notice.ts`). The run keeps waiting.

The `overloaded` failure notice key stays, so older messages still render.
Focused check: `test:run-recovery` on `@nessie/worker`.

## Automatic continuations

A non-interactive run that stopped (today the real window leaving no output
room, or a funding hold) is continued from its checkpoint by a fresh run
whenever the stopped run called at least one tool (`shouldAutoContinue`,
`madeProgress` in `worker/src/run/execute/continuation.ts`). A run that stopped
without calling a tool would stop the same way again, so its checkpoint waits
for a Continue press or reply. No generation count ends the chain:
`NESSIE_RUN_AUTO_CONTINUATIONS` is ignored. A person's Stop or Pause, loop
detection and the per-tool failure breaker still apply inside every run. A
Goal's runs need progress too: a goal-bound run continues, even from a live
turn, only after calling a tool. Any other interactive run never
auto-continues; it offers Continue.

## Focused checks

Focused checks: `test:context-state`, `test:context-evidence` and
`test:run-recovery` on `@nessie/worker`, `test:tool-groups` on
`@nessie/runtime`, and the worker and knowledge unit tests for skills and agent
core, with `DATABASE_URL` exported for the database suites.
`test:context-state` replays the 8 December run (`test/db/compaction-replay.test.ts`):
30 venues on a 128k window through the real controller, with retired evidence
and a fetch in the save turn. No page reaches the network twice, the to-do
search happens at most once, 30 Outbox items carry findings, requests between
condensations only append, and a run that saves nothing pauses after three
empty condensations. `context-pressure.test.ts` covers the save line on 128k and
1.05M windows.
