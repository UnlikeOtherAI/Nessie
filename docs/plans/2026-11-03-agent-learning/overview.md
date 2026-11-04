# Agent learning without killing the context

Written 2026-11-03 against Nessie `0b9c807ed6` (branch
`claude/agent-memory-context-de5ec6`; `origin/main` was 18 commits ahead at
`a34335d4e1`, none touching memory, skills or prompts), remember.ninja
`origin/main` `f20309f` (2026-10-23) and deep.agent `origin/main` `da9a2cb`
(2026-10-07; Nessie pins `b5b73fe`, whose tree is identical). Every claim
below was checked in those trees. This describes the original planning baseline.

**4 November implementation update:** wave 0 and the approved conservative wave 1
scope are implemented on the memory integration branch. See the
[verification report](../../testing/agent-memory-milestone-20261104/README.md)
for actual browser journeys, measured context savings and the live workflow
quality gates that remain unproven. Remember production stays disabled pending
review of the revocation design.

## The goal

An agent gets measurably better at later tasks from what happened in earlier
ones — facts, preferences, procedures, failures — for a 4–8B local model and
for a frontier model alike, while the prompt it reads each turn stays small.
Context is a first-class constraint: every memory, procedure or episode that
enters a run earns its tokens, is capped, and is measured.

**First milestone** (wave 1): an agent learns a workflow from one or two
experienced runs, applies it to changed inputs on an unseen task, refuses it
when its preconditions no longer hold, keeps earlier workflows, and does so at
a memory cost of at most 240–900 tokens per turn (by window) and a total
learning cost the evaluation accounts for. Proven by the harness in
[evals.md](evals.md), not by inspection.

## Table of contents

| File | Purpose |
| --- | --- |
| [overview.md](overview.md) | This file: verified state, what we adopt and reject, target architecture, waves |
| [context-budget.md](context-budget.md) | The per-turn memory budget, selection, pull-on-demand, compaction, the size gate |
| [evals.md](evals.md) | P0 catalogue mapping, the harness, the first fixtures, baselines, gates, CI vs opt-in |
| [production-revocation-design.md](production-revocation-design.md) | Proposed production commit fence; rollout disabled |
| [decisions.md](decisions.md) | Risks and the open decisions only the owner can make |
| `n1-context-budget.md` … `n9-local-models.md` | Nessie tranches |
| `r1-registry-lifecycle.md`, `r2-production-enablement.md` | remember.ninja tranches |
| `d1-eval-engine-and-selection.md`, `d2-helper-retirement.md` | deep.agent tranches |

## Current state, verified

### What enters a run's prompt today, and how big it is

`buildModelPrompt` (`worker/src/run/execute/prompt.ts:115-386`), called once
from `prepareRunExecution` (`worker/src/run/execute/run-setup.ts:81-353`).
Order and bounds (chars ÷ 4 is the only token estimate,
`worker/src/run/context-management.ts:5`):

| Section (provider-input adapter) | Source | Bound today |
| --- | --- | --- |
| Stable anchor (`prompt_system`): name, `AGENT_BEHAVIOR_INSTRUCTIONS`, `AGENTS.md` + `personality.md`, tool-catalog and skills doorways, routing blocks, to-do facts, memory-tool sentences, documents, cards | `agent-behavior-prompt.ts` (7.7 KB source), `coreInstructionBlock` | Core ≤ 2,000 tokens at write time (`packages/knowledge/src/agent-core-write.ts:28-34`); to-do facts ≤ 20 templates + 10 instances + 5 proposals; doorway texts < 800 / < 1,400 chars by test |
| Skill index (`catalogue_skill`) | `run-skill-index.ts` | `min(8,000, (window − output) / 4)` chars; 6,000 by default |
| Always-loaded skills (`catalogue_skill`) | `run-skill-admission.ts` | `min(80,000, window − output)` chars; overflow fails the run |
| Conversation | `conversation-window.ts` | 20–39 newest messages, no per-message cap |
| **Memory (`memory`)** | `buildMemoryContext` + `buildLearnedContext` | 5 thoughts × 220 chars; learned entries **uncapped**, card entries **uncounted** |
| Checkpoint note (`admitted_checkpoint`) | `checkpoint.ts:224-237` | **uncapped** (generator has no output cap) |
| Clock, machine reach, reply plan, delivery, request | `prompt.ts:328-386` | small, fixed |
| Product concepts (per inference) | `product-awareness.ts` | 640-token reserve |

