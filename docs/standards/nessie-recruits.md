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
instruction texts and the platform skill it works from. The Sales Director's
texts are the exported strings of `recruits/sales-director-instructions.ts`,
used as written. Its method lives in the `sales-director` platform skill;
the instructions only say who the agent is, where the method is, and what to
do when the skill cannot be read. Do not restate the skill there.

## Hiring

`hireNessieRecruit` (`recruits/hire.ts`) is the one function behind
`POST /api/recruits/:key/hire` and the paired-agent tool `nessie_recruit_hire`.

- **Authority** is an Agent Store install's: `mayCreateAgentsInSelectedTeam`,
  a person's session in a real team. The team is the session's
  (`tenant.teamId`), never a body or path value. An unknown key is
  `404 RECRUIT_NOT_FOUND`; no team to create in is `403 RECRUIT_HIRE_REFUSED`.
- **What it makes**, through `createAgentRecord`: `visibility: 'team'`,
  `agentKind: 'shared'`, owned by the hirer, in the selected team, on the
  default model tier. `systemPrompt` and `speakingStyle` carry the two texts,
  and `ensureCanonicalAgentCore` moves them into the agent's canonical
  `AGENTS.md` and `personality.md`, exactly as for an agent made from the form
  ([agent documents](agent-documents.md)). The audit entry is `agent.created`
  with `recruitKey`.
- **Skills**: `mode: all_published`, plus the recruit's skill with load mode
  `always` ("Read it at the start of every task"). A slug the installation
  does not hold yet is kept as an unavailable choice and binds when it exists
  ([platform skills](platform-skills.md)).
- **Tools**: the hire writes no tool policy, so the agent starts on the
  ordinary defaults. It never sets an explicit-grant tool. Research, client
  records and the rest are granted by a person, where they always are, and
  the setup list names each one.
- **Once per team.** The team's hired recruit is the live, team-visible,
  shared agent whose skill choices read the recruit's skill at the start of
  every task (`recruitAgentWhere`). A second hire returns it with
  `created: false`, and the admin opens it. Two presses at once meet the
  team's unique agent name: the loser finds the winner's agent and returns
  it. If another agent already has the name, the hire is
  `409 RECRUIT_NAME_TAKEN` and nothing is taken over.
- If a person switches the skill's "Read it at the start of every task" off,
  the agent stops being recognised as the recruit; its setup list disappears
  and a later hire makes a new agent once the name is free. There is no
  stored marker. A durable recruit column would need a migration and is not
  built.

## Where a person meets it

- **Home**: the **Provided by Nessie** shelf in Admin → Agents → Agent Store
  (`AgentStoreProvided.tsx`), above the agents that come with Nessie. Each
  recruit has a card with its job and **Hire**; once the team has it, the
  card opens the agent instead. `GET /api/recruits` answers which recruits
  the team already has and whether the reader may hire.
- **Doorways**: `HireRecruitDoorway` (`components/features/recruits/RecruitSetupList.tsx`)
  links to the shelf from the empty state of a Clients channel's agent picker
  and from the website chat's "Who answers" step.
- **Setup**: the hired agent's About page shows **Getting started**
  (`RecruitSetupList`), read from `GET /api/recruits/agents/:agentId/setup`.

## Setup

`readNessieRecruitSetup` (`recruits/setup.ts`) reads every row from the
store that decides it and stores nothing. The agent must be in the selected
team and reachable through `isAgentAccessibleToActor`; otherwise the answer is
`404 AGENT_NOT_FOUND`. An agent that is not a hired recruit answers
`recruitKey: null` and no rows.

| Row | Done when | Opens |
| --- | --- | --- |
| `project_channel` | the agent is bound to a live standard room of one of the team's projects (not a channel root) | that room, else Projects |
| `clients_role` | it has a row on a Clients channel of the team that is not disconnected | that channel, else Channels |
| `research` | the research service's own access read says the agent holds the team's bundle; `available` is false while the team has no research service | the research service's Agents tab |
| `client_records` | the agent holds `clients_crm_read` | the agent's Access tab |
| `skill_published` | shown only to a platform superuser, and only while the skill has no published release | the skill in Admin → Skills |

The list disappears once every row is done. Each row is a link the person
follows; nothing is ticked on the list itself.

## The paired-agent tool

`nessie_recruit_hire` (`api/src/mcp/tools/recruits.ts`) takes
`recruit: "sales-director"` and returns the hire's result with its setup
rows. It needs `clients_write`: a recruit is made to work the team's Clients
channels, and no scope reaches agents in general. The granting person's own
right to add an agent to the connection's team stays the ceiling
([paired agents](paired-agents.md)).

## Verification

- `packages/team-admin/test/nessie-recruits-registry.test.ts` — the registry
  matches the wire and the instruction file.
- `packages/team-admin/test/nessie-recruits-hire-db.test.ts` (needs
  `DATABASE_URL`) — the hire, its documents and skill choice, no explicit
  grant, a second hire, another team, the refusals and each setup row.
- `admin/test/recruit-setup-view.test.ts` — each row's state and destination.

Run them through Turbo: `pnpm exec turbo run test --filter=@nessie/team-admin`
and `--filter=@nessie/admin`.
