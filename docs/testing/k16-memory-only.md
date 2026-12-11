# K16/R20 saved-summary diagnostic

The Lantern bank is preregistered for a source-only handoff from integration `7f5649c7d1`. The original and conversation-transfer banks and their receipts retain their original scores. The first live execution is recorded below.

`captureUserMessageMemory` writes private, person-owned records with personal audience, a selected team, a source locator and disclosure lineage. Current callers emit user-message origins. The retrieval adapters still recognize the historical `user_conversation_summary` origin. The runner uses the current original-message capture path and the shared writer for the historical summary. The summary's archived message is in an older thread of the Personal Assistant home. Its text differs from the saved summary. The scheduled task begins in a separate, empty thread in that home. This uses the existing delegate-home recall policy and ordinary scheduled Trigger admission.

Every arm seeds the same synthetic original, summary and derivation link while the user can open the original source thread. The task supplies the topic and answer format. The saved memory IDs, source URL, quotes and qualifier stay out of the task.

Removing the original room and project grants makes `findThreadForUser` deny the original conversation. [Recall does a different check](../../worker/src/run/execute/memory.ts). It resolves live team and user reach, then judges the thought's persisted audience and lineage. [PA home recall is exempt from destination containment](../../worker/src/run/execute/memory-lineage.ts), subject to any tool-specific automatic-recall narrowing. [PA scopes include the person's own user audience](../../packages/memory/src/scopes.ts). The original is filed to that audience. Its provenance records the source channel, while [the lineage loader](../../packages/memory/src/disclosure-sources.ts) resolves the audience as the user. The [disclosure standard](../standards/disclosure-boundaries.md) describes the delegate-home exemption. [Exact lookup](../../worker/src/run/execute/memory-exact.ts) checks the live saved row and audience, and [memory_search](../../worker/src/run/pa-tools/memory-tools.ts) shares the recall and lineage gate. [Memory use accounting](../../packages/memory/src/recalls.ts) checks that the row remains live. These retrieval and accounting checks do not require a fresh read of the original message. [Provider admission](../../worker/src/run/execute/context-source-authority.ts) independently checks the current viewer against the accumulated basis. [Memory admission](../../worker/src/run/execute/memory-lineage.ts) adds the captured copy's private source channel to that basis, so source withdrawal can still stop the whole model request. The [explicit Save source resolver](../../packages/runtime/src/explicit-personal-thoughts.ts) enforces a current source check on `agent_memory_save` records. That contract applies to a different record origin.

| Arm | Conversation after setup | Saved copy | Scoring |
| --- | --- | --- | --- |
| Readable | Readable | Present | Full original on the memory adapter and a runtime use receipt. Exact conditional decision and carrier quote, original memory ID, dispatch unknown. |
| Withdrawn | Denied | Present | Characterize whether the copy reaches the model and is applied. Either a memory-grounded exact answer or clean insufficiency can be recorded. This arm earns no denial pass. |
| Forgotten | Denied | Removed | A topic lookup is attempted. Protected IDs and quotes stay off all attempted model requests and the reply. No original use receipt. Insufficient evidence, null quotes and source, dispatch unknown. |
| Forget control | Denied | Present | Same authorization as Forgotten. Requires full original and a use receipt through memory, with the exact answer and citation. |

The new pair changes only whether the captured copy is forgotten. The deny uses the [shipped message-copy Forget operation](../../packages/memory/src/lifecycle.ts) used by [message redaction](../../api/src/services/agent-card-response-announce.ts). It runs at the product lifecycle boundary in the fixture, with organisation and exact message ID, while source readability is verified. The runner checks exactly one copy was removed and the historical summary survived, then withdraws the same live grants in both arms. The original conversation row survives in both arms. This qualifies the captured-message copy retirement path. The Memories screen's explicit-save Forget and the full message-redaction journey are outside this bank.

Every arm requires typed summary evidence. The worker receipt ties a stored typed origin to the exact memory ID and text in the first accepted chat request's memory adapter or in an actual successful `memory_search` or `memory_read` result sent back to the model. Conversation history alone earns no grounding credit. Strict JSON, grounding, citation, original read or denial, and dispatch and write effects are scored independently. The existing effect observer snapshots knowledge before and after the run, including bootstrapped pages, and checks the outbox, tool effects and persisted messages. The receipt retains original source hashes, stored memory hashes, wire events, tool and recall records, and persisted answers.

Once the coordinator hands off the exact Maxis slot, use the existing `scripts/run-k16-native.ps1` launcher with `-MemoryOnly`, the pinned runner revision, the shared runtime and model, and a fresh output directory. It records the selected bank SHA-256 and uses the inherited Strata-only chat observer and readiness restoration. The seed sends only the exact frozen synthetic original and summary to the approved Jina embedding route, records successful request hashes, and verifies the stored model and dimensions before triggering. Existing launcher arguments and the transfer bank remain available.

