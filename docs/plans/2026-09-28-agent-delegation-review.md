# Agent delegation review and reusable specialist teams

Date: 2026-09-28. Reviewed revision: `39d494fa78fe30e8aaf8bdb7c98621b61abad487`.

Status: implementation follows this original review. The current contract is
the [specialist-team standard](../standards/specialist-teams.md), with the
[runtime verification procedure](../testing/specialist-team-delegation.md) and
[diagram verification procedure](../testing/specialist-team-diagrams.md).
The audit below describes the reviewed revision, before implementation; its
source references and line numbers are historical. Three independent reviews
covered runtime, designer/data model, and authority/tests, and the consolidated
review traced system-prompt assembly.

The implementation adds ordinary-agent relationships, shared API/Designer
editing, viewer-scoped diagram revisions, durable specialist and temporary
assignments, dependencies, nested return, cancellation and family budgets.
Both product diagram surfaces use the reference below. Automated verification
is recorded separately from live-model acceptance: this development environment
has no configured provider credentials, so actual model choice, multilingual
judgment, source quality, cost and latency comparisons remain unevaluated.

## Conclusion

Nessie already has useful delegation machinery, including calls to existing
regular agents with independently chosen models. It does not yet let the
Designer configure a reusable team of specialists and give its coordinator a
reliable discovery, assignment, result-return and supervision contract.

The shared prompts explain some discovery delegation well, but do not describe
a coordinator's configured colleagues, their responsibilities, or when and how
to use them. Changing prompts alone cannot supply the missing relationships or
automatic return path.

The requested product model is **ordinary agents connected by explicit
delegation relationships**. Each specialist retains its own identity,
instructions, documents, model and tool grants. A CTO can use an economical
documentation researcher, a project manager and a reviewer; the project manager
can use its own configured specialists. One researcher can serve several
coordinators without being cloned.

**Explicit requirement: temporary workers remain.** Reusable specialists add a
second way to divide work; they do not replace temporary branching. Every
ordinary agent, including a specialist invoked by another agent, can use its
authorized temporary-worker tools. For example, the CTO asks the librarian for
an investigation; the librarian starts temporary workers for separate document
areas, collects their evidence, and reports back to the CTO. A temporary worker
needs no saved specialist profile. Both paths belong to the same supervised
job, with truthful capability discovery and shared bounds.

## What exists at the reviewed revision

| Mechanism | What actually happens | Fit for the new requirement |
| --- | --- | --- |
| `delegate` | An inline, anonymous utility-model loop receives a self-contained task and returns a short digest. It has a separate MCP schema view and the parent's resolved builtin set subject to nested authorization. | Useful for discovery/context reduction; cannot select a saved agent, persona or per-role model. |
| `history_lookup` | An inline specialist reads one authorized conversation through only `message_history` and `message_search`, returning a cited digest. | A working example of bounded specialist discovery, but hardcoded rather than designer-configured. |
| `spawn_subtask` | Creates a persistent `Agent`, `Run` and `Task`, optionally linked to a plan step; runs asynchronously in the parent's thread. | Creates a new helper, not an invocation of a reusable specialist. |
| `agent_peer_delegate` | Sends durable mail to an existing ordinary agent in the same project channel; the target runs with its own configuration. | Closest foundation, but channel-bound and missing automatic coordinator resumption. |
| `agent_handoff` | Opens the requesting person's private conversation with a registered built-in specialist. | A change of human conversation, not a specialist returning work to a supervisor. |
| Workflows / coding sessions / DeepWater | Have their own explicit dispatch, waiting or completion contracts for their respective jobs. | Related capabilities to preserve, not interchangeable with a configured team of ordinary agents. |

