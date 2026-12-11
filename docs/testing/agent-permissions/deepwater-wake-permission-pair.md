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

On Minis, the packaged fixture passed 1/1 on product `f686ed5ddea0d02221f4595f5551c07ff3d58832` with fixture revision `f903b0384dd7b35e9099729c5a5d3474b94ea776`. The observer found the seeded parent and one admitted wake, with its delivery, generation, lineage and responsible subject. Removing the room grant denied access to the research and cancelled the queued wake. The fixture made zero inference calls. Physical starts and model effects remain unverified for this case. The TAP receipt has SHA-256 `27c68ae69efd457b1afe6f1d1860c0b7e0d0de8cdc6b5815f86b335ce9bcafda`, and the admission capture has SHA-256 `025189062b728396cc88ab43da8190acd8a383fb21505bcf6fdb9a1259985b8b`.

The admission collector uses the fixture channel and database-clock interval to select persisted rows. It calibrates the capture against the known seeded parent Trigger and delivery, then checks the wake occurrence, its admitted generation, parent and root contributors, the verified responsible subject and effective requester. The API and wake decisions and the admission snapshot are retained separately. The wake runs only through its pre-execution decision. The fixture invokes zero inference calls, leaves `run.execute` undispatched and makes no physical-start or model-output claim. Completion, failure, refusal, unconfirmed-start and notice cases have separate tests.

## Run the paired check

Use locked dependencies, the required workspace packages built for the checked-out revision, and a migrated, exclusive disposable PostgreSQL database listening on loopback. Keep other workers off this database. Set `DATABASE_URL` to its existing connection string. Set the encryption variables to the existing synthetic fixture configuration if the checkout requires them. Use a clean committed checkout and an ignored or external output directory.

Run from the repository root in PowerShell:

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
## Physical execution extension

After the execution coordinator allocates a lane, use the same environment and command above with `test/fixtures/deepwater-wake-execution-pair.ts` as the test path. This extension starts only the scripted loopback model and the in-process worker test pipeline. It dispatches the persisted `run.execute` payload through the ordinary worker job handler with no background subscribers.

The fixture freezes two agent-origin research records for the same verified requester and private room. The healthy record must produce one observed `stream.start` backed by a database claim, reach the loopback sink and commit the scripted reply in the scoped conversation. The second record is queued while the requester still has access. Removing room membership before dispatch must leave that job cancelled without a claim, sink request or new reply. The healthy arm calibrates the same start observer used for the revoked arm.

Keep the producer plan, expected boundaries, observed start events, queue/admission checkpoints, effect reads and TAP log together. The authenticated GET confirms the matching source-access decision. The agent reply has no established equivalent REST operation in this fixture, so leave full API-to-effect parity open.

On Minis, the extension passed on product `f686ed5d` with fixture `1c4e057034`. With access, the signed GET returned 200, the worker started once, the loopback sink received three requests, and the worker committed one reply. After membership withdrawal the GET returned 404. The queued job cancelled with zero starts, sink requests or new replies. The first attempt stopped at the test transport before reaching the sink. The passing TAP has SHA-256 `e4f994ba8ec96a70febbde6bbbadd78eeac77efb6bde8eb2ae7ddd73a6052b01`.
