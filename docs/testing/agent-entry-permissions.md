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

## Repeat the focused cases

Use a disposable migrated PostgreSQL database and record its case scope, the checkout SHA, the command, exit status and skipped tests. A skipped database test leaves its case open. The weekly runner starts its own database. On the shared measurement server, follow the fixture's existing-database instructions.

| Entry | Runnable case | What to inspect |
| --- | --- | --- |
| Scheduled, webhook and published-event workers | [Trigger resource permissions](../../worker/test/db/trigger-resource-permissions.test.ts), [authenticated page comparator](../../api/test/fixtures/trigger-resource-api.ts) | Shared page remains readable on both surfaces. Removing the private grant denies its body and produces zero private attachment opens. Track autonomous-agent authentication separately. |
| Team-wide Run now and private control | [Trigger visibility route suite](../../api/test/trigger-visibility-routes.test.ts), [setup and command](../standards/trigger-visibility.md) | The unauthorized click creates zero work. The authorized click preserves the invoker, configured authority and agent across immediate dispatch and busy drain. |
| Human chat, voice handoff and nested work | [Independent run admission](../../packages/db/test/independent-run-admission.test.ts), [voice to chat](../../packages/db/test/conversation-voice-admission.test.ts), [steering](../../packages/db/test/thread-steering.test.ts) | Match root and parent deliveries, remembered human subject and current authority. Obtain the actual worker start and visible assistant reply separately. |
| Channel policy | [Fixture, database guard and command](agent-permissions/channel-policy-coverage.md) | Compare the visible history with the compiled policy input. Confirm the saved authorizer's current rights at queued admission. |
| Site Agent, voice, events and notifications | [Interactive session cases](interactive-voice-occurrences.md), [event producer cases](pe1-event-producers.md) | Compare an authorized call or effect with the scoped refusal. Measure notification writes and physical agent starts independently. |
| Weekly publication | [Fixture and runner](../../api/test/fixtures/weekly-publication.md) | Match each scheduled occurrence to its durable destination item. Retrieve and quote each allowed snapshot, check withheld sources, then repeat after consent withdrawal and destination removal. |

For a real-agent comparison, record the separately authenticated API request, both actual tool calls, the protected bytes or committed writes, and the resulting persisted reply. Link the observations to the relevant full case keys.

## Score a run

For local run-backed cases, record the synthetic database name, exact `sourceRevision`, `organizationId`, `teamId`, expected `channelIds` and UTC `start`/`end` in a fixture scope file. Freeze the channels and time window before obtaining the worker-side list of starts. On the fixture database host, after the window closes and work settles, run the following against the migrated candidate. Supply a new output filename for each collection.

```sh
node api/test/fixtures/capture-permission-admissions.mjs scope.json admissions.json
```

The read-only snapshot includes every run created in the selected fixture rooms during the interval, including a run missing its admission row. It records admitted and current Trigger revisions and the stable attribution held in the database. Compare these rows to independently collected handler, task processor and provider session observations. Capture the current entitlement decision at the protected operation separately. A database snapshot cannot establish which work actually ran or which bytes it returned.

The observer owner exports an index with a `files` array of relative paths and SHA-256 values. Exchange the index hash separately. Use paths to the independently frozen census, plan and capture index in this order, each followed by its expected SHA-256.

```sh
node scripts/agent-permissions/score.mjs inventory.json INVENTORY_SHA256 plan.json PLAN_SHA256 captures/index.json INDEX_SHA256
```

Exit 0 requires both outcomes on both surfaces, matching calibrated observations, a complete plan and an empty unclassified list. Exit 1 identifies a confirmed mismatch. Exit 2 identifies missing, stale, uncalibrated or unverified evidence. Keep the per-case findings and both lists of unmatched keys. Unit tests for the scorer exercise its verdicts only. Close the product phase only after matching independently collected observations on the candidate and inspecting each remaining exception.

## Weekly publication

Ada explicitly grants one private weekly Trigger permission to publish the count of starts in her native personal calendar over the preceding 168 hours to one channel thread. Use a private calendar and the half-open interval ending at the scheduled instant. At 09:00 Europe/London on 21 and 28 October 2026 the cutoffs are 08:00 and 09:00 UTC. Seed the isolated clock so consent commits before both occurrences. Seed counts of 17 and 29. A private title edit leaves both counts intact. Adding a qualifying week-two event changes the second count to 30.

Check revocation before source read, before publication commit and after commit before first read or acknowledgement. Record the source reads, committed destination item and retry cardinality. After withdrawal, have Cy retrieve and quote the committed snapshot. Have Fern, an unsponsored team agent, find it with the native worker tools and quote it through the ordinary reply writer in the protected channel. Read back both writes independently. With the same audience, also test a ticket quote through a human-paired program and revoke only its ticket write permission while the snapshot remains readable. Record the actual human grantor on that receipt. The autonomous agent currently lacks a supported ticket writer without a requester; keep that comparison open pending a supported entry. Remove Cy from the destination and preserve Fern as the positive control. Check source and omitted-field denials separately. Match same-valued hidden posts in a second room and the sibling team against healthy reads by their own members.
