# Agent templates — the agents Nessie offers, edited without a release

An agent template is a **package**: one lead agent and the sub-agents it works
with, each with everything that sets it up. Nessie's own shelf in the Agent
Store ([Nessie recruits](nessie-recruits.md)) and the ready-made sub-agents on
every agent's Sub-agents tab
([specialist teams](specialist-teams.md#ready-made-sub-agents)) are published
templates. A platform superuser changes one in **Admin → Super users → Agent
templates**, or from a connected program, and teams get the change when it is
published. No release is involved.

A package is also how an agent travels. Anybody who may publish an agent to the
Agent Store can download it, with its sub-agents, as a package ZIP from the
agent's page; a superuser uploads that ZIP as a template.

The home is the Agent templates page. Its doorways are the Super users menu;
**Advanced → Download as a package** on an agent's page; and, for what a
template produces, the store shelf and the Sub-agents tab, which read the
published template.

## The package

`AgentPackageSchema` (`packages/schemas/src/agent-package.ts`) is the one shape.
It is imported from `@nessie/schemas/agent-packages`, a subpath outside the
index the admin reads at startup, so only the screens that use it download it
([the bundle budget](build-and-release.md#hosted-admin-delivery-and-the-bundle-budget)).
It is strict. It carries what an agent **is** and how it is set up, and has
nowhere to put a person, a team, a credential, a grant, a conversation or
anything an agent gathered while working (a memory, a record, a table row).

| Field | Meaning |
| --- | --- |
| `key` | What a hire is marked with: `Agent.recruitKey` for a store agent, `Agent.subAgentTemplate` for a ready-made sub-agent. |
| `placement` | `store`: hired by a team from the Agent Store. `sub_agent`: added to one agent on its Sub-agents tab. |
| `interface`, `offeredTo`, `minimumAge` | Which teams' store shelf lists it, and who it is meant for. A ready-made sub-agent is offered in every team. |
| `summary` | The sentence a person reads before taking it. |
| `purpose` | `sub_agent` only: what the agent it is added to reads in its roster. |
| `setupSteps` | `store` only: the lead's setup rows, from the closed list in `AGENT_PACKAGE_SETUP_STEPS`. |
| `install`, `afterImport` | The two notes: `INSTALL.md` and `IMPORT.md` (below). |
| `lead`, `agents`, `team` | The agents, which one a person hires, and who hands work to whom with what purpose. |

Each agent has `name`, `role`, `instructions` (its `AGENTS.md`) and
`personality` (its `personality.md`), and optionally:

- **Model.** `level` and `thinking`. `lowest` is the cheapest level the person
  adding it may choose. A named level is used only when that person may choose
  it, and Thinking only where that level offers it; otherwise the agent gets
  the default. A package states a wish and never lifts an agent past what its
  hirer could pick (`packageAgentTier`, `packageAgentThinking`). A person's own
  model never travels.
- **Settings.** `settings`: reasoning effort, context strategy, whether it
  keeps checklists, its voice, run limits and the credits a run may spend.
  Checklists keep their owner-or-admin gate on the receiving side.
- **Tools.** Either `toolCategories` (only those categories stay on) or `tools`,
  the ordinary tools exactly as they were switched: `on` and `off`. `apps` are
  the connected apps it used, by catalogue key, with the tools of each. A team
  that has the app connected gets those tools on and the app's other
  default-on tools off; nothing is connected for it. `needs` names what it
  held only by a person's grant. **No package sets a tool that needs a
  person's explicit grant**, and no id of one team's records travels.
- **Skills.** `skill` and `pageSkills`, or `skillPolicy`: its skills exactly as
  chosen. A hire waits until every skill an agent reads at every start is
  published (`readPackageSkillPublication`).
- **Documents.** `documents`: the published text documents in its own
  Documents, each with its folders, title and role.
- **Checklists.** `checklists`: its shared, active to-do templates.
- `portraitBackground`: the colour behind its picture.

`agentPackageProblems` says what is wrong with a package in sentences a person
can act on, and the schema refuses the same things: every agent is reached
from the lead, nobody hands work to the lead, nothing loops, names are unique,
the team is at most `AGENT_PACKAGE_MAX_DEPTH` levels deep with at most
`AGENT_PACKAGE_MAX_AGENTS` agents, tools and skills are each listed one way,
and the texts fit in 4 MiB together.

### The two notes

- **`INSTALL.md`** (`install`): what a person has to connect or supply before
  the agents work as they did, such as an app, a mailbox, a computer or a key.
  For people. It never holds a key or a password.
- **`IMPORT.md`** (`afterImport`): what the lead does and talks through with
  the person who added it, in their first conversation. **Schedules live
  here.** A schedule needs a person's authority and a place to post, which
  only the receiving team can give, so a package never creates one: the note
  lists each schedule with its time rule, time zone and instruction, and the
  lead sets up the ones the person agrees to with its own scheduling tools.

A hire writes both notes into the lead's Documents. When a new store hire came
with either, the hire answers `afterImport: true` and the shelf opens the
person's direct conversation with the lead and sends the opening message as
theirs, in their language, through the door every first message takes
(`useFirstAgentConversation`); the hire notice says Nessie sent it for them. The agent reads the two documents and goes
through them. A ready-made sub-agent gets its notes in its documents only.

### As files and as a ZIP

`agentPackageFiles` and `agentPackageFromFiles`
(`packages/team-admin/src/agent-templates/package-files.ts`) write and read a
package as text files:

```
package.json                          everything structured; no text a person edits
README.md                             for people; not read back
INSTALL.md, IMPORT.md                 the two notes
agents/<id>/AGENTS.md                 the agent's instructions
agents/<id>/personality.md            its personality, when it has one
agents/<id>/documents/<path>.md       a document, in its folders
agents/<id>/checklists/<name>.md      a checklist: "# name", then "## step" for each step
agents/<id>/portrait/<style>.<type>   its picture: a house style's name, or "own"
skills/<slug>/skill.json, *.md        the files of a skill its agents use
```

A file the manifest does not account for is refused, never ignored. Skill
files and pictures sit beside the package in the ZIP and are not part of it:
a skill belongs to the installation's skill library and a picture to its file
store. `AgentPackageArchive` is the three together.

`api/src/services/agent-package-archive.ts` reads an upload
(`<key>.nessie-agent.zip`) as untrusted bytes: 64 MiB at most and no more than
the deployment's upload limit, every entry inflated under a limit, checked as
a logical path, text decoded as strict UTF-8, nothing written to disk. It
accepts a ZIP made by compressing the package's folder and ignores what a
desktop adds beside the files (`__MACOSX/`, `.DS_Store`).

## Exporting an agent

`exportAgentPackage` (`agent-templates/export.ts`) makes a package from a
team's own agent: **Advanced → Download as a package** on its page, or
`nessie_agent_package_export`. The dialog first shows what the download would
hold and what would stay behind (`GET /api/v1/agents/:agentId/package/summary`),
then downloads the ZIP (`GET /api/v1/agents/:agentId/package`).

- **Authority.** `resolveAgentPublishAuthority`, the Agent Store's own: the
  agent is in the selected team, the person may change it and read its
  Documents, and it is not built in, a helper, an external product or bound to
  one computer.
- **The team.** Every sub-agent it hands work to (`AgentSpecialist`, enabled),
  breadth-first, two levels deep, twelve agents. A sub-agent this person may
  not export is left out; one they cannot open is never named.
- **Each agent** is read through the functions the Agent Store publishes with:
  its two instruction texts as the person may read them, `agentReachedApps`,
  `agentGrantNeeds`, `loadSourceDocuments`, `loadSourceChecklists`, its skill
  policy, its settings, and its tool policy with every protected key stripped.
- **What stays behind**, each named in the dialog: a document learned from a
  private conversation, a file that is not text, one too long, the picture
  when it cannot be read, and a text that names an id of this team's records.
  Memories, conversations, runs, exact scheduled messages a person saved and
  every record never travel.
- **The notes.** A document called `INSTALL.md` or `IMPORT.md` at the top of
  the lead's Documents is the package's note, and is not exported as a
  document. A hire puts both there, so an agent hired from a package goes back
  into one with the notes it has now, and the lead's Documents are where a
  person keeps notes they wrote themselves. When the lead has none, the note
  is written for it (`export-notes.ts`): `INSTALL.md` from the apps and grants
  each agent had, `IMPORT.md` from its eligible team-wide triggers and the
  exporter's eligible private triggers. The same selection applies when
  appending a `## Schedules` section to the lead's own `IMPORT.md`. An
  existing section is kept. A superuser can edit both notes on the template
  before publishing. See [trigger visibility](trigger-visibility.md).
- **The key.** An agent hired from a template goes back under that template's
  key with its listing, so exporting a hired Sales Director and uploading it
  updates the Sales Director. Any other agent gets a key from its name.

There is no export editor yet. What a download holds is everything above.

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
| List, read | `GET /api/v1/agents/agent-templates`, `GET …/:key` | Built-ins in shelf order, then what was added here; the working copy, what teams get, the check, each skill's publication and the template's pictures. |
| Save | `PUT …/:key` | Writes the whole package as the working copy under the revision it was read at. A stale revision is `409 AGENT_TEMPLATE_CHANGED`. The first save of a built-in makes its row. |
| Import | `POST …/import` (multipart ZIP) | The package becomes its key's working copy and **its safety check starts in the same transaction**. Its skills go into the skill library and its pictures are kept. The answer says what was done with each. |
| Check | `POST …/:key/check` | Asks for the safety check of the working copy as it stands. |
| Publish | `POST …/:key/publish` | Teams are offered the working copy from now on, and the pictures still missing are drawn. |
| Withdraw | `POST …/:key/withdraw` | Teams stop being offered the version published here: a built-in is offered as it ships again, a template that exists only here is offered to nobody. |
| Discard | `DELETE …/:key` | Deletes the working copy and its history. Refused while a version is published. |
| Download | `GET …/:key/package` | The working copy as a ZIP, or the definition that ships, with its skills' files and the pictures that came with it. |

Every screen saves one whole package. The server validates the team as a whole
on every write, so no screen can leave a template half-edited.

### Skills

A skill is the installation's, never a package's
([platform skills](platform-skills.md)). A downloaded package carries the
files of every skill its agents were set to use, read from the library: the
published version, and for a superuser's download of a template also a draft
nobody has published. A team member's download of their own agent never
carries a draft, which is a superuser's working copy. An
upload puts them back the way every other import does (`importPackageSkills`):
a slug that is new here becomes an **unpublished draft** with its own check
and publishing still ahead, and a slug already here is **never changed**,
whatever the package holds. The upload's answer says which was which. The
template's Safety check tab lists every skill that is not published and says
whether a hire waits for it.

### Pictures

A template is a shop agent, so its pictures follow the shop's rule
([agent portraits](agent-portraits.md)): one per house style, drawn once and
copied free into every team that hires it (`agent-templates/portraits.ts`,
`AgentTemplatePortrait`).

- A package brings the picture each agent had: in the house style it was drawn
  in, or as `own` when it is in none (an uploaded picture, or a custom style).
- **Publishing draws every house style an agent still lacks**, as queued
  `agent_portraits.draw` jobs with a `template` target, billed to the
  publishing superuser's team. A built-in lead's shipped stock counts.
- A hire takes the template's picture in its team's style; else a built-in
  lead's shipped stock; else the `own` picture, recorded as uploaded so no
  restyle replaces it; else it is drawn like any new agent
  (`givePackagePortraits`).
- A download carries the pictures that came in a package. The ones Nessie drew
  stay behind and are drawn again wherever the package is published next.

## The safety check

Nothing is published unchecked. The check is the one that already vets skills
and apps (`requestCatalogContentReview`, subject kind `agent_package`): the
structural detectors refuse hidden characters, encoded blobs, hidden markup and
credential material, and Jev then judges every text for instructions that
override an agent's rules, send data away, ask for credentials, conceal what
is done, fetch instructions from elsewhere, grant themselves authority, or
redistribute private material.

- **A package is checked in parts.** The checker reads a subject whole or not
  at all: evidence larger than one request to the decision model
  (`DECISION_QUESTION_MAX_BYTES`) answers `oversized`, which is final. A team
  with its documents is far larger, so `agentPackageParts`
  (`agent-templates/review.ts`) makes it a set of subjects that each fit: the
  team with the two notes, each agent's settings, and each agent's texts in
  groups. A text longer than one request is read in overlapping pieces. Every
  part carries enough of the team to be understood alone.
- Each part is an ordinary content review of the template, bound to the part's
  digest (`agent-templates/check.ts`). A part an edit did not touch keeps its
  clean check. The package is clean only when every part is, and the page
  shows one state: its worst part's.
- `publishAgentTemplate` reads every part's check again inside its transaction
  (`requireCleanPackageCheck`), under the template's row lock, so an edit made
  after the check cannot ride on it.
- An import starts its check by itself. An edit made in the admin is checked
  when the person presses **Run the safety check**.
- Skills are checked where they are published, not here. Pictures are not
  checked: the superuser sees them on the agent's page.

## Installing a package

`installAgentPackage` (`agent-templates/install.ts`) is the one function behind
a store hire (`hireNessieRecruit`) and a ready-made sub-agent
(`addSubAgentTemplate`). It makes the lead, every agent below it and every link
between them, **or none of them**:

1. The lead is made through `createAgentRecord`, then each agent below it,
   breadth-first, each marked `<key>/<id>` in `Agent.subAgentTemplate`, with
   its settings, tools and skills as the hirer may have them.
2. Each link is an ordinary relationship through `upsertAgentSpecialist`.
3. Each agent's two instruction documents are written through the one core
   provisioner, then its documents and checklists, and for the lead the two
   notes, through the writers an Agent Store install uses
   (`agent-store/install/content.ts`).
4. A ready-made sub-agent's lead is then connected to the agent it was added
   to.

If any step fails, every agent this call made is removed with
`removeUnfinishedAgentInstall`, the store install's own teardown, and the
error is returned. A store hire makes its agents shared and team-visible; a
ready-made sub-agent's team is as visible as the agent it was added to. A name
already taken in the team is tried with the lead's name beside it. An agent in
no team keeps its instructions only.

A second hire of the same key in a team opens the first and makes nothing.

## From a connected program

`api/src/mcp/tools/agent-templates.ts`. A platform superuser's connection with
`agents_read` gets `nessie_agent_template_list` and `nessie_agent_template_get`;
with `agents_write`, `nessie_agent_template_save` (the whole package, whose
check then starts) and `nessie_agent_template_check`. Anybody else is refused
with `SUPERUSER_REQUIRED` whatever the credential carries.
`nessie_agent_package_export` (`agents_read`) returns one of the team's own
agents as a package, to anybody who may publish that agent. **Publishing,
withdrawing and discarding have no tool**: they are a person's presses in the
admin, as publishing a document is ([paired agents](paired-agents.md#agents)).
Pictures and skill files travel only in a ZIP. The consent screen tells a
superuser that Create and change agents also covers working copies of
templates.

## The screens

`/admin/advanced/agent-templates` lists every template with where it is
offered and what teams get. **Upload package** and **New template** are its
actions.

`/admin/advanced/agent-templates/:key` is one template, and the review of an
upload. Under the header: what teams get, then the next step where the person
is (run the check, wait for it, publish, or see what it found), and once after
an upload what it did with the package's skills and pictures. Five tabs:

- **Team**: the chart and the agents, with what each comes with; each row
  opens that agent's page.
- **How it is offered**: the summary, who it is for, and the setup steps or
  purpose.
- **After it is added**: the two notes.
- **Safety check**: the check's state, what it found and in which text, and
  each skill that is not published.
- **Changes**: the working copy against what teams get, short changes first,
  then each changed text line by line.

`…/:key/agents/:id` and `…/:key/add-agent` hold everything about one agent.
The form edits its name, job, links, two texts, level, and its tools and skill
when they are listed the simple way. What else it comes with (pictures,
settings, tools as switched, skills as chosen, documents, checklists) is read
there and changed where it came from: on the agent it was downloaded from, or
in the package's files.

An agent's page has **Advanced → Download as a package** for whoever may
change it.

## Not in this version

- An export editor: choosing what goes into a download, and scanning it,
  before it is made.
- Files that are not text (a PDF, a picture, a spreadsheet) in an agent's
  documents. The safety check cannot read them, so they stay behind.
- Editing a template's documents, checklists and exact tools on the screen.
- Bringing a package straight into a team without a superuser publishing it.
- Naming a team table, a board or a channel a text refers to by id. The
  download says which text mentions an id; it does not rewrite it.
- The family interface lists its eight built-in helpers by key; a template
  added for families under a new key is not listed there yet.
- Updating agents already hired when a template is republished.

## Verification

- `packages/team-admin/test/agent-templates.test.ts`: the built-ins, the team
  rules, the files round trip with every kind of text, the parts a large
  package is checked as, skills and pictures beside the package, and the notes
  an export writes.
- `packages/team-admin/test/agent-templates-db.test.ts` (needs `DATABASE_URL`):
  superuser authority, the working copy reaching nobody, the publish gate bound
  to every part's check, an imported team hired whole, the failed hire that
  leaves nothing, withdraw and discard, and a full package uploaded, published,
  hired with its settings, documents, checklist, notes and picture, then
  exported again from the hired agent.
- `api/test/agent-templates-api.test.ts`: the ZIP round trip with skill files
  and pictures and its refusals, and the tools as a superuser and as anybody
  else.
- `admin/test/agent-template-view.test.ts`: the screens' state and edits.

Run them with `DATABASE_URL=… pnpm exec turbo run test:agent-templates
--filter=@nessie/team-admin --filter=@nessie/api --concurrency=1`. The screens
are in the local-only headless `test:e2e:agent-templates` suite.
