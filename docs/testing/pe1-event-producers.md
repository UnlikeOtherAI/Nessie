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

The historical `5713e550f4` replay joined the page GET, run, ToolCall and provider result. Its delivery did not retain the immediate publisher or producer request ID. That 07.01 attribution remains open on the historical revision.

## Signed producer routes and worker effects

Minis ran all 12 checks at `7176f594596dc9ee4ec767ce0172c29dbdb24018` using Node 24.23.0 and a fresh, migrated PostgreSQL 16 container. All passed with zero skips. The migration check exercised both generations of queue writers, retained delivery reservations and unattributed history. The source checkout used the locked third-party dependencies and its own regenerated Prisma client. Signed routes ran through Fastify. The hosted authority and mail/SMS providers were synthetic.

The frozen fixture plans and per-attempt captures are in [the event-producer register](agent-permissions/event-producer-pairs.json). Each plan fixes the six register dimensions, candidate revision, actor, resource and both arms before the first operation. The archive retains the original JSON and its SHA-256. The fixture timestamps and IDs correlate observations within an attempt. The coordinator owns physical-start and publication observations on the integrated revision.

| Entry | Signed or connected product input | Worker or delivery observation |
| --- | --- | --- |
| 07.01 | The signed local administrator publishes a fact with a request ID. After demotion, a new POST is refused. | The delivery's immutable publisher matches the original queue job and request. A different private owner is the queued run's effective reader. Revocation prevents the pending event and the failed-delivery retry from starting work. The separately simulated hosted identity check uses the original UOA custody reference. |
| 07.01 (scoped replay) | Two signed administrators reused one key across teams and event types. The original request retried as existing. | Four scoped queue IDs produced three matches in the configured team. After queue retention, a repeat produced zero additional deliveries. Revocation is checked on both new ingress and a previously queued event. |
| 07.02 | A signed administrator publishes to a workflow installation with a channel-derived team. | The workflow run records its service controller while the delivery retains the original human. The demoted publisher loses access on a new request and at dispatch of a previously accepted job. |
| 08.04 | The board editor posts a steer to the ticket work thread. A teammate without board edit access receives 403. | The editor's steer produces a delivery and one additional run. The denied request creates no message or run. The work agent has a different identity from the editor. |
| 09.01 | The member creates a document in the watched space (201). Creation in a private space is refused. | The change worker opens a review and queues the agent. The refused write adds no delivery. |
| 09.02 | The editor has an explicit project-scoped publication grant. Publishing the watched page succeeds. Publishing a private page outside that editor's access is refused. | The saved draft alone produces no publish review. Publication produces one review. The rejected page remains unpublished and adds no delivery. In both document cases the agent reads as itself. |
| 11.03 | The connected mailbox poller receives a synthetic Gmail message. The mailbox owner's registered thread GET returns the marker. After disconnect it returns 404. | Native `gmail_thread_read` on the queued private actor reads the same thread as the owner. After disconnect the tool refuses before provider I/O and the wake recheck cancels. The independent allowed reads make two provider calls in total. Model-selected invocation and final publication remain open. |
| 12.02 | A signed synthetic SMS callback and its duplicate retain the first sender verdict. | Team reply intake runs once for the eligible sender and zero times for the refused sender. The fixture has no team responder. |
| 12.06 | The same signed callback reaches the owner's private SMS inbox. A duplicate cannot replace the first sender verdict. | The worker queues a private owner reply or a private refusal according to that original verdict. Neither path sends a text or makes a paid model call during the fixture. |
| 12.07 | Signed status callbacks address one sent message. An invalid signature receives 403 and adds zero receipts. | Processing updates that same message, handles duplicates and late statuses, and leaves the organization run, conversation wake and message counts unchanged. The callback and settlement have distinct roles. |

Only 11.03 supplies a same-principal API and native tool pair for the exact registered protected operation in this set. The remaining plans document separate ingress and worker decisions. Independent admission, actual model-selected tool execution and final publication remain with the integrated scorer.

The focused lint passed. The full worker build and the additional routing unit run were stopped on Minis when the Maxis-only execution slot took effect. The disposable database had already stopped. The twelve completed checks and their raw effects remain available in the register.

