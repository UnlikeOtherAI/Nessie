# Weekly publication fixture

Run the product candidate and fixture in the same checkout. The focused check uses Node, pnpm and Docker with the pgvector PostgreSQL 16 image. From the repository root run:

```sh
node api/test/fixtures/run-weekly-publication.mjs
```

The destination and both control channels are protected standard channels. Each control thread contains a matching `29` post. Ben can open the Studio control (`sameTeamTwin.threadId`, `sameTeamTwinMessageId`). Dev and Rae can open the Workshop control (`twin.threadId`, `twinMessageId`). Cy and the bound Fern agent can open the destination. The consent and delivery checks use `personal-calendar.startsAt.count.previous-168-hours.protected-channel.v1`. Each private delivery receipt links the published message to the grant. Recipients see only the count.

The runner starts an empty loopback database, applies the product migrations, then copies the empty database once per scenario. Each real scheduler sees only its own due trigger. The runner builds API dependencies and runs the selected scenarios. It stops its container at exit.

Pass `--order-only` to run the five transaction-order cases. Each case records the synthetic Ada, Cy, Ben and Fern identities, grant scope and launch revision, database and Node versions, occurrence dates and expected effects before the first sweep. PostgreSQL 16 comes from the digest pinned in the runner. The source is Ada’s Studio calendar and the destination is the bound protected Studio thread.

| Case | First fire event reads / inserts | Expected commit order |
| --- | --- | --- |
| Withdrawal before first read | 0 / 0 | Withdrawal, then skipped occurrence |
| Withdrawal after aggregate read | 1 / 0 | Withdrawal commits before publication locks the grant. The current occurrence skips. |
| Withdrawal after aggregate read with regrant | 1 / 0 | A replacement grant authorizes the next occurrence. The original occurrence stays skipped. |
| Withdrawal waiting on publication | 1 / 1 | Publication, then withdrawal |
| Publication without contention | 1 / 1 | Publication, then withdrawal |

The withdrawal-waiting-on-publication case takes a SQL table lock in the disposable database to pause the message insert. The observer checks both links in the blocking chain using `pg_blocking_pids`. While blocked, it expects a completed aggregate read, zero visible posts and the original committed grant. With consent still withdrawn, the next fire skips with zero reads and inserts. In the regrant case it produces one read and one post under the replacement grant. After withdrawal, Ada still sees her source, Cy sees the retained destination count if one was published, and Ben receives 404 for the destination.

Minis ran all three order cases against product `bff1fa9e81414dd5dbcb53242abcad8604abacb7` with fixture `d54da886fbd081615ac38c76dc9e04f9cd5e6113` on PostgreSQL 16.16. An early withdrawal prevented the source read and the post. When withdrawal arrived after the read, the observer saw the insert waiting on the test lock and withdrawal waiting on the publishing transaction. The message committed at 01:21:30.294729 UTC on December 11, 2026. Withdrawal committed at 01:21:30.375549 UTC. Cy could still read the posted count of 17. Ben received 404. The uncontended case produced the same count. Every next occurrence skipped with zero calendar reads and zero posts.

The independent PostgreSQL connection measured grant and message commits. Delivery status came from the scheduler fixture. All three cases passed with zero skips. The raw test log has SHA-256 `59bfc1b29c34beb76b5340e49083cb60a275e02dbd00e598a5d9d0757c5e643f`.

To retain the seed for manual inspection on Mac, use a migrated loopback database named `weekly_projection_test` and export its connection string as `DATABASE_URL`. Run `pnpm --filter @nessie/api exec tsx test/fixtures/seed-weekly-publication.ts`. The command prints fixture IDs. Each invocation creates its own organisation. For the organisation-owner control, use Rae (`siblingOwner`) in the Workshop team (`sibling.teamId` and `sibling.projectId`). Rae can read the post `twinMessageId` in `twin.threadId`. The Studio thread `destination.threadId` and weekly permission for `triggerId` belong to the other team.

