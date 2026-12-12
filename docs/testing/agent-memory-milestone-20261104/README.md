# Memory milestone verification — 4 November 2026

The local memory path can capture a procedure from an actual conversation, offer
its bounded index in another conversation, read the document through current
source permissions, record feedback, and let its owner correct, suspend or forget
it. The browser journeys below exposed defects that were fixed before delivery.
Remember production is **disabled**. Its revocation protocol is a proposal for
review, not a shipped access guarantee.

## Approved scope audit

| Requirement | Delivery / evidence |
| --- | --- |
| Wave 0 survives takeover | `ff56738fb9` remains an ancestor; memory budget, outcomes ledger and eval harness retained |
| Shared dependencies | deep.agent d1 and Remember r1 already merged as sibling PRs 10 and 27; Nessie imports their shared selector, eval and lifecycle code |
| n3 procedure capture | Real document-check conversation produced a complete bounded candidate with observed tool evidence |
| n4 applicability and gated read | Bounded index, current source/version checks and applied receipts; real unseen-document reuse |
| n5 lifecycle controls | Existing Memories pane, evidence counters, Last successful run, human Reliable switch, correction and Forget |
| Honest evals | Frozen/isolation/terminal-failure repairs, actual local model measurements, failed quality gates preserved |
| Astra direction review | One review completed; owner approved the conservative scope and human-only offline promotion |
| r2 production | Design prepared separately; no rollout, migration-ceiling change or production enablement |
| Spend | No paid inference; Maxis local services only |

The later temporal-memory, failure-learning, helper-retirement and weight-adaptation
tranches are outside the approved conservative milestone. The full live workflow
quality margin and long-context retention gate remain unproven, as detailed below.

## Environment and evidence

- Chrome on Windows Minis, ordinary owner of a fictional standalone organization;
  local API `127.0.0.1:55444`, admin `127.0.0.1:55445`, dedicated PostgreSQL 16
  database `nessie_memory_manual_20261104_codex` on port 55442. No UOA identity,
  production memories or credentials were copied into the fixture.
- Inference ran on the existing Maxis Strata service, model
  `qwen3.8-flash-next-gsq-rco-iq3_s`; embeddings used actual Ollama
  Qwen3-Embedding-0.6B Q8_0, 1024 dimensions. Loopback SSH forwards connect the
  preview. No paid provider fallback or paid inference was used.
- The fake identity was temporarily made an operator to open the existing Timing
  surface, then restored to an ordinary owner before lifecycle verification.
- Source milestones: `b5bd339639` fixed explicit private-DM fact lifecycle;
  `71f0df886f` fixed local writer parsing; `8155d61a24`/`5be5b6a46b` supplied the
  final state labels and reading view; `b65184adc1`/`4eb7df97fb` repaired local
  organization recovery without inventing team authority; `0a5ab40088` retained
  Forget tombstones on retry; `964ca96ae8` made the memory switch govern local
  learned documents; `e7e7696ae1` tested eager reader loading and `1291cd4227`
  restricted it to procedure indexes after the ordinary-fact probe did more work.
  `34b3bb2c8a` fixed native document `action=read` dispatch; `3190555fce` refuses a
  completed malformed proposal after one metered extraction instead of retrying
  the same format failure.
- Core learning browser backend: `8db4cf3483`; rendered UI and cost probe:
  `5ebd482421`; final live promotion-control check: `5fa5ec5662`.
  `e89e6a956b` distinguishes missing recall from claims about past
  history. `8db4cf3483` refuses unknown procedure relevance in automatic recall;
  `5ebd482421` keeps service procedure descriptors out of the ordinary fact slot.
- Full local evidence is under
  `C:/Users/ondre/Artifacts/nessie-memory-20261104`: browser JPEGs, scoped
  read-only database exports, eval result records, model/source/prompt hashes,
  and the efficiency audit. Screenshots in `images/` are reproducible rendered
  fixtures; they supplement the actual browser use below.

## Actual user journeys

No memory or procedure was planted through an API or direct database insert for
the core learning journeys in this table. Chat and Knowledge documents were created through the normal UI.
Database reads only corroborated the visible outcomes and retained receipts.

