# Nessie recruits — agents Nessie provides for a team to hire

A recruit is an agent definition that ships in code. A person presses **Hire**
and it becomes an ordinary shared agent of their selected team, which the team
then owns and edits like any agent it made itself. The first recruit is the
Sales Director. The plan is
[the sales agent in the app](../plans/2026-11-16-sales-agent-in-app.md), part 6.

## Not a global agent, not a listing

- A [global agent](global-agents.md) is one code-owned row per organisation.
  It cannot hold a Clients role, read client records or own documents, which
  is the job. A recruit is never `systemManaged` and has no `systemSlug`.
- An [Agent Store](agent-store.md) listing is published from a real agent of
  a real team. A recruit needs no publishing team and reaches every
  installation, because its definition is in the repository.

## The definition

`packages/team-admin/src/recruits/registry.ts` holds `NESSIE_RECRUITS`; the
wire's keys are `NESSIE_RECRUIT_KEYS` in `@nessie/schemas`, and a test holds
the two lists equal. Each recruit names its display name, its role, its two
instruction texts, the platform skill it works from (`skillSlug`) and the
skills that hold that skill's pages (`pageSkillSlugs`). The Sales Director's
texts are the exported strings of `recruits/sales-director-instructions.ts`,
used as written. Its method lives in the `sales-director` platform skill,
which is an index, and in ten `sales-director-…` skills that hold the pages
the index names: a skill has to
[fit one content check](platform-skills.md#a-skill-fits-one-content-check).
The instructions only say who the agent is, where the method is, and what to
do when the skill cannot be read. Do not restate the skill there.

## Hiring

`hireNessieRecruit` (`recruits/hire.ts`) is the one function behind
`POST /api/recruits/:key/hire`.

- **Authority** is an Agent Store install's: `mayCreateAgentsInSelectedTeam`,
  a person's session in a real team. The team is the session's
  (`tenant.teamId`), never a body or path value. An unknown key is
  `404 RECRUIT_NOT_FOUND`; no team to create in is `403 RECRUIT_HIRE_REFUSED`.
- **Only while its skills are published.** Every run of an agent whose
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
- **Documents on every hire.** The core provisioning runs for a new agent and
  for the team's existing one alike, before the hire answers. It is
  idempotent: a complete core is left alone, so a hire that failed after the
  agent committed finishes its documents on the next press.
- **Skills**: `mode: all_published`, plus the recruit's skill with load mode
  `always` ("Read it at the start of every task")
  ([platform skills](platform-skills.md)). The page skills are not selected:
  the agent reads a page from one when the index sends it there.
- **Portrait**: a new hire copies the recruit's stock portrait in the team's
  portrait style, at no charge; in the Custom style one is drawn and billed to
  the team. The shelf shows the portrait a hire would receive
  ([agent portraits](agent-portraits.md)).
- **Tools**: the hire writes no tool policy, so the agent starts on the
  ordinary defaults. It never sets an explicit-grant tool. Research, client
  records and the rest are granted by a person, where they always are, and
  the setup list names each one.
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
  `GET /api/recruits` answers, per recruit, `available`, whether the team has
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
  (`RecruitSetupList`), read from `GET /api/recruits/agents/:agentId/setup`.

## Setup

`readNessieRecruitSetup` (`recruits/setup.ts`) reads every row from the
store that decides it and stores nothing. The agent must be in the selected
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
| `skill_published` | shown only to a platform superuser, and only while the recruit's skill or one of its page skills is not published | the superuser | the first of those skills that is not published, in Admin → Skills |

While the list loads or fails it keeps its section, with a skeleton or an
error and Retry. Once every row is done the list is replaced by one line,
"Ready. Open its project conversation to give it work.", shown once per
viewer (remembered in that browser only).

## No MCP tool

Hiring is done by a person in the admin, as a deliberate decision. No
paired-agent scope reaches agents in general ([paired agents](paired-agents.md)):
`clients_write` is for the team's Clients data, and lending it must not let a
program add agents to the team. There is no `nessie_recruit_hire` tool.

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

Run them through Turbo: `pnpm exec turbo run test --filter=@nessie/team-admin`
and `--filter=@nessie/admin`.