Telemetry: `promptTokensByAdapter` per main call
(`run-timing-stages.ts:76-87`), shown to a platform operator in the Run
details Timing section. **No test bounds the whole prompt or the memory
section.** The 2026-09-28 audit measured 40.9k fixed chars per call for a team
agent and 67.2k for the Personal Assistant before the conversation.

### Each memory type, where it lives, and whether anyone can reach it

| Type | Nessie | remember.ninja | deep.agent | Reachable by a person |
| --- | --- | --- | --- | --- |
| Working state | Context controller, crash checkpoint, compaction note (`@deep/agent` `runContextCompaction`), `context_view` | — | Owns the compaction and manifest helpers Nessie imports | Machine-only by design |
| Episodes / experience | One deterministic `experience` thought per **completed** run ("Run completed for … User asked … Agent outcome …", importance 0.64, `packages/memory/src/consolidate.ts:173-216`); failed, cancelled and paused runs **never consolidate** (`consolidate.ts:347`); raw history via `message_history` / `message_search` / `history_lookup` | `experience` role, `learning_uses` with `outcome` | `LearningEvidence.kind: run | outcome` (types only) | Memories tab lists the thought; no outcome shown |
| Facts, decisions, preferences | Thought kinds `knowledge`, `decision`, `preference`; 4 card slots; `## Learned preferences` in `personality.md` (2,000-token core budget) | `knowledge`, `preference`, `constraint`; the card | — | Memories tab (list, inspect, correct → draft, forget) |
| Procedures / templates / examples | Thought kinds `procedure`, `template`, `example` **capped at 320 chars** (`memory-candidate-extraction.ts` `LIMITS`), widened to the team after `mentionsPrivateSource`; platform skills (human-authored, superuser-managed, thin index + `skill_read`); `AgentTodoTemplate` checklists via `todo_template_propose` | `procedure` revisions with 7 required anchors, `provisional` → trials → `active`; `template`/`example` **can never become active** (`learning-measurement.ts:65`) | Closed skill artifacts (byte caps, unused by Nessie); `distilLearning` one-document proposals (unused) | Memories tab shows the 320-char text; Skills tab for platform skills |
| Failure records | None (failed runs skipped) | `learning_verifications` / `learning_uses` with `fail` | — | — |
| Learning history | `metadata.superseded_by` / `supersedes`, `remember_admission` on the thought; `thought_recalls` ledger (`was_injected`, `was_referenced`, `user_signal`) — **no `run_id`, never marked used by automatic recall, `user_signal` has no caller**; `thought_reasonings.outcome` exists but **nothing in the run pipeline writes it** | Revision chain, reviews, receipts, verifications, trial plans; `rejected` **never set**; `learning_outbox` **written, never read** | `context-policy` experiment gate (train/dev/heldout, inactive) | Memories tab inspect shows sources; no state, no evidence counts |

Built but not wired (Rule zero): `PUT /api/thoughts/:id/outcome` and
`PUT /api/thoughts/recalls/:id/signal` (API only, no caller); the ranking's
outcome term (`thought_outcome_score`, always 0.33 or 0.16); Remember's
`use` / `verify` / `activate` lifecycle (no production deployment —
migration ceiling `v1/010`, learning migrations are `013`–`023`); deep.agent's
`learning.ts`, `skill-artifact.ts`, `prompt-layout.ts`, `pruneThenNote`,
`seedToolSet`, `pickOne` (exported, not imported by Nessie). Wired but not
reachable: nothing new — the Memories tab, Skills tab and Timing section are
the surfaces, and they will carry the new state.

Ranking today (`match_thoughts_in_scopes`,
`api/prisma/migrations/20260531130000_km_phase_a_memory_hygiene/migration.sql:521-765`):
RRF(k=60) of a cosine arm (> 0.3) and a lexical arm, + 0.01 × recency (by
last access) + 0.005 × the dead outcome term. `importance`, `repeat_count` and
`access_count` are unused. Remember's prior (`learning-search.ts:47-50`):
±5 % by applied/passed/failed counts, −3 % age decay for knowledge,
experience and example.

