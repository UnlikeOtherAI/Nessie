# Prepared runs: discovery and retained tool selections

Written 2026-09-29; rebased 2026-10-12 against Nessie
`f93ef848e46f90966dddd8c7e8c9e5a81ddaa5df` after PR #1212 merged. The second
review input was frozen at `37f4c248a`, based on `96dde695d`. This is a plan, not a claim that
the remaining changes have shipped. The [September proposal](../../done/2026-09-29-prepared-runs/overview.md)
is retained as historical material; its D1–D3/N1–N11 sequence no longer governs delivery.

The goal remains: an agent should find the right operations with little repeated
discovery, and delegate substantial work to an isolated helper when that avoids
burdening the main context. Keep the main prompt compact. Loading a schema,
retaining a selection or reading instructions never grants access.

The older hosted Maxis conversation demonstrates repeated catalogue calls.
It does not establish a fixed discovery-round minimum or prove a cache miss for
each call. The [verified state](current-state.md) separates that historical sample,
merged code, the deployed revision and parallel branches.

## What changed since September

- The catalogue now supports compact `search`, scoped purpose metadata and
  dynamically inspected local programs. Exact operations remain lazy.
- Generic `delegate` and durable `spawn_subtask` workers use the parent's admitted
  model lane and independent contexts. PR #1212 merged the capability-worker
  adapter during the rebase; this plan extends its `capability_use` mechanism.
- The October working-context controller owns protected requests, source admission,
  compaction, evidence and continuation. Tool retention must use those boundaries.
- Product awareness already supplies a small concept primer and live access facts.
  It does not supply the generated capability directory or restore prior selections.
- The parallel platform skills library owns published metadata and on-demand
  `skills_list`/`skill_read`. The old tenant skill tables, picker and `skill_load`
  design are superseded. Procedure feedback is also being delivered separately.

## Ownership

| Contract | Owner | This plan's responsibility |
| --- | --- | --- |
| Operation selection and schema budgets | `packages/runtime/src/tool-catalog.ts` | Compact directory, bounded retained selections and receipts |
| Live grants, selected team and reply disclosure | Existing tool authorization and source/disclosure gates | Revalidate every restored source; no retained authority |
| Exact admitted requirements, working view, evidence and resume | [Working context](../../standards/working-context.md), [October delivery ledger](../2026-10-07-goals-context-delivery.md) | Integrate hints without copying or replacing protected context |
| Disposable and durable helpers | [Generic workers](../../standards/generic-workers.md); PR #1212 for `capability_use` | Add validated dynamic program groups and exact child projections |
| Skills library | Parallel `codex/platform-skills` work, [skills chapter](skills.md) | Reuse its published-reader contract; no second registry or picker |
| Provider accounting and actual request receipts | Existing inference/ledger services and working-context receipts | Measure complete root work, including helpers and retries |
| Ordinary cross-turn conversation memory | [Conversation checkpoint chapter](conversation-checkpoint.md), existing memory owners | Preserve the unresolved goal; do not declare it delivered by tool retention |

## Delivery order

1. **R1 — baseline and directory.** Record per-action and per-inference discovery;
   admit a compact, current capability directory to typed agents with correct
   source and context-capacity accounting.
2. **R2 — retained selections.** Persist narrowly scoped, bounded hints and local
   program identities; reconstruct them under current authority on a fresh turn.
   Explicitly distinguish fresh preparation from crash resume.
3. **R3 — capability-worker integration.** Extend the merged PR #1212 adapter;
   include reviewed dynamic local-program groups and prevent child discovery
   outside its admitted projection. Use durable workers for interactive waits.
4. **R4 — paired verification.** Compare direct, retained-direct and capability
   worker execution on the exact Maxis configuration, then representative other
   lanes. Measure outcomes and total work before adding prediction.

R2 does not wait for a new Jev helper, provider transport, skills picker or
conversation compactor. R3 consumes the existing capability-worker change rather
than creating a competing adapter. Predictive preloading is a later experiment,
not a prerequisite. Detailed acceptance is in [delivery.md](delivery.md).

## Goals kept separate

Ordinary conversation continuity, provider-specific cache improvements and an
advisory rule-check capability remain separate goals with their own acceptance.
The new working-context architecture replaces the September implementation
proposal; it does not prove every original memory or economics outcome.

## Table of Contents

| Chapter | Purpose |
| --- | --- |
| [Current state](current-state.md) | Frozen evidence and parallel work |
| [Tool preloading](tool-preloading.md) | Scope, invalidation, program reconstruction, budgets and helper projection |
| [Run preparation](run-preparation.md) | Fresh/resume lifecycle and durable receipt ownership |
| [Prompt layout](prompt-layout.md) | Directory admission, capacity and cache evidence |
| [Delivery](delivery.md) | Tranches, tests, real-model comparisons and rollout |
| [Conversation checkpoints](conversation-checkpoint.md) | Remaining continuity goal and October ownership |
| [Compaction](compaction.md) | Current controller and preserved evidence |
| [Skills](skills.md) | Parallel library contract replacing the September design |
| [Decisions](decisions.md) | Deferred prediction and lane constraints |
| [Rule check](rule-check.md) | Separate, unimplemented advisory proposal |

## Review and implementation status

The first independent Astra/xhigh and Claude Code Fable/xhigh reviews informed
this rebase. Their findings were checked against source, including later parallel
changes; the stale capability-worker test they identified was corrected in
`e12d128c6`. This document update implements the plan rebase only. R1–R4 product
changes and their verification remain to be delivered. No numerical savings are
claimed before the paired evaluation.

The second independent reviews used `37f4c248a`: Astra/xhigh found the missing
unchanged evaluation control; Claude Code Fable/xhigh (`claude-fable-5-1`) found
missing normal-completion receipt/pin work, directory paging/placement details,
the feedback/member-builder integration seam and stale worker wording. These
were incorporated, with current source checks and a repeated scoped Maxis
aggregate. The record keeps reviewer limitations distinct from the parent's
source/production validation. The reviews ran no product tests or economics
experiment; the change remains a documentation rebase.
