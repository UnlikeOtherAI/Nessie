# Delivery: PRs, tests, standards, risks and open decisions

## Phased PR plan

Each PR lands alone and leaves the product working without the next. The
order is the dependency order; 1 and 2 have no dependency on skills at all.

| # | PR | What lands | Depends on |
| --- | --- | --- | --- |
| 1 | **The shared Jev helper** | `packages/runtime/src/jev.ts` (`askJev`, `pickOne`, `checkEach`, `rank`, the composable halves) with its tests; `RunInference.jevLane`; the lane threaded into `createBuiltinToolExecutor` and `BuiltinToolRuntimeContext`. No caller migrates; no behaviour changes. | — |
| 2 | **`rule_check`** | The `checks` category; the definition; the handler with the `text`, `page`, `page_diff`, `ticket`, `attachment` and `spreadsheet` resources and the `text`, `pageId`, `ticketId`, `room`, `agent`, `outcomeJobId` rule sources; packing, aggregation, evidence, the loop counter; the thought-process line; the audit entry. | 1 |
| 3 | **The skills directory** | Migration (`skills`, `agent_skills`); `SkillSchema` and `skill-file.ts`; `@nessie/team-admin` services; routes; `skill-blueprints.ts` with *Check against the rules*; Admin › Skills and the agent Access-tab section with its switches; audit; translations; `test:e2e:skills`. `rule_check` gains `rules.skillId`. | 2 (for the skill's tool to exist) |
| 4 | **Skills in runs** | The `skills` category with `skill_load`; the capability guide from `AgentSkill` rows; the admission append with `skill_instructions` provenance and the completion-review exclusion; `run_skill_snapshots`; the `skill` preload request through `seedToolCatalog`; the thought-process line. | 3; C's PR 1 for the seed (else `ToolCatalog.load`) |
| 5 | **The skill picker** | `Agent.skillPickerEnabled`; `skill_picker_set` and its two authorities; the Access-tab row with its state line; `agent.skill_picker.updated`; `pickOne` at admission; the one-on-one fold and its snapshot field (one extension shared with C's PR 4); fixtures in Czech, slang and misspelled English. | 4 |
| 6 | **Three surfaces** | Document triggers: `rulesPageId`, the kickoff line, delivery counts, the badge. Ticket work: `checkBeforeDone`, the kickoff line, the `rule_checked` thread row, the comment. Outcome jobs: `outcome_job_finish` `checkId`, the prompt line, the details line. | 2 (3 for the skill's wording) |

Each later than 6, in its own PR when wanted: the Designer's skill chips in
the proposal fold and the new-skill proposal card (chapter 5); the
organisation rules page setting and the Designer's self-check (chapter 4 §4);
the mail "before composing" line (§5); the `session_diff` bridge read, then
the resource kind (§6); the DeepWater report check and the `kb_read` fix
(§7); the migration of existing Jev callers onto the helper, one file at a
time (chapter 2).

Agent C's PR 6 ("Skills, with agent B") is this plan's PR 4; agent A's
layout must reserve the admission-injection slot PR 4 writes into, and the
two plans agree the slot's name before PR 4 lands.

## Tests

The chapters carry each PR's list; what is common to all of them:

- **Every Jev fixture** stubs `DecisionModelClient` or the lane, pins the
  question text and what each answer becomes, and uses Czech, slang and
  misspelled inputs with the header note that the code never reads them
  (`packages/runtime/test/engagement-decisions.test.ts:13-14`; `AGENTS.md:176-177`).
- **The mock-LLM harness has no Jev** (`packages/mock-llm/src/server.ts:333-354`),
  so every scripted run takes the no-lane path: the check answers
  `unavailable`, the picker is skipped, the model loads skills through the
  capability. One mock-LLM scenario per PR asserts exactly that, so a
  regression that made a no-lane run call Jev fails loudly.
- **Browser suites** are manual and local (`CLAUDE.md`): `test:e2e:skills`
  (new, fixture, `NESSIE_SKILLS_E2E_FIXTURE`) at 1280 and 390 px;
  `test:e2e:sidebar-menus` before and after the new admin row;
  `test:e2e:agent-triggers` extended for the two trigger fields and the
  badge; `test:e2e:task-dialog` for the `rule_checked` history line;
  `test:e2e:agent-proposal-card` when the Designer's chips land.
- **Database tests** run through Turbo with `DATABASE_URL` exported
  (`AGENTS.md:84`); the new tables get their Prisma-fake obligations
  (`docs/standards/testing.md`).

## Standards files that change or are created

**Created:**

- `docs/standards/jev-decisions.md` — the helper: the lane, the three
  shapes, the composable halves, the ladder of thresholds, "never throws
  except on exhausted credits", the audit shape, the component rule, which
  judges stay generative. Routed from `AGENTS.md` → "Architecture"
  ("Jev decisions go through one helper…").
- `docs/standards/rule-checks.md` — the tool: resources and their gates,
  rule sources, packing and aggregation, evidence, thresholds, the loop cap,
  what it never decides, what each surface stores. Routed from `AGENTS.md`.
- `docs/standards/skills.md` — the directory, curated blueprints, custom
  skills, authority, audit, `SKILL.md`, how a skill enters a run, the
  picker and `skill_picker_set`, pinning, the prompt slot. Routed from
  `AGENTS.md`; `CLAUDE.md` gains the `test:e2e:skills` line.

**Changed:**

- `AGENTS.md` — three routing entries; the tool-categories sentence
  unchanged.
- `docs/standards/tech-and-run-budgets.md` → "Jev gates": one sentence
  pointing at `jev-decisions.md`; the "security judges stay generative"
  rule stays where it is.
- `docs/standards/channel-decision-policy.md` — the helper named; the
  one-on-one fold.
- `docs/standards/reply-threads.md` → "One-on-one rooms": the `skill`
  question beside `response`, `earlier`, `offer_answer`, `reference`.
- `docs/standards/tool-categories.md` — the two new categories, the count.
- `docs/standards/personal-assistant-tools.md` → "Integration setup on
  demand": the `skills` capability.
- `docs/standards/agent-ownership.md` — the switches' authority; the
  self-preference and why it is not a protected key.
- `docs/standards/agent-documents.md` — one line on the prompt order with
  the skill slot.
- `docs/standards/document-triggers.md`, `ticket-work.md`,
  `outcome-cooperation.md` — a paragraph each (PR 6).
- `docs/navigation/page-types-and-motion.md` — the `?source=` row for
  `/admin/skills`; `admin/src/navigation/admin-surfaces.ts` rows.
- `docs/audit-trail-spec.md` and `packages/schemas/src/governance.ts` — the
  vocabulary entries.
- `docs/standards/agent-design-proposals.md` — when the chips land.

**Moved:** `docs/skills.md` → `docs/done/skills-marketplace-design.md` with
a banner naming `docs/standards/skills.md` as what shipped and what did not
(marketplace, community catalog, security pipeline, lifecycle);
`docs/marketplace.md` and `docs/the-agents.md` §7 gain one line pointing
there (`AGENTS.md:193`).

## Risks

| # | Risk | Where it is met |
| --- | --- | --- |
| R1 | Jev judges a part, not the whole: a rule about the resource's structure is wrong on a long document | `partial: true`; the skill tells the model to judge those itself; an outline pass is a named later step (chapter 3) |
| R2 | A rules page or resource carrying text aimed at the agent | Jev executes nothing; every excerpt re-enters inside the fixed result shape as quoted evidence, the same exposure as the read (chapter 3, "Disclosure and injection") |
| R3 | A fix-and-recheck loop that never ends | four checks per identity per run; the run's tool-call budget (chapter 3) |
| R4 | A skill's text moving the cache anchor | it never enters the anchor; it is an admission injection in A's slot, constant for the run (chapter 7) |
| R5 | A verdict acting alone | nothing holds or refuses on a verdict; badges and rows are sentences at 0.9; a hold is an open decision (chapters 3, 4) |
| R6 | The send boundary or another security judge routed through Jev | out of the helper by rule; the mail surface checks text only and never touches the approval (chapters 2, 4) |
| R7 | Skill sprawl: an agent with dozens on | the picker; `rank` above forty; "on for N agents" on the directory (chapters 5, 7) |
| R8 | An agent flipping its own picker back and forth | once per run, only its own row, only with two or more skills on, audited with its reason (chapter 7) |
| R9 | Two plans extending one snapshot schema and one `questionsFor` | one extension, the second PR adds beside the first (chapter 7) |
| R10 | The wrong Jev client in a builtin — `memoryCaptureConfig.decisionClient`, unattributed and live on subscription runs | the lane is threaded in PR 1 and the handler reads only that (chapter 2) |
| R11 | Skills read as the marketplace `docs/skills.md` promised | the banner and `docs/standards/skills.md` say what a skill is and is not (chapter 5) |
| R12 | Personal-subscription and local-model runs silently checking nothing | `unavailable` is a verdict the skill tells the model to report; the mock-LLM scenarios pin the path (chapters 3, 6) |
| R13 | A blueprint change breaking a run that pinned the old text | runs pin `revision`; a change affects new runs only (chapter 7) |
| R14 | A curated skill naming a tool that was renamed | the blueprint test asserts every id is in `BUILTIN_TOOL_IDS` (chapter 6) |

## Open decisions for Ondrej

1. **The ban.** A skill is guidance an agent reads; a Workflow stays the
   replayable procedure; nothing in the directory runs. Confirm this reading
   of the retired plan's "never" (chapter 5).
2. **"Global."** The directory is the organisation's; curated skills are
   the same everywhere because they are code; custom skills never cross an
   organisation. Organisation-wide, not cross-install — confirm (chapter 5).
3. **Publishing a document-held procedure into the directory.** Copy or
   link, and who may. Not in this plan's PRs (chapter 5).
4. **Who may create custom skills.** Proposed: organisation owner or admin.
   Any member instead? (chapter 5)
5. **Hiding a curated skill from one organisation's directory.** Not in the
   plan; wanted? (chapter 5)
6. **Team-level defaults and a lock on the picker** through
   `ScopedSetting`. Later; wanted? (chapters 5, 7)
7. **One skill per run**, or several. Proposed: one (chapter 7).
8. **Telling the owner when an agent turns its picker on itself.** Proposed:
   the reply line, the agent page's state line and the Activity tab; no
   push. A push too? (chapter 7)
9. **A hold on a verdict** — a ticket kept out of Done until a person clears
   it. Not in the plan; it would take 0.95 and an on-the-spot override
   (chapters 3, 4).
10. **Agent C's 0.7 preload threshold** against the 0.8 every room decision
    uses. The helper takes `minimum` per call and fixes nothing (chapter 2;
    C's §14.1).
11. **Bundled files beside a `SKILL.md`.** Not imported in this plan; the
    person links Documents pages (chapter 5).
12. **The Personal Assistant and skills.** Its configuration is managed by
    Nessie; does it get switches? (chapter 5)
13. **Task Sets.** A per-item advisory flag, or leave checks to the receiver
    agent (chapter 4 §8).
14. **Migrating the existing Jev callers** onto the helper: optional, one
    file per PR, when someone touches the file — or a deliberate sweep
    (chapter 2).
