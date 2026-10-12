> Historical September proposal, archived on 2026-10-12. This is not a delivery record or an implementation contract. The [rebased plan](../../plans/2026-09-29-prepared-runs/overview.md) records current ownership, remaining goals and delivery order.

# Delivery

The pull requests in order, what each touches, how the result is measured,
how it is rolled out, and what can go wrong. The order itself, with the repo
and the dependencies, is in [overview.md → Pull requests](overview.md#pull-requests-in-order);
this chapter is the detail behind each line.

## deep.agent

Each lands green through its own pull request in that repo and is picked up
by Nessie through one pin bump per group (`worker/package.json:30`); the
prepare/prepack contract is unchanged (`deep.agent/AGENTS.md` → Packaging).
Exported APIs, defaults and tests are in `deep.agent/docs/context-caching.md`.

- **D1 — decisions, tool set, window.** `decisions.ts` (`ChoiceDecider`,
  `pickOne`, `checkEach`, `rank`, the halves, the packer);
  `tool-set.ts` (`seedToolSet`, `shrinkToolSet`); `context-window.ts` gains
  the three budgets, the cap, `outputReserveTokens`, a discovered window and
  `ContextPlanError`, with today's `buildContextPlan` shape kept as a default
  so `runAgenticLoop` and every other consumer are unchanged.
- **D2 — prompt layout and markers.** `prompt-layout.ts` (segments,
  stability classes, `promptCacheKey`, `cacheBreakpoints`,
  `skillInstructionsSection`); `assemble` unchanged.
- **D3 — pruning engine.** `context-pruning.ts` (`PruneDecider`,
  `selectPrunableItems`, `applyPruneVerdicts`, the ladder); `selectCompactionSlice`
  and `trimConversationToFit` gain `pin` and stop hoisting system messages;
  `compactContext` unchanged for callers that pass no decider.

## Nessie

Each PR lands alone and leaves the product working without the next. The
three rollout flags are read once per run the way `NESSIE_DISCLOSURE_CONTAINMENT`
is (`worker/src/run/execute/memory.ts:50-54`), listed in
`docs/deployment/configuration.md`, and take an optional lane list after a
colon (`NESSIE_CONVERSATION_CONTEXT=checkpoint:anthropic-messages,kimi`) so
a stage can run on one lane; the background job reads the run's lane from
its payload and re-checks the flag when it runs, so a queued job never
applies a stage its lane left.

| PR | Lands | Files (principal) |
| --- | --- | --- |
| **N1 — the Jev transport** | pin bump to D3; `createJevDecider`, `JevLane`, the exported caps and serializer; `RunInference.jevLane`; the lane on `BuiltinToolRuntimeContext`; `docs/standards/jev-decisions.md` | `packages/runtime/src/jev.ts`, `decision-model.ts`, `worker/src/run/execute/run-inference.ts`, `tool-types.ts`, `agent-loop.ts:140-145` |
| **N2 — every caller migrated** | the seven callers on the helper, no behaviour change, existing fixtures green | `engagement-decisions.ts`, `channel-decisions.ts`, `one-on-one-decisions.ts`, `run-decisions.ts`, `packages/memory/src/extraction-gate.ts`, `builtin-runtime-context.ts` |
| **N3 — layout, budgets, markers** | `worker/src/run/context-window.ts` deleted; the plan from deep.agent with `R`, the cap, the discovered window and the calibration ratio; output admission over the three budgets; `cacheBreakpoints` on `ProviderInvocationRequest`; the `anthropic-messages` lane and the model profile's `requestShape`; `prompt_cache_key` on codex; the image contract; `Message.updated_at` migration; the baseline measured and recorded in `docs/testing/prepared-runs.md` before merge | `context-window.ts` (gone), `output-admission.ts`, `prompt.ts`, `inference-stage.ts`, `packages/runtime/src/inference/connectors/*`, `message-attachments.ts`, `inference-provider.ts`, the Models page |
| **N4 — run preparation, structural** | `run-preparation.ts`, `run_preparations` migration, `Run.activeToolIds`, `seedToolCatalog`, opening sets (`opening: true`) declared on the builtins, history and sticky sources, the shrink at the seed point, the disclosure check on app groups and stamps re-recorded on resume, the `prepared` status and its dialog row, `run.timing` fields; `NESSIE_TOOL_PRELOAD=off\|structural\|jev` | `worker/src/run/execute/run-preparation.ts`, `tool-preload.ts`, `packages/runtime/src/tool-catalog.ts`, `mcp-disclosure.ts`, `agent-loop.ts`, `run-job.ts`, `realtime-sse.ts`, `ThoughtProcessDialog.tsx` |
| **N5 — Jev in preparation** | the capability questions in the one request, the one-on-one fold and its snapshot fields, the connected-app `rank` stage, `component: 'run-preparation'` | `run-preparation.ts`, `one-on-one-decisions.ts`, `channel-decision-snapshot.ts`, `one-on-one-plan.ts` |
| **N6 — transcript boundary** | in-run pruning through deep.agent's engine behind `NESSIE_FAST_COMPACTION=off\|shadow\|on\|tools-only`; the `compacting` status; the event; the pin through `maintainContext`, the note and the overflow trim | `worker/src/run/context-pruning.ts`, `run-loop-lifecycle.ts:58-72`, `agentic-loop.ts`, `inference-retry.ts`, `context-management.ts` (trim deleted) |
| **N7 — conversation boundary** | `conversation_context_checkpoints` and `run_tool_work` migrations; `conversation-checkpoint.ts` (read, validate, admit, render); the background job and its enqueue from `completion-followup.ts`; the bounded raw window; `conversation-window.ts` removed; the shrink's generation check; `NESSIE_CONVERSATION_CONTEXT=window\|checkpoint` | `worker/src/run/execute/conversation-checkpoint.ts`, `prompt.ts`, `completion-followup.ts`, `worker/src/run/conversation-compaction-job.ts`, `run-job.ts` (terminal write of tool work) |
| **N8 — the skills directory** | migration (`skills`, `skill_references`, `agent_skills`); `SkillSchema`, `skill-file.ts`; `@nessie/team-admin` services over deep.agent's artifacts; routes; `skill-blueprints.ts` scaffolding; Admin › Skills; the Access-tab section with switches, the Personal Assistant's included; audit; translations; `test:e2e:skills` | `packages/schemas/src/skill*.ts`, `packages/team-admin/src/skills.ts`, `api/src/routes/skills.ts`, `admin/src/pages/admin/Skills*.tsx`, `AgentAccessTab.tsx` |
| **N9 — skills in runs** | the `skills` capability and `skill_load`; block 3 with `skill_instructions` provenance; the `skill` preload request; `Agent.skillPickerEnabled`, `skill_picker_set`, the picker row and its state line; the skill question in the one request and the one-on-one fold | `tool-catalog-adapter.ts`, `prompt.ts`, `run-preparation.ts`, `pa-tools/skills.ts`, `one-on-one-decisions.ts` |
| **N10 — the rule check** | the `checks` category, `rule_check`, the handler with six resource kinds and seven rule sources, the curated skill, the three surfaces, `docs/standards/rule-checks.md` | `builtin-check-tools.ts`, `pa-tools/rule-check.ts`, `skill-blueprints.ts`, trigger configs and forms, `outcome-job-lifecycle.ts` |
| **N11 — flags out, standards final** | after the rollout gates below | `configuration.md`, the standards |

## Measurable wins

All numbers come from rows that exist today plus the preparation record and
the one new event; nothing is estimated in the head. The baseline is measured
before N3 lands on a real provider lane (`docs/testing/local-cto.md`) and
recorded at the top of `docs/testing/prepared-runs.md` with the SQL used.

| Win | Measured as | Source | Now | Target |
| --- | --- | --- | --- | --- |
| **Cache reads on follow-up runs** | `cache_read_tokens / (input_tokens + cache_read_tokens)` on each run's first `chat` row, **per lane and per inter-run gap** (under 5 min, 5–60 min, over 60 min; the gap is the run's `createdAt` minus the previous run's `completedAt` on the same conversation key) | `token_ledger_events` (`schema.prisma:6959`) joined to `runs`; Admin › Usage and limits shows the aggregate | high between window advances, zero at each advance, after every `tool_catalog` load and on Claude via Ledger | ≥ 80% on follow-ups under 5 min on the `anthropic-messages`, `openai` and `kimi` lanes, with the cold rows reported beside, not averaged in |
| **Model rounds per tool-using turn** | `run.timing.catalogRounds`, median | `task_events` | about 2 (PA), 1–2 per Task Set item | ≤ 0.5; Task Set item 0 |
| **Input tokens per turn** | `input_tokens + cache_read_tokens` per run's first call | the same rows | grows to the window step, then falls; two full-prompt rounds per capability | down ≥ 20% on tool-using turns; grows linearly to the trigger, then falls once to the target |
| **Time to first useful tool call** | `run.timing.firstUsefulToolMs` | `task_events` | one or two rounds | down by at least one round on every preloaded turn |
| **Preload waste** | `preloadedUsedCount / preloadedCount` over the sample | `run.timing` and `run_preparations` | — | ≥ 0.5; below it the number names the capability whose opening set is wrong |
| **Compaction latency, method, cost** | `run.context.compacted` (`jevLatencyMs`, `method`, `counterfactual`), Jev rows under `context-compaction` | `task_events`, the ledger by component | one note per compaction, seconds, in front of the answer | p50 ≤ 1.5 s at 300 items in the background; counterfactual fallback share < 20% per boundary; ≤ $0.01 per Jev pass |
| **Nothing a person said was dropped** | `dropped.person` | the event | — | 0, always; a unit assertion and the shadow count |
| **Skills** | `catalogRounds` on runs with a sure pick vs without; the pick's `probability` distribution | `run_preparations`, `run.timing` | — | a picked run's first tool call needs no `open`/`load`; sure picks at 0.7 or more on at least half the turns of an agent with three or more skills on |

The mock LLM reports no cache tokens (`model-capabilities.ts:32-40`), so
the first rows need a real provider; the scripted conversations are
token-sized to cross at least two conversation boundaries, and a question
about a fact from before the first boundary is part of the script.

## Rollout

1. **Baseline** on the `anthropic-messages` (Claude via Ledger), `openai`
   and `kimi` lanes, per gap.
2. **N3** — layout, budgets, markers. Measured against the baseline; the
   cache share per lane is the acceptance number.
3. **N4 with `NESSIE_TOOL_PRELOAD=structural`**, then `jev` after N5; the
   waste bound and the refusal count are the gates.
4. **N6 with `NESSIE_FAST_COMPACTION=shadow`** in production until 200
   transcript compactions are measured; `on` when the gate passes, else the
   note stays and the flag records it.
5. **N7 with `NESSIE_CONVERSATION_CONTEXT=checkpoint`** on the
   `anthropic-messages` lane and `NESSIE_FAST_COMPACTION=shadow` at the
   conversation boundary until 200 conversation compactions are measured;
   `on` when the gate passes, `tools-only` when it fails; then every lane.
6. **N8–N10** are independent of the gates and land as they are ready.
7. **N11:** flags removed once every gate has passed; the standards say what
   is, not what could be.

## Standards and documents that change

- **Created:** `docs/standards/jev-decisions.md` (the helper, the lane, the
  threshold ladder, which judges stay generative); `docs/standards/skills.md`
  (the directory, artifacts, authority, `SKILL.md`, the picker, the prompt
  slot); `docs/standards/rule-checks.md`; `docs/testing/prepared-runs.md`
  (the measurement recipe and the numbers); `docs/standards/run-preparation.md`
  (the step, the record, the sticky rules, the image contract).
- **Changed:** `tech-and-run-budgets.md` (the window paragraph `:70-87`
  rewritten around the row and the three budgets; the Jev gates bullet
  `:260-289` names the helper and compaction with its 0.9 bar, component and
  shadow; the Deep.Agent section `:542-554` names the engine, the layout and
  the window as deep.agent's); `disclosure-boundaries.md` (the checkpoint
  row: covered-only, pre-subtraction union stored, live re-subtraction at
  admission; loading a schema is not a read); `personal-assistant-tools.md`
  ("only the exact operations the model selected" becomes "the operations the
  model selected or the run seeded, each recorded with its source"; the
  `skills` capability); `channel-decision-policy.md` and `reply-threads.md`
  → "One-on-one rooms" (the folded questions and their pin);
  `tool-categories.md` (`opening`, the two new categories);
  `agent-ownership.md` (the switches; the self-preference);
  `agent-documents.md` (block 3); `deepcrm.md` (the core set preloaded);
  `task-sets.md` (search tools active from the first iteration);
  `document-triggers.md`, `ticket-work.md`, `outcome-cooperation.md` (the
  three surfaces); `docs/done/2026-09-28-unified-tool-catalog.md:45-50`
  ("no implicit promotion" becomes "a promotion is a recorded Jev judgement
  or a structural fact"); `docs/deployment/configuration.md` (the flags and
  the cap); `docs/plans/2026-09-27-history-lookup-and-cache-stable-context.md`
  (one line: the stepped window is superseded here; Part 1 stands);
  `AGENTS.md` → "Architecture" (three routing sentences; the run-budgets
  signpost gains "the conversation checkpoint"); `CLAUDE.md` (the
  `test:e2e:skills` line); `docs/skills.md` → `docs/done/skills-marketplace-design.md`
  with a banner.
- **deep.agent:** `docs/usage.md` → "Compact retained context" and the new
  sections the plan there names.

## Tests, in common

- Every Jev fixture stubs the decider, pins the question text and what each
  answer becomes, and uses Czech, slang and misspelled inputs with the header
  note that the code never reads them (`AGENTS.md:176-177`).
- The mock-LLM harness has no Jev (`docs/mock-llm-harness.md:43-45`): every
  scripted run takes the no-lane path — structural preloads only, the note
  ladder, the model loading skills through the capability — and one scenario
  per PR asserts exactly that, so a regression that made a no-lane run call
  Jev fails loudly.
- Database tests through Turbo with `DATABASE_URL` exported; the new tables
  get their Prisma-fake obligations (`docs/standards/testing.md`).
- Release-blocking for N7: an edit during evaluation loses the CAS; same-cut
  ABA; two writers on a container thread; tied timestamps; a binding removed
  between write and admission; a delayed job after a newer run; a source
  revision moved by a metadata write; a thread far over the trigger opening
  on the bounded window with the count in the state block; a second
  compaction over a first's note; an oversized pinned request stopping
  safely; utility failure and provider overflow keeping the request.
- Browser: the `prepared` and `compacting` lines and every skills screen are
  screenshotted headless on this worktree's admin port; `test:e2e:skills` is
  new; `test:e2e:sidebar-menus` before and after the admin row.

## Risks

| Risk | Where it is met |
| --- | --- |
| Jev over-prunes, or is rarely sure and the engine degenerates to the note plus a Jev pass | 0.9 on a confident no; whole-item evidence only; the shadow gate per boundary with a stated exit (`tools-only`) |
| A stored note outlives a binding change | the pre-subtraction union is stored and re-subtracted live at every admission |
| A change the fingerprint misses | `Message.updated_at` moves on every Prisma write; live-rendered bytes self-heal; the note is the only derived text and it is CAS-guarded by the source revision |
| Silent history loss without a checkpoint | the bounded raw window is token-bounded and its count is in the state block |
| A wrong preload wastes cached tokens | the half budget, the waste bound per capability, 0.7 |
| Carried tool work bloats the prefix | bounded per run and per key; judged first; excluded when its sources are not the room's |
| Ledger and Claude | the `anthropic-messages` lane through Ledger's `/v1/messages`; measured per lane, cold rows reported beside |
| Provider cache lifetime dominates the number | the gap segmentation |
| Estimate error | the model-keyed ratio, the 0.85 margin, the reserve, and overflow that stops safely instead of dropping the request |
| Two copies of the window arithmetic drift | there is one, in deep.agent; Nessie's is deleted |
| Skill sprawl, an agent flipping its picker | the picker; `rank` above forty; once per run, two skills on, audited |
| A curated skill naming a renamed tool | the blueprint test asserts every id is in `BUILTIN_TOOL_IDS` |
| The Personal Assistant running twice in one thread for two presence owners | first-writer-wins and the generation CAS make it a wasted call, never a wrong row |
| A verdict acting alone | nothing holds, refuses or blocks on a rule check, anywhere |
