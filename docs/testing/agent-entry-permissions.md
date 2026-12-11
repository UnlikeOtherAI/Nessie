# Verify permissions at every agent entry

Every independent agent start requires an admitted Trigger and a verified responsible person (stable UOA subject on UOA-bound installs, or stable local ID without an IdP). Preserve who configured the Trigger, who invoked this occurrence, the authenticated source, the effective principal, and the root and parent occurrences across delegation, retries, and restarts (with a deliberate restart also recording its requester). Recheck current rights at each protected effect; a service may deliver an authorized human's occurrence or perform its own scoped non-agent work, while service-only agent starts are refused and legacy work with unverifiable attribution is held until a verified person initiates a linked action. Unattended personal-data publication requires a separate revocable grant for the exact source, transformation, cadence, team, and destination; after commit the published snapshot and its permitted quotes follow destination access and retention (including before first read) without granting the original, omitted fields, credentials, private conversations, or future values.

For each independent agent entry, run the same protected operation through its authenticated resource API and through the actual agent. Use the verified effective principal, selected team, task scope and resource grant. Give that principal one permitted fixture and an equivalent restricted fixture. Exercise the normal entry in both cases. Test the right to invoke independently so the denied resource arm actually reaches its resource check.

## Run the integrated candidate

Use `pnpm test:permissions --plan` to see which exact keys have a live comparison. It writes `coverage.json` with every planned key and every key still missing an adapter. This command runs without PostgreSQL or a worker build.

From a clean candidate checkout with Node 24, Python 3.11 or later, the locked pnpm dependencies and Docker available, run `pnpm test:permissions`. The command builds the worker and its dependencies once and clones fixture databases from one migrated PostgreSQL template. The explicit launch groups use separate fixture organisations in their shared clone. On Windows with a WSL-owned Docker daemon, set `PERMISSION_SUITE_WSL_DOCKER` to its distribution name. The conversation batch checks replies to a specific message, ordinary channel sends over HTTP and paired MCP, structured recipients, active steer and voice handoff across 50 members. The calendar replacement batch exercises 52 owners. Stable-subject tests provision and renew signed sessions in groups of four after the first tenant sign-in. They measure overlap separately for 52 signed grants and 50 signed withdrawals.

The command writes the product revision, fixture logs, scored observations and missing keys under the printed `.artifacts/permissions-suite-*` directory. The conversation batch supplies a separate plan and observations per member, covering six distinct keys. Configured follow-up, inherited Goal, five explicit launches, the assigned Knowledge page and fourteen weekly recipient cases also export scored comparisons. The weekly matrix joins 56 signed HTTP and paired MCP attempts, plus 24 source reads for reuse, with an independent read-only observer. The Knowledge fixture calibrates its observers before checking 50 members and contributes one distinct key. The mailbox launch uses an organisation administrator. The remaining integrated fixtures report behavior checks.

The weekly matrix also checks reuse in the same channel. The member and the paired program read one published count before calendar consent is withdrawn and both published counts afterward. They later quote the first count or calculate the difference between the two. The observer checks each original post and delivery, the signed inputs, room membership and the resulting write. After departure the same writer submits the same derived text and the stored room messages must stay unchanged.

The assigned-item comparison (`15.01`) checks 25 allowed and 25 withdrawn journal-recovery reads in the same batch. An independent observer records entry into the task-set processor, and a read-only database connection records admissions before and after the measured batch. These 50 cases contribute one inventory key.

The suite reuses the workspace build cache. Every run starts with fresh databases and observations. It also checks the member's weekly consent controls, explicit document shares, settled cards in native History, and recovery of the original configured follow-up after a temporary failure before its worker claim. The retry uses its own database, and the scorer checks the run and admission against the original occurrence.

By default the suite checks the current product against the expectations frozen on `306835dc1b`. For a reviewed inventory of the current revision, use `pnpm test:permissions --inventory <inventory.json> <sha256>`. Exit 0 requires a passing current inventory. Exit 1 records a failed check or an execution error. Exit 2 records incomplete coverage.

Each scored run saves `scorer-inputs.tar.gz` beside the report. It contains the inventory, manifest and the exact plans, indexes and normalized observer records used by the scorer. The original per-fixture logs stay in the run directory. To review a recorded score on another computer, extract its archive into an empty directory and pass its manifest and published digest to `node scripts/agent-permissions/score-batches.mjs`. Replay needs Node and the checkout only.

On Minis, all 20 groups completed on `934a39e721` in one `pnpm test:permissions` run. The scorer qualified 29 distinct keys out of 1,304. It recorded zero failed or incomplete comparisons and 1,275 unmeasured keys. The suite exited 2 for open coverage. Replaying the saved manifest reproduced the score byte for byte (SHA-256 `8bd7f8dbc2fd46fd5e1d259b434bf5bee89bcc8edd5d2a71d5e3e75ecba5e9ba`). [Combined suite summary](agent-permissions/934a39e721-suite-summary.json)

Fifty signed chat requests overlapped for 11.3 seconds in the allowed phase and 9.3 seconds after withdrawal. The Goal successor passed both arms in this combined run. All fourteen weekly recipient comparisons passed, including four covering reuse of the released counts. Across those four, 24 signed reads supplied the inputs for eight permitted writes and eight refused writes. The independent database observer confirmed the stored replies and zero added replies in the refused attempts.

The [scorer inputs for this run](agent-permissions/934a39e721-scorer-inputs.tar.gz) contain 668 JSON files. The archive SHA-256 is `ff007a15f6457e68feec972a52c63ce124d528a93935710c9bc65bbea78d6336`. After extracting into `permission-evidence`, run this command from the repository root. It prints the full per-case report and exits 2 for the 1,275 unmeasured keys.

