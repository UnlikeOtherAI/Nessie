# Designed specialist teams and temporary workers

The owning surface is **Agent → Sub-agents**. Adding a sub-agent there is a
button: a [ready-made one](#ready-made-sub-agents) in one press, or an agent the
person already has. An existing relationship's purpose and its switch save as
they change, as the whole relationship; adding one always switches it on. The
Agent Designer's conversation is the other editing doorway and can post the
same saved team diagram; an agent can add to its own team when the person it is
working for asks; and a program signed in as a person can do all of it through
the MCP server ([paired agents](paired-agents.md#agents)). A node opens that
ordinary agent; a selected job exposes its actual branches and Stop.

The tab says "sub-agent" throughout. Identifiers, routes, tables and tool names
keep `specialist`.
Before setup, the Designer discovers the surrounding systems and presents an
expandable operating-plan thumbnail in its review card. Discovery, readiness,
system connections and applying the reviewed plan follow
[Agent Designer operating proposals](agent-design-proposals.md).

For dynamically proposed teams, [outcome-led cooperation](outcome-cooperation.md)
adds a durable job, one exact setup approval, job-only membership, profile pins,
access recovery and lifecycle controls in the originating chat. Its job graph
uses the same projection and renderer; saving uses the ordinary roster below.

## Two kinds of delegation

A designed specialist is an ordinary `Agent`: its own model or linked model
plan, instructions, tools, documents, access and owner. `AgentSpecialist` makes
one available to a coordinator, with a purpose and enabled flag. Several
coordinators can use the same specialist, and specialists can have their own
specialists. The graph is directed and acyclic. It describes agent work,
not the organisation's human hierarchy or UOA authority.

Temporary workers remain separate:

- `delegate`: a disposable inline discovery branch, with a self-contained
  task and a concise result. Its existing utility-model routing remains.
- `history_lookup`: an inline reader limited to one conversation.
- `spawn_subtask`: a durable temporary agent and assignment, preserving its
  parent's core-document snapshot, model subscription and run limits.

Coordinators and designed specialists can use temporary workers. Temporary
workers are actual job branches, never saved roster members. Inline workers
cannot start more workers, peer jobs, specialist jobs or handoffs. The same
filter controls their advertised schemas, schema discovery and execution.
Their deadlines reach utility inference through both the tool-effect ledger
and checkpoint recorder; the outer tool timeout allows the inner deadline to
finish first. Existing in-flight tools retain their own transport cancellation
capabilities; after cancellation a worker starts no further inference or tools.

A durable local-model child needs its own agent-specific device binding, so a
local parent cannot copy that consent to a newly created identity. That lane
refuses with an explanation; inline workers retain the parent's approved lane.

## Ready-made sub-agents

A ready-made sub-agent is an agent definition in code that a person adds to one
of their agents. `packages/team-admin/src/sub-agent-templates/registry.ts` holds
`SUB_AGENT_TEMPLATES`; the wire's keys are `SUB_AGENT_TEMPLATE_KEYS` in
`@nessie/schemas`, and a test holds the two lists equal. The first is the
**Researcher** (`researcher.ts`): it looks things up on the public web and
reports back to the agent that asked, with the pages each fact came from, what
it could not find, and whether looking further is worthwhile. The agent that
asked decides whether it continues, by handing it another assignment.

It is to one agent what a [recruit](nessie-recruits.md) is to a team. A recruit
is hired once per team from the Agent Store and works from a published skill; a
ready-made sub-agent is made per coordinator and carries its whole method in its
instructions.

What is offered is a template ([agent templates](agent-templates.md)): the
version a platform superuser published under the key, else the definition in
code. A superuser can change the Researcher, or publish another ready-made
sub-agent, without a release. One whose template has a team of its own brings
every agent in it, connected, or nothing is added. `listSubAgentTemplates`
answers each with its name, summary and how many agents it brings; the tab
shows the app's own translated words while those still describe it
(`appCopy`), and the template's words otherwise.

`addSubAgentTemplate` (`sub-agent-templates/add.ts`) is the one function behind
the tab's button (`POST /api/v1/agents/:agentId/specialists/templates/:key`), the
Designer's `agent_specialists_hire`, an agent's own `agent_specialist_hire` and
the MCP tool `nessie_agent_sub_agent_hire`.

- **Authority** is that of the two acts it combines: creating an agent in the
  selected team (`mayCreateAgentsInSelectedTeam`) and editing the coordinator
  (`resolveAgentEditAuthority`, through the specialist viewer). Anybody else is
  refused `403 SPECIALIST_EDIT_DENIED`; an unknown key is
  `404 SUB_AGENT_TEMPLATE_NOT_FOUND`. A built-in agent and a temporary helper
  have no saved team, so they are `404 AGENT_NOT_FOUND`.
- **What it makes**, through `createAgentRecord`: an ordinary agent owned by the
  person who added it, in the coordinator's team, as visible as the coordinator
  (a private agent's sub-agent is private to the same person), marked with
  `Agent.subAgentTemplate`. Its two texts seed `AGENTS.md` and `personality.md`
  through `ensureCanonicalAgentCore`, and it gets a portrait like any new agent.
  The relationship is written by `upsertAgentSpecialist`, enabled, with the
  template's purpose unless one is given. Everything after that is an ordinary
  agent and an ordinary relationship: edit it, share it, remove it.
- **The level is the cheapest the person may choose.** `lowestChoosableTier`
  takes the lowest level the team's place offers that is open to the person
  adding it ([model levels](inference-model-availability.md)): Low where it is
  offered and open, otherwise the next one up. A level set to Admins only is
  taken only by an admin. Where the place offers no level, the agent keeps the
  default level, like any agent created without a choice.
- **Tools**: `toolPolicyKeepingCategories` keeps the ordinary builtins of the
  template's categories (`web` and `browser` for the Researcher, so search and
  page reading work at once) and switches every other ordinary builtin off. It
  never grants an explicit-grant tool: a cloud browser and deep research are
  granted on the sub-agent's Access page, or by the Designer, where any agent's
  are.
- **Once per coordinator.** A second add, or a tool call sent twice, finds the
  coordinator's sub-agent with that `subAgentTemplate` and returns it with
  `created: false`, switching a paused relationship back on. A team's agent
  names are unique, so the first is named `Researcher` and a later
  coordinator's `Researcher (<coordinator>)`.

`addCustomSubAgent` is the same path for a job no template covers: a name, a
job, instructions and a purpose, the ordinary tools every new agent starts with
and no template marker. Only an agent's own `agent_specialist_hire` calls it.
The tab, the Designer and MCP make a custom sub-agent in two steps, creating
the agent and connecting it.

**The agent's own tool.** `agent_specialist_hire` is an ordinary builtin for an
ordinary agent (`sharedAgentOnly`), offered only on a live person's turn
(`requiresLiveRequester`): never on a trigger, a schedule, a delegated
assignment or a temporary worker. It acts as that person through
`resolveActingMember`, for the agent itself and nothing else, so it takes
exactly what that person's own press on the tab takes. Somebody who may not
edit the agent cannot grow its team by asking it. The routing prompt names the
tool only when the run holds it. It takes one of three: a `template`; an
existing agent's `agentId` with a `purpose`, written by `upsertAgentSpecialist`
like the tab's "Use an agent you already have"; or a custom definition.
`agent_specialist_status` with `candidates` lists the agents the person could
add, the dialog's own list, and only when asked: each name it returns narrows
who may read the reply.

**A team is inherited.** A relationship connects two agents and nothing else,
so an agent taken onto another's team keeps the team it has. A manager that
hands work to a CTO gets the CTO's answer; the CTO, on that assignment, hands
parts to its own sub-agents exactly as it does for a person, and each level's
results return upward before the level above continues. To put a whole team
under a manager, add its lead. `agent_specialist_delegate` needs no live
person, so nesting works on unattended runs too; only adding to a team does.

**The skill.** `docs/platform-skills/design-your-team/` is the guide an agent
reads when it is asked to build, change or run its own team: what to add and
when not to, the three ways to add, how to write a custom sub-agent, how to
brief and check, and what holds when it is somebody's sub-agent. It seeds with
`defaultLoadMode: 'available'`, so once a platform superuser has checked and
published it ([platform skills](platform-skills.md)) every agent's skill index
lists it and the agent reads it on demand with `skill_read`. The hire tool's
description points at it; nothing loads it into every run.

## Configuration and authority

The API and Designer call the same `@nessie/team-admin` services. Reads use live
entitlements, with no silent project filter. Creating or updating an edge
requires edit authority over both regular agents in the same organisation.
System agents and temporary children cannot be enlisted in a saved roster. A
Delivery Manager may coordinate job-only membership through the bounded
outcome-job contract; saving creates a private ordinary coordinator. An editor of either
endpoint can remove the edge. Enlistment records its authorizer and target
owner; dispatch revalidates them. A readable agent is not necessarily an agent
the caller can enlist.

The coordinator does not lend its grants, Designer identity, project-operator
authority, approval proofs or executor conversation leases. Each assignment
uses the target's own configuration and the original requester's current
access. Removing an edge, disabling it, deleting an agent or stopping the job
revokes the corresponding active descendants. The public create-agent API
refuses `parentAgentId`; only internal worker creation writes ancestry.

The REST surface is:

| Route under `/api/v1/agents/:agentId/specialists` | Meaning |
| --- | --- |
| `GET /` | Current graph; optional `revision` or `rootRunId` projection |
| `GET /candidates` | Existing agents the caller can enlist |
| `GET /templates` | The ready-made sub-agents, which this agent already has, and whether the caller may add one |
| `POST /templates/:key` | Make a ready-made sub-agent and connect it; optional `purpose` |
| `PUT /:specialistId` | Set `purpose` and `enabled` |
| `DELETE /:specialistId` | Revoke the relationship; keep the agents |

Designer tools are `agent_specialists_read`, `agent_specialists_set`,
`agent_specialists_hire`, `agent_specialists_remove` and
`agent_specialists_present`. Create or configure
each agent with the normal agent tools, including explicit grants. The form
Design Assistant can propose diagrams and edit its one unsaved form; **Continue
in chat** reaches the Designer's whole-team tools. An economical model is an
explicit catalogue choice; a name alone is not evidence that it is cheapest.

## Assignments and return

A durable assignment from a human chat with a shared agent answers the original
question. PA presence, dashboards, client channels, agent email rooms,
email conversations and private agents with UOA owners keep their own delivery
paths. Find the outer assignment by root, depth, coordinator and thread.
Extending a parked worker can move the assignment to another parent run.
The outer coordinator recovers the author and placement from the admitted
start and checks them against the assignment. The return runs with
`interactive: false`. Its message and `push:reply:<rootRunId>` commit together.
Intermediate results, inner workers and independent scheduled wakes have no
such notification. See [push delivery](../web-push.md).

Recheck the original destination and source union at settlement, admission
and publication. When a source is revoked, stop before returning evidence to
the model and leave one localised access notice in the authorised conversation.
Do not send a notification for that notice. Losing the destination prevents
even the notice. An expired receipt or a transient failure remains retryable.
Recheck completed results and requests for more capabilities before resuming.
Reserve the server-owned root run ID as the single final message ID. A composer
key cannot settle a return. Pause uses the current run ID for the Continue
control. Child fan-in owns the checkpoint while results are outstanding.
Otherwise an automatic budget continuation carries the root and placement.
A fresh chat reply must never adopt a delegation checkpoint, even from the
same person. Retire unused coordinator notes when settling the root. Neither
a pause nor a handover sends a push. Exhausted slot retries or lost checkpoint
evidence leave a guarded notice. Under the root lock, check Stop before
saving an answer. Commit the chosen message with
the fenced transition or durable assignment delivery. Announce a recovery
notice after commit. Replay a content-free stream end for failed or cancelled
runs. Stop outstanding children on failure as well as cancellation. Check
the root settlement before fan-in and before admitting another coordinator.

Use the [persisted conversation route](../../worker/src/run/delegation/return-eligibility.ts)
for admission, recovery and sweep selection before the page limit. Only these
shared chat returns limit authority deferrals to ten queue claims.
Use the queue failure limit for ordinary errors. After exhaustion, close the
run and queue notice recovery with fresh destination and stored source checks.
If the last transaction fails, the delegation sweep takes a new fence only
when the run has no live recovery path. For a completed budget stop, recheck
the unclaimed checkpoint under the root lock. Retry the notice only if no
live wake or successor remains. Include sources from consumed checkpoints
in that decision. Rotate assignments before preflight
so a failing page cannot starve another root. Completion cleanup can replay
after the question or agent is deleted without admitting it again.

Ordinary agents discover their available roster with `agent_specialist_status`
and assign work with `agent_specialist_delegate`. The roster names each
sub-agent's level (`level=low`) when it runs on the organisation's models, and
its own model otherwise. The runtime prompt explains
these doors, temporary workers, parallel work, dependencies and review. The
shared `tool_catalog` agent-capability guide describes both operation groups;
an agent loads the exact roster or assignment operation into its bounded
provider snapshot before calling it. An inline temporary worker receives its
own snapshot and cannot activate the durable assignment or further fan-out
verbs. Catalog activation never grants a specialist access to a resource.
The roster is an explicit read: private agent names and purposes are not silently
injected into every shared-room reply. Returned roster nodes feed the ordinary
agent disclosure scopes. A fresh coordinator turn can also inspect ongoing or
undelivered work in the same conversation for the same requesting person;
delegated turns stay scoped to their own root job.

`AgentDelegation` owns the assignment, brief, dependencies, original requester,
root job, execution and continuation runs, result and source lineage. Existing
run queues execute it. Independent assignments overlap; `dependsOn` names
earlier assignments from the same coordinator turn. Each assignment gets an
isolated thread. A shared specialist already assigned to the originating
project channel can use a fresh thread there with its own project grants;
otherwise it uses its authorized per-user agent DM. Private agents keep their
own DM placement. Automatic recall is disabled for specialist invocations.
Temporary workers created by a Personal Assistant presence stay in the
original shared channel, in isolated threads, with its per-run principal and
reduced tools. Nested workers and return turns preserve that restriction;
admission rechecks the original assistant's live channel binding.

When all assignments from a coordinator turn settle, the durable sweep claims
one return and queues one continuation. The coordinator reviews the evidence
and combines it into the answer. A specialist's own nested assignments settle
before its final result returns upstream. Failures and revoked access return
explicit states rather than invented results. Briefs, dependent results and
final synthesis preserve disclosure basis and private-conversation lineage in
both directions. Admission rechecks the exact persisted trigger's source union
after queueing, including dependent results and coordinator returns. Revocation
closes parked runs, their tasks and their waiting cards. A saved relationship
never opens unrelated DM history.

The root lock protects concurrent fan-out, cycle checks and return claims. A job
permits at most eight active assignments and four delegation levels; these are
concurrency/topology rules, not lifetime effort budgets. Total assignments and
coordinator returns have no numeric exhaustion gate. The root shares durable
usage and advisory effort targets across temporary workers and inline utilities;
crossing a target cannot refuse or cancel an assignment.

## One diagram projection

Chat and the Sub-agents tab share graph DTOs and one Mermaid renderer. The
reference is the top-down chart in the
[delegation review](../plans/2026-09-28-agent-delegation-review.md): solid arrows
for saved specialists, dashed arrows for actual temporary workers. The default
view is the saved roster; selecting a job adds its branches and history.

The chart is drawn on a card ruled with a faint 15px grid, its controls in the
card's corner. A box has rounded corners and shows two things: the agent's name
in a quiet bold, and what it does, smaller and lighter under it
(`TeamDiagramNode.caption`; an authored `Name: what it does` label is read at
its first colon). Mermaid spaces every line in ems of one size, so
`render-team-diagram.ts` places each line itself. The legend explains the dashed
arrow only where one is drawn. Under the chart, the tab lists the agent's own
sub-agents first, by name alone, then every other relationship of the team in
full; each row says what the sub-agent does for its coordinator and its level,
and its state only when it is not simply ready.

A saved chat message holds only
`specialistTeamRef = {schemaVersion: 1, rootAgentId, revision}`. An immutable
revision preserves the arrangement; every read filters it against the viewer's
current access before returning labels, IDs, edges or the accessible list.
A revision is keyed by root agent and content hash, and is written with
`skipDuplicates` then read back by that key, so concurrent reads of one unsaved
arrangement get the same row. A Prisma `upsert` there made the losing reader
fail on the unique key.
Status and edit rights are live. Hidden agents must not leak through Mermaid
source or alternate text. Graphs are bounded at 80 nodes and 160 edges and say
when truncated.

The Designer's proposal card uses a structured `diagram` block for the planned
agents, internal/external systems, directional flows and triggers. It reuses
the shared renderer, labels readiness with evidence and is never a saved team.
Model-authored Mermaid, including the form preview, is a **Proposed** draft.
The renderer accepts a bounded
flowchart vocabulary, regenerates safe identifiers and escapes labels. It
disallows HTML, scripts, external resources and supplied navigation callbacks.
Malformed or incomplete streaming input has a stable fallback. Expansion uses
the navigation framework; the text relationship list supplies the same content
without requiring the diagram.

Verification procedures cover the [runtime](../testing/specialist-team-delegation.md)
and [shared diagrams](../testing/specialist-team-diagrams.md), including the
distinction between scripted execution tests and live-model acceptance.

## Reading the exchange

An agent's existing conversation list also shows its authorized exchanges.
`GET /api/v1/agents/:agentId/communications` pages summaries from the existing
`AgentDelegation` and agent-to-agent mailbox records; its detail route returns
only the full stored brief, result or update with the sending agent. Hidden
system transcript rows and injected execution instructions stay hidden. The
list supports the same explicit text search and retains one encrypted cursor
across both sources, including scans past withheld records.

Both reads call `listAgentCommunications` / `getAgentCommunication` in
`@nessie/team-admin`. They recheck the selected team, current participant-agent
visibility, original and actual destination conversation membership, run
provenance and each body's stored disclosure basis. A summary is withheld when
its detail is unreadable, including its title, participants and preview. An
administrator has no private-chat override. Temporary agents are readable only
through their supervised invocation. A failed or cancelled exchange can carry
that outcome without exposing execution telemetry.

Agent tools use the same services with the original person's authorization.
Their internal read observer receives consumed source channels, agent scopes,
basis and original private authors; that lineage is excluded from public DTOs
and must enter the tool's disclosure sink before a subsequent reply or update.

A mailbox response is its recipient run's exact canonical reply, linked by the
`mailbox:<id>` trigger and `run-reply:<runId>` reply keys. Every drained mailbox
trigger retains `metadata.mailboxReplyRunId`, including multiple briefs consumed
by one legacy batch, while preserving its existing metadata. Retained legacy queue
receipts may resolve the same exact identifiers; timing and neighbouring chat
messages never establish a response. Each response repeats its own message
and run disclosure checks. Updates sent into another agent's conversation add
that conversation to the sender's history; both agents must remain visible.
Old private-agent home membership does not restore revoked ownership, and
execution threads used exclusively by delegated invocations appear only as
exchanges rather than duplicate General conversations.

## Original human authority

The existing agent Team surface and outcome-job record remain the homes for these controls.
A live reader or editor carries the original request proof. Product checks consume that
application's opaque receipt again; they do not resolve a later login or infer authority
from a saved role or local membership copy.

A saved specialist edge records its enlisting editor independently from the person
requesting an invocation. Each original source is prepared before product locks and
consumed again under those locks. The prepared source binds the exact relationship
revision, selected team and original custody reference. Replacing a login does not
renew revoked enlistment consent.

Outcome setup revisions capture the stable approving actor, organisation, team and
proof reference at the first explicit approval. That source is immutable after approval.
A legacy bound approval with no captured source needs a new explicit setup revision and
approval; the requester, run owner or a healthy replacement proof cannot backfill it.
Temporary authority outages leave queued assignments available for retry.

Erasing an approving person preserves the approval source and timestamp in history and clears its person reference. That historical approval cannot authorize another invocation or adopt a replacement approver. A new explicit revision and approval are required.
