# Skills

A skill is a named way of doing a kind of work: a description the picker
reads, Markdown instructions the agent follows, text reference files it can
open, the tools it wants ready, and rules it can be checked against. It runs
nothing and grants nothing. Nessie ships some (curated); people add their own
(custom). All of them live in one directory per organisation, and on each
agent's page a person sees the directory's skills with an on/off switch per
skill — the Personal Assistant included.

A skill is guidance; a Workflow is the replayable procedure
(`WorkflowTemplate`, `schema.prisma:5270-5421`). A skill that wants
deterministic replay says "run the *Refund* workflow" and stops there. That is
the reading of the retired learn-by-demonstration ban
(`docs/done/2026-08-31-learn-by-demonstration.md:69-71`, `:105`), which was
written against a replayable artifact, and it is what keeps one automation
artifact beside Playbooks.

## Built on deep.agent's closed artifacts

A skill's instructions are a deep.agent `SkillArtifact`: sealed at promotion,
never fetched at runtime, reverified before the prompt sees it
(`packages/agent/src/skill-artifact.ts`; `materialized-skill.ts:106-160`).
Nessie is the registry, as deep.agent's docs place it
(`deep.agent/docs/self-improving.md` → "Where the contract is enforced"):

- **Promotion** on create, import and every content edit: `promoteSkill({
  source: instructions, classification: 'TENANT', references, fetcher,
  scanner })`. **Built:** Nessie itself declares every URL in the text a
  `citation`, so nothing is fetched or inlined and a `SKILL.md` from anywhere
  keeps its links — the plan's author-side declaration could only ever say
  "citation", and refusing an undeclared link failed every imported file on
  its first URL. `scanner` is structural: the 16,000-byte cap, no control
  characters. No generative review: a skill carries the same trust as the
  agent instructions the same person may already edit.
- **Storage:** `Skill.artifact` (JSONB, the sealed v2 artifact) and
  `Skill.artifactHash`; reference files in `skill_references` (`skillId`,
  `name`, `mimeType`, `bytes`, `contentHash`, `body` ≤ 64 KB, text MIME
  only) — content the agent opens on demand, not prompt text.
- **At run preparation:** `loadSkillArtifact` + `materializeSkillArtifact`
  over an empty snapshot store (no instruction references) yields the sealed
  `MaterializedSkillInstructions`; deep.agent's `skillInstructionsSection`
  renders the `<skill_instructions>` text that becomes prompt block 3
  ([prompt-layout.md](prompt-layout.md)). A raw string is refused by
  `verifyMaterializedSkillInstructions`; there is no other way in.

## The model

```ts
type Skill = {
  id; organizationId                      // the directory is the organisation's
  kind: 'curated' | 'custom'; curatedSlug?  // unique per organisation for curated
  slug; name (≤ 80); description (≤ 300)   // what the picker and the model read
  instructions                             // Markdown, ≤ 16,000 UTF-8 bytes; the artifact's source
  artifact; artifactHash                   // the sealed deep.agent artifact
  toolIds: string[]                        // operation or `group:<id>` ids, priority order; a request, never a grant; ≤ 12
  rules: string[]                          // one sentence each, ≤ 600 characters, ≤ 40; what `rule_check` can check
  revision                                 // +1 on every content change; what a run pins
  createdByActorType; createdByActorId; archivedAt?
}
type AgentSkill = { organizationId; agentId; skillId; enabledByActorType; enabledByActorId; enabledAt }
// a row means on; both foreign keys carry the organisation (the `AgentSpecialist` pattern)
```

Tables `skills`, `skill_references`, `agent_skills` in one migration;
`@@unique([organizationId, slug])`, `@@unique([organizationId, curatedSlug])`;
cascade from `Organization` as `WorkflowTemplate` does (`schema.prisma:5290`).
`SkillSchema` in `packages/schemas` validates the JSON fields. The services
live in `@nessie/team-admin` `skills.ts` (list, create, update, archive,
import, export, `setAgentSkill`, `ensureCuratedSkill`), called alike by the
routes, the worker's tools and the Designer.

**"Global" means the organisation.** `Skill.organizationId` is the local
organisation bound to the UOA organisation by `externalOrgId`; the row is
extension data Nessie owns (`docs/standards/team-model.md:566-567`). Custom
skills never cross organisations. Curated skills are blueprints in code, one
row per organisation, the global-agent pattern
(`docs/standards/global-agents.md:15-25`; `packages/team-admin/src/skill-blueprints.ts`,
`ensureCuratedSkill` upserting by `(organizationId, curatedSlug)` under the
same lock shape `ensureGlobalAgent` takes, run by `ensureCuratedSkills` at
the top of every directory read — one read when nothing changed), so every
install has them and a deploy's new skill appears without a migration. A curated row is read-only
("Provided by Nessie"); export, edit, import makes an editable custom copy.
Hiding a curated skill per organisation, team-level defaults and a picker
lock are not in v1.

