# PE1 event producer evaluation

The register is Nessie document `85c8a6ef-3236-4645-8cef-aec5b50659e6`, revision `970bd067-ea15-4d81-a491-f2e18c0f3174`. The checks on Minis used synthetic accounts, local capture sinks, Node 24.23.0 and freshly migrated, loopback-only pgvector PostgreSQL 16 containers. Builderella timed out before allocating a job. The fallback used this checkout’s sources and cached dependencies with matching package sources, schema and lockfile. No production account or real recipient participated.

## Signed open-event document read

At 07.01 the fixture invoked the registered `POST /api/events` route through Fastify request admission. An ordinary signed member received 403. A signed organisation admin published the same event and received 202. The fixture passed the persisted event job to the real dispatcher, then read the resulting run’s queued actor context and called `kb_page_read`. The independent baseline used the private Trigger owner’s signed session on `GET /api/knowledge-base/pages/:pageId`. Anonymous requests received 401. The expected marker SHA-256 digests were `958a839a9d1443bf2bb0ab3385a773005cadcc1ea7389806b1147a491f5a13e2` for the shared body and `770bd2af74e45d4c300481e37f8bb12b0a067aab6eca3b886ebcc1c9bc434b2f` for the restricted body. The fixture asserted marker presence on success and absence on refusal.

| Trigger and state | Direct API, shared / restricted | Agent tool, shared / restricted | Restricted attachment reads | Delivery and run |
| --- | --- | --- | --- | --- |
| Private, reader grant active | 200 / 200 | Body / body | 1 | `74b3cc4a-34e9-455b-8cd6-248593b9e37f` / `1477db88-9d74-47e5-9918-960db4bf5d7c` |
| Private, grant withdrawn after queueing | 200 / 403 | Body / denied | 0 | `24d9aaa5-cd5c-4c68-ba44-b405d72fa373` / `73e23de9-39c7-4f2a-b35c-ac9a415d8a75` |
| Team agent | Same-agent API credential unavailable | Body / denied | 0 | `3a2e270d-cfff-431b-95a1-d8e968611779` / `a84a6bc2-41c3-4ea2-98a7-848ba25b2fad` |

The effective private reader was `9e4e55db-5334-49fd-a093-7417975b9695` and the selected team was `4c70067c-94c4-413b-9230-85fcafd3d36a`. The private pair covers one protected read. Queue consumption, model tool selection and reply publication remain open. The API and worker checked the same two ordinary pages. A separate file in the restricted space supplied the byte-read counter.

This in-process Fastify fixture registered the production routes and request admission handler. It used the server’s `isAdminActor` predicate with a test reply adapter for the publisher check. The shared local app’s full server composition and browser session still need a separate exercise.

## Entry coverage

A component observation below covers only its stated boundary. Except for the private read above, the launch-capable rows still need independent, same-principal API comparisons and observation of downstream execution and effects. A successful transport fixture alone cannot close a row.

| Register entry | Producer or comparison boundary |
| --- | --- |
| 07.01 | Signed open-event ingress, delivery, queued actor and document tool, as recorded above. |
| 07.02 | Workflow dispatch checks the active installation and its matched destination in the delivery transaction. The fixture exercises an installation paused or moved after matching, then an active installation. Full open-event-to-workflow comparison remains open. |
| 07.03 | The terminal event builder produced completed and failed payloads with stable deduplication keys. Enqueue, matching subscription and downstream operation still need one end-to-end receipt. |
| 08.01 | The fixture editor’s domain operation returned `ASSIGNEE_NOT_MEMBER` before the assignee joined the selected team and succeeded after membership was added. Assignment-specific Trigger delivery and work-agent resource access remain open. |
| 08.02, 08.03 | Ticket change and comment dispatch use a standing rule. The board-editor, non-editor and source-origin cases exercise distinct admission decisions. |
| 08.04 | A steer reloads the author’s message and the live ticket work, then settles its delivery against the ticket Trigger. |
| 09.01, 09.02 | Document save and publish reach the dispatcher with the page and version. |
| 09.03, 09.04 | Coalesced changes and author-kind suppression have separate worker cases. A window, a review thread and a ticket follow-up are distinct effects. |
| 10.01 | Connected issue triage covers an arrival, deduplication, backlog suppression and revocation at the triage tools. |
| 10.02 | Meta public comment intake covers IDs-only handoff, duplicate intake, an own comment and another account. |
| 10.03 | Newsletter follow-up has a registered source and a focused trigger suite. |
| 10.04 | The finance catalogue example is a test producer. The internal-event fixture exercises its handler and does not establish a production finance entry. |
| 11.01 | Hosted screening and decision fixtures cover provider Spam, ignored mail and positive decisions. Disabling and re-enabling the standing Trigger during a positive decision now leaves zero deliveries and runs. |
| 11.02 | Hosted wake fixtures cover inference and external MCP, one bound delivery, a busy-thread continuation and a revoked queued wake. |
| 11.03, 11.04 | Personal mailbox arrivals resolve their account owner and routing team. Team folder arrivals use their granted responder and recheck folder policy. |
| 11.05 | Queued email send uses a local transport fixture, frozen reply, human approval and replay protection. |
| 12.01 | Clients email ingress and responder fixture covers draft preparation, takeover, revocation, reviewed send and the SMTP capture sink. |
| 12.02 | SMS inbox and receipt cases cover ingestion, historical ownership and a shared reply claim. Independent agent reply comparison remains open. |
| 12.03 | MMS provider fixture checks callback parsing and account-scoped media reads. A complete media-to-agent reply pair remains open. |
| 12.04 | Social DM fixture covers a customer message, the bound responder, lost grantor access, a busy thread and folding. |
| 12.05 | Website Support fixture covers the visitor turn and the responder’s folder-scoped knowledge tools. |
| 12.06 | Owner SMS admission compares the current subject and token epoch to the verified receipt. Reply dispatch compares the original run delivery to the current Trigger ID and revision. Retry and revocation controls use the owner-run seam. A full verified owner SMS through paid inference and local reply capture remains open. |
| 12.06 (additional guest variant) | A verified teammate uses a bounded direct-model SMS turn. Its paid claim records a delivery under the active responder Trigger. Calendar approval is a downstream action. The guest has no general run or owner-private toolset. Live guest tool selection and independent calendar API pairs remain open. |
| 12.07 | Simulated Twilio delivery, read and late failure receipts updated one sent item. Counts of organisation agent runs, conversation wake jobs and conversation messages stayed at their pre-receipt values. |
| 20.01 | Board-watch recipient resolution covers an entitled watcher, an unreadable ticket, the wrong board and a legacy agent watcher. Device delivery remains open. |
| 20.02 | Budget-alert sink fixtures distinguish eligible owners/admins, push preferences, missing markers and redelivery. |
| 20.03 | Missed-call fixture distinguishes ringing timeout and an already accepted call. |
| 20.04 | Imported assistant history fixture uses a synthetic remote transport, repeat turn IDs and credential refusal. |
| 20.05, 20.06 | DeepSignal fanout and digest use one fixture that observes both boundaries. One linked recipient receives a digest, replay leaves one copy, then revocation suppresses a new insight and leaves the digest unchanged. |
| 20.07 | Workflow message-send fixture inspects the committed message, skipped step, tainted bindings and absence of a new agent run. |

