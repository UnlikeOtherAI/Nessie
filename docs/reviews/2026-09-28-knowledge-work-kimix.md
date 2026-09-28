# Knowledge-work cooperation — kimix review

Independent read-only review of commit `c6300c4fb85e19a56a3a5c99e4f8f08db6221dbe`.
Installed kimix CLI on macOS, configured provider `kimi`, model `k3`, high
reasoning; session `01a0e82b-98f4-7063-baf0-8bcafb12e7fd`, `turn.completed`, exit 0.
The CLI turn metadata verifies the model/configuration and read-only sandbox;
the model itself could not see an exact identifier. No separate server version
attestation was provided. No repository edits, MCP calls or tests occurred.

[Review record and maintainer assessment](2026-09-28-knowledge-work-cooperation.md).
The reviewer report below is reproduced without editorial changes. Line
references describe the pinned revision, not later edits.

---

Review complete. I read the full 530-line plan and spot-checked its claims against `packages/team-admin/src/global-agent-blueprints.ts`, `packages/team-admin/src/agent-specialist-access.ts`, `api/src/services/inference-routing-profiles.ts`, `api/src/services/approval-resume.ts`, `worker/src/run/delegation/{completion,dispatch}.ts`, the `imageRefs` pipeline, and the specialist-teams/task-set-artifacts/run-budgets standards. The plan's shipped-vs-proposed split is accurate in every spot I checked.

**Verdict: REVISE (minor)** — the plan is unusually well-grounded; one explicit user requirement lacks a mechanism, and phase 1 bundles more than the minimum slice. Fix those and it is a GO.

**Findings**
- **P2 — Access-blocked branch resume has no specified mechanism, risking duplicated work.** Scenario: a specialist run hits a missing MCP grant or browser login, the branch "pauses" (plan line 345) — but today's suspend/resume machinery only covers `tool.invoke` approval checkpoints: `resumeRunFromApproval` creates "the one fresh run that may consume a tool-gate checkpoint" (`api/src/services/approval-resume.ts:31`), gated on `approvalRequest` with `action: 'tool.invoke'` (`api/src/services/approval-resume.ts:41`), and suspension lives in `worker/src/run/execute/approval-suspend.ts`. Nothing ties a connection-request/grant completion to a resumable run checkpoint, so as specified the blocked run would end and be re-dispatched, re-executing already-completed stages — the exact outcome the user asked to avoid. Plan sections: "The user journey" step 4–5 (`docs/plans/2026-09-28-outcome-led-agent-cooperation.md:340`, line 345) and the "Automatic setup conversation" row's "task continuity through access/resume" (line 316) name the outcome but not the contract. Smallest correction: add one paragraph stating that an access block suspends the branch behind the same checkpoint/continuation-token contract as `approval-suspend.ts`/`run-resume-core.ts`, resumed by the grant's completion, and extend the acceptance list (line 520) with "grant-completed resume re-executes no completed stage" for both MCP and browser-login paths.
- **P3 — Phase 1 is not the minimum shippable slice it claims to precede.** Scenario: the team spends the whole first phase building the durable job contract, the Delivery Manager blueprint, the manager–Designer authority contract, conditional setup review, *and* admin model-profile curation with validation plus setup/inspection UI (lines 501–504) before any end-to-end flow exists (phase 2, line 505) — a large, unverifiable lump, and a delay in any one piece (e.g. profile governance UI) stalls the core experience. The plan itself records that per-agent provider/model configuration already exists (line 314) and that "an autonomous routing optimiser is not required before dynamic teams work" (line 159). Smallest correction: split phase 1 so the job/lead/team-lifecycle contract ships against existing per-agent model config, with profile curation gating only profile-based selection; state explicitly what phase 1 excludes.

**Verified as accurate (no action needed)**
- Shipped vs proposed split (lines 9–13): confirmed — blueprints contain only Agent Designer and Dashboard Designer (`packages/team-admin/src/global-agent-blueprints.ts:128`, `:217`); enlistment excludes `systemManaged` agents (`packages/team-admin/src/agent-specialist-access.ts:39`); dependent dispatch concatenates `resultText` with no typed artifact list (`worker/src/run/delegation/dispatch.ts:163`); no `imageRefs` in the MCP dispatch path while the vision pipeline exists elsewhere; `inference-routing-profiles.ts` exists to build profiles on.
- Dynamic-specialist vs temporary-worker separation, disassemble semantics, privacy of saved teams, and approval-fatigue table are consistent with `docs/standards/specialist-teams.md`, the disclosure fail-open rule, and the approval-gating spec; pricing/fallback constraints (freshness, no silent substitution, profile revision pinning) are adequately specified with matching acceptance criteria.

**Recommended smallest delivery slice:** durable job + accountable lead (reuse an existing suitable lead first; Delivery Manager stub), task-team lifecycle (finish/save/disassemble), and one private-chat flow producing a document with verified delivery — on existing per-agent model config, deferring profile curation, Delivery Manager autonomy, and one-sentence workflow authoring.

**Unverified assumptions:** I did not exercise the runtime or query live tenant state; the "no runtime implementation of `docs/skills.md` marketplace" claim (line 322) was not independently traced; plan line numbers refer to commit `c6300c4`.

**Model identifier:** no exact model ID is exposed in this runtime's environment; the harness identifies this session as kimix/Kimi only, so I won't guess a specific identifier.