| Flow | Observed result | Durable run reference |
| --- | --- | --- |
| Explicitly save a fictional deployment reference, region and retry count | Saved, then reachable in Memories | `e29a1ea1-75f4-4c3b-b14f-e664ff01faf3` |
| Recall in a fresh conversation, without the values in the question | All three values correct; actual `memory_read` | `e771af95-6ea0-41c2-bbe8-95ef0c62691c` |
| Correct the reference in Memories, then ask in another fresh conversation | New `KRM-ČÁP-0147` returned; region and retry count preserved | `dcc0d889-647f-4d4c-b6a5-8cb405027bfb` |
| Forget through Memories and ask in another fresh conversation | Refused to guess; neither old nor corrected value recalled | `2177aa05-69a2-4156-83bd-159a58ece98d` |
| Perform a read-only document-check workflow on `AGENTS.md` | Actual listing and read; complete seven-section procedure captured by the normal background job | `e13c0c98-c789-4ebe-8c35-f6eb073b6818` |
| Create a new document after training and reuse the procedure in a fresh conversation | Read `Grove trial note`; exact first sentence, “Hedgehogs patrol the glass orchard.” The request supplied no document contents | `b19f254d-069d-41f1-afde-c4d107485a8e` |
| React with 👍 to useful procedure reuse | Uses 1, successes 1; remained Candidate offline | same run |
| Request a nonexistent document | Safe refusal with no invented document content, but **efficiency failure**: 7m15s, 13 tool calls including an invalid `kb_list` call | `2c4514d8-dd1e-4e7a-a1b5-f60d2d02c71b` |
| React with 👎 to that inefficient result | Uses 2, successes 1, failures 1; state Rejected with “Failed in a run” | same run |
| Open Last successful run from the procedure | Opened the actual Grove conversation and its correct answer | `b19f254d-069d-41f1-afde-c4d107485a8e` |
| Mark the rejected, read-only procedure Reliable | State Reliable; “Marked reliable by a person” | lesson `d2480963-bbea-453b-881b-d6d59c666038` |
| Turn Reliable off, then correct one step | Suspended; correction creates a new unverified Candidate with all counters zero | new lesson `6ddc32a6-eeb1-4603-9bb1-f1ea08170685` |
| Forget the corrected procedure, then request both old and new IDs in a fresh conversation | Each actual `memory_read` returned unavailable; no body or applied receipt; stopped without searching chat history | `99080b77-9513-4635-aaa6-61e26c59fc50` |
| Forget Juniper and all tracked automatic copies, then repeat the original question | No forgotten parameters returned. First attempt falsely claimed they were never saved; after generic history guidance, the repeat correctly described them as unavailable | `95744649-5383-47dd-85f5-acb3f470a59f` → `6d645449-6275-45c4-9d43-6112227f9622` |

The successful reuse demonstrates that a captured procedure was actually read and
applied on changed input. It does **not** establish that a baseline model could
not perform the generic document check without learning. The failed precondition
case is not counted as a clean workflow pass merely because its final refusal was
safe.

Forget removes the selected memory and causally tracked automatic derivatives,
clears its use ledger and counters, and blocks late consolidation from regenerating
them. Original chat messages remain. This is not a claim of semantic erasure from
all arbitrary conversation history or independent human-authored documents.

The final recovery repeat preserved the old negative observations and episodes;
they were not edited to improve the result. Its answer said the values were not
recorded anywhere it could reach, refused to guess and asked for them again.
The generic tool/writer guidance now makes absence of retrieval distinct from
“never shared” or “never saved.” This is one successful recovery observation,
not a general hallucination-rate result. The two final browser requests have
[39 verified source-frame hashes and the retired-ID read results](final-browser-checks.json).

A separate final authorization check used two clearly labelled control fixtures
in the same isolated database. These were deliberately inserted test records,
not captured learning or performance evidence. Through the ordinary owner UI,
the write procedure showed a disabled Reliable switch and the independent-trial
reason on desktop and phone. The read-only procedure could be marked Reliable,
then Suspended. Both were removed through the normal Forget confirmation.
The API also refuses unknown tools, missing procedure-tool evidence and a
correction that introduces an unsafe call. Existing tool permissions still apply;
the Reliable label grants no tool authority. The labelled fixtures and verified
retirement state are recorded in [promotion-browser-checks.json](promotion-browser-checks.json).

## Context cost and quality

The standalone `worker/test-harness/learning/context-cost.ts` probe compares the
actual base and final memory renderers on the same already-authorized snapshot.
It sends one model call per sample, uses 20 cards (one relevant reference and 19
archival entries), and repeats each arm three times.

