# Bounded context mechanism pilot

This machine-only evaluation uses `worker/test-harness/context-pilot/run.ts`, the
shared pipeline fixture, the real queue admission and `executeRunJob`. It links
an in-memory Kimi subscription through the canonical funding service. There is
no benchmark-specific inference loop, alternate tool implementation or copied
credential file. Run it on the development build host with an isolated local
database whose name begins `nessie_context_pilot_` and current migrations.

After the normal dependency build, typecheck the harness with
`pnpm --filter @nessie/worker exec tsc --noEmit -p tsconfig.context-pilot.json`.
Run `pnpm --filter @nessie/worker exec tsx test-harness/context-pilot/run.ts
<absolute-report-path>` with `DATABASE_URL` exported. Supply a JSON object with
`apiKey` on standard input from the host credential store; never put it in the
command, repository, shell history or report. Save reports outside worktrees.

The frozen fixture asks for exact current release facts from four synthetic
documents, including rejected historical proposals. Both modes receive identical
instructions and source IDs. The second pair reverses mode order. Each of K3 and
K2.8 uses high reasoning, a maximum of 24 physical inference calls, 300,000 total
input/output tokens and 64 tools; the whole invocation stops after 20 minutes.
Existing run bounds and the shared root authority enforce the allowance. A failed
outcome stops further trials on that model. Cleanup removes only its own fixture
scope after exporting observations; incomplete cleanup fails the command.

The independent oracle verifies exact identifiers and actual source page IDs.
Reports include persisted wire fingerprints, invocation IDs, cache read/write
tokens, output tokens, latency, protected-assignment checks, current source
authorization and retrieval/hash checks through the canonical evidence reader.
No raw credentials or provider payloads are exported. The selected native route
must match the model's actual wire receipt before comparing results.

This is an integration/mechanism probe: it deliberately asks the model to inspect
and, where enabled, edit its context. Two repeated pairs on two models from one
provider do not establish a quality improvement, universal model compatibility,
monetary savings or replication of the CLM paper. Subscription usage is reported
as unpriced quota tokens. Learning stays disabled and no candidate is activated.
The separately tested context-policy experiment service owns training isolation,
repeated development/heldout gates, full economics, activation and rollback.
