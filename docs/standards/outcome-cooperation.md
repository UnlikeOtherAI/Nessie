# Outcome-led cooperation

The owning surface is the job in its **originating conversation**. Its message
opens live details, the shared team diagram, deliverables and lifecycle controls.
**Agent → Sub-agents** reuses those details for an ordinary lead's selected job;
after saving a Delivery Manager team it links to the new ordinary coordinator.
**Settings → Models** owns curated profiles and their publication. The Designer
discovers those profiles when preparing a team. No separate work dashboard,
provider catalogue or execution engine is introduced.

## Lead, design and one setup approval

`OutcomeJob` is durable identity across the original request, approval turns,
assignments, continuations and access recovery. It is separate from `Task` and
can refer to an existing project/task. A private request does not create a
project merely because it has several agents or outputs.

The current agent chooses whether to own the outcome or request the built-in
Delivery Manager. The Manager has one blueprint row per organisation, while
each person's assignments use that person's private system-agent conversation.
Job state stays in the job. Background `lead` and `design` assignments use the
existing durable delegation queue and return contract. They do not relax
`agent_handoff`, copy Designer identity tools or grant unattended setup access.

The Designer's bounded job discovery reads entitled work systems, available
agents and enabled published model profiles. Relevant follow-up inspection
uses existing authorized tools. Missing or stale inventory is unknown. The
model chooses roles, dependencies, lead, model, output form and questions;
there is no keyword classifier, mandatory role list or complexity threshold.
Existing Jev classifications and their uncertainty handling remain in force;
new cooperation judgements use the main model rather than invented labels.

A proposed setup records new agent definitions, existing agent references,
responsibilities, tool/model choices, resources, allowed actions, audience,
destination, deliverables and estimated cost. A suggested effort in money,
tokens or tool calls is optional advice that never stops the job. New agent
definitions are data until acceptance. The original conversation shows an
Accept/Edit/Decline card with the same safe diagram renderer used elsewhere.
Only the requester's persisted Accept response authorizes its exact immutable
revision. A statement supplied by a model is not approval evidence.

Job visibility and draft visibility are separate. An external `clients_outbox`
destination requires `audience: "team"` on the destination itself. The card
must tell the requester that everyone on the team can read drafts and that
sending requires separate approval. Existing private jobs and their agents
can stay private. Older cards without that disclosure cannot release private
sources to the Outbox. Present a new revision for approval.

Approval materializes ordinary requester-owned agents through normal creation
services and job-scoped specialist membership through reserved identities.
Retries reuse that setup. Stop, replacement and approval share the job lock.
Approval never creates an absent connector, account, executor or browser grant.
Material changes receive a revised setup; ordinary delegation, temporary
branching and retries within the accepted arrangement need no new team card.
The accepted semantic scope follows every job run as instructions. Code checks
actual grants, structured identities, explicit limits and execution invariants;
it does not interpret action prose using string matching.

## Execution and profiles

Saved specialists and job-only specialists remain ordinary agents with their
own instructions and tools. `delegate`, `history_lookup` and `spawn_subtask`
retain their existing boundaries; specialists can use temporary workers.
Assignments retain job identity even when acceptance or resume creates another
root run. Independent assignments may overlap, dependencies retain their
existing queue semantics, and nested results return upstream before synthesis.

Curated profiles extend `InferenceRoutingProfile`; see
[curated model profiles](curated-model-profiles.md). A proposal pins a published
revision, and dispatch applies its actual provider/model route. Profile labels
and suitability guidance do not manufacture capabilities or grant resources.
The first implementation executes single-stage executor profiles; it does not
activate the legacy multistage routing design. Existing work retains reviewed
guidance while explicit disablement and live route restrictions still apply.

The existing run-budget machinery accounts for the job across its attached
roots and branches. An approved USD spend, token or tool-call limit is explicit;
administrator cost estimates are explanatory, not provider metering. Missing
prices are unknown, not zero. Concurrent in-flight calls can cross a threshold
as with ordinary run budgets; no new budget clock charges time waiting for
access. A profile edit cannot silently substitute a model in approved work.