For the coordinated Maxis slot, use Node 24, the integrated revision's built workspace dependencies and generated Prisma client, a freshly migrated isolated `DATABASE_URL`, fixture-only signing and encryption configuration, and a new ignored directory in `NESSIE_PRODUCER_EVIDENCE`. Run Node's test runner with `--import tsx --test --test-concurrency=1` and these files from the repository root.

- `worker/test/db/open-event-publisher.test.ts`
- `worker/test/db/workflow-event-publisher.test.ts`
- `worker/test/db/public-event-occurrence.test.ts`
- `worker/test/db/event-producer-resource-pairs.test.ts`
- `api/test/sms-inbound-trigger-evidence.test.ts`
- `api/test/sms-status-trigger-evidence.test.ts`

## Entry coverage

A component observation below covers only its stated boundary. The private page and mailbox thread have same-reader comparisons. The other launch-capable rows still need independent, same-principal API comparisons. Downstream execution and publication require their own evidence. A successful transport fixture alone cannot close a row.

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

## 07.02 ordinary event and agent-step boundary

[Trigger creation](../../packages/team-admin/src/workflow-trigger-create.ts) records the human configurator. [Event dispatch](../../worker/src/control/trigger-events.ts) passes the signed publisher to [workflow intake](../../worker/src/control/workflow-trigger-run.ts), which rechecks publication authority and the installation's lifecycle and scope. Intake records publisher provenance on the delivery and creates the workflow run with the installation service as its controller. The [workflow processor](../../worker/src/control/workflows.ts) can use that structural authority to queue the agent step.

The [event fixture](../../worker/test/db/nested-workflow-event.test.ts) uses fresh installations with the publisher still an administrator or demoted after the workflow queued the step. It separately checks the [mailbox actor context](../../worker/src/control/mailbox-actor-context.ts) against [current worker authority](../../worker/src/run/human-authority.ts), then claims and dispatches the real mailbox. The installation service has no supported child admission here. Authorship and publisher provenance confer no execution authority. An authority deferral returns a claimed mailbox to the queue with a later visibility time, clears its claim and restores the attempt budget. The fixture checks workflow and step state, child run count and admission receipts independently.

The nearest supported positive is the [manual human-controller fixture](../../worker/test/db/workflow-execution-recovery.test.ts), which invokes the [supported workflow start](../../packages/team-admin/src/workflow-run-start.ts), checks the child's distinct admission and responsible human, and claims its execution. The claim is separate from a provider start. The signed publish request is a comparator for publication only. The installation service's execution effect lacks a same-principal resource API comparator, so these component observations add no exact-census credit.

The deferred service step and its workflow remain running while the mailbox retries without consuming attempts. [Run details](../../admin/src/components/features/workflows/WorkflowRunDetail.tsx) offer authorized operators cancellation and limit retry to terminal runs. [Retry](../../api/src/services/workflow-runs.ts) preserves the original controller. The run can therefore appear in progress without a repair action that supplies child authority to that occurrence. Manual human start is a distinct occurrence. This recovery finding comes from source and persisted state.

All three focused cases passed on Minis against product revision `bff1fa9e81414dd5dbcb53242abcad8604abacb7` with the updated fixture. Both signed publications were accepted before withdrawal. After demotion, a new publication returned 403. The current and withdrawn arms each deferred one mailbox claim, with zero child admission receipts and zero child runs. The human-controller case recorded child admission and claimed execution. After the recorded Builderella timeout, the local run used Node 24.23.0, two logical CPUs, synthetic fixture dependencies and a fresh PostgreSQL 16 database bound to loopback. The TCP and TLS guard rejected a non-loopback target and allowed the local database probe.

### Recovery on mailbox dispatch

Minis reproduced both deferrals at `7363b9fc5fd86b874050d416e5f7049e66fcbfc0`. The workflow step had a suspension deadline (24 hours by default). Its reaper could fail the run at expiry, but did not settle the mailbox. Waiting for the deadline also hid the reason that this step could never start.

The mailbox now dead-letters the installation service's denied agent step and commits the normal workflow failure in the same transaction. The signed run-details response reports the completed local transform, the failed agent step with its reason, and the skipped following step. Both publisher cases exercise duplicate dispatch, mailbox reclaim and step reaping, with one failure event and zero child runs or admissions. Human reauthorization and temporary outages still defer the original mail. These are recovery regressions and add no formal permission pairs.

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