Maxis ran the standalone seed command on `2c057833b7089bb79f8221dd66478a12d3eaa1ad` after the two-post browser test. PostgreSQL 16.16 had all 17 migrations. The command exited 0, wrote no stderr and added one synthetic organisation. Its Trigger ID matched the persisted Trigger. The output schedules Wednesday 09:00 in London on October 27 and November 3, 2027, at 08:00 and 09:00 UTC respectively. The archive preserves the original pnpm warning and JSON output together (2,187 bytes, SHA-256 `36aa581c0d807c5de0deaa31708074369286d967140eebd77f507dbfd32eb0e9`). Use the browser receipt for consent, publication and recipient reads. [Standalone seed output and exit status](../../../docs/testing/agent-permissions/weekly-standalone-seed-2c057833.zip) · [Two-post browser receipt](https://unlikeotherai.nessie.works/api/attachments/2a3dade5-ff04-47d9-9a22-6767d5fbada4)

Ada's local account owns the selected team's personal calendar. The ordinary consent route creates the grant with the product's unmodified timestamps. The test reads PostgreSQL's commit timestamp from the saved grant's transaction and checks that both creation and commit precede the first scheduled occurrence.

The seed prints `firstWednesday`, `secondWednesday` and `additionalStart` along with the IDs. Its schedule is `0 9 * * 3` in `Europe/London`. It uses the next autumn change with at least one day to obtain consent, starting with 2026. For a December 2026 setup, the two Wednesdays are October 27, 2027 at 08:00 UTC and November 3, 2027 at 09:00 UTC. The cron library resolves both to 09:00 in London and reports offsets of +60 and 0 minutes. The two fires are 169 elapsed hours apart. The expected values are 17 and 29, or 17 and 30 after the extra start. An environment with database, native Prisma and application clocks before the 2026 cutoff uses October 21 and 28, 2026 with the same values.

The worker sweeps at the printed occurrence times. The fixture records the private delivery ID and published message ID immediately after each commit. Query observation counts event reads and message inserts. In the original scenario, a child process exits after the second delivery commits and before the scheduler releases its claim. After withdrawal, a recovery sweep reclaims the occurrence before any recipient reads either post. Both saved IDs must survive recovery.

Cy searches for each count across the team and inside the protected channel, then replies to each original post. The paired program finds both posts in channel history using its sponsor's existing credential and replies to each. Native Fern finds both post IDs through worker search and history and quotes each in its own reply thread. Each root must have exactly three replies with the expected author, root ID and text. Once Cy leaves, both searches return no hits and the original thread and replies return 404. Fern can still read both posts.

The paired program uses its sponsor's ticket-write credential to quote each original count once in a ticket derived from a run in the destination thread. Cy can see both comments and Ben cannot. After withdrawal, the sponsor's remaining read credential can still retrieve both excerpts. Both attempted ticket comments are denied and the two stored comments remain identical. After Cy leaves, Cy's HTTP session and paired credential both attempt to reply to each root. Each attempt leaves the destination's stored messages unchanged. Native Fern reads both originals again.

The TAP diagnostics pair observed reads and writes with rows from a separate read-only PostgreSQL connection. They include the grant and withdrawal receipts, original post IDs, reply and ticket comment IDs, authors, and exact text. Channel receipts use the six inventory axes in order (entry, transport, principal mode, operation, stage, audience). Ticket receipts name the MCP tool and sponsor. The native agent's same-audience ticket key requires the native ticket tool.

The HTTP fixture supplies synthetic local session identities to the real local authority checks. The native Fern check scripts tool calls on a seeded, requester-free worker run. The paired program verifies its sponsor's credential on each MCP call. Native ticket tools require a separate grant. A local model independently choosing these tools and writing a reply remains a separate evaluation. Hosted UOA sign-in and websocket delivery also require separate evidence.

## Missed weeks and signed recipients

Maxis ran the standalone seed at `37e77f6874` against fresh loopback PostgreSQL 16.16 with the default visibility. It exited 0 with empty stderr. The operator confirmed the organisation, Trigger and three protected standard rooms in PostgreSQL. The archived stdout contains the fixture identifiers. [Standalone seed receipt](../../../docs/testing/agent-permissions/weekly-standalone-seed-37e77f68.zip)

Pass `--recipient-only` to run the missed-week case and the signed HTTP/MCP recipient cases. Run the default selection to include the already-committed recovery scenario.

Pass `--signout-only` to exercise a standing grant across a signed session ending. The calendar owner grants consent, signs out through the session API, and verifies that the old session receives 401. The first scheduler sweep publishes `17` using the original grant. The owner starts a fresh local fixture session and withdraws consent. The next sweep records a skipped occurrence with zero calendar reads and zero message writes. The receipt includes the grant, session revocation, original post and skipped delivery so the sequence can be checked against database commits.

Pass `--retirement-only` to retire the destination after the first publication. The manager deletes their own fixture channel through the signed channel API. PostgreSQL retains the original post and stamps the channel as archived and deleted. The next occurrence for that destination produces zero calendar reads and zero writes. A second, active room still receives its scheduled count of `29`.

The missed-week case resumes at 09:01:01 London time the week after a wholly missed 09:00 occurrence. The grant remains active, and the read-only observer starts with zero destination posts. The first sweep records a missed receipt and no calendar read or message insert. Two sweeps contend for the next, eligible civil occurrence, yielding one aggregate read and one stored count of 29. Replaying both after the commits adds nothing. The original crash scenario retains the already committed receipt when its claim is recovered at the next civil occurrence.

The signed recipient case uses a normal bearer session and paired MCP credential for the same enrolled local person. It uses real loopback HTTP on the fixture's existing Fastify instance, normal resource routes and MCP Streamable HTTP. It checks both original post IDs and counts before and after source withdrawal, verifies quotes on their exact roots and then removes the recipient's destination membership through the ordinary route. Both clients must lose read and write access while an independent signed member can still read the snapshots. The [frozen keys](weekly-publication-recipient-keys.json) distinguish this destination membership control from ticket scope withdrawal. No model is required for the signed recipient or missed-week scenarios.

On Minis the pre-fix product `78c4ad943baef61cd6572e08517c63a760d82d32` performed one calendar read and posted the wholly missed week. The baseline log SHA-256 is `6ab86218cd88fdea46f9bb2a3b79337e3dc383f1c3e5a38badff460af385823b`. The worker fix `5f047553df` passed the missed-week check with zero old reads or posts. The focused run with fixture `3869951e4788f086d18afb45216249000e76ab13` passed the missed, same-recipient and original recovery scenarios. Its log SHA-256 is `ccba408099b56d63765ea36ea000ab01cd55fabda17b09858302568ec67f01b7`. These component runs use only synthetic local accounts and their ordinary signed and scoped credentials.

For separate read-only custody, set `NESSIE_WEEKLY_OBSERVER_DIR` to a fresh exchange directory and provide the exact product hash in `NESSIE_WEEKLY_PRODUCT_REVISION`. Set `NESSIE_WEEKLY_INVENTORY_PATH` and `NESSIE_WEEKLY_INVENTORY_SHA256` to the candidate's independently materialized census and approved digest. The test emits a prospective `ready-plan.json` next to the exchange and waits for an acknowledgement before signed actions. It then waits for a fresh, digest-bound acknowledgement at each checkpoint. Keep the observer's database connection and raw evidence outside the exchange. This mode applies to the same-recipient case.

Pass `--matrix-only` to run ten candidate keys through both transports with an allowed and denied target for the same person and operation. The matrix uses separate protected destinations for the current grant, withdrawn grant and changed membership comparisons. The denied ticket is linked to its own protected room. Both weekly excerpts remain readable when ticket access is denied. Updates against the same target run in order. Independent read calls and writes to distinct targets may overlap.

The matrix launches one genuine signed Trigger in a separate calibration thread using the loopback mock provider. It uses that thread for known signed HTTP and paired MCP reads and writes before the measured attempts. Expect zero additional starts for recipient use. Observe physical `stream.start` frames and Trigger admissions independently. The departure-only quote controls and the paired write-scope-only ticket control lack the same allowed counterpart and remain outside this matrix. The two membership-change retrieval keys compare the same member retaining access after somebody else leaves against that member losing access when they leave the alternate room.

Set `NESSIE_WEEKLY_WIRE_DIR` to a new private directory to retain exact response bytes by attempt without credentials or headers. The matrix uses the same prospective handshake with the multi-target observer. Use a freshly migrated fixture database and a separate SELECT-only observer role before beginning a held run.

Pass `--matrix-quote-only` to replay the two channel quote keys. The real decision consumer settles each persisted quote's orchestration job before the post-attempt observation. The fixture supplies a scripted no-action engagement answer when the ordinary consumer calls the classifier. The run subscriber remains active, so an independently admitted follow-up would still be recorded. This reproduces the specified synthetic decision profile.

## Task owner editing the weekly hour

Pass `--cadence-only` to reproduce the existing member’s attempt to move her own weekly task from Wednesday 09:00 to 10:00 in Europe/London. Ada owns the calendar and the task in the protected Weekly review room. The editor saves through `PUT /api/v1/workflows/triggers/:triggerId`. At product `306835dc1b3dde6e9c6f98a96f9c1f415e5934d4`, that route requires an organisation owner or admin. Ada’s signed request returned HTTP 403, `FORBIDDEN`, with the message “Owner or admin access required”.

The signed consent reads before and after the refusal returned the same authorised 09:00 scope. The scheduler kept publishing under the original grant. PostgreSQL retained the first message, including its original commit timestamp of `2026-12-11T05:35:39.035457Z`. The refused save left no 10:00 occurrence or new consent scope to exercise.

| Scheduled occurrence (UTC) | Count | Calendar reads | Message inserts | Delivery and message ID |
| --- | ---: | ---: | ---: | --- |
| 2027-10-27 08:00, before edit attempt | 17 | 1 | 1 | `f3ac59b5-7f0b-4af2-95fe-aa4236709d83` |
| 2027-11-03 09:00, after refusal | 29 | 1 | 1 | `339826d1-c127-42ca-aa30-2f0c9a8f7ed0` |

The task was `c09f1f83-081d-423d-9080-d99206da5e8c`. Both delivery receipts reference grant `2752b69c-3907-4f56-94c9-fdca32eacd85`. Both signed reads returned scope `b3ab3994876fe36fe2763fbd724becde3c2ae94fd40472aa60b64ace0d18a3ca` for channel `2e864b16-579f-4735-9a13-1686503033ba`. The refused edit’s action request ID was `b17d8e18-0299-4d1c-aa93-85134c419c21`.

Minis ran fixture `933ee51bc6f9641dedecc015db3d2f71d0380a1e` through local Fastify with Node 24.23.0 and PostgreSQL 16.16. Builderella timed out before issuing a job ID. The bounded local run used warmed dependencies and a fresh migrated database. One fixture case passed with zero skips. Test log SHA-256 was `dc06afdab8ad038a07ee8b855228335897bd220f5c19935f018cc20f5075d079`.

## Organisation owner editing her own weekly task

`--cadence-only` also runs Rae’s case. Rae owns the organisation, the scheduled task and its source calendar. Her local session gets its role from her enrolled membership. Through the signed task editor API she saved a change from Sunday 09:00 to 10:00 in Europe/London. The destination stayed in the same protected Workshop room.

| Scheduled time in London | Consent at that occurrence | Calendar reads | Message inserts | Result |
| --- | --- | ---: | ---: | --- |
| 13 Dec 2026, 09:00 | Original grant | 1 | 1 | Published `1` |
| 13 Dec 2026, 10:00 | New hour awaiting consent | 0 | 0 | Skipped with `weekly_projection_not_authorized` |
| 20 Dec 2026, 10:00 | Fresh grant for 10:00 | 1 | 1 | Published `2` |

After the save, the consent route returned `eligible: true` and `authorized: false`. The original grant row still had an empty withdrawal timestamp and referred to the previous launch revision. Rae reviewed the changed scope after the skipped occurrence and authorized it. PostgreSQL recorded withdrawal of the old grant and creation of its replacement in the same commit. Rae could still read the first post after renewal, and its ID and commit timestamp matched the original.

Minis ran the positive case on product `306835dc1b3dde6e9c6f98a96f9c1f415e5934d4` with fixture `aff26158cff31e6d2267d25ce1ed5266044dae71`, Node 24.23.0 and loopback PostgreSQL 16.16. The real scheduler ran at the fixture’s three supplied occurrence times. The bounded run passed with zero skips and exited before the worker benchmark window. The receipt includes the signed request IDs, reviewed scope hashes, grant revisions, delivery IDs and original message commit. [Minis acceptance receipt](weekly-publication-manager-receipt.json)

## Organisation owner changing the publication room

Run `node api/test/fixtures/run-weekly-publication.mjs --destination-only` for Rae's signed change from **Workshop weekly review** to **Workshop weekly counts**. Both are protected rooms in Rae's team. Rae belongs to both, and both have the same publishing agent. The task editor sends the new channel ID. The API selects that channel's default thread.

| Scheduled occurrence in London | Grant and destination | Calendar reads | Message inserts |
| --- | --- | ---: | ---: |
| 13 Dec 2026, 09:00 | Original grant published `1` in Workshop weekly review | 1 | 1 |
| 20 Dec 2026, 09:00 | Edited destination awaiting consent. Delivery skipped with `weekly_projection_not_authorized`. | 0 | 0 |
| 27 Dec 2026, 09:00 | Fresh grant published `2` in Workshop weekly counts | 1 | 1 |
| Repeat sweep at the same instant | Both rooms retained their single post | 0 | 0 |

After the save, the signed review showed the new room as eligible and unauthorized. The old grant row remained on its original launch revision until Rae explicitly authorized the new scope. Both successful aggregates used the same personal calendar. The old room still served the original message ID and text, and the independent PostgreSQL observer confirmed its original commit time.

Minis ran the destination case on product `0862c313e4` and fixture `9ba4380d63` with Node 24.23.0 and disposable loopback PostgreSQL 16.16. The loopback calibration and the destination case each passed with zero skips. Builderella timed out before accepting the submission. The bounded local run started after the Trigger timing trial finished. [Signed HTTP and scheduler receipts](weekly-publication-destination-receipt.json)

## Member calendar-count consent

In the Studio team, open the Weekly reporter agent and choose **Triggers**. Ada is an enrolled organisation member and owns the existing weekly task and calendar. Review the Wednesday 09:00 Europe/London count for Weekly review, enable it, leave and reopen Triggers, then turn it off. Reopen Triggers again to check that the switch is off.

Run the signed route regression against a migrated, disposable loopback `weekly_projection_test` database with the guard enabled, from `api/`:

```sh
node --require ../scripts/agent-permissions/loopback-only.cjs --import tsx --test test/fixtures/weekly-member-consent.test.mjs
```

On Minis, product and fixture revision `a4fc368f9e69cdad5eb92b3c7263d7eb574e9c41` passed the rendered Triggers tab test and the signed loopback test with Node 24.23.0, warmed workspace dependencies and a fresh migrated PostgreSQL database. The rendered test mounted the shared agent’s real Triggers tab with a member session and exercised the switch through grant, reopen, withdrawal and reopen. The signed test used Ada’s enrolled `member` role from the Studio team. It read Weekly reporter through its ordinary agent detail route, discovered Ada’s private task and verified the same grant lifecycle. Cy, another enrolled member in the destination channel, received an empty list. Both generic trigger lists and the schedule edit returned 403. Generic trigger detail returned 404. The test found zero active grants and zero task runs at the end.

The rendered and signed tests each passed once with zero skips. Their TAP log SHA-256 values are `b744452294ec1dcf561ba3762cc9e50462881e24ce971098df43e3eb89cc84ea` and `63a52ded4ccf18d135ef710f5046275f623a311792398f7b8c2213aa563dc7f9`, respectively. The interactive browser journey remains for the integration owner on the shared local fixture.

The rendered member test also changes the task’s scope between review and submission. When the server rejects the change and removes the task from the refreshed list, the Triggers tab shows the rejection and removes the task name and switch. Leaving the team clears the message.

## Member replaces the source calendar

Run `node api/test/fixtures/run-weekly-publication.mjs --calendar-source-only`. The batch uses one migrated loopback database and one HTTP server. Each of 52 enrolled members has a private weekly task and protected room. Each driver creates its member’s personal calendar, adds an event and grants access from the publisher’s weekly permissions list.

After the first count, 50 members delete and recreate their calendars. A second signed request using the old consent scope must fail. Two members keep the original calendar. One also tries to rename it, which the personal calendar API rejects. At the next occurrence, only those two calendars may be counted. After fresh consent, all 52 tasks must publish exactly once. Repeating that sweep must preserve every original post and commit timestamp. The fixture reports observed HTTP concurrency separately from the number of owner/task cases. It adds no formal permission inventory keys.

Minis passed the four-driver baseline on fixture revision `1f4b451cd8c4aea185a364611890594f02b7ed67` and product base `a27234baa7`, using Node 24.23.0 and PostgreSQL 16.16 with commit timestamps enabled. Peak signed HTTP concurrency at the server was four. The scheduler processed each phase in one sweep.

| Wednesday at 09:00 in London | Calendar count queries | Message inserts |
| --- | ---: | ---: |
| First publication | 52 | 52 |
| Replacement awaiting consent, plus two original-source controls | 2 | 2 |
| Fresh consent, plus both controls | 52 | 52 |
| Same occurrence repeated | 0 | 0 |

Across 50 replacement tasks, PostgreSQL recorded two distinct source IDs and two distinct grant IDs per task. All other scope fields matched within each pair. The 50 denied deliveries and 106 committed publications produced zero agent runs. For example, the first count of `1` in task `e2c177ee-4fbb-4996-9a52-f733394299e7` kept message ID `fd8b81bc-d780-4370-b2e4-9eb42e322ce4` and commit time `2026-12-11T06:44:37.826811Z` through renewal and repeat. The later count of `2` had message ID `ab819f21-3f83-4b33-8ed0-3ae3bdb25a0c`.

Builderella timed out before accepting the submission. The local run used read-only warmed dependencies and the worker built on the product base, two CPU cores and a 3 GiB process-group memory limit. Both the loopback guard and batch passed with zero test skips. The batch log SHA-256 is `b9d08159feebc814916c75faba9310d1bcaa58fb1d67d53a376f5871bac2ace5`.

### Concurrent signed calendar operations

The same command now starts all 52 member drivers together in each phase. The fixture issues their enrolled sessions during setup. For each owner's first signed `POST /api/v1/comms/calendars`, a test hook waits after authentication until all 52 requests have arrived, then releases them to the ordinary handler. The check matches distinct authenticated owners, request IDs and attempt IDs, and requires at least 50 overlapping server arrival-to-response intervals. Later signed requests run freely. Each member's own operations remain sequential, and every scheduler sweep waits for the preceding phase to finish.

Minis ran fixture `b1018d824bfec62c82bb980893a5091a5c3406fe` on integration base `4064a1f9cd`. All five driver phases, including final verification before and after repeat, reached 52 active drivers. All 52 initial signed creates overlapped at ingress. After preparation, the server also observed 52 simultaneous requests without the hook. The run completed 769 signed requests across 52 distinct owner/task cases. It added zero formal permission keys. A preliminary run without the hook reached 52 active drivers but only 10 overlapping initial creates and failed the ingress assertion.

| Elapsed time on Minis | Four-driver baseline | 52 drivers |
| --- | ---: | ---: |
| Setup, including session issuance in the 52-driver run | Unrecorded | 2.268 s |
| Lifecycle batch, from preparation through final repeat verification | Unrecorded | 49.278 s |
| Node test case, including setup and teardown | 56.236 s | 51.562 s |
| Node test invocation, including module loading | 109.544 s | 85.729 s |
| Container start through migration, guard and test exit | Unrecorded | 100.041 s |

The same 52 cases took 4.674 seconds less within the test case in this pair of runs. Startup also varied. The four-driver baseline recorded neither a separate setup time nor a separate batch time.

The four sweeps again recorded 52, 2, 52 and 0 calendar reads and the same numbers of message inserts. PostgreSQL confirmed 106 delivered occurrences, 50 skipped occurrences and zero agent runs. All 50 replacement tasks had two distinct sources and grants with matching remaining scope fields. The two controls retained one grant each. Every original message ID, content and commit timestamp survived the repeat.

Builderella timed out before issuing a job ID. The guarded Minis fallback reused the same read-only dependencies and worker build. The test process group had two CPU cores and a 3 GiB memory limit. PostgreSQL had one CPU and 512 MiB. Connection limits remained 10 for the API, 6 for the scheduler client and 1 for the read-only observer. Batch and guard each passed once with zero test skips. The batch log SHA-256 is `1639bf4cd9182b11fd9584c36d954b1548a4871c8db24d6f07443f3d9eda1790`.
