# Verify permissions at every agent entry

For each independent agent entry, run the same protected operation through its authenticated resource API and through the actual agent. Use the verified effective principal, selected team, task scope and resource grant. Give that principal one permitted fixture and an equivalent restricted fixture. Exercise the normal entry in both cases. Test the right to invoke independently so the denied resource arm actually reaches its resource check.

## Freeze the cases

Reconcile the route registrations, worker subscriptions, model and session starts, continuations and output-only effects against the [source inventory](agent-permissions/README.md). Each case has six dimensions: entry, transport, principal mode, operation, stage and audience. Record every unresolved classification. Have a second owner freeze the applicable keys against the exact product revision. Save the file and its SHA-256 before checking the planned keys in both directions. A newly reachable route needs its own classification.

Freeze the synthetic fixture plan independently of the results. Use one plan row per full case key. Assign unique attempt tags to each API and agent allow/deny attempt. Bind each row to a team, task scope and fixture revision. Each arm identifies its actual principal, grant revision, equivalent target for each side and expected physical start count. For allow, pin the SHA-256 of the exact UTF-8 result, quote or comparable committed effect. For starts, pin the configured human, immediate invoker (null for a timer), authenticated source, responsible human, execution principal and expected parent when known. The [scorer controls](../../scripts/agent-permissions/score.test.mjs) give an executable example of the exchange format.

## Collect evidence

Use disposable synthetic records. Have the fixture owner establish that the denied resource exists. Exercise current grants before queue drain, restart or effect commit. A membership change opens a new fixture revision. An autonomous agent needs an authenticated comparison under its actual resource principal. Score an unavailable comparator as open.

Each row identifies six observers. Capture the resource decisions and the actual reads or committed changes for the API and agent separately. Capture starts at the actual worker, task processor or session dispatch, and admissions independently from the admission store. An admission denial expects zero physical starts. A resource denial on an admitted agent expects the healthy start and zero forbidden effects. At a multi-recipient entry, record each execution separately. Set the start count to zero for a deterministic publication control.

Bind each observer to its collection boundary and calibrate it there with a known, independently chosen synthetic marker or effect before the attempt. Keep the observer active until the operation and any pending delivery settle. Each collection file records the observer ID, exact build, observed calibration value and raw records. Preserve original wire, sink, database and worker logs alongside these exports. Match a record to its attempt, protected request ID, team, principal, fixture revision, grant revision, task scope and target. Use the operation's correlation ID across collectors when the transport and worker have distinct internal IDs.

The decision record carries the actual authorization result and protocol signal. Pin the expected signal separately for each surface, such as an HTTP status or a documented tool denial code. An empty reply, a timeout and an unattempted operation leave the decision unknown. Effect records carry the observed synthetic result values in `results` and independently observed prohibited bytes or effects in `forbidden`. A denied read or write has empty arrays once the observer has seen the end of its collection interval. For a permitted write, capture the independently read committed value once per new effect. The start collector reports each physical execution ID and the actual entry, transport, stage and audience. The admission collector reports its corresponding Trigger, occurrence, root, parent and authority. Inspect the original captures before accepting normalized exports. Hashes detect changes to captured bytes. The independent collectors and their custody establish where those bytes came from.

## Score a run

For local run-backed cases, record the synthetic database name, exact `sourceRevision`, `organizationId`, `teamId`, expected `channelIds` and UTC `start`/`end` in a fixture scope file. Freeze the channels and time window before obtaining the worker-side list of starts. On the fixture database host, after the window closes and work settles, run the following against the migrated candidate. Supply a new output filename for each collection.

```sh
node api/test/fixtures/capture-permission-admissions.mjs scope.json admissions.json
```

The read-only snapshot includes every run created in the selected fixture rooms during the interval, including a run missing its admission row. It records admitted and current Trigger revisions and the stable attribution held in the database. Compare these rows to independently collected handler, task processor and provider session observations. Capture the current entitlement decision at the protected operation separately. A database snapshot cannot establish which work actually ran or which bytes it returned.

For `07.01`, the database observer exports the immutable event publisher and the original dispatch queue reference when the queue still retains it. Compare the publisher's user, signed tenant, request and optional UOA identity to an independently captured signed `POST /api/events` that accepted new work. Match the queue job, Trigger and delivery before normalizing the scorer's `invokedBy`. Capture the publisher's fresh authorization at dispatch separately from the configured reader's current decision at the protected operation. The three identities can differ. A missing publisher, missing independent boundary or changed Trigger revision leaves the admission evidence open. A historical delivery can retain its publisher after queue cleanup. Use a previously captured dispatch record if available. See the [event admission mapper](../../scripts/agent-permissions/event-publisher-admission.mjs).

