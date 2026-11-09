# Runs, budgets and recovery

Native voice provisioning proof, live UOA selected-team admission, retryable
voice-hook outages and both assistant-reply disclosure lanes use
`test:voice-authority` through Turbo on API, runtime and team-admin with an
exclusive migrated `DATABASE_URL`; see [voice authority](../voice-authority.md).

Project-optional billing admission and null-safe root proof use `test:run-billing-origin` on API, runtime and worker through Turbo with `DATABASE_URL` exported; see [run budgets](../../standards/tech-and-run-budgets.md).

Fenced takeover of abandoned root reservations and checkpoint recovery use
`test:run-recovery` through Turbo with an exclusive migrated `DATABASE_URL`; see
[run budgets](../../standards/tech-and-run-budgets.md).

Local inference usage reconciliation and automatic recovery use worker
`test:local-usage-recovery` through Turbo with an exclusive migrated
`DATABASE_URL`; see [local model recovery](../../standards/local-ollama-agents.md#usage-recovery-after-a-worker-restart).

Transport retention uses API `test:local-inference-retention` through Turbo with
an exported migrated `DATABASE_URL`. Its scoped database cases cover active work,
legacy and invocation usage, queued delivery, closed roots, the post-closure
hour, orphan cleanup and a concurrent resume. It does not run mail triage or
invoke a model.

The memory block budget, its packer and caps, the per-section prompt telemetry
and the prompt-size gate run with `pnpm exec turbo run test:prompt-budget
--filter=@nessie/worker` (no database). A failing ceiling names the adapter and
its delta; raise it in `worker/test/fixtures/prompt-budget.json` only in the
change that grows it. The Timing rows render in the admin's local
`run-timing-section` UI test; see [run budgets](../../standards/tech-and-run-budgets.md).

Durable composer sends, transactional agent wakes and same-key retry follow
[message recovery](../message-recovery.md); run `test:context-integration`
through Turbo with `DATABASE_URL` exported.

Workflow admission, durable approval delivery and maintenance shutdown use `test:workflow-delivery`; narrow consumer gates are `test:workflow-completion-recovery` and `test:workflow-authoring-recovery`, with an exclusive migrated `DATABASE_URL`; see [the recovery delivery contract](../../plans/2026-10-15-remediation-recovery-delivery.md).

Working-run steering records use the focused `test:thought-steering` Turbo gate
with exported `DATABASE_URL` and the CI test encryption ring; see
[working-run messages](../../standards/working-run-messages.md).

App-connection continuation fairness uses `test:app-recovery-sweep` through Turbo with an exclusive migrated `DATABASE_URL`; see [recovery sweep verification](../app-recovery-sweep.md).

Saved-actor app recovery authority and admitted-team probe propagation use
`test:app-recovery-delivery` on API/MCP-manage/worker through normal Turbo;
see [the bounded recovery delivery](../app-recovery-delivery.md) for exact selection
and pending acceptance. This gate does not repeat the fairness sweep.
