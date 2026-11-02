# Scripted worker acceptance

`worker/test/db/reliability-worker-acceptance.test.ts` extends the existing
HTTP mock-LLM and PostgreSQL pipeline harness. It executes `executeRunJob`,
the real tool catalog, argument validation, selected-team authority, built-in
newsletter reads, generic-worker admission and execution, delegation fan-in,
completion review and final message persistence. No handler or database result
is replaced with a successful fake.

This is **SCRIPTED execution acceptance**. The fixture supplies each model
decision, worker summary, final answer and accepting review decision. It proves
that those decisions survive the real execution path; it does not prove that
a model understands the Czech request, chooses the right arguments, reasons
from evidence, or judges completion correctly. Real-provider readiness and
post-deployment journeys remain separate acceptance work in the
[reviewed plan](../plans/2026-10-28-agent-reliability-and-skills/overview.md).

The private fixture has an owner, selected team and isolated conversation. It
seeds one draft, one sent campaign and another team's draft. The person also
belongs to that other team, so organisation ownership and membership cannot
accidentally make the selected-team boundary pass.

The scenario checks these boundaries:

1. `newsletter_campaign_list` receives exactly `status: draft`; its persisted
   output contains the draft ID and excludes the sent and other-team IDs.
   A misspelled structural enum fails validation; an explicit other-team
   campaign read fails without revealing its subject.
2. `newsletter_campaign_read` reads the discovered draft and its exact
   subject/content revision before delegation. The original request and
   successful prerequisite remain in the durable working context. The exact
   prerequisite is included in the admitted helper task and its provider input.
3. One `spawn_subtask` assignment admits only the `newsletter` capability.
   The real child reads the same draft, reports its actual run ID, and reaches
   physical completion. Its scoped catalog contains only that capability and
   intrinsic worker operations. Assignment admission alone is insufficient.
4. Reconciliation creates and executes the coordinator continuation. Its input
   contains the original request, verified child summary and durable child ID.
   The completion reviewer receives the proposed final answer and observed
   result; the reopened private conversation contains that exact answer once.
5. Every seeded campaign field remains unchanged. No recipient, reminder or
   newsletter-send job is created, and the child publishes no separate chat
   answer. Terminal queue redelivery and another reconciliation make no new
   provider/tool calls, coordinator continuation or terminal reply.

The test uses an unbound local identity fixture through the existing harness;
it does not create or copy UOA identities, call a real provider, connect an
external mailbox, read production records, use a browser, or send a newsletter.
Temporary instruction bytes live in a disposable OS temporary directory and
are removed with the seeded database scope.

Run the existing worker database suite through Turbo with an exclusive migrated
`DATABASE_URL`, `TZ=UTC`, the hosted fixture encryption ring and
`TURBO_FORCE=true` exported:

```sh
pnpm exec turbo run test --filter=@nessie/worker --concurrency=1
```

The worker's ordinary `test` command includes the existing `test:db` glob,
which discovers this file. There is no new runner or package/Turbo task in
this change. Root may include the file in the integrated focused gate and
coordinates the Maxis database reservation. Writing this fixture does not
claim that it has passed.