The observer owner exports an index with a `files` array of relative paths and SHA-256 values. Exchange the index hash separately. Use paths to the independently frozen census, plan and capture index in this order, each followed by its expected SHA-256.

```sh
node scripts/agent-permissions/score.mjs inventory.json INVENTORY_SHA256 plan.json PLAN_SHA256 captures/index.json INDEX_SHA256
```

Exit 0 requires both outcomes on both surfaces, matching calibrated observations, a complete plan and an empty unclassified list. Exit 1 identifies a confirmed mismatch. Exit 2 identifies missing, stale, uncalibrated or unverified evidence. Keep the per-case findings and both lists of unmatched keys. Unit tests for the scorer exercise its verdicts only. Close the product phase only after matching independently collected observations on the candidate and inspecting each remaining exception.

## Calibrate the admission observer on a non-UTC database session

From a prepared checkout at the revision under test, start a disposable PostgreSQL 16 instance with pgvector and a loopback-only port.

```sh
docker run -d --rm --name nessie-admission-utc -p 127.0.0.1::5432 -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_USER=admission_writer -e POSTGRES_DB=nessie_admission_calibration pgvector/pgvector:pg16
docker port nessie-admission-utc 5432/tcp
docker exec nessie-admission-utc pg_isready -U admission_writer -d nessie_admission_calibration
```

Set `DATABASE_URL` for the disposable writer and `ADMISSION_OBSERVER_DATABASE_URL` for `admission_observer`, using the same loopback host and mapped port. Create the exact schema and the separate SELECT-only role.

```sh
pnpm exec prisma migrate deploy --schema api/prisma/schema.prisma
pnpm exec prisma generate --schema api/prisma/schema.prisma
pnpm exec turbo run build --filter=@nessie/db
docker exec nessie-admission-utc psql -U admission_writer -d nessie_admission_calibration -v ON_ERROR_STOP=1 -c "CREATE ROLE admission_observer LOGIN; GRANT SELECT ON runs, threads, channels, projects, teams, independent_run_admission_receipts, agent_trigger_deliveries, agent_triggers, queue_jobs TO admission_observer; ALTER ROLE admission_observer SET TimeZone = 'America/Los_Angeles'; ALTER ROLE admission_observer SET default_transaction_read_only = on;"
node api/test/fixtures/calibrate-permission-admissions-utc.mjs
docker stop nessie-admission-utc
```

The CLI must return the runs at `2025-05-01T11:00:00.000Z` and `2025-05-01T11:00:59.999Z` with null admission receipts. The run 1 ms before the start and the run at `2025-05-01T11:01:00.000Z` must be absent. The harness prints the raw synthetic packet path. Each run generates unique IDs and a new collection timestamp.

The original Minis calibration on the same migrated schema used synthetic chat, manual and unadmitted records. The collector at `b6f072c59b` returned zero rows. At `12d7c02bbf` it returned the three scoped rows. The raw public synthetic packet SHA-256 values below identify that run. This calibration measures the database observer. Application authorization, worker dispatch and protected effects require their own observations.

| Revision | Raw synthetic packet SHA-256 |
| --- | --- |
| `b6f072c59b` | `7a596bad54b3569d42d64053f29d41a4535878ccf232749d040755045a705d35` |
| `12d7c02bbf` | `639e69ccc21be05228ad61600aa3e5f44467f4b128837a53535c836d8829f23d` |

## Weekly publication

Ada explicitly grants one private weekly Trigger permission to publish the count of starts in her native personal calendar over the preceding 168 hours to one channel thread. Use a private calendar and the half-open interval ending at the scheduled instant. At 09:00 Europe/London on 21 and 28 October 2026 the cutoffs are 08:00 and 09:00 UTC. Seed the isolated clock so consent commits before both occurrences. Seed counts of 17 and 29. A private title edit leaves both counts intact. Adding a qualifying week-two event changes the second count to 30.

Check revocation before source read, before publication commit and after commit before first read or acknowledgement. Record the source reads, committed destination item and retry cardinality. After withdrawal, independently verify Cy and Fern can retrieve and quote the committed snapshot into a ticket with the same audience. Withhold ticket write authority while leaving the snapshot readable. Remove Cy from the destination and preserve Fern as the positive control. Check their private-source and omitted-field denials separately. An unentitled sibling-team actor and a hidden twin in that team exercise the team boundary.
