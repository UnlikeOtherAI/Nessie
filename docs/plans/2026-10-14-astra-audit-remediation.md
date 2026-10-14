# Astra audit remediation tracker — Nessie and UOA

Last reconciled: 2026-10-14. Scope: every distinct issue, concern and coding-practice observation reported by the twelve Astra reviews, including late reports after the pause. This is the single progress authority for both repositories. The source audits are incomplete and do not establish whole-repository security or runtime correctness.

## Current progress

- 105 distinct issue checkboxes: 68 Nessie, 37 UnlikeOtherAuthenticator.
- 1 accepted closure (U-25, fixed upstream and integrated); 104 issues remain open. Six GPT-6.1 Sol implementation assignments have separate worktrees, including two restarted UOA history forks with verified Full Access. UOA Admin/Auth completed fresh correction validation; combined integration/CI acceptance remains pending.
- All twelve Astra reviewers have stopped/are idle or unloaded; the five-minute audit heartbeat remains PAUSED.
- No production exploit probes or credential rotations have been performed. Initial reports are primarily source inspection; the limited module checks are labeled.
- Audit baselines: Nessie `f7978419beaf57238ce4e94847940776360c2f40`; UOA `0bd21cb71d9b429a0b521b9443a2354a68e5130d`.
- Implementation integration branch in each repository: `fix/sol-audit-integration-20261014`.
- First source prerequisites integrated and pushed: MCP selected-team reach and the shared catalogue predicate (`a5bc9ddaf`, `da6a98c69`). Runtime verification and remaining N-11 credential-target containment are pending; no issue closed.
- Boundaries checkpoint `7a74cd57a` reviewed and integrated/pushed as `c6d75b467`; follow-up fixes and corrected runtime checks remain open. Integration alone closes no issue.
- Current heavy-validation owners: N-identity and UOA API, each concurrency one/max 5 GiB. UOA Admin explicitly released after fresh builds/typechecks, 31 focused tests and 26 settled desktop/mobile journeys passed. Its session59580 exited0. Fresh Maxis25.2GiB free/3%CPU and Fedora7336MiB available/load0.00 preceded identity allocation; owner confirms the corrected five-package gate started on5b1654b17 against its exclusive migrated database. Boundaries and workflow remain queued. UOA API allocation was queued successfully but its latest log still says compiler queued; delivery/start is not acknowledged. UOA Admin resumed the same CLI ID in session19713 for U10 source/small-test work only, without a compiler slot. Confirm ownership before reallocating.
- UOA restart completed: old turns stopped and were archived after handoff. CLI history forks use each original UOA worktree/branch, `danger-full-access` and approval policy `never`; both verified write access and retained dirty work. App metadata can show these CLI sessions as notLoaded while they run; monitor their CLI sessions/logs instead of starting competing app turns.

The complete collected reports, including superseded observations and stated gaps, are preserved in [reviewer evidence](2026-10-14-astra-audit-evidence.json). Deduplication does not erase an original report. New findings receive new stable IDs; do not silently drop, renumber or mark them fixed.

## Completion and usability rules

An unchecked issue is open even if code exists. Record status as assigned, investigating, implemented, verified, integrated, blocked, or disproved. Mark checked only after the orchestrator accepts an evidence-backed closure: a fix is integrated and required verification passes, or the finding is disproved with cited guards/tests and no code change is warranted. Record which outcome occurred. A blocked item stays unchecked with the exact dependency and next step; elapsed time and a task's completed status are not evidence.

For every item, review the legitimate human flow before changing it. Record any user-visible tradeoff and its resolution. Security fixes must preserve authorized sign-in, team switching, sharing, navigation, previews, explicit approval, and recovery through supported paths. Never quietly replace a working capability with a hidden/disabled one. Reuse existing surfaces. Headless Playwright visual/interaction evidence is required for changed UI; source assertions alone do not count. Server concurrency and rollback defects need meaningful transaction/consumer checks. No unsupported end-to-end prompt-injection claim should be promoted from untrusted text merely reaching a model.

Every closure records its commit(s), exact tests and execution host, limitations, product-flow review and integration/CI state. Failed recovery must repair existing work without cancelling/deleting the stuck item. Secrets never enter this tracker, reports or command output. Credentials exposed by the reported token/log bugs need an explicit rollout and rotation decision without testing against real leaked credentials.

## Owners and branch boundaries

| Owner | Task | Branch | Scope |
| --- | --- | --- | --- |
| N-identity | 01a13bff-79eb-7bd1-ae73-adcd35eea4e2 | fix/sol-audit-identity-20261014 | UOA authority, API/realtime/MCP scope, PA people and voice identity |
| N-workflow | 01a13bff-7ebe-7c92-b033-4949532413aa | fix/sol-audit-workflow-20261014 | Workflow scope/admission/recovery, approvals and exact publication |
| N-boundaries | 01a13bff-823a-7072-9a25-f9237a907184 | fix/sol-audit-boundaries-20261014 | Webhooks, archive input, Ledger/outbox, grants, model input boundaries |
| N-admin | 01a13bff-8665-74b1-9e0f-cac3f286a6ef | fix/sol-audit-admin-20261014 | Admin state, renderer policy, cache and user journeys |
| U-api | 01a13c28-70a4-7640-8514-2040fca875d4 | fix/sol-audit-api-20261014 | Authentication, tokens, membership, delegation and API contracts |
| U-admin | 01a13c28-9877-71b0-ad10-0c3141fa741c | fix/sol-audit-admin-20261014 | Admin/Auth UI and translation service |

Each writer owns a dedicated `.worktrees/sol-audit-fixes-<scope>-20261014` checkout in its repository. The orchestrator owns this checklist and both integration worktrees; agents report dispositions rather than editing the master. Agents push each commit and never open PRs or merge main. Final delivery is one fully integrated green PR per repository, followed by safe cleanup; audit worktrees stay preserved while the audits are paused.

## Usability decisions already reviewed

- Remote Markdown images: block unsolicited requests for model/unknown provenance, including streams/cards. Preserve authenticated attachments, reviewed inventories and deliberate human sharing. Do not impose a blanket restriction on every renderer. Regression evidence remains pending (N-28).
- Voice waiting cards: model-generated `pa_send` text cannot impersonate a person's exact approval/answer. Preserve ordinary voice handoffs, typed replies and explicit card actions; use verified human provenance if an existing direct voice-answer path supports it. Leave unresolved cards reachable (N-45).
- Archive previews: bounded streaming should retain legitimate prefix previews instead of rejecting every large document (N-23).
- Quote validation: omit unsupported citations while retaining useful answer text and valid quotes; no fabricated evidence (N-44).
- Identity outages: distinguish temporary upstream unavailability from revocation. Preserve retry/reconnect rather than forcing unnecessary re-pairing. Preserve team-switcher directory while scoping project content (N-01, N-06–N-08, N-40).
- Approval recovery: never invent missing historical presser authority. A missing durable identity is an explicit recovery dependency, not permission to silently use a service actor (N-14).

## Nessie issues

- [ ] **N-01 — Paired MCP credentials skip live UOA revocation and role checks**
  - Priority / evidence: P1; Source-backed. Owner: N-identity. Status: coherent identity source series reviewed and integrated/pushed through 1dcf18c58 (base b65ad07d9 plus follow-ups). Changed-source lint and earlier prerequisites passed on Maxis; the new API/worker database gate, required worker rebuild and combined acceptance remain queued. No closure inferred from source integration.
  - Source: `api/src/services/mcp-agent/agent-credential.ts:178`; `api/src/lib/global-auth-hook.ts:140`.
  - Usability acceptance: Revoke upstream authority with unchanged local rows; legitimate paired sessions remain independent of browser logout.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-02 — Existing realtime streams outlive upstream revocation**
  - Priority / evidence: P1; Source-backed. Owner: N-identity, with document SSE integration owned by N-boundaries. Status: identity live/replay/WS source and outage-watermark corrections integrated through1dcf18c58; document original-proof b2f5395eb integrated878c274c2 and EOF recovery773bb84b3 integrated02abf84c0. Earlier document HTTP/sharing/TTL cases passed owner gate; new EOF/parser/retry regression remains unrun. Client parser/bootstrap proof3157df711 integratedeeb24819f, owner23focused tests passed on Maxis. Producer d72acfece plus catch/final-gap correction cab4bab32 source-reviewed and integrated together as c015f8356; late-pending, final-outage cursor and transport-failure regressions authored but unrun. Final identity/boundary/combined gates pending.
  - Source: `api/src/routes/events.ts:70`; `api/src/realtime/delivery-entitlements.ts:104`.
  - Usability acceptance: Revoked streams stop disclosing events; valid subscriptions reconnect without unnecessary interruption.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-03 — Durable UOA profile and membership mirrors remain authoritative consumers**
  - Priority / evidence: P1; Source-backed. Owner: N-identity. Status: browser profile/directory projection retirement 619d951c6 reviewed/integrated as 326cb83c6 with owner focused/cache browser evidence; durable backend retirement is still unimplemented. Inventory 68a18946e integrated70dff9e3b. U3/U1 adapters, exact-org historical avatar byte relay and self assertion are required before neutralization migration; current domain-only avatar relay is not the accepted contract. No duplicate-store fallback authorized.
  - Source: `api/prisma/schema.prisma:1335`; `api/src/services/team-principal.ts:116`; `api/src/services/uoa-profile-mirror.ts:38`.
  - Usability acceptance: Migrate to API-backed identity without losing authorship, team selection, product permissions or unbound local-install support.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-04 — PA people search selects hidden system team and falls back to stale profiles**
  - Priority / evidence: P2; Source-backed. Owner: N-identity. Status: coherent identity source series reviewed and integrated/pushed through 1dcf18c58 (base b65ad07d9 plus follow-ups). Changed-source lint and earlier prerequisites passed on Maxis; the new API/worker database gate, required worker rebuild and combined acceptance remain queued. No closure inferred from source integration.
  - Source: `worker/src/run/pa-tools/people.ts:153`; `packages/team-admin/src/personal-assistant-home.ts:44`.
  - Usability acceptance: Current authorised people remain searchable; deactivated members disappear; upstream failure is recoverable and visible.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-05 — Local password changes leave paired MCP credentials valid**
  - Priority / evidence: P2; Source-backed. Owner: N-identity. Status: coherent identity source series reviewed and integrated/pushed through 1dcf18c58 (base b65ad07d9 plus follow-ups). Changed-source lint and earlier prerequisites passed on Maxis; the new API/worker database gate, required worker rebuild and combined acceptance remain queued. No closure inferred from source integration.
  - Source: `api/src/routes/auth-security.ts:184`; `api/src/services/mcp-agent/agent-credential.ts:194`.
  - Usability acceptance: Password security action invalidates intended credentials; routine single-session logout preserves independent pairing.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-06 — Voice reply polling omits team/UOA authority and returns blank replies**
  - Priority / evidence: P2; Source-backed. Owner: N-identity. Status: coherent identity source series reviewed and integrated/pushed through 1dcf18c58 (base b65ad07d9 plus follow-ups). Changed-source lint and earlier prerequisites passed on Maxis; the new API/worker database gate, required worker rebuild and combined acceptance remain queued. No closure inferred from source integration.
  - Source: `api/src/routes/voice-conversation.ts:197`; `packages/runtime/src/uoa-live-entitlements.ts:218`.
  - Usability acceptance: Valid UOA voice callers receive replies; unauthorized callers remain denied. Earlier suspected disclosure leak was falsified.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-07 — Auth me returns stale locally projected roles**
  - Priority / evidence: P2; Source-backed. Owner: N-identity. Status: coherent identity source series reviewed and integrated/pushed through 1dcf18c58 (base b65ad07d9 plus follow-ups). Changed-source lint and earlier prerequisites passed on Maxis; the new API/worker database gate, required worker rebuild and combined acceptance remain queued. No closure inferred from source integration.
  - Source: `api/src/services/auth.ts:357`; `api/src/services/request-admission.ts:123`.
  - Usability acceptance: Promotions reveal permitted controls and demotions remove them using the same live decision as API admission.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-08 — Auth me exposes projects outside the selected team**
  - Priority / evidence: P2; Source-backed. Owner: N-identity and N-admin. Status: backend selected-team project directory plus selectableTeams and optional-project switch contracts reviewed/integrated b65ad07d9/643f9387f. Frontend9cfc5ca99 reviewed/integrated476c07257; owner17pure tests and real-App controlled-HTTP desktop/phone journeys passed on Maxis, including empty project membership, denied/retry admission and another account. Parent inspected settled desktop directory and phone active/denied states. Actual API/UOA admission and final built-declaration/Turbo gates remain pending; synthetic HTTP is not IdP integration proof.
  - Source: `api/src/services/auth.ts:103`; `api/src/services/auth.ts:418`.
  - Usability acceptance: Team chooser remains usable while project metadata follows the selected-team boundary.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-09 — Presence exposes sibling teams' activity and status text**
  - Priority / evidence: P2; Source-backed. Owner: N-identity. Status: team-keyed presence, owner-private legacy templates, shared parent-status locks across rule writers and activation, reload/target validation and conditional adoption reviewed/integrated through cb54c6f69. New concurrency/database regressions authored but unrun; scheduler/worker and aggregate acceptance remain pending.
  - Source: `api/src/services/presence.ts:212`; `api/src/routes/presence.ts:39`.
  - Usability acceptance: Show legitimate same-team presence without another team's status; preserve users in multiple teams correctly.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-10 — Admin overview discloses sibling-team DeepCRM health**
  - Priority / evidence: P2; Source-backed. Owner: N-identity. Status: coherent identity source series reviewed and integrated/pushed through 1dcf18c58 (base b65ad07d9 plus follow-ups). Changed-source lint and earlier prerequisites passed on Maxis; the new API/worker database gate, required worker rebuild and combined acceptance remain queued. No closure inferred from source integration.
  - Source: `api/src/services/admin-overview.ts:100`; `admin/src/components/features/overview/overview-rows.ts:87`.
  - Usability acceptance: Current-team health remains actionable; sibling-team identifiers and counts are absent.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-11 — MCP instance and credential management bypasses selected-team scope**
  - Priority / evidence: P1; Source-backed; late finding. Owner: N-identity. Status: partial prerequisite integrated; runtime verification and credential principal-target containment remain open.
  - Source: `api/src/routes/mcp/instances.ts`; `api/src/routes/mcp/credentials.ts`; `packages/mcp-manage/src/mcp-instances.ts:143`; `packages/mcp-manage/src/mcp-credentials.ts:111`.
  - Usability acceptance: Admin can manage selected-team apps and appropriate shared instances; listing cannot expose/delete sibling-team instances or credentials.
  - Closure evidence: agent commits `ce60debde`, `083a0e05b` reviewed and integrated/pushed as `a5bc9ddaf`, `da6a98c69`. Selected-team access and pre-vault rejection tests authored but not yet run. Review preserves own personal connections and legitimate organisation/system configuration; denies sibling-team reach. Focused runtime checks, remaining target containment and CI are pending.
  - Follow-up integration: `f2e6c719b` source-reviewed and integrated/pushed as `63749fc39`; live roles enter scope construction before IDs are expanded. PA connector operations use current member authority. Owner's focused tests and worker rebuild are pending; integration checkout has no installed dependencies yet. No closure inferred from source review.

- [ ] **N-12 — Workflow mutations use organisation-only authorization**
  - Priority / evidence: P1; Source-backed. Owner: N-workflow. Status: checkpoint integrated; final runtime checks and recovery follow-ups pending.
  - Source: `api/src/services/workflow-run-controls.ts:44`; `api/src/services/workflow-templates.ts:206`; `packages/team-admin/src/workflow-trigger-create.ts:60`.
  - Usability acceptance: Authorized selected-team cancellation, edits and trigger creation work; known IDs from another team are refused.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: owner commit `9e7ecc595` reviewed and integrated/pushed as `c8c8e4309`. Final API gate remains unverified (last reported 45/46, zero skips); no accepted closure.

- [ ] **N-13 — Scheduled workflow listing leaks sibling-team entries**
  - Priority / evidence: P2; Source-backed. Owner: N-workflow. Status: initial checkpoint integrated; follow-up replaces caller-influenced summary-prefix admission with structural executionAdmittedAt and an additive migration/old-writer enqueue trigger. Source lint passed; coherent checkpoint, migration/build and corrected runtime gate pending. Prior API test totals could not be recovered from session50807; stale Turbo logs are not evidence.
  - Source: `api/src/services/trigger-crud.ts:93`; `api/src/routes/trigger-index.ts:49`.
  - Usability acceptance: Current-team schedules remain discoverable through existing lists and doorways.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: owner commit `9e7ecc595` reviewed and integrated/pushed as `c8c8e4309`. Final API gate remains unverified (last reported 45/46, zero skips); no accepted closure.

- [ ] **N-14 — Approval decisions commit without durable continuation intent**
  - Priority / evidence: P1; Source-backed. Owner: N-workflow. Status: checkpoint integrated; final runtime checks and recovery follow-ups pending.
  - Source: `api/src/services/approvals.ts:326`; `api/src/services/approval-resume.ts:60`.
  - Usability acceptance: Crash/retry resumes existing work once without inventing actor authority, deleting a stuck item or demanding duplicate approvals.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: owner commit `9e7ecc595` reviewed and integrated/pushed as `c8c8e4309`. Final API gate remains unverified (last reported 45/46, zero skips); no accepted closure.

