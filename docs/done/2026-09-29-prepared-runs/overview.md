> Historical September proposal, archived on 2026-10-12. This is not a delivery record or an implementation contract. The [rebased plan](../../plans/2026-09-29-prepared-runs/overview.md) records current ownership, remaining goals and delivery order.

# Prepared runs: context, skills and tool preloads

Date: 2026-09-29. Base: Nessie `75449fec2` (code at `09bc94e7f`); deep.agent
`1fd3d43`, seven commits past Nessie's pin `9a746c62`. A plan, not code.

One architecture for three things a run needs before its first model call:
the conversation it opens on, the skill it follows, and the tools it holds.
Today each run rediscovers all three — the conversation is cut at 20–39
messages however large the window is, no skill exists, and every capability
costs two model rounds and two cache misses — and an in-run compaction throws
the cached prefix away. From here on **one preparation step** computes all
three beside the reads a run already makes, asks Jev **once**, keeps **one
record**, and the prompt is laid out so a provider's cache is hit on nearly
every call.

## Principles

- Super useful for the person and efficient for them — financially, in time,
  in usability.
- Close to invisible: from the person's side it just works. Nothing here
  announces itself in chat; one quiet line in the thought process is the
  whole surface of a prepared run.
- One architecture, to the point and consistent: no patches upon patches.
  Each concept is specified in exactly one place and referenced everywhere
  else.
- What every product would need the same way lives in deep.agent, so every
  product gains it; what is Nessie's — persistence, transport, lanes,
  attribution, disclosure, the admin — stays in Nessie.
- Nothing that touches a person's words is decided on doubt, and nothing
  decided by a classifier holds, refuses or approves.

## The architecture

```
 a person's message ──► run preparation (one step, beside the setup reads, one 4 s timeout)
                          │  ├─ conversation context: the checkpoint's decisions, or the bounded raw window
                          │  ├─ one Jev request: skill pick + one question per capability
                          │  │    (folded into the one-on-one judge where that room already asks)
                          │  └─ tool preloads: sticky set restored, then structural picks, the skill's tools, Jev's picks
                          ▼
                        one preparation record ─────────────► one quiet thought-process line
                          ▼
                        the prompt: tools · anchor · skill · state block · retained conversation · run block · turn
                          │         └── cache breakpoints placed by deep.agent, rendered per request shape by the connector
                          ▼
                        the run's transcript ──(75 % of the transcript budget)──► in-run pruning: Jev prunes, the note folds
                          ▼
                        the reply ──► terminal write: activeToolIds, carried tool work
                          ▼
                        completion follow-up ──(conversation ≥ 75 %)──► background job: prune, note, write the checkpoint (CAS)
```

Three numbers govern the whole thing: **0.7** for a preload or a skill pick
(a wrong yes costs tokens, a wrong no costs a round), **0.9** for anything
that can lose a person's context, and **75 % → 50 %** for both compaction
boundaries. Three budgets — total, input, output — are computed once, in
deep.agent.

## Ownership

| deep.agent (`@deep/agent`) | Nessie |
| --- | --- |
| The window arithmetic: three budgets, the trigger and target fractions, the cap, a discovered window (`context-window.ts`, one copy) | Which window a model has, the cap's value, the calibration ratio's storage |
| Cache-stable prompt layout: segments with a stability class, the cache key, the breakpoint positions, the skill section (`prompt-layout.ts`) | Building the segments from Nessie's blocks; the connectors rendering markers per request shape; the lanes, including Claude via Ledger's Messages route |
| The compaction engine behind a pluggable decision interface: candidates, verdict application, the ladder, the pinned slice and trim (`context-pruning.ts`, `context-compaction.ts`) | The items (rows, carried tool work), the decider (Jev), the pin, the note writer, the checkpoint row, its job, disclosure, the event |
| The generic decision helper: `ChoiceDecider`, `pickOne`, `checkEach`, `rank`, the packer, one limiter and deadline (`decisions.ts`) | The Jev transport: `createJevDecider` over Ledger, the lane, attribution, the exported caps and serializer, the audit shape, every caller |
| The sticky tool-set rules: seed within budgets, shrink by recency (`tool-set.ts`) | `ToolCatalog`, `Run.activeToolIds`, opening sets on the builtins, the preload sources and their disclosure check |
| The closed skill artifact: promotion, sealing, materialization, the `<skill_instructions>` section (exists already) | The skills directory, references, switches, the picker, `skill_load`, `skill_picker_set`, the admin, the audit |
| — | Run preparation, the preparation record, the quiet line, `rule_check` and its surfaces, flags and rollout |