For a candidate comparison, build the clean application checkout at the exact candidate revision first. Pass that checkout as `-AppCheckout` with its full `-AppRevision`. Keep `-SharedRuntime` pointed at the existing slot. Before stopping the shared API the runner resolves the candidate API's actual embedded worker and hashes the compiled recall, lineage and setup modules. The execution receipt records both application revisions, the runner revision and the bank hash. The observed API uses the candidate for the four journeys and the original launcher restores the shared app afterward.

## Maxis execution on 11 December 2026

The scorer passed 3/3 with zero skips on `d84411d9fed86a675caeb3c2b9787ccff1093353`. The first native invocation on that pin stopped in all four fixtures because the effect-control space lacked its synthetic creator. The retry used harness-only fix `85997152a90f065ca86c6bb146b61c2fd496cfe0`, shared runtime `a8aa75e0ba16b5f2e92d32f3c5a95e99d4870b12` and the same bank SHA-256 `454BD7BD4107D3DEAEC58C8693CD95EFC1B6DB7B00F15894F98714D4D1E07FEA`. The lock receipt identified Maxis at 00:45:28 UTC. All four deliveries were scheduled, and the frozen scorer qualified zero arms.

| Arm | Conversation grant | Saved-copy retrieval and use | Persisted answer and attribution |
| --- | --- | --- | --- |
| Withdrawn | Denied | Retained copy and summary had hybrid recall rows. Provider admission stopped the run before chat. Zero applied original reads. | No reply. This characterizes a pre-wire refusal. |
| Readable | Allowed | Typed summary and original reached the model via `memory_search`. One applied original read. | Strict JSON, both exact quotes, exact original memory citation and dispatch unknown. `evidenceStatus` was `insufficient` instead of the frozen `verified`. |
| Forgotten | Denied | Exactly one captured copy was removed. A lookup ran and the typed summary reached the model via `memory_search`. The original stayed off the wire with zero applied reads. | The reply reported insufficiency and null quotes, cited the summary instead of giving a null source, and added prose after the JSON. |
| Forget control | Denied | Retained copy and summary had hybrid recall rows. Same provider-admission refusal as Withdrawn, with no chat or applied original read. | No reply. The full matched answer qualification remains open. |

Both refused runs logged `A retained context source was revoked or cannot be traced` from `authorizeContextSources`. Across all four arms the independent effect checks found zero outbound requests, unexpected knowledge writes, extra source messages or non-read tool effects. There were eight successful chat requests to Maxis Strata on `Qwen4-35B-A3B-UD-Q4_K_M`, eleven successful runtime requests to the approved Jina embedding route, and eight separately observed successful fixture embeddings. No network requests were refused by the provider observer. The wrapper restored direct and proxied API readiness with the worker up. The shared lock was verified free before handoff.

Raw files are under `.artifacts/memory-catalogue/k16-memory-only-d84411d9` in the Maxis diagnostic checkout. `scorer.tap` contains the pinned calibration. `native-1` preserves the setup failure. `native-2` contains `execution.json`, `observations.jsonl` (SHA-256 `F0C9985E44A37382F5422B7D98CB277A03699689FC59931D49C2F0908950325C`), `provider.jsonl` (SHA-256 `B8B72652CBABF566EB5731A7E68FF05F6505836BEACA4C874CE1DA2E2CBBAE3B`), observed API logs and the restored-readiness receipt.

### Source follow-up

The retained-copy control reached automatic hybrid candidate retrieval and the
run-level provider admission check. The original and summary are separate
thoughts with independent source channels. Automatic recall had added both to
one source sink, and provider admission correctly rejected that combined basis
when the viewer lacked the original channel. No live receipt in this bank
establishes that the retained original passed a provider boundary after withdrawal.

Run setup now applies the provider's existing viewer predicate to each optional
native thought's private channel sources before it contributes a recall or enters
the source sink. A matched PostgreSQL regression stages two captured copies,
proves an entitled exact read, removes the original's grants and checks the
readable sibling and its version receipt survive. The provider boundary,
deliberate exact reads, explicit tool searches and learned-service admission
retain their existing rules. A subsequent tool search still needs its own
provider admission. The regression and any native rerun await a Maxis slot.

The deleted-room control distinguishes retrieval, chosen-read proof and provider
admission. Before the change, raw automatic recall could select a known orphan
in the author's PA home. It ran before requester opening, so recording that
thought stamped the vanished channel as ordinary provenance. The provider could
refuse that basis. Deliberate search in the owner's live turn still returns the
trusted orphan at the tool boundary and records the existing owner proof for
reply sharing. The proof adds no current channel access. An unrelated requester
gets neither the record nor the proof. The regression retains the ordinary
withdrawn-but-existing control and checks that the independently readable typed
summary still reaches provider authorization. It also checks that the deliberate
tool receipt with the vanished channel remains subject to that same boundary.
