# Skills directory, on-demand loading, and session-start corrections

Authoritative standard for Nessie's agent skills directory, Jev turn-level skill
selection, `skill_load`, and flexible developer-correction memory. `AGENTS.md`
carries the one-line summary and points here; **this file is the rule.**

## Core design principles

1. **Zero prompt-anchor bloat.** Enabling skills for an agent never appends
   skill descriptions or skill bodies to the cached prompt anchor
   (`buildModelPrompt(...)[0]`). Skill descriptions appear only inside the
   existing `tool_catalog` guide (the `skills` category) when the agent has at
   least one enabled skill; if an agent has zero enabled skills, zero skill
   tokens enter the prompt.
2. **Flexible, model-judged selection — never keyword matching.** Skills are
   discovered either by the agent calling `skill_load` on demand, or by the
   optional per-agent Jev skill picker (`Agent.skillPickerEnabled`) running
   `jev.evaluate` with an explicit `none` option and a `0.7` confidence floor.
   No regexes, keyword lists, or language heuristics decide which skill applies.
   When Jev selects a skill, its verified instructions are injected after the
   cache anchor so `buildPromptCacheKey` remains byte-identical across turns.
3. **Closed, tamper-evident artifacts.** Every skill body is sealed via
   `sealClosedSkillArtifact` (`@nessie/team-admin`) into the `@deep/agent` v2
   closed-artifact format with a SHA-256 `artifactHash`. External URLs inside
   skill bodies are refused at creation/import/update, and worker loading
   verifies both the stored hash and `@deep/agent`'s `loadSkillArtifact` before
   any instruction enters a run. Executable scripts in imported skill folders
   are skipped and reported by name; text/markdown references are stored in
   `skill_references` and loaded only when requested by name.
4. **Minimal deterministic rules; persistent memory for developer corrections.**
   Corrections are stored in the existing memory substrate (`thoughts` +
   `thought_reasonings` with `reasoning_type = 'correction'`), scoped strictly
   to `project` or `organization` and never tainted by private DM disclosure
   sources (`thought_disclosure_sources`). At the start of every session —
   including `ticket.work` runs (where general thread/DM recall is skipped) and
   `coding_session_start` on paired executors — the worker retrieves up to 5
   compact active/regressed corrections (capped at 1,200 characters), logs
   `thought_recalls` (`was_injected = true`), and injects them into the kickoff.
   `correction_verify` records whether a correction was `kept` (promoting to
   `verified` after 3 clean checks) or `recurred` (marking `regressed`, bumping
   importance, and prioritizing it on the next session start).

## Owning home and doorways (Rule zero)

- **Owning home:** `/admin/skills` (All / Curated / Custom tabs via `TabBar`,
  create custom skill, import `SKILL.md`) and `/admin/skills/:skillId`
  (instructions, references, enabled agents, `SKILL.md` export, edit/archive for
  custom skills).
- **In-context doorway:** Agent › Access › Skills (`AgentSkillsSection.tsx` in
  `AgentAccessTab.tsx`) with per-skill enable switches and the optional Jev
  skill picker switch.
- **Built-in tools (`skills` category):**
  - `skill_load` (`safe: true`): loads an enabled skill's verified instructions
    (max 3 per run), optional named references, and preloads declared `toolIds`
    into the run's `ToolCatalog`.
  - `skill_picker_set`: toggles the agent's Jev skill picker (at most once per
    run; requires ≥ 2 enabled skills for self-toggling).
  - `correction_record`: saves or deduplicates a developer correction in
    project/org memory.
  - `correction_list` (`safe: true`): lists active/regressed corrections for the
    current project/org.
  - `correction_verify`: marks a correction `kept` or `recurred` during review
    or retro.

## Curated engineering skills

Ten curated read-only skills are idempotently seeded per organisation via
`ensureCuratedSkillsForOrganization` (`packages/team-admin/src/skill-blueprints.ts`):
`cto-onboarding` (with `capabilities.md`), `grill-with-docs`, `to-spec`,
`to-tickets`, `implement` (with `tdd.md` and `pr.md`), `diagnosing-bugs`,
`code-review`, `retro`, `codebase-design`, and `writing-for-agents`.

`cto-onboarding` writes the team's `< 1 page` `How we build` playbook into
**Project Documents** using `kb_draft_write` + `kb_publish_request` (never
`kb_document_compose`, which stamps private-DM disclosure lineage onto `.md`
versions, and never editing `AGENTS.md`, which would trigger standing-policy
suspension).

## Verification invariants

- `buildPromptCacheKey` on `buildModelPrompt(...)[0]` must remain identical
  whether an agent has 0 skills, 10 enabled skills, or a Jev-picked skill.
- Jev skill selection tests must include non-English (e.g. Czech), slang, and
  misspelled inputs, plus an unrelated turn returning `none`.
- Private-DM memories (`thought_disclosure_sources`) must never leak into
  `listActiveCorrections` or `coding_session_start`.