## Authority

- **Reading the directory:** any member of the organisation.
- **Creating, editing, importing, archiving custom skills:** **anyone in the
  organisation** may create and import; the creator, organisation owners and
  organisation admins may edit or archive. No approval step.
- **Switching a skill on or off for an agent:** whoever may edit that agent —
  `assertAgentFieldAuthority` (`docs/standards/agent-ownership.md:63-77`).
  The Personal Assistant's switches and picker are editable by organisation
  owners and admins — deliberately wider than its tool-policy routes, which
  are owner-only in code, because a skill widens nothing — and by the
  assistant itself (below); other `systemManaged` agents' are read-only.
- **Audit**, in the service's transaction (`packages/db/src/audit-chain.ts:126`),
  paired with the `agent.updated` realtime push: `skill.created`,
  `skill.updated` (changed field names, never text), `skill.archived`,
  `skill.imported`, `agent.skills.updated { agentId, skillId, enabled,
  actor }`, `agent.skill_picker.updated` (below). Vocabulary at
  `packages/schemas/src/governance.ts:233-243`.

## Import and export: `SKILL.md`

A Markdown file with YAML frontmatter holding `name` and `description`, the
instructions as the body, and Nessie's fields under one `nessie:` key
(`title`, the display name, beside `tools`, `rules` and `references`) so a
file from anywhere imports with its two required fields and a file Nessie
exports reads correctly elsewhere:

```markdown
---
name: check-against-the-rules
description: Check a draft, document, ticket result or diff against written rules before finishing it.
nessie:
  tools: [rule_check, kb_page_read]
  rules:
    - Never mark work finished while a rule check reports a broken rule you did not fix or explain.
  references: [house-style.md]
---
# Check against the rules
…
```

- **Import** takes pasted text, one file, or a folder upload (a `SKILL.md`
  with files beside it). It refuses a missing `name` or `description`; makes
  `slug` unique by asking, never silently; drops `nessie.tools` entries that
  are not operation ids in this installation with a notice; imports every
  **text** file beside `SKILL.md` (`.md`, `.txt`, `.csv`, `.json`, `.yaml`,
  ≤ 64 KB each, ≤ 10) as references; and **does not import scripts or any
  other file**, saying so in the import result by name. Every URL in the
  body must be declared or the import fails with the URL named.
- **Export** writes the file and its references as a folder, curated skills
  included.
- **Publishing a document-held procedure** into the directory is a copy: the
  Documents page's Markdown becomes the skill's instructions through the same
  promotion, with the page named as a `citation` reference; the copy does
  not follow the page.
- The parser and writer are one module in `packages/schemas`
  (`skill-file.ts`), round-trip tested.

## How a skill enters a run

- **Picked at preparation** ([run-preparation.md](run-preparation.md)): the
  materialized text rides as block 3 with provenance `skill_instructions`,
  the skill's `toolIds` become the `skill` preload request, and the pick is
  pinned in the preparation record with its revision. It never changes within
  a run; a resume re-reads the pin.
- **Loaded by the model** through the `skills` capability — a `TOOL_CATEGORIES`
  entry whose guide lists the agent's switched-on skills as
  `{ id: 'skill:<slug>', summary: name, guide: description }`, built from the
  `AgentSkill` rows in `worker/src/run/tool-catalog-adapter.ts` and paged by
  `open` like every guide. One builtin, `skill_load({ skillId, reference? })`,
  `safe: true`: without `reference` it returns the skill's instructions as its
  result and calls `ToolCatalog.load` with the skill's ids under the usual
  budget refusal; with `reference` it returns that reference file. A skill
  not switched on for this agent is refused. The model may load up to
  `SKILLS_PER_RUN_MAX` (3) skills in one run; Jev picks at most one.
- **Descriptions never enter the anchor.** They live in the capability's
  guide, read only when the model opens it. An agent with no skill on has no
  `skills` capability and pays nothing.

## The picker

`Agent.skillPickerEnabled Boolean @default(false)`. With it on, preparation's
one Jev request carries `pickQuestion` over the agent's switched-on skills:

> Which of these skills, if any, should the agent follow for this turn?
> Choose a skill only when the request is the kind of work it describes.

with `none: 'None of them: the request is not the kind of work any of these
skills describes.'` and **`minimum: 0.7`** — the preload threshold, for the
same reason: a wrong pick costs a few thousand tokens of instructions the
model can ignore, a wrong `none` costs nothing the model cannot recover
through the capability. A `sure` skill is loaded; `sure none`, `unsure` and
`unavailable` leave the run to the model. More than forty skills go through
`rank` in batches and the top one through `pickOne`. In a one-on-one room
the question is folded and pinned on the message.