Recall is one entry point, `recallMemories`
(`worker/src/run/execute/memory.ts:166-395`), used by automatic recall and
`memory_search`; one embedding per recall; `MAX_MEMORY_RESULTS` 5 after a
3× deeper search; learned recall beside it under 800 ms
(`worker/src/run/learned-memory.ts`). Capture is `captureThought` per user
message (Jev-gated) and `consolidateRunMemories` once per completed run (one
utility call, ≤ 4 candidates, Jev-gated at 0.9). Dedup at cosine 0.95,
supersede at 0.85 with same kind and `about`.

### What the three repositories already agree on

- Remember stores, embeds, ranks and holds the lifecycle of learned records;
  Nessie decides who may see what, through the one memory gate
  ([agent-memories.md](../../standards/agent-memories.md)). A learned memory
  is a thought first and a record named by it second; forgetting retires the
  thought first.
- deep.agent ships product-free helpers pinned by Git SHA; Nessie keeps its own
  runner, prompt assembly, authority and persistence (deep.agent
  `docs/usage.md:105-108`; its `docs/brief.md` claims otherwise and is wrong).
- Learning costs one post-run model call, reading costs no generative call,
  nothing new is granted, and the room's source gate is the only gate
  ([disclosure boundaries](../../standards/disclosure-boundaries.md) →
  "Memory and sharing").

## What we take from the research, and what we reject

Adopted (and mapped onto existing mechanisms rather than new ones):

- **Two speeds.** Fast capture = the existing per-run consolidation, now also
  for failed runs. Slow promotion = Remember's lifecycle, driven by outcome
  evidence instead of pre-planned trials.
- **Typed views.** Episodes, facts/preferences, procedures and failure records
  are thought kinds that already exist; learning history is the recall ledger
  plus Remember's revision chain. No new store.
- **Conditional procedures with evidence.** The procedure body is the seven
  sections Remember already requires (applicability, inputs, preconditions,
  steps, completion checks, recovery, evidence and limitations), with parameter
  slots and exact tool-call templates — the "parameterised example" format
  small models follow best.
- **Applicability retrieval that can choose nothing.** A thin index line per
  procedure in the prompt, a structural tool filter, a score floor, a token
  budget, and the full body read on demand.
- **Proposal separate from promotion.** Candidates are offered marked as
  unverified; promotion needs two verified applications in distinct later
  runs with no failure; a failure or a correction suspends.
- **Verification before learning speed.** Outcomes come from executable
  verifiers (evaluations), the person's next turn judged by the existing Jev
  decision, and thumbs reactions — never from the agent's own claim.
- **Raw-history retrieval as the mandatory baseline**, the writer–reader
  matrix, causal ablations, leakage controls and the P0 catalogue.

Rejected, with reasons:

- **Weight training, adapters, RL** (research §4 escalation ladder, catalogue
  PAR): out of scope. Nessie's frontier routes are closed APIs behind Ledger;
  its local lane is inference-only (`local-ollama-agents.md`); nothing in any
  repo trains. Revisit only with a measured capability floor that memory
  cannot lift (SML-01).
- **Executable learned helpers** (HASP): a model-written function that runs is
  a new authority path. Nessie's "executable" form is an exact tool-call
  template with slots inside a procedure; deterministic offload stays in
  existing tools and workflow steps.
- **A curator model, a verifier model per lesson, graph memory, learned
  rerankers**: the owner's 2026-10-02 budget forbids extra model calls on read
  and more than one on write; the evaluation decides whether a Jev
  applicability check (one classifier call) is worth an exception (n7).
- **deep.agent's `distilLearning` / `verifyLearning`** for post-run
  consolidation: one revise-one-document proposal per call, two calls per
  lesson, no disclosure classification, no multi-candidate answer. Nessie
  keeps its one-call extraction and adopts their vocabulary
  (`applicability`, `uncertainty`, `supersedes`, evidence `provenance`,
  `outcomeObservation`) so the record shapes agree across the three repos.
  The helpers are retired in `d2` once that path is proven.
- **Remember's pre-planned trial activation** (`planTrials` with 3–20 cases,
  fresh browser sessions, `interventions == 0`) as the only promotion path:
  right for consequential browser procedures, far too heavy for an ordinary
  read-only procedure. It stays for `consequential_write`; use-outcome
  promotion is added beside it (r1).