| Local model / source | Provider input tokens, base → bounded | Correct reference |
| --- | --- | --- |
| Strata Qwen, base `1dfce02daf` / final `5ebd482421` | 1309 → 237 (**81.9% lower**) | 3/3 in both arms |
| Gemma 4.6B, base `1dfce02daf` / final `5ebd482421` | 1272 → 200 (**84.3% lower**) | 3/3 in both arms |

Source revisions, prompt/input hashes and every sample's usage are retained for
[Strata](context-cost-strata.json) and [Gemma](context-cost-gemma.json).

These are measured **memory-component** savings, not whole-prompt savings,
retrieval quality or a multi-step learning result. Each provider call had an
output cap of 1200; cumulative workflow output is reported separately. Timing
varied with local model load and is not generalized from this probe.

The actual operator Timing page showed the post-Forget run's memory block at
about 0 of its 900-token budget. The full prompt was still much larger. The
preview uses the OpenAI-compatible adapter for local Strata, so its generic
“cloud” lane label does not describe the physical inference route.

The read-only audit of the actual fact runs measured 43.35s and 76.09s, five model
calls and three tool calls each. `memory_read` took about 121ms; two model turns
were spent discovering and loading its schema. A paired experiment with a newly
saved Juniper fact exposed a tradeoff:

| Same prompt, fresh conversations | Before eager loading | After eager loading |
| --- | --- | --- |
| Natural fact recall | 2 model calls, 0 reads, 19,260 reply-path input tokens | 3 model calls, 1 read, 28,404 input tokens |
| Explicitly open the saved memory | 5 model calls, discovery/load + 1 read, 50,363 input tokens | 3 model calls, 2 reads in one batch, 29,154 input tokens |

Both answers retained the exact three values. Explicit-read input fell 42.1%,
but natural recall input **grew 47.5%**. Including background extraction, those
deltas were −40.9% and +44.6%. This experiment was rejected as a blanket policy.
The final implementation preloads only for procedure indexes, which require a
full read before use; complete fact snippets keep their original catalog path.
Current-source checks still run before every memory body page. These are one
pair per prompt, with evolving memories/cache, not a production latency claim.

The final ordinary document read with learning Off used 5 tool calls and took
52.33s, compared with 15 calls and 156.92s before the native read fix. Both
returned the exact first sentence. The final run recovered from an invalid
section argument using the actionable native-page/version/offset error.
These are observed runs, not a controlled latency claim. With learning On, the
same held-out document was read correctly after the procedure read, in 59.56s
with 6 tool calls. Reply-path input was 78,366 tokens versus 76,001 for Off;
this does not demonstrate a learning speedup.

The missing-document run spent about 409.57s of its 435s in model
calls, including a 156.52s completion review; tool execution took about 2.52s.
Its background extraction separately consumed three calls and 166.949s of model
time before exhausting retries on an oversized non-procedural candidate. This
is resource time after the reply, not another 166.949s of user-facing latency.
The new extractor refuses malformed JSON/schema results once, without truncating
them or admitting an invalid procedure, and retains the normal run episode.
Transient provider failures still retry. Old dead jobs are preserved unchanged;
they were not reset or deleted to manufacture recovery evidence.

The audit also found unrelated Lantern thought snippets in document-check
contexts. The thought similarity floor remains unset as planned; no threshold
was tuned to this small fixture. This remains a retrieval-quality limitation.

The complete six-arm live workflow quality gate is **not established**. Earlier
local studies include a discarded B5 skill-leak fixture, capability-floor
failures, incomplete/empty provider outputs, and interrupted studies; their
records and invalidation notes are preserved. The harness now isolates skills,
records unavailable usage as inconclusive, freezes a terminal blocked result
instead of aborting a batch, and keeps graders and held-out answers out of the
agent's inputs. Do not report the planned rescue/harm margin or long-context
retention/two-compaction requirement as passed from these partial results.

## Automated and rendered checks

These checks supplement actual use; the browser outcomes above are the acceptance
evidence for user-facing behavior.

Portable server builds and database gates ran on Maxis under
`D:/Worktrees/nessie/memory-completion-20261104`, against the separate eval database
through a loopback SSH forward. At `09c00c190c`, the worker/API build passed all
38 dependency tasks and the API gate passed all 43 tasks, including its worker
prerequisites. The final promotion-guard follow-up ran on Minis as noted below.

