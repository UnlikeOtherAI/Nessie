# Verify permissions at every agent entry

## Invariants

- Every independent agent start requires an admitted Trigger and a verified responsible person (stable UOA subject on UOA-bound installs; stable local ID without an IdP).
- Preserve `configuredBy`, `invokedBy`, authenticated source, effective principal, and root/parent occurrences across delegation, retries, and restarts (deliberate restarts also record requester).
- Recheck live rights at each protected effect. Service-only agent starts are refused; legacy work with unverifiable attribution is held until a verified person initiates a linked action.
- Unattended personal-data publication requires a separate revocable grant for exact source, transformation, cadence, team, and destination. Post-commit, the snapshot and permitted quotes follow destination access/retention without granting the original, omitted fields, credentials, private chats, or future values.
- For each entry, execute the same protected operation via its authenticated REST API and via the actual agent using identical verified principal, selected team, task scope, and resource grant — one permitted fixture and one equivalent restricted fixture (test invoke rights separately so the denied resource arm reaches its resource check).

## Integrated suite & scoring

| Action | Command | Notes |
|---|---|---|
| Show planned vs missing adapters | `pnpm test:permissions --plan` | Writes `coverage.json`; no Postgres or worker build needed. |
| Run integrated candidate | `pnpm test:permissions` | Needs Node 24, Python 3.11+, Docker (`PERMISSION_SUITE_WSL_DOCKER` on Windows WSL). Builds worker once; clones fresh migrated DBs; outputs under `.artifacts/permissions-suite-*`. |
| Check reviewed inventory | `pnpm test:permissions --inventory <inventory.json> <sha256>` | Exit `0` = pass, `1` = failure/error, `2` = incomplete coverage. |
| Offline batch replay | `node scripts/agent-permissions/score-batches.mjs <manifest.json> <sha256>` | Extract `scorer-inputs.tar.gz` first; needs Node + checkout only. |
| Score single capture | `node scripts/agent-permissions/score.mjs inventory.json <INV_SHA> plan.json <PLAN_SHA> captures/index.json <IDX_SHA>` | Exit `0` = full calibrated match; `1` = mismatch; `2` = missing/stale/unverified. |
| Capture DB admissions | `node api/test/fixtures/capture-permission-admissions.mjs scope.json admissions.json` | Freeze `sourceRevision`, `organizationId`, `teamId`, `channelIds`, UTC `start`/`end` in `scope.json`. |

## Protocol: freeze & observe

1. **Freeze cases:** Reconcile routes, worker subscriptions, starts, continuations, and output effects against [agent-permissions/README.md](agent-permissions/README.md) across 6 dimensions (`entry`, `transport`, `principalMode`, `operation`, `stage`, `audience`). Second owner freezes keys + SHA-256 against exact product revision.
2. **Freeze plan:** One plan row per key with unique attempt tags, team, fixture/grant revisions, `taskScope`, principal, equivalent targets, expected physical start count, and SHA-256 of expected allow result/effect (see [score.test.mjs](../../scripts/agent-permissions/score.test.mjs)).
3. **Collect with 6 calibrated observers:** Capture API decision/effect, agent decision/effect, physical starts, and DB admissions independently on disposable synthetic records. Calibrate each observer with an independent marker before the attempt and keep active until settlement. Admission denial expects `0` starts; resource denial on an admitted agent expects `1` start + `0` forbidden effects/bytes.

## Focused runnable probes

