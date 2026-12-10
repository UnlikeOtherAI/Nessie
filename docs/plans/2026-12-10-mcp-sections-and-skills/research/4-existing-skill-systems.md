# Existing skill and guide systems

> Raw research input, written by a Sonnet subagent on 2026-12-10 for the MCP refactor design. Not verified line by line; treat claims as leads.

I read the standards documents and the code behind each mechanism. Two points differ from what the brief assumes:

- MCP clients cannot read skill bodies today. Only the metadata catalogue and the per-agent policy tools are exposed.
- The 17 MCP sections and the 24 builtin tool categories are two separate vocabularies, and nothing joins them.

## 1. Inventory

### A. Platform skills (the only versioned, releasable store)

- **Where it lives and how it is authored.**
  - Superusers author skills in Admin → Advanced → Skills, through the routes in `api/src/routes/platform-skills.ts`. The standard is `docs/standards/platform-skills.md:3-36`.
  - A skill is a category plus a bundle: a root `SKILL.md`, folders and Markdown references.
  - The shipped corpus is `docs/platform-skills/*` (about 60 directories, including 25 finance-accounting country skills and the Sales Director set). It is compiled by `scripts/generate-platform-skills.mjs` into `api/src/services/platform-skill-seed-data.ts`.
  - Code is in `packages/knowledge/src/platform-skill-*.ts`.
- **Versioning and release.**
  - Saving creates a draft. A "Check content" job reviews the bundle. Publishing needs a clean check on that exact digest in the same locked transaction (`platform-skills.md:38-55`).
  - Publishing snapshots the bundle into an immutable release. Running agents keep reading their pinned release. Unpublishing revokes earlier releases (`:50-55`).
  - Seeds only add missing slugs. They never overwrite or republish (`:240-250`). Source edits therefore never reach an existing installation; a superuser has to bring it up to date by hand.
- **Size limits.**
  - The whole bundle goes to one content check, capped at 24,000 bytes (`DECISION_QUESTION_MAX_BYTES`). Aim for about 20 KB (`:56-77`).
  - An oversized bundle is final and cannot be published. The editor allows far more (200 documents of 200,000 characters).
  - `api/test/platform-skill-seed-content-check.test.ts:22` allows one known oversized seed, `app-release-takeover`.
  - Read limits: `skill_read` returns at most 20,000 characters per call. The catalogue is capped at 28,000 characters of JSON. The prompt index is capped at 8,000 characters or one sixteenth of the window. Always-loaded roots share a quarter of the window (`:94-103`, `:189-198`, `:210-215`).
- **Who reads it, and how it reaches each kind of agent.**
  - Builtin Nessie agents get two safe tools, `skills_list` and `skill_read`, defined in `packages/runtime/src/builtin-skill-tools.ts:4-37`. They sit in the `knowledge` category and are gated by the agent's tool policy.
  - Each agent has a per-agent skill policy (`agent-skill-policy.ts`) with modes `available`, `always` and `excluded`. Run admission freezes the policy and the release IDs (`:156-166`).
  - Always-loaded roots go into the prompt below the agent instructions. Other skills appear as a thin index in the prompt (`:202-221`).
  - Skills grant no tools or access (`:123-128`).
  - **External MCP clients cannot read skill bodies.** The only MCP touchpoints are `nessie_agent_skills_get` and `nessie_agent_skills_set` (`api/src/mcp/tools/agent-settings.ts:69-100`). Get returns the policy plus up to 20 catalogue entries (`:70-72`). Nothing in `api/src/mcp` calls `readPublishedPlatformSkill`. The only HTTP reader is `GET /api/agents/:agentId/skills/...` in `api/src/routes/agent-skills.ts`.
  - The standard states that external MCP agent bridges bypass this inference setup (`platform-skills.md:199-200`).
- **Connections between kinds.** There is no schema for them. A skill can say anything in prose, and the Sales Director skills use an index skill plus pages. The catalogue entry carries only ID, slug, name, description, category and release ID.
- **Sync with the tools.** There is no test linking skill text to tool IDs. `pnpm lint:platform-skills` (`package.json:18`, `scripts/lint-repo-gates.mjs:17`) only checks that Markdown and generated data match. The seed test checks size and structure with an "always safe" model. Skills do reference live tool IDs, for example `kelpie_browsers` and `browser_login_request` in the Browser skill.

### B. `TOOL_CATEGORIES` (`packages/schemas/src/tool-categories.ts:19`)

- **Authoring.** TypeScript constants, 24 categories (counted by `id:` lines). Each has `id`, `label`, `description`, `discoveryBrief` and `operatingGuide: string[]`. The type is required on every builtin (`docs/standards/tool-categories.md:9-12`).
- **Versioning.** Ships with the code. There is no release object and no per-run pinning.
- **Size limits.** No limit on guide length is declared. The tests (`packages/runtime/test/builtin-tool-categories.test.ts`) check only that every builtin has a category, no category holds more than a quarter of the builtins, no category is unused, and label and description are non-empty.
- **Who reads it, and how it reaches each kind of agent.**
  - `builtinCatalogOperations` puts `discoveryBrief` on every operation as `capabilityBrief` (`worker/src/run/tool-catalog-adapter.ts:53-72`).
  - `operatingGuide.join('\n')` becomes a `guide:<id>` catalogue entry (`:262-273`). The model sees it through `tool_catalog` open or list.
  - **Not exposed over MCP.** `McpToolDefinition` carries no category (`tool-categories.md:49-52`), and the MCP section list returns only `id`, `title`, `summary` and tool names.
