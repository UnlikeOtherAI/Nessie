# Knowledge-work cooperation: Fable and kimix review

Requested by the user on 28 September 2026. Both reviewers independently read
the [general cooperation plan](../plans/2026-09-28-outcome-led-agent-cooperation.md)
at commit `c6300c4fb85e19a56a3a5c99e4f8f08db6221dbe`, in isolated clean
worktrees. This is a review of the proposal with source-code spot checks,
not live-provider verification, tests or approval of an implementation.

| Reviewer | Verified execution | Verdict and full report |
| --- | --- | --- |
| Claude Fable 5.1 | Installed Claude CLI; actual `claude-fable-5-1` in initialization and assistant metadata; only Read/Grep/Glob tools; exit 0 | **Ready with targeted changes.** [Eight findings and report](2026-09-28-knowledge-work-fable.md). |
| kimix / Kimi k3 | Installed kimix CLI on macOS; provider `kimi`, model `k3`, read-only sandbox in CLI turn metadata; completed turn and exit 0 | **Revise (minor).** [Two findings and report](2026-09-28-knowledge-work-kimix.md). |

Both support the product direction and found the sampled shipped-versus-
proposed claims accurate. Both request a concrete access/resume contract and
a smaller first delivery slice. Fable identifies additional decisions about
durable jobs, job-only membership, setup authority, persistence and delivery.
Neither reports a demonstrated runtime bug. Their reports remain independent;
neither reviewed the maintainer assessment below or later plan revisions.

## Findings and maintainer assessment

These are requirements for the next technical design pass, not fixes claimed
by this documentation change. The product requirements remain intact.

| Finding | Assessment and next design requirement |
| --- | --- |
| Fable 1 — durable job identity | Confirmed: delegation currently groups assignments and budgets by a root run. Name one persistent outcome record spanning runs, access waits and revisions. Evaluate the existing project-optional `Task` before adding a thin job record; do not add a scheduler or parallel execution engine. |
| Fable 2 — job-only membership | Confirmed: current specialist dispatch requires an enabled saved `AgentSpecialist` edge. Specify job-scoped membership/authority and agent lifetime so automatic assembly does not mutate a shared roster. Promotion to a saved team must use normal edit rights. |
| Fable 3 — saving or activating a manager-led team | Confirmed constraints: system agents cannot be roster endpoints, global triggers are restricted, and not every event path carries a requesting person. Define the valid saved-team lead and authorizer before save/activation. An ordinary owned coordinator is one option; making users choose it manually or limiting the system manager to one-off work is a proposed solution, not an accepted product restriction. |
| Fable 4 — setup during execution | Confirmed: existing Designer setup tools depend on a live home-DM identity context. Specify a bounded job setup authorization, structured design result and server-side application with live checks. Per the user's later clarification, record the initial approval of the concrete team, scope and budget, then reuse it without per-step confirmation. A worker must not inherit Designer identity privileges; missing explicit resource grants still use access requests. |
| Fable 5 — profile revisions and budget | Confirmed: current routing profiles are organisation-scoped, mutable and lack the proposed immutable guidance/cost revision. Add the revision/snapshot contract and authoritative capability source. Define aggregation across root runs while retaining existing token, cost and call limits; an admin-written capability description is not verification. |
| Fable 6 / Kimi P2 — access/resume | Confirmed gap: missing connection/grant/login is not an existing `tool.invoke` approval. Define a durable access-block record with exact agent/resource/operation, job/branch/stage identity, completed outputs/effects and an idempotent continuation claim. Verified access completion rechecks authorization and resumes only unfinished work. Reuse checkpoint/effect-ledger primitives where suitable; do not manufacture an approval or assume a connection event itself grants access. |
| Fable 7 — artifact lifetime before release | Prerequisite for automatic retirement: typed artifact references, intended-audience checks and durable storage/ownership. Test results whose provenance includes a job-only agent; do not strip disclosure scope to keep a file readable. If safe retirement cannot be proved, retain the record without active execution authority; do not block delivery or demand a completion approval. |
| Fable 8 / Kimi P3 — first slice too broad | Accept smaller implementation increments, with a real chat doorway and usable completion result in the first user-facing slice. Do not ship an unreachable backend-only capability. The user's explicit administrator model-profile setup remains part of the first complete feature release; interim engineering slices may exercise existing model configuration while that administration surface is built. |

