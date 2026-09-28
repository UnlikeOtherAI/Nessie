# Knowledge-work cooperation — Fable review

Independent read-only review of commit `c6300c4fb85e19a56a3a5c99e4f8f08db6221dbe`.
Model `claude-fable-5-1`, verified in CLI initialization and assistant messages;
session `49e17801-2d79-4205-bd2d-24fa4c010359`, successful result and exit 0.
The CLI exposed only Read/Grep/Glob. No repository edits or tests occurred.

[Review record and maintainer assessment](2026-09-28-knowledge-work-cooperation.md).
The reviewer report below is reproduced without editorial changes. Line
references describe the pinned revision, not later edits.

---

**Verdict: ready with targeted changes.** The product direction holds up, and the plan's claims about the current code checked out. Four structural decisions (findings 1–4) need to be written into the plan before step 1 code starts. I only read code and docs, within the scope you set. I didn't edit, test or run anything.

**Repo claims I checked:** these statements in the plan match the code:
- Blueprints contain only Agent Designer and Dashboard Designer (`global-agent-blueprints.ts:257-260`).
- System agents and child agents can't be enlisted (`agent-specialist-access.ts:39`).
- The `agent_handoff` limits are as described (`global-agents.md:297-310`).
- `resultText` is simply concatenated into the next brief (`dispatch.ts:159-167`).
- `mcp-toolset.ts` never produces `imageRefs`.

I found no bugs in shipped code. Everything below is either a deliberate rule in shipped code that the design must work with, or a gap in the proposal.

## Findings

**1. High – The "durable job" has no named record.** (Plan L18-19, L444 "Reopening a job resumes", L501; `dispatch.ts:54`)
- **Evidence:** Today a job is `AgentDelegation.rootRunId`, a single run. The family budget, the 32-assignment and 16-continuation limits, and the dependency checks are all per root run (`dispatch.ts:62-78`). A new coordinator turn gets a new root.
- **Consequence:** "Keep working", resuming after OAuth, "record the profile revision with the job", the completion card, team release and "Make permanent" all need something that outlives one root run. Nothing holds that today, so each feature would invent its own.
- **Fix:** In step 1, name one small job record: requester, origin thread, lead agent, root run ids, resolved profile snapshot, setup grant (finding 4), artifact refs and lifecycle state. Root runs point to it. It needs no scheduler or engine.

**2. High – A job-only specialist can't be assigned work without writing to the lead's saved roster.** (Plan L201-205, L230-231; `agent-specialist-access.ts:66-76`, `dispatch.ts:36-45`, `@@unique([coordinatorAgentId, specialistAgentId])`)
- **Evidence:** Assigning work to a specialist requires an enabled `AgentSpecialist` edge, and that edge *is* the saved roster.
- **Consequence:**
  - Creating a job-only specialist writes a permanent edge before any save.
  - Release then has to delete it, which conflicts with "do not remove a shared saved-roster edge".
  - "Save this team" is meaningless when the edges already exist.
- **Fix:** Add job-member rows keyed by the job: agent, lifetime (`borrowed` or `job_only`), who added it and the setup grant used. Recheck them at dispatch and result delivery the same way edges are rechecked. "Make permanent" then converts those rows into `AgentSpecialist` edges under the saver's edit rights. Borrowed specialists need no job-only edge if the lead already lists them in its saved roster.

**3. High – A system Delivery Manager conflicts with saving teams and ongoing work.** (Plan L40-46, L87-93, L210-213)
- **Evidence:**
  - System agents can't be coordinators (`agent-specialist-access.ts:39`).
  - Global blueprints are `allowsSelfTriggers: false`, and `createAgentTrigger` refuses a `systemSlug` target (`global-agent-blueprints.ts:67-72`).
  - Specialist assignment fails with no effective user (`records.ts:21`). Document triggers set `effectiveUserId: null` (`document-trigger-run.ts:90`).
- **Consequence:** If a Delivery Manager led the job, "Make permanent" has no valid root for a saved team, and "Run regularly" can't be activated. The plan names the enlistment exclusion (L80-85) but not what happens to a Delivery Manager-led job when it's saved or activated.
- **Fix:** State that the Delivery Manager leads one-off jobs only. On save or activation, the saver picks or creates an ordinary agent they own as the lead. Note in the one-sentence workflow section that ongoing activation needs a trigger that carries a person (the scheduled-trigger path does, via `trigger-run.ts:361`).

**4. High – Nothing can actually create job-only agents during a job.** (Plan L49-52, L175, L187-192)
- **Evidence:**
  - The Designer's agent-creation tools only work in its own home DM, on a live, interactive human turn (`global-agent-blueprints.ts:50-59`).
  - Delegated runs are `interactive: false` (`dispatch.ts:201`).
  - The plan correctly forbids copying Designer identity tools into workers.
