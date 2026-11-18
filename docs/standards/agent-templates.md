# Agent templates — the agents Nessie offers, edited without a release

An agent template is a **package**: one lead agent and the sub-agents it works
with. Nessie's own shelf in the Agent Store ([Nessie recruits](nessie-recruits.md))
and the ready-made sub-agents on every agent's Sub-agents tab
([specialist teams](specialist-teams.md#ready-made-sub-agents)) are published
templates. A platform superuser changes one in **Admin → Super users → Agent
templates**, or from a connected program, and teams get the change when it is
published. No release is involved.

The home is the Agent templates page. Its doorways are the Super users menu and,
for what a template produces, the store shelf and the Sub-agents tab, which
read the published template.

## The package

`AgentPackageSchema` (`packages/schemas/src/agent-package.ts`) is the one shape.
It is strict: a package has nowhere to put a person, a team, a credential, a
grant, a conversation or a picture.

| Field | Meaning |
| --- | --- |
| `key` | What a hire is marked with: `Agent.recruitKey` for a store agent, `Agent.subAgentTemplate` for a ready-made sub-agent. |
| `placement` | `store`: hired by a team from the Agent Store. `sub_agent`: added to one agent on its Sub-agents tab. |
| `interface`, `offeredTo`, `minimumAge` | Which teams' store shelf lists it, and who it is meant for. A ready-made sub-agent is offered in every team. |
| `summary` | The sentence a person reads before taking it. |
| `purpose` | `sub_agent` only: what the agent it is added to reads in its roster. |
| `setupSteps` | `store` only: the lead's setup rows, from the closed list in `AGENT_PACKAGE_SETUP_STEPS`. |
| `membersMayStartChat` | `store` only: the hired lead starts with "members may start a chat" on, so every member of the hiring team may start their own conversation with it ([agent ownership](agent-ownership.md#members-may-start-a-chat)). Absent is off. Every family recruit declares it; the Sales Director and the ready-made sub-agents do not. Edited on the Store text tab. |
| `lead`, `agents`, `team` | The agents, which one a person hires, and who hands work to whom with what purpose. |

Each agent has `name`, `role`, `instructions` (its `AGENTS.md`), `personality`
(its `personality.md`), and optionally `level`, `toolCategories`, `skill` and
`pageSkills`.

- **Level.** `lowest` is the cheapest level the person adding it may choose. A
  named level is used only when that person may choose it; otherwise the agent
  gets the default level. A package states a wish and never lifts an agent past
  what its hirer could pick (`packageAgentTier`).
- **Tools.** Absent: the ordinary tools every new agent has. Present: only
  those categories stay on (`toolPolicyKeepingCategories`). No package sets a
  tool that needs a person's explicit grant.
- **Skills.** A package names platform skills by slug and carries none. A hire
  waits until every skill its agents name is published
  (`readPackageSkillPublication`).

`agentPackageProblems` says what is wrong with a team in sentences a person can
act on, and the schema refuses the same things: every agent is reached from the
lead, nobody hands work to the lead, nothing loops, names are unique, and the
team is at most `AGENT_PACKAGE_MAX_DEPTH` levels deep below its lead with at
most `AGENT_PACKAGE_MAX_AGENTS` agents.

### As files and as a ZIP

`agentPackageFiles` and `agentPackageFromFiles`
(`packages/team-admin/src/agent-templates/package-files.ts`) write and read a
package as text files:

```
package.json                    everything structured; no instruction text
README.md                       for people; not read back
agents/<id>/AGENTS.md           the agent's instructions
agents/<id>/personality.md      its personality, when it has one
```

A file the manifest does not account for is refused, never ignored. The ZIP
(`<key>.nessie-agent.zip`) is these files and nothing else.
`api/src/services/agent-package-archive.ts` reads an upload as untrusted bytes:
4 MiB at most, every entry inflated under a limit, checked as a logical path,
decoded as strict UTF-8 and never written to disk. It accepts a ZIP made by
compressing the package's folder and ignores what a desktop adds beside the
files (`__MACOSX/`, `.DS_Store`).

## What a team is offered

One rule, in `agent-templates/catalogue.ts`, read by the store shelf, the
Sub-agents tab, every hire and every tool:

> the version a platform superuser published under a key, else the definition
> of that key that ships with Nessie.

- **Built-in templates.** `builtInAgentPackages` renders every recruit and
  ready-made sub-agent defined in code in the package shape. A built-in with no
  row here is offered from code, so a fresh installation needs no seeding and a
  release still changes a template nobody has changed here.
- **A working copy is never offered.** `AgentTemplate.draft` reaches no team.
  Only `AgentTemplate.publishedRelease` does.
- **A built-in keeps its key's place.** Its hires are marked in the column that
  place reads, so `saveAgentTemplate` refuses a changed `placement`.
- **Store text.** The app translates the name and summary of what ships. A
  published version that keeps both texts is still shown in the app's words;
  one that changes either is shown as written (`listing` on a recruit summary,
  `appCopy` on a ready-made sub-agent).
- A stored package this build cannot read is treated as absent, not as an
  error on every shelf.

Agents already hired never change: a team's agent is its own. A hired lead's
setup list follows the template as it is offered now.

## Editing and publishing

`agent-templates/manage.ts` holds every superuser operation. Each re-reads
`User.superAdmin`; an organisation role never substitutes. Every write is
audited in `CatalogCurationAudit` under `agent_template`.

| Operation | Route | What it does |
| --- | --- | --- |
| List, read | `GET /api/agent-templates`, `GET …/:key` | Built-ins in shelf order, then what was added here; the working copy, what teams get, the check, and each named skill's publication. |
| Save | `PUT …/:key` | Writes the whole package as the working copy under the revision it was read at. A stale revision is `409 AGENT_TEMPLATE_CHANGED`. The first save of a built-in makes its row. |
| Import | `POST …/import` (multipart ZIP) | The package becomes its key's working copy and **its safety check starts in the same transaction**. |
| Check | `POST …/:key/check` | Asks for the safety check of the working copy as it stands. |
| Publish | `POST …/:key/publish` | Teams are offered the working copy from now on. |
| Withdraw | `POST …/:key/withdraw` | Teams stop being offered the version published here: a built-in is offered as it ships again, a template that exists only here is offered to nobody. |
| Discard | `DELETE …/:key` | Deletes the working copy and its history. Refused while a version is published. |
| Download | `GET …/:key/package` | The working copy as a ZIP, or the definition that ships. |

Every screen saves one whole package. The server validates the team as a whole
on every write, so no screen can leave a template half-edited.

## The safety check

Nothing is published unchecked. The check is the one that already vets skills
and apps (`requestCatalogContentReview`, subject kind `agent_package`): the
structural detectors refuse hidden characters, encoded blobs, hidden markup and
credential material, and Jev then judges every text for instructions that
override an agent's rules, send data away, ask for credentials, conceal what
is done, fetch instructions from elsewhere, grant themselves authority, or
redistribute private material.

- `agentPackageSnapshot` is what the check reads: each agent's two texts as
  documents, and every other string, down to a link's purpose, as metadata the
  checker reads as evidence too.
- A clean check is bound to the snapshot's digest. Any edit is a different
  digest and needs its own check.
- `publishAgentTemplate` reads the check again inside its transaction
  (`requireCleanCatalogContentReview`), under the template's row lock, so an
  edit made after the check cannot ride on it.
- An import starts its check by itself. An edit made in the admin is checked
  when the person presses **Run the safety check**.

## Installing a package

`installAgentPackage` (`agent-templates/install.ts`) is the one function behind
a store hire (`hireNessieRecruit`) and a ready-made sub-agent
(`addSubAgentTemplate`). It makes the lead, every agent below it and every link
between them, **or none of them**:

1. The lead is made through `createAgentRecord`, with `membersMayStartChat`
   when a store package declares it, then each agent below it, breadth-first,
   each marked `<key>/<id>` in `Agent.subAgentTemplate` and never with that
   fact.
2. Each link is an ordinary relationship through `upsertAgentSpecialist`.
3. Each agent's two instruction documents are written through the one core
   provisioner.
4. A ready-made sub-agent's lead is then connected to the agent it was added
   to.

If any step fails, every agent this call made is removed with
`removeUnfinishedAgentInstall`, the store install's own teardown, and the
error is returned. A store hire makes its agents shared and team-visible; a
ready-made sub-agent's team is as visible as the agent it was added to. A name
already taken in the team is tried with the lead's name beside it.

A second hire of the same key in a team opens the first and makes nothing.

## From a connected program

`api/src/mcp/tools/agent-templates.ts`. A platform superuser's connection with
`agents_read` gets `nessie_agent_template_list` and `nessie_agent_template_get`;
with `agents_write`, `nessie_agent_template_save` (the whole package, whose
check then starts) and `nessie_agent_template_check`. Anybody else is refused
with `SUPERUSER_REQUIRED` whatever the credential carries. **Publishing,
withdrawing and discarding have no tool**: they are a person's presses in the
admin, as publishing a document is ([paired agents](paired-agents.md#agents)).
The consent screen tells a superuser that Create and change agents also covers
working copies of templates.

## The screens

`/admin/advanced/agent-templates` lists every template with where it is
offered, how many agents it brings and what teams get. **Upload package** and
**New template** are its actions.

`/admin/advanced/agent-templates/:key` is one template, and the review of an
upload. Under the header: what teams get, then the next step where the person
is (run the check, wait for it, publish, or see what it found). Four tabs:

- **Team**: the chart and the agents; each row opens that agent's page.
- **Store text**: the summary, who it is for, and the setup steps or purpose.
- **Safety check**: the check's state, what it found and where, and whether
  each named skill is published.
- **Changes**: the working copy against what teams get, short changes first,
  then each changed text line by line.

`…/:key/agents/:id` and `…/:key/add-agent` hold everything about one agent.

## Not in this version

- A package carries no picture. A hire of a built-in key copies its stock
  portrait; any other agent is drawn like a new agent.
- A package carries no documents beyond the two instruction texts, and no
  checklists, schedules or memories.
- A team's own agent cannot be exported as a package yet.
- The family interface lists its eight built-in helpers by key; a template
  added for families under a new key is not listed there yet.
- Updating agents already hired when a template is republished.

## Verification

- `packages/team-admin/test/agent-templates.test.ts`: the built-ins, the team
  rules, the files round trip, and what the check is given.
- `packages/team-admin/test/agent-templates-db.test.ts` (needs `DATABASE_URL`):
  superuser authority, the working copy reaching nobody, the publish gate bound
  to the checked digest, an imported team hired whole, the failed hire that
  leaves nothing, withdraw and discard.
- `api/test/agent-templates-api.test.ts`: the ZIP round trip and its refusals,
  and the MCP tools as a superuser and as anybody else.
- `admin/test/agent-template-view.test.ts`: the screens' state and edits.

Run them with `DATABASE_URL=… pnpm exec turbo run test:agent-templates
--filter=@nessie/team-admin --filter=@nessie/api --concurrency=1`. The screens
are in the local-only headless `test:e2e:agent-templates` suite.
