# Skills — the directory, the artifact, the switches

Authoritative standard for the skills directory. `AGENTS.md` carries the
one-line invariant and points here; **this file is the rule**. The plan it
was built from is [docs/plans/2026-09-29-prepared-runs/skills.md](../plans/2026-09-29-prepared-runs/skills.md);
where the two differ, this file is what shipped.

A skill is a named way of doing a kind of work: a description a picker
reads, Markdown instructions the agent follows, text reference files it can
open, the tools it wants ready, and rules its work can be checked against.
**It runs nothing and grants nothing.** Nessie ships some (curated); people
add their own (custom). All of them live in **one directory per
organisation**, and on every agent's page a person sees the directory's
skills with one switch each — the Personal Assistant included.

A skill is guidance; a Workflow is the replayable procedure. A skill that
wants deterministic replay says "run the *Refund* workflow" and stops there.

## Built on deep.agent's closed artifacts

A skill's instructions are a deep.agent `SkillArtifact` (manifest version 2):
sealed at promotion, never fetched at runtime, reverified before a prompt
sees it. Nessie is the registry deep.agent's docs place in the product; the
seam is `packages/team-admin/src/skill-artifacts.ts` and nothing else calls
`@deep/agent`'s skill functions.

- **Promotion** — `buildSkillArtifact(instructions)` on create, import and
  every content edit: `promoteSkill({ source, classification: 'TENANT',
  references, fetcher, scanner })`. **Nessie declares every URL in the text
  a `citation`**, so it stays text and nothing is fetched or inlined; the
  fetcher refuses if ever called. The plan asked the author to declare each
  link and refuse an undeclared one; that made a `SKILL.md` from anywhere
  fail on its first link for a declaration that can only ever say
  "citation", so the product makes it. The scanner is structural — the
  16,000-byte cap, no control characters — with no generative review: a
  skill carries the trust of the person who may already edit the agent's
  instructions.
- **Storage** — `Skill.artifact` (JSONB, the sealed artifact) and
  `Skill.artifactHash` (its seal). `revision` is `+1` on every content change
  and is what a run pins.
- **At run preparation** — `materializeStoredSkill(artifact)` loads the
  artifact over an empty snapshot store and hands back the sealed
  `MaterializedSkillInstructions` deep.agent's `verifyMaterializedSkillInstructions`
  accepts. A tampered row, a legacy shape or a raw string is refused there.
  Rendering it as prompt block 3 is the run's business
  ([prompt-layout.md](../plans/2026-09-29-prepared-runs/prompt-layout.md)).

## The model

Tables `skills`, `skill_references` and `agent_skills`
(`api/prisma/migrations/20260929160000_skills`), cascading from the
organisation as `workflow_templates` does.

| Column | Rule |
| --- | --- |
| `kind` | `curated` (a blueprint in code, one row per organisation, keyed by `curatedSlug`, read-only) or `custom` |
| `slug` | unique per organisation; an archived row keeps its slug, and a blueprint's slug is reserved (`SKILL_SLUG_RESERVED`) |
| `name` ≤ 80, `description` ≤ 300 | what the picker and the model read |
| `instructions` ≤ 16,000 UTF-8 bytes | Markdown, the artifact's source |
| `toolIds` ≤ 12 | operation ids or `group:<category>`, in priority order — a **request, never a grant**; every id must be a builtin or a `TOOL_CATEGORIES` id in this build (`isKnownSkillToolId`) |
| `rules` ≤ 40 × 600 | one sentence each, what `rule_check` can check |
| `archivedAt` | an archive is a mark: the row and its switches stay so a run that pinned it still resolves; the directory and every Access tab hide it |

`skill_references` holds text files only (`.md`, `.txt`, `.csv`, `.json`,
`.yaml`; ≤ 64 KB each, ≤ 10, one name each) with their `bytes` and
`contentHash`. Content the agent opens on demand, never prompt text; adding
or removing one bumps no revision.