| Family / Entry | Command / Suite | Env / Prerequisites |
|---|---|---|
| Loopback transport guard | `node --require ./scripts/agent-permissions/loopback-only.cjs --test scripts/agent-permissions/loopback-only.test.mjs` and `... --import tsx --test scripts/agent-permissions/model-transport.test.mjs` | External networking disabled; set `NODE_OPTIONS="--require=<abs>/scripts/agent-permissions/loopback-only.cjs"` for mixed worker fixtures (`NESSIE_MANUAL_TRIGGER_WORKER_FIXTURE=1` for Run now). |
| Non-UTC admission observer calibration | Start disposable `pgvector/pgvector:pg16`, migrate, create read-only `admission_observer` (`TimeZone='America/Los_Angeles'`), run `node api/test/fixtures/calibrate-permission-admissions-utc.mjs` | `DATABASE_URL` + `ADMISSION_OBSERVER_DATABASE_URL`; returns runs at `11:00:00.000Z` & `11:00:59.999Z`, excludes `-1ms` & `11:01:00.000Z`. |
| Scheduled, webhook & event page/attachment reads (`03.01`, `05.01`, `06.01`, `07.01`) | `pnpm --filter @nessie/worker exec node --import tsx --test test-harness/trigger-resource-evidence.eval.ts` | Disposable DB `private_trigger_evidence_test`, `NESSIE_TRIGGER_RESOURCE_EVIDENCE=<abs>`. Toggles: `NESSIE_TRIGGER_RESOURCE_MANUAL=1` (`03.01`), `NESSIE_TRIGGER_RESOURCE_SPACE_VISIBILITY=channel`, `NESSIE_TRIGGER_RESOURCE_ATTACHMENT=1` (+ `--import ../scripts/agent-permissions/observe-worker-page-reader.mjs`), `NESSIE_TRIGGER_RESOURCE_WAIT_FOR_OBSERVER=1`. |
| Interval, one-off, retry & pending recovery (`05.02`–`05.07`) | `pnpm --filter @nessie/worker exec node --import tsx --test test-harness/scheduled-trigger-resource-evidence.eval.ts` | Same DB & evidence prerequisites. |
| Event publisher & webhooks (`06.03`, `06.04`, `07.02`) | `pnpm --filter @nessie/worker exec node --import tsx --test test-harness/workflow-event-publisher-evidence.eval.ts`, `sentry-trigger-resource-evidence.eval.ts`, `workflow-webhook-evidence.eval.ts` | Disposable DB + fresh evidence folder. Also [sentry-triage-tools.test.ts](../../worker/test/db/sentry-triage-tools.test.ts), [event-publisher-admission.mjs](../../scripts/agent-permissions/event-publisher-admission.mjs). |
| Concurrent ordinary chats | `bash scripts/agent-permissions/run-ordinary-chat-wide.sh 50` | Prepared Linux/WSL checkout. |
| Concurrent private page batch (90 cases) | `pnpm --filter @nessie/api exec node --import tsx --test test/fixtures/permission-page-batch.eval.ts` | Loopback guard in `NODE_OPTIONS`, DB `permission_page_batch_test`, `NESSIE_PERMISSION_PAGE_BATCH_EVIDENCE=<abs>`, optional `NESSIE_PERMISSION_PAGE_COMPARE_SERIAL=1`. |
| Explicit human launches (`04.01` To-do Run now, `04.04` Computer New session, `04.05` BuildMe→PA, `04.07` Board→PM, `04.08` Designer→Chat, `04.09` Mailbox→Agent) | `pnpm --filter @nessie/worker exec node --import tsx --test test-harness/explicit-resource-evidence.eval.ts` then `node scripts/agent-permissions/explicit-launch-report.mjs RAW_DIR NEW_DIR [EXACT_HEAD_CENSUS]` | DB `explicit_resource_evidence_test`, `NESSIE_EXPLICIT_EVIDENCE=<abs>`, optional `NESSIE_EXPLICIT_ENTRY=<key>`, `NESSIE_EXPLICIT_HANDOFF=1` + `NESSIE_EXPLICIT_PRODUCT_REVISION=<sha>` (`04.08`/`04.09`), or `NESSIE_EXPLICIT_PROSPECTIVE_PAGES=1` (`04.01`/`04.05`/`04.07`). |
| Trigger visibility, chat/voice, channel policy & weekly publication | [trigger-resource-permissions.test.ts](../../worker/test/db/trigger-resource-permissions.test.ts), [trigger-visibility-routes.test.ts](../../api/test/trigger-visibility-routes.test.ts), [independent-run-admission.test.ts](../../packages/db/test/independent-run-admission.test.ts), [conversation-voice-admission.test.ts](../../packages/db/test/conversation-voice-admission.test.ts), [thread-steering.test.ts](../../packages/db/test/thread-steering.test.ts), [channel-policy-coverage.md](agent-permissions/channel-policy-coverage.md), [weekly-publication.md](../../api/test/fixtures/weekly-publication.md) | Weekly publication tests 168h rolling window (Wed 09:00 Europe/London, DST transition 2027-10-27 / 2027-11-03 → counts 17 / 29 / 30), revocation pre-read / pre-commit / post-commit, and quote reuse after withdrawal. |