## Missing access and recovery

An access block names one unfinished operation, its agent/run, stable operation
identity, exact connector tool, executor operation or browser session,
and any already completed effects. The affected run parks in `waiting_input`
with an `access_required` checkpoint. Other authorized branches can continue.

The job details expose setup and **Resume**. Resume checks the actual current
grant and descriptor/scope, atomically claims the block, and uses the existing
checkpoint resume service. It does not restart completed stages from a summary.
A browser session counts as present once the person resuming has signed it
in through their own browser (an agent's sign-in card names that session),
and only a session the waiting run could open: the team session or that
person's own personal session, in the team its conversation resolves to. The
wait's session id is the model's, so it is never trusted beyond that.
Unsupported or
still-missing access remains a precise unresolved operation. A successful
resume is permission to retry, not proof that a remote write succeeded.

## Delivery, finish, stop and save

The lead reviews results and reports them in the originating conversation.
Typed artifact references retain their producing run and disclosure basis.
The live presenter rechecks both provenance and the resource's current access
before returning metadata or a link. Registering an external URL does not mark
the remote operation verified. A concise chat result needs no document row.

Finish settles the job and closes obsolete access waits. Closed jobs cannot
dispatch new work, but authorized historical results can still return to the
origin. Stop reaches all attached roots, continuations and branches, preserving
shared agents and produced files. Job-only membership grants no standing roster
relationship after closure. Ordinary configured agents and historical records
are retained; this version does not silently delete user-owned agents.

**Save this team**, also available to the model after an explicit request,
uses the ordinary specialist configuration service. It requires existing edit
authority. A job led by an app-provided agent receives a new private ordinary coordinator;
the global blueprint never acquires a person's saved roster. Repeated saves
reuse the reserved coordinator. The historical job keeps its original lead.
Saving starts no runs, triggers or schedules, and copies no private job inputs
or grants into reusable instructions. Per-job overrides cannot silently rewrite
a borrowed agent's permanent configuration; those changes return to Designer
review. Saved teams resolve their agents' current permitted profiles next time.

## Public and machine surfaces

`/api/v1/agents/outcome-jobs` lists only jobs the current requester can read, with optional
explicit origin/root filters. `/:jobId` and `/:jobId/graph` provide one live
projection for chat and Sub-agents. POST actions are `finish`, `stop`,
`save-team` and `access/:blockId/resume`; none accepts an authority flag.
The web controls share pending state for that job in the current team session.
Only the access request being resumed changes its label. A failure appears on
the initiating card. Success refreshes the job details, graph and matching
root-run selection together, including the status shown under Sub-agents.
The worker's `outcome_job_*` tools provide start, open, discover, design, propose,
present, exact-card apply, artifact registration, access block, finish, stop and save.
These machine verbs have their user-facing doors in the conversation.
Opening an existing job on a later human turn preserves its original identity
and allows a focused revision without creating a duplicate job. Closed jobs
remain inspectable; doing the work again starts a separate job.

Service-specific connector installation, browser login, imports, mirroring,
webhooks and external writes still use their existing services and approvals.
This feature does not claim a working Shopify/Meta/Figma pipeline, arbitrary
remote media ingestion, or a new skills marketplace. Each actual operation
needs its own capability and result verification. Reusable workflows and
explicit ongoing activation retain their existing owners and trigger contracts.

Verification is described in [cooperation testing](../testing/outcome-cooperation.md).

### Scheduled work and requester turns

Only a live requester can create a goal or start, reopen or stop an outcome
job. Scheduled runs do not advertise these tools, even with an owner on the
trigger. A scheduled task must describe work it can perform directly with its
authorized inputs. An approved goal follows its own bound continuation path.
An agent must compare saved work with the request before reporting completion.