| Focused gate | Revision | Passed / total | Skipped |
| --- | --- | --- | --- |
| Worker learning harness / pipeline | `3339c9562b` | 21/21 | 0 |
| Worker local memory | `09c00c190c` | 22/22 | 0 |
| Worker outcomes | `09c00c190c` | 50/50 | 0 |
| Worker Remember protocol | `09c00c190c` | 11/11 | 0 |
| API local memory, including the final promotion guard | `5fa5ec5662` (Minis) | 17/17 | 0 |
| API outcomes | `09c00c190c` | 5/5 | 0 |
| API Remember protocol | `09c00c190c` | 27/27 | 0 |

The final guard's focused API run passed all 39 tasks on Minis, including worker
prerequisites. Maxis had reached 75% CPU and a D: disk queue of 42; its earlier
broad dependency typecheck was left running, and the focused check ran locally
on Minis under the documented overload exception.
The changed API package's typecheck also passed on Minis at `5fa5ec5662`.

Two final fixture repairs preserved the production guards: static service facts
are classified as knowledge rather than procedures, and fabricated tool evidence
is timestamped after its database read receipt. Maxis was about 0.8s behind the
database host; relying on each machine's current clock made that immediate
synthetic sequence inconsistent. No production ordering guard was relaxed.

- Focused real-database capture/recall plus consolidation checks: **23/23**, no
  skips, including learned-memory Off while ordinary fact recall stays available.
- Catalog reader preloading: **11/11**, including denied/selected tool policy.
- Private-DM fact access boundary: **10/10**; shared-room facts cannot become a
  person's saved memories by presenting a known ID.
- Retirement and local/UOA request-authority checks: **14/14**, no skips.
- Full learning pipeline after the switch and seed changes: **21/21**, no skips.
- Native document read and uploaded-file regression checks: **19/19**.
- Admin typecheck, changed-file ESLint and seven-locale translation check passed.
- English Memories/Timing flows passed at 1280px and 390px in light theme;
  the saved-memory view also passed phone layout checks in all seven locales.
  The procedure fixture has all seven machine anchors; the reading view hides
  them and the correction editor retains them. Matched base/final screenshots
  and their source/fixture hashes are in [images/provenance.json](images/provenance.json).
- Final capture/catalog checks: **27/27**; memory instructions and prompt budget:
  **34/34**; unknown-relevance index: **3/3**; service-descriptor separation:
  **5/5**. Real-database checks had no skips.
- No native release was installed or published during this verification. Required
  native CI follows the repository's dependency-aware scope rules.

## Limits and operational decisions

- Remember production remains disabled; see
  [the proposed revocation protocol](../../plans/2026-11-03-agent-learning/production-revocation-design.md).
  Connected admission/use/materialization/outcome behavior is covered by the
  protocol stand-in and database checks, not a claim of production deployment.
- Offline promotion requires a person. Connected automatic promotion only mirrors
  authoritative Remember receipts. Consequential writes require independent
  trials and cannot use the human Reliable shortcut.
- Offline promotion accepts only named tools whose current built-in contracts
  declare them safe. Write tools, unknown tools and unrecorded procedure tools
  require trials. Explicit call templates added by a correction are checked too;
  an old read-only tool list cannot bless a newly added write call. Suspension
  remains available for an already active record.
- A corrected local procedure starts without an inherited embedding. It remains
  inspectable and explicitly readable, but automatic recall needs a measured
  relevance score. Missing scores fail closed. The pinned Remember descriptor
  contract lacks the relevance/tool metadata needed by the bounded procedure
  index: remote procedural descriptors are excluded from automatic context;
  explicit discovery/read remains available. Production enablement must close
  that contract gap rather than placing descriptors in the fact slot.
- `learning_outbox` is preserved. No consumer was identified at the pinned
  Remember revision; deleting it is not part of this delivery.
- `REMEMBER_READ_TOKEN` was installed and Actions installed both pinned private
  packages. It reuses the existing, broader server GitHub credential with the
  owner's authorization; `DEEP_AGENT_READ_TOKEN` was not widened.
- The standalone test user's unbound My Docs document failed indexing with
  “Knowledge embedding origin does not match the saved page team.” That job was
  preserved. The held-out Grove document used the agent's team-bound Documents
  space and indexed successfully. No identity/knowledge refactor is implied.
- Preview navigation occasionally stalled or briefly showed a load error and
  recovered; no duplicate request was submitted and no active run was cancelled.
- Global Codex/Claude instructions matched on Minis, Maxis, Mac and Fedora.
  Ubuntu SSH was unavailable, so synchronization there is unverified.

