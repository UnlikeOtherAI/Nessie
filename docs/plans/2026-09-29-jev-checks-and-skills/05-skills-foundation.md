# Skills: one directory, switched on per agent

A skill is a named way of doing a kind of work: a short description the
picker reads, Markdown instructions the agent follows, optional reference
pages, the tools it wants ready, and rules it can be checked against. It runs
nothing and grants nothing. Nessie ships some (curated); people add their own
(custom). All of them live in one directory, and on each agent's page a person
sees the directory's skills with an on/off switch per skill.

This chapter is the data model, the authority, the admin surfaces and the
import/export format. How a skill enters a run — the picker and the model's
own choice — is chapter 7.

## What a skill is

```ts
type Skill = {
  id: string
  organizationId: string                // the directory is the organisation's
  kind: 'curated' | 'custom'
  curatedSlug?: string                  // set only for kind: curated; unique per organisation
  slug: string                          // unique per organisation; the SKILL.md `name`
  name: string                          // ≤ 80 characters
  description: string                   // ≤ 300 characters; what the picker and the model read
  instructions: string                  // Markdown, ≤ 16,000 UTF-8 bytes
  referencePageIds: string[]            // Documents pages the skill points at; ≤ 10
  toolIds: string[]                     // operation or `group:<id>` ids to have ready, in priority order; a request, never a grant; ≤ 12
  rules: string[]                       // one sentence each, ≤ 600 characters, ≤ 40; what `rule_check` can check
  revision: number                      // bumped on every content change; what a run pins
  createdByActorType: string; createdByActorId: string
  archivedAt?: Date
}

type AgentSkill = {                     // the switch: a row means on, no row means off
  agentId: string; skillId: string
  enabledByActorType: string; enabledByActorId: string; enabledAt: Date
}
```

Bounds come from what already exists: a channel policy is capped at 16,000
bytes so it leaves room beside a conversation in a Jev request
(`docs/standards/channel-decision-policy.md:78-83`), and a skill's
instructions ride in the prompt beside everything else, so the same cap;
agent C's preloading takes at most twelve operations before the first model
call, cut in priority order (`docs/plans/2026-09-29-tool-preloading.md` §8),
so twelve tools, ordered; a rule is a `rule_check` question, so its
600-character bound (chapter 3).

**What a skill is not.** It has no steps, no trigger, no schedule, no install,
no step outputs and no run of its own — every one of those is a Workflow's
(`WorkflowTemplate`, `WorkflowInstallation`, `WorkflowRun`,
`api/prisma/schema.prisma:5270-5421`). It holds no credential and no grant:
`toolIds` are handed to the run's tool seeding (chapter 7), and every call
still passes the same authorization it would without the skill
(`worker/src/run/execute/catalog-dispatch.ts:37-42`). An agent that lacks a
skill's tool in its policy follows the instructions and cannot call the tool.

### Where it stands beside the ban

The retired learn-by-demonstration plan said never to build a separate
skills artifact, because the artifact it meant was a *replayable procedure*,
which the workflow engine already is, and a second automation artifact beside
Playbooks would drift (`docs/done/2026-08-31-learn-by-demonstration.md:69-71,
105, 426`). That reasoning still holds and this plan keeps it: nothing here
replays, and a skill that wants deterministic replay says "run the *Refund*
workflow" in its instructions and stops there. What this plan adds is the
other half the outcome-led plan named — "a **skill** describes a reusable way
to get a result" (`docs/plans/2026-09-28-outcome-led-agent-cooperation.md:605-607`)
— as guidance an agent reads, in one directory with one surface, so Rule zero
§4 is kept rather than broken. `docs/skills.md`'s marketplace, community
catalog, security pipeline and six-stage lifecycle are not this plan
(chapter 1); they move to `docs/done/` with a banner when PR 3 lands, and
`docs/standards/skills.md` becomes the rule. **Decision for Ondrej** (chapter
9): confirm this reading of the ban.

### Beside an agent's own procedures

An agent can already keep procedures in its own Documents — "Procedure
Markdown is the canonical editable guidance", found by the agent through
`kb_search` and `kb_page_read` and edited in its Documents tab
(`docs/plans/2026-09-08-agent-documents-and-learning.md:368-390`;
`docs/standards/agent-documents.md:80-85`). Those stay exactly as they are.
The two differ in who holds them and how they are chosen:

| | A procedure in the agent's Documents | A skill in the directory |
| --- | --- | --- |
| Belongs to | one agent | the organisation; any agent may have it on |
| Written by | the agent, or a person editing its documents | a person in Admin › Skills, an import, or Nessie |
| Found by | the agent's own search over its documents | the picker, or the model through the `skills` capability |
| Carries | Markdown | Markdown, a description, tools to have ready, rules, references |
| Checked by `rule_check` | as a rules page, by id | by `skillId` |