- [ ] **N-15 — Publication can publish a version never approved**
  - Priority / evidence: P1; Source-backed. Owner: N-workflow. Status: checkpoint integrated; final runtime checks and recovery follow-ups pending.
  - Source: `api/src/services/approval-effects.ts:67`; `packages/knowledge/src/native-provider.ts:216`.
  - Usability acceptance: Publish exactly reviewed content; concurrent edits receive a clear recoverable conflict.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: owner commit `9e7ecc595` reviewed and integrated/pushed as `c8c8e4309`. Final API gate remains unverified (last reported 45/46, zero skips); no accepted closure.

- [ ] **N-16 — Queued workflow release omits required actor context**
  - Priority / evidence: P1; Source-backed. Owner: N-workflow. Status: initial checkpoint integrated; b76c92566 follow-up held for bounded-batch starvation beyond ten missing-proof predecessors, with real-interval regression assigned.
  - Source: `api/src/services/workflow-run-controls.ts:175`; `worker/src/control/workflows.ts:611`; `packages/schemas/src/jobs.ts:416`.
  - Usability acceptance: Queued work runs after capacity frees with its authorized durable origin; pre-existing malformed work recovers safely.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: owner commit `9e7ecc595` reviewed and integrated/pushed as `c8c8e4309`. Final API gate remains unverified (last reported 45/46, zero skips); no accepted closure.

- [ ] **N-17 — Workflow retry operator identity conflicts with durable starter**
  - Priority / evidence: P2; Source-backed. Owner: N-workflow. Status: checkpoint integrated; final runtime checks and recovery follow-ups pending.
  - Source: `api/src/services/workflow-runs.ts:264`; `worker/src/control/workflows.ts:658`.
  - Usability acceptance: Admin retry/skip/unblock remains possible without falsifying attribution or removing identity guards.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: owner commit `9e7ecc595` reviewed and integrated/pushed as `c8c8e4309`. Final API gate remains unverified (last reported 45/46, zero skips); no accepted closure.

- [ ] **N-18 — Concurrency admission fails to reserve admitted pending capacity**
  - Priority / evidence: P2; Source-backed. Owner: N-workflow. Status: checkpoint integrated; final runtime checks and recovery follow-ups pending.
  - Source: `packages/team-admin/src/workflow-concurrency.ts:124`; `packages/team-admin/src/workflow-run-start.ts:56`.
  - Usability acceptance: Pending work reserves capacity; configured queue/skip behavior stays understandable and does not deadlock.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: owner commit `9e7ecc595` reviewed and integrated/pushed as `c8c8e4309`. Final API gate remains unverified (last reported 45/46, zero skips); no accepted closure.

- [ ] **N-19 — Manual workflow triggers bypass overlap admission**
  - Priority / evidence: P2; Source-backed. Owner: N-workflow. Status: checkpoint integrated; final runtime checks and recovery follow-ups pending.
  - Source: `api/src/services/trigger-dispatch-workflow.ts:103`.
  - Usability acceptance: Manual and scheduled runs share limits and idempotency while manual Run stays reachable.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: owner commit `9e7ecc595` reviewed and integrated/pushed as `c8c8e4309`. Final API gate remains unverified (last reported 45/46, zero skips); no accepted closure.

- [ ] **N-20 — Webhook callback bearer tokens escape request-log redaction**
  - Priority / evidence: P2; Source-backed. Owner: N-boundaries. Status: partial checkpoint integrated; corrected verification and review follow-ups pending.
  - Source: `api/src/index.ts:90`; `worker/src/control/board-source-sync.ts:447`; `packages/board-source-jira/src/adapter.ts:415`.
  - Usability acceptance: Keep callback delivery/debugging useful without logging secrets; document rotation and edge-log exposure.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: agent 7a74cd57a incorporated as c6d75b467. API focused run was 93/102; corrected rerun and issue-specific acceptance remain pending. See the progress log and boundary verification guide for limitations.

- [ ] **N-21 — Board webhooks are blocked by ordinary session authentication**
  - Priority / evidence: P2; Source-backed. Owner: N-boundaries. Status: partial checkpoint integrated; corrected verification and review follow-ups pending.
  - Source: `api/src/routes/board-sources/webhooks.ts:66`; `api/src/lib/global-auth-hook.ts:84`.
  - Usability acceptance: Real provider POST/HEAD callbacks work without a browser session while provider auth and rate limits remain enforced.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: agent 7a74cd57a incorporated as c6d75b467. API focused run was 93/102; corrected rerun and issue-specific acceptance remain pending. See the progress log and boundary verification guide for limitations.

- [ ] **N-22 — Board webhook parsing changes signed bytes**
  - Priority / evidence: P2; Source-backed. Owner: N-boundaries. Status: partial checkpoint integrated; corrected verification and review follow-ups pending.
  - Source: `api/src/routes/board-sources/webhooks.ts:85`; `packages/board-source-linear/src/adapter.ts:407`.
  - Usability acceptance: Valid whitespace/newline payloads verify; altered bytes fail and duplicate delivery remains idempotent.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: agent 7a74cd57a incorporated as c6d75b467. API focused run was 93/102; corrected rerun and issue-specific acceptance remain pending. See the progress log and boundary verification guide for limitations.

- [ ] **N-23 — ZIP previews decompress fully before limiting output**
  - Priority / evidence: P2; Source-backed. Owner: N-boundaries. Status: partial checkpoint integrated; corrected verification and review follow-ups pending.
  - Source: `api/src/lib/zip.ts`; `api/src/routes/knowledge-base-files.ts`.
  - Usability acceptance: Large legitimate text previews return bounded prefixes; compressed bombs cannot exhaust memory or block the API.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: agent 7a74cd57a incorporated as c6d75b467. API focused run was 93/102; corrected rerun and issue-specific acceptance remain pending. See the progress log and boundary verification guide for limitations.

- [ ] **N-24 — Malformed Ledger acknowledgements discard unaccepted voice reports**
  - Priority / evidence: P2; Source-backed. Owner: N-boundaries. Status: partial checkpoint integrated; corrected verification and review follow-ups pending.
  - Source: `api/src/services/voice/ledger-gemini-live.ts:169`; `admin/src/facades/voice/voice-usage-outbox.ts:108`.
  - Usability acceptance: Retain and retry unacknowledged reports without duplicate acceptance; do not equate telemetry with customer billing.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: agent 7a74cd57a incorporated as c6d75b467. API focused run was 93/102; corrected rerun and issue-specific acceptance remain pending. See the progress log and boundary verification guide for limitations.

- [ ] **N-25 — Ledger client type casts malformed success JSON and masks protocol errors**
  - Priority / evidence: P2; Source-backed. Owner: N-boundaries. Status: partial checkpoint integrated; corrected verification and review follow-ups pending.
  - Source: `api/src/services/voice/ledger-client.ts:106`; `api/src/services/voice/ledger-google-speech.ts:35`.
  - Usability acceptance: Null/invalid success bodies produce meaningful retryable failures instead of TypeError or invented success.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: agent 7a74cd57a incorporated as c6d75b467. API focused run was 93/102; corrected rerun and issue-specific acceptance remain pending. See the progress log and boundary verification guide for limitations.

- [ ] **N-26 — App connection tool grants commit outside settlement transaction**
  - Priority / evidence: P2; Source-backed. Owner: N-boundaries. Status: initial transaction checkpoint integrated; additional not-ready presenter rollback and atomic request-ready update under correction, focused proof pending.
  - Source: `api/src/services/app-connection-continuation.ts:72`; `packages/mcp-manage/src/agent-tool-policy-registry.ts:472`.
  - Usability acceptance: Grant and ready state settle together; interrupted setup recovers without losing valid permission choices.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: agent 7a74cd57a incorporated as c6d75b467. API focused run was 93/102; corrected rerun and issue-specific acceptance remain pending. See the progress log and boundary verification guide for limitations.

- [ ] **N-27 — Stale project form can restore public visibility**
  - Priority / evidence: P1; Source-backed. Owner: N-admin. Status: checkpoint 9c3cd57d5 reviewed and integrated/pushed as 55539dad7. Owner local unit/UI/typecheck/headless evidence passed; combined integration and required CI acceptance remain pending.
  - Source: `admin/src/pages/project/settings/ProjectGeneralSection.tsx:59`.
  - Usability acceptance: Editing description never reopens a project; concurrent legitimate settings edits remain possible with clear conflict handling.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-28 — Model-authored Markdown loads unsolicited remote images**
  - Priority / evidence: P1/P2; Source-backed; severity differed between reviewers. Owner: N-admin. Status: checkpoint 9c3cd57d5 reviewed and integrated/pushed as 55539dad7. Owner local unit/UI/typecheck/headless evidence passed; combined integration and required CI acceptance remain pending.
  - Source: `admin/src/components/features/channels/MessageMarkdown.tsx:81`; `admin/src/components/features/channels/AgentCardBlocks.tsx:75`.
  - Usability acceptance: No unsolicited requests from ordinary, streamed or card model prose; preserve authenticated attachments, reviewed inventories and intentional human sharing.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-29 — Live permission changes bypass content-cache reset**
  - Priority / evidence: P2; Source-backed; narrow module check only. Owner: N-admin. Status: initial55539dad7 and follow-up326cb83c6 source integrated. Known legacy identity namespaces are sanitized without activating other accounts or changing drafts. Owner reports54focused unit/2render and desktop/phone cache journeys passed; latest Turbo/typecheck and combined CI acceptance pending.
  - Source: `admin/src/providers/AuthSessionProvider.tsx:331`; `admin/src/lib/read-query-cache.ts:97`.
  - Usability acceptance: Revoked cached content clears; unrelated valid data and normal navigation do not become blank or endlessly refetch.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-30 — Standalone documents lack Edit and History consumers**
  - Priority / evidence: P2; Source-backed. Owner: N-admin. Status: checkpoint 9c3cd57d5 reviewed and integrated/pushed as 55539dad7. Owner local unit/UI/typecheck/headless evidence passed; combined integration and required CI acceptance remain pending.
  - Source: `admin/src/pages/DocumentWindowPage.tsx:31`; `admin/src/components/features/knowledge/KnowledgeWorkspace.tsx:224`.
  - Usability acceptance: Existing Edit/History and breadcrumb actions open the shared surfaces with correct Back behavior.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-31 — Retry after partial create/publish duplicates documents**
  - Priority / evidence: P2; Source-backed. Owner: N-admin. Status: checkpoint 9c3cd57d5 reviewed and integrated/pushed as 55539dad7. Owner local unit/UI/typecheck/headless evidence passed; combined integration and required CI acceptance remain pending.
  - Source: `admin/src/components/features/knowledge/useKnowledgeMutations.ts:100`.
  - Usability acceptance: Retain created identity and unsaved text; retry exact publication without deleting or duplicating content.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-32 — Rapid board binding changes overwrite each other**
  - Priority / evidence: P2; Source-backed. Owner: N-admin. Status: checkpoint 9c3cd57d5 reviewed and integrated/pushed as 55539dad7. Owner local unit/UI/typecheck/headless evidence passed; combined integration and required CI acceptance remain pending.
  - Source: `admin/src/pages/project/settings/BoardColumnsEditor.tsx:111`.
  - Usability acceptance: Multiple rapid selections survive delayed/reversed responses and remain visibly pending until saved.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-33 — Patch queue failure discards changes without rolling back all switches**
  - Priority / evidence: P2; Source-backed. Owner: N-admin. Status: checkpoint 9c3cd57d5 reviewed and integrated/pushed as 55539dad7. Owner local unit/UI/typecheck/headless evidence passed; combined integration and required CI acceptance remain pending.
  - Source: `admin/src/hooks/usePatchQueue.ts:53`; `admin/src/components/features/channels/details/DetailsRoomForm.tsx:99`.
  - Usability acceptance: Displayed settings match confirmed saves after queued failure; retry remains clear and usable.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-34 — New-document draft identity collides across destinations**
  - Priority / evidence: P2; Source-backed. Owner: N-admin. Status: checkpoint 9c3cd57d5 reviewed and integrated/pushed as 55539dad7. Owner local unit/UI/typecheck/headless evidence passed; combined integration and required CI acceptance remain pending.
  - Source: `admin/src/components/features/knowledge/PageEditor.tsx:124`.
  - Usability acceptance: Keep independent drafts per space/folder and restore the correct parent without losing existing drafts.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-35 — Production CSP blocks intended announcement video embeds**
  - Priority / evidence: P2; Source-backed. Owner: N-admin. Status: checkpoint 9c3cd57d5 reviewed and integrated/pushed as 55539dad7. Owner local unit/UI/typecheck/headless evidence passed; combined integration and required CI acceptance remain pending.
  - Source: `infrastructure/docker/admin-nginx.conf:45`.
  - Usability acceptance: Approved video embeds render under production headers without broadening frame permissions unnecessarily.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-36 — Newsletter autosave loses latest edit or undo**
  - Priority / evidence: P2; Source-backed. Owner: N-admin. Status: checkpoint 9c3cd57d5 reviewed and integrated/pushed as 55539dad7. Owner local unit/UI/typecheck/headless evidence passed; combined integration and required CI acceptance remain pending.
  - Source: `admin/src/components/features/comms/newsletter/SavedFields.tsx:43`; `admin/src/facades/comms-newsletter/hooks.ts:211`.
  - Usability acceptance: Delayed A-to-B-to-A edits persist A; later actions wait for the latest intended values.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-37 — Connector descriptor identity is reconstructed at four boundaries**
  - Priority / evidence: P3; Maintainability. Owner: N-boundaries. Status: partial checkpoint integrated; corrected verification and review follow-ups pending.
  - Source: `api/src/services/app-connection-request-presenter.ts:36`; `packages/mcp-manage/src/apps/app-agent-access.ts:73`; `packages/mcp-manage/src/agent-tool-policy-registry.ts:159`; `worker/src/run/mcp-registry-row.ts:67`.
  - Usability acceptance: Shared conversion preserves current grant fingerprints and tool availability across Apps, cards and execution.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: agent 7a74cd57a incorporated as c6d75b467. API focused run was 93/102; corrected rerun and issue-specific acceptance remain pending. See the progress log and boundary verification guide for limitations.

- [ ] **N-38 — Dashboard request boundary uses impossible never casts**
  - Priority / evidence: P3; Maintainability. Owner: N-boundaries. Status: partial checkpoint integrated; corrected verification and review follow-ups pending.
  - Source: `api/src/routes/dashboards.ts:178`.
  - Usability acceptance: Restore real request/reply typing without changing dashboard authorization or routes.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: agent 7a74cd57a incorporated as c6d75b467. API focused run was 93/102; corrected rerun and issue-specific acceptance remain pending. See the progress log and boundary verification guide for limitations.

- [ ] **N-39 — Oversized legacy routes have unrestricted lint exemptions**
  - Priority / evidence: P3; Maintainability observation. Owner: N-workflow. Status: open maintenance debt; owner has separated approval delivery cohesively, but broad legacy route exemptions are not resolved or accepted.
  - Source: `api/src/routes/agents.ts`; `api/src/routes/dashboards.ts`; `api/src/routes/knowledge-base.ts`; `eslint.config.js:638`.
  - Usability acceptance: Refactor only coherent responsibilities; size alone does not prove broken lint. Preserve endpoints and avoid mechanical helper dumping.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-40 — Voice-device credentials may use stale local authority**
  - Priority / evidence: Source-backed by implementation owner; verifier relies on local subject/epoch and role. Owner: N-identity. Status: coherent identity source series reviewed and integrated/pushed through 1dcf18c58 (base b65ad07d9 plus follow-ups). Changed-source lint and earlier prerequisites passed on Maxis; the new API/worker database gate, required worker rebuild and combined acceptance remain queued. No closure inferred from source integration.
  - Source: `api/src/services/voice/voice-device-credential.ts:192`.
  - Usability acceptance: Trace downstream Ledger/disclosure checks before changing behavior; valid voice pairing must remain functional.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-41 — Shutdown may not await in-flight maintenance sweeps**
  - Priority / evidence: Source-backed by implementation owner; timer stop does not await running sweep. Owner: N-workflow. Status: shutdown barrier checkpoint integrated in c8c8e4309; final focused validation remains pending.
  - Source: `API maintenance and shutdown paths`; `architecture report`.
  - Usability acceptance: Verify bounded drain and idempotent recovery; do not extend shutdown indefinitely.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: owner commit `9e7ecc595` reviewed and integrated/pushed as `c8c8e4309`. Final API gate remains unverified (last reported 45/46, zero skips); no accepted closure.

- [ ] **N-42 — App recovery fixed batch may starve later requests or abort on one error**
  - Priority / evidence: Triage; Unverified original fairness claim. Owner: N-boundaries. Status: saved-actor live-proof/team correction cdd436032 integrated6eaf4a705; coherent prepared-authority/selected-team probe follow-up25484382b source-reviewed and integrated8abf05206. Canonical opaque receipt rechecks subject/binding/epoch and expires; remote preparation precedes claim/grant locks. Selected team reaches manual, Apps, repair and worker probes, while absent-team and effective-user OAuth behavior remains explicit. Owner MCP probe gate11/11 passed on Maxis, zero skips, all19 build prerequisites cached; receipt/recovery API tests and full corrected API/worker gate remain queued. Original fairness and usability acceptance remain open.
  - Source: `App-connection recovery fixed batch of 200`; `architecture report`.
  - Usability acceptance: Older/newer requests progress fairly and one failure does not hide others; preserve live stuck records.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: agent 7a74cd57a incorporated as c6d75b467. API focused run was 93/102; corrected rerun and issue-specific acceptance remain pending. See the progress log and boundary verification guide for limitations.