- **Consequence:** Neither the lead nor the Designer (called as a service) can create or configure agents mid-job. The only remaining route is a handoff into the Designer DM, which is the context switch and approval fatigue the plan wants to avoid.
- **Fix:**
  - Capture a setup grant on the interactive request turn: the requester's authority, the admin's standing policy (allowed profiles, non-explicit-grant tools, maximum new agents, budget) and the job id.
  - The Designer returns a structured design only; it writes nothing.
  - A server-side `@nessie/team-admin` service checks the design against the grant and live entitlements, then creates private job-only agents owned by the requester.
  - Anything needing an explicit grant goes to the access-request flow instead.
  - This is also the minimal setup-authority contract the plan asks for.

**5. Medium – The profile contract assumes versioning the existing service doesn't have.** (Plan L97-104, L121-128, L147-155; `inference-routing-profiles.ts:200-231`, `schema.prisma:3781-3805`)
- **Evidence:**
  - `InferenceRoutingProfile` is per-organisation and edited in place; a material edit resets approval.
  - It has no revision, guidance, cost or capability fields.
  - `Agent.routingProfileId` is a live reference with `onDelete: SetNull`.
- **Consequence:**
  - "Active jobs keep their resolved plan revision" and "record the profile revision" can't be done as written.
  - Admin-typed capability claims would repeat what `CapabilityCatalog` (`inference-routing.ts:305`) already reports.
  - "Installation administrator" (L97-100) has no matching layer in this service.
- **Fix:**
  - Add immutable profile revisions (the same pattern as `AgentSpecialistGraphRevision`) holding guidance, cost source/units and admin *narrowing* of capabilities.
  - Take verified capabilities from the catalogue.
  - The job stores the revision and the route actually used.
  - Keep v1 per-organisation, with deployment limits from existing configuration.
  - Define the job budget in one metered unit that reconciles with `rootAgentLimits` (`dispatch.ts:72-78`). Right now "budget" is undefined across the setup, job, profile and run-limit sections.

**6. Medium – Access pause and resume has no mechanism on delegated branches.** (Plan L176, L340-345)
- **Evidence:** `app_connect_request` only works in the Personal Assistant's own DM (`global-agent-blueprints.ts:94-101`). Specialist and worker runs are non-interactive, and revocation closes parked runs.
- **Consequence:** A blocked branch can't ask for the connection itself. Parking runs across a long OAuth wait eats continuations (16 maximum) and conflicts with the revocation rules.
- **Fix:**
  - A blocked branch settles with a structured "needs access" result naming the exact operation and account.
  - The lead brings it up in the original conversation, where the front door posts the existing connect card.
  - Resuming dispatches a new assignment that depends on the completed ones, recorded on the job from finding 1.

**7. Medium – Outputs surviving team release depend on work that is ordered too late.** (Plan L237-242, L259-262, L429-432)
- **Evidence:** The plan already acknowledges the gaps: there's no typed artifact list, and soft deletion hides agents. But the release step (step 2) comes before the typed references (engineering section). Private specialists work in their owner's private agent home (`dispatch.ts:118-127`).
- **Consequence:** "Verify outputs exist and are readable" stays the lead model's judgement, and releasing job-only agents could orphan outputs.
- **Fix:** Build typed artifact refs on `AgentDelegation` and the job before release. The release check is deterministic: every ref must be readable by its intended audience through something other than the job-only agent. **Question:** can a result whose disclosure basis includes a soft-deleted job-only agent (`dispatch.ts:228`) still be read by the requester?

**8. Low – Step 1 of the delivery order bundles too much.** (Plan L501-518)
- **Consequence:** Contract, lifecycle, Designer authority and the profile admin UI all land together, so nothing usable ships until all of it exists.
- **Fix:** A smaller order:
  1. Job record, job-member lifetimes and artifact refs, with no new UI.
  2. The one-off flow using an existing lead, borrowed specialists and temporary workers, ending in a completion card and safe release.
  3. Setup grant plus the structured Designer design and job-only agents, initially on the organisation's default model.
  4. Delivery Manager for jobs with no suitable lead.
  5. Profile revisions, guidance and the picker.
  6. Save team or workflow.
  7. Ongoing activation, on existing triggers only.

## Assumptions and questions
- I didn't check whether the runtime refuses a profile that lost approval after an edit. If it does, today's in-place edits already disrupt running agents.
- Is the Personal Assistant an acceptable default lead instead of a new blueprint? Its presence restrictions in shared rooms (`dispatch.ts:115-117`) would need confirming.
- The one-sentence authoring, optional projects and no-blanket-approval sections already say the right things; I have no further findings there.
