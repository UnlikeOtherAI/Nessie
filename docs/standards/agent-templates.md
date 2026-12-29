# Agent templates

Package format for Nessie's offered agents — Agent Store shelf ([Nessie recruits](nessie-recruits.md)) and ready-made sub-agents ([specialist teams](specialist-teams.md#ready-made-sub-agents)). Platform superusers edit/publish in **Admin → Super users → Agent templates** or via MCP with no release. Home: Agent templates page; doorways: Super users menu, **Advanced → Download as a package** on an agent page, store shelf, Sub-agents tab.

## The package

`AgentPackageSchema` (`packages/schemas/src/agent-package.ts`), imported from `@nessie/schemas/agent-packages` (off startup bundle; [bundle budget](build-and-release.md#hosted-admin-delivery-and-the-bundle-budget)). Strict schema: no people, teams, credentials, grants, conversations, memories, records, or table rows.

| Field | Meaning |
| --- | --- |
| `key` | Stored on hires as `Agent.recruitKey` (`store`) or `Agent.subAgentTemplate` (`sub_agent`) |
| `placement` | `store` (Agent Store shelf) or `sub_agent` (agent's Sub-agents tab) |
| `interface`, `offeredTo`, `minimumAge` | Store shelf target (`sub_agent` offered in every team) |
| `summary`, `purpose` | Shelf description; `purpose` is `sub_agent`-only roster text |
| `setupSteps` | `store`-only, closed list `AGENT_PACKAGE_SETUP_STEPS` |
| `install`, `afterImport` | `INSTALL.md` and `IMPORT.md` notes |
| `lead`, `agents`, `team` | Lead id, agent defs, delegation edges + purpose |

Each agent has `name`, `role`, `instructions` (`AGENTS.md`), `personality` (`personality.md`), plus optional:
- **Model:** `level` (`lowest` = cheapest allowed) + `thinking`, capped to hirer's entitlement (`packageAgentTier`, `packageAgentThinking`); personal models never travel.
- **Settings:** `settings` (reasoning effort, context strategy, checklists flag with owner/admin gate kept on receiver, voice, run limits, run credit cap).
- **Tools:** `toolCategories` OR exact `tools` (`on`/`off`), plus `apps` (catalogue key + tool list; connected teams turn listed on & other defaults off; connects nothing) and `needs` (grant-required note). **Never sets explicit-grant tools or team record ids.**
- **Skills:** `skill` + `pageSkills`, OR `skillPolicy`. Hire waits until every always-read skill is published (`readPackageSkillPublication`).
- **Documents / Checklists / Portrait:** published text `documents` (folders, title, role), shared active `checklists`, `portraitBackground`.

Each agent can combine `apps` with either built-in selection. Only `tools`
replaces the category editor. Saving a job or category change keeps the
app list intact. Installation applies both selections, including empty
lists. An empty category list switches off ordinary built-ins except the
skill readers. Omitting the field leaves the normal defaults in place.

`agentPackageProblems` + schema reject: unreachable agents, edges back to lead, cycles, duplicate names, depth > `AGENT_PACKAGE_MAX_DEPTH`, count > `AGENT_PACKAGE_MAX_AGENTS`, dual tool/skill styles, total text > 4 MiB.

### The two notes

- **`INSTALL.md` (`install`):** human setup prerequisites (apps, mailbox, computer, key; never secrets).
- **`IMPORT.md` (`afterImport`):** first-conversation walkthrough. **Schedules live here** (time rule, zone, instruction); packages never create schedules — lead creates agreed ones via its tools.

Hires write both into lead's Documents. New `store` hire with either returns `afterImport: true`, opens DM with lead, sends opening message as hirer via `useFirstAgentConversation` (localized; notice says Nessie sent it). `sub_agent` writes notes to Documents only.

### As files and as a ZIP

`agentPackageFiles` / `agentPackageFromFiles` (`packages/team-admin/src/agent-templates/package-files.ts`):
```
package.json                          structured fields (no prose)
README.md                             human only (ignored on read)
INSTALL.md, IMPORT.md                 notes
agents/<id>/AGENTS.md                 instructions
agents/<id>/personality.md            personality (optional)
agents/<id>/documents/<path>.md       documents in folders
agents/<id>/checklists/<name>.md      "# name" then "## step"
agents/<id>/portrait/<style>.<type>   house style name or "own"
skills/<slug>/skill.json, *.md        skill files used by agents
```
Unlisted files are refused. Skills & portraits sit beside package in `AgentPackageArchive` (ZIP). `api/src/services/agent-package-archive.ts` reads `<key>.nessie-agent.zip` in memory as untrusted bytes (≤64 MiB and ≤upload limit, per-entry inflate cap, logical-path check, strict UTF-8, strips `__MACOSX/`, `.DS_Store`).

## Exporting an agent

`exportAgentPackage` (`agent-templates/export.ts`), UI **Advanced → Download as a package** or `nessie_agent_package_export`. Routes: `GET /api/v1/agents/:agentId/package/summary` (preview included/excluded) and `GET /api/v1/agents/:agentId/package` (ZIP).

- **Authority:** `resolveAgentPublishAuthority` (selected team, editable, Documents readable, not built-in/helper/external/computer-bound).
- **Team:** BFS enabled `AgentSpecialist` sub-agents, max 2 levels, 12 agents (non-exportable omitted; unreadable never named).
- **Per agent:** `agentReachedApps`, `agentGrantNeeds`, `loadSourceDocuments`, `loadSourceChecklists`, skill policy, settings, tool policy (protected keys stripped).
- **Excluded (named in dialog):** docs learned from private conversations, non-text/oversized files, unreadable portrait, texts naming team record ids (never travel: memories, conversations, runs, exact saved scheduled messages, records).
- **Notes:** top-level `INSTALL.md`/`IMPORT.md` in lead's Documents become package notes (not exported as docs). If absent, `export-notes.ts` generates them (`INSTALL.md` from apps/grants; `IMPORT.md` from eligible team-wide + exporter's private triggers, also appended as `## Schedules` when missing; [trigger visibility](trigger-visibility.md)).
- **Key:** hired template keeps its key + listing; other agents derive key from name.

No export editor yet.

## What a team is offered

Rule in `agent-templates/catalogue.ts` (shelf, Sub-agents tab, hires, tools): **published `AgentTemplate.publishedRelease` if any, else code-shipped `builtInAgentPackages`.**
- `AgentTemplate.draft` never reaches teams. Built-in `placement` cannot change (`saveAgentTemplate` refuses).
- **How it is offered** and **After it is added** save independently. A save
  confirmation applies only while the fields still match the saved revision.
  Reopening either tab loads the working copy. Saving one tab must never
  include unsubmitted edits from the other.
- While a notes save is pending, both note fields wait for its result. Success
  loads the saved revision and confirms it in the active notes tab. Failure
  keeps both edits available for correction and retry on the same revision.
- Unchanged built-in name/summary keep app translations; edited text uses written value (`listing` / `appCopy`).
- Unreadable stored package treated as absent. Already-hired agents never auto-update (lead's setup list tracks current offered template).

## Editing and publishing

`agent-templates/manage.ts`: every op re-reads `User.superAdmin` (org role never suffices) and audits `CatalogCurationAudit` (`agent_template`). Writes validate whole team.

| Op | Route | Behavior |
| --- | --- | --- |
| List / read | `GET /api/v1/agents/agent-templates`, `GET …/:key` | Built-ins in shelf order + custom; draft, published, check, skill publication, portraits |
| Save | `PUT …/:key` | Saves full `draft` with revision check (`409 AGENT_TEMPLATE_CHANGED` if stale); first save creates built-in row |
| Import | `POST …/import` (multipart ZIP) | Saves `draft`, **starts safety check in same tx**, imports skills + keeps portraits; returns disposition per asset |
| Check | `POST …/:key/check` | Starts safety check on current `draft` |
| Publish | `POST …/:key/publish` | Publishes `draft` and queues missing portrait draws |
| Withdraw | `POST …/:key/withdraw` | Drops published override (built-in reverts to code; custom hidden) |
| Discard | `DELETE …/:key` | Deletes `draft` + history (refused while published) |
| Download | `GET …/:key/package` | ZIP of `draft` or built-in + skills + imported portraits |

### Skills

Installation-global ([platform skills](platform-skills.md)). Downloads include published skills (superuser template download also includes drafts; member agent export never does). `importPackageSkills` inserts new slugs as **unpublished drafts** (need own check/publish) and **never overwrites** existing slugs. Safety check tab lists unpublished skills and whether hires wait on them.

### Pictures

`agent-templates/portraits.ts`, `AgentTemplatePortrait` ([agent portraits](agent-portraits.md)): one per house style + optional `own` (uploaded/custom). Publish queues `agent_portraits.draw` (`template` target, billed to publishing superuser's team) for missing styles (built-in lead stock counts). Hire (`givePackagePortraits`) picks: team style → built-in stock → `own` (stored as uploaded) → newly drawn. Downloads carry imported pictures only (drawn ones regenerate on next publish).

## The safety check

Uses `requestCatalogContentReview` (subject kind `agent_package`): structural detectors (hidden chars/markup, encoded blobs, credentials) + Jev (rule overrides, exfil, credential prompts, concealment, remote instruction fetch, self-grant, private redistribution).
- Large packages split via `agentPackageParts` (`agent-templates/review.ts`) to stay under `DECISION_QUESTION_MAX_BYTES` (avoids terminal `oversized`): team+notes, per-agent settings, grouped agent texts (long texts chunked with overlap). Every part carries team context.
- Parts bind to digest (`agent-templates/check.ts`); unchanged parts keep clean verdicts. Overall state = worst part.
- `publishAgentTemplate` re-verifies every part under row lock (`requireCleanPackageCheck`). Import auto-starts check; UI edits run on **Run the safety check**. Skills vetted at skill publish; portraits unchecked.

## Installing a package

`installAgentPackage` (`agent-templates/install.ts`) backs `hireNessieRecruit` and `addSubAgentTemplate` atomically:
1. Create lead then BFS sub-agents via `createAgentRecord` (sub-agents marked `<key>/<id>` in `Agent.subAgentTemplate`).
2. Link via `upsertAgentSpecialist`.
3. Provision core instruction docs, documents, checklists, and lead notes via `agent-store/install/content.ts`.
4. For `sub_agent`, link lead to target agent.

Any failure invokes `removeUnfinishedAgentInstall` and returns error. Store hires are shared + team-visible; `sub_agent` mirrors target visibility. Name collisions append lead's name; teamless agent keeps instructions only. Repeat store hire of same key opens existing agent.

## From a connected program

`api/src/mcp/tools/agent-templates.ts` (see [paired agents](paired-agents.md#agents)):
- Superuser + `agents_read`: `nessie_agent_template_list`, `nessie_agent_template_get`.
- Superuser + `agents_write`: `nessie_agent_template_save` (starts check), `nessie_agent_template_check`. Non-superuser → `SUPERUSER_REQUIRED`.
- Any eligible publisher + `agents_read`: `nessie_agent_package_export`.
- **No MCP tool** for publish, withdraw, or discard. Pictures & skills travel by ZIP only.

## The screens

- `/admin/advanced/agent-templates`: list with **Upload package**, **New template**.
- `/admin/advanced/agent-templates/:key`: published status, next step, post-upload asset summary; 5 tabs — **Team**, **How it is offered**, **After it is added**, **Safety check**, **Changes** (diff vs published).
- `…/:key/agents/:id`, `…/:key/add-agent`: edit name, job, links, 2 texts, level, simple tools/skill (exact tools, skills, settings, docs, checklists, portraits are read-only here).
- Agent page: **Advanced → Download as a package**.

When the list, a template or a member form cannot load, Retry repeats
the read on that page. A missing template has its own message. A viewer
without platform access sees the gate, including when an earlier visit
left a template in the cache. Header titles and actions follow the gate.

## Not in this version

Export editor; non-text document files (PDF, image, spreadsheet); inline editing of template docs/checklists/exact tools; direct team import without superuser publish; rewriting team table/board/channel ids referenced in text; family UI listing newly added non-builtin template keys (hardcoded 8 keys); updating already-hired agents on republish.

## Verification

- `packages/team-admin/test/agent-templates.test.ts` (unit: built-ins, rules, file round trip, review parts, skills/portraits, export notes)
- `packages/team-admin/test/agent-templates-db.test.ts` (`DATABASE_URL`: auth, draft isolation, publish lock gate, atomic hire/rollback, withdraw/discard, full upload→publish→hire→re-export)
- `api/test/agent-templates-api.test.ts` (ZIP round trip/refusals, MCP auth)
- `admin/test/agent-template-view.test.ts` (UI state/edits)
- The browser fixture accepts `read=once` for the first failed read. Repeat
  on the list, a template with `?tab=listing`, an existing agent and Add an
  agent. Retry must retain the selected route and send no writes. Check a
  missing key separately and `superAdmin=0&cached=1` on Researcher.

Command: `DATABASE_URL=… pnpm exec turbo run test:agent-templates --filter=@nessie/team-admin --filter=@nessie/api --concurrency=1`. E2E: local headless `test:e2e:agent-templates`.
Set `NESSIE_AGENT_TEMPLATES_REUSE_SERVER=1` to use the shared admin serving
the revision under test. The fixture loads local translations and handles all
template reads, edits, checks, package transfers and publication in memory.