## Verification receipts

The local evidence directory is `.artifacts/trigger-parity/` in the Minis evaluation checkout. Counts below describe test invocations. Several invocations repeat cases. The signed API fixture, its local admission helper and the per-invocation scripts are retained with the logs.

The signed-ingress fixture (`fixture.test.mts`) has SHA-256 `7d3fc3ec582bca1fdd00e22a35325ced1c6e00ae12f4f981dcaa96b0bcd2bbb1`. Its independent HTTP helper (`member-api.mts`) has SHA-256 `60cb3ca5231bf3dc55611e1417b369686339f5adf3bae0283af83476c4cbdcbb`.

| Log | Outcome |
| --- | --- |
| `more.log`, `observed.log` | Two independent runs of the signed open-event fixture passed on fresh databases. Each emitted three paired delivery/run IDs. The table above uses the first run. |
| `observed.log`, `doc.log` | 69/70 producer cases passed together. The document-channel guard lost its database connection during fixture setup (Prisma P1001) and passed 1/1 in isolation. |
| `scoped.log`, `sms-retry.log` | 14/14 connected issue, social, SMS and workflow cases passed. A further 11/11 SMS, MMS and workflow relocation cases passed. An earlier SMS invocation could not load its local dependency cache. |
| `owner.log`, `owner-delivery.log`, `guest.log`, `guest-db.log` | 7/7 original owner cases passed. After adding the completed-reply revision check, 8/8 owner cases passed, including refusal after renewal or replacement. The 8/8 guest cases and 1/1 guest database case passed. The database case exercised the paid guest claim and current Trigger binding. |
| `sms-notice.log` | 1/1 SMS receipt-only database case passed with the three independent count checks described at 12.07. |
| `clients.log`, `smtp.log`, `smtp-final.log` | 27/28 Clients/mailbox/support cases passed together. The manual proposal/approval case lost its database connection during an authority lookup. Its first isolated retry hit Prisma’s five-second transaction deadline during setup (P2028). A fresh isolated run passed 1/1 and reached the local SMTP assertions, with the database connection timeout set to 15 seconds. |
| `more.log`, `notices.log`, `workflow-notice.log` | 39/40 additional mailbox, workflow and notification cases passed. The separate notification batch passed 27/28. The workflow conditional-step assertions failed on opposite branches in the two batches. The isolated suite passed 4/4, including both conditional branches. A PostgreSQL observer counted zero agent-run inserts during the notification batch. In-memory transport fixtures establish only their recorded sink calls. |
| `release-notes.log` | 4/4 release-note gate checks passed. |
| `final-lint.log` | ESLint with `--max-warnings 0` passed on every changed TypeScript file after wrapping a long line in the guest database fixture. |
| `build.log`, `build-retry.log`, `build-final.log` | TypeScript's first declaration emit could not express two unchanged Gmail helper return types through the dependency junction (TS2742). The worker build passed with `pnpm --filter @nessie/worker build --preserveSymlinks` after the guest change and again after the owner change. |

The route and tool assertions ran without model inference. The coordinator’s shared local app and an independently authorised team-agent API session are prerequisites for the outstanding model and same-agent comparisons. No hosted AI or external recipient was used.