- **Connections between kinds.** None. The guides are three-line "find, inspect, then act" hints.
- **Sync with the tools.** No test checks that a guide names a real tool. The one exception is the guide line for `kb_page_presence` (`tool-categories.md:70-74`), which is kept in sync by hand.

### C. `tool_catalog` (`packages/runtime/src/tool-catalog*.ts`, `docs/standards/personal-assistant-tools.md:708+`)

- **What it is.** An execution-scoped gateway with list, open, search, load and release actions. It holds compact briefs, paginated guides (`CatalogGuide`, `tool-catalog.ts:29-36`) and exact schemas for the operations the model selects.
- **Where guides come from.** Category guides (B), the DeepCRM routing brief, the web-gathering brief and local-computers guides. The Agent Designer's `agent-design` guide is injected through `additionalGuides` (`tool-catalog-adapter.ts:228`, `agent-loop.ts:77`).
- **Size limits.** The schema room is a quarter of the model's real window (`:773-785` of the standard). Briefs are shortened, then listed by ID.
- **Who reads it.** Nessie's own runs only. MCP clients do not get it.
- **Connections between kinds.** None, except `groupId` doorways that group operations.
- **Sync with the tools.** Strong where guides are generated from the definitions (the standard says "A guide comes from the operation's authoritative definition"). Hand-written briefs and `operatingGuide` text have no check.

### D. MCP server instructions and sections (`api/src/mcp/server.ts`, `tool-sections.ts`)

- **Handshake.** `instructions` is one hard-coded string at `server.ts:131-142`.
- **Sections.** 17 section objects with `id`, `access` scope, `title`, `summary` and tools (`tool-sections.ts:76-83`). The ids are projects, documents, tables, agents, calendar, coding-sessions, finance, website, mail, channels-inbox, clients-inbox, clients-outbox, clients-people, clients-campaigns, clients-channels, clients-phone and team.
- **How a client reads them.** `nessie_tool_section_list` returns `id`, `title`, `summary` and tool names (`server.ts:195-201`). `nessie_tool_section_get` returns each tool's description, effect and schema (`:203-232`).
- **Versioning and size limits.** None. It ships with the code, and the summaries are a sentence long.
- **Connections between kinds.** None.
- **Sync with the tools.** `api/test/mcp-tool-sections.test.ts:9-30` asserts that the section ids are exactly this list and that every exported MCP tool lives in exactly one section. That is the one real section-level drift guard. It checks tool membership, not any prose.
- **Name collision.** The `access` field and tool names differ from builtin categories. For example, `nessie_sheet_*` MCP mirrors are separate from the builtin `sheet_*` tools (`tool-categories.md:49-52`).

### E. Site agent procedures (`docs/site-agent-toolbox.md:215-330`)

- **Authoring.** An org owner or admin saves a model-proposed generic procedure. A reviewer model (Jev) and an anonymiser check it. It is stored as `SiteAgentProcedure` (`api/prisma/schema.prisma:4803`): `routeTemplate`, `capabilityFingerprint`, `text`.
- **Versioning.** There is no release object. The fingerprint is the version.
- **Reach.** The procedure is retrieved only for the exact route plus the complete current capability fingerprint. A changed definition excludes it at once, and procedures without a version are never used for inference (`site-agent-toolbox.md:323-327`).
- **Connections between kinds.** None.
- **Who reads it.** The embedded site agent, scoped to its installation. It does not reach MCP clients or builtin agents.
- **Sync with the tools.** The strongest mechanism in the repository: a fingerprint of the WebMCP definitions invalidates stale text automatically.

### F. Other mechanisms

- **Agent core documents** (`docs/standards/agent-documents.md:26-50`): `AGENTS.md` and `personality.md` per agent, as typed `AgentCoreDocument` knowledge pages. They are an agent's own identity and rules, not product guidance. They are versioned like documents.
- **`system_tool_feedback`** (`docs/standards/system-tool-feedback.md`): the return channel. Agents report procedure instructions that cost time. Reports go to a superuser-only inbox with embeddings, grouping and similarity search. It is the intended drift detector for guidance, but it does not edit anything.
- **Per-tool descriptions** on builtin tools and MCP tools. These are the only text guaranteed to match the code.
- **Recruits and Agent Store packages** (`nessie-recruits.md`, `agent-templates.md`): agents ship with skill policies keyed by slug. Unresolved slugs stay visible as unavailable (`platform-skills.md:171-173`).
- **The ontology plan** (`docs/plans/2026-12-09-nessie-ontology/`): the design for typed links between kinds. It mentions sections only as a gate for actions. I found no skill or section-guide design in it.

