# MCP sections and skills

Design of 2026-12-10. Nothing here is implemented. It answers one request:

> Evaluate if we should refactor the MCP altogether to get agents to the
> information they need. […] each MCP section should have a catalogue of
> skills available and they will be within the MCP. Through the MCP you're
> going to be able to load a skill. They should be fairly short and compact,
> just to teach the agent how to work with that piece of API: what it's for,
> what the connections are, just like … ontology.

## The verdict

**Refactor: partly.** Keep the gateway, the registry, the runners, scopes and
admission. They are sound, and the list → get → run shape is what the MCP
client guidance recommends for a catalogue this size. Change four things:

1. **Discovery is too big.** `nessie_tool_section_list` returns every tool of
   every section (73 KB live). `nessie_tool_section_get {section}` returns
   every schema of a section. Both become small and per-section.
2. **Agents can get by id but cannot find.** Add a ticket search, a document
   search, a document version list and ticket–document links. Each calls a
   function the app or the built-in agents already use.
3. **Two reads are unbounded.** `nessie_board_get` returned 1.24 MB for 377
   tickets; `nessie_doc_list` 142 KB for 78 pages. Both lose their bodies.
4. **Small truths.** Table inserts are classed `delete`; two pairs of CRM
   tools share one description; the Website summary describes an editor.

Do not flatten the tools, add an `act` runner, add generic `find`/`open`/
`related` tools, or rename tools. Those belong to the ontology plan's steps 2
to 5 or are on its cut list.

**Skills: yes, as typed code beside the section, replacing the section
summary.** One skill per section (17), required by the compiler, in minimum
form first. Workflow skills start with one measured pilot; twelve more are
candidates, not commitments. Each renders to at most 2,600
characters: what the section is for, its things and where each id comes from,
how they connect, the order of calls, the rules. Tool names, parameter names
and scopes in a skill are checked against the registry in tests. A skill
grants nothing.

**Delivery: through tools, in the calls an agent already makes.**
`nessie_tool_section_get {section}` returns the section's skill with its tool
names. One new tool, `nessie_skill_get`, loads a workflow skill with the
schemas of the tools it names. The handshake instructions become a generated
index of sections, under 3,000 characters.

The refactor and the skills are separate claims. Search and bounded reads fix
what a skill cannot: no text teaches an agent to find a ticket that the API
cannot search for. Skills fix what search cannot: the order of nine import
calls, which id feeds which tool, which step is the person's.

## Table of Contents

| File | Holds |
| --- | --- |
| [refactor.md](refactor.md) | Each MCP change, with evidence and the ontology step it maps to |
| [skills.md](skills.md) | Format, store, delivery, authority, drift checks, the catalogue, two full examples |
| [evals.md](evals.md) | Cases in the ontology protocol's v2 style |
| [phases.md](phases.md) | Ordered steps, each a doorway or a sweep |
| [research/](research/) | Seven reports this design started from. Leads, not facts |

