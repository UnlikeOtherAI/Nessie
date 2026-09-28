# From a knowledge-work request to finished work

Status: core cooperation implementation, 28 September 2026; provider-specific
acceptance and measured routing improvements remain follow-on work.
Updated after the user's clarifications: this is general knowledge work, with
admin-curated model profiles, dynamic teams and one-sentence workflow design.
Approve a new team's setup, scope and budget once; execution within that
agreement is frictionless. Meaning is model-judged, with Jev for supported
classifications, never regex or keyword interpretation of the user's message.
The Shopify/Meta/Figma advertisement is an example, not the product boundary
or a requirement to build marketing integrations first.

The implemented contract is [outcome-led cooperation](../standards/outcome-cooperation.md):
durable jobs, a fallback Delivery Manager, bounded Designer requests, approved
job-scoped teams, curated profile revisions, access checkpoints, original-chat
delivery, stop/finish and optional save without activation. The broader examples
below describe the product direction, not verified customer integrations.
Configured ordinary agents are retained after job closure; automatic deletion
and a separate reusable-recipe authoring experience are not part of this slice.

An independent [Fable and kimix review](../reviews/2026-09-28-knowledge-work-cooperation.md)
supports the direction and records contracts to resolve before implementation:
durable job identity, job-only membership, bounded setup, profile revisions,
access resume and artifact lifetime. Those contracts now have implementation
and [verification procedures](../testing/outcome-cooperation.md); the historical
review reports remain a record of the pre-implementation findings.

## Recommendation

Make the primary experience **describe the outcome, receive finished work**.
A durable job owns the brief, decisions, evidence, outputs and execution
history. A temporary task team is the default arrangement for doing that job.
Reuse suitable specialists; create an agent only when the work needs a
separately configured role. Simple work can stay with one agent.

The user can inspect and edit the team, but does not need to name agents, wire
tools or select models before getting value. The Designer prepares a concrete
team, access/action scope and cost proposal for one meaningful initial review.
Power users can specify those choices in the same request. After approval,
ordinary execution does not ask again. After useful work, “make this a permanent
team” preserves the successful arrangement without rerunning the job.