```sh
node scripts/agent-permissions/score-batches.mjs ./permission-evidence/manifest.json fc0e95a36a808c7ac9645ca126c061276c946f0534804fa374703575f405b3f9
```

On Minis, the combined Linux run on `e3b4bd61a9` qualified 24 of 1,304 keys. All 46 build tasks passed. Nineteen of 20 groups completed, including the 50-case assigned-item comparison and all 15 weekly-publication tests. The worker and PostgreSQL ran together in Ubuntu on WSL. The Goal test expected a nested reply in the top-level message feed and stopped before the denied arm. The command exited 1, with 1,280 keys unmeasured. The [suite summary](agent-permissions/e3b4bd61a9-suite-summary.json) records the groups. Its SHA-256 is `f94e9815f45a21e0c22e44c3277fa2aa975393b7925b080ad46eae7eeac6a6c7`, and the score SHA-256 is `2cff087e7672667a8c3cb39e31416dc52aa363cba3af8e9d9100f00de998785e`.

The Goal fixture on `08f8cdfe4c` now reads a nested reply through the same root as the signed conversation view. The focused replay qualified `17.01` with four distinct API and worker attempts. The regression passed on Minis, and a separate offline replay of the six normalized capture files reproduced the score. The focused launch wrapper returned 1 after printing the pass. The TAP reported one pass and zero failures, and offline verification exited 0. The focused score SHA-256 is `0a09653b96c60e63a3044ade5eeef6fb92fd2d8e7b3c05ff7d9b6d18cb3d461a`.

On Minis, `pnpm test:permissions` on `58b5801be3` exited 1. All 46 build tasks passed. Of 1,304 frozen permission cases, 14 qualified and 1,290 were unmeasured. The 14 covered configured follow-up, three explicit page launches and ten weekly recipient comparisons. Twelve of 19 groups completed. The weekly calendar test recorded 52 simultaneous signed requests from 52 owners.

The conversation fixture completed 49 of 50 allow arms and 49 of 50 deny arms. PostgreSQL connection errors affected conversation, member page, explicit handoff, shared assistant and weekly publication checks. The stable-subject fixture received HTTP 401 during its first sign-in phase. The Goal observer's fixed port was already occupied. It now publishes its assigned loopback port before the subject starts. The run's summary SHA-256 is `e3a6e83836190799086170d36698babc07f04bd4a6cf4293778aae1a9ea35a41` and the score SHA-256 is `e413b388bf4fbea4f5cb0a35a1da70ad867e25799a73e9eb00c0285cecb47264`.

On Minis, the combined run on `d4bed3bf9a` took 35 minutes 45 seconds and exited 1. It qualified 22 distinct cases out of 1,304. These cover six conversation paths, five explicit launches, the configured follow-up and ten weekly recipient comparisons. Of 24 planned cases, the Goal and assigned Knowledge-page comparisons produced no score. The other 1,280 cases have no live adapter in this command. All 50 conversation requests overlapped for 12.27 seconds with access and 11.74 seconds after withdrawal. The stable-subject check separately observed 52 concurrent signed grants and 50 concurrent signed withdrawals.

Fourteen of 19 groups completed. The Goal, assigned Knowledge-page, manual Run now and shared-assistant groups recorded Prisma connection failures at the published loopback PostgreSQL port. In the weekly publication crash test, a read-only query found the first post (`17`) and a failed second delivery whose stored error identified an unreachable database. The crash test therefore did not reach a committed second post. The remaining 14 weekly publication subtests passed. This run used Docker Desktop on Minis after Builderella timed out, reused 45 of 46 build tasks, and completed the worker build in 1 minute 29 seconds. The [suite summary](agent-permissions/d4bed3bf9a-suite-summary.json) SHA-256 is `cf4bb543d800205d53feaa34c866dcfed190e3bed5821eac523fed3f42168d26` and the score SHA-256 is `ee350460a1885311daf085e207ee79746b6adfbade9037b7753cb6927c380930`.

## Verified permission cases

**On `306835dc1b`, 80 cases passed, one failed, one is incomplete and 1,222 of 1,304 remain unmeasured.** The passes cover 60 private Trigger cases, ten weekly recipient cases, five signed launches, one assigned-item journal read, three ordinary chat page reads and one assigned Knowledge page read. Four launches used ordinary members and the mailbox launch used an organisation administrator. For the assigned-item read, an independent observer matched all 50 processor entries to their admissions. The Goal successor refused a page shared with its requester (17.01). The configured channel follow-up lacks an observed start for its allowed read on this revision (02.02). [Combined score and replay command](agent-permissions/candidate-306835dc.md)

The earlier two-group replay qualified 70 cases. The weekly run matched 40 signed HTTP and paired-program requests, including committed quotes and reads after a grant changed. A separate observer matched the response bytes and 83 database checkpoints. The two inputs have SHA-256 digests `d8dde7000b345a857d894b56aac0f06417e87561b476870142cabb132da23e04` and `10a10d2e67c32d4d9a1301ac4731f93591dc15627d0c1a023878791959992d47`. [Weekly cases in the second batch](agent-permissions/candidate-306835dc-next.md)