## 2. Answers

### Q1. Could platform skills be the single store for per-section MCP skills?

Yes. It is the only mechanism that has all of these: versioned releases, a publish gate, per-agent policy and an existing read path. It needs these changes:

1. **An MCP read path.** Add two read-only tools, for example `nessie_skill_list` and `nessie_skill_read`. They would call `listPlatformSkills(..., true)` and `readPublishedPlatformSkill`, and live in a section such as agents or a new "guidance" section. This is the largest gap. Without it MCP clients cannot read any skill.
2. **A section binding.** Skills have only a free-text category and no section id. Add a stable field, for example `mcpSection`, or use the category slug consistently. The catalogue entry (`platform-skill-catalogue.ts:5-6`) exposes only six fields, so the section would join the "exact six-field projection" and its metadata hash.
3. **Policy and authority for external callers.** Today the policy is per agent. A connected MCP client has no agent identity, so a default rule is needed. Decide that all published skills are readable by any paired client with the matching section scope. Authority must stay "instructions grant nothing" (`platform-skills.md:123-128`).
4. **Size fit.** At 24 KB per bundle, one skill per section covering 17 sections and the big ones (Clients has six) is feasible. Use the Sales Director pattern, an index skill plus page skills, for larger sections.
5. **Shipping and release.** Seeds never update existing installations (`:240-250`). Per-section skills describe code that ships with the release, so they would go stale on every install. Either add a deliberate "ship and republish" step for system-owned skills, or accept manual superuser upkeep.
6. **Connections between kinds.** Platform skills have no structure for this. Prose in `SKILL.md` can state it. If the ontology work lands, generate that part from the registry rather than writing it by hand.

### Q2. What would duplicate an existing mechanism if built new?

- A new skill store, release, check or version model. Platform skills already have these.
- A new "section guide" field beside `TOOL_CATEGORIES.operatingGuide` and the section `summary`. That makes a fourth place with its own text (category guide, section summary, handshake instructions, skill).
- A new per-agent policy for skills. `AgentSkillPolicy` plus `nessie_agent_skills_*` exists.
- A new reader with its own receipts. `skill_read` has pinned releases, offsets and consumed-source receipts. A separate MCP-only reader would fork them.
- A hand-kept list of tool IDs per skill, when the fingerprint pattern from the site agent exists.
- A second feedback loop. `system_tool_feedback` already collects "guidance was unclear" reports.

### Q3. Drift risks

1. **Guides naming tools that no longer exist.**
   - Platform skills and `operatingGuide` strings are free text, and no test resolves tool names in them. A renamed tool leaves the old name in the skill.
   - The Browser skill, for instance, depends on `kelpie_browsers` and `browser_login_request` staying put.
2. **Seed versus live library.**
   - A superuser-edited or never-updated skill can contradict the current code, and seeds never overwrite (`platform-skills.md:240-250`).
3. **Section summary versus content.**
   - The handshake text at `server.ts:131-142` and the section summaries are hand-written. `mcp-tool-sections.test.ts` guards only tool membership and section ids.
4. **Two vocabularies.** `TOOL_CATEGORIES` ids and MCP section ids are separate. A skill keyed to one will not match the other (MCP mirrors have no category).
5. **Published releases are frozen.** A tool change does not invalidate older releases. The site agent's fingerprint model is the opposite, and it is safer here.
6. **The 24 KB limit.** The editor does not warn, and the seed test has an allow-list that is already in use (`app-release-takeover`). A big section skill could silently become unpublishable.
7. **Stale content-check evidence.** Existing legacy releases remain "unchecked pending migration audit" (`:44-46`).

## 3. Recommended single source of truth

Use platform skills as the one store. Key each skill to an MCP section id. Add a read-only MCP skill reader on top of the existing `readPublishedPlatformSkill` path. Serve Nessie's own agents through the existing `skills_list` and `skill_read`.

Leave `TOOL_CATEGORIES.operatingGuide` and the section summaries as short routing text. Do not grow them into skills.

Gaps to close first:

- A section binding on the skill, and a contract test that every one of the 17 sections has a published skill.
- A drift check that resolves every backticked tool ID in a section skill against the live section's tool list, modelled on `mcp-tool-sections.test.ts` and on the site agent's capability fingerprint.
- A decision on shipped versus superuser-owned content, given that seeds never update existing installs.
- A size gate that fails the build at about 20 KB per bundle, with no growing allow-list.
- A default policy and scope rule for MCP clients that have no agent identity.
- An owner for the "kinds and how they connect" part. It is UNCONFIRMED whether the ontology plan intends to generate it, because I found no skill design in that plan.

UNCONFIRMED:

- Whether any live, published release of a section-style skill exists in production. I only read source and docs.
- Whether the external MCP bridge path (`nessie_tool_run_*`) could expose skills without a new tool. I found no existing hook, but I did not trace every tool registration.