- [ ] **N-43 — Designer tool metadata may be organisation-wide**
  - Priority / evidence: Source-backed by implementation owner; organisation-only catalogue returns sibling-team tool names/descriptions. Owner: N-boundaries with N-identity scope contract. Status: shared predicate and catalogue consumer checkpoints integrated, including known-live-role scope ordering; corrected runtime acceptance pending.
  - Source: `api/src/services/designer.ts:134`; `packages/team-admin/src/agent-tool-catalog.ts:217`; designer and worker catalogue callers.
  - Usability acceptance: Designers see permitted tools while sibling-team metadata stays private; do not hide legitimate shared catalog entries.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-44 — Knowledge summaries accept quotes without verifying source text**
  - Priority / evidence: Triage; Unverified exploit; validation gap reported. Owner: N-boundaries. Status: partial checkpoint integrated; corrected verification and review follow-ups pending.
  - Source: `api/src/services/knowledge-summary.ts`.
  - Usability acceptance: Keep supported verbatim citations and useful answers; reject fabricated quotes without deleting all output.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: agent 7a74cd57a incorporated as c6d75b467. API focused run was 93/102; corrected rerun and issue-specific acceptance remain pending. See the progress log and boundary verification guide for limitations.

- [ ] **N-45 — Model voice pa_send text may answer waiting cards as a human**
  - Priority / evidence: Triage; Unverified exploit; call chain reported. Owner: N-boundaries. Status: partial checkpoint integrated; corrected verification and review follow-ups pending.
  - Source: `api/src/services/message-create.ts:441`; `voice pa_send path`.
  - Usability acceptance: Model paraphrase is not approval; preserve ordinary voice handoffs and explicit human/card answers.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: agent 7a74cd57a incorporated as c6d75b467. API focused run was 93/102; corrected rerun and issue-specific acceptance remain pending. See the progress log and boundary verification guide for limitations.

- [ ] **N-46 — Streaming completion handling may lose or misclassify outcomes**
  - Priority / evidence: Source-backed by implementation owner; EOF can return tool calls without valid completion and lose trailing frame. Owner: N-boundaries. Status: partial checkpoint integrated; corrected verification and review follow-ups pending.
  - Source: `api/src/services/chat-tool-loop.ts`, `streamModelTurn`; exact lines to be recorded with fix commit.
  - Usability acceptance: Verify interrupted streams settle visibly and retries do not duplicate actions.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: agent 7a74cd57a incorporated as c6d75b467. API focused run was 93/102; corrected rerun and issue-specific acceptance remain pending. See the progress log and boundary verification guide for limitations.

- [ ] **N-47 — Voice tool replay identity needs consistency review**
  - Priority / evidence: P2; implementation owner confirmed argument hash is compared without tool name. Owner: N-boundaries. Status: partial checkpoint integrated; corrected verification and review follow-ups pending.
  - Source: `Voice tool call/replay paths`; `code-quality extended review`.
  - Usability acceptance: Exact retries stay idempotent without carrying authority across callers.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: agent 7a74cd57a incorporated as c6d75b467. API focused run was 93/102; corrected rerun and issue-specific acceptance remain pending. See the progress log and boundary verification guide for limitations.

- [ ] **N-48 — Agent cloning omits voiceName while copying speaking style**
  - Priority / evidence: P3; source-confirmed omission and voice standard requires both per-agent settings. Owner: N-identity. Status: coherent identity source series reviewed and integrated/pushed through 1dcf18c58 (base b65ad07d9 plus follow-ups). Changed-source lint and earlier prerequisites passed on Maxis; the new API/worker database gate, required worker rebuild and combined acceptance remain queued. No closure inferred from source integration.
  - Source: `api/src/services/agent-management.ts:63`; `packages/team-admin/src/agent-create.ts:292`.
  - Usability acceptance: Retain curated voice and speaking style in clones, preserving the existing prohibition on transferring personal provider/host consent; verify the actual clone result without adding UI.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-49 — Worker DM recipient selection checks local organisation membership**
  - Priority / evidence: Triage; Unverified. Owner: N-identity. Status: coherent identity source series reviewed and integrated/pushed through 1dcf18c58 (base b65ad07d9 plus follow-ups). Changed-source lint and earlier prerequisites passed on Maxis; the new API/worker database gate, required worker rebuild and combined acceptance remain queued. No closure inferred from source integration.
  - Source: `Worker PA message destination/delivery`; `identity report`.
  - Usability acceptance: Keep permitted recipients reachable and reject revoked/out-of-scope delivery using full surrounding guards.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-50 — Attachment HTTP cache may outlive revocation/account switch**
  - Priority / evidence: Browser reproduction reported by owner: legacy immutable cache reused synthetic protected bytes across accounts. Owner: N-boundaries + admin. Status: owner reproduced legacy cross-account HTTP-cache reuse and reports fixed fresh-authorization/signed-redirect browser checks passing; final source integration and combined acceptance pending.
  - Source: `api/src/routes/uploads.ts:29`.
  - Usability acceptance: Protect private bytes after sign-out/revocation while retaining normal preview/download; test legacy cached responses.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: agent 7a74cd57a incorporated as c6d75b467. API focused run was 93/102; corrected rerun and issue-specific acceptance remain pending. See the progress log and boundary verification guide for limitations.

- [ ] **N-51 — Chat attachment linking may override prior protected ownership**
  - Priority / evidence: Source-backed by implementation owner; severity pending. Owner: N-boundaries. Status: partial checkpoint integrated; corrected verification and review follow-ups pending.
  - Source: `API attachment linking and knowledge/task download precedence`; `API security report`.
  - Usability acceptance: Allow intentional resharing only when authorized; do not misclassify an uploader sharing their own ordinary file.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: agent 7a74cd57a incorporated as c6d75b467. API focused run was 93/102; corrected rerun and issue-specific acceptance remain pending. See the progress log and boundary verification guide for limitations.

- [ ] **N-52 — Browser-cookie imports may cross selected-team scope**
  - Priority / evidence: Source-confirmed selected-team omission by implementation owner; runtime exploit not asserted. Owner: N-identity. Status: coherent identity source series reviewed and integrated/pushed through 1dcf18c58 (base b65ad07d9 plus follow-ups). Changed-source lint and earlier prerequisites passed on Maxis; the new API/worker database gate, required worker rebuild and combined acceptance remain queued. No closure inferred from source integration.
  - Source: `API security late report`; `browser import authorization`.
  - Usability acceptance: Preserve exact account/browser ownership and selected-team isolation without losing legitimate imports.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-53 — Agent-card credential placement needs tracing**
  - Priority / evidence: Triage; Unverified. Owner: N-boundaries. Status: partial checkpoint integrated; corrected verification and review follow-ups pending.
  - Source: `API security late report`; `card credential handlers`. Connector placement must pass selected-team resolved access under the shared MCP contract; the dashboard failed-closed case is tracked separately as N-57.
  - Usability acceptance: Secrets remain in secure forms, excluded from model context and unintended recipients.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: agent 7a74cd57a incorporated as c6d75b467. API focused run was 93/102; corrected rerun and issue-specific acceptance remain pending. See the progress log and boundary verification guide for limitations.

- [ ] **N-54 — Board-source OAuth callback origin may mismatch**
  - Priority / evidence: P2; source-backed by implementation owner. Owner: N-admin frontend and N-boundaries API. Status: server checkpoints integrated; shared four-launcher frontend hook under parent source review. Authenticated Trello success/denial/replay browser gate passed per owner; final launcher rerun and API callback gate remain pending.
  - Source: `admin/src/pages/project/settings/ConnectSourceDialog.tsx:117`; `api/src/routes/board-sources/callback-page.ts:17`. Admin expects its own origin while API posts to its own origin; hosted/local split origins do not complete the UI refresh.
  - Usability acceptance: Legitimate provider completion returns to correct opener; reject foreign origins without stranding setup. Start returns `{authorizeUrl, callbackOrigin, state}` and completion carries `{source:'nessie-board-source', ok, state}`; exact popup, origin and attempt must match before authorized refetch. Provider callback routes need public metadata while retaining state/provider verification. One shared configured admin-origin resolver must drive the callback target and existing MCP flow.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: agent 7a74cd57a incorporated as c6d75b467. API focused run was 93/102; corrected rerun and issue-specific acceptance remain pending. See the progress log and boundary verification guide for limitations.

- [ ] **N-55 — Authenticated upload helpers may accept insufficiently constrained paths**
  - Priority / evidence: Unconstrained helper source confirmed; all traced consumers intend root-relative API paths, no remote exploit established. Owner: N-admin. Status: checkpoint 9c3cd57d5 reviewed and integrated/pushed as 55539dad7. Owner local unit/UI/typecheck/headless evidence passed; combined integration and required CI acceptance remain pending.
  - Source: `Admin architecture extended report`; `upload helpers`.
  - Usability acceptance: Bearer credentials stay at approved origin/path while legitimate upload endpoints work.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-56 — Native recovery redirects may be insufficiently constrained**
  - Priority / evidence: Candidate counterevidence found: exact native callback and safe-return-path guards already exist. Owner: N-admin. Status: validating potential falsification with focused tests; not yet closed.
  - Source: `Admin architecture extended report`; `native recovery bridge`.
  - Usability acceptance: Registered native destinations continue working; unregistered redirects fail clearly.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-57 — Dashboard-source credential placement may omit selected-team authority**
  - Priority / evidence: P2; implementation owner traced a failed-closed functional defect, not a demonstrated unauthorized write. Owner: N-boundaries. Status: partial checkpoint integrated; corrected verification and review follow-ups pending.
  - Source: `storeAgentCardSecrets` supplies `authority.teamId: null` to `dashboardSourceWhere`, whose selected-team requirement throws before the credential write; exact line anchor pending fix commit.
  - Usability acceptance: legitimate selected-team dashboard setup remains available while sibling-team placement is refused; preserve intended org/system-shared resources.
  - Closure evidence: pending call-chain validation, commit or falsification, focused tests, usability review and integration.
  - Integration checkpoint: agent 7a74cd57a incorporated as c6d75b467. API focused run was 93/102; corrected rerun and issue-specific acceptance remain pending. See the progress log and boundary verification guide for limitations.

- [ ] **N-58 — Shared local public-origin resolver drops the API port**
  - Priority / evidence: P2; source and lightweight runtime reproduction confirmed by orchestrator. Owner: N-boundaries. Status: shared host/port correction and real-Fastify regression integrated in boundary follow-ups; corrected full runtime gate pending.
  - Source: `api/src/lib/public-origin.ts`, local `resolvePublicOrigin` fallback; `api/test/public-origin.test.ts:341` currently asserts the faulty port omission. Fastify's `request.hostname` strips the port while its trust-scoped `host` retains it.
  - Usability acceptance: Local OAuth callbacks and other advertised API URLs preserve default/custom worktree ports, including IPv6, without trusting spoofed forwarded headers or changing hosted configured-origin authority.
  - Closure evidence: Maxis Fastify inject with `Host: localhost:5584` returned `hostname=localhost`, `host=localhost:5584` and current construction `http://localhost`. This is a reproduced URL-construction bug, not a completed browser OAuth test. Fix commit, real Fastify/trusted-proxy regressions and supported local callback journey remain pending.

- [ ] **N-59 — Unstable guarded mutation callbacks repeatedly issue announcement read requests**
  - Priority / evidence: P2; N-admin reports source confirmation and headless Chromium request exhaustion. Owner: N-admin. Status: checkpoint 9c3cd57d5 reviewed and integrated/pushed as 55539dad7. Owner local unit/UI/typecheck/headless evidence passed; combined integration and required CI acceptance remain pending.
  - Source: `admin/src/providers/useContentMutation.ts`; `NewsContent` mark-read effect depends on the recreated callback.
  - Usability acceptance: Reading an announcement makes its intended request once; normal mutation feedback, account/team changes and live revocation retain current generation guards. Reuse the shared hook rather than special-casing the announcement.
  - Closure evidence: pending pushed fix, stable-callback/context-change tests, headless announcement verification, source review and integration.

- [ ] **N-60 — Lost document-create response or editor remount can duplicate a document**
  - Priority / evidence: P2; Source-confirmed by admin owner and parent request-path review. Owner: N-workflow API/knowledge and N-admin draft/editor. Status: concrete receipt/conflict and optional-position move contract supplied and relayed; implementation checkpoint pending. Admin strict durable-write preparation has seven local UI tests passed but is not API-wired. Explicit successful durable acknowledgement is required before POST, scoped to creation recovery; preserve current text/key and existing error/retry on failure, never mint another key. Full lost-response/remount and N68 deferred-ACK coverage remain pending.
  - Source: `admin/src/facades/knowledge/hooks.ts:useCreateKnowledgePage` posts without a creation operation identity; `api/src/routes/knowledge-base.ts` invokes `provider.createPage` on each admitted POST; `CreatePageInput.id` is internal-only. N-31's new acknowledged-page recovery currently lives in a mounted provider ref.
  - Usability acceptance: A lost create response and later retry/remount recover the same authorized document. Concurrent same-operation requests cannot duplicate it; changed payload or scope cannot reuse an unrelated result. Preserve drafts and existing documents, live authorization on replay, and the prohibition on arbitrary client-selected page IDs.
  - Implementation direction: Reuse existing idempotency primitives where suitable; agree a scoped operation identity and payload fingerprint across API and persisted scoped drafts. Server ownership is workflow/knowledge; frontend ownership stays admin. This is separate from N-31's acknowledged-create/publish-failure recovery.
  - Agreed draft contract: existing create POST accepts UUID Idempotency-Key and retains PageRecord response. GET `/api/knowledge-base/spaces/:spaceId/page-creations/:key` returns currently authorized page plus creation key/contentHash/parentPageId/createdRevision/createdVersionId. Exact parsed-body replay returns the existing page; changed body returns KNOWLEDGE_CREATION_CONFLICT with authorized details only, known missing/deleted result returns KNOWLEDGE_CREATION_GONE. Absent-receipt status is being pinned separately. Fingerprints use shared canonical JSON; contentHash excludes tree position/parent. Receipt and page must commit atomically, with durable retry retention. Current-page revision must not silently authorize overwriting another writer when applying newer local words.
  - Closure evidence: pending scoped commits, atomic/replay/conflict and cross-scope tests, headless lost-response/remount recovery, parent integration and required CI.

- [ ] **N-61 — Core-document stale update can commit partial writes before staged-file cleanup**
  - Priority / evidence: P2; Source-confirmed by parent and boundary owner; concurrent runtime reproduction pending. Owner: N-boundaries, preserving N-workflow page/publication locks. Status: correction and focused regressions assigned.
  - Source: `packages/knowledge/src/agent-core-migration.ts:updateAgentCoreDocuments` inserts versions and advances roles, then returns stale from inside the transaction when a later compare-and-swap fails. `agent-core-write.ts` treats stale as failure and deletes staged attachments. Native human core editing/restoration is permitted by `native-version-writer.ts`.
  - Usability acceptance: Both core documents update atomically or neither changes; a stale/conflicting edit keeps prior documents and bytes readable. Human editing and restore stay available. No committed attachment may be removed by failure cleanup.
  - Implementation direction: Lock existing mapped pages in stable order before attachment claims, reload mappings after locks, throw on any post-write compare-and-swap loss and translate stale only after rollback. Coordinate lock order with N-51 and exact publication with N-15.
  - Closure evidence: pending scoped commits, deterministic second-role conflict/rollback and concurrent native-writer tests, retained-byte evidence, integration and required CI.

- [ ] **N-62 — Shared document move hook omits the API's required position**
  - Priority / evidence: P2; Source-confirmed by admin owner and parent; real-API browser reproduction pending. Owner: N-workflow API/knowledge and N-admin shared move hook. Status: shared contract correction assigned.
  - Source: `admin/src/facades/knowledge/finder-hooks.ts:useMovePages` posts only parentPageId; `api/src/contracts/knowledge-base.ts:MoveKnowledgePageBodySchema` requires position, consumed by the move route. Ordinary page PATCH strips parentPageId, so N-60 recovery cannot silently move via update.
  - Usability acceptance: Ordinary folder moves and explicit reorder both work, retain revision/team/share/destination checks and preserve the selected destination on recovery. Do not guess append position from a partial client list or duplicate the move implementation.
  - Implementation direction: Reconcile explicit-position versus server-derived append semantics with the existing provider, then reuse the corrected shared move hook during acknowledged document recovery.
  - Closure evidence: pending scoped commits, real-route movement/order/conflict/authorization regressions, headless normal move and edited recovery, integration and required CI.

- [ ] **N-63 — Native restore and core-document updates acquire shared locks in opposite order**
  - Priority / evidence: P2; Runtime-reproduced by N-boundaries on Maxis with its isolated PostgreSQL database: deterministic native-restore/core overlap returned PostgreSQL 40P01 (10 tests passed, one failed, zero skipped). Owner: N-boundaries. Status: coherent shared lock-order correction source-reviewed and integrated through 1adb645a9; runtime rerun queued.
  - Source: Core update acquires the agent tool-policy advisory lock before mapped page rows; the native version/restore path holds a page row before entering a callback requiring that advisory lock. This is separate from N-61 partial commits and related to N-51 attachment ordering.
  - Usability acceptance: Normal human restoration and agent updates can overlap without deadlock or losing either side's existing data; stale edits remain explicit and retryable. Preserve the failing concurrency test and historical records.
  - Implementation direction: Establish and enforce one shared policy/page/attachment lock order across both writers and callbacks; do not conceal the inversion with retries or remove the overlap test.
  - Closure evidence: pending corrected scoped commit, passing deterministic overlap/rollback/attachment tests, integration and required CI.

