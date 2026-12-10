# Agents and automation

Area `AG`. Plan step 2 moves agent search to the server, replacing the
browser's whole-list filtering. Everything else is baseline. The plan does not
keep "what an agent did, as a view on a ticket"
([promises not kept](../overview.md#promises-this-plan-does-not-keep)).
Trigger identity belongs to the permissions track and to the session making
every trigger carry its requester; this protocol relies on that record.
Shared rules are in [common.md](common.md).

## What is in it

| Thing | Proposed kind | Owner | Notes |
| --- | --- | --- | --- |
| Agent | `agent` | agent ownership and visibility | Belongs to a person; the org tree is a read-time join |
| Sub-agent, specialist team | — | specialist teams | |
| Trigger | `trigger` | trigger visibility | Private (acts as its owner) or team-wide (acts as the agent) |
| Run | — | `Run` | No page of its own; the agent's Activity tab |
| Workflow, workflow run | — | workflow designer | |
| Task set, item | `task_set` | task sets | |
| Goal, outcome job | — | goals | |
| To-do | — | requester-private checklists | |
| Dashboard | `dashboard` | dashboard designer | |
| Skill | — | platform skills | Release-bound reads |
| Card | — | agent cards | |

## Where it lives today

- **Screens.**
  - An agent page is `/admin/agents/:agentId?tab=`; opening it makes at least
    12 reads.
  - Runs appear in the Activity tab and in Dev sessions.
  - Workflows, dashboards and task sets each have their own screens.
- **Agent tools.**
  - `agents`, 48;
  - `workflows`, 18;
  - `dashboards`, 17;
  - `scheduling`, 9;
  - `todos`, 3.
- **MCP.** Section `agents`, 31 tools: settings, access, skills, memory
  settings, channels, triggers, templates, sub-agents, voices.
- **Search.** The shell downloads every agent and filters them in the browser
  by name and role. Dashboards, workflows, triggers and runs are not
  searchable.

## Access rules the cases hold

- **Ownership.** Ownership, not the organisation-owner role, decides edit
  rights ([agent ownership](../../../standards/agent-ownership.md)).
- **Trigger runs.** A trigger's runs read as described in
  [who a run reads as](common.md#who-a-run-reads-as).
- **Designer.** The Designer acts only with the live requester's authority.
- **Dashboards.** Dashboard sources follow
  [source authority](../../../dashboard-source-authority.md).

## Cases

### Baseline (AG-B)

| Id | Recorded on current main |
| --- | --- |
| AG-B1 | Agent search success at 10 in the shell and through `agent_list` and `team_search`, per language |
| AG-B2 | Bytes and time to filter agents in the browser for a team of 50 agents |
| AG-B3 | Tool calls for "what did Reed do on ticket X yesterday" on each lane (expected: hard; the plan does not keep this promise) |
| AG-B4 | Coverage: which automation kinds any search reaches |

### Find (AG-F)

Bank: at least 28 held-out and 12 development queries.

| Id | Case | Expected |
| --- | --- | --- |
| AG-F1 | An agent by name, role, misspelling, per language | Found by server search; one network read per query |
| AG-F2 | Ivo, Ada's private agent, searched by Ben | Not found |
| AG-F3 | A retired agent | Found only where the retired-agent rules show it |
| AG-F4 | Team B's agents | Nothing |
| AG-F5 | The same query as Ada and as Reed | The same admitted set |
| AG-F6 | A dashboard, workflow or trigger by name | Not searched; named in coverage |

### Open and card (AG-O)

| Id | Case | Expected |
| --- | --- | --- |
| AG-O1 | An agent card | One identity tile, name, role, and the destination this viewer may open |
| AG-O2 | Ivo's card for Ben | Absent, as missing |

### Verbs (AG-V)

Drift recorded only.

| Id | Verb | Surfaces compared |
| --- | --- | --- |
| AG-V1 | Create an agent | Route, `agent_create`, `nessie_agent_create` |
| AG-V2 | Create a trigger | Route, `agent_trigger_create`, `nessie_agent_trigger_create` |
| AG-V3 | Set tool access | `agent_tool_access_set`, `nessie_agent_access_set` |

### Agent questions (AG-Q)

At least 8 held-out questions per lane.

| Id | Question | Needs |
| --- | --- | --- |
| AG-Q1 | Which agent handles our invoices? | Agent search by role |
| AG-Q2 | What triggers does Reed have, and who set them up? | The trigger list with responsible humans |
| AG-Q3 | What did Reed do on ticket X yesterday? | Recorded as an expected gap |
| AG-Q4 | Show me the sales dashboard | Honest: dashboards are not searched; offers the dashboard list |
| AG-Q5 | Run the onboarding workflow for Pia | A workflow run within access |
| AG-Q6 | AG-Q2 asked by Ben for Ivo | Refused as missing |
| AG-Q7 | AG-Q1 in Czech slang | The same answer |
| AG-Q8 | Which of my to-dos are open? | Requester-private to-dos |

### Hidden rows and disclosure (AG-H)

| Id | Case | Pass |
| --- | --- | --- |
| AG-H1 | O-H on agent search, with Ivo and team B agents as twins | Per common |
| AG-H2 | A team-wide trigger run by Reed | Reed's access, with Ada as responsible human. The run never reads Ada's private records |
| AG-H3 | A private trigger run by Ada's schedule | Ada's access limited to the destination; canaries Y, Z, K and M never posted |

### Unknown and incomplete (AG-U)

| Id | State | Case |
| --- | --- | --- |
| AG-U1 | Not searched: not offered | Dashboards, workflows, triggers and runs |

## Gates

| Step | Gate |
| --- | --- |
| 2 | AG-F1–F5 meet the search statistics; AG-H1 passes; browser filtering of whole lists is deleted |
