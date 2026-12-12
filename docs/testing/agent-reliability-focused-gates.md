# Agent reliability focused gates

These deterministic gates cover the 28 October reliability changes. Run them
against one committed revision on the centrally assigned Maxis checkout. They
use scripted inference, intercepted fixtures or loopback transport servers;
they do not contact paid providers or establish model quality.

Export an exclusive migrated `DATABASE_URL`, `TZ=UTC`,
`NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION` and `NESSIE_ENCRYPTION_KEY_RING` from the
existing hosted test fixture configuration. Keep the encryption values out of
logs. Run the commands below sequentially with `--concurrency=1`; each package
script also bounds Node's test-file concurrency to one. Turbo builds workspace
dependencies before their tests. Do not invoke package scripts directly or
reuse another agent's database, build output or running service.

| Gate | Included regression areas |
| --- | --- |
| Runtime `test:provider-arguments` | Argument transport corpus, split/interleaved tool deltas, capture completeness/privacy, incomplete text streams, strict UTF-8 decoding, interrupted cached usage, and existing exact-route compatibility, reasoning and continuation wire fixtures |
| Runtime `test:tool-groups` | Catalog load/search/dynamic/navigation contracts and typed Clients/social/newsletter scope schemas |
| Worker `test:tool-groups` | Existing probe/matrix/catalog adapter checks, versioned scorer, held-out fixtures and shared suite factory; the focused TypeScript harness uses built dependency declarations within the 5 GiB heap cap |
| API `test:tool-groups` | Existing routes/custody/storage/model tests, campaigns, canonical finite-policy preparation, compiled suites, runtime source provenance, exact Ledger receipt reads, usage evidence/reconciliation and security boundaries |
| API `test:tool-group-recovery` | PostgreSQL response-loss/replica recovery, immutable campaign funding origins and content-independent retention of the evidence sidecar |
| `test:platform-skills` | Existing publication/policy/catalog/admission checks plus scripted worker behavior over PostgreSQL and personal-input security |
| `test:todo-lifecycle` | Existing persistence/lifecycle checks plus exact title, ordered steps and pending To-do start contract |
| Worker `test:tool-argument-contract` | Actual builtin/executor dispatch, both coercion suites, executor arguments/toolset and PostgreSQL filtered-read/negative-effect checks |
| Worker `test:generic-workers` | Existing bounded-worker pipeline plus scripted prerequisite, handoff, completion review and durable answer acceptance |

```sh
pnpm exec turbo run test:provider-arguments --filter=@nessie/runtime --concurrency=1
pnpm exec turbo run test:tool-groups --filter=@nessie/runtime --filter=@nessie/worker --concurrency=1
pnpm exec turbo run test:tool-groups --filter=@nessie/api --concurrency=1
pnpm exec turbo run test:tool-group-recovery --filter=@nessie/api --concurrency=1
pnpm exec turbo run test:platform-skills --filter=@nessie/knowledge --filter=@nessie/runtime --filter=@nessie/worker --filter=@nessie/api --concurrency=1
pnpm exec turbo run test:todo-lifecycle --filter=@nessie/worker --filter=@nessie/api --concurrency=1
pnpm exec turbo run test:tool-argument-contract --filter=@nessie/worker --concurrency=1
pnpm exec turbo run test:generic-workers --filter=@nessie/worker --concurrency=1
```

The worker database acceptance drives real queue pollers, so its database must
be exclusive and quiet. The usage evidence recovery test intentionally retains
its append-only namespace. Preserve the gate report, then discard the complete
disposable database; never disable immutability triggers or delete evidence to
make teardown succeed. A database test reporting `SKIP` is unverified.

`test:tool-groups` and the new gates pass the database, time zone and hosted
encryption variables through Turbo's strict environment. No gate adds browser
tests to CI or authorizes a native build. Runtime provider compatibility remains
available separately as `test:provider-compatibility`.

## Campaign composition and readiness

Server composition supplies two strict compiled suite manifests: `core-v1`
with 936 selectors and `heldout-v1` with 312. Both pin the actual code-owned
structural rubric version/hash and use the shared intercepted evaluator. The
held-out bank adds its versioned case-bank provenance while preserving the
original task data and expected operations.

The API reconstructs suite definitions itself. Requests cannot supply prompts,
schemas, rubric rules, source revisions, endpoints, credentials or spending
hooks. Runtime source provenance comes only from the deployed server's
`NESSIE_SOURCE_REVISION` resolution. An absent or invalid revision refuses
fresh paid readiness, even if an injected test spending hook would allow it.
Saved attempt and legacy receipt readback remain available without new spending
admission.

Campaign creation requires an explicit immutable CREDIT limit and prepares a
canonical native policy through the existing UOA client. Readback and an
explicit same-ID preparation action recover lost responses. The installed
canonical contract has no independent request-bound atomic fence covering the
complete funding scope. Production preparation and dispatch therefore remain
held; a matching native policy or generic PAYG admission cannot open them.
Positive deterministic fixtures use explicitly paired SCRIPTED dependencies.
An unsupported provider cost bound remains a separate live blocker. See
[campaign funding](tool-group-campaign-funding.md). Deterministic readiness
tests are not live admission, authoritative settlement or permission to issue
paid calls.

Focused results, candidate checks and later live acceptance remain separate.
Record the actual host, source revision, database, passed/skipped counts and
artifact path when each gate runs; this document records commands and coverage,
not a successful test run.
