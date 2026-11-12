# Designed specialist teams and temporary workers

The owning surface is **Agent → Sub-agents**. Adding a specialist there is a
button; an existing relationship's purpose and delegation switch save as they
change, as the whole relationship. The Agent Designer's conversation
is the other editing doorway and can post the same saved team diagram. A node
opens that ordinary agent; a selected job exposes its actual branches and Stop.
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

| Route under `/api/agents/:agentId/specialists` | Meaning |
| --- | --- |
| `GET /` | Current graph; optional `revision` or `rootRunId` projection |
| `GET /candidates` | Existing agents the caller can enlist |
| `PUT /:specialistId` | Set `purpose` and `enabled` |
| `DELETE /:specialistId` | Revoke the relationship; keep the agents |

Designer tools are `agent_specialists_read`, `agent_specialists_set`,
`agent_specialists_remove` and `agent_specialists_present`. Create or configure
each agent with the normal agent tools, including explicit grants. The form
Design Assistant can propose diagrams and edit its one unsaved form; **Continue
in chat** reaches the Designer's whole-team tools. An economical model is an
explicit catalogue choice; a name alone is not evidence that it is cheapest.

## Assignments and return

Ordinary agents discover their available roster with `agent_specialist_status`
and assign work with `agent_specialist_delegate`. The runtime prompt explains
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
reference is the top-down rectangular chart in the
[delegation review](../plans/2026-09-28-agent-delegation-review.md): solid arrows
for saved specialists, dashed arrows for actual temporary workers. The default
view is the saved roster; selecting a job adds its branches and history.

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
`GET /api/agents/:agentId/communications` pages summaries from the existing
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
Each inspected assignment still rotates its scheduling timestamp under the
root lock while authority is unavailable. A full batch of held work cannot
starve newer work in other teams or organisations. Rotation preserves the
original actor, status and target run; recovery uses those same assignments.

Erasing an approving person preserves the approval source and timestamp in history and clears its person reference. That historical approval cannot authorize another invocation or adopt a replacement approver. A new explicit revision and approval are required.
