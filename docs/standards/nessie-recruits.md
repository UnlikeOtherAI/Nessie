# Nessie recruits — agents Nessie provides for a team to hire

A recruit is an agent definition that ships in code and that a platform
superuser can change without a release ([agent templates](agent-templates.md)).
A person presses **Hire** and it becomes an ordinary shared agent of their
selected team, which the team then owns and edits like any agent it made itself. The first recruit is the
Sales Director. The plan is
[the sales agent in the app](../plans/2026-11-16-sales-agent-in-app.md), part 6.
A family's helpers (Digit, Lingo, Atom, Sage, Coach, Basil, Tick, Clip and
Atlas) are recruits too, offered only in a family ([Audience](#audience)).

## Not a global agent, not a listing

- A [global agent](global-agents.md) is one code-owned row per organisation.
  It cannot hold a Clients role, read client records or own documents, which
  is the job. A recruit is never `systemManaged` and has no `systemSlug`.
- An [Agent Store](agent-store.md) listing is published from a real agent of
  a real team. A recruit needs no publishing team and reaches every
  installation, because its definition is in the repository.

## The definition

`packages/team-admin/src/recruits/registry.ts` holds `NESSIE_RECRUITS` (the
type is `recruits/types.ts`; the family's entries are
`recruits/family/registry.ts`); the wire's keys are `NESSIE_RECRUIT_KEYS` in
`@nessie/schemas`, and a test holds the two lists equal. Each recruit names its
display name, its role, its two instruction texts, the platform skill it works
from (`skillSlug`), the skills that hold that skill's pages (`pageSkillSlugs`),
the interface it is offered in (`interface`), who it is for (`offeredTo`:
`everyone`, `adults` or `supervised`) and from what age (`minimumAge`), the
rows of its setup list (`setupSteps`), the access its job needs (`access`,
[below](#access)) and, optionally, the tool categories it keeps
(`toolCategories`). The Sales Director's
texts are the exported strings of `recruits/sales-director-instructions.ts`,
used as written. Its method lives in the `sales-director` platform skill,
which is an index, and in ten `sales-director-…` skills that hold the pages
the index names: a skill has to
[fit one content check](platform-skills.md#a-skill-fits-one-content-check).
The instructions only say who the agent is, where the method is, and what to
do when the skill cannot be read. Do not restate the skill there.

**What a team is offered is the template of that key.** Every read of a
recruit, from the shelf to a hired agent's setup list, goes through
`resolveOfferedRecruit` and `listOfferedRecruits` (`recruits/offered.ts`):
the version a platform superuser published, else the definition above
([agent templates](agent-templates.md#what-a-team-is-offered)). A superuser
can also publish a recruit that exists in no code at all. The shelf shows the
app's own translated words while they still describe the recruit, and the
template's own name and summary otherwise (`listing`).

## Audience

A recruit names the interface it is offered in, `work` or `family` (the
team's interface: [the family build contract](../plans/2026-11-17-family-teams/build.md#how-family-is-represented)).
`GET /api/v1/agents/recruits` lists only the recruits of the selected team's interface
(`nessieRecruitsOfferedIn`, the team read through `readTeamInterface`), and a
hire of a recruit offered in another interface is `404 RECRUIT_NOT_FOUND`
before anything else is checked, as for a key that does not exist. Work teams can hire the Sales Director or the [Advertising Agent](../testing/advertising-agent.md). Each summary carries `offeredTo` and `minimumAge` for the store to
show; nothing enforces either yet (who a supervised member may talk to is the
member-rules tranche's).

The nine family helpers are defined by their files in
`recruits/family/<name>-instructions.ts`, used as written: their `_FOR`
values `children` and `grownUps` are `supervised` and `adults` here. Each
reads one always-read skill with no page skills, has no setup rows besides the
skill's and its access rows, and keeps the tools of its job (below). A family renames a helper as
any agent is renamed; the key still identifies it.

## Hiring

`hireNessieRecruit` (`recruits/hire.ts`) is the one function behind
`POST /api/v1/agents/recruits/:key/hire`.

- **Authority** is an Agent Store install's: `mayCreateAgentsInSelectedTeam`,
  a person's session in a real team. The team is the session's
  (`tenant.teamId`), never a body or path value. An unknown key is
  `404 RECRUIT_NOT_FOUND`; no team to create in is `403 RECRUIT_HIRE_REFUSED`.
- **Only while its required skills are published.** The Advertising Agent carries its instructions in the package and needs no published skill. Every run of an agent whose
  always-read skill is unavailable is refused (`run-skill-admission.ts`), and
  an index whose pages cannot be read leaves the agent without a method. So a
  new agent is made only while `readRecruitSkillPublication`
  (`recruits/publication.ts`) finds the recruit's skill and every page skill
  with an unrevoked published release. Otherwise the hire is
  `409 RECRUIT_UNAVAILABLE` and nothing is made. The shelf says so to
  everyone; a platform superuser also gets a link to the first skill that is
  missing, the index before its pages.
- **What it makes**, through `createAgentRecord`: `visibility: 'team'`,
  `agentKind: 'shared'`, owned by the hirer, in the selected team, on the
  default model tier, with `recruitKey` set. `systemPrompt` and
  `speakingStyle` carry the two texts, and `ensureCanonicalAgentCore` moves
  them into the agent's canonical `AGENTS.md` and `personality.md`, exactly as
  for an agent made from the form ([agent documents](agent-documents.md)).
  The audit entry is `agent.created` with `recruitKey`.
- **A recruit with a team is hired whole.** A template may give the recruit
  sub-agents of its own. The hire makes the recruit, every agent below it and
  every link between them, or nothing: if any part fails, what this hire made
  is removed (`installAgentPackage`,
  [agent templates](agent-templates.md#installing-a-package)). The sub-agents
  are shared and team-visible like the recruit, owned by the hirer, each on
  the level and tools its template names. The shelf says how many come with
  it, and the answer carries `subAgentCount`.
- **A hire brings what its template carries.** Each agent's settings, tools
  as they were switched, documents and checklists, and its picture in the
  team's portrait style. When the template has an `INSTALL.md` or an
  `IMPORT.md`, both are written into the recruit's Documents, the answer
  carries `afterImport: true`, and the shelf opens the person's direct
  conversation with the recruit and sends the first message as theirs, so the
  recruit goes through both with them
  ([agent templates](agent-templates.md#the-two-notes)). A hire never creates
  a schedule, connects an app or grants a tool.
- **Documents on every hire.** A new hire's instruction documents are written
  as part of the hire. For the team's existing recruit the core provisioning
  still runs, and is idempotent: a complete core is left alone, so an agent
  whose documents were never written gets them on the next press.
- **Skills**: `mode: all_published`, plus the recruit's skill with load mode
  `always` ("Read it at the start of every task")
  ([platform skills](platform-skills.md)). The page skills are not selected:
  the agent reads a page from one when the index sends it there.
- **Portrait**: a new hire copies the recruit's stock portrait in the team's
  portrait style, at no charge; in the Custom style one is drawn and billed to
  the team. A family helper has one portrait for every style, Custom included,
  so none is drawn. The shelf shows the portrait a hire would receive
  ([agent portraits](agent-portraits.md)).
- **Tools**: a recruit without `toolCategories` (the Sales Director) gets no
  tool policy and starts on the ordinary defaults. One with categories gets a
  policy that switches off every ordinary builtin outside them, keeping the
  skill readers (`recruitToolPolicy`, `recruits/tool-policy.ts`). Neither ever
  sets an explicit-grant tool or a lent board tool, on or off: those are the
  recruit's [access](#access), granted by a person. The tutors keep
  `conversation` and `files` (reading a photo of homework); Basil adds
  `knowledge`, `projects`, `web` and `browser`; Tick `knowledge`,
  `email-calendar`, `scheduling` and `team`; Clip `knowledge`, `browser` and
  `scheduling`; Atlas `knowledge`, `web`, `browser`, `scheduling`, `newsletter`
  (it reads the designs; its skill keeps it off campaigns) and `agent-mailbox`.
  `knowledge` is the note each keeps (Meals, Family week, Paperwork, Holidays).
- **Once per team, by its key.** `Agent.recruitKey` is the stored marker; the
  partial unique index `agents_team_recruit_key_live` holds one live agent per
  team and key. The team's hired recruit is the live agent with that key
  (`findHiredRecruitAgent`), whatever it is now called and whatever skills it
  now reads. A second hire returns it with `created: false` only when
  `isAgentAccessibleToActor` permits the reader to open it. This check precedes
  document provisioning and also covers the loser of a concurrent hire.
  Otherwise the hire is `403 RECRUIT_HIRE_REFUSED`, and no documents are written.
  Two presses at once meet the unique index or the team's unique agent name:
  the loser finds the winner's agent by its key and checks the same access.
  If another agent already has the name, the hire is `409 RECRUIT_NAME_TAKEN`
  and nothing is taken over.
- **Deletion frees the key.** Deleting the agent ([agent deletion](../testing/agent-deletion.md))
  sets `deletedAt` and renames the retained row; the row keeps its
  `recruitKey` for history, but the live index and every read ignore a deleted
  agent, so the next hire makes a new Sales Director.

## Access

What a recruit's job needs beyond the tools it keeps, declared on the recruit
(`access`) from one universal catalogue, `NESSIE_RECRUIT_ACCESS` in
`@nessie/schemas`. Each access is a fixed set of builtins
(`NESSIE_RECRUIT_ACCESS_TOOLS`); no tool is in two, so taking one away never
takes part of another.

| Access | Tools | Who may grant it | Family words |
| --- | --- | --- | --- |
| `lists` | `ticket_board_read`, `ticket_list`, `ticket_read`, `ticket_create`, `ticket_update`, `ticket_transition` (lent board tools; the Checklist follows them) | anyone who may edit the agent: its owner, an organisation owner or admin | Keep the family's lists |
| `calendar_read` | `calendar_list`, `calendar_events_list` (with `scope: "team"`, the team's week), `calendar_freebusy` | an organisation owner or admin | See the family's week, as each person shares it |
| `calendar_write` | `calendar_event_create`, `calendar_event_update`, `calendar_event_cancel` | an organisation owner or admin | Change a calendar entry when its owner says so |
| `browser` | `browser_open`, which every browser verb follows | an organisation owner or admin | Use websites for you in a browser |
| `email_read` | `gmail_search`, `gmail_thread_read`, `gmail_message_read`, `gmail_attachment_read` | an organisation owner or admin | Read your email when you ask it to |
| `email_subscribers` | `email_subscribers_send`; granting it first turns the agent's own mailbox on to send, as the granter ([agent email subscribers](agent-email-subscribers.md)) | an organisation owner or admin | Email its finds to family members who switch them on |

Basil declares `lists`, `calendar_read` and `browser`; Tick `calendar_read`,
`calendar_write` and `lists`; Clip `browser` and `email_read`; Atlas `browser`
and `email_subscribers`. The tutors and
the Sales Director declare none: the Sales Director keeps its own rows,
unchanged.

- **"Who may grant" is the hand path's rule** (`NESSIE_RECRUIT_ACCESS_GRANTER`).
  An explicit-grant tool is an organisation owner's or admin's, as the
  protected switch's route (`PATCH /api/v1/integrations/mcp/tools/…/policy-targets/…`)
  requires; a lent board tool is anyone's whom `assertAgentEditAuthority` lets
  edit the agent, as the Access tab's switch requires.
- **Shown before the hire.** `GET /api/v1/agents/recruits` gives each recruit its
  `access`, with `canGrant`: whether this reader's hire would grant it (the
  hirer owns the new agent, so whoever may hire may grant `lists`).
- **Granted with the press, as the person.** `POST /api/v1/agents/recruits/:key/hire`
  takes `{ access: [...] }`, what the person saw and confirmed. After the
  hire the route calls `grantConfirmedRecruitAccess`
  (`api/src/services/nessie-recruit-access.ts`) for each one: the recruit
  must declare it and the person must be allowed it, or it is left for its
  setup row; a refusal never undoes the hire. The hire itself
  (`hireNessieRecruit`) still grants nothing.
- **Given later or taken away** with `PUT /api/v1/agents/recruits/agents/:agentId/access/:access`
  `{ enabled }`, which answers the new setup list. `setNessieRecruitAccess`
  checks the same rule and writes through the writer the hand path uses:
  `setAgentExplicitToolAccessEntries` for an explicit grant (registering the
  builtins' registry rows first), `setAgentToolPolicyKeys` for `lists`. An
  access the recruit does not declare is `404 RECRUIT_ACCESS_NOT_DECLARED`; a
  person who may not grant it is `403 RECRUIT_ACCESS_REFUSED`; an agent of
  another team or one they cannot reach is `404 AGENT_NOT_FOUND`.
- **Audited** like the batch grant: one `agent.tool_policy.batch_set` entry
  per change, naming the person, with `recruitAccess`, `recruitKey`,
  `enabled` and the tool ids; `agent.updated` is published to the agent's
  scopes.
- **What `lists` reaches.** The lent board tools work on a person's turn in a
  conversation of the project the agent is in, as that person
  ([global agents](global-agents.md#bounded-ordinary-agent-project-collaboration)): a project
  channel it is bound to, or a person's own chat with it, which lives in the
  team's own project (a family's lists are there). Another project, another
  team and a project the person cannot open are refused; board
  administration stays where it was.
- **Purchases stay with a person, by the helper's rule, not by the
  platform.** With `browser` granted, a write on a site the browser is not
  signed in to asks a person (the cross-origin gate), but a click on the
  signed-in shop's own order button is not gated
  ([cloud browsers §7.1](../plans/2026-09-02-browserbase-cloud-browsers.md),
  [financial guidance](financial-guidance.md)). Basil's instructions and its
  skill require a parent's yes on that exact basket, total and delivery time,
  asked on a card. `worker/test/helper-purchase-gate.test.ts` pins all three.

## Where a person meets it

- **Home**: the **Provided by Nessie** shelf in Admin → Agents → Agent Store
  (`AgentStoreProvided.tsx`), below the published catalogue when browsing. Each
  recruit has a card with its job, what happens after hiring ("After hiring,
  you choose where it works and what it may use. It answers customers only on
  channels you add it to.") and **Hire**; while its skill is not published the
  card says the recruit is not available yet instead. Once the team has it,
  the card opens the agent if the reader has access. Otherwise it offers no
  agent link or Hire button and explains how to request access; the response
  sets `hireAccessRequired: true` and withholds `hiredAgentId`.
  The shelf has loading and error-with-retry states.
  `GET /api/v1/agents/recruits` answers, per recruit, `available`, whether the team has
  it, whether the reader may hire, and `skillReview` for a superuser.
- **Search**: the store's search covers the recruits too: a query that their
  name or job contains ("sales") shows the card above the published results,
  with the same Hire or Open.
- **Doorways**: `HireRecruitDoorway` (`components/features/recruits/RecruitSetupList.tsx`)
  shows in a Clients channel's agent picker whenever the channel has no agent
  that drafts or replies and the team can still hire a recruit; the website
  chat's "Who answers" step reaches it through the same picker. It opens
  `/admin/agent-store?forChannel=<endpoint>`. The shelf uses that channel only
  once it is one of the selected team's channels whose agents the person
  manages; after the hire it returns to `/comms/accounts/<endpoint>?hired=<agent>`,
  where the picker preselects the new agent (only when the server offers it
  as a candidate there) with "The Sales Director is hired. Give it a role on
  this channel."
- **Setup**: the hired agent's About page shows **Getting started**
  (`RecruitSetupList`), read from `GET /api/v1/agents/recruits/agents/:agentId/setup`.
  An access row has a switch for a reader who may give or take it, saved on
  press.
- **Access before the hire**: the shelf lists a recruit's access under its
  summary ("Hiring it also lets it:"), each one this reader cannot give marked
  for a team owner or admin; Hire grants the rest.
- **In a family**: Helpers › Add a helper lists the access in family words in
  a question before the helper is added ("Basil will be able to:"); each
  helper's card shows "What Basil may do", with a switch for a parent
  (`admin/src/family/helpers`, `HelperAccess.tsx`). A grown-up who is not a
  parent adds the helper without what only a parent may allow, and is told so.

## Setup

`readNessieRecruitSetup` (`recruits/setup.ts`) reads every row from the
store that decides it and stores nothing. A recruit lists only the rows in its
`setupSteps`, then one `access` row per access it declares, then the
superuser's skill row; a recruit with no steps (a family helper) reads none of
the stores below, only the agent's own tool policy. The agent must be in the selected
team and reachable through `isAgentAccessibleToActor`; otherwise the answer is
`404 AGENT_NOT_FOUND`. An agent without a known `recruitKey` answers
`recruitKey: null` and no rows.

Each row carries `canAct`: whether this reader can do the step. A reader who
can gets a link to the exact control; a reader who cannot gets a sentence
naming who can ("Ask a team owner or admin to allow research for this agent")
and no link.

| Row | Done when | Who can | Opens |
| --- | --- | --- | --- |
| `project_channel` | the agent is bound to a live standard room of one of the team's projects (not a channel root) | an organisation owner or admin | that room, else Projects |
| `clients_role` | it has a role on a connected Clients channel of the team whose authority still holds, judged by `isCommsAgentRoleAuthorized`, the check the channel's page uses; a lapsed role is `needsRenewal` | a manager of that channel (an admin with its `manager` grant) | that channel, else Channels |
| `research` | the research service's own access read says the agent holds the team's bundle; `available` is false while the team has no research service | an organisation owner or admin | the research service's Agents tab, or its Connect tab while research is off for the team |
| `client_records_connected` | the team has a CRM choice (`CommsCrmAuthority`) | `canConfigureTeamCrm` | Clients › CRM settings |
| `client_records` | the agent holds `clients_crm_read` and the team's records are connected | an organisation owner or admin | the agent's Access tab at `#agent-tool-clients_crm_read`, which opens the tool's group and scrolls to it |
| `access` | the agent holds every tool of that access, read as the worker reads it (`recruitAccessHeld`) | `NESSIE_RECRUIT_ACCESS_GRANTER` ([Access](#access)) | nothing: the row's own switch gives or takes it |
| `skill_published` | shown only to a platform superuser, and only while the recruit's skill or one of its page skills is not published | the superuser | the first of those skills that is not published, in Admin → Skills |

While the list loads or fails it keeps its section, with a skeleton or an
error and Retry. Once every row is done the list is replaced by one line,
"Ready. Open its project conversation to give it work.", shown once per
viewer (remembered in that browser only).

## No MCP tool

Hiring is done by a person in the admin, as a deliberate decision. A program
may be lent `agents_write` to create agents and give them sub-agents
([paired agents](paired-agents.md#agents)), and that scope hires no recruit:
a recruit takes its place on a Clients channel and in the team's records, which
is the team's to decide. `clients_write` is for the team's Clients data and
adds no agent. There is no `nessie_recruit_hire` tool. A platform superuser's
connection can read and save the templates recruits are offered from
([agent templates](agent-templates.md#from-a-connected-program)); that changes
what is offered, and still hires nothing.

## Verification

- `packages/team-admin/test/nessie-recruits-registry.test.ts` — the registry
  matches the wire and the instruction file.
- `packages/team-admin/test/nessie-recruits-hire-db.test.ts` (needs
  `DATABASE_URL`) — the hire, its key, documents and skill choice, no explicit
  grant, a second hire after a rename, the unpublished-skill refusal, the
  refusal while one page skill is unpublished, the retry that finishes the
  documents, deletion freeing the key, another team,
  the refusals and each setup row with who may do it.
- `admin/test/recruit-setup-view.test.ts` — each row's state, actionability
  and destination, the ready line, and the doorway's channel round trip.
- `packages/team-admin/test/family-helpers-db.test.ts` (needs `DATABASE_URL`)
  — each interface's shelf, the refused hire across interfaces, a family
  helper's texts, undrawn portrait and tool policy, and the Sales Director
  unchanged. The family gates are listed in
  [family helpers](../testing/focused-gates/family-helpers.md).
- Access: `packages/team-admin/test/nessie-recruit-access.test.ts`,
  `api/test/nessie-recruit-access-db.test.ts` and the worker suites in
  [family helper tools](../testing/focused-gates/family-helper-tools.md).

Run them through Turbo: `pnpm exec turbo run test --filter=@nessie/team-admin`
and `--filter=@nessie/admin`.