- **A fixed universal top-k and a per-section hard ceiling as the only
  bound**: replaced by one budget resolver per window class plus a score
  floor, measured by the size gate (context-budget.md).

## Target architecture

### Ownership

| Responsibility | Owner | Where |
| --- | --- | --- |
| Capture of experience, facts, preferences, procedures from a run; disclosure classification; audience filing | Nessie | `packages/memory` consolidation, `worker/src/run/memory-candidate-extraction.ts` |
| Outcome evidence (verifier, next-turn judgement, reactions, terminal status) and its attribution to the memories a run applied | Nessie | recall ledger `thought_recalls` + `thoughts` counters; `use` reports to Remember |
| Lifecycle rule (candidate → active → suspended / rejected; promotion by evidence; human override) | remember.ninja, as **one pure function** in `@remember-ninja/learning` | `packages/learning/src/lifecycle.ts`; run by Remember's API and, offline, by Nessie |
| Learned-record storage, embedding, ranking prior, cross-agent sharing, forget cascade | remember.ninja | `packages/api/src/learning/*` |
| Per-turn selection within a budget, index lines, on-demand read, prompt-size gate | Nessie | `worker/src/run/execute/memory-budget.ts` (new), `memory.ts`, `learned-memory.ts`, `pa-tools/memory-tools.ts` |
| Budget selection helper, fixture-world engine, assertion interpreter, result schemas | deep.agent | `packages/agent/src/learning-eval/*`, `select-within-budget.ts` (new) |
| Surfaces: Memories tab state and evidence, Reliable switch, Timing memory tokens, run log doorway | Nessie admin | `AgentLearningPane.tsx`, run timing presentation |
| Evaluation harness, fixtures, arms, gates | Nessie (`worker/test-harness/learning/`) consuming deep.agent's engine | evals.md |

### The record, in three shapes that agree

One learned item is a **Nessie thought** (content = the body; `metadata.learning`
= `{ kind, state, descriptor, applicability, toolNames, evidence: { runIds,
toolCallIds }, supersedes, uncertainty, provenance }`), admitted to Remember
as a **revision** (`markdown`, `descriptor` ≤ 2,000, `applicability` ≤ 4,000,
`manifest` for procedures, `evidence[]` with `kind: run_event | tool_call |
message`), and described to deep.agent's eval engine as a **learned document**
(`LearningDocument { id, version, role, markdown }`). The thought is the
evidence-linked, disclosure-gated copy Nessie's own recall reads; the revision
is the lifecycle authority when a Remember connection exists. Field names
follow Remember's `records.ts`; Nessie's `MemoryKind` keeps `decision` (filed
to Remember as `knowledge`) and Remember's `constraint` is not produced by
Nessie.

### Data contracts between repos

