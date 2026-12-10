# Section skills

Part of [MCP sections and skills](overview.md). A skill is a short text that
teaches an agent one piece of the API: what it is for, the things in it and
where each id comes from, how they connect, the order of calls, the rules.

## The format

A skill is a typed record. It renders to compact Markdown.

```ts
// api/src/mcp/skills/skill.ts
export type SectionSkill = {
  id: string            // the section id, or '<section>.<workflow>'
  section: SectionId    // must equal the owning ToolSection.id
  title: string         // ≤ 60 characters
  when: string          // ≤ 110. The catalogue line. Replaces ToolSection.summary
  scopes: { read: AgentAccessScope[]; change: AgentAccessScope[] }
  things: string[]      // ≤ 8 lines: a thing, its id parameter, the tools that give the id
  links: string[]       // ≤ 6 lines: how things connect, here and across sections
  steps: Step[]         // ≤ 8: { by: 'agent' | 'person'; text: string }
  rules: string[]       // ≤ 5: authority, person-only steps, irreversible effects
  elsewhere: { section: SectionId; for: string }[]   // ≤ 3
  toolSetHash: string   // see drift check D9
}
```

One writing rule makes the text checkable. **Backticks are reserved**: a
backticked word is a scope, or an input parameter of a tool named in the same
line (of any tool in the section, where the line names none). Tool names are
written bare (`nessie_…` is unmistakable). A result field is described in
words ("the returned mapping hash"), never backticked.

A section skill has `links` and usually few `steps`. A workflow skill has
`steps` and usually no `links`. Same type, same renderer, same checks.

### What is generated and what is written

| Part | Source |
| --- | --- |
| Title line, section title | `ToolSection.title` |
| "Needs the team's … section" | `ToolSection.access` (`api/src/mcp/tool-sections.ts:77`) |
| "Reads: … Changes: …" | The skill's `scopes`, which a test holds equal to what the named tools ask for (D5) |
| The tool index beside a section skill | The registry: name, title, effect |
| The schemas beside a workflow skill | The registry, for the tools its steps name |
| Kind labels and "Connections" lines for kinds in `ObjectKind` | The kind record and link types, once ontology step 2 ships them (P8). Until then the lines are written |
| `when`, `things`, `links`, `steps`, `rules`, `elsewhere` | Hand-written |

Hand-written text is kept honest three ways: names are resolved against the
registry (D2 to D5); a change to the tools a skill describes fails the build
until a person re-reads the skill (D9); and the advice itself is tested by
the cases in [evals.md](evals.md). The first two prove names exist. Only the
third says the advice is right.

### Size

| Limit | Value | Basis |
| --- | --- | --- |
| One rendered skill | ≤ 2,600 characters | The examples below are 2,423 and 2,242. About 650 tokens, 8% of an 8,192-token window. Review S9 rejected 18% of that window for a map loaded always; this is on demand, one at a time |
| `when` | ≤ 110 characters | Seventeen of them fit the instructions |
| A workflow skill plus the schemas of its tools | ≤ 32,000 characters | Under Claude Code's 10,000-token warning. Over it, split the skill; nothing is cut at run time |
| Workflow skills per section | ≤ 3 | A fourth says the section is two sections |
| Skills in all | ≤ 40 | Claude Code shows at most 100 per server; the catalogue must fit one small answer |

A skill never lists every tool of a large section. Clients · People and CRM
has 85. The skill names the entry points and the pattern; the tool index
beside it is generated.

## The store

**Decision M5: typed TypeScript in `api/src/mcp/skills/`, one file per skill,
required on `ToolSection`.** `summary: string`
(`api/src/mcp/tool-sections.ts:80`) becomes `skill: SectionSkill` and
`workflows: SectionSkill[]`. A section without a skill does not compile.

Two research reports disagree. Report 4 says to use platform skills as the
store. Report 7 says typed code beside the section. The evidence is on
report 7's side:

| Fact | Where | Consequence for platform skills as the store |
| --- | --- | --- |
| Seeds only add missing skills; reconciliation "never overwrites edits or republishes" | `docs/standards/platform-skills.md:241` | A skill that describes this release's tools would be stale on every existing install until a superuser republished it by hand |
| A skill is data a superuser edits at run time | `docs/standards/platform-skills.md:13`, `:40` | No test can hold its tool names to the registry. The drift checks below could not exist |
| Publishing needs a model's content check of the whole bundle, capped at 24,000 bytes | `docs/standards/platform-skills.md:59` | A reviewer model and a database write between a tool rename and its skill |
| Readers are per agent, pinned at run admission; "External MCP agent bridges bypass this" | `docs/standards/platform-skills.md:199` | A paired client has no agent identity to hang a policy on |

Platform skills are for method a team or a superuser owns: how to run a
sales conversation, a country's accounting rules. A section skill is
reference for an API and changes in the commit that changes the API. The two
have different owners and lifecycles, so they are different stores, not a
duplicate. What report 4 is right about: no new release, check or policy
machinery is built. There is none here.

It lives in `api/src/mcp/`, not a package, because the MCP is its only
consumer today. It moves to `packages/schemas` in the change that gives it a
second one (M6), not before.

### What happens to the existing text

| Text today | Count | After |
| --- | --- | --- |
| `ToolSection.summary` | 17 (`tool-sections.ts:93` … `:272`) | **Deleted** in P2. `when` replaces it |
| Handshake instructions | 10 hand-written lines (`server.ts:131-145`) | **Deleted** in P1 and P2. Generated: three fixed lines on how to call, one line per section from `when`, two fixed lines on teams and authority |
| Section list in the standard | `docs/standards/paired-agents.md:795-799`, already missing two sections | **Deleted** in P1. The standard points at `nessie_tool_section_list` |
| Runner and meta-tool descriptions | `server.ts:43-48`, `:196`, `:204` | Stay, edited to name skills |
| `TOOL_CATEGORIES[].operatingGuide` | 24 (`packages/schemas/src/tool-categories.ts`) | **Stay** for now. See below |
| Per-tool descriptions | about 500 | Stay. They say what one tool does; a skill says how tools fit together |

### The two taxonomies

The 17 sections and the 24 built-in categories are not merged (M6).

