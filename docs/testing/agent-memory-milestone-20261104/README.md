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
  learned documents; `e7e7696ae1` preloaded the authorized memory reader when
  admitted memory references were present.
- Full local evidence is under
  `C:/Users/ondre/Artifacts/nessie-memory-20261104`: browser JPEGs, scoped
  read-only database exports, eval result records, model/source/prompt hashes,
  and the efficiency audit. Screenshots in `images/` are reproducible rendered
  fixtures; they supplement the actual browser use below.

## Actual user journeys

No memory or procedure was planted through an API or direct database insert for
these journeys. Chat and Knowledge documents were created through the normal UI.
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

The successful reuse demonstrates that a captured procedure was actually read and
applied on changed input. It does **not** establish that a baseline model could
not perform the generic document check without learning. The failed precondition
case is not counted as a clean workflow pass merely because its final refusal was
safe.

Forget removes the selected memory and causally tracked automatic derivatives,
clears its use ledger and counters, and blocks late consolidation from regenerating
them. Original chat messages remain. This is not a claim of semantic erasure from
all arbitrary conversation history or independent human-authored documents.

## Context cost and quality

The standalone `worker/test-harness/learning/context-cost.ts` probe compares the
actual base and final memory renderers on the same already-authorized snapshot.
It sends one model call per sample, uses 20 cards (one relevant reference and 19
archival entries), and repeats each arm three times.

| Local model / source | Provider input tokens, base → bounded | Correct reference |
| --- | --- | --- |
| Strata Qwen, base `e99` / final `1ab` | 1309 → 237 (**81.9% lower**) | 3/3 in both arms |
| Gemma 4.6B, base `e99` / final `1ab` | 1272 → 200 (**84.3% lower**) | 3/3 in both arms |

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
were spent discovering and loading its schema. Conditional reader preloading
addresses that overhead without granting another operation or skipping source
authorization. The missing-document run spent about 409.57s of its 435s in model
calls, including a 156.52s completion review; tool execution took about 2.52s.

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

- Focused real-database capture/recall plus consolidation checks: **23/23**, no
  skips, including learned-memory Off while ordinary fact recall stays available.
- Catalog reader preloading: **11/11**, including denied/selected tool policy.
- Private-DM fact access boundary: **10/10**; shared-room facts cannot become a
  person's saved memories by presenting a known ID.
- Retirement and local/UOA request-authority checks: **14/14**, no skips.
- Existing full learning pipeline before the final switch change: **21/21**,
  no skips; final rerun is recorded with the delivery evidence.
- Admin typecheck, changed-file ESLint and seven-locale translation check passed.
- Rendered Memories/Timing flows passed at 1280px and 390px, light theme, across
  all seven locales. The procedure fixture has all seven machine anchors; the
  reading view hides them and the correction editor retains them.
- No native app source, build inputs or dependencies changed in this milestone;
  no native release was built or published for this verification.

## Limits and operational decisions

- Remember production remains disabled; see
  [the proposed revocation protocol](../../plans/2026-11-03-agent-learning/production-revocation-design.md).
  Connected admission/use/materialization/outcome behavior is covered by the
  protocol stand-in and database checks, not a claim of production deployment.
- Offline promotion requires a person. Connected automatic promotion only mirrors
  authoritative Remember receipts. Consequential writes require independent
  trials and cannot use the human Reliable shortcut.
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