- [ ] **N-64 — StrictMode effect replay clears hydrated product reads**
  - Priority / evidence: P2; N-admin reproduced a reload with held board requests losing hydrated entries; parent confirmed source path. Owner: N-admin. Status: 619d951c6 reviewed/integrated326cb83c6. Owner54focused unit/2render and desktop/phone held-board reload journeys passed0skip on Maxis. Parent inspected phone cached-board screenshot and lifecycle source; final Turbo/typecheck and combined CI pending.
  - Source: `admin/src/providers/TeamQueryProvider.tsx` render-time cache activation and ordinary effect cleanup `client.clear()`; `admin/src/lib/read-query-cache.ts` same-scope activation early return.
  - Failure: React StrictMode replays effect cleanup after render-time hydration, clearing the query client; the next setup does not hydrate again and the same scope prevents reactivation. Saved product reads fail to appear while their network refresh is pending. This is distinct from UOA-owned projection retirement in N-03/N-29.
  - Usability acceptance: unchanged-owner effect replay and reload retain authorized product reads; real logout/account/team retirement still synchronously clears/fences old state and subscriptions. Preserve drafts and sanitized product bytes, without restoring durable identity projections or claiming a fully offline directory.
  - Closure evidence: parent source-confirmed; owner browser reproduction reported. Focused lifecycle/retirement tests, headless before/after evidence, reviewed checkpoint, integration and required CI pending.

- [ ] **N-65 — Cold Channels sidebar reports empty data while reads are pending**
  - Priority / evidence: P2; source-confirmed by parent during N-admin browser verification. Owner: N-admin. Status: 619d951c6 source integrated326cb83c6; corrected scoped browser evidence in caf1753ba integrated760b56667. Parent inspected settled screenshot with both actual sidebar Retry controls and main lookup error. Owner headless recovery and exact3157 focused164/full2631unit plus11-task typecheck passed on Maxis; combined integration/CI acceptance remains pending.
  - Source: `admin/src/layouts/admin-shell/channels-menu/buildChannelsMenuModel.tsx` sets projects/channels items to status ready and derives empty notes from fallback arrays without query state.
  - Usability acceptance: distinguish pending, failed and successfully empty canonical reads. Preserve current navigation and retry recovery; show no false empty organisation/team and no stale identity fallback.
  - Closure evidence: parent source review and owner observation; focused model/render checks, held-network/error/recovery desktop and phone journey, checkpoint/integration and required CI pending.

- [ ] **N-66 — Assigned tickets appear unassigned while a human name is unresolved**
  - Priority / evidence: P2; source-confirmed presentation defect exposed by identity-cache retirement. Owner: N-admin. Status: 619d951c6 reviewed/integrated326cb83c6; stable assignee reference preserves neutral localized assignment until canonical name returns. Owner focused rendering and delayed-name browser checks passed; parent inspected phone pending-assignee screenshot. Exact3157 focused164/full2631unit and11-task typecheck passed on Maxis; combined acceptance pending.
  - Source: `admin/src/components/features/projects/kanban/ticket-meta.tsx` TicketAssigneePill accepts name/delegation/provider display but ignores stable assigneeUserId and maps a null name to Unassigned.
  - Usability acceptance: a present assignee reference stays visibly assigned while canonical name hydration is pending; use localized neutral wording, restore the current authorized name when available, and preserve genuinely unassigned, delegated and provider-person cases. Never persist a duplicate identity to fix the label.
  - Closure evidence: source review complete; focused presentation checks, headless delayed-name recovery evidence, checkpoint/integration and required CI pending.

- [ ] **N-67 — Main channel pane presents an empty conversation when channel lookup fails**
  - Priority / evidence: P2; owner screenshot observation during controlled channel-directory 503; parent source confirmed missing prerequisite state propagation and null-channel Members action. Owner: N-admin. Status: caf1753ba source reviewed/integrated760b56667. Existing shared lookup boundary retains workspace hooks/draft/route and withholds false-empty conversation/roster while loading or failed. Owner focused render1pass0skip and desktop/phone headless recovery passed with preserved unsent draft and zero message POSTs. Parent reviewed source and settled failure screen; exact3157 focused164/full2631unit and11-task typecheck passed on Maxis; combined acceptance pending.
  - Source: `admin/src/components/features/channels/workspace/useChannelWorkspaceScope.ts` discards direct lookup query state; `ChannelWorkspace.tsx` renders conversation with absent activeChannel; `ChannelHeader.tsx` null type passes the non-DM Members predicate. Feed empty state must account for unresolved channel prerequisites.
  - Usability acceptance: use the existing loading/error/retry presentation while the selected channel is unavailable, preserve draft and route, recover the real conversation after retry, and retain genuine empty-thread behavior. Do not report zero members or no messages as established data during failure.
  - Closure evidence: controlled browser observation plus parent source review; exact route/direct-query reproduction, focused and headless recovery tests, reviewed checkpoint/integration and required CI pending.

- [ ] **N-68 — Late document-save acknowledgement discards newer edits or closes another editor**
  - Priority / evidence: P2; source-confirmed by owner and parent, rendered deferred-response reproduction pending. Owner: N-admin, coordinated with N-workflow N-60 receipt contract. Status: assigned within the existing document-recovery tranche.
  - Source: `admin/src/components/features/knowledge/PageEditor.tsx:197` awaits onSubmit then unconditionally clears the draft; fields/location/cancel remain usable while pending. `useKnowledgeMutations.ts:94` captures an editor, awaits create/update, then navigates/closes without checking current editor ownership or the current authored snapshot. Create-mode `KnowledgeEditorPane` also reuses its editor across draft scopes.
  - Failure: a delayed save can acknowledge an older submitted snapshot while newer words or another editor are current, then clear/close that newer work. This differs from N-60 duplicate creation after lost response/remount.
  - Usability acceptance: preserve edits made during save and unrelated draft destinations; only clear, close or navigate for the still-owning editor and unchanged submitted snapshot. A successful create receipt binds later edits to that same page; an unknown create outcome must resolve its original receipt before applying changed content. Preserve ordinary successful saves, cancel/reopen and explicit retries without freezing all typing or cancelling/deleting durable work.
  - Closure evidence: pending deferred-acknowledgement tests for create/edit, new text, scope change/cancel/reopen and unchanged success; local headless recovery evidence, scoped checkpoint, parent integration and required CI.

## UnlikeOtherAuthenticator issues