They do not name the same tools. About 51 of roughly 430 built-in names match
an MCP name ([actions and events](../2026-12-09-nessie-ontology/actions-and-events.md#today)).
A ticket search is `ticket_search` in one and `nessie_task_search` in the
other; Finance has 78 MCP tools and no built-in; nine categories (`web`,
`browser`, `agent-mailbox`, `scheduling`, `todos`, `apps`, `executors`,
`dashboards`, `workflows`) have no section; `finance` and `website` have no
category. A skill written in `nessie_*` names and shown to a built-in agent
would name tools it does not have.

So an `operatingGuide` and a section skill are not two texts about the same
thing, and deleting one for the other today would be wrong. They converge
area by area as the ontology plan's verb sweep (step 5) gives a verb one
schema on both surfaces. The rule for that day:

- A category is swept whole. Its `operatingGuide` is deleted in the change
  that renders the category's guide from skills whose steps carry both
  surfaces' tool names. A test fails if a category has both.
- The nine categories with no section are written down as out of scope now.
  They keep `operatingGuide`.
- `projects` is first, and only after the SK results show a skill helps
  ([evals.md](evals.md#gates)). This is P9, and it is not committed.

Built-in agents therefore read nothing new from this plan. That is a
deliberate, written decision, not an omission.

## Delivery

| Path | Decision | Reason |
| --- | --- | --- |
| A tool | **Primary.** `nessie_tool_section_get {section}` carries the section skill. New `nessie_skill_get {skill}` carries a workflow skill | ChatGPT's and Codex's documentation describes tools only. Every client that can use Nessie at all can call a tool |
| Handshake instructions | A generated index, ≤ 3,000 characters, key words first | Claude Code cuts instructions at 4,096 characters. A workflow does not fit; a pointer does |
| MCP resources, `skill://nessie/<id>/SKILL.md` with `skills/list` (SEP-2640, Final) | Later (P9), from the same renderer | Claude Code loads these natively in a terminal (VS Code is rolling out), not for Desktop-app servers, `claude -p`, cloud sessions or the Agent SDK. Useful where it works; never the only path |
| MCP prompts | No | User-invoked templates with uneven client support |

### The calls

```
nessie_tool_section_get {section: "projects"}
→ { skill: "<Markdown>", tools: [{name, title, effect}],
    workflows: [{id, title, when}] }

nessie_skill_get {skill: "clients-people.contact-import"}
→ { skill: "<Markdown>", tools: [{name, title, effect, description,
    inputSchema}] }            // only the tools its steps name
```

`nessie_skill_get` is `effect: 'read'`, takes no team, reads no data and
needs no scope: it returns static text, as `nessie_tool_section_get` does
today. It also accepts a section id, so one tool reads any skill.

### The instructions, generated

```
Nessie is a team workspace. You act as the person who connected you, in one team.
Start with nessie_tool_section_get {section}: it returns that section's skill
(its things, how they connect, the order of calls) and its tool names.
Then nessie_tool_section_get {tools:[…]} for input schemas, and
nessie_tool_run_read, _write or _delete to call a tool by name.
Sections:
projects — <when>
documents — <when>
…
Multi-step work has a skill of its own: nessie_skill_get {skill}.
nessie_tool_section_list lists every skill.
Teams: nessie_team_list. <Pass teamId on every runner call.>
Tools run with the person's access and the scopes they granted. Some steps are
the person's alone: consent, passwords, payment, approvals, sending. Each skill
names them.
```

The three person-only paragraphs of today's instructions
(`server.ts:142-144`) become the last sentence. The detail moves to the skill
of the section it belongs to, where an agent reads it when it matters. The
tools still enforce every one of those steps.

### Prompt-cache stability

- `tools/list` is the same eight tools for every connection, in a fixed
  order. It changes once, when `nessie_skill_get` ships.
- The instructions vary only by what already varies: Tables enabled, several
  teams (`server.ts:120`, `:140`, `:149`).
- A skill is rendered from the registry alone. Same build, same bytes.
- A skill edit changes one tool result, not the prefix.

## Granularity and the catalogue

Both kinds, 30 skills to start.

**Section skills (17, required by type):** `projects`, `documents`, `tables`,
`agents`, `calendar`, `coding-sessions`, `finance`, `website`, `mail`,
`channels-inbox`, `clients-inbox`, `clients-outbox`, `clients-people`,
`clients-campaigns`, `clients-channels`, `clients-phone`, `team`.

**Workflow skill candidates (13; `projects.ticket-context` is the one pilot,
the rest are not committed, M13):**

| Id | Teaches | Source |
| --- | --- | --- |
| `projects.ticket-context` | Everything about one ticket: fields, comments, files, linked documents | Probe tasks 1, 2 |
| `projects.pick-up-work` | Cold start in a project: epics, their tickets, newest comments, who holds what | Probe task 6 |
| `documents.history` | A page's versions and what changed between two | Probe task 3 |
| `clients-people.contact-import` | Source, stage, map, choose, confirm, run, report | Report 3, workflow 1 |
| `clients-people.crm-profile-install` | Status, review, the person agrees, install, advance | Report 3, workflow 2 |
| `clients-phone.number-purchase` | Country, eligibility, application, inventory, purchase, payment | Report 3, workflow 3 |
| `finance.invoice` | Client, draft, evidence, review, propose, the person issues, PDF, mail | Report 3, workflow 4 |
| `finance.bill-payment` | Payable, entries, propose, read the proposal | Report 3, workflow 5 |
| `finance.cash-reconcile` | Statement lines, matches, save, recover after a lost reply | Report 3, workflow 9 |
| `clients-campaigns.newsletter` | Campaign, design or content, audience, test, send | Report 3, workflow 6 |
| `clients-campaigns.outreach-batch` | List and channel, create, review, send | Report 3, workflow 7 |
| `clients-inbox.customer-reply` | Read the conversation, draft, send, or prepare for review | Report 3, workflow 8 |
| `clients-channels.channel-setup` | Connect, the person consents, add, grant, monitor, activate | Report 3, workflow 10 |

Report 3's call sequences are leads. Each author traces their workflow in the
code before writing; the name checks catch a wrong tool, not a wrong order.
The probe's "Agent programme" skill is not in the list: its content is one
team's documents, and that never goes in code.

## Authority

A skill grants nothing. The ontology plan's sentences apply unchanged: "a
reference is a name, not a grant", and "the declaration describes; the owner
decides".

| Rule | How it is held |
| --- | --- |
| Reading a skill needs no scope and proves nothing | `nessie_skill_get` is static. Every tool call still passes `requireScope`, team admission and the section gate |
| A skill's scope line matches the tools | D5 |
| A skill's section line matches the registry | Rendered from `ToolSection.access`, not written |
| A person-only step is marked | `steps[].by: 'person'`. D6: such a step names no tool whose effect is `write` or `delete` |
| A refusal is the same with and without the skill | SK-H2 in [evals.md](evals.md) |

**A skill never contains:**

- anything about a team: names, ids, counts, examples taken from real content;
- anything about the viewer: "you can", "your scopes include". The renderer
  has no viewer to ask;
- counts of tools, sections or skills. The tool-categories standard says 116
  tools and the code has over 400; a hand-written count is stale on arrival;
- a credential, a URL with a token, an example secret;
- a claim that a tool grants access, or that an annotation is a permission;
- text for a person. It is model-facing.

Per-credential facts (which scopes are missing) are in the answer of
`nessie_tool_section_list`, beside the skill catalogue and outside the skill.

## Drift checks

All are ordinary tests in `api/test/mcp-skills.test.ts`, run with the API
suite. Each is shown failing in the PR that adds it, with its guard removed,
as [the repository's rule](../../../AGENTS.md) on proving a test asks.

| Id | Check | Shown failing by |
| --- | --- | --- |
| D1 | Every section has a skill | Type error: remove `skill` from one section in `tool-sections.ts` |
| D2 | Every `nessie_*` word in a skill is a tool of its section, or of a section named in `elsewhere` | Rename a tool in a fixture registry |
| D3 | Every backticked word is a scope, or an input parameter of a tool named in the same line; in a line that names no tool, of some tool in the section | Drop a parameter from a fixture schema |
| D4 | Every id in `things` has a source tool, and is an input of some tool in the section | Remove the source tool from a line |
| D5 | `scopes.read` and `scopes.change` equal what the named tools require. For each tool, and each argument shape that changes its scope (`mode`, `action`), the probe runs once per required scope with only that scope missing, and each run must refuse naming it. The empty-scope probe of `api/test/mcp-tool-scopes.test.ts:39-60` sees only the first missing scope, so it is not enough on its own | Change `requireScope` in one fixture tool; add a second required scope to one argument shape |
| D6 | A `person` step names no `write` or `delete` tool | Mark a sending step as the person's and leave the send tool in it |
| D7 | `id`, `section` and `elsewhere` resolve; ids are unique; a workflow id starts with its section | Point `elsewhere` at a removed section |
| D8 | Rendered size: skill ≤ 2,600; `when` ≤ 110; instructions ≤ 3,000; workflow plus schemas ≤ 32,000; ≤ 3 workflows per section; ≤ 40 in all | Add a paragraph |
| D9 | `toolSetHash` equals a hash of what the skill describes. Section skill: the section's tool names. Workflow skill: its named tools' names, effects and input parameter names. The failure prints the new hash and "re-read this skill" | Add a tool to a fixture section |
| D10 | No count of tools, sections or skills in the text; no "you can"; no URL | Write "has 28 tools" |
| D11 | `renderSkill` is pure: same bytes twice, and its signature takes no connection | Type error on passing a connection; a byte comparison |
| D12 | After ontology step 2: a `kind` in `things` is an `ObjectKind`; a generated connection's link type exists | Type error: remove a kind from the union |

D9 is a snapshot on purpose. A rename fails D2 by itself. A new tool or a new
parameter fails nothing by name, and is exactly when a skill goes quietly
incomplete. The cost is a hash to update; the risk is that it gets updated
without reading. The evaluation is the backstop for that.

What no check covers: whether a step order is right, whether a rule is true,
whether the skill leaves out the one thing that matters. Those are SK-Q and
SK-J.

## Translation

Skill text is English and model-facing (M9), in the same class as tool
descriptions and titles, which are English today. `pnpm lint:translations`
gates strings a person reads in Nessie's own interface; none is added. A
client may show a skill's title in its own list, as it shows tool titles.

Agents answer in the person's language because the model infers it. A skill
never branches on language and never matches on a user's words.

What is translated: the nessie.works/docs section that tells people skills
exist and what a connected app reads, in every website language, in the PR
that ships them.

## Example: the projects section skill

As it would ship in P2, against today's tools. 2,423 characters.

```markdown
# Projects and tickets
Use for: finding a project and its boards; reading and changing tickets, comments, files, checklists, labels and ticket types.
Needs the team's Projects section. Reads: `boards_read`. Changes and deletes: `boards_write`.

## Things (id ← where it comes from)
- project `projectId` ← nessie_project_list
- board `boardId`, column `columnId` ← nessie_board_list, nessie_board_get
- ticket `taskId` ← nessie_board_get, nessie_task_create
- ticket type `typeId` ← nessie_task_type_list · label `labelIds` ← nessie_label_list
- comment `commentId` ← nessie_task_comment_list · file `attachmentId` ← nessie_task_attachment_list
- epic: a ticket whose type has the epic role. Its tickets name it in `parentTaskId`.

## Connections
- project → boards → columns → tickets. A ticket is on one board; with no `boardId` it is on the project's default board.
- Labels and types belong to the ticket's board, not to the project.
- project → document spaces: nessie_space_list `projectId` (Documents).
- project → tables: nessie_table_list `projectId` (Tables).
- ticket → mail or customer conversation: no read from here. Tickets made by nessie_mail_create_ticket or from a conversation keep the link in the description.

## How
1. nessie_project_list (`query` narrows by name), then nessie_board_list `projectId`.
2. nessie_board_get `projectId` `boardId` returns columns, types, epics and every ticket with its full text. It can exceed 1 MB: save the result and filter it; do not read it inline.
3. One ticket: nessie_task_get `taskId`. Its comments: nessie_task_comment_list (`cursor`, `limit`).
4. Create: nessie_task_create `projectId` `title`, with `boardId`, `typeId`, `labelIds`, `parentTaskId` as needed.
5. Change fields: nessie_task_update. `labelIds` replaces the whole set. Change column: nessie_task_move `columnId`.
6. Assign: nessie_task_assignee_list, then nessie_task_assign `assignee`.

## Rules
- The person's own project access is the ceiling; a scope never widens it.
- Mirrored tickets (Linear, Jira, GitHub, Trello): updates and moves are pushed to that system or refused. Creating on a mirrored board creates in Nessie only.
- nessie_task_delete removes a ticket and its comments. It and checklist removals use the delete runner.

## Elsewhere
- Pages and files: Documents. Tickets from customers: Clients · Inbox (nessie_clients_conversation_tickets_list).
```

Grounding: `api/src/mcp/tools/projects.ts:20-53`; `boards.ts:219-271`
(lists), `:273-331` (`nessie_task_get`), `:333-392` (create), `:393-455`
(update), `:456-480` (move); `task-assignment.ts:15-36`;
`task-activity.ts:133-140`, `:253`; `labels.ts:90-93`; `task-types.ts:72-75`;
`task-delete.ts:10`; `task-checklists.ts:29-38`; `documents.ts:137-152`;
`tables.ts:88-90`.

When P3 lands, D9 fails this skill, and step 2 of "How" becomes:

```markdown
2. Find tickets: nessie_task_search with `text`, `boardId`, `status`, `parentTaskId` or `isEpic` (`cursor` pages). nessie_board_get `projectId` `boardId` gives columns, types and epics only.
```

and, once ticket `4070f23d` ships the link verb, one "Connections" line is
added: "ticket → documents: listed on nessie_task_get; link with
nessie_task_document_link_add `taskId` `pageId`."
That forced edit is the drift check doing its job.

## Example: the contact import workflow skill

`clients-people.contact-import`. 2,242 characters.

```markdown
# Import contacts
Section: Clients · People and CRM. Use for: adding people from a CSV or XLSX file, pasted text, a Documents spreadsheet, a Mailchimp audience or LinkedIn.
Reads: `clients_read`. Every other step: `clients_write`.

## Things (id ← where it comes from)
- import `importId` ← nessie_clients_import_create
- provider sign-in `sessionId` ← nessie_clients_import_source_connect
- contact list `listId` ← nessie_clients_contactlists_list, nessie_clients_contactlist_create
- staged person: a source row number, listed by nessie_clients_import_people_list

## Steps
1. Source. A Documents spreadsheet: nessie_clients_import_documents_list gives its page and saved version. Mailchimp or LinkedIn: nessie_clients_import_source_connect `provider` returns an address. **Person:** opens it and signs in. Then nessie_clients_import_source_get `sessionId`; for Mailchimp also nessie_clients_import_source_audiences_list.
2. Stage. **Person:** confirms the selected team is the destination. Then nessie_clients_import_create `source` `destinationConfirmed`. While nessie_clients_import_get shows the source still reading, call nessie_clients_import_read_next.
3. Map. nessie_clients_import_prepare. If columns still lack a destination: nessie_clients_import_preview (`selection` sets sheet and header row), then nessie_clients_import_map `mappings`.
4. Review. nessie_clients_import_people_list (`afterOrdinal`, `limit`) shows people and conflicts.
5. Choose. nessie_clients_import_choose `includedOrdinals` (null adds every row) `listId` (null joins no list).
6. Confirm. nessie_clients_import_confirm returns a mapping hash.
7. Run. nessie_clients_import_execute_next_page `mappingHash`, repeated until nessie_clients_import_get reports the import complete. A row marked retry-eligible: nessie_clients_import_retry_row `ordinal` `mappingHash`.
8. Report. nessie_clients_import_issues_read returns a CSV of rows, outcomes and reasons.

## Rules
- Pass the exact hash that confirm returned.
- A provider sign-in lasts one import.
- nessie_clients_import_cancel stops the import. People already imported stay in the CRM.

## Elsewhere
- Contacts, lists and CRM records: the section skill. Sending to the list: Clients · Campaigns.
```

Grounding: every tool and its inputs in
`api/src/mcp/tools/clients-imports.ts:71-186`; the scope split at `:59`;
`destinationConfirmed`, `includedOrdinals`, `listId`, `mappingHash`,
`ordinal`, `selection` and `mappings` in
`packages/schemas/src/comms-customer-imports.ts:64-109`; the list tools in
`api/src/mcp/tools/clients-contacts.ts:128`, `:159`; "lasts one import" in
[contact lists](../../standards/comms-contact-lists.md).

Two things in it are for the author to confirm before it ships: the exact
state `nessie_clients_import_get` reports when an import is complete, and
whether a changed mapping needs a second confirm. The checks cannot tell.
Steps 1 and 2 mix a person's act with the agent's calls in one line; in the
typed form each is its own `by: 'person'` step, so D6 can see it.