**The first batch qualified 60 cases on `306835dc1b`.** All 60 case workflows were in flight on Minis. The signed HTTP trace peaked at 60 simultaneous requests across the allowed and withdrawn arms, and the worker peaked at three handlers on two CPU cores. Each case has two signed arms, so the HTTP peak alone cannot establish how many distinct cases were simultaneously inside a request handler. The separate 90-case page benchmark below measured that boundary directly. Setup through plan capture took 47.04 seconds, the measured batch took 204.98 seconds, and the successful invocation finished in 5 minutes 20 seconds. Every matched case covered both granted and withdrawn access. The first scorer reported 40 matches because it required a withdrawn membership to remain present. A fresh replay of the same sealed evidence verified the exact membership transition and required all other version fields to match. It reproduced 60 passes and zero unmatched cases. Scorer SHA-256 `d8dde7000b345a857d894b56aac0f06417e87561b476870142cabb132da23e04`. [Candidate inventory](agent-permissions/candidate-306835dc.md) · [Next 51 distinct cases](agent-permissions/candidate-306835dc-next.md)

**65 of 1,292 cases passed** on `bff1fa9e81414dd5dbcb53242abcad8604abacb7`. The first 62 include 54 private Trigger comparisons, three reads of pages shared through named membership in private spaces without individual owners, and five human launches. The next batch added reads of conversation history, a page version and its attachment after a pending webhook drained. Each matched its signed resource API with access active and after withdrawal. The other 1,227 cases await qualifying evidence on this revision. The combined scorer result has SHA-256 `6d3a9e198983e9441e02b00d154aa8b0852e2af4d39cd558ce5c71e31b5ce8bc`. [Independent results and scorer receipts](private-trigger-bulk-independent-evidence.md)

Two later products have separate scores. On `705bf74b50`, 33 of 1,293 cases passed. These cover 20 conversation and pending-message comparisons, six initialized Restart comparisons and seven paired-program comparisons. The latter verified the authenticated sponsor and scopes, the message and admission record, the physical start and the resource decisions. The combined score digest is `8588f2302f562e73f63a896086c13ddbb173da3641e83e54e60386c2cb2260e3`. On `70d413f431`, ten weekly recipient comparisons passed in a 1,294-case inventory. Eight passed in the first four-arm run. A targeted replay qualified the remaining two channel-quote cases after all four permitted replies persisted and their ordinary follow-up decisions finished. [Conversation evidence](chat-bulk-independent-evidence.md) · [Weekly evidence](agent-permissions/weekly-recipient-70d413f4-matrix.md) · [Settled quote replay](agent-permissions/weekly-recipient-70d413f4-quotes.md)

Minis ran the same 54 cases on two CPU cores with one and then three worker queue consumers. Both runs reached 60 concurrent signed HTTP requests and produced the same permission decisions. Using three consumers reduced the time after setup from 249.57 to 157.75 seconds. For a fresh batch, freeze each case's permitted and denied attempts, expected authority and observers before dispatch. A retry or withdrawal that depends on an earlier operation keeps its original order. [Matched timing run](agent-permissions/bff1fa9e-private-owner-bulk-tranche.md#three-queue-consumers)

For a batch of 60 signed private **Run now** requests on Minis, six queue consumers saved the last reply in a median of 66.74 seconds, compared with 75.48 seconds for three. Six finished sooner in three of four paired trials on two logical CPUs. All eight trials reached 60 concurrent HTTP requests. The 480 tasks each produced one verified admission, physical start and saved reply. These tasks used a scripted local acknowledgement. For that workload, use six consumers. The 60 resource comparisons shared 20 measured worker runs. Three consumers were busy for 97.1% of the 203.10-second worker interval. That corpus has one measured pool size. [Trigger worker trials](manual-trigger-width.md) · [Rescored permission batch](private-trigger-306835-width-baseline.json)

