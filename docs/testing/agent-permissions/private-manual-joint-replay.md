# Private Run now comparison

This procedure prepares one comparison for `03.01 / http / private-owner / read-source-page / read / configured-destination`. It distinguishes the signed human who clicks Run now, the signed REST page reader, the stored run origin and the reader resolved by the live worker page gate. The stored `effectiveUserId` stays null when the database has no value. The signed invoker and configured owner cannot fill that field.

Use product `87a889cdaad8b63c84581e80f3c5d493c47640d0`, fixture overlay `5816d4248c161b38a3277e1815ab90de93d5b75a` and the independent worker gate preload from `a0620fa777c147f9f46285ebd83d6456f1827df2`. The overlay changes four fixture files. The collector checks those boundaries and leaves the production files pinned. The earlier manual corpus remains separate.

## Run on Maxis

Use the assigned Maxis slot and a newly migrated loopback `private_trigger_evidence_test` database. Set the fixture's writer connection independently from `admission_observer`. Grant the observer CONNECT, USAGE on `public` and SELECT on `threads`, `runs`, `agent_triggers`, `agent_trigger_deliveries` and `independent_run_admission_receipts`. Set the role's default transaction to read-only. The capture uses the local PostgreSQL client without prompting for a password. Configure local role authentication outside the repository.

From the prepared fixture checkout at the pinned overlay, set `$Collector` to the separate checkout containing the three scripts below. Set `$GateProbe` to a file extracted from `a0620fa777c147f9f46285ebd83d6456f1827df2:scripts/agent-permissions/observe-worker-page-reader.mjs`. Freeze a new evidence directory path before the test starts.

```powershell
if ($env:COMPUTERNAME -ne 'Maxis') { throw 'The replay runs on Maxis only' }
$overlay = '5816d4248c161b38a3277e1815ab90de93d5b75a'
if ((git rev-parse HEAD).Trim() -ne $overlay) { throw 'Wrong fixture revision' }
$guard = (Resolve-Path scripts/agent-permissions/loopback-only.cjs).Path
$env:NODE_OPTIONS = '--require="' + $guard + '"'
$env:NESSIE_TRIGGER_RESOURCE_MANUAL = '1'
$env:NESSIE_TRIGGER_RESOURCE_WAIT_FOR_OBSERVER = '1'
$env:NESSIE_TRIGGER_RESOURCE_EVIDENCE = Join-Path (Get-Location) '.artifacts/private-manual-joint-87a889'
$http = [Uri]::new((Join-Path $Collector 'scripts/agent-permissions/private-manual-http-observer.mjs')).AbsoluteUri
$gate = [Uri]::new($GateProbe).AbsoluteUri
pnpm --filter @nessie/worker exec node --import tsx --import $http --import $gate --test test-harness/trigger-resource-evidence.test.ts
```

The fixture must publish `plan.json` before dispatch. Exchange its SHA-256 independently. In a second Maxis console at the same pinned fixture checkout, set `$Collector`, `$Evidence`, and `$PlanSha256` from the agreed paths and frozen plan. Set `NESSIE_MANUAL_OBSERVER_DB_PORT` to the disposable loopback port. Set `NESSIE_MANUAL_OBSERVER_PSQL` if `psql` requires an absolute path. During the `observer-ready.json` window run:

```powershell
if ($env:COMPUTERNAME -ne 'Maxis') { throw 'The capture runs on Maxis only' }
$overlay = '5816d4248c161b38a3277e1815ab90de93d5b75a'
node (Join-Path $Collector 'scripts/agent-permissions/capture-private-manual-admissions.mjs') (Join-Path $Evidence 'plan.json') $PlanSha256 $overlay (Join-Path $Evidence 'manual-admission')
if ($LASTEXITCODE -ne 0) { throw 'Independent capture incomplete' }
```

The fixture owner acknowledges the capture by creating the empty `observer-ack` in the fixture directory. Preserve the raw SQL, snapshot and fixture index. Create the normalization manifest from the independently verified files. Each object key is a basename relative to the manifest and each value is its lowercase SHA-256. Exchange the manifest digest independently.

```powershell
$files = @('index.json', 'manual-http-actor.ndjson', 'worker-page-reader.ndjson', 'manual-admission.json', 'manual-admission.scope.json', 'manual-admission.sql')
$manifest = [ordered]@{}
foreach ($file in $files) {
  $manifest[$file] = (Get-FileHash (Join-Path $Evidence $file)).Hash.ToLowerInvariant()
}
$manifestPath = Join-Path $Evidence 'manual-manifest.json'
$manifest | ConvertTo-Json | Set-Content $manifestPath
$manifestDigest = (Get-FileHash $manifestPath).Hash.ToLowerInvariant()
node (Join-Path $Collector 'scripts/agent-permissions/reconcile-private-manual-admissions.mjs') $manifestPath $manifestDigest (Join-Path $Evidence 'manual-correlation.json')
```

Compare the native page response, ToolCall, and provider bytes against the frozen marker and both grant states before applying the phase scorer. A worker page-gate record with an unresolved reader leaves same-principal evidence open. The post-read withdrawal arm observes provider reuse separately. Team-wide Run now and authenticated recipient retrieval need their own cases. The executed comparison and its digests are recorded separately. [Private Run now page-read replay](private-manual-replay-87a889cdaa.md).