Scope authority for anything shared with the ontology work stays
[the ontology plan's phases](../2026-12-09-nessie-ontology/phases.md). Where
this design changes that plan, [phases.md](phases.md#changes-to-the-ontology-plan)
says so.

## Architecture

```
initialize ──► instructions: generated index of sections (≤ 3,000 chars)
tools/list ──► 8 tools: team_list, team_target, section_list, section_get,
               skill_get (new), run_read, run_write, run_delete

section_list {}            sections: id, title, when, skills[id, title, when]
section_list {section}     that section's tools: name, title, effect
section_get  {section}     the section skill (Markdown) + tool index + its
                           workflow skills. No schemas
section_get  {tools:[…]}   descriptions, effects, input schemas (as today)
skill_get    {skill}       one skill (Markdown) + schemas of the tools it names
run_*        {name, arguments, teamId?}                     (as today)
```

One store feeds all of it:

```
api/src/mcp/skills/<id>.ts ──► SectionSkill (typed) ──► renderSkill()
        ▲                              │
        │ required by type             ├─► section_get, skill_get, section_list
ToolSection.skill                      ├─► instructions (the `when` lines)
(replaces ToolSection.summary)         └─► later: skill:// resources (SEP-2640)
```

`renderSkill(skill, registry)` takes no connection, team or viewer. The same
bytes go to everyone, which is both the disclosure rule and the prompt-cache
rule.

## Rule zero

| Capability | Home | Doorways |
| --- | --- | --- |
| A section's skill | `nessie_tool_section_get {section}` | The instructions name it as the first call; the skill arrives in the same answer as the tool names, so an agent that has never heard of skills still gets it |
| A workflow skill | `nessie_skill_get {skill}` | Its name in `tools/list` (the one doorway every client shows the model); the section answer lists it; the section skill's last lines name it |
| Ticket search | `nessie_task_search`, Projects section | The projects skill; `nessie_board_get`'s description; the board answer no longer carries tickets, so the search is the only way |
| Document search, versions | `nessie_doc_search`, `nessie_doc_versions`, Documents section | The documents skill; `nessie_doc_list`'s and `nessie_doc_get`'s descriptions |
| A ticket's documents | `documents` on `nessie_task_get` | The ticket answer itself |
| For people | [Connecting MCP clients](../../connecting-mcp-clients.md) and the nessie.works/docs Connect section | Updated in the same PRs. There is no admin screen: a skill is machine-only text, and that is a deliberate decision |

## Decisions

Every decision is Ondřej's. Each has a default; a decision with no default
would be a cut, as in the ontology plan.

| Id | Decision | Default | Why |
| --- | --- | --- | --- |
| M1 | How far to refactor | Discovery shapes, three find reads, two bounded reads, links, effects, descriptions. Nothing else | The registry, runners, scope checks and admission passed every check in the research; the failures were all "cannot find" and "too big" |
| M2 | The gateway | Keep list → get → run. Add one listed tool, `nessie_skill_get` (7 → 8) | 506 tool names is past every client's limit for flat tools. A tool in `tools/list` is the only doorway ChatGPT and Codex are documented to show a model |
| M3 | `nessie_tool_section_get {section}` stops returning schemas | Yes. It returns the skill and a tool index; schemas come from `{tools:[…]}` | A whole section's schemas run to hundreds of KB for the large sections. **Breaking** for a client that relied on the dump |
| M4 | `nessie_board_get` stops returning tickets | Yes. Tickets come from `nessie_task_search` with `boardId` | 1.24 MB is over Claude Code's 25,000-token result limit; no model reads it inline. **Breaking** for a script that read a whole board |
| M5 | Where skill text lives | Typed TypeScript in `api/src/mcp/skills/`, required on `ToolSection`. Not platform skills | Adjudicated in [skills.md](skills.md#the-store). Platform skills cannot be checked against the tool registry and never update on an existing install |
| M6 | The two taxonomies (17 sections, 24 categories) | Not merged. Built-in agents keep `operatingGuide`. A category is swept only with a verb sweep of its area, `projects` first, and only after the SK results | The two name different tools: about 51 names are shared. A skill written with `nessie_*` names would mislead a built-in agent |
| M7 | Size | 2,600 characters rendered per skill; `when` line 110; at most 3 workflow skills per section and 40 skills in all | The two examples are 2,423 and 2,242 characters. About 650 tokens is 8% of an 8,192-token window, loaded one at a time |
| M8 | Delivery | Tools first. Instructions generated, ≤ 3,000 characters. `skill://` resources later from the same renderer. No prompts | ChatGPT and Codex document tools only. Claude Code cuts instructions at 4,096 characters |
| M9 | Translation | Skill text is model-facing English, like tool descriptions and titles. The docs section about it is translated | No person reads a skill in Nessie's interface. If one ever shows it, that screen brings translation with it |
| M10 | Scopes in skills | Each skill declares its scopes; a test compares them with what the tools actually ask for. No `scope` field on 500 tool definitions now | The existing scope test already makes every tool name its scope. A declared field is the ontology plan's step 5 gate, per area |
| M11 | Message search over MCP | With the ontology plan's search sweep (step 2), not before | The message search is the English full-text query that step 2 deletes. A new caller now would be swept twice |
| M12 | Website tools stay `delete` | Yes | The code says why: a page control can submit a destructive operation (`site-pages.ts:40-42`). The summary is wrong, not the effect |
| M13 | Which skills ship | Section skills ship in minimum form (what replaces the summary). One measured workflow, `projects.ticket-context`, runs against a length-matched placebo first; richer section skills and every other workflow skill wait for that result, then pass their own gate in [evals.md](evals.md#gates) | The compiler needs 17 summaries replaced. Anything beyond that needs evidence first, as Maxis's Sol review recommended |
| M14 | Reverse link, document → tickets | In the ontology plan's step 1 change, as one more caller | That step writes the read and its hidden-row fixtures |
| M15 | Result encoding | Compact JSON. Drop the two-space indent (`server.ts:25`) | Whitespace is paid for in every answer |
| M16 | Server version | `2.0.0` with the first breaking shape (M3) | `server-identity.ts` asks for a bump when a client would care |

## One owner per contract

Three tickets touch the same tool contracts. Each contract has one owning
ticket, a closed list of callers, and one rule for retiring it.

| Contract | Owner | Qualifying callers | Retirement and compatibility |
| --- | --- | --- | --- |
| Ticket–document link: **add** | `4070f23d` | `POST /api/knowledge-base/tasks/:taskId/links` and one MCP tool. Both pass the route's whole contract (team and section admission, activity admission, knowledge policy, the shared command in `packages/team-admin/src/task-document-links.ts`, realtime publish), with one input schema. `copy_required` hands over to the person. Remove and a built-in mirror are deferred until a use case asks for them | A permanent verb. It changes only through the ticket verb sweep (ontology step 5) |
| A ticket's documents on `nessie_task_get` | `b4cad3b6` (P3) | The existing list read, with every row the person cannot read omitted | Permanent |
| A document's tickets | `889c8799` (step 1), then P8a on MCP | Step 1's reverse read over the existing page-side index, shared with the Docs backlinks doorway | Permanent |
| Named MCP find reads: `nessie_task_search`, `nessie_doc_search`; `nessie_doc_versions` | `b4cad3b6` (P3, P4) | Only these MCP tools, each over a function the app or a built-in already calls. No new search code. Listed as callers in step 2's sweep (`3e1504ed`), which re-points them in place. The built-in version list is step 4's DC-R3 | Permanent. Step 4 never replaces them: its candidates are `related` and `open`, and `find` stays cut |
| A generic `related` or `open` on MCP | `1fac0196` (step 4) | Ships only in the change that deletes the named reads it replaces (comment list, attachment list, ticket and page reads), after TK-R4 and DC-O3 are equal or better on both lanes | Deleted in that one change: no alias tool, no side-by-side period. Server major version, a release note, and the skills updated in the same PR. A call to a deleted name gets the ordinary unknown-tool error |
| Section and workflow skills | `b4cad3b6` | `nessie_tool_section_get`, `nessie_skill_get` | Rendered from the registry, so they change with the tools (D9) |

**For the learning track.** Lessons learned now are learned against the
named reads. Maxis gets the frozen candidate interface before X-L1. If step 4
deletes a named read, X-L3 runs before that deletion and counts recoveries and
harms.
Migrating learned procedures that name a deleted tool is Ondřej's decision
and is still open.

## What this does not do

- It does not let an agent see what another agent did, list a trigger's
  creator, or give a decision log. Those are the permissions track's and
  ontology step 7's.
- It does not link tickets to conversations, mail or coding sessions beyond
  what exists. That is the related sweep (step 3) and its fourth-caller rule.
- It does not collapse tool families (twelve Finance `*_propose` tools,
  sixteen import tools). A workflow skill is cheaper than a rename, and names
  are a public contract.
- It does not make a skill correct. The checks prove that names exist. Whether
  the advice is right is what the evaluation and a recorded real session test.
- It does not carry a team's own know-how. "The route through our programme
  epic" is that team's content and belongs in a Nessie document or a platform
  skill, never in code.

## Verification status

Read and checked against the code in this worktree: the gateway
(`api/src/mcp/server.ts`), the section registry, the scope tests, the board,
ticket, document, table, website, import and CRM tools named in these files,
the search and link functions they would call, and the two standards on
platform skills and paired agents. Checked on the web today: the Claude Code
limits (4,096 and 16,384 characters, 25,000 tokens, 50,000 characters) and
SEP-2640's status and shape.

Not verified: live payload sizes (taken from the probe report), the exact
tool count (506 name literals by grep; the owner's figure is 573), ChatGPT's
and Codex's handling of server instructions, and whether the page diff the
built-in agents use can be imported by the API without moving code.
