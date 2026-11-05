# Latest-main integration verification

The verified runtime revision is 44a65b86e548a323c8c3cca6f01b14ee05a1994f.
It contains both the evaluated source149 and main
9b7428583ed3ecc5798e0f90713386b587c8aab6. The merge was automatic and conflict-free;
Git ancestry and whitespace checks passed. Main changed the shared schema,
run setup, nested authorization and tool-catalog paths, so the combined source
was rebuilt and exercised through the ordinary browser.

The completed [54-case study](learning-results.md) remains attributed to
1496f9d76c6ece46623c662b7692ae3e73df4414. It was not relabelled or replaced.
No additional statistical learning-benefit cohort or sealed confirmation call
was run for this integration.

## Build and focused checks

Portable work ran on Windows Maxis, in the owned D: worktree. The checked
resource snapshot was 5% CPU and 20.7 GiB free memory. Disk contention slowed
startup; no other checkout, process or model was cancelled or reconfigured.
ChatterBox tools were unavailable; no board reservation is claimed.

| Check | Observed result |
| --- | --- |
| Frozen offline dependency install | Passed; existing package cache, no model download |
| Prisma generation | Passed, client 6.19.3 |
| API/worker dependency build | 39/39 successful, 6 cached, 5m44.752s |
| Worker memory/discovery/catalog/authorization/KB checks | 129 passed, zero failed or skipped |
| Real-PostgreSQL context and memory-gating checks | 15 passed, zero failed or skipped |
| Learning harness strict TypeScript and tests | Passed; 33 tests, zero failed or skipped |
| Memory package tests | 82 passed, zero failed or skipped |
| Full worker and memory source linters | Both passed |

The 259 tests supplement the ordinary-user flow below. Source149's earlier
CI and Desktop CI results remain in the other reports. Combined-source
Desktop CI [42064897554](https://github.com/UnlikeOtherAI/Nessie/actions/runs/42064897554)
passed both Windows Native and Linux Desktop Bundle. The corresponding
[CI run](https://github.com/UnlikeOtherAI/Nessie/actions/runs/42064897564)
passed all 18 jobs. The final evidence-only commit must also pass the repository
checks before merge; it changes no runtime input.

Before migration, complete private custom-format snapshots were retained for
the UI, focused-check and learning databases. Their table-of-contents files
were verified; no restore is claimed. Only UI and focused-check databases
received main's four new migrations. The original source149 learning database,
failed runs, grades and ledgers were preserved.
Complete post-verification UI and check snapshots were also retained, with
verified table-of-contents files. These private backups are outside Git.

## Ordinary browser flow

The [plan](integration-plan-44a.json) was registered before submission, with SHA-256
bf3122182c99ef5e602d5848d8f7c120bc8ebe41041fee63f610d26e9e9f70ac.
That hash identifies the original pre-call file retained on Minis and Maxis;
repository JSON copies use normalized UTF-8/LF without changing their data.
Chrome ran on Minis; the rebuilt API/worker and existing Strata/Ollama ran on
Maxis, against the private copied UI PostgreSQL fixture on Minis. All inference
routes stayed local. Paid inference was $0.

The tester clicked Channels, Memory Proof Agent and New conversation, then
submitted the registered message once through the normal composer.
Thread ff002ee9-5baf-441b-99fe-b9b6eae848a3 produced completed run
1e22c44d-cc69-478e-93f2-29f2eb270375, from 17:01:33.298 to 17:03:11.875 UTC
on 5 November: 98.577 seconds. No retry replaced that result.

The eight successful calls, in order, were two memory_read calls, memory_search,
two tool_catalog calls, memory_search, kb_page_read and kb_list.
The first read delivered the full saved 929-character procedure, with no next
offset and SHA-256
c11f3aad045de53ae0b435cc6f19d5190071c7e684bae142d8e81d33f50c0bc8.
Two retained-context occurrences also matched that full body. The second
memory-read preview was truncated; this report makes no complete-body claim
for that second source.

Both KB calls sent the model-generated string publishedOnly="True".
Dispatch accepted the explicit restriction, and the read returned the expected
published version 781f4e89-3c5c-411e-a57f-c6be91c40b75, zero prepared sections,
no next section and completed extraction with no text. No document create,
edit or publish tool ran; normal memory receipts and capture still wrote
product evidence.

The answer reported no text and linked an Untitled published page. The tester
clicked the link inside the actual agent answer. The route canonicalized to
the requested item 529f0167-6bb5-4319-a5b3-e84870130235; a fresh DOM observation
confirmed personality.md, Version 1, an empty body and no comments.
The saved [answer screenshot](evidence/integration-44a-answer.jpg) is from that
actual conversation. No final-file screenshot was captured in this phase;
the actual file's DOM and URL were inspected.

The recorded ledger contains eight chat events, 52,924 input and 2,775 output
tokens, plus seven embedding events with 900 input tokens. The current-message
capture was one 147-input-token embedding, with no generative enrichment call.
Its newly indexed copy had no recall receipt or prompt memory tag.
See the [curated audit](integration-44a.json) for exact calls and receipts.

This explicit memory request establishes capability composition, not autonomous
recall selection or causal learning benefit. The redundant memory searches
remain in the count; no minimal-call or six-call-limit claim is made. Seven
applied IDs are delivery observations, not proof that earlier work succeeded.
The matched study's zero-harm criterion still failed, small-reader floors
still failed, and shared-room browser admission remains unverified.
Production Remember stays disabled and learning_outbox is retained.

A later main context-recovery change was separately integrated and verified on
[source60a](context-60a.md); the observations above remain attributed to source44a.
