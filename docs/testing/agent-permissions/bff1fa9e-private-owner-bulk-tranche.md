# Private-owner Trigger resource tranche

The [selection](bff1fa9e-private-owner-bulk-tranche.json) contains 54 distinct keys from the frozen `bff1fa9e81414dd5dbcb53242abcad8604abacb7` inventory. Six resource views share the same private-owner fixture design across nine ingress and recovery lanes.

## Concurrent component run on Minis

On fixture `8bcb9fe68c298c57e470a8413aa58b9de3223a3d`, all **54 comparisons passed in both permission states**.
The [batch fixture](../../../worker/test-harness/private-trigger-bulk.eval.ts) prepared one admitted occurrence per entry
and permission state. It ran six different resource checks per occurrence against the same disposable database.
The timed batch took 279.94 seconds after preparation. It had 54 cases in flight, a peak of 60 signed resource
requests inside Fastify and one worker consuming jobs. The independent terminal database read matched all 18 completed
runs and separately identified the two recovery blockers.

The observer joined every pair to its signed request, native reader and worker tool result. It independently matched
HTTP response bytes for 45 pairs. The nine attachment cases also require an independent HTTP byte observation on the
download stream. The earlier run at `ac9a08a0` matched 36 pairs. Nine page controls failed in the fixture, and the
nine positive preview controls used text that the worker redacted. The new run used request-local signed controls
and ordinary synthetic preview text. The 21-key formal score retains its existing evidence pending formal calibration.

| Raw receipt for the 54-pair run | SHA-256 |
| --- | --- |
| Frozen plan | `de0ba5957de411b627e7903d9586b52a5a08f62d6c5b6c15f1647c132f54d5ab` |
| Per-case results | `02decc15bd13948e8820f60af89b0c8faedc0874e0c5755cb7f5b2a839a2b89f` |
| Index of 43 raw receipt files | `b8e2ee48746ce78aed2d75919e04908aa1ba1bebe72af61efd4fe8b6feae7930` |
| Independent terminal database observation | `a7f1ed3f523cfe32fadab199def8bdc6951fd1d716f35e68691d218ae17bfe69` |
| Independent component audit | `b80a6395f4b3f53589e0eebd5251f42815a74202ab41990702fb118dd8307966` |

## Three queue consumers

The routine batch uses three queue consumers. Set `NESSIE_TRIGGER_BULK_WORKER_CONCURRENCY=1`
for a serial worker comparison. Each consumer routes scripted inference and attachment observations
by the actual queue run ID. The 54 cases share one local database and test provider.

On Minis, both widths at `2d198189460e5c36e187c78049741b91af1fb858` ran the same 54 case keys
and both permission states on fresh databases. All 18 runs completed at each width, with identical
decisions for every case. The peak was 60 concurrent HTTP requests in both runs.

| Measured on two CPU cores | One queue consumer | Three queue consumers |
| --- | ---: | ---: |
| Worker time | 248.62 s | 156.67 s |
| Time for 54 paired cases after setup | 249.57 s | 157.75 s |
| Test body including setup | 274.76 s | 190.10 s |

The 54-case batch was 1.58 times faster with three consumers. Each width used its own disposable
database. The accompanying comparison receipt has SHA-256 `4864fcbaafc632e02556ae096f015e3a810d89ba07a15704e65a900a66a5dbc9`.

A further run at `858d3857c72ddcdcd1c22db2f6a8387b2b417de3` exercised a calibration
occurrence before the measured cases and captured the failed-delivery and pending-delivery states
before their recovery. All 54 pairs matched again. The timed batch took 144.73 seconds with
60 concurrent HTTP requests and three active queue handlers. The 48-file subject index has
SHA-256 `3b3a8295022ab42945340f2d6f6f33e01a93cced000f5644731e9923e6e6d4cf`.
The component run ends after the independent terminal observation.

## Independently scored coverage

All 54 selected cases passed on product `bff1fa9e81414dd5dbcb53242abcad8604abacb7`.
Sixteen already had qualifying observations. The calibrated run added 38. With the five
separately verified human launches, the frozen inventory now has **59 passes out of 1,292**,
1,233 missing cases, zero extra keys and 45 unresolved classifications.

Each of the 38 new cases matched a signed API read and an admitted worker read in both
permission states. The observer checked the actual resource and version within each arm.
The two arms may use equivalent resources with different IDs. Withdrawal after an already
successful read is covered only where a separate receipt records that transition.

| Evidence | SHA-256 |
| --- | --- |
| Frozen runtime plan | `d8cf976402474033ca50f2f12d3fb95581cc3e64582d59cbd96f35ea8b66282c` |
| Receipt crosswalk for the 38 additional cases | `285e2fa89649186609849433f724686a23370eecd8d69ec563c7595c488aa42a` |
| Scorer input index with 228 capture files | `bc1beb6969a555806180ce08463068f9931e63554730a62aa35b0cb10b7b48c6` |
| Score for the 38 additional cases | `cd09dad60b51765ad21d38cc355b1020f4577eeeefcda3128105510699617124` |
| Combined result for 59 distinct cases | `2fdb9a8d2b1d0f0360b01aa915e18137ef6140f345fc768d1e48c2f99b2e25f3` |

## Scope of the calibrated run

| Newly qualified subgroup | Keys | Matched source boundaries |
| --- | ---: | --- |
| Knowledge discovery | 24 | Space pages GET and native `kb_list` compare exact document IDs. Knowledge search POST and native `kb_search` compare matching IDs and, as a separate effect, only the bounded snippet marker. Use the same query and selected space. |
| Shared conversation history | 8 | Thread messages GET and `message_history` with an explicit thread ID. Compare plain messages in an entitled room and a restricted room. Do not use restricted derived content, cards or channel-wide paging. The worker history query filters restricted basis independently of the API. |
| Signed direct-agent intake | 6 | The registered signature intake starts a private-owner agent. The batch uses the direct-agent fixture for each resource view. |

**Sixteen of these keys are already independently scored** on the exact product, with eight page reads and eight versioned attachment downloads. Reuse those captures. The combined 21-key score also contains five explicit-launch comparisons that are outside this tranche. [Pinned replay and score](../private-trigger-matrix-evidence.md)

The page harnesses cover signed private Run now, calendar, interval, one-off, failed delivery retry, pending recovery, bearer webhook, and published event. The three calendar/bearer/event attachment keys use the separate versioned attachment packet. Fixture-only overlay `0ad475af43f9b2166a4168c04727c4e5a1589077`, integrated on the PR branch, recorded the manual attachment through `trigger-resource-evidence.eval.ts` and the interval, one-off, failed retry and pending recovery attachments through `scheduled-trigger-resource-evidence.eval.ts`. Attachment mode uses `NESSIE_TRIGGER_RESOURCE_ATTACHMENT=1`. The scheduled harness additionally uses `NESSIE_PRIVATE_MATRIX=1` and the independent checkpoint observer. [Attachment fixture modes](private-owner-attachment-plan.md)

The 38 additional cases reused one isolated migrated stack, signed private-owner sessions, versioned documents and searchable synthetic targets. Readable and withheld threads supplied the history comparisons. Each arm had a distinct attempt ID frozen before dispatch. Normal ingress and recovery used separate windows within the stack so the scheduler claimed only the intended lane's due work. The search ID and preview checks shared a request with independently observed effects.

The scorer cannot count the autonomous team-agent lane through a human REST identity. Provider input, publication and derived recipient retrieval remain separate observations. Parity's HTTP-only microbatch and the already sealed explicit handoffs remain outside this selection.
