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
busy-thread wait of an automatic continuation, and refusing to store a tool
original that cannot be safely redacted.

## A busy model service is a wait, never a failure

A model service that answers "overloaded", "try later" (a 5xx, 529 or 429 it
says itself) or a personal computer that is restarting has said "not now". The
inference call first retries a few times within seconds
(`worker/src/run/inference-retry.ts`). When those are spent, the run does not
fail: `waitForProvider` (`worker/src/run/execute/provider-wait.ts`) turns the
error into a `QueueRetryAfterError` with reason `provider_overloaded`. The run
keeps its `running` status, hands its executor claim back at its crash
checkpoint, and the queue makes its job visible again after a delay that starts
at one minute and doubles to fifteen, without using up the job's retry budget
and with no count that ends the wait. It then resumes from the boundary before
the refused call, interactive and unattended runs alike, exactly as it does
after a worker restart. Each wait writes a `run.provider_wait` task event with
its reason, delay and resume time. A person's Stop or Pause takes effect when
the run next resumes. Real refusals keep failing: credentials, permissions,
billing and credit refusals, a Ledger 503 that names a missing upstream key or
billing configuration, a rejected request, and any error that merely mentions
a status without coming from the model service. The `overloaded` notice key
stays, so older messages still render. Focused check:
`test:run-recovery` on `@nessie/worker`.

## Automatic continuations

A non-interactive run that stopped (today the real window leaving no output
room, or a funding hold) is continued from its checkpoint by a fresh run
whenever the stopped run called at least one tool (`shouldAutoContinue`,
`madeProgress` in `worker/src/run/execute/continuation.ts`). A run that stopped
without calling a tool would stop the same way again, so its checkpoint waits
for a Continue press or reply. No generation count ends the chain:
`NESSIE_RUN_AUTO_CONTINUATIONS` is ignored. A person's Stop or Pause, loop
detection and the per-tool failure breaker still apply inside every run, and a
Goal keeps its own turn accounting and no-progress suspension. An interactive
run never auto-continues; it offers Continue.

## Focused checks

Focused checks: `test:context-state`, `test:context-evidence` and
`test:run-recovery` on `@nessie/worker`, `test:tool-groups` on
`@nessie/runtime`, and the worker and knowledge unit tests for skills and agent
core, with `DATABASE_URL` exported for the database suites.