**A person flips it** on the agent page › Access tab › Skills section, first
row: "Let Jev choose a skill for each turn", a `Switch` with a state line
from the last audit row ("On since 29 Sep — turned on by the agent itself").
Authority is `assertAgentFieldAuthority`, as any agent field.

**The agent flips it for itself** through `skill_picker_set({ enabled,
reason })`, the same service the switch calls, as one of two things:

1. **As the person who asked**, when the run has a live requester
   (`agent-loop.ts:191`): the write is that person's and passes or fails
   `assertAgentFieldAuthority` as their own press would.
2. **As the agent, for itself**, when there is no live requester or the
   requester may not edit the agent and the agent judges the picker would
   help: a self-preference on its own row, this one field only.

It is not a protected key: protected keys widen what an agent may do
(`agent-tool-policy-core.ts:83-115`; `agent-ownership.md:79-107`), and the
picker widens nothing — a pick can load only a skill a person already
switched on, and every tool call is authorized as before. Structural limits:
only `skillPickerEnabled`, only the calling agent's row, only with two or
more skills on, at most once per run, `reason` ≤ 200 characters stored as the
agent's words and read by nobody. The audit row
`agent.skill_picker.updated { agentId, enabled, actorKind: 'person' | 'agent'
| 'designer', actorId, cause: 'asked' | 'own_judgement' | 'proposal', reason?,
runId? }` is written in the service's transaction.

**Quietly.** No push alert and no chat announcement: the change shows on the
agent page's state line and in its Activity tab. An agent that was asked to
turn the picker on confirms it as part of doing what it was asked, as it
would any request; an agent that turned it on by its own judgement says
nothing about it in chat.

## Admin surfaces

- **Home: Admin › Skills, `/admin/skills`** — a row in the Agents group of
  the admin menu (`admin/src/layouts/admin-shell/admin-nav-items.tsx:61-72`),
  a registry row in `admin/src/navigation/admin-surfaces.ts`, the route in
  `admin/src/router.tsx`. One `ScreenHeader`, a `TabBar` on
  `?source=curated|custom|all`, an admin table paged through the standard
  footer, header actions "New skill" (primary) and "Import" (secondary).
  Columns: name, description, kind, tools, on for (agent count).
- **Detail: `/admin/skills/:skillId`** — About; Instructions (edited in the
  same mono textarea an agent's instructions use, read-only for curated);
  References (the files, with upload and remove); Tools (chips); Rules
  (edited one per line); **Agents following this skill** as
  `AgentVisibilityPill` rows linking to their pages; Export and Remove (an
  archive on the server).
- **Doorway: the agent page › Access tab › Skills** — beside "Tools and apps"
  (`AgentAccessTab.tsx:116-145`): the picker row, then one row per directory
  skill with a `Switch` (`DetailsSwitchRow`, lifted to `components/shared`
  now that it has two call sites). Rows a reader may not switch are drawn
  disabled with who may. The Personal Assistant's page has the same section.
- **Doorway: the run** — the `prepared` line names the skill and links to it.
- **Doorway: the Designer's card** — skills as chips in the proposal fold;
  Accept switches them on through `setAgentSkill` with the requester's
  authority. Proposing a *new* custom skill is a later card.
- Every string in the seven locales (`scripts/lint-translations.mjs:5`);
  `test:e2e:sidebar-menus` before and after the new row.

## Tests

- `packages/schemas`: `SkillSchema` bounds; `skill-file.ts` round-trip on the
  curated blueprint and on a file with only `name` and `description`; an
  unknown tool imports with the notice; a script beside `SKILL.md` is listed
  as not imported; an undeclared URL refuses.
- `packages/team-admin`: promotion seals the artifact and a tampered
  `artifact` is refused at materialization; `ensureCuratedSkill` idempotent
  and concurrent; `setAgentSkill` refuses a reader who may not edit the agent;
  the Personal Assistant's switch by an admin allowed, by a member refused;
  archive hides and keeps; audit rows in the transaction.
- Worker: preparation loads the pinned skill's text as block 3 with
  provenance `skill_instructions`; the anchor's cache key is unchanged with
  and without a skill; `skill_load` refuses a skill not switched on and a
  fourth skill; a reference read; `skill_picker_set` as the asker (allowed,
  refused), as the agent (two skills on, one → refused, once per run), the
  audit row's fields; nothing posted to the conversation.
- Admin fixture suite `test:e2e:skills` (`NESSIE_SKILLS_E2E_FIXTURE`, the
  `test:e2e:deepcrm-tools` pattern, the real pages under a memory router):
  the list on every strip, a create and its POST, a curated and a custom
  detail, an edit and a remove, the Access-tab section with a switch pressed
  on and off, a disabled switch with who may, the import dialog with a
  skipped script, at 1280 and 390 px. The picker row lands with N9.
- Mock-LLM: no Jev, so the picker is skipped and the scripted model loads a
  skill through the capability; one scenario asserts the tool call and the
  loaded text.