`agent_skills` carries `organization_id` beside `agent_id` and `skill_id`
with composite foreign keys to `agents(organization_id, id)` and
`skills(organization_id, id)` — the `agent_specialists` pattern — so an agent
can only ever be paired with a skill of its own directory. A row means on.

`SkillSchema` (`packages/schemas/src/skills.ts`) holds every bound; the
services in `@nessie/team-admin` (`skills.ts`, `skill-references.ts`,
`skill-import-export.ts`, `agent-skills.ts`, `skill-curated.ts`) are called
alike by the routes (`api/src/routes/skills.ts`), the worker's tools and the
Designer, and nothing writes these tables otherwise.

**Curated skills are code.** `packages/team-admin/src/skill-blueprints.ts`
lists them; `ensureCuratedSkills(prisma, organizationId)` runs at the top of
every directory read (`listSkills`, `getSkill`, `listAgentSkills`), compares
each blueprint's fingerprint with the organisation's row, and upserts by
`(organizationId, curatedSlug)` under the advisory lock shape
`ensureGlobalAgent` takes — so every install has them and a deploy's new or
changed blueprint appears on the next read, with no migration and no
announcement. A curated row whose slug a custom skill took first takes the
next free one (`<slug>-2`); its identity is `curatedSlug`. The blueprint test
(`packages/team-admin/test/skill-blueprints.test.ts`) refuses a blueprint
naming a tool this build does not have. The first blueprint is *Check
against the rules*, which teaches an agent when to reach for `rule_check`
([rule-checks.md](rule-checks.md)); its text and the blueprint are one thing.

## Authority

- **Reading the directory:** any member of the organisation.
- **Creating and importing:** anyone in the organisation.
- **Editing, adding files to, removing a custom skill:** its creator, and
  organisation owners and admins. No approval step. A curated skill is
  read-only for everyone ("Provided by Nessie"); export, edit, import makes an
  editable custom copy.
- **Switching a skill on or off for an agent:** whoever may edit that agent —
  `resolveAgentEditAuthority` ([agent-ownership.md](agent-ownership.md)). The
  **Personal Assistant's** switches take an organisation owner or admin —
  wider than its tool policy's owner-only routes, deliberately: a skill widens
  nothing, every tool call is authorized as before. Any other
  `systemManaged` agent's switches are read-only. A reader who may not switch
  sees the switches disabled with who may (`AgentSkillsView.switchAuthority`).
- Every check re-reads the live membership (`resolveSkillViewer`); a session
  claim never decides.

**Audit**, in the service's transaction (`writeAuditEntryInTransaction`), with
field names and counts and never text: `skill.created`, `skill.updated`
(`changed: [...]`, `revision`), `skill.archived`, `skill.imported`,
`agent.skills.updated` (`agentId`, `skillId`, `enabled`, `actor`). A switch
that changes nothing writes nothing. The route publishes the id-only
`agent.updated` after a switch, as every agent write does.

**Quietly.** No chat announcement anywhere: turning a skill on shows on the
agent page and in the audit trail, nothing else.

## Import and export: `SKILL.md`

A Markdown file with YAML frontmatter holding `name` and `description`, the
instructions as the body, and Nessie's fields under one `nessie:` key —
`title` (the display name), `tools`, `rules`, `references` — so a file from
anywhere imports with its two required fields and a file Nessie exports
reads correctly elsewhere. The parser and writer are one module,
`packages/schemas/src/skill-file.ts`, round-trip tested.

- `name` that is already a slug (`check-against-the-rules`) becomes the slug,
  and the display name is `nessie.title`, else the body's first `#` heading,
  else the slug humanised; a `name` that is prose becomes the display name
  and is slugified.