- [ ] **U-01 — User access tokens contain live domain backend bearer**
  - Priority / evidence: P1; Source-backed. Owner: U-api. Status: draft implementation checkpoint a2d95b11 pushed; upstream DNS fix incorporated by a8daff44. Parent source review, corrected focused checks and integration pending.
  - Source: `API/src/services/domain-secret.service.ts:127`; `API/src/routes/auth/token-exchange.ts:225`; `API/src/services/token-signing.service.ts:31`; `API/src/services/refresh-token.service.ts:208`.
  - Usability acceptance: Replace secret claim with non-secret identity, test refresh and relying products, and plan exposure cleanup/rotation without silently breaking sign-in.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-02 — Website password login ignores enabled authentication methods**
  - Priority / evidence: P1; Source-backed. Owner: U-api. Status: draft implementation checkpoint a2d95b11 pushed; upstream DNS fix incorporated by a8daff44. Parent source review, corrected focused checks and integration pending.
  - Source: `API/src/routes/auth/login.ts:73`.
  - Usability acceptance: Disabled methods are refused; configured password/social paths and second-factor completion remain usable.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-03 — Email login code is not bound to originating client and method policy**
  - Priority / evidence: P1; Source-backed. Owner: U-api. Status: draft implementation checkpoint a2d95b11 pushed; upstream DNS fix incorporated by a8daff44. Parent source review, corrected focused checks and integration pending.
  - Source: `API/src/services/login-code.service.ts:109`; `API/src/routes/auth/auth-verify-code.ts:66`.
  - Usability acceptance: Reject reuse across clients/configs; legitimate email-code login and approved presentation-only config variants succeed.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-04 — Native password login skips bans and email allowlists**
  - Priority / evidence: P1; Source-backed. Owner: U-api. Status: draft implementation checkpoint a2d95b11 pushed; upstream DNS fix incorporated by a8daff44. Parent source review, corrected focused checks and integration pending.
  - Source: `API/src/routes/oauth/login.ts:79`; `API/src/services/ban-policy.service.ts:100`.
  - Usability acceptance: Blocked users cannot obtain codes; authorized native users retain normal factors, callbacks and app revision checks.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-05 — Wrong email-code attempt counter rolls back on failure**
  - Priority / evidence: P2; Source-backed. Owners: U-api and U-admin. Status: fd54d5fa separates current account lifecycle status from independent membershipStatus (active/deactivated/removed), avoiding one masking the other. Parent reviewed the projection contract; owner reports seven focused cases passed. Existing Members surface must render both meanings; assigned to the same U-admin CLI owner after its prior validation completed. API integration, frontend correction/browser proof and combined checks remain pending.
  - Source: `API/src/services/login-code.service.ts:171`; `API/tests/unit/login-code.service.test.ts:176`.
  - Usability acceptance: Failed guesses exhaust intended limit; a legitimate retry/resend remains predictable and transaction tests cover persistence.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-06 — Open self-join restores a removed team administrator role**
  - Priority / evidence: P1; Source-backed. Owner: U-api. Status: draft implementation checkpoint a2d95b11 pushed; upstream DNS fix incorporated by a8daff44. Parent source review, corrected focused checks and integration pending.
  - Source: `API/src/services/team.service.members.ts:356`; `API/src/services/team.service.members.ts:447`.
  - Usability acceptance: Self-join restores ordinary allowed membership, not revoked privileges; explicit admin promotion still works.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-07 — Delegation mapping changes race with token issuance**
  - Priority / evidence: P2; Source-backed. Owner: U-api. Status: draft implementation checkpoint a2d95b11 pushed; upstream DNS fix incorporated by a8daff44. Parent source review, corrected focused checks and integration pending.
  - Source: `API/src/services/confidential-delegation.service.ts:324`; `API/src/services/confidential-token-exchange.service.ts:179`.
  - Usability acceptance: Revocation/scope reduction serializes with new grants; normal exchange does not deadlock and issued-token TTL contract stays explicit.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-08 — Chained exchange rejects supported subfolder service identities**
  - Priority / evidence: P2; Source-backed. Owner: U-api. Status: draft implementation checkpoint a2d95b11 pushed; upstream DNS fix incorporated by a8daff44. Parent source review, corrected focused checks and integration pending.
  - Source: `API/src/services/confidential-chained-token-exchange.service.ts:138`; `Docs/brief.md:2984`.
  - Usability acceptance: Canonical mounted services authenticate without conflating hostname-only or sibling mount identities.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-09 — Cross-product invite links fail origin-only scope check**
  - Priority / evidence: P2; Source-backed. Owner: U-api. Status: draft implementation checkpoint a2d95b11 pushed; upstream DNS fix incorporated by a8daff44. Parent source review, corrected focused checks and integration pending.
  - Source: `API/src/services/team-invite-link.service.ts:423`; `API/src/routes/auth/auth-select-team.ts:207`.
  - Usability acceptance: Recognized products redeem valid links with current membership/product checks; unrelated domains stay denied.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-10 — Admin projection hardcodes organisation members active**
  - Priority / evidence: P2; Source-backed. Owner: U-api. Status: draft implementation checkpoint a2d95b11 pushed; upstream DNS fix incorporated by a8daff44. Parent source review, corrected focused checks and integration pending.
  - Source: `API/src/services/internal-admin.service.base.ts:138`.
  - Usability acceptance: Operators see true lifecycle/membership states, with distinct disabled versus removed meanings.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-11 — Domain count compares ACTIVE with persisted active**
  - Priority / evidence: P2; Mismatch source-backed; presentation unverified. Owner: U-api. Status: draft implementation checkpoint a2d95b11 pushed; upstream DNS fix incorporated by a8daff44. Parent source review, corrected focused checks and integration pending.
  - Source: `Domain creation/schema and internal-admin dashboard projection`.
  - Usability acceptance: Verify actual displayed count and correct it without conflating entity lifecycle and domain status.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-12 — Successful remote translation triggers endless loading**
  - Priority / evidence: P2; Source-backed. Owner: U-admin. Status: checkpoints through a63665a4 report Maxis 167 Admin + 162 Auth + 5 translation tests, builds/typechecks and 12 desktop/mobile journeys passed. Parent source review completed; the series through follow-up 57455d4d is integrated/pushed as UOA 22f9634a. Final follow-up build/headless reruns, combined checks and required CI remain pending.
  - Source: `Auth/src/i18n/I18nProvider.tsx:87`; `Auth/src/i18n/language-loader.ts:39`.
  - Usability acceptance: Unknown/bundled languages load once appropriately, switch cleanly and recover from failures without request storms.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-13 — API translation dictionary duplicates an incomplete English source**
  - Priority / evidence: P2; Source-backed. Owner: U-admin. Status: checkpoints through a63665a4 report Maxis 167 Admin + 162 Auth + 5 translation tests, builds/typechecks and 12 desktop/mobile journeys passed. Parent source review completed; the series through follow-up 57455d4d is integrated/pushed as UOA 22f9634a. Final follow-up build/headless reruns, combined checks and required CI remain pending.
  - Source: `API/src/services/translation.service.ts`; `Auth/src/i18n/translations/en.ts`.
  - Usability acceptance: One source covers current UI keys and interpolation; preserve built-in translations and validate model outputs.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-14 — Transient bootstrap failures destroy valid Admin sessions**
  - Priority / evidence: P2; Source-backed. Owner: U-admin. Status: checkpoints through a63665a4 report Maxis 167 Admin + 162 Auth + 5 translation tests, builds/typechecks and 12 desktop/mobile journeys passed. Parent source review completed; the series through follow-up 57455d4d is integrated/pushed as UOA 22f9634a. Final follow-up build/headless reruns, combined checks and required CI remain pending.
  - Source: `Admin/src/features/auth/admin-session.ts:60`; `Admin/src/features/auth/admin-session.ts:149`.
  - Usability acceptance: Outages retain recoverable sign-in; genuinely invalid authority clears correctly and errors remain understandable.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-15 — Expired credentials leave authenticated React state and redirect loop**
  - Priority / evidence: P2; Source-backed. Owner: U-admin. Status: checkpoints through a63665a4 report Maxis 167 Admin + 162 Auth + 5 translation tests, builds/typechecks and 12 desktop/mobile journeys passed. Parent source review completed; the series through follow-up 57455d4d is integrated/pushed as UOA 22f9634a. Final follow-up build/headless reruns, combined checks and required CI remain pending.
  - Source: `Admin/src/features/auth/admin-session.ts`; `Admin/src/pages/LoginPage.tsx`.
  - Usability acceptance: Expiry leads to a reachable login flow without stale authenticated shell or endless redirects.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-16 — Unvalidated handoff_target creates an open redirect**
  - Priority / evidence: P2; Source-backed. Owner: U-admin. Status: checkpoints through a63665a4 report Maxis 167 Admin + 162 Auth + 5 translation tests, builds/typechecks and 12 desktop/mobile journeys passed. Parent source review completed; the series through follow-up 57455d4d is integrated/pushed as UOA 22f9634a. Final follow-up build/headless reruns, combined checks and required CI remain pending.
  - Source: `Auth/src/hooks/popup-query-params.ts:120`; `Auth/src/pages/SignedInPage.tsx:21`.
  - Usability acceptance: Preserve signed/registered handoffs and popup completion; reject foreign destinations without trapping valid users.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-17 — Email flows drop OAuth state**
  - Priority / evidence: P2; Source-backed. Owner: U-admin. Status: checkpoints through a63665a4 report Maxis 167 Admin + 162 Auth + 5 translation tests, builds/typechecks and 12 desktop/mobile journeys passed. Parent source review completed; the series through follow-up 57455d4d is integrated/pushed as UOA 22f9634a. Final follow-up build/headless reruns, combined checks and required CI remain pending.
  - Source: `Auth/src/components/form/LoginForm.tsx`; `Auth/src/pages/CodeEntryPage.tsx:45`; `Auth/src/components/form/RegisterForm.tsx:23`.
  - Usability acceptance: Carry exact opaque state through all applicable email flows while preserving PKCE and callback validation.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-18 — Shown-once credentials persist in mutation caches**
  - Priority / evidence: P2; deferred-response rendered reproduction. Owner: U-admin. Status: parent source-reviewed correction57455d4d integrated22f9634a; fresh evidence0866d4e7 reviewed/integrated13acfb0f. Maxis Admin/Auth builds/typechecks, shared catalogue build, 31 focused tests and26 desktop/mobile journeys passed with zero skips/retries. Parent reviewed deferred-response harness and sampled settled mobile active reveal and desktop cleared-session screenshots. Hook close/reopen/unmount cases use an explicitly local fixture; production domain/product navigation and automation auth teardown are exercised in real pages with controlled HTTP. Combined integration verification and required CI remain pending.
  - Source: `Admin/src/features/admin/billing-admin-queries.ts:69`; `Admin/src/features/admin/admin-queries.ts:334`; `Admin/src/features/admin/DomainOverviewTab.tsx:36`.
  - Usability acceptance: Copy/reveal remains usable while intended dialog is open; close/navigation/sign-out remove plaintext and account caches.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-19 — Native-app creation commits before icon failure and retry duplicates**
  - Priority / evidence: P2; Source-backed. Owner: U-admin. Status: checkpoints through a63665a4 report Maxis 167 Admin + 162 Auth + 5 translation tests, builds/typechecks and 12 desktop/mobile journeys passed. Parent source review completed; the series through follow-up 57455d4d is integrated/pushed as UOA 22f9634a. Final follow-up build/headless reruns, combined checks and required CI remain pending.
  - Source: `Admin native-app-queries.ts:9`.
  - Usability acceptance: Validate early and retain created identity for safe icon retry; do not delete the app or force recreate.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-20 — Bulkhead releases slot on disconnect before work ends**
  - Priority / evidence: Triage; Unverified. Owner: U-api. Status: draft implementation checkpoint a2d95b11 pushed; upstream DNS fix incorporated by a8daff44. Parent source review, corrected focused checks and integration pending.
  - Source: `API/src/middleware/product-api-bulkhead.ts`; `API transaction wrapper`.
  - Usability acceptance: Disconnected work cannot evade concurrency cap; cancellation and new legitimate requests remain responsive.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-21 — Translation timeout ends at headers before body completes**
  - Priority / evidence: Triage; Unverified. Owner: U-admin. Status: checkpoints through a63665a4 report Maxis 167 Admin + 162 Auth + 5 translation tests, builds/typechecks and 12 desktop/mobile journeys passed. Parent source review completed; the series through follow-up 57455d4d is integrated/pushed as UOA 22f9634a. Final follow-up build/headless reruns, combined checks and required CI remain pending.
  - Source: `API/src/services/translation.service.ts translateWithOpenAi`.
  - Usability acceptance: Bound full response processing and provide recoverable language fallback without abandoned requests.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-22 — Billing scheduler availability may depend incorrectly on Stripe deployment gates**
  - Priority / evidence: Triage; owner reports source-confirmed deployment mismatch, parent validation pending. Owner: U-api. Status: draft implementation checkpoint a2d95b11 pushed; upstream DNS fix incorporated by a8daff44. Parent source review, corrected focused checks and integration pending.
  - Source: `API billing schedulers`; `Docs/deployment.md`.
  - Usability acceptance: Required background jobs progress in supported deployments without introducing needless always-on costs.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-23 — RLS documentation describes savepoints while code reuses outer transaction**
  - Priority / evidence: Docs; Confirmed documentation contradiction. Owner: U-api. Status: draft implementation checkpoint a2d95b11 pushed; upstream DNS fix incorporated by a8daff44. Parent source review, corrected focused checks and integration pending.
  - Source: `API/src/db/tenant-context.ts`; `RLS documentation`.
  - Usability acceptance: Correct the contract so future callers understand rollback/atomicity; do not change transactions to match obsolete prose.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-24 — Role/token documentation mixes historical and shipped shapes**
  - Priority / evidence: Docs; Confirmed documentation contradiction. Owner: U-api. Status: draft implementation checkpoint a2d95b11 pushed; upstream DNS fix incorporated by a8daff44. Parent source review, corrected focused checks and integration pending.
  - Source: `Docs/brief.md`; `role/ACL and ReBAC documents`.
  - Usability acceptance: Clearly label superseded requirements; preserve historical content under repository rules and current integrator guidance.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [x] **U-25 — Partner JWKS DNS outages may be treated as invalid authentication**
  - Priority / evidence: Confirmed and fixed upstream. Owner: U-api; accepted by orchestrator after source/CI review. Status: resolved by merged [UOA PR #114](https://github.com/UnlikeOtherAI/UnlikeOtherAuthenticator/pull/114), incorporated into this run's UOA integration branch.
  - Source: `API/src/utils/ssrf.ts`, `resolvePublicDestinations`; `API/src/services/jwks-fetch.service.ts`, `fetchPartnerJwks`. Temporary `EAI_AGAIN` previously became a definitive unsafe-destination rejection and invalid subject token; it now returns retryable unavailability before any authority lookup.
  - Usability acceptance: Temporary provider outages are retryable without accepting unverifiable signatures or destroying sessions.
  - Closure evidence: source commit `da1be8a0`, upstream merge `ab432f1d`, parent integration/push `40ce1133`. Orchestrator reviewed resolver, verifier and actual org-guard regression changes; definitive unsafe/private/mixed/invalid destinations and invalid signatures remain rejected. PR reports 80/80 focused tests with zero skips, API typecheck and scoped lint on Maxis. GitHub CI Dependency audit and API tests (Postgres) both verified SUCCESS. These checks were not rerun by this orchestrator; final combined integration remains covered by release gates. This is a real finding fixed upstream, not a falsified hypothesis.

- [ ] **U-26 — Native account verification may mask database outages**
  - Priority / evidence: Triage; Unverified. Owner: U-api. Status: draft implementation checkpoint a2d95b11 pushed; upstream DNS fix incorporated by a8daff44. Parent source review, corrected focused checks and integration pending.
  - Source: `Native account verification`; `API security report`.
  - Usability acceptance: Distinguish unavailable service from invalid credentials without user enumeration.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-27 — Native password throttling lacks website account-based limits**
  - Priority / evidence: Triage; Unverified. Owner: U-api. Status: draft implementation checkpoint a2d95b11 pushed; upstream DNS fix incorporated by a8daff44. Parent source review, corrected focused checks and integration pending.
  - Source: `API/src/routes/oauth/login.ts and rate-limit helpers`.
  - Usability acceptance: Prevent distributed guessing while avoiding unjustified lockout or breaking shared-network native clients.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-28 — Caller-defined capabilities may elevate shared canonical memberships**
  - Priority / evidence: Original potential P1 hypothesis has explicit contract counterevidence. Owner: U-api. Status: parent verified brief section 24.1 role_grants and September 30 amendment deliberately authorize domain-authored custom-role capabilities, plus the live actor capability check and ordinary owner-role prohibition in the service. Existing organisation/team capability and exact domain/config/actor-boundary regressions were requested in the API gate before accepting a disproved disposition; no role-model change requested.
  - Source: `API/src/services/organisation.service.members.ts:192`; `API/src/middleware/org-role-guard.ts:307`.
  - Usability acceptance: Resolve product-operator trust contract before altering shared org management; legitimate custom roles still work.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-29 — Native app policy/factor enrollment may race security edits**
  - Priority / evidence: Triage; Unverified. Owner: U-api. Status: draft implementation checkpoint a2d95b11 pushed; upstream DNS fix incorporated by a8daff44. Parent source review, corrected focused checks and integration pending.
  - Source: `Native password app policy lock and finalization`.
  - Usability acceptance: Disabled/edited apps cannot commit unintended factor changes; existing legitimate setup remains recoverable.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-30 — Invite-link redemption may skip config and membership quotas**
  - Priority / evidence: Triage; owner reports source-confirmed quota omission and suspended-membership restoration, parent validation pending. Owner: U-api. Status: draft implementation checkpoint a2d95b11 pushed; upstream DNS fix incorporated by a8daff44. Parent source review, corrected focused checks and integration pending.
  - Source: `API/src/services/team-invite-link.service.ts`; `email invite acceptance`.
  - Usability acceptance: All capacity/grant checks apply atomically while valid invites remain redeemable.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-31 — Raw Admin session fetch bypasses shared same-origin guard**
  - Priority / evidence: Triage; Configuration-dependent; no remote exploit proven. Owner: U-admin. Status: checkpoints through a63665a4 report Maxis 167 Admin + 162 Auth + 5 translation tests, builds/typechecks and 12 desktop/mobile journeys passed. Parent source review completed; the series through follow-up 57455d4d is integrated/pushed as UOA 22f9634a. Final follow-up build/headless reruns, combined checks and required CI remain pending.
  - Source: `Admin/src/features/auth/admin-session.ts`; `Admin/src/services/api-client.ts`.
  - Usability acceptance: Centralize safe transport without breaking deployment base URLs; do not send bearer credentials to untrusted origins.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-32 — Auth callback cancellation under StrictMode**
  - Priority / evidence: Triage; Unverified. Owner: U-admin. Status: checkpoints through a63665a4 report Maxis 167 Admin + 162 Auth + 5 translation tests, builds/typechecks and 12 desktop/mobile journeys passed. Parent source review completed; the series through follow-up 57455d4d is integrated/pushed as UOA 22f9634a. Final follow-up build/headless reruns, combined checks and required CI remain pending.
  - Source: `Admin/Auth callback lifecycle`; `architecture report`.
  - Usability acceptance: One callback exchange completes without duplicate use or lost navigation during remount/cancel.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-33 — Forms may retain stale state when switching domains**
  - Priority / evidence: Triage; Unverified. Owner: U-admin. Status: checkpoints through a63665a4 report Maxis 167 Admin + 162 Auth + 5 translation tests, builds/typechecks and 12 desktop/mobile journeys passed. Parent source review completed; the series through follow-up 57455d4d is integrated/pushed as UOA 22f9634a. Final follow-up build/headless reruns, combined checks and required CI remain pending.
  - Source: `Admin domain settings forms`; `architecture report`.
  - Usability acceptance: Unsaved changes remain attributable to the correct domain and cannot overwrite a newly selected domain.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-34 — PDF preview handling needs security/usability review**
  - Priority / evidence: Implementation owner reports premature object-URL revocation when `window.open` with `noopener` returns null. Owner: U-admin. Status: checkpoints through a63665a4 report Maxis 167 Admin + 162 Auth + 5 translation tests, builds/typechecks and 12 desktop/mobile journeys passed. Parent source review completed; the series through follow-up 57455d4d is integrated/pushed as UOA 22f9634a. Final follow-up build/headless reruns, combined checks and required CI remain pending.
  - Source: `Admin/Auth preview paths`; `architecture report`.
  - Usability acceptance: Authorized PDFs remain viewable/downloadable without unsafe active-content or cross-account exposure.
  - Reviewed flow: a preview opened synchronously by the click may remain blank while protected bytes load; detach its opener immediately, avoid credentials in URLs, preserve blocked-popup retry/download, close only that owned preview on failure and retain the object URL until the viewer consumes it.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-35 — Admin logout revokes family but bearer remains valid until expiry**
  - Priority / evidence: Triage; Contract unresolved. Owner: U-api. Status: unresolved logout contract: family refresh/debug revocation does not itself revoke captured access bearers. Preserve sibling sessions; no unreviewed cookie requirement or global epoch change.
  - Source: `Internal Admin logout and bearer authorization`.
  - Usability acceptance: Resolve intended logout semantics and bound residual access; preserve independent recipient/source sessions.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-36 — Configured language text enters translation prompts**
  - Priority / evidence: Triage; No exploit established. Owner: U-admin. Status: owner reports no privileged/tool capability or arbitrary output keys and no demonstrated exploit; parent counterevidence review required before closure.
  - Source: `API/src/services/translation.service.ts`; `Auth text rendering`.
  - Usability acceptance: Validate known string keys and safe rendering; no model tools/privileged action were observed, so do not claim a demonstrated injection exploit.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-37 — Delayed Admin sign-in restores an explicitly cleared session**
  - Priority / evidence: P2; implementation owner reproduced with deferred rendered tests, parent source-confirmed unconditional completion after awaited validation. Owner: U-admin. Status: correction57455d4d integrated22f9634a; fresh evidence0866d4e7 integrated13acfb0f. Maxis builds/typechecks and31 focused tests passed;26 headless desktop/mobile journeys include late-validation refusal after explicit clear, legitimate fresh login and unchanged-owner StrictMode positive. Combined integration verification and required CI remain pending.
  - Source: `Admin/src/features/auth/admin-session.ts` completeSignIn; `Admin/src/features/auth/admin-session.test.tsx`; shared `Admin/src/utils/use-async-delivery-scope.ts`.
  - Failure: validation starts, the session is explicitly cleared or its provider unmounts, then the old response writes the bearer and authenticated state. This is distinct from expiry handling and remote bearer revocation in U-15/U-35.
  - Usability acceptance: explicit logout/unmount invalidates the pending completion; a fresh login remains possible and unchanged-owner StrictMode replay still completes normally. No automatic restoration of the abandoned session.
  - Closure evidence: fresh31 focused tests, Admin/Auth typechecks/builds and26 headless journeys passed on Maxis; all26 settled screenshots owner-inspected and two sampled by parent. Parent reviewed generation/active-owner guards and deferred negative/positive regressions. Evidence integrated13acfb0f; combined verification and required CI remain outstanding.

## Cross-cutting release and coverage gates

- [ ] G-01 — Reconcile every issue against all twelve reports and any late messages; retain unverified and disproved dispositions.
- [ ] G-02 — Review usability impact for every implemented fix and record tradeoffs explicitly; verify changed UI locally and headlessly.
- [ ] G-03 — Run meaningful authorization, malformed-input, transaction/race/recovery and exact-consumer regression checks; report host and database isolation.
- [ ] G-04 — Check direct/indirect prompt-injection paths in the changed surfaces with safe adversarial fixtures; distinguish data contamination from unauthorized effects.
- [ ] G-05 — Resolve the cross-repository API-backed identity/profile migration contract and verify relying-product compatibility; do not remove durable mirrors before safe readers exist.
- [ ] G-06 — Review token/credential exposure rollout and rotation requirements; prove no raw secrets enter tokens, logs, reports or caches in corrected paths.
- [ ] G-07 — Integrate every accepted agent commit, update all subsystem docs/contracts and translations, and reconcile this checklist with the final diff.
- [ ] G-08 — Open one final PR per repository only after required local checks and rendered flows; merge only once required CI checks are green.
- [ ] G-09 — After final delivery, safely remove completed implementation worktrees and branches; preserve anything still needed or blocked.

The original request for an exhaustive audit remains incomplete: enumeration is not inspection. The implementation pass fixes/triages the reported issues; it must not claim that every repository file has been reviewed. Source report coverage includes thousands of enumerated paths with only subsets read in depth. Native consumers, some provider/invitation/lifecycle paths, migrations and end-to-end adversarial model flows remain explicit audit gaps unless a relevant fix validates them.

## Progress log

- 2026-10-14 22:34 UTC: Boundary owner identified a remaining N63 native-create ordering path: new-page insertion and existing attachment claim precede inherited source-policy acquisition in indexVersionChunks; existing-page writers take policy before page/attachment. Parent confirmed that create sequence in native-version-writer.ts. Workflow owns coherent extraction and must prelock the actual inherited private owner before page/attachment claims, revalidate and add the overlapping create/native regression. This extends existing N63; no new ID or runtime deadlock reproduction is claimed. Corrected workflow requester/backlog/structural-admission checkpoint aa1dbd3c8 is pushed and queued for parent review; its new runtime gates remain pending. Identity confirms active session12133 on fixed5b1654b17, runtime9/9 passed so far; API/worker still pending. Parent Markdown882 documents/test-discovery2892 files/whitespace checks passed on Maxis.

- 2026-10-14 22:31 UTC: Boundary documentation/indentation checkpoint d5fd5980f reviewed/integrated/pushed5eedb21e7; no new runtime pass inferred. UOA Admin evidence0866d4e7 reviewed/integrated/pushed13acfb0f after fresh31 focused tests, builds/typechecks and26 desktop/mobile journeys passed; owner inspected all26 settled screenshots, parent sampled mobile active domain reveal and cleared-session login. Session59580 exited0 and explicitly released heavy resources. Identity allocated after fresh combined load and confirms five-package gate started on5b1654b17; UOA API reservation remains unacknowledged. Same UOA Admin CLI resumed successfully in session19713 for U10 account-versus-membership presentation source/small-test work only. No duplicate writer or new closure.
- 2026-10-14 22:31 UTC: Workflow pinned missing receipt404 KNOWLEDGE_CREATION_NOT_FOUND versus retained deleted-result410 KNOWLEDGE_CREATION_GONE; receipt/tombstone persists indefinitely, and scoped locking serializes absent-read/create convergence. It found the human publish route ignores If-Match and chooses latest version; exact-version/revision protection is being added for N60/N68 recovery, preserving another writer's changes. Boundary and workflow now coordinate native creator extraction/attachment claims and proposed non-key page locking. These are draft contracts/source work, not passing runtime evidence. Workflow will checkpoint before merging reviewed parent prerequisites with per-command Git identity; no further permission is needed.
- 2026-10-14 22:31 UTC: UOA API now reports164 lightweight tests across18 files, including seven independent account/membership-state cases; full database/RLS/build validation remains pending. Parent continued reading deletion job stages and identity/scope sweep code in bounded chunks; full lifecycle/group/113-writer review and runtime ordering proof remain incomplete. No new exploit or exhaustive coverage claim is made. Tracker retains105 unique issues, one accepted closure and104 open.

- 2026-10-14 22:22 UTC: Workflow supplied the concrete N60 receipt/fingerprint/conflict contract and N62 optional-position server append/no-op behavior; parent relayed exact fields to admin and requested explicit absent-receipt versus deleted-result semantics and preserved CAS protection against intervening writers. Implementation is not yet checkpointed. Workflow reports knowledge11/team-admin8/worker19 tests passed, zero skips; API effect-isolation fixture selected an empty effect-free action list and is corrected for a bounded rerun, exact final API counts pending. Owner also found N18 admission inferred from a summary prefix that caller-controlled retry text can imitate; replacing it with an explicit executionAdmittedAt stamp and append-only migration under existing N18. No new runtime pass, migration pass or issue closure inferred.

- 2026-10-14 22:22 UTC: Added N-68 after parent confirmed the late-save ownership/snapshot defect reported by N-admin. Existing PageEditor clears after awaited submission and provider savePage closes/navigates unconditionally, despite editable fields and possible editor changes. Assigned deferred-ACK regression and correction to N-admin in the N60/N62 recovery tranche; workflow notified that original create receipts must be resolved before applying changed words. Browser reproduction and implementation pending. Tracker now105unique issues, one accepted closure and104open.

- 2026-10-14 22:20 UTC: Boundary owner confirmed11MCP probe tests passed with zero skips and19cached build prerequisites, covering selected-team/sibling/default chains and existing binding/lifecycle races. No compiler started or slot acquired; API receipt/recovery/EOF regressions and changed-worker rebuild remain pending. UOA API merged reviewed parent frontend changes in pushedf738037f after6ebf78f5, retaining additive architecture sections. It is refreshing workspace links without build scripts; no acknowledgement of compiler startup and no compiled/database pass inferred.

- 2026-10-14 22:20 UTC: Reviewed boundary25484382b across locked presenter call paths, canonical prepared-receipt matching/expiry, selected-team credential resolution and manual/Apps/worker probes; integrated/pushed8abf05206. Owner is running only a small cached-prerequisite MCP gate; full API/runtime verification and mandatory changed-worker rebuild remain queued. Parent Markdown882documents/test-discovery2892files41packages/whitespace passed. UOA API pushed6ebf78f5 with113writer/52function ledger and reports157focused tests (73utility/source-guard,84source-onlyservice), lint/file-size/syntax/Prisma schema checks passed. Parent sampled lifecycle/source-guard code and parts of the new runtime diff; full6eb review, actual PostgreSQL/RLS/order/upgrade and compiled-package gates remain incomplete. No UOA API checkpoint accepted or new issue closed. UOA Admin59580 confirmed exact57455d4d clean branch, Full Access/never/Sol and began fresh validation; no final result yet. UOA API allocation still lacks acknowledgement; reserved slot preserved.

- 2026-10-14 22:18 UTC: N-admin validation record and replay_unavailable parser-table checkpoint dd8532f85 reviewed and incorporated with this tracker update. The four bootstrap tests passed on Maxis; runtime event handling is unchanged. Its exact N60 stash was successfully restored into its own worktree, backup retained until durable commit. Identity merged reviewed parent prerequisites in5b1654b17, reports the selected runtime/Turbo paths match parentc015 source, and remains released with corrected private dependencies ready for its next API/worker gate. UOA Admin59580 is the active final-validation writer; no competing resume started. No issue closure changed.

- 2026-10-14 22:17 UTC: N-admin explicitly released all heavy validation after exact3157df711 passed focused164/164 (10tasks,5cached,52.838s), full2631/2631unit (10tasks,9cached,31.49s), and typecheck11/11tasks (4cached,95.452s), each concurrency one/max5GiB on Maxis. No PostgreSQL coverage is claimed from the frontend dummy URL. UOA Admin received the slot after a fresh combined load check and resumed the SAME CLI task01a13c28-9877-71b0-ad10-0c3141fa741c with exact assigned worktree/Full Access/never/Sol; thread.started and turn.started confirmed, exec59580, log .codex-restart-schema/uoa-admin-final-validation.jsonl. It acknowledged fresh validation of57455d4d and extending browser deferred-response coverage. No result claimed before execution; prior12journeys remain older evidence. N-admin preserves its exact N60 stash backup until safe restoration/commit, with no other worktree touched. All104 issue boxes remain unchanged.

- 2026-10-14 22:16 UTC: Source-reviewed and integrated d72acfece with its cab4bab32 correction as one coherent pushed commit c015f8356. Generic replay gaps now wait until backlog/pending drainage and final current admission; typed events after an ambiguous row are held so a failed final admission cannot advance the client past unrecovered state. The catch path shares recovery and emits the same no-id control event with replay_unavailable reason. New delayed-pending/final-outage/read-failure tests are unrun. Parent Markdown882documents/test-discovery2891files41packages/whitespace passed; notification-delivery remains488lines. Identity reports matching SHA256 source/package metadata for genuine private dependency artifacts copied into its own ignored dependencies; failed API/worker gate is ready for a later slot, not passed. N-admin exact3157 gate reports164focused and2631full unit tests passed, zero skips; typecheck is running and slot not released. Workflow's latest gate failed and its owner is correcting an approval fixture; exact latest counts requested because the on-disk Turbo log is historical skipped evidence. UOA API draft ledger covers113direct calls/52functions with runtime boxes still open; parent sampled lifecycle planning and source guard, which do not prove actual database ordering/RLS. All104 issues remain, one accepted closure and103open.

- 2026-10-14 22:13 UTC: N-admin acknowledged and started the allocated Turbo audit gate on exact3157df711 with concurrency one/max5GiB, UTC and frontend-only dummy DATABASE_URL (not PostgreSQL evidence). Fresh owner load: Maxis24.6GiBfree4%CPU/Fedora7332MiBavailableload0.07. Its four unwired N60 preparation files are preserved in its own exact stash393b80c3ab899360ffa56756431dbd6de0d7425a for restoration after validation. Owner reports seven local UI tests passed, zero skips, for strict durable-write/readback acknowledgement, quota/serialization refusal and preserved text/key; ordinary forms retain permissive behavior. This is preparatory evidence, not delivered N60 API recovery. Final gate and explicit release remain pending; no issue closed.

- 2026-10-14 22:11 UTC: Identity gate93742 stopped after37/39tasks completed (8cached,5m4s), with runtime9/9,team-admin11/11,MCP42/42 tests passed and zero skips. Worker build failed for missing private @deep/agent module/declarations; API and worker focused tests did not run. Identity explicitly released, retains producer catch/final-gap corrections and dependency preparation. Boundary owner asked to share its successful private package setup without tokens or stubs. Following fresh host/guest load, N-admin received the released slot for final built-declaration/Turbo unit/typecheck checks; UOA Admin follows. No issue closed; API allocation acknowledgement remains absent.
- 2026-10-14 22:10 UTC: Reviewed and integrated/pushed N-admin team-directory checkpoint9cfc5ca99 as476c07257 and replay client proof3157df711 aseeb24819f. The team picker consumes canonical team-only directories, omits an absent project and checks any explicit project during response-loss reconciliation. Parent inspected settled desktop directory and phone active/denied screens; owner17pure tests plus desktop/phone controlled-HTTP journeys and23stream/bootstrap tests passed. These do not establish live API/UOA admission or final typecheck. Parent Maxis Markdown882documents/test-discovery2890files41packages/whitespace passed. N60 durable draft-write acknowledgement and N42 prepared-authority/team-probe follow-ups assigned to existing owners. Identity reports runtime9/9 and team-admin11/11 tests passed, zero skips, on running d72 gate; remaining build/API/worker and known producer corrections remain pending. Heavy owners stay identity and UOA API; API92420 is running but allocation acknowledgement is still absent after another supported queue message. All104 issue checkboxes remain, one accepted closure and103open.

- 2026-10-14 22:06 UTC: Boundary current-authority recoverycdd436032 reviewed/integrated/pushed6eaf4a705. Saved original proof, current UOA role/team, exact selected-team thread and routine dependencies now precede connector reach and credential resolution; denied/outage state remains intact. New positive/negative recovery regressions authored/unrun. Identity gate acknowledged STARTED exactd72acfece/session93742, five packages throughTurbo with exclusiveFedoraDATABASE_URL,UTC/concurrency1/max5GiB; dependency build running, no aggregate pass. Parent holding d72 source: resync catch omitted the newly required finishUserHydration third callback; early first-row gap emission can bootstrap before later buffered unclassified events and then suppress another gap. Owner assigned coherent catch recovery and deferred/coalesced signal after backlog+pending drain with late-event regression. Current active gate source must remain fixed until process settles; merge parent6eaf prerequisites afterward if needed. N08 UIcheckpoint9cfc5ca99 pushed with17puretests and desktop/phone syntheticHTTP journey8settledscreens owner-reviewed; parent review pending, not actualAPI/IdP acceptance.

- 2026-10-14 22:04 UTC: Document proof checkpoint b2f5395eb->878c274c2, catalogue fixturedd8de426e->e5da102f2 and EOF recovery773bb84b3->02abf84c0 reviewed/integrated/pushed. New realHTTP test uses the existing client parser/retry loop and proves intended no-later-event catch-up; it is authored but unrun, not covered by the earlier190/191API result. notification-delivery remains490lines. Workflow reports Prisma generation4.24s, already-applied212000 upgrade path including211900/220000601migrations, and finalAPI/worker dependencybuild36/36tasks31cached2m5s PASS; heavy slot explicitly released, bounded focusedDB gate session50807 continues. Identity allocated freed slot after fresh Maxis24.2GiBfree4%CPU/Fedora7328MiBavailableload0.14. UOA API session92420 confirmed active, latest72server-free tests10files reported; it still describes compilation as queued despite successful allocation message, so start/receipt remains unconfirmed. No competing writer or third compiler started. Parent reviewed UOA c313a28a policy/user/directory ordering, terminalcursor SQL and invite redemption split; request withTenantTx already acquires sorted actor/target locks before service, so a suspected pre-service permission race was not established. Actual PostgreSQL/RLS/order/mixed-version rollout proof remains pending. Recovery-state is confirmed missing current selected-team helper context; secret-placement report was stale, already correct in boundary branch. N42 correction/tests in progress; no extra finding invented.

- 2026-10-14 22:00 UTC: Nullable canonical historical-name correction73e20e7be reviewed with positive null-name/wrong-subject/forbidden-field fixtures. Preparatory adapter fe389029e integrated/pushed4823b5134 and correction integrated6c44bb6d5. Tests remain authored/unrun; no routes/DTO wiring, durable data writes, migration or cutover claimed. Under N-02 parent source review confirms unclassified replay rows have no reconstructable user/channel scope and can advance without telling the client. Identity authorized existing no-payload/no-id realtime.gap bootstrap after current canonical selected-team admission, coalesced per hydration/batch, covering backlog and pending paths, with refusal/outage and recovery regressions. Original ambiguous payloads must never be disclosed or historical rows removed.

- 2026-10-14 21:59 UTC: Parent reviewed identity preparatory adapter fe389029e against committed UOA profile routes/service. Integration held for a contract mismatch under N-03: canonical active historical display permits name:null, while the adapter required a nonempty string and would report a valid nameless member as unavailable. Identity assigned nullable DTO plus positive/subject-mismatch regressions; UOA API asked to clarify schema prose and retain server evidence. Shared original-subject assertion, exact-org path and pinned transport reuse are coherent; no adapter test runtime, consumer wiring or migration completion claimed. N-admin may use the existing development source-alias fixture flag only after checking its effects for lightweight N08 browser verification; built-declaration/Turbo acceptance remains queued.

- 2026-10-14 21:58 UTC: Boundary explicitly released after confirming no node/compiler/test children. Fresh Maxis25.0GiB free/6%CPU and Fedora7334MiB available/load0.06; slot allocated through supported CLI queue to UOA API, other reservation remains workflow. Parent source-reviewed and integrated/pushed admin caf1753ba as760b56667; sidebar Retry evidence now scopes both groups and settled screenshot confirms both. Headless owner evidence preserves unsent route draft with zero message writes, canonical assignee hydration and account isolation. New channel lookup surface uses existing skeleton/error/retry and leaves routed overlays/hooks intact. Identity draft contract docs736f36a8e integrated39a6fc7aa. Remaining MCP recovery-state/card-placement helper consumers assigned boundaries under N42/N57; stale report about recovery-actions corrected because parent already passes team/role there. No issue closure added.

- 2026-10-14 21:55 UTC: Parent reviewed/integrated/pushed admin619d951c6 as326cb83c6 and identity4e40ffdf4->b65ad07d9,43ea0b05f->643f9387f,68a18946e->70dff9e3b,de39f8535->6f46a5bf0,bc6cb09fa->cb54c6f69,dae1762a3->1dcf18c58. Turbo conflict preserves all audit/workflow/identity tasks. Maxis parent Markdown882docs/test-discovery2886files41packages/whitespace passed; parent has no installed integration dependencies, so no combined runtime pass claimed. Parent inspected phone cached-board and desktop directory-failure screenshots; N65 evidence was too broad and needs sidebar-scoped Retry verification. Read-cache harness hardcoded Windows evidence path assigned portable homedir correction. Boundary latest expanded gate190/191API,16worker,11knowledge,7client passed with0skips; one duplicate-connection fixture failure remains and document EOF recovery is pending. Workflow/boundary heavy releases requested, not yet confirmed; no reallocation assumed. UOA API c313a28a source checkpoint and53server-free tests8files reported, actual PostgreSQL/HTTP/build still queued. All104issues retained,1closed103open.


- 2026-10-14 21:49 UTC correction: Boundary reread its saved first worker log: the earlier failed subset was 12 passed/three failed/zero skipped, 15 total, not 15 passed plus three failed. Earlier entries preserve the contemporaneous report; this corrects the accepted evidence. The current corrected worker gate is verified as 16 passed/zero failed/zero skipped, 16 total.

- 2026-10-14 21:49 UTC: N-admin pushed coherent cache checkpoint 619d951c6: owner reports 54 cache/menu unit and two rendering tests plus full desktop/phone headless cache/retry/canonical-name/cross-account journey passed with zero skips; final Turbo/typecheck remains queued. Parent review pending. N-67 separately records main conversation false-empty/zero-members behavior observed during a channel-directory 503; parent traced missing channel prerequisite query state and null-channel header logic, assigned follow-up. Boundary reports worker focused gate 16 passed/zero failures/zero skips, knowledge 11 and admin seven passed; expanded 33-file API gate still running. No aggregate or closure claim. Tracker now has 104 unique issues, one closed and 103 open.

- 2026-10-14 21:45 UTC: Reviewed boundary fixture f1b29881d and integrated/pushed as 1cd27876a; malformed newsletter arguments now have an explicit whole-turn/no-effects regression rather than the obsolete partial-execution expectation. Source-reviewed b2f5395eb document proof/team propagation and its route/sharing tests; integration remains dependent on the coherent identity/recovery follow-up. Identity de39f8535 adds stream termination without consuming unread replay rows and conditional legacy status adoption; parent requested final scope-specific outage and concurrent rule-edit proof. N-03 retirement inventory 68a18946e explicitly records remaining mirrors and is not a completed migration. UOA API 97dc0461 composed invalidation changes reviewed in part; real transaction/role/HTTP proof remains pending.

- 2026-10-14 21:45 UTC: N-admin reports N-64 desktop/phone cache journeys and focused retirement regression passed, with no skips and owned browser ports released. Two distinct source-confirmed usability defects now have stable IDs: N-65 false-empty Channels sidebar during pending/failed canonical reads, and N-66 assigned tickets labeled Unassigned while a canonical name is unresolved. Owner is fixing existing shared presentation surfaces and retaining negative account/team retirement checks. Tracker now has 103 unique issues, one accepted closure and 102 open. No new release acceptance.

- 2026-10-14 21:43 UTC: N-02 recovery decision coordinated between identity and boundaries: end/drop SSE transport on failed current authority, retaining unread durable replay watermarks; document EOF already follows the retry ladder and onOpen REST catch-up. Do not invent a sheet.closed reason or new protocol. Required regression suppresses the final event during an outage, sends no later event, then proves automatic recovery after authority returns; revoked access must remain silent. Identity also proposes existing WebSocket reconnect via code 1013. Source changes and runtime evidence remain pending; boundary input changes wait until its current gate completes.

- 2026-10-14 21:42 UTC: Added N-64 after N-admin's held-network browser reload reproduced StrictMode cleanup clearing hydrated product reads. Parent verified render activation, unconditional effect-cleanup client.clear(), and same-scope activation early return. Owner assigned actual lifecycle correction plus unchanged-owner and real retirement/cross-account regressions. All 101 issue checkboxes retained, one accepted closure and 100 open. Boundary pushed f1b29881d fixture corrections, merged identity as 83f6288b6 and pushed b2f5395eb document-SSE authority propagation; parent review and corrected full runtime gate remain pending, compiler slot active.

- 2026-10-14 21:41 UTC: Parent source-reviewed UOA Admin correction 57455d4d and integrated the complete reviewed Admin/Auth series through that checkpoint as 22f9634a, pushed to the UOA integration branch. Whitespace check passed. This is source integration, not final acceptance: the latest 31 focused tests do not replace its queued typecheck/build/headless reruns or combined API checks and CI. Earlier 12 browser journeys and broader 334 tests apply to a63665a4. No checkbox closed.

- 2026-10-14 21:41 UTC: Identity checkpoint 4e40ffdf4 and optional-client follow-up 43ea0b05f are being reviewed. Parent inspected selected-team entry/directory, live credential and voice provenance, realtime delivery/replay, presence/status, credential recipient, cookie-import and people/DM changes and relevant focused regressions. Source follow-ups assigned under N-02 for outage catch-up and N-09 for legacy status activation targets/concurrency; full checkpoint remains held. UOA committed profile/directory schemas and authenticated image/BFF contract were relayed to identity, clearly labeled source-only. UOA API advanced to 97dc0461 and reports 49 server-free tests across seven files; real database/HTTP/build checks remain queued. Workflow requested to report current compiler use and release only if idle. N-admin documents that preserved product snapshots still need live directory placement before a full board/sidebar can render; recovery must preserve drafts and avoid false empty data. All 100 issue checkboxes retained, one closed and 99 open.

- 2026-10-14 21:36 UTC: Source-reviewed worker fixture correction 6de6f8098 and protected-access correction e731dc0b9, integrated/pushed as a0abba6de and 531dbc122. The caller now validates original human proof/live role and selected-team MCP reach; positive local Designer group grants remain covered. Boundary latest API gate is 158 passed/eight failed/zero skipped; knowledge 11 and client-voice/admin seven passed. Remaining fixtures/contracts are being corrected and no aggregate pass is claimed. Identity backend checkpoint 4e40ffdf4 is pushed but awaits parent review and API/worker validation. N-02 document SSE connection proof/team propagation was explicitly assigned to boundaries, reusing identity's canonical canAccessOrganizationEvent before the existing page entitlement gate; identity retains user/thread/WS/replay ownership.

- 2026-10-14 21:36 UTC: UOA Admin correction 57455d4d is pushed and its CLI session 82722 exited zero. Parent reviewed the runtime diff and deferred-response tests. Owner reports 31 focused tests plus lint/whitespace passed on Maxis; typecheck/build/headless revalidation is queued, so the previous 12-journey pass is not evidence for this newer checkpoint. U-37 records separately the reproduced late sign-in restoration after explicit clearing. U-18 now has committed scope/session guards and active-reveal positive tests. Tracker has 100 issues, one accepted closure and 99 open.

- 2026-10-14 21:36 UTC: Parent reviewed UOA API purpose credentials, exact-organisation grants/profile provenance, transaction-scoped invalidation ordering and tenant RLS source. Real application-role PostgreSQL/HTTP tests and complete writer coverage remain required. U-01 rollout review found online family migration occurs immediately, while the documented deploy ordering describes compatibility before draining old readers; queued a precise correction request through supported codex queue to the running API task. Require no-traffic/gated old-revision drain or a genuine compatibility phase before any old-reader-incompatible family conversion; no production gate/rotation performed. API remains active in session 92420 and queued for compilation. Heavy owners remain workflow and boundaries; neither release inferred from test failure.

- 2026-10-14 21:35 UTC: Identity schema prerequisite 4a4127cfa reviewed/integrated/pushed as 12cc91c71. Optional selectableTeams on both current-account and signed-in-account DTOs carries team-only metadata; admin notified. Backend project-optional switching remains pending its own checkpoint and runtime proof. Parent Markdown 881 documents and whitespace checks passed. Boundaries reports headless synthetic Trello exchange through the real callback/authenticated completion passed, including cleared fragment, trusted Accounts/tickets fallback, no page errors and inspected Connected screenshot; this is not live-provider verification. API/admin/knowledge gate continues while the released agent-access caller correction remains assigned to boundaries.

- 2026-10-14 21:33 UTC: Boundary final worker subset reports 15 passed, three failed, zero skipped; API execution was cancelled after that failed task. Two failures concern outdated fixtures/assertions. The third exposed the existing agent-access.ts protected-access caller still using three-argument listInstancesVisibleToUser without selected-team/live-role access. Parent confirmed the source and identity explicitly relinquished that exact helper/caller to boundaries; correction must use original UOA proof and live acting-member authority. No aggregate pass or issue closure. UOA API pushed 5a68e51b and reports 43 server-free tests across six files passed using injected database fixtures; real PostgreSQL/HTTP/full compilation remain queued. Outbox lifecycle/deletion, avatar/social profile and credential-epoch writer coverage remains incomplete. N-08 selectableTeams schema/API source is implemented but pushed prerequisite and runtime proof are awaited by admin.

- 2026-10-14 21:30 UTC: Parent completed full required UOA brief.md and deploy.md reads, including the current domain-authored capability, shared-organisation, native refresh, lifecycle and exact-family logout amendments. Source-reviewed Admin/Auth checkpoints through a63665a4 across session recovery, callback completion, registered handoffs, state preservation, native icon retry, PDF preview, credential caches and shared translation packaging. U-18 remains incomplete: section/location reset runs before a delayed mutation response, whose unconditional reveal callback can repopulate the still-mounted domain/billing page. Deferred-response navigation tests and correction assigned to SAME UOA Admin CLI ID; resumed successfully in session 82722, log .codex-restart-schema/uoa-admin-followup.jsonl. No new issue ID or runtime reproduction claimed yet, and no UOA checkpoint integrated. Boundary reports knowledge 11/11 and client voice 7/7 passed with zero skips, including N-61 second-role rollback and N-63 native overlap; worker build passed, but deactivated-member catalogue test failed and the owner is investigating. Aggregate boundary gate is not green. Identity explicitly released its compiler slot; workflow is now confirmed alongside boundaries after Maxis 22.6 GiB free/6% CPU and Fedora 7333 MiB available/load 0.00. N-03/N-29 disk-cache inventory includes mixed directory, agent-owner and card display projections; admin will retire only UOA-owned projections and sanitize known legacy read snapshots, preserving product content/drafts and in-memory authorized hydration. All 99 checkboxes retained; one closed, 98 open.

- 2026-10-14: UOA Admin pushed a63665a4 and explicitly released its compiler; parent confirmed CLI session 56200 exited zero and owner reports audit servers 5291/5292 stopped. Final Maxis results: Prisma/shared/API/Auth/Admin builds and all three typechecks passed; 167 Admin, 162 Auth and five translation API tests passed; 12 desktop/mobile browser journeys and screenshot inspection passed. Broader billing failures were confined to stale fixture exports, tax attestation and credit-note lookup and are corrected. Parent UOA acceptance remains pending required reading and source integration. Fresh Maxis 25.6 GiB free/0% CPU and Fedora 7335 MiB available/load 0.00; explicitly allocated released slot to boundaries for its corrected focused gate and real callback journey, alongside identity. Boundary overlap synchronization follow-up 3a440a3d9 integrated/pushed as 1d4439493. All issue closures unchanged.

- 2026-10-14: Parent reviewed the full ordered owner-union correction 9b0b13fc9, including a regression with distinct private owners on both pages and an assertion that the initial policy lock set is globally sorted. Coherent boundary series integrated and each commit pushed: bacafe9cd -> c34b1448f; 972da2551 -> 64ae1fd31; 1e68298b0 -> 0d1bb8d03; 24df5f2ca -> cd086fe5d; 9cce76bdf -> 6531b388b; 41cd99bc1 -> 9f4e365f6; 9b0b13fc9 -> 1adb645a9. N-61/N-63 and related boundaries remain open pending the corrected runtime gate and actual callback journey. Parent Markdown 880 documents, test discovery 2877 files and whitespace passed on Maxis. UOA Admin inspected all 12 passing journey screenshots; parent sampled mobile code retry, native handoff, icon retry and desktop PDF source screen with readable controls/recovery. Broader Admin suite found four stale billing-mock failures; owner corrected missing exports, with one invoice-history fixture failure still under review. No overall UOA acceptance or build-slot release inferred. UOA API pushed 4f45f15f with profile/outbox and native in-flight failure budgets; runtime checks and remaining U1 writers/RLS boundaries remain open. Parent finished the entire UOA API architecture document; remaining required reading is brief.md and deploy.md (first 16000 characters read).

- 2026-10-14: Boundary checkpoints 24df5f2ca and 9cce76bdf source-reviewed: shared source-policy prelock, post-page-lock ownership revalidation, native unpublished-draft refusal, actual run-channel project provenance and explicit unauthorized catalogue refusal. 41cd99bc1 adds worker catalogue consumers to the existing focused gate. Integration is still held for N-63's global multi-owner/multi-page policy order: acquiring the input agent first and then sorted agents per page does not by itself establish one global order. Owner asked to prove the enforced ownership invariant or gather/revalidate the full lock set before acquisition. No new exploit or passing runtime gate inferred. UOA Admin reports all 12 desktop/mobile browser journeys passed in pinned full Chromium after correcting translation-mock interception and StrictMode outage fixtures; synthetic HTTPS cancellation, session recovery/expiry, icon retry, key cleanup and PDF preview/failure/blocked-popup behavior covered. Screenshot inspection and explicit resource release remain pending; no parent UOA acceptance yet.

- 2026-10-14: N-03 inventory expanded by admin: read-cache-policy's userKeys.all projection accepts user records for persistent browser read snapshots. Non-authoritative storage is still durable, so identity/admin must classify and retire UOA-owned profile/membership payloads and old snapshots while preserving product-data caches. No new identity store is authorized; bounded in-memory reuse remains allowed. N-08 canonical selectable-team DTO/hash is awaited by admin. UOA Admin's pinned browser now launches, but its first two Auth journeys failed and the owner is inspecting traces; no browser pass. Parent also read Docs/deployment.md fully; brief/API architecture/deploy.md remain required.

- 2026-10-14: Added N-63 after the new native/core overlap regression reproduced a policy-advisory/page-row deadlock (10 passed, one failed, zero skipped). Boundary owner correcting shared lock order; its partial core checkpoint remains held. Identity prerequisite f770f35fa was source-reviewed and integrated/pushed as 5769e9a0a: bound missing-live-role refusal, active autonomous channel scope and corrected OAuth caller. Catalogue owner must honor the new organizationAuthorized refusal before building reach; no runtime acceptance inferred. UOA Admin reports Prisma/shared builds, typechecks and API/Auth/Admin builds passed on Maxis; browser execution stopped before journeys because Chromium revision 1208 was missing, and the owner is installing the pinned browser before rerun. Parent completed full reads of UOA techstack, Auth architecture, Admin architecture, Admin template README, roles/ACL and user-settings; remaining required brief/API/deployment reading is still incomplete. Tracker now has 99 issues, one accepted closure and 98 open.

- 2026-10-14: N-08 usability review found team-picker, landing and signed-in account consumers derive team choices from the project tree. Identity/API and admin now coordinate a team-only selectable directory and project-optional team switch, preserving live target-team admission without exposing sibling project IDs/names or persisting another UOA hierarchy. Existing team surfaces remain the home/doorways. N-60 will reuse the existing shared canonical JSON primitive; server request fingerprints remain distinct from frontend content acknowledgements. Both contracts and runtime verification remain pending.

- 2026-10-14 21:14 UTC: Boundary checkpoint `1e68298b0` source-reviewed for sorted page-before-attachment locking, rollback on a late second-role CAS refusal, nullable private-user reach and live catalogue admission. Its injected second-role regression asserts both versions/pointers and staged attachment ownership remain unchanged. Native-writer/provenance follow-up and runtime acceptance remain pending, so integration is held until the coherent prerequisite set is ready. Owner reports 34 dependency build tasks passed before worker compilation stopped at an outdated four-argument OAuth helper call; identity owns that correction. Boundary released heavy compilation and continues cached focused tests. Workflow subsequently released its idle reservation; compiler owners are now UOA Admin and N-identity, each concurrency one/max 5 GiB. Maxis checked 24.8 GiB free/3% CPU; Fedora 7306 MiB available/load 0.00. UOA Admin resumed successfully under its SAME CLI ID in session 56200, Full Access/never, log `.codex-restart-schema/uoa-admin-validation.jsonl`; builds and 12 headless journeys are pending, not passes. Workflow N-16 never-tried-first ordering is drafted; historical requester-proof migration must test both fresh and already-applied predecessor migrations and must not reconstruct overwritten evidence. N-60 content acknowledgement and folder movement remain separately tracked so a move retry cannot append another document version. No issue closure changed.

- 2026-10-14: Identity owner confirmed N-43 metadata/execution distinction and is correcting canonical autonomous reach to require an existing nondeleted run channel, with nondeleted project scope and an explicit nullable user that omits private-user reach. Boundary caller must supply the actual run channel's project, not an ambient agent owner project. Overlapping nullable-user helper edits are being reconciled by commit/interface coordination. Identity also traced Nessie's profile UI as read-only name/email and found no SSO email-save flow; U3 GET current email remains required, while unsupported PATCH email does not remove an existing Nessie edit capability. No local email-save path will be added.
- 2026-10-14: Added N-62 for the existing shared Finder move request missing required position, discovered while preparing N-60 recovery. Parent verified both caller and schema/route. Assigned one API/frontend contract correction that preserves normal movement/reorder and uses the existing move surface for an edited retry destination; actual runtime proof remains pending. Tracker now has 98 issues, one accepted closure and 97 open.

- 2026-10-14: N-admin checkpoint `9c3cd57d5` reviewed across live entitlement/cache retirement, file path/cache guards, shared document editing/history, recoverable save, board/patch/newsletter races, Markdown provenance, popup completion and CSP; integrated/pushed as `55539dad7`. The sole Turbo insertion conflict was resolved by preserving both audit-admin and audit-boundaries tasks alongside workflow checks. Parent inspected settled phone history/protected-project and desktop draft screenshots; existing shared surfaces remain reachable. Parent Maxis Markdown (880 documents), test-discovery (2877 files), navigation (182 routes), and whitespace checks passed. Owner reports focused shared identity gate 22/22 tasks passed (19 cached), but final API/worker build is still queued. No overall release acceptance inferred.
- 2026-10-14: UOA API reports no existing verified email-change route, correcting the earlier U3 assumption. Its profile PATCH refuses email rather than inventing an unverified identity mutation. N-identity assigned the current consumer/required-flow analysis so local mirror edits cannot masquerade as canonical updates. U-35 exact-bearer logout with expiring digest and online checks is drafted, preserving sibling sessions; parent review/runtime acceptance pending. N-60 header/receipt proposal relayed to workflow for exact replay/conflict contract before frontend wiring.

- 2026-10-14: N-43 autonomous catalogue usability contract refined from `agent-tool-catalog.ts` and the D5 design guide: the catalogue deliberately names restricted/inactive tools inside authorized scope so people can understand availability. Execution-only policy filtering would hide those entries. Boundaries instructed to reuse validated run team/channel/project reach with explicit absent-user handling in the shared metadata predicate, retain same-team restricted entries and exclude sibling-team/private-user entries. Invalid selected-team/channel context must not gain organisation/system metadata merely because the no-human run loader returns an authorised-organisation flag. Identity owner asked to verify this metadata/execution distinction; tests remain pending.
- 2026-10-14: Boundary owner confirmed native human core writers are reachable and the core post-write stale return is not a rollback. Added N-61 and authorized a cohesive mapped-page/attachment lock order plus internal rollback result, with second-role conflict and native-writer regressions. This supersedes the earlier unresolved review question; runtime proof remains pending. Tracker now has 97 issues, one accepted closure and 96 open.

- 2026-10-14: N-admin final Maxis typecheck passed 11/11 tasks (10 cached, 39.9 seconds, concurrency one) and final headless rerun passed after fixture corrections. No owned compiler/browser/dev server remains; coherent checkpoint is being pushed. Its slot explicitly returned to boundaries. Latest reported load: Maxis 24.9 GiB free/18% CPU; Fedora 7.3 GiB available/load 0.08. UOA Admin/Auth remains ready for the next slot.
- 2026-10-14: Added N-60 after source-confirming create-response loss/remount duplicate-document recovery; assigned API/knowledge to workflow and draft persistence/UI to admin, following their current checkpoints. Tracker is now 96 issues with one accepted closure. UOA Admin/Auth CLI session 56848 exited successfully after pushing `a826e4da` and `93d5c46d` alongside its earlier checkpoint/integration merge; owner reports 34 Admin, 56 Auth and 5 translation tests passed, with 12 browser journeys discovered but not run. Its builds/browser verification await an explicitly allocated slot and same-ID Full Access CLI resume. UOA API remains running and reports U3 profile/provenance routes drafted; U1 purpose-bound grants and writer-ordered invalidation remain unimplemented dependencies.
- 2026-10-14: Parent reviewed `bacafe9cd` grant-readiness rollback and core attachment-set locking, plus `972da2551` formatting/optional-role caller follow-up. Grant rollback is source-coherent; integration is held while boundaries verifies mixed page/attachment lock order and the existing core update's post-write stale-return behavior against native page writers. These are review questions within N-51/N-15 until caller reachability and transaction invariants are established, not accepted new exploits. No aggregate boundary build/runtime pass claimed.
- 2026-10-14: N-01/N-43 catalogue contract confirmed by identity owner and relayed to boundaries: PA uses `resolveLiveActingMember`; a UOA-bound delegated effective user requires the original UOA identity, current selected-team membership and live role before scope construction. Missing original proof is unavailable/unauthorized, never borrowed local owner authority. Autonomous product agents use selected-team product grants/channel bindings without inventing a human role. Identity is tightening the canonical MCP helper so local membership fallback remains only for unbound organisations; caller corrections and regression proof are still pending.
- 2026-10-14: Late N-admin report: full unit suite 2625/2625 and focused UI 18/18 passed, zero skips; full headless gate re-passed all four sign-in doorways. Settled phone-history capture now has a clear foreground, with Close hit-tested above backdrops. Synthetic-embed evidence limitation retained. Final typecheck, checkpoint and last harness evidence update remain pending. N-31 current recovery covers the mounted editor; lost create response before receiving an ID remains explicitly unverified and assigned for source/idempotency-contract review. N-34 legacy unscoped draft is preserved without guessing a destination.
- 2026-10-14: Boundary build passed 32 dependency tasks then stopped at the known missing direct database dependency/optional-role signature prerequisites before worker/API. Both fixes are already pushed and integrated; owner instructed to incorporate them rather than duplicate corrections. It released the compiler during the prerequisite update/offline install. N-admin now has that slot for the final typecheck; boundary corrected build resumes after its release. No boundary aggregate build pass claimed.
- 2026-10-14: Identity correction `92c02ad52` passed its bounded Maxis MCP build (20/20 tasks, 19 cached, 8.4 seconds), was parent source-reviewed and integrated/pushed as `c2ce9478c`. Undefined roles map to no authority and the missing-team sentinel cannot expand admin scope. Aggregate identity runtime acceptance remains pending. Identity released its compiler; workflow now owns that slot alongside boundaries. N-12/N-17 historical retry follow-up: old retry requests created through organisation-only admission cannot gain authority merely by inheriting the valid starter context. Owner will require exact durable retry-request provenance, matching selected org/team, current authorization of that retry requester and the original execution actor's live entitlement; missing proof stays intact, with positive/sibling-team/revoked-requester regressions required.
- 2026-10-14: Late identity gate stopped at an owned TypeScript signature mismatch: ActorContext roles may be undefined. Owner is correcting undefined to no authority, adding regression coverage and validating a bounded MCP build before releasing its compiler to workflow; no hung command reported. Boundaries' dependency rebuild remains active without reported errors. Its pushed `bacafe9cd` grant/lock-order checkpoint awaits formatting follow-up and parent review. A catalogue agent/effectiveUser call can reach the canonical helper without a supplied human live role; identity owner assigned explicit authority-contract review before accepting any local-role fallback for a UOA-bound delegated human. This remains within N-01/N-43, not a newly proven exploit.
- 2026-10-14: Reconciled individual issue statuses with pushed checkpoints and owner-reported checks; all remain unchecked except accepted upstream U-25. Parent source-reviewed stable content-mutation callbacks, generation retirement regression, shared board sign-in hook and exact popup/origin/state parser without finding a new defect in those inspected paths. N-42 remains the separate app-connection recovery issue owned by boundaries; workflow starvation evidence belongs to N-16, approval delivery isolation to N-14 and shutdown draining to N-41. UOA API is implementing U3, while U1 remains outstanding. Resource snapshot: Maxis 23.3 GiB free, 10% CPU; Fedora 7.2 GiB available, load 0.13. Both allocated compiler owners remain active; no extra compiler started.

- 2026-10-14: Workflow follow-up `b76c92566` pushed and source-reviewed; integration held for one further N-16 correction. The bounded first-ten FIFO scan defers missing-proof rows for 60 seconds, equal to the recovery interval, so ten old unavailable rows can become eligible again every tick and indefinitely hide a valid eleventh legacy row. Owner assigned a progress-preserving correction and a regression advancing actual sweep timings with at least ten unavailable predecessors. The per-effect claim failure isolation and separate expiry timer were source-reviewed; runtime tests remain pending. No record deletion or borrowed authority is permitted.
- 2026-10-14: Identity dependency/role-precedence prerequisite `2f9ed4a77` reviewed and integrated/pushed as `f0c8c551f`; mcp-manage now declares its direct database dependency. Boundary owner notified to incorporate it before final validation. Identity's third focused gate remains in progress after correcting owned import/dependency failures; no aggregate pass claimed. Boundaries regenerated Prisma, applied the workflow migration to its exclusive database and started its corrected worker/API build at concurrency one in the second allocated compiler slot.
- 2026-10-14: Admin owner reports the Maxis headless HTTP/browser gate passed at desktop 1280 and phone 390: preserved forms/drafts/history, remote-image provenance, authenticated Trello success/denial/replay, role-change content retirement, and exactly one N-59 announcement mark-read. A seeded real immutable HTTP-cache case reproduced legacy cross-account reuse; corrected attachment loading performed a fresh authorization check and did not forward Authorization to the signed object-store redirect. Parent inspected history, Trello and announcement screenshots. Announcement evidence proves an authorized synthetic embed renders under the shipped CSP, not real third-party media playback. Phone history appeared dim in the capture; a settled screenshot and active-control hit testing were requested. Full admin units were 2624/2625 passing, zero skipped; the stale source assertion is corrected but rerun and final typecheck are pending. No issue closed before final source review/integration.
- 2026-10-14: Both restarted UOA CLI sessions remain running with their verified access. API checkpoint `a2d95b11` and Admin/Auth checkpoint `e56afa78` are pushed, with parent integration incorporated by their subsequent branch merges. Parent acceptance/integration remains pending. API checklist preserves U1/U3 as unimplemented dependencies and U-35 logout semantics as unresolved; it records a staged credential-context migration after older revisions drain, not an unsafe startup rewrite. Admin owner found a legitimate HTTPS OAuth cancellation handoff while reviewing its new destination guard and is correcting that path before acceptance. No production credential migration or rotation performed.
- 2026-10-14: Boundary self-review added a required N-26 rollback guard: grants must not commit when the post-write presenter remains not-ready; request readiness belongs in the same transaction. Corrected source and focused runtime proof are pending. Workflow is implementing a preserving retry deadline/FIFO scan for N-16 starvation plus independent approval expiry scheduling; its original committed migration stays immutable and the new retry field uses a separate forward migration.
- 2026-10-14: UOA restart completed after both original turns stopped and handed off. Direct CLI resume was rejected by the app's retained session writer locks; supported history forks now run with explicit original worktree cwd, Sol, Full Access and approval policy never. Both write probes passed and dirty changes remained intact. Originals archived. API replacement `01a13c28-70a4-7640-8514-2040fca875d4` (exec 92420) and Admin replacement `01a13c28-9877-71b0-ad10-0c3141fa741c` (exec 56848) are monitored through filtered JSONL under `.codex-restart-schema/`; desktop notLoaded status is not evidence these CLI jobs stopped. Handoff results: API 52 passed/5 failed with seven failing files; Admin/Auth 38 focused cases passed. Heavy checks remain queued. U3/U1 are still unimplemented dependencies.
- 2026-10-14: Boundary followups `ea8749c3d` and `14c18795b` reviewed and integrated/pushed as `3a2d3765f` and `be492fb95`. Both focused test scripts and workflow page lock preserved during conflict resolution. Shared attachment locks, both-ordering race fixture, authenticated Trello protocol and local-origin port tests are present; corrected runtime gates are pending. Parent whitespace, Markdown (879 files) and test-discovery checks passed on Maxis. Browser fixture uses a simulated opener; actual four shared frontend launchers remain the admin owner's required verification.
- 2026-10-14: Added N-59 for unstable shared mutation wrapper callbacks and repeated announcement read requests discovered during the headless CSP journey. Parent source confirms wrapper functions are recreated each render; admin owns stable callbacks with unchanged generation/revocation guards and browser proof. Tracker now has 95 issues, one accepted closure, 94 open. No new completion claimed.
- 2026-10-14: Workflow checkpoint `9e7ecc595` reviewed across admission, captured starter context, durable approval effects, migration/backfill, exact publication locks and shutdown drain; integrated/pushed as `c8c8e4309`. Resolved the API package script conflict by retaining both focused gates. Parent whitespace, Markdown (879 files) and test-discovery checks passed on Maxis. N-16 follow-up found: missing authority at the oldest queued run can starve valid later runs in the same installation because selection still orders by creation time, despite updating retry timestamps. Owner assigned a preserving recovery fix and same-installation regression; approval-sweep failure isolation also requested. Final focused API checks, migration fixture and worker rebuild remain queued. Identity's focused run failed on an owned import and is being corrected; 599 identity migrations passed, but no overall identity gate pass. No issue closed.
- 2026-10-14 20:35 UTC: Reviewed all six task states. UOA jobs still waiting on approval; no restart or replacement writer launched. Nessie live-role MCP prerequisite integrated/pushed as `63749fc39`; source review and whitespace checks passed, Markdown lint passed for 878 documents on Maxis. Focused tests/worker rebuild remain with identity's active compiler slot; integration dependencies are not installed. Queue is identity, boundaries, then workflow's final rebuild/gate. Workflow reports 45/46 API database cases with zero skips and the remaining fixture corrected, not rerun yet. Admin reports desktop journeys passed, phone/security completion still pending. Trello intermediate/ack schemas coordinated with authenticated opener completion; no unauthenticated credential write authorized. No new issue closure.
- 2026-10-14: User requested UOA jobs restarted in their assigned folders with Full Access. Stop/handoff messages sent; both still report waitingOnApproval, so no duplicate writer was launched. Their dirty worktrees and histories are preserved. CLI resume supports explicit cwd/permissions, but the shared app-server control socket is unavailable and exposed desktop tools offer no interrupt. Restart awaits stopping those two stalled turns. Nessie implementation continues. Temporary generated protocol schemas remain untracked at `.codex-restart-schema/` because cleanup was rejected by automatic policy review; they are not product changes.
- 2026-10-14: Paused twelve Astra reviews and audit heartbeat. Collected initial, expanded and pause reports.
- 2026-10-14: Created two integration worktrees and six scoped Sol implementation worktrees from the pinned current main revisions. No source fixes accepted yet.
- 2026-10-14: Re-read all twelve review histories after the user's late-findings request. Confirmed the additional MCP instance/credential team bypass and preserved attachment, cookie-import and card-credential hypotheses. All review tasks now stopped/idle or unloaded.
- 2026-10-14: Created this 92-item checkbox register and assigned each item. Usability acceptance is required per issue; initial renderer/voice/preview decisions reviewed as above.
- 2026-10-14: N-03 dependency raised: canonical exact-subject/profile and background-standing UOA contracts may be missing. U-api must confirm existing contracts before N-identity can safely retire durable mirrors. No compatibility mirror is authorized.
- 2026-10-14: Tracker and evidence committed/pushed in Nessie as `766fdacf9`; UOA pointer committed/pushed as `2584b10c`. Markdown structure, JSON parsing and 92 initial unique issue IDs checked on Maxis. No fix checkbox closed.
- 2026-10-14: Integration owner confirmed N-47 replay-operation mismatch and N-51 protected attachment reparenting from source; implementation/regression work underway. Added N-57 for dashboard credential-placement hypothesis. Workflow owner also confirmed N-41 sweep drain gap. Heavy validation currently reserved to boundaries at concurrency one; other agents prepare changes/tests.
- 2026-10-14: Further implementation reports confirmed N-40 voice authority, N-43 catalogue metadata scope, N-46 incomplete streams and N-54 split-origin callback completion. N-55 helper constraints reviewed; N-56 may be disproved by existing guards, tests pending. N-54 requires exact trusted origin, popup identity and completion schema, never wildcard messaging. No fix closure accepted.
- 2026-10-14: Both UOA implementation tasks currently report waiting-on-approval status. Requested exact blocked actions/reasons without bypassing approval; underlying cause not yet confirmed. Nessie identity migration still depends on UOA contract discovery.
- 2026-10-14: N-54 API/frontend message contract coordinated, including state correlation and public callback composition. Narrow extraction of the existing `resolveAdminOrigin` helper approved with its original export retained for callers. N-57 classified as a blocked legitimate credential write; do not inflate it into a proven cross-team exploit.
- 2026-10-14: U-api confirmed an execution blocker: its assigned repository Git metadata is outside its projectless sandbox's allowed Documents roots. One scoped repository-access approval is pending; no writes attempted there. User informed of the exact pending request; permitted source reads continue. U-admin's matching status is awaiting confirmation. This is not missing implementation authorization and must not be bypassed.
- 2026-10-14: U-admin reports scoped sandbox access is now available and implementation is proceeding; U-api approval remains pending. Boundaries prerequisite closure and changed worker build passed on Maxis (35 tasks, 33 cached, 44 seconds); isolated database migrated in Fedora service. Owned API build is next/current at concurrency one, then workflow compiler slot. No item is closed from prerequisite builds alone. N-54 complete start/message contract confirmed by API owner and relayed to admin owner.
- 2026-10-14: U-api reports sandbox approval resolved and branch clean; both UOA owners can proceed. Existing exact-subject domain endpoint requires current domain role and does not by itself satisfy historical/background profile authority. Located the explicit prior [staged authority plan](2026-09-10-uoa-authority-next-slices.md), U1/U3, and [unification design](2026-09-02-uoa-as-a-service-unification.md); supplied exact grant/privacy/neutral-display requirements to both owners. N-03 remains an implementation dependency, not permission to keep adding mirrors.
- 2026-10-14: Boundaries API build exposed one unresolved dependency on the identity owner's new `canStartOAuthForInstance` signature; API build is not a pass. Asked for a coherent pushed MCP prerequisite before dependent integration. Boundaries released compiler slot to workflows. Workflow exclusive database creation confirmed; initial tunnel success report was corrected by its owner after a busy port, so no workflow connection/test pass is recorded until verified.
- 2026-10-14: First MCP prerequisites source-reviewed and integrated, with each parent commit immediately pushed (`a5bc9ddaf`, `da6a98c69`). Boundaries instructed to merge the integration branch safely for the fifth OAuth team argument, scoped secret placement and lower-layer catalogue predicate; no duplicate helper implementation. N-11 remains partially implemented, not closed.
- 2026-10-14: Workflow owner reports all 599 migrations applied to exclusive `nessie_audit_workflow_20261014`, a verified private loopback tunnel, and prerequisite knowledge/team-admin builds passed on Maxis; worker prerequisite compilation and focused recovery tests are still in progress. Boundaries reports focused cached Turbo API/admin unit checks running at concurrency one against its isolated migrated database. No runtime pass is inferred from test startup.
- 2026-10-14: U3 contract coordinated between API/identity owners: self GET/PATCH through active domain pairing and live actor assertion/epoch checks, narrow mutable name/pronouns and existing verified email-change flow; self GET requires own current email/name/avatar/pronouns. Historical display requires current exact-org actor authority and subject-read authorization, omits email, and returns UOA-owned neutral removed/deleted author labels. U1 purpose-bound background grants remain required before N-03 noninteractive consumers and migration can be completed.
- 2026-10-14: User reiterated full access after repeated approval prompts. All six owners told not to ask duplicate conversational permission and to identify actual enforced blockers. Four Nessie owners report unrestricted execution and no approval pending. Both UOA owners report projectless workspace restrictions outside Documents roots; individual scoped commands were approved, but task permission mode remains restricted. Earlier entries saying access was resolved described those command approvals, not an unrestricted task. Parent cannot change another task's effective permission mode through available tools; no enforcement bypass attempted. Old Astra heartbeat verified PAUSED; implementation heartbeat remains ACTIVE.
- 2026-10-14 20:22 UTC: Upstream UOA PR #114 merged during this run, fixing the actual U-25 DNS failure classification. Source diff and successful CI reviewed; main merged into UOA integration and pushed as `40ce1133`. Accepted U-25 as fixed upstream. Both UOA owners told to incorporate integration safely after checkpointing and avoid duplicating the DNS fix.
- 2026-10-14 20:22 UTC: Workflow prerequisite closure passed; first focused gate exposed a new publication fixture missing its required project. Boundaries first focused run exposed dashboard placement, callback serialization, signed webhook/rate-limit and stream-completion regressions. No overall test pass recorded; owners are correcting failures. Parent sampled callback and stream source, requested terminal-marker/all-arguments-before-completion fixes, and verified `/settings/accounts` is a registered navigation doorway; tickets-tab browser evidence remains pending.
- 2026-10-14 20:22 UTC: Resource snapshot: Maxis 22.6 GiB free; Fedora 5.9 GiB available, load about 2.9. Admin queued next for bounded prerequisites, focused render-free tests and HTTP-backed headless browser verification; identity follows. Four Nessie owners confirm no pending permission requests. UOA owners continue within actual tool permissions; their projectless sandbox mismatch is not resolved by implementation authorization alone.
- 2026-10-14: Workflow owner reports corrected knowledge gate 11/11, team-admin 8/8 and worker 19/19 passed with zero skips on Maxis/exclusive database. API gate initially skipped 37 database cases because the new Turbo task lacked its environment/cache configuration; it is explicitly unverified pending the corrected rerun. API prerequisite compilation remains active; admin starts after release. Automatic historical retry recovery is restricted to original durable authority and zero materialized steps; parent requested consumer/idempotency evidence before acceptance.
- 2026-10-14: Boundaries checkpoint `7a74cd57a` source-reviewed across webhook/origin/logging, ZIP, Ledger/outbox, stream, grants, attachments and credential-placement changes; integrated/pushed as `c6d75b467`. Agent reports initial API 93/102 passed with nine failures, admin unit task passed with zero skips; corrections are implemented but rerun pending. Markdown lint passes for 878 tracked documents. Two EOF-whitespace warnings are assigned back to the owner. No boundary issue closed.
- 2026-10-14: Parent reproduced local public-origin port omission and added N-58. Review also found live MCP roles overwritten only after scope IDs were derived from local membership; owners are adding known live-role arguments before scope construction. N-51 version-ownership pre-read/claim atomicity requires a demonstrated writer invariant or concurrent-claim correction. These follow-ups are required before acceptance.
- 2026-10-14: Workflow API build passed 36/36 tasks (31 cached), including rebuilt worker. Owner released heavy slot to N-admin. An accidental `--force` focused run would have recompiled dependencies; owner interrupted only that verification command and is checking its children before normal uncached-test/cached-prerequisite rerun. No durable product work was cancelled.
- 2026-10-14: Existing `resolveLiveEntitlementDecision` background contract supplied by identity owner to workflow owner: use captured original UOA subject, current selected-team admission and current roles, distinguish unavailable from denial, and never opt into stored-identity fallback. Missing historical proof remains a required standing-grant dependency. Self-profile/background UOA migration and browser verification remain open.
- 2026-10-14: N-admin reports Maxis Prisma generation, 80/80 focused unit cases, 11/11 Turbo typecheck tasks (10 cached) and 17/17 Markdown UI cases passed with zero test skips. It released the compiler to N-identity and is running the headless controlled HTTP fixture on its assigned 5584/5585 pair, without database/live providers. Browser result and pushed scoped commit remain pending. N-51 shared attachment ownership changes are being coordinated with the workflow-owned page-row lock to preserve copy/restore and deletion access semantics.
- 2026-10-14: N-51 shared attachment transaction claim/locking and required knowledge version/copy/restore callers assigned to boundaries, preserving workflow's page-row-lock change. Existing `knowledgePageId` has drawer/access/transfer meaning and must not become an untested ownership shortcut. Stable lock order, historical versions and legitimate copies/restores need regression evidence. N-54 Trello fragment completion may still depend on unavailable cookie auth at the API origin; server/frontend owners are checking actual admission and a strictly authenticated opener handoff before closure.
- 2026-10-14: Identity owner source-confirmed N-48 clone omission of `voiceName` beside retained speaking style and N-52 selected-team omission in import creation/read/delete and daemon offer rechecks. Scoped fixes authorized; clone retains curated voice configuration without transferring personal consent, imports preserve legitimate pending work and recovery. Tests and integration remain pending. Implementation heartbeat updated for 94 issues and current dependencies; Astra heartbeat remains PAUSED.