The reviewers suggest different access implementations: Kimi favours extending
checkpoint continuation; Fable favours a structured blocked result and a new
assignment. The technical design must select a compatible mechanism after
checking revocation, dependency and job-budget behaviour. Both require the
same observable contract: MCP or browser access completion never re-executes
a completed stage or duplicates an external write.

The suggested sequencing changes do not remove dynamic specialists,
temporary workers, low-friction authorization, the default Delivery Manager,
optional projects, natural output formats, saving teams or one-sentence
workflow authoring. They identify prerequisite contracts and a way to verify
the experience incrementally.

## Subsequent primary-maintainer check

After these reviews the user asked the primary maintainer alone to check for
deterministic gating. Neither reviewer was re-engaged for that question. The
maintainer inspected the proposed checks, the new discovery-tool definition
and handler, the diagram schema, and the existing specialist/tool authority
boundaries. The [plan's enforcement-boundary section](../plans/2026-09-28-outcome-led-agent-cooperation.md#deterministic-enforcement-boundary--maintainer-audit)
records the result: deterministic authority/integrity checks exist and are
proposed, while semantic routing and coordination remain model-judged.

The plan was narrowed to prevent unknown capability/readiness metadata from
becoming blanket refusals, persisted setup authorization from becoming a new
approval ceremony, and cleanup checks from blocking completed delivery. It
also explicitly identifies the already-shipped live-turn discovery restriction
and other agent-class/context constraints that the background manager path
must address. This is a documentation correction; no runtime gate was added
or removed. The independent reports above did not review this later change.

The user subsequently clarified that basic approvals for a new team, setup
and cost are wanted; the objection is to regex/keyword interpretation of
messages and repeated friction once the arrangement is agreed. The primary
maintainer updated the plan accordingly: one concrete initial approval,
automatic execution inside it, and focused approval for material changes.
Temporary workers remain available without per-branch team approval. Jev is
explicitly included for supported classifications, with new cooperation
questions requiring implementation/evaluation and main-model reasoning on
doubt. Existing configured channel-policy abstention is unchanged. The
maintainer checked the channel decision standard, `engagement-decisions.ts`
and run-decision standard personally; neither reviewer was re-engaged.

## Source checks and limits

The maintainer checked the main constraints in
`packages/team-admin/src/agent-specialist-access.ts`,
`packages/team-admin/src/global-agent-blueprints.ts`,
`worker/src/run/delegation/records.ts`, `dispatch.ts` and `completion.ts`,
`worker/src/control/trigger-run.ts`, `document-trigger-run.ts`,
`worker/src/run/pa-tools/app-setup.ts`,
`api/src/services/inference-routing-profiles.ts`,
`packages/runtime/src/disclosure-viewer.ts` and the Prisma records for
`AgentDelegation`, `Task` and `InferenceRoutingProfile`.

The artifact-retirement question remains a required implementation test,
not a claim that the current requester can read every output after deletion.
`Task.projectId` is nullable today, so a general job must not require creating
a fake project merely to obtain an identifier or persistence.

Fable had no tool permission failures. Kimi's optional connector initialization
reported expired authentication, but the review used only local files and no
MCP calls; no authentication repair was attempted. A few Kimi file-inspection
commands failed and were retried or reported as limitations. These harness
warnings are not findings about Nessie. No live account state was inspected.

The final reports, prompts, session metadata and raw events are retained under
`C:/Users/ondre/.nessie/artifacts/knowledge-work-cooperation-review-20260928/`,
outside any checkout. Kimi's artifacts also remain on the Mac under
`/Users/dictator/.nessie/artifacts/knowledge-work-cooperation-review-20260928/kimix/`.
The original Windows plan-file SHA-256 was
`2eedb79b1433c580ae89ad59e53609c6be023e55e26c3bf18ee2f9834d6d4d48`;
the shared Git revision identifies the source across host line endings.