- **Import** takes pasted text, one file, or a folder (the files chosen
  together). It refuses a missing `name` or `description` **by field**; a
  taken slug is refused with the slug named (`SKILL_SLUG_TAKEN`) and the
  dialog asks for another, never renames in silence; `nessie.tools` entries
  this installation cannot name are dropped and listed in the result; every
  text file beside `SKILL.md` becomes a reference; scripts (by extension) and
  every other file are **not imported and are named in the result** with the
  reason. A create or an edit, by contrast, refuses an unknown tool id
  outright (`SKILL_UNKNOWN_TOOL`): the form only offers known ones.
- **Export** is `GET /api/skills/:id/export`, a zip of one folder named by
  the slug holding `SKILL.md` and each reference by name, curated skills
  included.

## Admin surfaces

- **Home: Admin › Skills, `/admin/skills`** — the Agents group of the admin
  menu (`admin-nav-items.tsx`, translated under
  `shell:adminNav.adminNavigation.items.skills`), registry rows in
  `admin-surfaces.ts`, lazy routes in `router.tsx`. One `ScreenHeader`, a
  `TabBar` on `?source=all|curated|custom`, a table (name and description,
  source, tools, on for) paged through the standard footer, header actions
  **New skill** (primary) and **Import**.
- **New: `/admin/skills/new`** — `SkillForm` (name, description, instructions
  as the same mono textarea an agent's instructions use, tools through the
  `TokenInput` over `/api/tools` plus every category as a group, rules one per
  line), Create in the header, landing on the skill's page. The identifier
  field appears only once a slug was refused.
- **Detail: `/admin/skills/:skillId`** — About, Instructions, Tools (chips),
  Rules, Reference files (download; add and remove for editors), Agents
  following this skill (rows linking to each agent's Access tab, with the
  visibility pill). Edit (primary, editors only) edits in place with Save and
  Cancel in the header; Export; Remove behind a confirm. A curated skill
  carries the "Provided by Nessie" notice and no Edit or Remove; a custom
  skill the reader may not edit says who may.
- **Doorway: the agent page › Access › Skills** — beside "Tools and apps",
  every agent's, one `DetailsSwitchRow` (`components/shared`, lifted from the
  channel Details) per directory skill; a reader who may not switch sees them
  disabled with who may; the empty directory links to New skill; a link
  opens the directory.

Every string is in the `skills` namespace of all seven locales; the sidebar
row in `shell`. The picker row ("Let Jev choose a skill for each turn"), the
`skills` capability, `skill_load` and the Designer's card belong to the runs
work and are not here yet.

## Tests

- `packages/schemas/src/__tests__/skills.test.ts` — the bounds, the
  `SKILL.md` round trip on the curated shape and on a file with only `name`
  and `description`, an unknown tool kept for the installation to sort out, a
  script beside `SKILL.md` named as not imported, refusals by field.
- `packages/team-admin/test/skills-db.test.ts` — promotion seals the
  artifact and a tampered one is refused at materialization; a curated
  blueprint lands once under eight racing callers and follows a change;
  editing is the creator's and the owners' and admins' with the revision
  bumping only on a change; a switch takes editing the agent and the
  Personal Assistant's an owner or admin, a member refused; an archive hides
  and keeps; import with its files and its skipped names, export back to the
  same; every audit row. `skill-blueprints.test.ts` pins every blueprint's
  tool ids to this build.
- `pnpm --filter @nessie/admin test:e2e:skills` — a pure fixture suite
  (`NESSIE_SKILLS_E2E_FIXTURE`, `admin/e2e/skills/`) over the real list, New
  skill, a skill's page and the real Access tab: the empty and the full
  directory on each strip, a create and the one POST it sends, an import
  with a script beside `SKILL.md` and the result naming it, a creator's edit
  and remove with their PUT and DELETE, a curated page read-only with
  Export, a member reading someone else's custom skill, a team-owned agent's
  switches pressed on and off with their PUTs, the Personal Assistant's for
  an admin and disabled for a member, and a person-owned agent read by
  someone else — at 1280 and 390 px, screenshots under
  `admin/e2e/screenshots/skills/`.