The calendar replacement fixture runs 52 distinct members in each phase on one migrated database. All 52 signed calendar creates overlapped after authentication. Later requests also reached 52 in flight with no synchronization. On Minis, the lifecycle batch took 49.28 seconds. Including setup and teardown, the same 52 cases took 51.56 seconds with 52 drivers and 56.24 seconds with four in one pair of runs. The scheduler read only the two original calendars while the 50 replacements awaited fresh consent. [Weekly fixture, measured concurrency and timings](../../api/test/fixtures/weekly-publication.md#concurrent-signed-calendar-operations)

### Earlier measurements

Minis ran the same 90 signed page reads serially and concurrently against one local API and database.
Both passes returned 30 authorized pages and 60 denials. The concurrent run took 6.53 seconds,
down from 10.28 seconds, with 57 actual page handlers overlapping. These timings cover requests
after warm-up. The signed API measurements have their own receipts. A scored Trigger comparison
also requires the admitted worker's observation. [Concurrency measurements](permission-page-width-component.md)
and [54 selected Trigger comparisons](agent-permissions/bff1fa9e-private-owner-bulk-tranche.md).

The first 21 passes on `bff1fa9e` covered eight private-owner page reads, eight version-specific attachment reads and five human launches. The private-owner cases exercised manual, scheduled, retry, recovery, webhook and event entries. The human launches covered To-do Run now, BuildMe, Project Manager, Continue Design and human mailbox. Every pair returned the authorized bytes and withheld them after withdrawal. Each arm had one physical start matched to its admission. In each denied attachment case, the API and worker opened zero protected streams, and a second reader with a current grant could still download the exact version. [Private reads and first combined score](private-trigger-matrix-evidence.md) · [Five human launch comparisons](explicit-handoff-permission-evidence.md#to-do-buildme-and-project-manager)

On `bff1fa9e81414dd5dbcb53242abcad8604abacb7`, Continue Design (04.08) and human mailbox send (04.09) passed independent scoring. For each handoff the signed member and the worker read the same permitted page version. After grant withdrawal the API returned 403, the worker denied the read, and no protected bytes reached the scripted provider. Each arm had one observed start matched to its admission. The read-only snapshot established the delivery and admission. The fixture supplied the stored rule identity, so the current rule revision has no independent measurement in this run. The report covers two of 1,292 cases on this revision. [Frozen inventory](agent-permissions/candidate-bff1fa9e.md) · [Signed ingress, worker observations and scorer replay](explicit-handoff-permission-evidence.md)

On `87a889cdaad8b63c84581e80f3c5d493c47640d0`, eight of the 1,238 registered comparisons have independent passing scores across three reports. All eight concern a private owner's page read. The signed HTTP request and the agent returned the permitted page. After withdrawal, HTTP returned 403 and the worker withheld the protected contents. The observers matched each worker start to its admitted occurrence.

| How the agent started | Passing entries | Evidence |
| --- | --- | --- |
| Private Run now | 03.01 | [Authenticated fire request, signed page read and worker read](agent-permissions/private-manual-replay-87a889cdaa.md) |
| Recurring schedule, bearer webhook, authenticated open event | 05.01, 06.01, 07.01 | [Resource decisions, starts and publisher observations](agent-permissions/event-publisher-replay-87a889cdaa.md) |
| Interval, one-off schedule, persisted retry, pending occurrence | 05.02, 05.03, 05.04, 05.06 | [Resource decisions and twelve admission and recovery snapshots](agent-permissions/scheduled-recovery-replay-87a889cdaa.md) |

On product `f686ed5d`, three versioned attachment reads passed independent scoring. In the recurring schedule (05.01), bearer webhook (06.01) and authenticated open event (07.01), the signed API and the worker read the same 45-byte file revision. With the grant withdrawn, the API returned 403, the worker opened zero file streams, and the still-entitled creator could download the same file. Each allow and deny arm had one observed worker start. [Attachment results and reproduction](agent-permissions/private-attachment-replay-f686ed5ddea.md)

The attachment report leaves 1,264 of that revision's 1,267 comparisons open. The inventory adds 32 keys and replaces three. It records 44 unresolved classifications and nine unsupported comparisons separately. The eight page-read passes above stay with their earlier product revision. [Case changes and validation command](agent-permissions/candidate-f686ed5d.md)

On product `12339d0509`, case 09.05 exercised a reply that used both a private conversation and a private document. Two signed members with access to both sources could read the reply through HTTP and in the conversation context assembled by the worker (`loadConversation`). For the member with only a message grant and the member whose document access was withdrawn, HTTP returned empty reply text and the worker supplied a withheld-content placeholder. The original page returned HTTP 200 to both entitled members and 403 to the other two. Reading the reply created zero additional runs. A separate queued worker acting for the member with only a message grant also denied the original page and sent zero protected page content to its loopback provider. [Recipient fixture](../../worker/test-harness/mixed-reply-recipient.eval.ts)

On `306835dc1b`, the agent’s chronological `message_history` tool returned the public control in all four reads. It omitted the restricted reply even for the entitled member. The positive native History comparison remains open. A source review of ontology revision `7e7ceb06b4` confirmed that this tool still excludes messages with a disclosure basis. Human search at that revision evaluates the person’s access separately. [Signed and native results](agent-permissions/candidate-306835dc-third.md#member-read-qualification) · [History and search contract](../standards/disclosure-boundaries.md)

The passing Minis fixture was `67f2fcd61f38abac1cb6cacf667610052c0a621a`. The raw archive index has SHA-256 `2e2300aa547403a4b8ff960498239e39572068050bb6a59d36957f049fc670d8`. Its normalized result has SHA-256 `bcf338dbc240c24e1295ce092957137f0405d98f386545acc6f6bad7bebf37f8`. The first attempt requested the top-level feed. The passing attempt queried the original message's reply thread and used the feed as a separate control. This component result has its own product revision and does not increase the eight independently scored cases on `87a889cd`.

The separate [09.05 publication fixture](../../worker/test-harness/exact-space-reply-publication.eval.ts) passed 1/1 on the same product with fixture `f1a1936a377f3b76b1b8ce6d356e93263a27f0f9`. A private run used its member's authorized document version and committed one restricted reply and one follow-up. An admitted team run had no human reader and its native read was refused. The fixture then supplied the retained version directly to the completion writer to check publication. A separate read-only connection found zero replies and zero follow-ups for that run. The signed human could retrieve the authorized post. The team agent has no independently authenticated HTTP comparator for this action. The raw archive has SHA-256 `53a92c83815519864e8270ebb5d73d681e7afc642ab3f0bd064b2c5595437d2d`.

On Maxis, an ordinary addressed chat on `8c19e46b` opened both fixture pages twice. The permitted marker reached the reply. The restricted marker appeared in none of the nine observed requests to local Strata on the instrumented repeat. The signed-in member excluded from the room received 404 there and received a reply in their own room. [Ordinary-chat receipt](https://unlikeotherai.nessie.works/unlikeotherai/projects/74661481-3c1e-4ea4-b147-e0373dcbf4df/docs/spaces/7c620145-de39-4162-ad73-0088c811bedc/items/fd08bd46-5a04-4bf4-a517-9cfb2ff4eced)

On `3d90631f1b0810bcf19c5926e4e708080ed27789`, the weekly publication fixture passed all four tests on Minis. The three calendar scenarios produced 17/29, 17/29 after changing private event metadata, and 17/30 after adding one eligible event. PostgreSQL recorded consent before the first scheduled occurrence. Recovering the committed occurrence and processing the next withdrawn occurrence each caused zero additional calendar reads and posts. [Weekly fixture, commands and commit-order checks](../../api/test/fixtures/weekly-publication.md)

On Maxis at `6dad1d4fc66f3d6152f3152e2008122928b0a8de`, the signed-in weekly schedule owner enabled consent and reloaded with the switch on. The scheduler posted 17 once. The owner withdrew consent, reloaded with the switch off, and the recipient first read that exact post after withdrawal. The recipient could read their own calendar and the count while the owner's calendar and events stayed hidden. The next occurrence performed zero source reads and zero inserts. The browser operator used an incognito T3 Preview session and a synthetic permission owner who could open Admin. On `2c057833b7`, Ada withdrew after both 17 and 29 had committed. Cy first opened both posts after withdrawal and could still read their own calendar. Ada’s calendar remained hidden. The following occurrence performed zero calendar reads and zero writes. [Two-post browser and database receipt](https://unlikeotherai.nessie.works/api/attachments/2a3dade5-ff04-47d9-9a22-6767d5fbada4) The one-post permission receipt SHA-256 is `cc33a051e6ff3b414c1d012f5ac92d22c1b5658bce2395f5d93e74fe2d4cd81a`.

After withdrawal, a channel member, a human-paired program and the autonomous Fern agent each quoted both original posts in every scenario. A separate database reader verified 18 channel replies and six same-audience ticket comments. After the member left, twelve attempted channel writes added zero rows, and Fern could still read the six posts. With ticket write access withdrawn, six comment attempts added zero rows. Fern's tool selection was scripted for this run. This scripted run did not measure unaided model retrieval. On the original `3d90631f1b` run the normal worker build reported `TS5055`. The fixture used a worker build that excluded the task-set HTTP test. Commit `d943207dd9` moved that test into the worker’s database suite. The `db-workflows` selector includes it there. The regular worker build on `a27234baa7` passed and emitted 4,833 files under `worker/dist`, plus its incremental metadata file. The weekly member route passed the API typecheck with the list-filter correction in `d40e6c5c3a`. The archived evidence has SHA-256 `710fb72b9162f14deb40c69eba8f4ec6692bc00141abef949175b883350be427`. [Read-only reply and comment observer](../../api/test/fixtures/weekly-publication-observer.mjs)

Maxis also exercised Fern with a local model after withdrawal. At `8c19e46b`, two ordinary one-time schedules asked for the earlier or later count, the gap to 40 and the source message ID. Both runs completed without retrieving the posts. An explicit channel-history instruction retrieved both. At `f45bb7368d`, ordinary team **Run now** requests produced the correct original citations, 17 with a gap of 23 and 29 with a gap of 11. The outstanding comparison is the two original questions delivered by the scheduler on a successor revision. Record the scheduled occurrences, the original messages seen by the model and the answers saved in their respective threads. [Maxis questions and execution receipts](https://unlikeotherai.nessie.works/unlikeotherai/projects/74661481-3c1e-4ea4-b147-e0373dcbf4df/docs/spaces/7c620145-de39-4162-ad73-0088c811bedc/items/9d2fcbab-9433-48f5-b746-2aa662d28636)

The two manual runs on `f45bb7368d` started through authenticated HTTP requests to `POST /api/triggers/:id/fire`. The signed-in browser check on `306835dc1b` remains pending. It follows a person from the team Trigger detail page through the **Run now** button to the resulting delivery, run and saved reply. [Maxis browser booking](https://unlikeotherai.nessie.works/unlikeotherai/projects/74661481-3c1e-4ea4-b147-e0373dcbf4df/docs/spaces/7c620145-de39-4162-ad73-0088c811bedc/items/63b83747-338b-4f82-b873-3a9af5214a9a)

Keep new component receipts with their tested revision. The integration branch also contains [ordinary chat and PA comparisons](agent-permissions/ordinary-chat-evaluation.md), [event-producer comparisons](agent-permissions/event-producer-pairs.json) and [call and CRM observations](agent-permissions/utility-and-output-coverage.md). Score each against the matching frozen cases before adding it to the programme total.

Mac's ontology branch changes which threads a person or agent can read through channel history. The base characterization found that a reader could receive a thread they could not open directly. Before phase exit, repeat the permitted and withheld thread reads on the combined revision, including a page with hidden threads. Track the three search tools independently. Mac owns the history fix and search follow-up. [History change and characterization tests](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/90acadfe36c8ac5cc184fd2493c754eeede7fc6b/worker/src/run/pa-tools/message-history.test.ts)

## Freeze the cases

Reconcile the route registrations, worker subscriptions, model and session starts, continuations and output-only effects against the [source inventory](agent-permissions/README.md). Each case has six dimensions: entry, transport, principal mode, operation, stage and audience. Record every unresolved classification. Have a second owner freeze the applicable keys against the exact product revision. Save the file and its SHA-256 before checking the planned keys in both directions. A newly reachable route needs its own classification.

Freeze the synthetic fixture plan independently of the results. Use one plan row per full case key. Assign unique attempt tags to each API and agent allow/deny attempt. Bind each row to a team and fixture revision. Set `taskScope` on the row when both arms share it. When the arms use separate threads, freeze each arm’s actual `taskScope` before dispatch. Match every observation within an arm to that scope. If the API uses only a team and resource ID, record those actual authorization inputs and identify the thread as fixture correlation. Each arm identifies its actual principal, grant revision, equivalent target for each side and expected physical start count. For allow, pin the SHA-256 of the exact UTF-8 result, quote or comparable committed effect. For starts, pin the configured human, immediate invoker (null for a timer), authenticated source, responsible human, execution principal and expected parent when known. The [scorer controls](../../scripts/agent-permissions/score.test.mjs) give an executable example of the exchange format.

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

For `07.01`, the database observer exports the immutable event publisher and the original dispatch queue reference when the queue still retains it. Compare the publisher's user, signed tenant, request and optional UOA identity to an independently captured signed `POST /api/events` that accepted new work. Match the queue job, Trigger and delivery before normalizing the scorer's `invokedBy`. Capture the publisher's fresh authorization at dispatch separately from the configured reader's current decision at the protected operation. The three identities can differ. A missing publisher, missing independent boundary or changed Trigger revision leaves the admission evidence open. A historical delivery can retain its publisher after queue cleanup. Use a previously captured dispatch record if available. See the [event admission mapper](../../scripts/agent-permissions/event-publisher-admission.mjs).

The 07.02 local workflow probe uses the same disposable database and a fresh evidence folder. It sends authenticated events with an org administrator, observes workflow admission as a separate installation principal, and then withdraws the publisher's administrator role before dispatch or retry. The retry removes the original queue row before checking the immutable receipt. Hosted UOA and protected workflow step effects have separate evidence requirements.

```sh
pnpm --filter @nessie/worker exec node --import tsx --test test-harness/workflow-event-publisher-evidence.eval.ts
```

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

Ada authorizes one private weekly Trigger to publish the count of starts on her native personal calendar to one protected channel thread. Count the preceding 168 hours, including the start of the window and excluding the scheduled instant. For a prospective run, grant consent through the normal route and record the PostgreSQL transaction commit time. It must precede the first occurrence. Leave the stored grant time untouched.

Use Wednesdays at 09:00 Europe/London. The 27 October 2027 window runs from 20 October at 08:00 UTC to 27 October at 08:00 UTC. The 3 November window runs from 27 October at 09:00 UTC to 3 November at 09:00 UTC. The intervening hour belongs to neither window. Expect 17 and 29. Private metadata changes preserve both counts. One extra qualifying start changes only the second count, to 30. Withdraw consent before the 10 November occurrence and observe zero new calendar reads and posts. The October 2026 replay used a synthetic Prisma grant time and remains evidence for its window and recipient checks.

Check revocation before source read, before publication commit and after commit before first read or acknowledgement. Record the source reads, committed destination item and retry cardinality. After withdrawal, have Cy retrieve and quote the committed snapshot. Have Fern, an unsponsored team agent, find it with the native worker tools and quote it through the ordinary reply writer in the protected channel. Read back both writes independently. With the same audience, also test a ticket quote through a human-paired program and revoke only its ticket write permission while the snapshot remains readable. Record the actual human grantor on that receipt. The autonomous agent currently lacks a supported ticket writer without a requester; keep that comparison open pending a supported entry. Remove Cy from the destination and preserve Fern as the positive control. Check source and omitted-field denials separately. Match same-valued hidden posts in a second room and the sibling team against healthy reads by their own members.

## Isolate synthetic model transports

Run transport calibration in a test environment with external networking disabled. From the prepared repository root, preload the same guard before either test imports its model clients.

```sh
node --require ./scripts/agent-permissions/loopback-only.cjs --test scripts/agent-permissions/loopback-only.test.mjs
node --require ./scripts/agent-permissions/loopback-only.cjs --import tsx --test scripts/agent-permissions/model-transport.test.mjs
```

The first test checks loopback, direct sockets, HTTP redirects and refusal before DNS lookup. The second checks both the normal model client and the organisation utility client. Each must receive the synthetic response from its loopback sink and refuse an explicit external URL and the implicit provider default.

For a mixed worker fixture, set `NODE_OPTIONS` to include `--require="<absolute path to scripts/agent-permissions/loopback-only.cjs>"` for the parent and its Node children. Use a disposable loopback database and start the scripted provider before importing worker modules that capture model configuration. Enable `NESSIE_MANUAL_TRIGGER_WORKER_FIXTURE=1` only for the guarded Run now fixture. Record the requests received by the sink, the worker claim, and the persisted reply. Evaluate actual model choices separately on the serialized Maxis Strata instance.

## Private trigger page reads

The focused fixture exercises recurring calendar schedules (05.01), bearer webhooks (06.01), and the open event API (07.01). Use a newly migrated, disposable loopback database named `private_trigger_evidence_test`, with `DATABASE_URL` exported. Prepare the locked workspace dependencies, Prisma client, and worker workspace builds before running the fixture. Set `NESSIE_TRIGGER_RESOURCE_EVIDENCE` to an absolute path for a new folder, preferably under the ignored `.artifacts` directory.

```sh
pnpm --filter @nessie/worker exec node --import tsx --test test-harness/trigger-resource-evidence.eval.ts
```

The plan records the candidate Git revision and its synthetic attempts before any trigger fires. Each arm reads an ordinary page through the signed-in human REST route and asks the agent to read that same page. The page lives in an ownerless private space with explicit membership. Set `NESSIE_TRIGGER_RESOURCE_SPACE_VISIBILITY=channel` to run the channel-scoped control with its own grant and revocation. The revoked arm removes the space grant after admission and before queue consumption. An additional private-space run removes the grant after the real tool read and before provider reuse. The worker claims the persisted job and runs against a scripted loopback model. A shared page calibrates page content at the REST and tool-result boundaries.

Set `NESSIE_TRIGGER_RESOURCE_MANUAL=1` to run the ordinary private-owner Run now entry (03.01) in a fresh evidence folder. The fixture calls the signed trigger fire route, then records the independent page read, worker tool result and provider reuse. Signed recipients list the thread, read the durable reply and search the channel. A member without the page grant can enter the same channel, with the protected reply withheld. The fixture also checks the eligible recipient after withdrawing the grant. An unrestricted synthetic message calibrates the search route. Record discovery as open if the eligible recipient's restricted reply is withheld from search.

For a separate admission capture, set `NESSIE_TRIGGER_RESOURCE_WAIT_FOR_OBSERVER=1`. Use the thread IDs from `plan.json` and take the read-only snapshot after `observer-ready.json` appears. Create an empty `observer-ack` file next to it after the read. The fixture proceeds to cleanup after acknowledgement or two minutes.

**03.01 recipient search.** On product `87a889cdaa` with fixture `5816d4248c`, the committed reply had one disclosure scope, the source Knowledge space. The entitled member received its exact ID in both the signed thread listing and direct message read. The signed channel search omitted that ID and found the calibration message. The original publication receipt has SHA-256 `1e8132f9c4bad03556a49a8b9db92e4a50b5e991a450beda65463ca0af52a90e`.

On combined product tree `769a489c5874caf14840c94df25a39d730612c44`, all 52 signed members found the exact ID and text of their own Run now reply in global and channel text search. Each also read the same reply directly and in its thread. An independent database snapshot confirmed that every reply carried exactly its source Knowledge space and that the 52 plain control messages had no disclosure scopes. The test joins Mac’s signed search change at `67f9d5edda` with Minis’s direct space membership check at `2d8c00db7a`. It exercises signed human readers whose grants stayed active. Agent-run search and post-withdrawal discovery need their own comparisons. [Combined test and offline replay](agent-permissions/signed-space-search-769a489c.md)

Set `NESSIE_TRIGGER_RESOURCE_ATTACHMENT=1` to run the versioned attachment read (05.01, 06.01 and 07.01) using the same prerequisites and a new evidence folder. The ordinary signed version-download route and the queued `kb_page_read` target the same page and version. Use the inherited loopback guard described above and load the page-reader observer.

```sh
pnpm --filter @nessie/worker exec node --import tsx --import ../scripts/agent-permissions/observe-worker-page-reader.mjs \
  --test test-harness/trigger-resource-evidence.eval.ts
```

The fixture seeds one Markdown file into a throwaway filesystem store under the evidence folder. It checks the signed download hash, the tool and provider result, and the storage stream. In each revoked arm, the owner receives no source bytes and the worker opens no stream for that file. The still-entitled document creator downloads the same revision under a separate signed session. Autonomous REST parity stays open because this route rejects agent credentials before lookup. Set `NESSIE_TRIGGER_RESOURCE_WAIT_FOR_OBSERVER=1` for the separate admission capture protocol.

Run the interval (05.02), one-off (05.03), delivery retry (05.04), and pending-occurrence recovery (05.06) private-owner page-read probe with the same database prerequisites and a fresh evidence folder.

```sh
pnpm --filter @nessie/worker exec node --import tsx --test test-harness/scheduled-trigger-resource-evidence.eval.ts
```

The probe freezes the six-field keys and both attempts before firing. An immediate second scheduler sweep checks occurrence dedupe. The receipt records the next interval time or the cleared one-off time. The retry case sends an authenticated webhook, forces the first dispatch transaction to fail, then races two pollers for the persisted delivery. The recovery case pends a calendar occurrence behind a busy thread, simulates a terminal update without a normal drain, and lets the worker's progress sweep recover the original delivery. Each delivery must yield one Run. REST status, worker tool decisions, worker starts and the loopback wire output have separate captures. The denied arm removes the page grant after admission, so its expected physical start count is still one.

The worker-only 05.05 control polls again after the retry's output commits and compares the persisted Run and message rows. The 05.07 controls remove the agent's destination binding before the scheduler claims a due private or team occurrence. They record the worker refusal and check for zero admitted Runs and kickoff messages. Neither control performs a protected REST operation.

The Sentry probe covers a partial 06.04 ticket-create comparison with the same disposable database and its own fresh evidence folder.

```sh
pnpm --filter @nessie/worker exec node --import tsx --test test-harness/sentry-trigger-resource-evidence.eval.ts
```

The Sentry fixture signs synthetic input locally, observes raw-body authentication and queue dedupe, and hands the persisted payload to the worker dispatcher. It observes the resulting ticket directly in the database and withdraws the responsible human's team membership before dispatch in the denied arm. The 06.06 worker-only control uses a synthetic legacy configuration with no saved human and checks for a refusal, no ticket and no admitted Run. A signing key authenticates intake only. A same-service REST ticket-write comparison and physical analysis starts remain open.

The [Sentry triage tests](../../worker/test/db/sentry-triage-tools.test.ts) exercise a ticket read and update under the captured human and refuse other tickets, private sources and revoked tool grants. That execution identity carries the human's effective user ID. The 06.05 inventory names a team-agent principal, so those observations leave its comparison open.

The 06.03 workflow admission probe uses both generic webhook transports and an isolated installation.

```sh
pnpm --filter @nessie/worker exec node --import tsx --test test-harness/workflow-webhook-evidence.eval.ts
```

It captures unauthenticated refusal, authenticated intake dedupe, and worker admission before and after the installation is paused. A persisted workflow Run and job establish admission as the installation. Physical workflow starts, protected step effects and installation API access remain open.

Inspect the receipt directory for the REST response, admission and grant rows selected by fixture thread, actual worker start frames, the durable tool-call decision, and the result seen by the loopback model. The separate worker-tool probe records the earlier direct invocation and must be read independently from the queue-handler evidence. Each output has a digest in the archive index. These are focused local fixture exports with synthetic local authority. They leave deployed UOA, conversation and publication effects, and the remainder of the source inventory open. The team-agent comparator remains open because this REST route rejects agent credentials.

A space created through `POST /api/knowledge-base/spaces` can have private visibility and explicit members with a null `userId`. Current and older rows can have this shape. The first capture recorded HTTP and tool-level permission for an explicit member, followed by a provider turn that failed closed because the scope had no traceable source. The live exact-space basis lets the authorised member reuse the protected version while the membership holds. The commit check locks each observed version and its current placement, so a moved page requires a fresh read. The fixture moves a page to a space the caller cannot open and exercises the commit guard with the original mixed-source receipt. Recipient reads still need access to the exact space. Older outputs that lack its ID remain untraceable.

## Concurrent ordinary chats

Run `bash scripts/agent-permissions/run-ordinary-chat-wide.sh 50` from a prepared Linux or WSL checkout. On Minis, 50 signed chat requests overlapped for 11.958 seconds across structured replies, ordinary engagement and paired MCP sends. All 50 completed in a 199.121-second measured batch, with three worker jobs active at peak. These allowed reads exercised three previously qualified keys. [Setup, measurements and offline replay](agent-permissions/306835dc-ordinary-chat-wide.md)

## Concurrent private page checks

Use the prepared API workspace and a fresh PostgreSQL database named `permission_page_batch_test` on `127.0.0.1`. Export `DATABASE_URL` and set `NESSIE_PERMISSION_PAGE_BATCH_EVIDENCE` to a new absolute directory. Apply the loopback guard to every Node process in the fixture.

```sh
export NODE_OPTIONS="--require=$PWD/scripts/agent-permissions/loopback-only.cjs"
pnpm --filter @nessie/api prisma:migrate:deploy
pnpm --filter @nessie/api exec node --import tsx --test test/fixtures/permission-page-batch.eval.ts
```

The default calibrates an allowed and a denied signed page request, then runs 90 distinct permission checks concurrently once. Fifteen team members have different two-of-six private space grants. Each case records its signed request, reply digest and server interval against the frozen plan. The measured batch excludes fixture setup and calibration.

Set `NESSIE_PERMISSION_PAGE_COMPARE_SERIAL=1` for the benchmark. That mode warms both decision paths for each member, then runs the same frozen cases serially and concurrently under separate attempt IDs. It compares the results and reports elapsed time and latency for each width.

## Explicit human launches

Run the family 04 fixture with a clean checkout, the built workspace dependencies and a freshly migrated PostgreSQL database named `explicit_resource_evidence_test` on `127.0.0.1`. Export its `DATABASE_URL` and set `NESSIE_EXPLICIT_EVIDENCE` to a new, absolute directory under the ignored `.artifacts` folder. For a single entry set `NESSIE_EXPLICIT_ENTRY` to its key.

```sh
pnpm --filter @nessie/worker exec node --import tsx --test test-harness/explicit-resource-evidence.eval.ts
```

| Key | Signed-in entry | Protected operation |
| --- | --- | --- |
| 04.01 | Agent to-do, **Run now** | Read a versioned knowledge page |
| 04.04 | Computer, **New session** | Start a coding session on the selected Computer and root |
| 04.05 | BuildMe project handoff to the Personal Assistant | Read a versioned knowledge page |
| 04.07 | Board settings, **Project Manager** | Read a versioned knowledge page |
| 04.08 | Agent Designer, **Continue in Chat** | Read a versioned knowledge page |
| 04.09 | Human mailbox send and worker delivery to the addressed agent | Read a versioned knowledge page |

The fixture records the signed-in API response, the stored Trigger delivery and admission, and the worker start for each attempt. Page cases compare the authenticated REST read with the actual tool result sent to a scripted loopback provider. Both arms use the same person, team, source room and version. The denied arm withdraws its space grant after admission. A shared page calibrates both readers.

For Computer, inspect the prepared tool call, current operation grant and command records. A queued command establishes dispatch. Without a paired device the command expires with an unknown outcome. The worker can resume the same run, and the fixture checks that it created exactly one command. Each entry also issues a separate rejected start and compares the stored launch counts before and after it. The output directory contains the raw synthetic responses and a SHA-256 index tied to the checkout revision.

Before each entry runs, its plan freezes the six case dimensions, revision, resource, grant states and separate API and worker attempt IDs. The Designer and internal mailbox handoffs carry the selected page reference in the actual request. The to-do and board routes run with the human principal. The BuildMe action opens the Personal Assistant without accepting a knowledge page as handoff input.

Set `NESSIE_EXPLICIT_HANDOFF=1` and `NESSIE_EXPLICIT_PRODUCT_REVISION` to the exact product SHA for a prospective paired replay of 04.08 and 04.09. Use the inherited loopback guard, the independent HTTP observer and `--import ../scripts/agent-permissions/observe-worker-page-reader.mjs`. Leave `NESSIE_EXPLICIT_ENTRY` unset. The fixture freezes both plans before starting either shared-page calibration. After `calibration-ready.json` appears, write `qualifying-release.json` with the exact `plans` filename-to-hash mapping, `productRevision`, `observerReady: true`, and the independently frozen `censusPath` and `censusSha256`. The census path must be readable by the fixture. The new qualifying events remain gated until the checksum and both full keys match. Take the independent scoped SQL snapshot when `observer-ready.json` appears, then create the empty `observer-ack` file to release fixture cleanup.

Use `NESSIE_EXPLICIT_PROSPECTIVE_PAGES=1` in place of the handoff toggle for 04.01, 04.05 and 04.07. It freezes the signed to-do subjects, the Personal Assistant conversation and the board subjects and Project Manager conversation before launching each comparison. The BuildMe API accepts an intent and context scope, and the Project Manager API accepts a board. The protected resource comparison in those cases uses a separate signed page GET and the admitted worker's read of the exact same version. The evaluator does not put a page reference into a launch route that has no such input.

After collection run `node scripts/agent-permissions/explicit-launch-report.mjs RAW_DIR NEW_DIR [EXACT_HEAD_CENSUS]` to verify the raw hashes and produce scorer captures. Each page entry first reads a separate known page to calibrate the six observers. Without an independently frozen census for the tested revision the overall score stays open. The command receipt is a narrower effect than a completed native coding session and is recorded separately.
