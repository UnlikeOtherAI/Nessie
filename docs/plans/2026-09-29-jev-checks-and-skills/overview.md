# Jev rule checks and skills

Status: study and plan, 29 September 2026, against `origin/main` at
`09bc94e7f`. No product code. Two plans are written beside this one: **A**
(context accumulation and fast compaction), which owns the cache-stable
prompt layout, and **C** (tool preloading, `docs/plans/2026-09-29-tool-preloading.md`),
which owns the mechanism that seeds a run's active tools. This plan calls
both and adds neither.

## What was asked

Ondrej: "We're going to write a skill and make Jev available as some kind of
tool we can apply to whatever: code, writing a document, anything. We give
Jev some resources, and it checks them against the rules we give it. Study
that and how it would be usable in Nessie." Then: skills are a new global
directory of curated and custom skills, switched on per agent with an on/off
switch; the skill picker is a per-agent setting an agent may turn on for
itself through a tool, when a person tells it to or when it judges the
switch would help. The dev-workflow appendix (a Claude Code pre-edit hook
for this repository) was dropped from scope.

## The short version

- **Jev fits the job.** It picks among given options and returns a
  probability for each in about 370 ms for about $0.00003; "does this part
  break this rule?" is exactly that question. Seven callers already use it,
  each hand-rolled. **Chapter 2** specifies one helper — `pickOne`,
  `checkEach`, `rank` over a safe core — that the check, the picker and C's
  preloading all build on, with C's six needs met and no breaking change.
- **`rule_check` is a builtin** (chapter 3): resources plus rules in, a
  per-rule verdict with probability and evidence out. Resources are read
  through the same gates as the read tools and enter the disclosure sink;
  rules come from text, a Documents page, a ticket's Detail and checklist,
  the room, the agent's own `AGENTS.md`, a skill, or an outcome job's
  deliverables. Text is packed into 16 KB parts under Jev's limits; evidence
  is localised to the paragraph, hunk or row. It is advisory only: nothing
  holds, refuses or approves on a verdict, and the security judges stay
  generative.
- **Three surfaces first** (chapter 4): document review threads (the badge
  gains "· 1 rule broken"), ticket work before Done (a comment and a history
  line), and an outcome job's finish (deliverables checked). Designer
  proposals, mail drafts, coding sessions, DeepWater and Task Sets follow,
  each with its named prerequisite — two of them cannot be read by an agent
  today.
- **Skills are built nowhere** (chapter 1). **Chapter 5** designs one
  organisation-wide directory: curated skills as blueprints in code (one row
  per organisation, the global-agent pattern) and custom skills people write
  or import as `SKILL.md`; a skill is a description, Markdown instructions,
  reference pages, up to twelve tools to have ready and rules — it runs
  nothing and grants nothing, which is how it stands beside the retired ban
  on a parallel skill store. Home: Admin › Skills. Doorway: a Skills section
  on the agent page's Access tab, one switch per skill.
- **The first curated skill** is *Check against the rules* (chapter 6), its
  `SKILL.md` text written out.
- **The picker** (chapter 7): with it on, Jev picks one skill or none before
  the first model call; a sure pick appends the skill's text after the
  cache-stable anchor and hands its tools to C's `seedToolCatalog`. Off,
  unsure or without Jev, the model chooses through a `skills` capability in
  `tool_catalog`. In a one-on-one room the question folds into the existing
  Jev call. The pick is pinned on the run. The agent may switch the picker on
  for itself through `skill_picker_set` — as the person who asked, or as a
  self-preference that widens nothing and so is not a protected key —
  audited, said in the reply, shown on the agent page.
- **Six PRs** (chapter 8), three new standards files, fourteen risks met,
  fourteen decisions for Ondrej.

## Table of Contents

1. [Current state, verified](01-current-state.md) — skills absent; the
   seven Jev callers; the catalog; where prompt material may enter; parallel
   work.
2. [The shared Jev helper](02-jev-helper.md) — the lane, `askJev`,
   `pickOne`, `checkEach`, `rank` and why the distribution; the composable
   halves; C's needs; which callers migrate.
3. [The check tool: `rule_check`](03-check-tool.md) — interface, resources,
   rule sources, packing, thresholds, the recheck loop, cost and audit, what
   it never decides.
4. [Where a rule check is usable in Nessie](04-surfaces.md) — the ranked
   inventory and three walked examples.
5. [Skills: one directory, switched on per agent](05-skills-foundation.md)
   — the model, the ban, procedures, "global", curated and custom,
   authority, storage, `SKILL.md`, admin surfaces.
6. [The first curated skill](06-rule-check-skill.md) — `SKILL.md` and why
   its words.
7. [How a skill enters a run, and the skill picker](07-skill-picker.md) —
   the prompt slot, the `skills` capability, C's seed, the setting, the
   agent's own switch, the one-on-one fold, pinning.
8. [Delivery](08-delivery.md) — PRs, tests, standards, risks, open decisions.

## Boundaries with the parallel plans

- **A owns the layout.** A skill's text is a run-admission injection in the
  slot after the fixed anchor where memory, checkpoint notes and the
  Designer's catalogue already ride; it never changes within a run and never
  touches the anchor (chapter 7, "Where a skill's text sits in the prompt").
- **C owns the seed.** A skill's `toolIds` become one
  `{ ids, source: 'skill' }` request to `seedToolCatalog`, ordered before
  Jev's capability picks and combined by union, under C's half-budget cap
  (chapter 7, "Tools ready"). This plan's PR 4 is C's PR 6.
- **The helper is shared.** C's per-item probabilities, composable
  questions, `choices`, batch cap, `tool-preload` component and one state per
  request are all in chapter 2; C's 0.7 threshold stays C's constant and
  Ondrej's question.