A skill may point at a procedure page through `referencePageIds`, which the
agent reads through `kb_page_read`'s gates — so a directory skill can be
"follow *Procedures/Handle a refund* in your documents" plus a description
and the tools to have ready. Whether a person or an agent may **publish** a
document-held procedure into the directory — as a copy that then drifts from
the page, or as a link plus a short description — and who approves it, is an
**open question for Ondrej** (chapter 8). Nothing in this plan's PRs does it.

### "Global" means the organisation

The directory is per organisation: `Skill.organizationId` is the local
organisation bound to the UOA organisation by `externalOrgId`, and the row is
extension data Nessie owns (`AGENTS.md:276-289`; `docs/standards/team-model.md:566-567`).
Curated skills are the same in every organisation and every install because
they are code. Custom skills are their organisation's and never cross it —
the "no sharing across orgs" every earlier document kept
(`learn-by-demonstration.md:426`; `outcome-cooperation.md:130`), because a
cross-organisation trust model is the one thing `docs/skills.md` itself
listed as undesigned (:854-865). A team-scoped custom skill (`teamId`, shown
only to that team's agents' pages) is optional and later; team-level
defaults are optional and later; the per-agent switch is the core. **Flagged
for Ondrej**: organisation-wide, not cross-install, is the proposal.

## Curated skills

A curated skill is a blueprint in code, one row per organisation — the
global-agent pattern (`docs/standards/global-agents.md:15-25`;
`packages/team-admin/src/global-agent-blueprints.ts:24-72, 308-314`;
`global-agent-bootstrap.ts:82-142`). `packages/team-admin/src/skill-blueprints.ts`
exports `SKILL_BLUEPRINTS`, each the fields of `Skill` above minus the ids
plus a `curatedSlug` and a code `revision`. `ensureCuratedSkill(prisma,
organizationId, slug)` upserts the organisation's row from the blueprint,
keyed by the unique `(organizationId, curatedSlug)`, under the same advisory
lock shape `ensureGlobalAgent` takes; the directory listing calls it for
every blueprint so a new deploy's skill appears without a migration, the way
builtin registry rows are upserted per organisation
(`worker/src/run/execute/tool-registry.ts:12-60`). A curated row is read-only
in the admin ("Provided by Nessie", as a global agent's page says,
`global-agents.md:53-62`); a blueprint change is a code change and a
`revision` bump, and runs that pinned the old revision are unaffected
(chapter 7, "Pinning"). The first curated skill is chapter 6.

No organisation-level on/off for a curated skill in this plan: it is in the
directory, and each agent's switch decides. Hiding one from an organisation's
directory is a possible later control; **flagged** in chapter 8.

## Custom skills

A custom skill is a row a person wrote or imported. Its `instructions` are
edited in the admin; its `referencePageIds` are chosen with the documents
Finder; its `toolIds` are chosen from the same tool list the agent page's
Access tab shows; its `rules` are a token list. Every content edit bumps
`revision`. Archiving keeps the row (a run that pinned it can still be read)
and hides it from the directory and every agent's switches; a switched-on
archived skill is shown greyed as "archived" until a person switches it off.

## Authority

- **Reading the directory:** any member of the organisation. Skills grant
  nothing and are the organisation's shared how-to; hiding them from a member
  who can see the agents they are on would be the entitlement-by-accident
  Rule zero §2 names (`AGENTS.md:19-25`).
- **Creating, editing, importing and archiving custom skills:** organisation
  owner or admin, through `resolveOrganizationAdministrationAccess` like every
  admin-authored setting (`docs/standards/scoped-settings.md:84-87, 95-106`).
  The AI-models precedent draws the same line: the catalogue is the owner's,
  narrowing is owner-or-admin (`admin/src/pages/admin/ModelsPage.tsx:22-24`).
  Whether any member may add a custom skill is an **open decision** (chapter
  9); the plan starts strict because a skill reaches every agent it is
  switched on for.
- **Switching a skill on or off for an agent:** whoever may edit that agent —
  `assertAgentFieldAuthority` (`docs/standards/agent-ownership.md:63-77`): a
  private agent's live owner; a person-owned agent's owner plus organisation
  owners and admins; a team-owned agent's entitled people plus the same. A
  system-managed agent's switches are read-only (`SYSTEM_AGENT_IMMUTABLE`);
  a global blueprint may name curated skills it always follows, in code.
- **Team-level defaults** would be a `ScopedSetting` (`scoped-settings.md:7-16`)
  and are not in this plan.

## Storage and data model

Two tables, `skills` and `agent_skills`, in one migration:

- `skills`: the `Skill` fields; `@@unique([organizationId, slug])`,
  `@@unique([organizationId, curatedSlug])`, `@@index([organizationId,
  archivedAt, name])`; `onDelete: Cascade` from `Organization`, as
  `TemporaryContextSession` and `WorkflowTemplate` have
  (`schema.prisma:5985, 5290`). `referencePageIds`, `toolIds` and `rules` are
  JSON arrays validated by a `SkillSchema` in `packages/schemas`, the way
  `ChannelDecisionPolicySchema` validates `Channel.decisionPolicy`
  (`channel-decision-policy.md:8-9`).
- `agent_skills`: `@@id([agentId, skillId])`, `onDelete: Cascade` from both.
- A run's pin, `run_skill_snapshots`, is chapter 7's.

The services live in `@nessie/team-admin` (`skills.ts`: list, create, update,
archive, import, export, `setAgentSkill`, `ensureCuratedSkill`), called
alike by the routes, the worker's tools and the Designer, the one-function
rule of `docs/standards/personal-assistant-tools.md` and
`docs/standards/ticket-activity.md`. Routes: `GET/POST /api/skills`,
`GET/PATCH/DELETE /api/skills/:skillId`, `POST /api/skills/import`,
`GET /api/skills/:skillId/export`, `PUT /api/agents/:agentId/skills/:skillId`
(body `{ enabled }`), `GET /api/agents/:agentId/skills`.

### Audit

An ordinary agent edit writes no audit row today — `PUT /api/agents/:id`
emits only `agent.owner_changed` (`api/src/routes/agents.ts:570-585`) — so
the switches get their own, on the precedents that already audit one
sub-object of an agent (`agent.tool_policy.batch_set`,
`api/src/routes/mcp/tools.ts:321-328`; `agent.tool_access.updated`,
`worker/src/run/pa-tools/agent-access.ts:133-144`; `agent.specialist_configured`,
`packages/team-admin/src/agent-specialists.ts:72-76`), each paired with the
`agent.updated` realtime push:

- `skill.created`, `skill.updated` (changed field names only, never the
  text), `skill.archived`, `skill.imported` — with `skillId`, `kind`.
- `agent.skills.updated` — `agentId`, `skillId`, `enabled`, the actor.
- `agent.skill_picker.updated` — chapter 7.

Entries are written in the service's transaction (`writeAuditEntryInTransaction`,
`packages/db/src/audit-chain.ts:126`) and added to the vocabulary at
`packages/schemas/src/governance.ts:233-243`.

## Import and export: `SKILL.md`

The standard skill file is a Markdown document with YAML frontmatter holding
`name` and `description`, and the instructions as the body. Nessie's extra
fields sit under one `nessie:` key so a file from anywhere else imports with
its two required fields and nothing lost, and a file Nessie exports reads
correctly elsewhere with the `nessie:` block ignored:

```markdown
---
name: check-against-the-rules
description: Check a draft, document, ticket result, diff or email draft against written rules before finishing it.
nessie:
  tools: [rule_check, kb_page_read]
  rules:
    - Never mark work finished while a rule check reports a broken rule you did not fix or explain.
  references:
    - title: House style
      page: 7c1d…        # a Documents page id, resolved on import when it exists here
---

# Check against the rules
…instructions…
```

- **Import** takes pasted text or an uploaded file, parses the frontmatter,
  refuses a missing `name` or `description`, and creates a custom skill with
  `slug` from `name` (made unique on collision by asking, never silently).
  `nessie.tools` entries that are not operation ids in this installation are
  dropped with a notice listing them; `references` that name a page the
  importer cannot read are dropped the same way. Bundled resource files
  beside a `SKILL.md` are **not** imported in this plan — the person links a
  Documents page instead; **flagged** in chapter 8 as a later step.
- **Export** writes the file above from any skill, curated ones included
  (that is how a curated skill becomes an editable custom copy: export, edit,
  import).
- The parser and writer are one module in `packages/schemas`
  (`skill-file.ts`), round-trip tested.

## Admin surfaces

Rule zero: the home is one page, the doorway is on the screen where the
question arises (`AGENTS.md:12-18`).

