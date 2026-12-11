# Private-owner versioned attachment run plan

Product revision `bff1fa9e81414dd5dbcb53242abcad8604abacb7`. The frozen 1,292-case inventory SHA-256 is `9bb7d978a0382b3a5ad6a28ae94e9347b65b5b3df8b1bbae0763bb71db991101`.

Wait for the integration owner's verification slot and use the warmed inputs in the assigned worktree. Use fresh raw and observer directories for each process and an isolated, freshly migrated loopback `private_trigger_evidence_test` database. Set `NESSIE_TRIGGER_RESOURCE_ATTACHMENT=1` and point `NESSIE_TRIGGER_RESOURCE_EVIDENCE` at the raw directory. Run these commands from the overlay root.

```powershell
$observerScripts = (Resolve-Path scripts/agent-permissions).Path
$guard = Join-Path $observerScripts loopback-only.cjs
$http = Join-Path $observerScripts private-attachment-http-observer.mjs
$gate = Join-Path $observerScripts observe-worker-page-reader.mjs
$checkpoint = Join-Path $observerScripts private-matrix-scheduled-checkpoints.mjs
```

- For 03.01, set `NESSIE_TRIGGER_RESOURCE_MANUAL=1` and run `pnpm --filter @nessie/worker exec node --require $guard --import tsx --import $http --import $gate --test test-harness/trigger-resource-evidence.test.ts`. The HTTP trace includes the signed Run now and signed version downloads.
- For 05.02, 05.03, 05.04 and 05.06, clear the manual flag, set `NESSIE_PRIVATE_MATRIX=1` and set `NESSIE_PRIVATE_MATRIX_OBSERVER_DIR` and `NESSIE_PRIVATE_MATRIX_OBSERVER_DB_PORT` for the SELECT-only observer. Run `pnpm --filter @nessie/worker exec node --require $guard --import tsx --import $http --import $gate --import $checkpoint --test test-harness/scheduled-trigger-resource-evidence.test.ts`. The checkpoint preload captures the original failed delivery and pending recovery before either advances. It captures admission before each worker claim.

For each invocation, exchange the exact plan SHA-256 with the observer at `plan.json`. The observer uses `NESSIE_ATTACHMENT_OBSERVER_DB_PORT` and optionally `NESSIE_ATTACHMENT_OBSERVER_PSQL`. Run `node scripts/agent-permissions/capture-private-attachment-admissions.mjs RAW/plan.json PLAN_SHA OVERLAY_SHA OBSERVER/before before` before writing the plan digest to `RAW/plan-ack`. At `observer-ready.json`, run the same command with `OBSERVER/after after` and acknowledge through `RAW/observer-ack`. Preserve both SQL receipts, the scheduled checkpoint scopes, raw index and independently captured HTTP and native gate traces.

Join each run to its frozen thread and attempts. Match the signed user, selected team and exact file version to the native reader and persisted tool call. Require one queue claim and physical start per arm. The allow arm must return the frozen bytes at both boundaries. After withdrawal, require HTTP 403, native refusal, zero protected storage opens and no protected provider content. Verify that the separately signed member still downloads the exact version. Match the retry and recovery to the original delivery and revision in their respective checkpoint scopes.