The supplied advertisement describes an attractive acceptance scenario:
inspect a Shopify store and its Meta campaigns, compare observed competitor
ads, use a Figma brand kit, create ten new creatives, and place them in the
specified testing campaign for review without starting delivery. Perplexity's
own [Computer introduction](https://www.perplexity.ai/en-GB/hub/academy/what-is-perplexity-computer)
describes orchestration across models and connected tools. It does not, by
itself, verify every vendor-specific step in this advertisement.

Matching the experience requires reliable connections, evidence, asset
handoffs and verified external results as well as delegation. Assigning several
models is only one part of that contract.

## One accountable lead, with a default Delivery Manager

The Personal Assistant or the agent the person is already talking to remains
the front door. Every job has one lead responsible for the outcome. An
existing CTO, project manager or suitable agent owns that role when available;
otherwise a built-in **Delivery Manager** supplies it. Small requests do not
need another manager turn just to route them back to the same worker.

The lead owns the brief, output destination, dependencies, assignments,
blockers, budget, review and completion report. It consults the **Agent
Designer** when capabilities or team configuration are missing. The Designer
returns the composition, instructions, model/tool requirements, missing access
and applicable setup. It does not become a second execution manager.

```mermaid
flowchart TD
    person[Person in the original conversation]
    lead[Job lead: existing agent or Delivery Manager]
    designer[Agent Designer]
    specialistA[Specialist for one responsibility]
    specialistB[Specialist for another responsibility]
    outputs[Verified deliverables in their chosen homes]
    person --> lead
    lead -->|Request design when needed| designer
    designer -->|Return design and setup needs| lead
    lead --> specialistA
    lead --> specialistB
    specialistA -.-> workersA[Temporary workers]
    specialistB -.-> workersB[Temporary workers]
    specialistA --> outputs
    specialistB --> outputs
    outputs -->|Lead reviews and reports| person
```

This is a responsibility diagram, not a saved specialist graph: the Designer
request/return is a service interaction, not a roster cycle. Routine setup and
execution remain attached to the originating job. The person can still open
the Designer or inspect the team. Required approvals go to the actual resource
or policy approver; an agent called a manager cannot approve on their behalf.

**Preserved constraint:** saved specialist enlistment excludes system agents,
including coordinator endpoints
(`agent-specialist-access.ts`). `agent_handoff` requires a live requesting
person, is withheld from system agents and temporary children, and opens the
person's specialist DM rather than returning a background design result.

The implemented Manager uses bounded `lead` and `design` request/return kinds
through the existing services and durable runtime.
Preserve the requester, origin, disclosure and exact setup authority; do not
remove the current handoff restrictions or copy Designer identity tools into
workers. A shared system blueprint must keep job state and private context
scoped to the requesting person and authorized audience, never in an
organisation-wide to-do list or shared private memory.

## Administrator-curated model profiles

During setup of this functionality, the installation administrator defines a
small set of enabled model profiles. The same control belongs in hosted and
self-hosted administration: the operator establishes available routes and
limits, and an organisation can curate within what it is entitled to use.
Start with four or five profiles, with editable names and guidance; the number
is a useful default rather than a fixed enum or a requirement for five vendors.
The setup also establishes whether job-scoped team creation is available and
its permitted models, configuration actions and budget limits. Those are the
installation's bounds; they do not replace the user's approval of a concrete
new team and its cost. After that approval, configure and run the agreed team
without repeated prompts. Reuse an approved team for work inside its scope.
Resource access still follows its own live grants.

| Example profile | Guidance |
| --- | --- |
| Quick discovery | Economical searches, extraction and bounded inspection; escalate ambiguity. |
| Planning and reasoning | Decomposition, synthesis and difficult decisions. |
| Writing and production | Drafting, structured output, coding or domain production as configured. |
| Visual understanding | Read screenshots, charts and reference images when the model supports them. |
| Review and verification | Check outputs against the brief and evidence, using a suitable independent pass. |

Profiles may use the same underlying model; specialised image/audio generation
can be an explicit capability profile or tool. Vision input, image generation,
browser control and structured tool calls are distinct capabilities. Attaching
a favourable description cannot manufacture a capability a route lacks.

Each profile records its exact available provider/model or supported routing
configuration, verified capabilities, intended uses, limitations, task-specific
guidance, cost source and units, latency/capacity expectations, permitted data
handling and any explicitly configured escalation/alternative route. Keep
credentials in the existing provider/connection services. Guidance may shape
how a role works but cannot grant tools, widen permissions or override policy.
Modalities, tool calling, context limits and execution constraints are
validated fields separate from free-form suitability instructions.

Build this on the existing model catalogue and inference-routing profile
services (`api/src/services/inference-routing-profiles.ts`), not a second
provider registry. The proposed curation needs its owning admin surface and
setup doorway, plus a profile picker/details in Designer and team inspection.
Do not present the broader target-state model-provider spec as fully shipped.

Use authoritative available pricing and metered usage; show cost estimates as
estimates, with units and freshness, rather than hard-coding vendor rankings.
Subscription and local routes need their own quota/capacity treatment. A
person's linked AI plan is selected only with their explicit choice and within
its existing ownership restrictions, never silently used as the cheapest pool.

The lead/Designer chooses profiles from the work's requirements and the job
budget, applying the admin's guidance. This model-led decision must not be
implemented with keyword matching of the user's sentence. Code enforces actual
resource authority, explicit limits and concrete protocol constraints; it does
not turn suitability guidance or an incomplete capability catalogue into an
allow-list of kinds of work. Missing or stale capability/availability metadata
is unknown, not a denial: inspect or attempt an authorized bounded operation
where appropriate. Preserve explicit model choices; do not silently substitute
a forbidden route. Record the profile revision and actual selected route with
the job for inspection.
Saved teams reference the profiles; a new job resolves their current permitted
revision. An explicit model pin is honoured while it remains available and
authorized. Disabling a route or revoking access is not overridden by an old
saved team or cached plan.
Active jobs keep their resolved plan revision: editing profile guidance must
not silently redesign running work. Security restrictions apply immediately.
An alternative route must satisfy the same authority and budget; record any
substitution and pause the affected work when no eligible option remains.

The first version can use these curated profiles and a clear economical
default. Measured quality, cost and latency can improve selection later;
an autonomous routing optimiser is not required before dynamic teams work.

## Deterministic enforcement boundary — maintainer audit

The user requested this check from the primary maintainer alone after the
independent reviews, then clarified the boundary: keep meaningful initial
team/setup/cost approvals; avoid regex, keyword or other deterministic rules
deciding what a message means. Once setup is agreed, routine execution should
be frictionless. Structural authority and budget checks still apply. This
section defines the boundary applied in the implementation and its review.

**Meaning and coordination are model decisions.** Intent, relevance, whether
work needs a team, suitable lead/model/roles, decomposition, whether a question
is needed, project placement, output format and semantic quality are judged by
the model using the request and context. Do not implement regexes, keyword
rules, phrase matching, fixed task-category routing, mandatory five-role teams,
heuristic complexity thresholds or rigid step wizards. A four-or-five-profile
starting catalogue is guidance; it is not a classifier of permitted work.

**Runtime checks cover structural facts and real authority.** These include
resource ownership/grants, actual administrator-disabled routes, explicit
budget or concurrency limits, valid tool payloads, operation identities,
dependency completion, cancellation and duplicate-execution prevention.
They enforce the applicable constraint on the affected operation; they do not
invent a broader restriction on the user's objective or unrelated branches.
Do not replace the existing permission/budget/continuation services with a
second policy engine for delivery jobs.

**Unknown is not forbidden.** A readiness chip, an absent connector listing,
a stale health flag, a missing price estimate or incomplete model metadata
must not automatically stop the whole job. The lead can investigate, choose an
authorized alternative or ask for the exact missing access. A real explicit
budget must still be enforceable; unknown pricing does not mean free usage.
Report that specific unresolved constraint when it prevents an operation.

**Approve setup once, then execute within it.** The proposed persisted setup
authority records the agreed team, access/action scope, model choices and
budget, together with the authorizer and applicable standing policy. New team
design and material changes receive the review described below. Applying that
approved configuration, delegating work, branching temporary workers, retrying
and choosing eligible models within its limits need no further team approval.
Existing policy-required approvals remain enforced. Whether a request changes
the agreement's meaning is model-judged; code must not infer authorization
from matching words in the message. Approval never creates a missing grant.

**Release checks protect cleanup, not completion.** If retiring a job-only
agent could lose access to a file or affect another job, keep its record safely
inactive. Do not withhold already verified deliverables, keep executing, or
ask the user to approve completion merely because cleanup cannot yet finish.

**Existing brittle boundaries need explicit treatment.** The shipped
`agent_design_discover` definition uses `identityDelegatedOnly` and
`requiresLiveRequester`; its handler rejects noninteractive or non-user turns.
Saved roster admission excludes system agents and temporary children;
Designer handoff/setup have their own home-DM and live-requester rules. Those
are actual deterministic availability restrictions, not model decisions.
They explain the current code, but are not a requirement to reproduce every
restriction in the new manager flow. The design must preserve actual identity,
resource authority and disclosure while providing the needed authorized
background path, rather than declare background work impossible because of
agent class or conversation placement alone.

The shipped Designer prompt says to present setup and apply it “when they
accept.” That remains appropriate for a new team or material setup change.
The new job flow must reuse the recorded approval instead of restarting that
conversation for every assignment or job inside the approved arrangement.

Acceptance includes reviewing a new team's setup/cost once, then an authorized
natural-language request reaching execution without a second team approval;
stale/unknown capability metadata causing discovery rather than a blanket
refusal; an actual revoked grant stopping only affected operations; and
deferred cleanup leaving the delivered work accessible. Include non-English,
informal and misspelled requests so no hidden English-specific routing rule
supplies meaning.

### Use Jev for focused classifications

Jev is already the platform's model-based classifier. Reuse the existing
Ledger evaluator and attribution for supported, bounded enum questions;
do not add a keyword classifier or require administrators to configure Jev
as another ordinary worker profile. Existing uses include channel engagement
and completion review; see [channel decisions](../standards/channel-decision-policy.md)
and [run decisions](../standards/tech-and-run-budgets.md).

New cooperation classifications need explicit questions, contextual evidence,
validated answers and multilingual evaluation. They are proposed work, not an
already-shipped team or model selector. Jev can answer a focused question;
the lead/Designer still reasons about decomposition, team design, tool and
model suitability, and consequential ambiguity. For these new cooperation
decisions, low confidence, an unsupported question or unavailable evaluation
hands the decision to the main model, rather than refusing work or asking the
user to interpret a confidence score. Ask the user only for a genuinely
missing consequential choice. Respect the existing inference/data lane and
budget; fallback cannot bypass either.

Preserve existing policy-specific behaviour: ordinary engagement without a
configured channel policy already uses Jev first and the generative
orchestrator on doubt; an explicitly configured channel policy abstains on
uncertain automatic effects and does not use that generative fallback. This
proposal does not change those policies. Deterministic validation/dispatch of
a model's structured choice is acceptable; deriving its meaning from message
patterns is not. Neither Jev nor the main model can manufacture approval,
grant access or bypass the actual approved scope.

## Visibility without approval fatigue

Ordinary planning and entitled discovery can proceed from the request. Before
building a newly designed team, present one compact, editable proposal with
its structure, roles/model profiles, deliverables, destination/audience,
access/action scope, estimated cost and explicit budget. Include activation
and stop conditions when ongoing work is requested. The user approves that
concrete setup once; acceptance may be conversational or through the existing
card. A cost estimate is information, not permission to exceed the budget.

After approval, execution inside that agreement proceeds without repeated
prompts. Do not require “Approve team” for every job using an approved team,
every temporary worker or every model choice within the agreed profiles and
budget. If the user has already explicitly accepted the concrete setup and
limits, do not ask again merely to obtain a button press. Honour an explicit
request to plan first or wait before execution.

The thumbnail can say **Working** when authorized or **Needs your input** when
a decision is missing. Execution/access state comes from server results; the
model-generated diagram is an explanation, never an authorization token.

| Situation | Proposed default |
| --- | --- |
| A newly designed team, including a new task team | Present its setup, scope, estimated cost and budget for one initial approval before building it. |
| Research, drafting and eligible delegation within approved scope | Start and make the plan inspectable. |
| Configuring the specialists in an approved design | Apply the agreed configuration automatically; do not request a second approval per agent. |
| Temporary workers, ordinary retries or eligible model selection within agreed limits | Execute without another team approval; preserve explicit model pins. |
| Missing login or resource/tool permission | Ask for the exact access through the existing connection/grant flow. |
| Material change to the approved team, budget, access, action scope or audience/destination | Show and approve the specific change; continue unaffected authorized work. |
| Ambiguous source of truth or other consequential choice | Ask only for that unresolved choice; continue independent work. |
| External action specifically requested and permitted | Execute within scope, subject to existing policy gates. |
| Action beyond the request, required policy approval or new ongoing work | Resolve that specific decision before the action. |
| Explicit request to save a team or create a project | Act within the person's authority without asking the same question again. |

“Prepare drafts” does not authorize sending or publishing them. Conversely,
an already authorized external action should not acquire a redundant approval
just because several agents help perform it. Mandatory tool/service approvals
still apply, including on delegated runs.

The shipped Designer uses Accept/Edit/Decline before applying reviewed
persistent configuration; see [operating proposals](../standards/agent-design-proposals.md).
Extend that review to new task-team setup and its costs, then persist and reuse
the approval through execution. It needs an explicit setup authority contract
before prompts advertise automatic application of approved specialist designs.
The approval covers the agreed arrangement; it does not replace ownership,
resource grants, provider consent or policy. Reorganizing assignments inside
that arrangement does not itself create a new approval requirement.

## Team lifetime is separate from ongoing execution

Use **task team** and **saved team**. “External hires” suggests external people
or a separate trust boundary. Designed specialists remain ordinary agents
with their own configuration; existing temporary workers remain available to
both leads and specialists.

A task team may borrow reusable specialists, configure specialists solely for
this job and use disposable workers. Track these lifetimes explicitly. A
job-only configured specialist is different from a generic worker inheriting
a parent's snapshot; do not infer lifetime from its name or reuse worker
ancestry as a team classification.

| Choice after delivery | Meaning |
| --- | --- |
| **Finish** — default | Settle the job, release its assignments/resources and retain results/history. No button is required simply to dismiss completed work. |
| **Save this team / Make permanent** | Preserve roles, relationships and settings for reuse. The saved team stays idle. |
| **Use this workflow again** | Save the method, inputs/outputs and checks; reusable roles may be resolved on its next invocation. |
| **Keep working** | Continue the brief or resolve its changed scope. |
| **Run regularly / Monitor changes** | Configure explicit activation, action scope, budget, destination, notifications and stop control. |

Saving a team preserves the useful arrangement, including selected model
profiles and specialist instructions, without rerunning the work or enabling
triggers. Keep private job inputs and results out of reusable instructions
unless explicitly retained for an authorized audience; saving a team must
not turn its last job's private context into shared agent memory.
Promotion does not make job-only browser sessions, grants, workers or budgets
permanent. Resolve the standing access actually needed, preserve borrowed
agents' owners, and give new saved configuration an explicit owner without
widening its audience. Missing permanent access can remain a visible setup
requirement; it need not prevent saving the useful design.
Saving a workflow need not retain every one-off agent. Offer these
follow-ups when useful, rather than showing every lifecycle action after a
trivial answer. An explicit one-sentence save request is sufficient intent;
resolve only missing ownership, audience or resource authority.

**Disassemble means release this job's arrangement.** Do not remove a shared
saved-roster edge or delete a borrowed specialist serving another job. Retire
newly created job-only agents only after assignments settle and no retained
team, other job, trigger or resource depends on them. A parent model turn
ending is not completion of all descendants. Stopping ongoing work disables
its future activation and fences late callbacks.

Preserve evidence, files, receipts and audit history under their disclosure
rules. Deliver outputs into an enduring authorized chat/project/document home
before retiring job-only agents. Existing soft deletion hides agents from
ordinary reads; retaining their rows alone does not keep every document
reachable ([agent ownership](../standards/agent-ownership.md)). Cleanup must
not widen an output's audience or remove another job's access.

## Outputs and projects follow the work

Establish a delivery contract: outcome, format, audience, destination, review
criteria and any required external state. Infer clear defaults; ask only when
the choice materially changes the work. A short answer can remain in chat.

| Work | Natural output |
| --- | --- |
| Research, analysis or policy | Editable document with evidence and a concise chat summary. |
| Forecast, reconciliation or comparison | Spreadsheet or dataset with assumptions and provenance. |
| Presentation or creative work | Slides, images or native files with previews/source assets. |
| Software or operations | Requested code change, tickets, records or workflow with verified links. |
| External-service work | Actual remote objects in the requested state, plus receipts and links. |
| Ongoing responsibility | Workflow/watch with its latest result, activation and visible stop control. |

The original conversation receives one completion card with previews/links,
material findings, unfinished items and relevant next actions. The lead checks
that promised outputs exist, are readable by their intended recipients and
match the agreed destination/state. An agent saying “done” is insufficient.
Documents are an output type, not a compulsory wrapper for every result.

Projects are optional enduring containers, not a prerequisite for delegation.
Use the explicitly selected project when authorized; otherwise a one-off job
stays in its originating private context. Reading several projects does not
select a destination. Reuse an appropriate existing project, asking when
placement or audience is ambiguous.

Create or suggest a project when the work needs an enduring shared workspace,
distinct participants/access, a board/backlog or a long-running goal. Several
independent programmes can justify several projects; several agents or files
do not. An explicit request to create the project needs only its missing
ownership/audience choices resolved. Later attachment to a project uses the
normal access/disclosure rules and must not expose private source material.

## One-sentence workflows for power users

Natural language is an authoring interface to a durable, editable workflow.
For example: “Every Friday, have our project manager review the delivery
board, use the economical research profile for linked documentation, ask our
CTO to review risks, and put a short report in this project's Docs.” The same
interface supports a one-off job, an explicit custom lead, model profiles,
dependencies, tools, output format, stopping conditions and ongoing activation.

The model resolves named resources using authorized discovery and produces
structured configuration with the original request and its resolved meaning.
No keyword parser decides intent. Show the diagram, outputs, costs, budget and
activation in an editable card. A new team/setup gets one concrete initial
approval; an invocation within an already approved arrangement starts directly.
If an account, destination, timezone or action scope is genuinely ambiguous,
ask that one question instead of making the person complete a wizard.
Identify unsupported operations before claiming the workflow is ready. Every
saved workflow needs a clear owner and completion criteria; ongoing execution
also needs limits and a stop condition.

Follow-ups such as “run this once”, “use the stronger reviewer”, “make this
team permanent” or “change it to Monday” edit the relevant job/team/workflow
through the same services and authorization. Preview material changes;
preserve completed stages and version reusable definitions. Saving, scheduling
and rerunning remain separate actions with separate semantics.

Reuse existing workflow templates, installations, triggers and task-set
contracts where appropriate. No separate power-user engine or scheduler is
needed. The conversational card is the authoring doorway; existing workflow
details, team graph and artifact homes remain the inspection/editing surfaces.

## Baseline review and remaining product work

This table records the baseline inspected for the design. The core gaps in its
first five rows are now addressed by the implementation described above:
job-scoped teams and lifetimes, original-chat inspection, curated profiles,
Manager–Designer returns, initial setup approval and exact access resume.
The connected-service, media and reusable-recipe gaps remain separate work.

| Requirement | Repository evidence | Remaining work |
| --- | --- | --- |
| Reusable specialist teams | `AgentSpecialist`, `AgentDelegation`, [specialist standard](../standards/specialist-teams.md), `worker/src/run/execute/specialist-routing.ts` | Job-scoped configured teams, explicit lifetime/ownership and safe release without changing shared rosters. |
| Parallel work and dependent stages | Durable assignments, dependencies, automatic returns, isolated threads and family budgets | Present business milestones and resumable deliverables together in the originating task. |
| Different models for different work | Each ordinary agent has its own provider/model or model plan; `packages/team-admin/src/agent-specialist-graph.ts` exposes the choice | Admin-curated capability/cost profiles for dynamic teams, followed by measured routing improvements. Current per-agent configuration is not that selector. |
| Temporary branches | `delegate`, `history_lookup`, `spawn_subtask` remain available within their authority and nesting limits | Use them for bounded research or variants without leaving a permanent agent for every job. |
| Automatic setup conversation | Designer agent/model/tool/team configuration and handoff exist; [operating proposals](../standards/agent-design-proposals.md) adds inspection and preview | Bounded manager–Designer request/return, one initial team/setup/cost approval reused during execution, and continuity through access/resume. |
| Model-based classification | Jev via the Ledger evaluator; `packages/runtime/src/engagement-decisions.ts`, `run-decisions.ts`, and [channel decisions](../standards/channel-decision-policy.md) | Explicit cooperation questions and evaluation; reuse supported classifications, with the main model handling doubt in new cooperation decisions. Existing policy-specific abstention stays intact. |
| Connected tools | MCP registry, installation, OAuth, tool discovery and grants; `packages/runtime/src/builtin-connector-tools.ts` | No dedicated Shopify/Meta audit or campaign delivery implementation was found. A registry result does not establish installed tools or usable account access. |
| Browser and event work | Granted cloud browsers and executor tools; schedule, interval, event and webhook trigger schemas | Prove login, unattended authority, event delivery and the exact write operation for each actual service. |
| Figma visual context | Figma is suggested in `packages/mcp-manage/src/apps/app-home-suggestions.ts`; generic MCP supports its connection | Remote MCP content currently becomes text in `worker/src/run/tool-dispatch.ts`; `mcp-toolset.ts` does not return attachment-backed `imageRefs`. Close this path so visual results reliably reach vision input. |
| Image generation | Native portrait generation in `packages/team-admin/src/agent-avatar-generation.ts` | General creative generation/editing with reference images, requested dimensions, persistent assets and review is a separate capability. A verified external tool could supply it. |
| Reports and assets | Authorized attachment read/upload, documents, datasets and spreadsheet export | Structured creative packages, asset references between jobs and platform-specific validation/read-back for campaign delivery. |
| Reusable execution | Versioned workflow templates, installations, triggers and runs; sequential Task Sets with pinned inputs and document delivery | Package the successful workflow as an easy reusable recipe. The broader skills marketplace in `docs/skills.md` has no corresponding runtime implementation found in this review. |
| External draft completion | Generic connector/browser execution exists | No dedicated Meta campaign draft pipeline was found. Define and verify the actual remote draft state before claiming delivery. |

Code evidence is from this task's checkout and its specialist-team baseline.
No configured tenant integrations were queried for this review.

## The user journey

1. **Ask for the result in an ordinary conversation.** Preserve any lead,
   workflow, accounts, dates, audience, limits, formats or model preferences
   already given. Use the existing suitable lead or default Delivery Manager.
2. **Inspect quietly.** Read entitled accounts, projects, agents, brand assets
   and exact tool capabilities. Reuse the user's selected resources. Ask about
   genuinely ambiguous accounts or decisions that materially change the work.
3. **Show an inspectable plan.** The thumbnail shows the task team, connected
   systems and missing setup. Name deliverables, destination, action scope,
   estimated cost and budget. Choose eligible admin-curated profiles; detailed
   model/tool choices stay editable. Approve a new team's setup once before
   building it. Reusing an approved arrangement does not reopen that approval.
4. **Connect only what is missing, in place.** Keep the original job and plan
   while OAuth or browser login completes. A connection already authorized for
   this purpose should be reusable. Connection ownership and agent permissions
   remain separate; the plan clearly shows additional grants it needs.
5. **Run the authorized scope.** Apply the approved configuration and delegate,
   branch temporary workers and retry without extra team confirmation. Pause
   only blocked branches for required access or material changes.
   Standing workflows repeat within their authority; relevant policy gates
   and changed scope still apply.
6. **Deliver and finish.** Show native output previews, findings, evidence and
   verified destination links. Revise/retry individual items; release the
   completed task team while keeping its work. Offer useful save/reuse or
   ongoing-work choices without requiring a cleanup decision.

Keep these homes: Designer chat for setup, Sub-agents for the reusable roster,
existing project tickets/checklists for tracked project work, Docs for written
outputs, and attachment surfaces for media. Private one-off work stays in its
original context. The chat links to these homes and the job graph; lifecycle
controls belong there too. Do not add another unrelated work dashboard.

## Worked example: marketing with temporary workers

This is a proposed team, not automatically created configuration:

```mermaid
flowchart TD
    lead[Campaign lead]
    analysis[Research and measurement specialist]
    creative[Brand and creative specialist]
    delivery[Campaign delivery specialist]
    lead --> analysis
    lead --> creative
    lead --> delivery
    analysis -.-> research[Temporary research workers]
    creative -.-> variants[Temporary creative workers]
```

Use separate permanent agents when instructions, access, model configuration
or recurring responsibility differ. Reuse one competent specialist for multiple
isolated assignments where appropriate. Ten creative variants are ten outputs,
not a reason to create ten permanent agents. A one-off request can use existing
specialists plus temporary workers; an ongoing marketing operation warrants a
saved team.

The work has dependencies even though its early stages can overlap:

```mermaid
flowchart TD
    brief[Agreed outcome and connected resources]
    brief --> shop[Store performance audit]
    brief --> ads[Own campaign audit]
    brief --> competitors[Observed competitor ads]
    brief --> brand[Brand references and rules]
    shop --> synthesis[Evidence and test hypotheses]
    ads --> synthesis
    competitors --> synthesis
    synthesis --> copy[Copy variants]
    synthesis --> visual[Visual variants]
    brand --> copy
    brand --> visual
    copy --> quality[Brand and technical review]
    visual --> quality
    quality --> export[Create and verify requested remote drafts]
    export --> review[One deliverable pack for the user]
```

This chart describes jobs; it does not imply an agent for every box. The
coordinator owns synthesis and completion, and retries only failed work.

## Engineering work that makes the experience dependable

**Connection readiness.** Extend the existing tool catalogue and connection
services with an operation-level assessment: account/resource, supported read
or write, authorization, last verification, restrictions, and setup doorway.
Distinguish supported, connected, authorized and successfully exercised. Reuse
existing provider services rather than creating a second credential registry.

**Data and evidence.** Persist source snapshots with the period, timezone,
currency, attribution window, requested dimensions and source IDs. Shopify and
Meta figures must not be silently summed as though they share one attribution
model. The system can identify correlations and hypotheses; causal claims need
an appropriate test. Competitor observations retain URLs and observation times.

**Media and handoffs.** Give dependent jobs typed references to versioned
documents, datasets and images, with the existing access and disclosure basis.
Models receive concise instructions and relevant excerpts, while the actual
files remain recoverable. Extend the remote MCP path to materialize supported
media through the shared file service and existing vision-reference path.
Do not duplicate base64 images through every model's conversation or pass
remote result URLs as though they were authorized internal attachments.
Specialist completion persists `resultText` and dependent dispatch
concatenates it into the next brief (`worker/src/run/delegation/completion.ts`
and `dispatch.ts`). Outcome jobs now also register typed artifact references
with producing runs and live disclosure checks. Provider-specific structured
asset handoffs and remote-media materialization remain additional work.

**Creative output.** A reusable operation needs reference assets, style and
product constraints, copy, formats and variation count. Save outputs with
their input versions and generation settings. The review checks brand facts,
spelling, image dimensions, links and required destination fields. Use verified
available image services; model brand names in an advertisement are not a
capability or quality test.

**External completion.** Persist the selected destination, exact submitted
payload, idempotency identity and returned remote IDs. Read back the resulting
objects and their delivery state. After a timeout, reconcile before retrying;
do not create duplicate ads. Reopening a job resumes its completed stages.
Draft preparation, paused remote ads and active delivery must remain distinct
states, explained using the actual supported provider behavior.

**Model selection.** First select among eligible tools/models using task
capability, available credentials, privacy constraints, budget and latency.
Then use measured task quality and cost to improve choices. Preserve explicit
user preferences. Allow escalation when evidence or output quality is
insufficient; show the chosen route and reason in details. Do not hard-code
claims such as one vendor always being best at planning or cheapest at research.

## Reusable skills and automatic creation

Keep the concepts clear: an **agent** owns a role and its allowed resources;
a **skill** describes a reusable way to get a result; a **job** is one execution
with specific inputs and outputs. Reuse the existing workflow/task-set/document
primitives where their contracts fit. Do not introduce another scheduler or
parallel workflow engine to implement this experience.

Workflows already support versioned templates, pinned installations, bound
step outputs and triggers (`packages/runtime/src/builtin-workflow-authoring-tools.ts`).
Their steps execute in order; an agent step can invoke a coordinator that fans
out specialists. Task Sets are deliberately sequential record workloads and
already deliver an output document reference to an authorized receiver
(`worker/src/task-sets/delivery.ts`, [artifact contract](../standards/task-set-artifacts.md)).
Use each for that responsibility. A full skills marketplace is a future design,
not a prerequisite for making a useful workflow repeatable.

After a successful run, offer **Use this again** when useful. Its editable recipe records
required capabilities, expected inputs and outputs, specialist roles, work
dependencies, quality checks, action limits and optional activation. It stores
resource references and declared requirements, never copied credentials or
inherited permissions. Next time, re-resolve the references and current access.
The saved team remains inspectable and editable in Sub-agents. A recipe and
its team can be saved independently; neither activates ongoing work by itself.

## What the advertisement leaves unproven

- Public competitor ads are examples of what is running, not verified
  competitor sales or profitability. Meta's [Ad Library explanation](https://about.fb.com/news/2019/03/a-better-way-to-learn-about-ads/amp/)
  establishes public active-ad visibility; it does not establish the claim
  that these examples are winners. Coverage and API access require current
  verification for the selected market and source.
- Shopify's [ShopifyQL endpoint](https://shopify.dev/docs/api/admin-graphql/latest/queries/shopifyqlQuery)
  supports tabular analysis but documents access requirements. A Shopify
  connection alone is not proof that the required reports are accessible.
- Figma's [file endpoints](https://developers.figma.com/docs/rest-api/file-endpoints/)
  support authorized file reads and image exports. Nessie must inspect the
  chosen file and preserve the visual data it actually receives.
- Meta's current [official Ad SDK object](https://github.com/facebook/facebook-python-business-sdk/blob/main/facebook_business/adobjects/ad.py)
  distinguishes configured and effective statuses and includes `PAUSED` in its
  status enum. This does not establish that an API-created paused ad is the
  same object as an unpublished Ads Manager draft. Validate the chosen path
  against a real test account; do not silently substitute one for the other.

## Recommended delivery order

1. Define the general job/delivery contract, accountable lead and team
   lifecycle. Resolve manager–Designer authority and one initial setup/cost
   approval that remains valid through execution. Reuse Jev for supported
   classifications and define/evaluate any new cooperation questions.
   Add admin curation of four or five editable model profiles over the existing
   catalogue and inference services, with validation and setup/inspection UI.
2. Build the smallest complete flow with available capabilities: request,
   appropriate task team, scoped access interruption when needed, useful
   artifact, verification, delivery and safe team release. Exercise private
   chat and existing-project placement without creating fake projects.
3. Prove the same flow with structurally different work: a research document,
   an existing ticket-board update and a visual/structured output. Include a
   verified external operation where a suitable provider is available. Show
   unsupported operations as gaps, never invented completion.
4. Add one-sentence save/reuse and explicit ongoing activation, with reconnect,
   restart and stop. Evaluate marketing and purchasing as further acceptance
   cases without baking their roles into the core.
5. Improve model choices using measured quality, latency and cost. Track
   interventions, useful output per cost, time to review, lost-access recovery,
   duplicate external writes and correctness of completion claims.

Acceptance covers expired sign-in, revoked grants, unavailable routes, stale
pricing, ambiguous destination, partial delivery, callback retries, worker
restart and late results after closure. Test saving a team without activation,
reusing it with current access, and a shared specialist serving two jobs while
one finishes. Outputs must remain reachable after the task team is released;
project placement must preserve privacy. The same request must work through
the concise conversational path and advanced workflow editing.

“Approve important setup once, then work frictionlessly within it” is an
acceptance criterion alongside “no unauthorized action.” Test new-team review,
approved specialist configuration, temporary branching, retries, reuse and
model selection without repeat prompts; a material budget/scope change asks
only for that change. Evaluate Jev uncertainty handing new cooperation
decisions to the main model, without altering configured channel policies.
Include non-English, slang and misspellings in intent/classification fixtures;
no message regex or keyword list supplies meaning. Scripted tests prove
enforcement and recovery; live-model/provider evaluations prove useful
decomposition and finished work.