deep.agent's rule is reusable-first: nothing product-specific goes there. Every
function it gains takes ids, items and predicates, never a Message row, a
Prisma client, a tenant or a Ledger attribution. Every default keeps its
other consumers unchanged; the plan for that repo is
`deep.agent/docs/context-caching.md` (branch `claude/context-caching-plan`).

## Shared components, each specified once

| Component | Specified in | Used by |
| --- | --- | --- |
| Run preparation and its record | [run-preparation.md](run-preparation.md) | every run kind; the quiet line; the shrink's generation check |
| The decision helper and the Jev lane | [decisions.md](decisions.md) | preparation, compaction, the rule check, the seven existing callers |
| The prompt layout, the three budgets, the cache markers, the image contract | [prompt-layout.md](prompt-layout.md) | every lane; the checkpoint's rendering; the skill block |
| The sticky tool-set rules | [prompt-layout.md → The tool set](prompt-layout.md#the-tool-set) | preloading, the conversation boundary |
| The conversation checkpoint and carried tool work | [conversation-checkpoint.md](conversation-checkpoint.md) | preparation's context read; the background job |
| The compaction engine, thresholds, the ladder, the shadow gate | [compaction.md](compaction.md) | both boundaries |
| Opening sets, the structural sources, the Jev pick, the seed API | [tool-preloading.md](tool-preloading.md) | preparation |
| Skills, the artifact, the switches, the picker | [skills.md](skills.md) | preparation, `tool_catalog`, the admin |
| `rule_check` and its surfaces | [rule-check.md](rule-check.md) | the first curated skill |

## Pull requests, in order

Each lands green through its own pull request and merges on its checks. D is
deep.agent, N is Nessie; the detail behind each is in
[delivery.md](delivery.md).

1. **D1 — deep.agent: decisions, tool set, window.** The `ChoiceDecider`
   interface with `pickOne` / `checkEach` / `rank` and the packer; `seedToolSet`
   / `shrinkToolSet`; the three-budget `buildContextPlan` with the cap and a
   discovered window. No dependency.
2. **D2 — deep.agent: prompt layout and cache markers.** Segments, the key,
   the breakpoints, `skillInstructionsSection`. No dependency; parallel with D1.
3. **D3 — deep.agent: the pruning engine.** `PruneDecider`, candidates,
   verdict application, the ladder, `pin` on the slice and the trim. After D1.
4. **N1 — Nessie: the Jev transport.** Pin bump to D3; `createJevDecider`,
   `JevLane`, the exported caps; `RunInference.jevLane` threaded to builtins;
   `docs/standards/jev-decisions.md`. After D1.
5. **N2 — Nessie: every existing Jev caller on the helper**, no behaviour
   change. After N1.
6. **N3 — Nessie: layout, budgets, markers, lanes.** Nessie's
   `context-window.ts` deleted; the output reserve; breakpoints on the
   request; the `anthropic-messages` lane through Ledger; the codex key; the
   image contract; `Message.updated_at`; the baseline measured first. After D2.
7. **N4 — Nessie: run preparation, structural.** The step, the record, the
   quiet line, `Run.activeToolIds`, opening sets, the sticky and history
   sources, the shrink at the seed point, the disclosure check on app groups.
   After N3 and D1.
8. **N5 — Nessie: Jev in preparation.** The capability questions in the one
   request, the one-on-one fold and its pin, the connected-app `rank` stage.
   After N2 and N4.
9. **N6 — Nessie: the transcript boundary.** In-run pruning behind
   `NESSIE_FAST_COMPACTION`, the `compacting` status, the event, the pin
   everywhere. After D3, N2, N3.
10. **N7 — Nessie: the conversation boundary.** The checkpoint row, carried
    tool work, the background job, the bounded raw window, the stepped window
    retired, the shrink's generation check; `NESSIE_CONVERSATION_CONTEXT`.
    After N6 and N4.
11. **N8 — Nessie: the skills directory.** Tables, artifacts through
    deep.agent's seam, services, routes, Admin › Skills, the switches
    (Personal Assistant included), import and export, audit. After N1
    (the pin); parallel with N3–N7.
12. **N9 — Nessie: skills in runs and the picker.** The `skills` capability,
    `skill_load`, block 3, the skill question in the one request and the fold,
    `skill_picker_set`. After N8 and N5.
13. **N10 — Nessie: the rule check.** `rule_check`, the curated skill, the
    three surfaces, `docs/standards/rule-checks.md`. After N2 and N8.
14. **N11 — Nessie: flags out, standards final.** After every rollout gate
    in [delivery.md → Rollout](delivery.md#rollout) has passed.

## Measurable wins

Measured before and after on real provider lanes, per lane and per inter-run
gap, from rows that exist plus the preparation record and one event; the
full table with sources and targets is in
[delivery.md → Measurable wins](delivery.md#measurable-wins).

1. **Cache reads on follow-up runs** ≥ 80 % inside the provider's cache
   lifetime on the Claude-via-Ledger, OpenAI and Kimi lanes, from zero at
   every window advance, every load and on Claude via Ledger today.
2. **Model rounds per tool-using turn** from about 2 to at most 0.5; a Task
   Set item from 1–2 to 0.
3. **Input tokens per turn** down at least 20 % on tool-using turns, growing
   linearly to the trigger and falling once.
4. **Time to first useful tool call** down by one round on every preloaded
   turn.
5. **Compaction** in the background, never in front of an answer: p50 ≤
   1.5 s at 300 items, under a cent, a counterfactual fallback share under
   20 %, and zero person turns dropped — measured over 200 compactions per
   boundary before Jev's decisions are applied.
6. **Preload waste** at or below half: the seeded operations a run then calls,
   per capability.
7. **Skills**: a picked run's first tool call needs no `open` or `load`.

## Table of Contents

| Chapter | What it answers |
| --- | --- |
| [Current state, verified](current-state.md) | What a run sees, what breaks the prefix, the lanes and Ledger, compaction and Jev today, the catalog, skills, the disclosure facts the design rests on |
| [Run preparation](run-preparation.md) | The one step, where it runs, the one Jev request and the one-on-one fold, the one record, the quiet line |
| [The decision helper](decisions.md) | deep.agent's `ChoiceDecider` and three shapes, Nessie's Jev transport and lane, the migration of every caller, the threshold ladder |
| [Prompt layout, budgets and cache markers](prompt-layout.md) | The three budgets, the prefix order, markers per request shape and lane, the image contract, the sticky tool set |
| [The conversation context checkpoint](conversation-checkpoint.md) | The key, the columns, source revision and generation, when it is written, validity with live disclosure, the bounded raw window, carried tool work |
| [Compaction](compaction.md) | Two boundaries, the decision interface, the evidence rule, thresholds, the ladder and its postcondition, latency, the event, the shadow gate and its exit |
| [Tool preloading](tool-preloading.md) | Opening sets, the structural sources, the Jev pick at 0.7, side-effect-free loads, pinned preloads, the seed API |
| [Skills](skills.md) | The artifact, the model, authority, `SKILL.md` import, how a skill enters a run, the picker and the agent's own switch, the admin |
| [The rule check](rule-check.md) | `rule_check`, the first curated skill, the three surfaces, advisory only |
| [Delivery](delivery.md) | Each PR's files, the measurable wins with sources, rollout and flags, standards that change, tests, risks |

The [goals/context plan](../../plans/2026-10-07-goals-context-and-learning.md) and
[working-context standard](../../standards/working-context.md) own exact protected
assignment admission, working-view edits, evidence retention and strategy pins
overlapping this seam. Existing preparation, memory and source authority remain
owned here; compaction does not replace those contracts.