| Contract | Direction | Shape | Tranche |
| --- | --- | --- | --- |
| `@remember-ninja/learning` adopted by Nessie, pinned by Git SHA like deep.agent (new CI secret `REMEMBER_READ_TOKEN`, deep.agent `docs/ci-access.md` rule) | Remember → Nessie | endpoint zod schemas, `lifecycle.ts`, `procedure-format.ts` | r1, n3 |
| `use` with `kind: outcome` after the run, on any readable shared cohort in the same team | Nessie → Remember | `{ eventId, revisionId, runId, kind: 'outcome', outcome, mode, contextTokens, cost, reason }`; today refused for another agent's shared lesson (`learning-service.ts:119`) | r1, n2 |
| Promotion by use inside the `use` transaction; `rejected` set on a failed candidate; `suspended` on a failed active | Remember | receipt returns the revision's new state; Nessie mirrors it onto `metadata.learning.state` | r1, n5 |
| Procedure admission with the seven-anchor body and `manifest` | Nessie → Remember | existing `admit` with `role: procedure`, validated by the shared `validateProcedureMarkdown` before sending | r1, n3 |
| `discover` descriptors (`descriptor`, `applicability`, `role`, `state`, `estimatedTokens`) build index lines without `materialise`; `materialise` budget is bytes — the package exposes `estimatedBytes` and Nessie converts | Remember → Nessie | existing, clarified | r1, n4 |
| Fixture worlds and assertion results | deep.agent → Nessie harness | `LearningFixture`, `WorldEngine`, `AssertionResult` (adapted from the research pack's JSON) | d1, n8 |

### What deliberately stays out of this build

Weight adaptation (above); a second memory store or vector index; executable
learned code; a memory-specific permission; any model call on the read path;
a periodic curator job; the deep.agent `createAgent` compaction gap (noted in
d2 as a deep.agent bug unrelated to Nessie); Remember's legacy assertion and
corpus MCP tools (untouched, none reach `learning_*`).

## Waves and tranches

Each tranche is one branch per repository, in its own worktree, integrated by
the orchestrator. Dependencies are the minimum; everything in a wave runs in
parallel. The orchestrator bumps Nessie's deep.agent pin and adds the
`@remember-ninja/learning` pin **once**, at the start of wave 1, after d1 and
r1 have landed on their mains.

| Wave | Tranche | Repo | Scope | Depends on |
| --- | --- | --- | --- | --- |
| 0 | [d1](d1-eval-engine-and-selection.md) | deep.agent | `selectWithinBudget`, fixture-world engine + assertion interpreter + result schemas, doc corrections | — |
| 0 | [r1](r1-registry-lifecycle.md) | remember.ninja | `lifecycle.ts` + `procedure-format.ts` in the shared package; promotion by use; `rejected`; readable-cohort `use`/`verify`; `estimatedBytes`; drop the dead outbox | — |
| 0 | [n1](n1-context-budget.md) | Nessie | One memory budget resolver, caps on learned entries and the checkpoint note, memory token telemetry split, the prompt-size gate | — |
| 0 | [n2](n2-experience-and-outcomes.md) | Nessie | `run_id` + applied/outcome on the recall ledger, thought counters, outcomes from terminal status / Jev next-turn / reactions, failed-run episodes, `use` outcome reports | — |
| 0 | [n8](n8-learning-eval-harness.md) | Nessie | Harness, fixture MCP world server, the first nine fixtures, baselines B0/B3/B5 measured on today's system | d1 for the engine (may start on a local copy) |
| 1 | [n3](n3-learned-procedures.md) | Nessie | Procedure/template/example capture in the seven-section format with tool-call templates; existing-memory awareness; Remember admission with manifest | r1, n2 |
| 1 | [n4](n4-applicability-recall.md) | Nessie | Index lines, tool filter, score floor, `memory_read`, state-aware recall, dedupe | n1, n3 |
| 1 | [n5](n5-memories-view-lifecycle.md) | Nessie | Lifecycle mirror on thoughts, Reliable switch, state and evidence in the Memories tab, run-log doorway | r1, n2, n4 |
| 1 | [r2](r2-production-enablement.md) | remember.ninja (+ Nessie ops) | Source-epoch fence for the revocation race, lift the migration ceiling per the runbook, UOA delegations, `NESSIE_REMEMBER_URL` | r1 |
| 2 | [n6](n6-corrections-and-time.md) | Nessie | Supersede by id from the extraction, `observedAt`/`validFrom`, as-of answers (TMP, DEP) | n3, n5 |
| 2 | [n7](n7-failure-learning-and-jev-arm.md) | Nessie | Recovery procedures from failed runs (FX07); the Jev applicability arm as an experiment | n3, n4, n8 |
| 2 | [n9](n9-local-models.md) | Nessie | Small-model procedure format checks, Ollama arms, writer→reader matrix | n4, n8 |
| 3 | [d2](d2-helper-retirement.md) | deep.agent | Retire `distilLearning`/`verifyLearning`, fix `brief.md`, `createAgent` compaction | n3 proven |

Milestone 1 = waves 0 and 1 with the evals.md wave-1 gates green. Wave 2 and
3 extend; nothing in them is required for the milestone.

## Honouring the standards

- Natural-language intent is model-judged: the correction signal is a typed
  field of the existing Jev decision; applicability is the model reading an
  index line; the only string matching is on structural identifiers (memory
  ids, tool names, reaction kinds).
- Disclosure: every new read (`memory_read`, index lines, procedure bodies)
  feeds `ConsumedSourceSink` through the existing `admitRememberedThoughtLineage`;
  the team boundary and the one gate are unchanged.
- Horizontal scaling: counters are written in the same transaction as the
  ledger row; outcome attribution is keyed by `(run_id, thought_id)`; nothing
  module-scoped.
- One surface per concept: the Memories tab is the home; the run log and the
  Timing section are the doorways; no new page.
- 500-line files: new code goes into new modules named in each tranche.
