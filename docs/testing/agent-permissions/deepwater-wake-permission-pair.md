# DeepWater queued wake and ordinary research access

The paired fixture measures this full inventory key.

```json
["17.24","worker-run","original-agent-with-current-source-authority","reauthorize-research-parent-before-protected-effect","resume","origin-research-conversation"]
```

The fixture creates one synthetic UOA-bound requester, a private source room and an agent-origin brief. The watch reads a scripted settled planner turn, writes the managed Trigger delivery and queues one wake. The paired arms then check the same requester, research and private source through the authenticated research GET and the queued wake admission check.

| Private-room grant | Ordinary GET | Queued wake admission |
| --- | --- | --- |
| Current | HTTP 200 with the synthetic research marker | `admitted` |
| Revoked | HTTP 404 without the marker. An independent query confirms the research still exists. | `cancelled` |

The admission collector uses the fixture channel and database-clock interval to select persisted rows. It calibrates the capture against the known seeded parent Trigger and delivery, then checks the wake occurrence, its admitted generation, parent and root contributors, the verified responsible subject and effective requester. The API and wake decisions and the admission snapshot are retained separately. The wake runs only through its pre-execution decision. The fixture invokes zero inference calls, leaves `run.execute` undispatched and makes no physical-start or model-output claim. Completion, failure, refusal, unconfirmed-start and notice cases have separate tests.

## Run on Maxis

Use the coordinated Maxis checkout with locked dependencies, the required workspace packages built for the checked-out revision, and a migrated, exclusive disposable PostgreSQL database already listening on loopback. Keep other workers off this database. Set `DATABASE_URL` to its existing connection string. Set the encryption variables to the existing synthetic fixture configuration if the checkout requires them. Use a clean committed checkout and an ignored or external output directory.

From the repository root in PowerShell on Maxis:

```powershell
$env:NESSIE_DEEPWATER_FIXTURE_DB = 'name_of_existing_disposable_fixture_database'
$env:NESSIE_PRODUCER_EVIDENCE = Join-Path (Get-Location) '.artifacts/deepwater-wake-pair'
$deepWaterLoopbackGuard = Join-Path (Get-Location) 'scripts/agent-permissions/loopback-only.cjs'
Push-Location api
try {
    node --require $deepWaterLoopbackGuard --import tsx --test --test-timeout=180000 test/fixtures/deepwater-wake-permission-pair.ts
    if ($LASTEXITCODE -ne 0) { throw 'DeepWater wake fixture failed' }
} finally {
    Pop-Location
}
```

Each run creates new evidence folders for the case plan and raw decisions, and for the database scope and admission snapshot. Preserve those folders with the TAP output and exact revision. These artifacts establish the measured boundaries above. The full-case scorer also requires calibrated physical-start and effect observations beyond this command.