- **Home: Admin › Skills, `/admin/skills`.** A row in the Agents group of the
  admin menu between Apps and Computers (`admin/src/layouts/admin-shell/admin-nav-items.tsx:61-72`,
  with its `ADMIN_NAV_ITEM_TRANSLATION_KEYS` entry at :201-224 and the
  `shell.json` label), a registry row in `admin/src/navigation/admin-surfaces.ts`
  (the registry is total, `docs/navigation/stacks-and-layout.md:47-56`), the
  route in `admin/src/router.tsx` beside `/admin/apps` (:333-335) and its
  lazy import. The page is a worked-in white surface (`design-system.md:374-409`),
  one `ScreenHeader` with one `h1`, a `TabBar` on `?source=curated|custom|all`
  (`page-types-and-motion.md:34-59`), an admin table with
  `expandable={false}` (`design-system.md:169-174`) paged through the
  standard footer, and header actions "New skill" (primary) and "Import
  SKILL.md" (secondary; exactly one primary, `design-system.md:175-230`).
  Columns: name, description, kind, tools (count), on for (agent count).
  Run `test:e2e:sidebar-menus` before and after, because the comparison
  fails when a menu's rows change (`CLAUDE.md`, "Sidebar menus").
- **Detail: `/admin/skills/:skillId`**, depth 2 under the list. Sections
  (`Section` = `SectionLabel` plus body, no frame, `admin/src/components/shared/PageBody.tsx:55-85`):
  About (name, description, kind, revision); Instructions (a Markdown editor
  for custom, read-only for curated with "Provided by Nessie"); References
  (the Finder picker); Tools (the same list the Access tab draws, as chips);
  Rules (a token list); **Agents following this skill** — every agent with
  the switch on, as `AgentVisibilityPill` rows (`design-system.md:300-310`)
  linking to their pages, which is the doorway back; Export and Archive in
  the header's secondary actions.
- **Doorway: the agent page › Access tab › Skills.** A new `Section` beside
  "Tools and apps" (`admin/src/components/features/agents/page/AgentAccessTab.tsx:116-145`),
  one row per directory skill: name, description, and a `Switch`
  (`admin/src/components/primitives/Switch.tsx`; the row is the
  `DetailsSwitchRow` shape, `admin/src/components/features/channels/details/DetailsSwitchRow.tsx`,
  lifted to `components/shared` since it now has two call sites — Rule zero
  §4). Rows a reader may not switch are drawn disabled with who may
  (`design-system.md`, the disabled-control rule the channel agent-control
  suite pins). The section's first row is the skill picker (chapter 7). A
  "Manage skills…" link opens the home. On a phone the section stacks like
  its neighbours.
- **Doorway: the run.** The thought process's first line "Following skill:
  *X*" links to the skill's page (chapter 7).
- **Doorway: the Designer's card.** Skills appear as chips in the proposal
  card's `details` fold beside tools and apps
  (`docs/plans/2026-09-16-agent-designer-grants-and-proposal-card.md:55-85`),
  and Accept switches them on through `setAgentSkill` with the requester's
  authority, the way accepted tool grants are applied.
- **Not in this plan:** the Team page's Overrides rows (no team level yet),
  the Personal Assistant's own switches (it is an editable protected-tool
  target with a managed configuration, `personal-assistant-tools.md:480-482`;
  giving it skills is a decision of its own).

### Proposed by the Agent Designer

Two things, both later than PR 3: (1) proposing that an agent follow existing
directory skills, in the card fold above — small, because acceptance is the
existing card press and `setAgentSkill` under the requester's authority
(`docs/standards/agent-design-proposals.md:74-105`: no new proposal table);
(2) proposing a **new custom skill** — a card whose Accept creates the row
with `createdBy: designer` and the accepting person recorded in the audit
entry, allowed only when the accepting person may create skills. The Designer
acts only with the live requesting member's authority (`CLAUDE.md`,
"Conversational Agent Designer access"), so a member who may not create
skills sees the card's Accept refused with the route's sentence.

## Translations

Every user-visible string in the seven locales
(`scripts/lint-translations.mjs:5`), with counted strings carrying the
plural keys (`docs/standards/localization.md:102-103, 151-153`); a new
`skills` namespace registered in `admin/src/i18n/namespaces.ts` and each
locale's `catalog.ts`.

## Tests (PR 3)

- `packages/schemas`: `SkillSchema` bounds; `skill-file.ts` round-trip on
  the curated blueprint and on a file with only `name` and `description`;
  a file with an unknown tool imports with the notice.
- `packages/team-admin`: `ensureCuratedSkill` idempotent and concurrent
  (two loads, one row); `setAgentSkill` refuses a reader who may not edit
  the agent with `assertAgentFieldAuthority`'s error; archive hides and keeps;
  audit rows written in the transaction.
- API: the routes' authorization (member reads, owner/admin writes, edit
  authority on the agent switch); import refusals.
- Admin, a fixture suite `test:e2e:skills` (`NESSIE_SKILLS_E2E_FIXTURE`, the
  pattern of `test:e2e:model-tiers`): the list on both strips, the detail
  of a curated and a custom skill, the Access-tab section with a switch
  pressed on and off, a disabled switch with who may, the import dialog, at
  1280 and 390 px. `test:e2e:sidebar-menus` before and after the new row.