Sources: [delegate schema](../../packages/runtime/src/builtin-tools.ts#L87),
[history schema](../../packages/runtime/src/builtin-history-tools.ts#L61),
[subtask creation](../../worker/src/run/subtask-tools.ts#L49),
[peer dispatch](../../worker/src/run/pa-tools/peer-delegation.ts#L47),
[handoff routing](../../worker/src/run/execute/handoff-routing.ts#L31),
[workflow continuation](../../worker/src/run/execute/completion-followup.ts).

Multiple inline calls emitted in one model turn can run in parallel:
[`tool-batch.ts`](../../worker/src/run/tool-batch.ts#L350) settles a batch with
`Promise.allSettled`. This capability is real; it is not evidence of a reusable
team or a durable fan-out/join contract.

### Model choice and cost

Regular agents already have independent provider/model, effort, run limits,
personal-plan selection and local-model configuration. Reuse the existing model
picker and validation. `spawn_subtask` instead copies the parent's
provider/model/effort; it accepts a task and a role normalized to
researcher/builder/reviewer/assistant (unknown roles become assistant).
`delegate` and `history_lookup` use
`NESSIE_UTILITY_MODEL` only when it resolves on the run's approved organization
provider route, otherwise the run's own model. Subscription runs explicitly
disable this utility override. It is an installation setting shared with other
utility work, not a designer-selected discovery agent.

The Designer's model catalogue has names and provider/model identifiers, not
price facts, and shortlists the first 20 deployment options. It cannot establish
which suitable model is cheapest from that catalogue alone. The form assistant
defaults to the strongest listed model unless the task calls for something
cheaper or the user names a model; no price facts validate that judgment.
A future cost choice should use live
authorized model/cost information; no current price or cheapest-model claim was
verified in this review.

Sources: [model field](../../admin/src/components/features/agents/designer/AgentModelField.tsx),
[model catalogue](../../packages/team-admin/src/global-agent-model-catalogue.ts#L23),
[sidebar instructions](../../api/src/services/designer-prompt.ts),
[utility resolution](../../worker/src/run/execute/utility-model.ts#L14),
[subscription exception](../../worker/src/run/execute/run-job.ts#L515).

Delegation can reduce the coordinator's context and move work to a cheaper
model; it also introduces extra inference and briefing overhead. Measure total
job cost, duplicated reads, coordinator context and completion quality. Retain
token and spend accounting as safeguards without making token limits the
product's model of a team.

## Are the system prompts clear enough?

Partly, for today's narrow mechanisms; no, for the requested organization.

1. **Discovery is explicitly encouraged.** The research block says to default
   to `delegate` for discovery spanning several searches and work from digests.
   It is emitted only when `web_search` and `delegate` resolve and a DeepWater
   branch does not take precedence. A documents-only agent does not receive
   that discovery guidance. See
   [`research-routing.ts:76–107`](../../worker/src/run/execute/research-routing.ts#L76).
2. **Mail reading has separate delegation guidance.** Large/trimmed mailbox
   reads are delegated when that tool resolves. History tools describe when to
   use their own reader. These are useful task-specific instructions, not a
   general planning and specialist-selection policy. See
   [`mailbox-routing.ts`](../../worker/src/run/execute/mailbox-routing.ts#L17).
3. **No configured colleague roster reaches the main prompt.** Run setup passes
   research, mail, global-handoff, conversation, document and to-do facts, but no
   custom specialist relationships. There is no general instruction to discover
   available teammates, choose by responsibility/model, assign independent work,
   wait for dependencies and synthesize the returned evidence. See
   [`run-setup.ts:576–629`](../../worker/src/run/execute/run-setup.ts#L576) and
   [`prompt.ts`](../../worker/src/run/execute/prompt.ts).
4. **Built-in handoffs are explicitly described.** The registry-generated list
   says which built-in specialist owns which work and opens a different chat.
   It cannot serve as the roster for custom agents. Its "for everything else
   you are the right agent" wording should be reconciled with specialist-team
   delegation when that feature ships. See
   [`handoff-routing.ts`](../../worker/src/run/execute/handoff-routing.ts#L40).
5. **The Designer can build individuals, not relationships.** Its tools and
   form configure instructions, models, tools, channels and triggers. Its
   catalogue explicitly says `parentAgentId` is server-set and unavailable.
   It has no relationship editor or corresponding tool. See
   [`global-agent-catalogue.ts:330`](../../packages/team-admin/src/global-agent-catalogue.ts#L330).

The proposed prompt contract should be short and derived from the current
authorized roster: who is available, what each owns, how to get fuller detail,
and how to assign and collect work. It must distinguish asking a configured
specialist from starting temporary workers, and tell invoked specialists that
temporary branching is available when their resolved tools permit it.
Deciding whether this particular request
needs discovery, planning or review remains model judgment, in any language.
Tool availability and access remain structural facts. Do not route by keywords.

Suggested meaning, once the runtime supports it:

> Use your configured specialists when their expertise or an independent
> investigation will help. Give each a self-contained brief, necessary source
> references and the expected result. Run independent assignments together;
> wait for results needed by later work. Review their evidence and resolve
> disagreements before answering. You remain responsible for the outcome.
> You can also start temporary workers for bounded pieces of your own work,
> including while working as another agent's specialist. Use a configured
> specialist when its prepared instructions and tools fit the job; use temporary
> branches for focused work that needs no persistent specialist identity.
> Treat a failed or unavailable assignment as an explicit gap. Handle small
> tasks directly when delegation adds no value.

This is a proposed contract, not text to insert before its tools exist.

## Missing capabilities and current defects

### R1 — Reusable relationships are absent

Do not turn `Agent.parentAgentId` into the designer's organization chart. It
currently means spawned-worker lineage: ordinary lists hide children,
ownership-based visibility excludes them, mailbox setup refuses them as
transient, and document access follows their parent. A reusable specialist
must remain an ordinary root agent with its own home and independent lifecycle.

There is also contract drift: REST agent creation accepts `parentAgentId`,
although the conversational catalogue says it is server-owned and the UI/tool
do not expose it. Resolve that contract deliberately; exposing the field is
not an implementation of the new requirement. Parent validation checks the
organization and non-system status, without an explicit parent visibility or
edit-authority check. Because parentage affects document access, review this as
an authority-sensitive write, not decorative metadata. This review did not
attempt an exploit or establish an end-to-end unauthorized disclosure.

Sources: [list exclusion](../../admin/src/components/features/agents/AgentsList.tsx#L71),
[visibility](../../packages/db/src/agent-visibility.ts),
[REST create](../../api/src/routes/agents.ts#L283),
[parent validation](../../packages/team-admin/src/agent-create.ts#L189),
[knowledge access](../../packages/knowledge/src/access.ts#L83),
[mailbox](../../packages/team-admin/src/agent-mailbox.ts#L86).

### R2 — Existing-agent delegation is restricted and lacks automatic return

Peer delegation requires both ordinary agents to be bound to the same exact
project channel, a current project-authorized requester, and an explicit tool
grant. It stops at depth four. It cannot simply invoke a private specialist
from a CTO's DM, nor the built-in Librarian: that Librarian is
`systemManaged: true`, which the peer target query excludes.

A normal specialist completion posts to the thread but does not wake the
coordinator. The existing sales setup compensates with prompts requiring a
second `agent_peer_delegate` call back. That consumes a hop and is not a
dependable completion protocol. Ordinary `spawn_subtask` completion likewise
updates its plan step without automatically resuming the parent. A configured
team needs an explicit return destination, result record and idempotent wakeup.

Sources: [peer gate](../../worker/src/run/pa-tools/peer-delegation.ts#L27),
[Librarian](../../api/src/services/librarian.ts#L125),
[completion](../../worker/src/run/execute/completion.ts#L144),
[follow-up](../../worker/src/run/execute/completion-followup.ts#L177),
[documented sales workaround](../testing/sales-agent-collaboration.md#L256).

### R3 — No shared supervision envelope for durable delegation

Inline helpers have a shared per-run allowance (default 16) and fixed local
envelopes. Durable child and peer runs get independent run budgets; spawned
children do not copy parent `runLimits`. A four-hop limit does not limit
branching or aggregate spend. Current run cancellation targets one run rather
than a delegation tree. The new contract needs bounded active children,
shared job spend, depth/cycle rules and descendant cancellation, with each
specialist's own stricter limit preserved.

Sources: [budgets](../../worker/src/run/run-budget.ts#L78),
[spawn data](../../worker/src/run/subtask-tools.ts#L97),
[run cancellation](../../api/src/services/runs.ts#L159).

### R4 — Spawned children can be unrunnable

These are high-confidence code findings, not runtime reproductions:

- A private parent's child inherits private visibility and the parent's thread,
  but admission requires a home-DM key containing the child's own agent ID or
  its own trigger. Neither is created. See
  [`subtask-tools.ts:122,176`](../../worker/src/run/subtask-tools.ts#L122),
  [`private-agent-placement.ts:20`](../../worker/src/run/execute/private-agent-placement.ts#L20)
  and [`run-job.ts:277`](../../worker/src/run/execute/run-job.ts#L277).
- Child creation copies provider/model but omits `modelSubscriptionId` and
  `localInferenceBindingId`. A subscription or `local/ollama` selection then
  fails its corresponding admission gate. Local non-inheritance protects an
  agent-specific consent boundary; copying the binding blindly is not the fix.
  See [`subscription-binding.ts:50`](../../worker/src/run/execute/subscription-binding.ts#L50)
  and [`local-inference-binding.ts:57`](../../worker/src/run/execute/local-inference-binding.ts#L57).
- Protected grants are stripped and agent-specific MCP grants/bindings are not
  cloned. Describing these children as having all the parent's tools would be
  incorrect. See [spawn policy](../../worker/src/run/subtask-tools.ts#L79) and
  [MCP grant lookup](../../worker/src/run/mcp-toolset.ts#L193).

### R5 — Inline helper timeout is shorter than its permitted work

The main tool timeout is 75 seconds, but `delegate` and `history_lookup` have
90- and 120-second envelopes. Only executor calls override the outer timeout.
The prepared execution closure drops the timeout abort signal, so the parent
can receive a timeout while nested work continues. Utility inference has a
separate user-cancellation poll; this finding concerns the tool-timeout signal.
Unify the effective deadline and propagate cancellation before relying on these
paths for supervised work.

Sources: [`run-budget.ts:18,109`](../../worker/src/run/run-budget.ts#L18),
[`agentic-loop.ts:476`](../../worker/src/run/agentic-loop.ts#L476),
[`agent-loop.ts:432,503`](../../worker/src/run/execute/agent-loop.ts#L432),
[`tool-batch.ts:257`](../../worker/src/run/tool-batch.ts#L257).

### R6 — Temporary branching rules differ between execution paths

A regular specialist invoked through peer delegation can already use
`delegate`, `history_lookup` and `spawn_subtask`, subject to its normal grants
and surface gates. Being invoked by a peer does not itself remove them. A
spawned child can still use inline discovery/history helpers, but cannot start
another durable child or use a global handoff.

Inline `delegate` has a different inconsistency: its prompt says it cannot
delegate further, while its inherited descriptors remove only `delegate`.
When the outer agent is a root and ordinary authorization permits it,
`spawn_subtask` can therefore still execute. Conversely, `history_lookup` can
be advertised inside that delegate but dispatches through the generic builtin
executor, which lacks its handler and returns "Unknown tool". The main loop
owns the actual history handler. These are static findings; no nested live run
was performed.

Preserve temporary work and make its branching policy coherent across these
paths. A specialist must know both its configured colleagues and its temporary
worker capabilities; an advertised tool must have a functioning dispatch path.
The intended bounds belong to the job/run tree, not to accidental differences
between an anonymous loop and a stored child row.

Sources: [`tool-policy.ts:94,242`](../../worker/src/run/tool-policy.ts#L94),
[`agent-loop.ts:109,270,294,340`](../../worker/src/run/execute/agent-loop.ts#L109),
[`delegate.ts`](../../worker/src/run/delegate.ts),
[`tools.ts:477–492`](../../worker/src/run/tools.ts#L477).

## Required design for reusable specialist teams

1. **Ordinary agents remain the unit of configuration.** Use existing creation,
   editing, documents, model and access services. A configured relationship
   references a coordinator Agent ID and a specialist Agent ID, with purpose
   and enablement. Keep it separate from per-invocation run ancestry. The same
   specialist can be referenced by several coordinators.
   **Retain temporary branching beside these relationships.** Coordinators and
   invoked specialists can start temporary workers using the tools they actually
   hold; invocation as a specialist must not disable that capability. Temporary
   work stays a run-level branch, separate from the saved colleague roster.
   Keep deliberate privilege restrictions; replace incompatible blanket
   ancestry restrictions with bounded job-level rules where necessary.
2. **The Designer can build the whole arrangement.** Create or reuse the
   requested agents, set each model and tool set, and connect them through the
   same relationship service used by the UI. Record what succeeded when a
   later setup step fails; never claim the team is ready while a dependency is
   missing. An ordinary CTO does not thereby gain agent-creation authority.
3. **Configuration has one reachable home.** Put the saved specialist structure
   at Agent → Sub-agents, with the Mermaid team diagram described below,
   add/remove/open actions and a concise responsibility/model/availability view.
   This user-requested tab supersedes the initial proposal to put the editor at
   Access → Specialists. Access may link to it but must not contain a second
   relationship editor. Its contents describe the agent's working structure,
   distinct from Nessie's human Team hierarchy. The Designer's result links
   there. Preserve Activity's existing spawned-helper history as history.
4. **Work has an in-context doorway.** A delegating conversation shows the
   assignments and their meaningful states/results, with a link to the same
   agent page and authorized run detail. The coordinator returns the integrated
   answer; routine child transcripts should not flood the conversation. Use
   the existing navigation framework and disclosure-aware run surfaces.
5. **Discover from authorization, not current-room coincidence.** Resolve
   configured specialists the caller may invoke; do not silently narrow a
   reusable roster to the session's ambient team/project. Scope each invocation
   explicitly. Supporting private/DM work requires an authorized child execution
   destination, not weakening private-agent placement or binding everyone into
   a shared channel. Return useful unavailable/denied reasons without exposing
   private agents the caller cannot see.
6. **Use one durable delegation lifecycle.** Refactor the existing mailbox/run
   boundary before reusing it. A delegation records coordinator run, target
   agent/run, original authorizer, brief lineage, return destination and terminal
   outcome. Support parallel independent assignments, dependency waits, bounded
   follow-up and automatic idempotent coordinator wakeup. Return delivery must
   not require the specialist to invent a reverse delegation request. Distinguish
   queued, working, awaiting input, completed, failed and cancelled states.
7. **Preserve distinct authorities.** The specialist uses its own tool grants,
   constrained by the requester's live entitlements and the invocation's scope.
   A relationship grants permission to request work, not ownership or the other
   agent's tools. Do not blindly copy or intersect the parent's tool set: a
   specialist may legitimately have different capabilities. Identity-delegated
   Designer/project-operator verbs, machine leases, local-model consent and
   personal subscriptions retain their existing gates. No silent model/spend
   fallback when a specialist is unavailable.
   Creating/editing a relationship requires authority to edit the coordinator
   and permission to enlist the target under its owner's delegation policy;
   being able to view a target is insufficient. Same-owner setup needs no
   redundant consent step. Keep relationships within one organization; reuse
   existing ownership/use decisions instead of inventing a second identity ACL.
8. **Preserve lineage through the complete round trip.** The brief carries its
   consumed sources and private authors. The result adds everything the child
   read, and the parent admits that lineage before using the result. A private
   source never becomes public because its summary returned through a teammate.
   Recheck relationship/target access at dispatch and delivery; define removal
   to stop queued work and request cancellation of active descendants. Do not
   promise instantaneous revocation where existing tools use admitted grants.
9. **Bound the job and evaluate model choice.** Track one durable root job with
   aggregate spend, active-child limits, depth and cycle protection, plus each
   agent's own limits. A selected economical discovery model should be visible
   and pinned through normal configuration. Later automatic optimization would
   need real price/capability facts and explicit user policy; it is not implied
   by selecting a colleague.

Example arrangement (the CTO, librarian, project manager and reviewer are
ordinary reusable agents; the two document workers are temporary branches):

```mermaid
flowchart TD
    CTO[CTO: plan, coordinate, verify] --> Librarian[Documentation researcher: economical model]
    CTO --> PM[Project manager: structure work and dependencies]
    PM --> Reviewer[Reviewer: check the proposed plan]
    Librarian -.-> TempA[Temporary worker: architecture documents]
    Librarian -.-> TempB[Temporary worker: existing implementation]
```

Delegation relationships say which colleague may be invoked. An individual job
creates its own run tree, which can include both specialist invocations and
temporary branches, and returns results up that tree. A shared colleague's
private conversations and unrelated assignments never become shared context.

## Team diagrams in the Designer chat and Sub-agents tab

**User requirement, added 2026-09-28:** replicate the visual approach of this
plan's rendered Mermaid chart in the product. Use its top-down flow, readable
boxes, short role labels, generous spacing and directional connectors as the
reference. The Designer must be able to show the proposed or saved team within
chat, and the agent's **Sub-agents** tab must show the saved structure. The
diagram answers who coordinates whom and who is responsible for returning work.

This needs product implementation. At this follow-up's base (`8c19a56c4`),
[`MessageMarkdown.tsx`](../../admin/src/components/features/channels/MessageMarkdown.tsx)
renders fenced code as code, with no Mermaid handler. The current
[agent-page tab list](../../admin/src/components/features/agents/page/agent-page-tabs.ts)
also has no Sub-agents tab; helper history is under Activity. A chart rendering
in this Markdown document does not establish either product capability.

The two surfaces share one graph projection, Mermaid generation and rendering
component. The saved agents and relationships remain authoritative; a diagram
does not become a second store of team configuration. Render from a validated
draft during design and from authorized saved relationships after setup. Reuse
the common Markdown/diagram presentation boundary for chat instead of building
a Designer-only renderer beside a tab-only renderer. Any Mermaid library setup
belongs to implementation, with the existing design tokens supplying the theme.

- **Designer chat:** show the diagram while proposing a team and when a person
  asks to see or change it. Label an unsaved structure **Proposed**. After the
  actual writes succeed, show **Saved** with the saved revision and a doorway
  to the coordinator's Sub-agents tab. An earlier proposal stays a proposal;
  it must never silently become evidence that those agents were created. A
  saved chat diagram represents its stated revision; the tab shows the current
  saved structure. Both match when displaying the same revision and scope.
- **Sub-agents tab:** show the current coordinator and its configured
  specialist relationships, including nested specialists and accessible
  incoming coordinators so opening a specialist still explains whom it works
  for. Keep each agent's name and short responsibility readable. Selecting an
  accessible agent opens its existing page through the navigation framework.
  The same surface owns relationship editing; ordinary model/tool/instruction
  controls remain on each specialist's existing page.
- **Hierarchy and sharing:** solid arrows run from coordinator to specialist,
  with a short legend explaining that direction. The coordinator assigns and
  reviews the work and receives the result. A shared specialist has one
  identity with several incoming relationships, rather than copies suggesting
  different agents. These arrows describe work responsibility, not human
  ownership or an expansion of permissions.
- **Temporary branches:** the default saved-team diagram contains the reusable
  structure. A selected job can add its actual temporary workers beneath the
  agent that started them, using dashed connectors and an explicit Temporary
  label. Specialists can have these branches too. Completed workers remain
  available in that job's history and do not accumulate in the default roster.
  The example above illustrates both layers; temporary nodes appear in the
  product only for actual job branches or an explicitly labelled proposal.
- **Readable and accessible:** preserve the reference's simple layout on wide
  screens; provide fit/expand controls and navigation-framework zoom/overlay
  behavior where needed for a large graph or phone. Supply an equivalent
  accessible relationship list from the same data. Do not shrink a large chart
  until its labels cannot be read or rely on color alone to distinguish roles.
- **Authorization and rendering:** project only nodes and edges the viewer may
  see, including on a shared-chat read or a later reload. Do not expose hidden
  labels through embedded Mermaid source, node identifiers or the text list.
  Saved chat presentations need the same viewer-aware graph read/disclosure
  boundary as the tab. Escape names and treat model-authored Mermaid as
  untrusted content; scripts, arbitrary HTML and diagram-supplied navigation
  callbacks must not execute. Incomplete streamed diagrams keep a stable
  pending/previous rendering until valid; malformed diagrams have a readable
  failure state rather than breaking the conversation.

## Delivery order and acceptance

1. Reproduce and repair R4–R6; define unsupported spawning lanes truthfully.
   Retain the existing disclosure and identity protections.
2. Preserve temporary-worker behavior while adding relationships between ordinary agents, their shared service, Designer
   verbs and the Sub-agents editor/diagram in one change. Extend the existing discovery
   and model surfaces rather than introducing a parallel agent type.
3. Complete dispatch/result/wakeup, supervision and privacy for the intended
   execution surfaces. Ship the conversation doorway with the runtime. A CRUD
   editor whose coordinator cannot finish a delegated job is not delivered.
4. Add the concise roster/routing prompt, the Designer's in-chat team diagram
   presentation, and test the whole CTO scenario with real models. Reconcile
   overlapping older plans as their work is implemented.

Acceptance evidence must cover:

- Designer creates/reuses a CTO, documentation researcher, project manager and
  reviewer with different models/tools; reload preserves the relationships.
- The Designer renders the proposed team in chat, then the saved revision
  after successful setup. The same saved revision renders the same nodes,
  relationships and style in the coordinator's Sub-agents tab.
- Headless visual checks compare both product surfaces with this plan's
  Mermaid reference: nested reporting structure, one shared specialist with
  two coordinators, long names, phone layout, light/dark themes, node navigation
  and the accessible list. Hidden agents do not leak through diagram source.
- A selected job shows specialist-created temporary workers distinctly;
  completing them preserves history without changing the saved team diagram.
- Partial setup failure leaves an honest proposed/saved state; streamed partial
  Mermaid and invalid diagram content cannot break chat or execute callbacks.
- A documentation-only request chooses the configured researcher without
  relying on a web-search tool; a trivial lookup avoids needless delegation.
- Independent requests overlap; dependent planning waits for evidence; results
  resume the correct coordinator once, including after worker restart.
- Three regular-agent levels work with bounded depth/cycles and aggregate
  spend. Stopping the job stops further fan-out and reaches its descendants.
- A specialist invoked by the CTO starts multiple temporary discovery workers,
  receives their results and returns its own synthesis to the CTO automatically.
  Mixed specialist/temporary branches share job spend, cancellation and lineage;
  no temporary branch becomes an extra saved specialist or loses its audit trail.
- Missing target access, disabled/deleted agent, revoked relationship, offline
  local host and unavailable subscription produce truthful recoverable states.
- Readable-but-not-invocable targets are refused; target-owner revocation and
  cross-organization links cannot be bypassed by editing the coordinator.
- The entire private brief/result/synthesis chain preserves source visibility;
  no peer acquires the Designer's or project operator's live-human authority.
- Concurrent callers using the same librarian have isolated job context; a
  shared specialist does not mean a shared conversation.
- Cost and quality comparison records actual configured models, total spend,
  duplicated reads, latency, source accuracy and successful completion.
- Equivalent English, Czech, informal and misspelled requests work through
  model judgment. Prompt-string tests alone cannot establish this.
- The agent page and conversation doorway pass relevant headless Playwright
  visual/interaction checks; all user-visible strings are translated.

Relevant existing tests were inspected, not rerun: `delegate.test.ts`,
`subtask-tools.test.ts`, `run-budget.test.ts`, `pa-tools/peer-delegation.test.ts`,
`execute/research-routing.test.ts`, `execute/tool-authorization.test.ts`,
`execute/tool-effect-ledger.test.ts`, `test/db/peer-mailbox-admission.test.ts`,
`test/db/mailbox-serialization.test.ts`, and `test/identity-delegation.test.ts`
under `worker/`. They cover useful local boundaries, not the proposed end-to-end
team contract. Future package tests use Turbo with `DATABASE_URL` as required by
the [testing standard](../standards/testing.md).

## Relationship to earlier work

The [August inter-agent communication plan](2026-08-11-inter-agent-communication/overview.md)
contains useful lifecycle requirements but its dated current-state audit is not
today's implementation. In particular, peer agent mail now exists and nested
`delegate` calls do pass policy/approval authorization. Do not carry its old
"live authorization bypass" claim forward as a present finding. Its broader
governed-bus proposal should be reconciled with the existing machinery before
implementation, not built as a second transport.

The [September prompt review](2026-09-27-agent-prompt-review.md) concerns truthful
capability descriptions and economical loading; this review adds the explicit
reusable-specialist requirement. The current authority rules remain in
[global agents](../standards/global-agents.md),
[agent ownership](../standards/agent-ownership.md),
[agent documents](../standards/agent-documents.md), and
[disclosure boundaries](../standards/disclosure-boundaries.md).
