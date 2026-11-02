# Menu loading: Channels, Clients, Projects and Documents

Status: implementation authorized on 2026-10-16 after the diagnostic report
and plan review. The human requested a file with checkboxes, parallel workers,
orchestrator review of every worker PR, and screenshots proving the flows.

This file is the completion ledger. Check an implementation or verification
box only when its linked evidence exists. A reported pass is not an independently
reviewed pass. Keep failures and unverified criteria open.

## Outcome and scope

A person reloading Nessie with several people or agents expanded sees the
previously loaded conversation names as soon as the authenticated app can
restore eligible reads. A cold branch shows loading immediately. Fresh results
replace existing rows without losing expansion, scroll position or selection.

The owning surfaces and doorways are the existing Channels menu and conversation
links, Clients menu/Inbox/Contacts, Projects directory and board links, and the
shared Documents Finder used by Documents and Project Docs. Reuse those surfaces,
their query facades, shared menu states and navigation framework.

This run removes unnecessary work and repairs reload continuity. It does not
add another cache engine or change the intended product capabilities. UOA is
the sole durable identity, profile, organisation, team and membership authority.

The broader [interface performance plan](2026-10-16-interface-performance.md)
is a separate planned run. Its PERF-04/06 overlap listing and snapshot concerns:
that run must adopt the integrated changes here before dispatching those areas.
Startup assets, Threads inbox, general board SQL, realtime deltas and selector
pagination remain with that broader plan. Do not dispatch two owners to the
same files. Its requested model overrides are not assignments for this run.

Adjacent PERF-09 work remains outside this PR: a Saved Replies selector needs
team-owned spaces, while the current spaces endpoint returns readable spaces
inside the selected team, including project/agent spaces. No public filter
currently means exact `space.teamId` ownership. The sibling follow-up must start
after accepted MENU-C and, if implementing `teamOwnedOnly`, derive the team from
the admitted viewer and apply exact ownership before both paging and counting.
It must cover mixed ownership, sibling/no-team boundaries, cursors/counts and
the 200-row limit. This menu run does not claim that selector is complete or
that draining readable pages then filtering them provides correct paging.
The sibling PERF-04 follow-up also owns deeper EXPLAIN/index investigation,
caption-body byte accounting and moving the bounded dashboard recent-pages
consumer to a separately reviewed metadata contract. MENU-C measures its own
selective caption reads, but leaves that dashboard's full-history authority
path unchanged. These adjacent investigations are not completed by this PR.

## Starting evidence

Source audit: `54cc76b27d24f6646d4ee2bfd28772564bfbe940`.
Integration base advanced to `95fa0a3860ed4042a13acb3bb8db8541eb920fee`;
the intervening changes added the broader plan only.

| Area | Observed evidence | Limit of the evidence |
| --- | --- | --- |
| Channels | 119 recent successful list GETs: median 1,064ms, p95 1,723ms. A previous sample included a 9,676ms request. Profiled paths repeated UOA reads and built unused sidebar fields. | The slow request alone does not identify its cause. |
| Channels reload | A headless baseline restored six conversation titles while all list responses were held. The branch reports ready while its first read is pending. | The user's particular cache miss is not reproduced yet. |
| Projects | The real paginated directory key/envelope was rejected by the snapshot projector; the obsolete bare-array key was accepted. Project/board GET medians were approximately 454/514ms. | The sampled timings were not directory timings. |
| Clients | Inbox list waits for CRM contacts and stage names; names use a reader that also counts stages. Two observed list requests took approximately 1.7–1.9 seconds. | Two requests are not a reliable latency baseline. |
| Documents | Root reads check/provision project folders and repair missing agent documents. Tree reads fetch versions before stripping the latest body. | Production latency has not been measured. |

- [x] Trace all four loading paths and distinguish required dependencies.
- [x] Confirm the Projects cache key and response-shape mismatch by execution.
- [x] Confirm baseline Channels snapshot restoration with held responses.
- [x] Explain the UOA ownership boundary and existing profile-mirror debt.
- [ ] Reproduce or account for the user's specific empty-on-reload session.
- [ ] Capture repeatable, same-host before/after measurements per changed area.

## Orchestration and ownership

The lead owns planning, dispatch, contract decisions, reviews, integration and
final verification. Workers own substantial implementation tranches, focused
tests, self-review, documentation and screenshot evidence. The lead does not
delegate small edits as separate tasks. At most three workers run beside it.

Every worker gets an exclusive branch/worktree from the current integrated base.
The integration worktree is
`C:\Users\ondre\Projects\Nessie\.worktrees\channel-history-load`, branch
`codex/channel-history-load`. The primary checkout remains on main.

Following the user's Sol-only orchestration direction, the integration worker
owns `.worktrees/menu-integration-sol`, branch `codex/menu-integration-sol`,
created from `def2ae6b07c1dfa9ea47ec7d4c5bb60c03da614e`. Root only coordinates
acceptance and final delivery. Final integrated verification uses this worker's
tree; its proposed fixed ports are 5944/5945, pending availability and lane grant.

| ID | Ownership | Directory under `.worktrees/` | Branch | API/admin ports | Predecessors |
| --- | --- | --- | --- | --- | --- |
| MENU-A | Request-scoped UOA proof and Channels sidebar summary/loading | `menu-a-channels` | `codex/menu-a-channels` | 5864/5865 | Plan saved and pushed |
| MENU-B | Clients stage definitions, independent enrichment and visible loading | `menu-b-clients` | `codex/menu-b-clients` | 5884/5885 | Plan saved and pushed |
| MENU-C | Documents root provisioning and safe listing projections | `menu-c-documents` | `codex/menu-c-documents` | 5904/5905 | Plan saved and pushed |
| MENU-D | Projects paged snapshot and UOA-safe saved-read contract | `menu-d-projects` | `codex/menu-d-projects` | 5924/5925 | MENU-A integrated; one worker slot free |

The directory prefix is `C:\Users\ondre\Projects\Nessie\` on each Windows host.
Dispatch includes exact base SHA, host, worktree, ports and ownership. Check name
and port availability before allocating; update this registry for substitutions.
Workers may not edit this ledger or another worktree. Shared changes require
coordination. MENU-A may propose snapshot wiring but MENU-D owns the final
`read-cache-policy.ts` / `read-query-cache.ts` contract. Workers own distinct
schema modules; coordinate shared exports, package scripts, Turbo and focused
gate wiring through the lead before editing.

User-requested PR reviews are an explicit exception to the default prohibition
on worker PRs: each worker opens a draft review PR into `codex/channel-history-load`,
never main. Push every commit immediately. The lead reviews each diff and its
exact tested SHA, verifies the evidence, requests corrections, then integrates
the accepted branch. No worker merges its own PR. After all accepted work is
integrated, the lead opens one final implementation PR into main, waits for the
required green checks and merges according to the repository workflow.

Check Maxis host and Fedora load before reserving heavy work. Portable builds
and tests run there by default, with bounded concurrency; no remote heavy work
is sent to Minis. Local headless UI fixtures can run in the agent's assigned
local session. Use ChatterBox when available; if unavailable, report that and
coordinate through collaboration messages. Never use source files as mailboxes.
Reuse existing services only when their revision and scope match the check.
Keep fixed ports, verify started services, and do not stop another owner's job.

## MENU-A — UOA request proof and Channels

- [x] Establish one fresh UOA entitlement result per admitted read request and reuse
  it only for its exact actor, organisation and selected team.
- [x] Preserve revocation, source/disclosure checks, service/agent distinctions
  and denial behaviour; add no durable or long-lived permission mirror.
- [x] Add a typed sidebar summary projection sharing existing selection,
  authorisation, ordering and cursor logic with the full conversation reader.
- [x] Exclude preview, run-progress and terminal-outcome work unused by the menu.
- [x] Give summary and detail records explicit schemas/query identities.
- [x] Preserve recency, unread indicators, ticket/document grouping and More.
- [x] Use shared pending/error/empty states; show empty only after success.
- [x] Retain rows, expansion, selection and scroll during background refresh.
- [x] Investigate snapshot eligibility, eviction, flush timing and hydration
  and hand snapshot changes to MENU-D; its exact-key/envelope/round-trip and
  no-revival proof is linked below. The original session-specific miss remains
  unreproduced and is separately unchecked in the baseline criteria.
- [x] Profile larger histories; optimise the broad candidate scan only if
  measured query work warrants it, with deterministic cursor behaviour.
- [x] Add focused real-boundary tests and headless reload/navigation cases.
- [x] Update affected navigation/auth/loading documentation.
- [x] Produce review PR, screenshot manifest and before/after request evidence.
- [x] Lead independently reviews and integrates the tested SHA.

Expected improvement is removal of repeated 260–400ms UOA round trips in the
profiled path plus unused enrichment. This is a hypothesis to measure, not a
claimed result. Cache restoration and cold-read speed are separate criteria.

## MENU-B — Clients

- [ ] Baseline menu, Inbox and Contacts cold/warm reads and CRM call counts.
- [x] Separate CRM stage definitions from stage counts through the existing
  provider boundary, preserving stage style and caller-specific visibility.
- [x] Use definitions for labels without invoking counted lifecycle summaries.
- [x] Start independent CRM and database enrichment together; retain genuine
  message/delivery and selected-stage-filter dependencies.
- [x] Keep navigation and usable list rows independent of supplementary counts
  where the contract permits; represent unavailable enrichment accurately.
- [x] Preserve existing collapsed-section gating; avoid hidden expensive reads.
- [x] Preserve list identity through refresh and distinguish empty/loading/error.
- [x] Retain viewer-scoped bounded memory caching and request coalescing.
- [x] Persist no mail, linked account or CRM/profile copy to the read snapshot.
- [x] Preserve filters, paging, unread, assignment, preview and message opening.
- [x] Run focused provider/API tests and headless menu/Inbox/Contacts journeys.
- [x] Update provider/Clients documentation and produce review PR with screenshots.
- [x] Lead independently reviews and integrates the tested SHA.

## MENU-C — Documents and Project Docs

- [ ] Baseline root/tree/Latest reads with existing and missing folders, small
  and large document sets, and multiple page revisions.
- [x] Batch-load existing project folders; provision only missing folders through
  the existing idempotent locked creation path.
- [x] Preserve first-use My Documents and reachable project-folder guarantees.
- [x] Make completed legacy repair a single canonical, id-only no-op query on
  normal root reads; preserve the existing synchronous, idempotent retry for
  genuinely incomplete documents, with selected-team and private-agent gates.
- [x] Introduce an explicit metadata-only listing projection shared by tree and
  Latest consumers, with batched disclosure metadata rather than full-version
  hydration. Ordinary entitled rows require no version bodies.
- [x] Preserve safe published captions, legacy integrity requirements and
  private-derived disclosure rules; do not expose hidden draft metadata.
- [x] Preserve folders, order, shares, children and detail/body opening.
- [x] Keep Documents and Project Docs on the same Finder/provider implementation.
- [x] Retain only the destination's own data during loading; prevent prior-space
  placeholder content appearing under a different space.
- [x] Measure large spaces before adding bounded folder-level reads; preserve
  reachability and continuations if pagination is needed.
- [x] Keep bodies out of saved reads; coordinate any proposed metadata snapshot
  with MENU-D before implementation.
- [x] Run focused knowledge/API disclosure and provisioning tests plus headless
  Finder, document-opening and Project Docs journeys.
- [x] Update knowledge/provider docs and produce review PR with screenshots.
- [x] Lead independently reviews and integrates the tested SHA.

No fire-and-forget repair, hand-editing of stuck jobs or silent truncation may
substitute for a durable recovery path. If a migration prerequisite is too broad,
retain that required criterion open and report the measured remaining cost.
The reviewed repair decision retains synchronous recovery for incomplete rows
instead of adding a queue or migration. Completed rows avoid hydrating the full
agent catalog and its profiles, messages, tool calls and runs. This does not
claim that first-use repair work has been moved off the request path.

Reviewed caption constraint: existing storage has no persisted safe published
caption. Restricted rows whose title must come from released content may batch
read the exact published body to derive the existing caption, then omit that body
from the summary response. Measure and disclose those selective reads separately;
do not claim universal zero-body database work or invent substitute titles.

## MENU-D — Projects and saved-read safety

- [x] Reproduce the actual paginated Projects directory cache miss in a durable
  regression using the screen's real key factory and response envelope.
- [x] Match parameters, cursor, direction and page size correctly.
- [x] Restore only eligible product metadata; resolve embedded people from live
  UOA-backed reads or bounded memory, with explicit shared response schemas.
- [x] Audit new/affected snapshot projections recursively for UOA-owned profiles,
  hierarchy, membership and permission copies, including the scope key itself.
- [x] Version/invalidate incompatible snapshots; provide no legacy restoration
  path that reintroduces prohibited values.
- [x] Preserve fresh /me validation, selected-team generations, late-write fences,
  mutation fencing, age/size limits, denial clearing and transient-error recovery.
- [x] Clear refused canonical and derived display families synchronously,
  including disk snapshots while a mutation is pending; an immediate reload
  must not restore data whose refusal is already known.
- [x] A refusal names a family no wider than what was refused (2026-10-21).
  One agent's own reads (`['agents', <id>, 'status' | 'activity' | …]`)
  retire that agent's subtree only; the list, `scope=all` and the menu
  projections keep what they hold and are re-read on their own schedule. A
  refused `/status` prewarm on one row used to retire every `['agents', …]`
  query, which is what a tester saw as "agents disappear right after
  loading" — the server now also answers 503 rather than 404 when its
  authorization lookup is unavailable (PR #1416), and 503 retires nothing.
- [x] Write no snapshot for 1,000 unrelated query events or unchanged eligible
  projections; preserve bounded renewal after the prior receipt ages.
- [x] Test all Channels summary keys against the saved-read contract and verify
  restoration before held network reads finish.
- [ ] Inspect board/default-board prewarming and start independent reads together
  where measurable, preserving sprint/board entitlement dependencies.
- [x] Keep project/board paging, links and destination-specific placeholders sound.
- [x] Preserve saved board cards through an explicit product-only display
  record: title/id navigation may restore, while body, arbitrary fields, external
  payloads, people and permission fields remain live. Drag/edit require live facts;
  filters must handle unknown metadata without inventing assignments or grants.
- [x] Add a narrow metadata snapshot only where the reviewed disclosure contract
  permits; do not broaden persistence merely to make a reload look faster.
- [x] Run saved-read lifecycle tests and headless directory/board/team-switch flows.
- [x] Update the canonical saved-read documentation and broader plan overlap notes.
- [x] Produce reviewed source, snapshot-version evidence and screenshots; no worker PR under the current workflow.
- [x] Lead independently reviews and integrates the tested SHA.

Scoped completion evidence: MENU-D manifest and independent Sol final review linked below. Fresh /me behavior and saved-read fences are verified within the existing authority contract; the historical local-flag authority gap is addressed by the verified strict repair below. Independent prewarming timing remains unproven. Final integrated verification and release remain separate open gates.

The existing server profile-mirror migration is tracked in
[UOA identity authority debt](2026-10-13-uoa-identity-authority-debt.md).
It needs API-backed batch profile reads, consumer migration and immutable removal
of mirrored SSO fields. This performance run must not extend that debt or claim
the repository-wide migration completed without doing and verifying it.

## Required evidence for every worker PR

Store shareable screenshots under
`docs/evidence/2026-10-16-menu-loading/<ticket>/` and commit them with a concise
manifest. Keep screenshots free of credentials and private production content.
Use deterministic local fixtures. Raw traces may stay in ignored task output,
but copy needed durable evidence out before removing the worktree.

Each handoff names its branch, PR, tested code SHA, scenario/route, viewport,
fixture/live boundary, commands, pass/fail results, omissions and image paths.
Capture loading with reads held, restored content before responses, settled
content after refresh, and the affected interaction leading into detail. Cover
desktop and phone using the existing layout sizes. Include error/retry evidence
where the behaviour changes. Backend-only changes still need the owning UI
journey and network evidence; a screenshot is not a latency measurement.

The lead requirements below were completed through independent Sol review and
implementation verification under the user's Sol-only delegation direction. Each
checked criterion is linked to its evidence; this does not replace the remaining
CI, production-measurement or cleanup gates.

- [x] Review every worker diff for security, architecture, scope and copy.
- [x] Check every UI string's translations and required translation lint.
- [x] View each submitted screenshot, check its fixture/route and tested SHA,
  and inspect the functional assertions behind it.
- [x] Re-run the key journey against the integrated tree rather than accepting
  screenshots from an isolated branch as integration proof.
- [x] Check permissions, source disclosure and SQL/CRM request counts with tests;
  screenshots alone cannot establish these properties.
- [x] Verify every worker PR correction before accepting its final revision.
- [x] Preserve every requirement and commit during integration.

Source/copy/architecture and correction dispositions are recorded in the
[independent review](../evidence/2026-10-16-menu-loading/independent-sol-final-review.md)
and [visual dispositions](../evidence/2026-10-16-menu-loading/lead-visual-review.md).
The [integrated proof](../evidence/2026-10-16-menu-loading/INTEGRATED-FINAL/README.md),
[strict recovery proof](../evidence/2026-10-16-menu-loading/SELECTED-TEAM/README.md)
and [current-main proof](../evidence/2026-10-16-menu-loading/MAIN-MERGE/README.md)
link tested sources, assertions, raw logs, all accepted image inventories and hashes.
They cover permission/source/count tests, seven-locale lint, integrated journeys,
all corrected revisions and retained source history. The current-main proof
supersedes only the changed People/async-token seams; unrelated prior proof
retains its original scope.

## Final acceptance and delivery

Run package tests through Turbo with DATABASE_URL exported and the selected
focused gates from [focused verification](../testing/focused-gates.md).
Add any missing narrow gate there. Browser/UI checks remain local and headless;
they do not enter CI. Verify only changed components and their dependencies.

- [ ] Fresh session, warm navigation and reload are measured separately with
  one and five expanded branches and small/large histories.
- [x] Cached eligible names appear before held list responses; fresh results
  replace them without blanking, scroll jumps or expansion loss.
- [x] Cold reads show loading immediately; successful empty, unavailable and
  retry states remain distinct.
- [x] Summary responses omit unused enrichment and avoid repeated same-request
  UOA authority reads; record before/after timings and sample sizes honestly.
- [x] Clients stage labels do not invoke stage counting; slow CRM counts do not
  block unrelated menu actions or silently change selected-stage filtering.
- [x] Project directory snapshots match actual paging keys and persist only
  eligible product data; legacy forbidden sentinel values do not survive upgrade.
- [x] Document listings preserve all entitled pages, safe published captions,
  shares, ordering and detail opening without full-version/history hydration;
  selective released-body caption reads are counted and never serialized.
- [x] Another account/team, revoked grants, 401/403/404 and late responses cannot
  restore or retain forbidden data; transient failures preserve permitted reads.
  Linked proof: D denial/rollback/account isolation in INTEGRATED-FINAL; exact
  startup/resume/held-renewal and eight late B HTTP 200 receipts in SELECTED-TEAM;
  Clients metadata denial and retained transient reads in MENU-B/people-integration.
  These are deterministic fixture/unit/real-DB boundaries, not a claim that the
  original session-specific reload miss was reproduced.
- [x] Existing create/open/more/filter/back/retry flows in the four affected
  surfaces pass integrated regression checks at desktop and phone sizes.
- [x] Required focused lint/typechecks/tests and translated UI checks pass.
- [x] All worker review PRs are reviewed and integrated; none targets main.
- [ ] The final PR links this checklist, evidence and measured results, and
  states any unverified limitation. Required CI checks are green before merge.
- [ ] Pull main after merge, remove only this run's completed worktrees and
  safely delete merged branches. Retain and report anything still required.

## Execution ledger

| Ticket | Review PR / tested SHA | Worker evidence | Lead review | Integrated SHA |
| --- | --- | --- | --- | --- |
| MENU-A | [#1369](https://github.com/UnlikeOtherAI/Nessie/pull/1369) / `6b075df4f` | [Manifest](../evidence/2026-10-16-menu-loading/MENU-A/README.md); product `aa471a2a9`, harness `284503bd0` | Code, all 14 screenshots/assertions and prior Opus review completed. Initial A+B integrated headless rerun passed at `def2ae6b0`; [preserved proof](../evidence/2026-10-16-menu-loading/INTEGRATED-A-INITIAL/manifest.json). Final C/D combined rerun passed at product `03c580731`; see INTEGRATED-FINAL | `1c348375f` |
| MENU-B | [#1371](https://github.com/UnlikeOtherAI/Nessie/pull/1371) / `fab9735be`; correction [#1372](https://github.com/UnlikeOtherAI/Nessie/pull/1372) / `e383f84b83a2bf93b28133fad6dacaec3c9abc4e` | [Manifest](../evidence/2026-10-16-menu-loading/MENU-B/README.md); correction product `a027297f4`, focused `97cb5305c`, browser `2a60ee33a` | Independent Sol review opened all 34 final frames, verified every manifest hash, and reviewed source/assertions. Root accepted correction; [dispositions](../evidence/2026-10-16-menu-loading/lead-visual-review.md). Integrated rerun passed at product `03c580731`; see INTEGRATED-FINAL | Baseline `1de49ddc6`; correction `4787c020ccbb4fdd04f6069227dfd0184b7f7f13` |
| MENU-C | [#1374](https://github.com/UnlikeOtherAI/Nessie/pull/1374) / evidence `02b7769af14eba42d9c15629334e31f13f043996`; status product `8b685bd7e`, harness `299bd47da` | [Manifest](../evidence/2026-10-16-menu-loading/MENU-C/MANIFEST.md); 54 accepted PNGs, per-check source SHAs | Source/assertions and all final frames reviewed; 54 hashes verified. False-zero footer correction verified. Final-source types and combined rerun passed at product `03c580731`; see INTEGRATED-FINAL | `5724eb53ab28abd233bc909625070712712f0c4a` |
| MENU-D | Evidence `f2a427f044b9d1d455b4325ecb92addf86ffda7c`; production `01c1b6c0f`; unit/UI `2048fe6aa` | [Manifest](../evidence/2026-10-16-menu-loading/MENU-D/manifest.json); 42 current PNGs at review `5300a76e3` / cold `975c5215c`, supporting board proof separate | All 217 artifact hashes/bytes match; current images and assertions reviewed. Independent [Sol report](../evidence/2026-10-16-menu-loading/independent-sol-final-review.md) accepts integration only. Combined checks and rendered review passed at product `03c580731`; see INTEGRATED-FINAL | `0aa6aa545`; review `03c580731` |

MENU-A/B/C dispatched from `9696a7830910b372d79786cd8d9fd00cc6d65f45`.
The user requested notice to the other process; the lead notified
"Nessie general optimisations" of ownership and PERF-04/06 overlap on 2026-10-16.
ChatterBox is unavailable in this session; direct thread notice was authorized.

MENU-A passed 81 focused tests with zero skips, API/admin typechecks, scoped
ESLint and seven-locale translation lint. Maxis ran portable checks; Minis ran
headless desktop/phone flows. The five paired 990-thread samples over the DB
tunnel were noisy and did not demonstrate a latency improvement (rich median
338ms, summary 462ms). The established reductions are one canonical UOA read
per opted-in request and two aggregate reads instead of five rich content reads.
The candidate scan remains unchanged. MENU-D starts from integrated `1c348375f`.

MENU-B passed 66 focused tests with zero skips, API/admin typechecks, scoped
ESLint and seven-locale translation lint. Direct local Minis sessions ran these
checks because the remote worker was not ready. Both loading viewports and four
existing HubSpot/DeepCRM editor journeys passed. Actual adapters with synthetic
ten-stage transport used one call per label read instead of eleven; these are
removed-work measurements, not production timings. The first integrated MENU-A
browser attempt failed at its initial HTML fetch with ECONNRESET before any
application assertion. The rerun passed at `def2ae6b0`, at 1280/390 widths with
30 summary requests each and all assertions, after verifying its own Vite
server on 5845 served `@vite/client`. Its 14 screenshots, results and log were
copied unchanged into tracked `INTEGRATED-A-INITIAL` evidence with file hashes.
This proof predates MENU-C/D and does not replace the final combined-tree run.
CI found one 121-character browser-harness line; `e3c86920d` wraps it without
changing assertions, and ESLint passed for every changed MENU-A browser file.
Main-branch delivery remains gated on green integrated CI.

Historical checkpoint: final integrated evaluation was pending here. It subsequently passed at product `03c580731` below; the final main PR remains pending.

Staged A/B/C verification at frozen `398f31d19` passed on Maxis: 184 focused
tests, zero failures/cancellations/skips, 43/43 Turbo tasks. Real isolated
PostgreSQL coverage ran with all 618 migrations applied. Output-validation
regression passed. Provisional admission tests are observed behavior, not
authority-policy acceptance. See `INTEGRATED-STAGED-ABC/README.md` and raw logs;
the dependency setup failure is retained. This predates D and does not check
off the final combined-tree gate.

The same frozen `398f31d19` then passed API/admin scoped typechecks on Maxis:
40/40 tasks, 6 cached, 7m34.27s; both owner checks executed. This verifies final
C source types in the staged A/B/C tree. D corrections and the final combined
browser/check gates remain pending; the compiler lane was released afterward.

Historical release prerequisite (the whole-migration/product-choice hold below is superseded by the bounded strict repair): a fresh UOA organisation
proof did not centrally refuse a removed selected-team membership. Provisional
ordinary-team admission correction `b84129505` and focused policy coverage
`effa140ec` are pushed and their staged regressions passed, but policy acceptance remains blocked. The reused helper's
existing organisation-wide exception trusts a local flag without fresh UOA
membership-policy confirmation. Current provisioning creates a real UOA team
and stores its external binding; the older "nothing written to UOA" standard
is stale, and legacy unbound inventory is unknown. Identity implementation and
final delivery are stopped pending the authority trace and reviewed prerequisite
plan with agreed scope; no
compatibility fallback or recovery bypass is approved. Performance integration
and verification preparation can continue. See `integration-review.md` for the
exact boundary and recovery-path findings.

Historical D staging checkpoint (later combined verification and the bounded repair supersede its pending status): D final correction was accepted for integration at evidence `f2a427f044b9d1d455b4325ecb92addf86ffda7c`, production `01c1b6c0f09761dc30c57588576420d645cf0ac8`. Clean three-way merge `0aa6aa545` preserved B/C gates and shared schema exports; independent report `bb99604f3` was applied as `03c580731`. All 217 manifest hashes/byte lengths matched; current inventory is 42 PNGs (40 review at 5300a76e3, two cold at 975c5215c), with supporting board proof and failed diagnostics separate. Independent Sol review found no unresolved D product finding. Final integrated focused checks/types and browser journeys remain pending. UOA authority scope and release acceptance remain blocked; provisional admission regressions have executed successfully in the earlier staged gate, which does not accept their organisation-wide policy.

Integrated local follow-up at product inputs `03c580731` passed 250 focused tests (API menu 55 + Clients 30; admin 120 unit +2 lifecycle UI +6 Documents UI +35 Clients unit; schemas 2), zero failures/cancellations/skips, 44/44 tasks. Isolated DATABASE_URL was exported; SELECT 1 and 618 applied/no pending migrations were verified without logging the connection. Schema/admin types passed 11/11 tasks (4 cached), both relevant owners covered. Integrated A/B/C/D ALL plus D editor-review headless journeys passed desktop/phone; C reader oracle-only correction is `e7e182aec`. See INTEGRATED-FINAL for logs, current images and manifest. Verification elapsed times are not product latency measurements. This historical product proof predates the strict selected-team repair below; it does not establish that later authority correction. Required CI/one final PR/promotion/cleanup remain pending.

## Bounded selected-team admission correction

The earlier whole-migration/product-choice hold is withdrawn: fresh exact UOA team membership is an existing authority requirement. The broader profile/projection/hierarchy debt remains separately planned. This tranche adds no automatic UOA policy, hierarchy migration, identity copy, compatibility fallback or new UI.

- [x] Independent review approves the canonical typed admission/recovery contract before source edits.
- [x] Ordinary session routes default to selected-team authority: fresh allowed UOA organisation proof plus exact external org/team binding of the selected non-system team and actual roster inclusion. Local flags, projected roles and missing/malformed/empty rosters grant nothing. Resource/disclosure checks remain independent.
- [x] Add a typed route-owned identity/organisation admission purpose to the existing Fastify/auth mechanism, never a URL allowlist. Identity-only actors carry no selected product project/team and receive no reusable resource-read receipt. Explicit account/profile/organisation/recovery routes retain their own domain gates.
- [x] Preserve /auth/me safely: a normal Me DTO is produced only for an admitted selected context. A valid identity with a refused selection gets a typed existing reauthentication/recovery failure, never a bootstrap/content-capable B context. No new UI or implicit target fallback.
- [x] Permit source-credential /auth/uoa/team and /auth/switch-context recovery through identity/org admission; validate the target against fresh exact UOA roster and the existing source-credential/team-switch contract. Remove the local organisation-wide target bypass without enrolling anyone.
- [x] Fence refresh completion: a remembered refused B is forgotten and cannot repeatedly mint B. Forget only the refused remembered selection, validate the canonical UOA-issued source context against fresh exact roster, and recover through the existing validated UOA context branch with its new rotating cookie. This is authoritative source recovery, never an arbitrary local target fallback. Preserve valid rotated source material; only a definitive source refusal follows existing reauthentication/revocation. An unavailable post-rotation proof must preserve the new handle for recovery.
- [x] Verify local no-IdP and delegated agent/voice authority remain unchanged; strict bound-team checks also apply wherever the shared admission predicate is already used.
- [x] Cover missing/cross-org/unbound/system-managed binding, malformed/missing/empty roster, stale local roles/projections, valid creator/member, next-request removal/restoration, no resource/root read before refusal, identity-only receipt isolation, safe /me/profile/org/recovery and remembered-B refresh-loop fencing.
- [x] Run only affected focused API/domain checks and scoped types in an agreed bounded lane; use real isolated DATABASE_URL and record zero-skip coverage. Run existing headless recovery flows only where the changed transport/UI contract requires them.
- [x] Update affected standards, debt-plan scope, menu ledger and review evidence; commit/push coherent checkpoints and provide exact source/test results for sibling adoption. No PR/main merge/promotion until final verification and review.

Production contract checkpoint bd2e5ae4a passed scoped TypeScript/TSX ESLint;
focused runtime/types pending. Follow-up preserves real UOA external-ID picker
entries and withholds unproved content for generic unauthenticated snapshots
without misclassifying expiry. Source-only review found no further proven
resource/receipt/rotation defect; final runtime/rendered acceptance remains open.

### Startup saved-read retirement correction

The real recovery evaluation found denied B disk reads surviving a held startup refresh because no admitted context/provider existed to receive an abort. The reviewed bounded correction reuses the existing scoped key builder, deriving only an exact deletion address from the current expected token's structural subject/org/team claims. These hints never admit content. Only that origin/subject/org/team read snapshot is removed, synchronously before awaiting renewal; drafts, credentials and unrelated scopes remain. Explicit retirement also fences an initially null generation.

- [x] Review the key-builder reuse and current-token race contract before implementation.
- [x] Implement and verify exact scoped disk retirement and repeated null-generation fencing.
- [x] Prove malformed/stale tokens, other origins/subjects/teams, drafts and credentials are preserved.
- [x] Rerun the strict actual-provider startup/held-refresh/late-response browser regression.

Frozen pre-correction source `5bac587eb` passed 64 API tests with zero skips and 40/40 scoped type tasks (9 cached, 19m27.631s). Its API transport-isolation limitation remains explicit until the fixture follow-up; this type result predates the startup correction.

### Strict repair focused verification

[SELECTED-TEAM proof](../evidence/2026-10-16-menu-loading/SELECTED-TEAM/README.md) records final unit/API/type source `577271dc23`, production startup correction `878e8dedaf`, exact commands and private-safe database coverage. API 64 + admin 30 passed with zero skips; unchanged client-core 19 pass is reused by exact package tree. API/admin owner types passed 40/40 tasks (38 cached). These verify the checked source/contract criteria; actual-provider rendered recovery now passed its full both-width evaluation and independent reconciliation, as recorded below. Earlier failed fixture attempts and pre-correction proof remain diagnostic, not final acceptance. The historical whole-migration/product-choice hold is withdrawn; the separate A01 debt plan remains open. That local proof did not itself authorize release. Final PR [#1379](https://github.com/UnlikeOtherAI/Nessie/pull/1379) is now open; required green CI and merge remain separate.

### Final rendered recovery and brief audit

[The selected-team recovery manifest](../evidence/2026-10-16-menu-loading/SELECTED-TEAM/rendered-proof/manifest.json) pins run `6ef79cc9ea`, product `878e8dedaf` and evidence `dacf73fd169e80d67b5d2ba09113d240505c6c00`: 14/14 ALL cases, both widths, 50 accepted images, 54 artifact hashes/byte lengths matched, eight authorized late B HTTP 200 receipts, zero unexpected routes/caught React errors. Startup and resume remove B UI/disk while A proof is held; 503 retains valid rotating source material and 401 signs out. Strict unit/API/type proof is `577271dc23`; all changed production inputs match the accepted runtime correction. Independent report `dca4dc164e` accepts local source/brief/security/architecture/rendered reconciliation for final PR preparation. It does not accept CI, release, broader A01 migration or cleanup.

The full brief audit retains the original-session reproduction limit, unmeasured production latency/prewarming criteria, human live-profile boundary and adjacent PERF-04/PERF-09 ownership. Prior 250-test/182-frame menu proof remains scoped to product `03c580731`; new 94-test/50-frame recovery proof does not relabel it as a latest-head rerun. All worker source histories and B/C scoped scripts/schema exports are retained. The final single PR [#1379](https://github.com/UnlikeOtherAI/Nessie/pull/1379) is open directly from `codex/menu-integration-sol`; a duplicate official-branch promotion is unnecessary. Exact-head required CI, green merge and post-delivery cleanup remain open. No main push has been created.

### Final CI expectation reconciliation

CI `38961530228` found three stale tests, corrected without production changes:
Finder pending/error and empty-state source contracts, the canonical UOA reader
inventory, and reduced-role disk absence followed by newly entitled-only persistence.
The [focused reconciliation](../evidence/2026-10-16-menu-loading/SELECTED-TEAM/ci-correction/README.md)
passed 37 tests, zero failures/cancellations/skips, 12 tasks (9 cached). Earlier local
oracle/encoding failures are retained. Required CI on the final pushed head remains
open; this local pass does not mark release or cleanup complete.

### Current-main conflict integration

Main `389fb540ea` required a real merge after PR opening. Preserve its People
lifecycle placement and single-list behavior while retaining independent stage
metadata, pending/refusal handling, supplementary counts and visible refresh
notices. People retains the existing Records cookie id. The JOSE session-token
API is asynchronous; request admission, issuance and HTTP fixtures await it,
including the request-read proof added by this tranche. Focused Clients unit,
rendered and headless People/lifecycle verification plus strict selected-team
API checks and affected owner types are pending on the resolved source. Earlier
proof remains valid for its recorded inputs, not an assertion of this merge.

### Current-main merge acceptance

- [x] Resolve all seven conflicts preserving main People/JOSE behavior and all menu contracts.
- [x] Verify strict selected-team API interoperation: final 67 passed, zero skips, including three real-DB membership cases.
- [x] Verify Clients 36 unit cases and corrected API/admin types (40 type owners; 50 total tasks).
- [x] Verify both-width People loading and all four provider editor journeys: 48 accepted images, strict transport/React guards.
- [x] Independently review source, rendered frames and artifact hashes; retain failed attempts separately.

[Current-main proof](../evidence/2026-10-16-menu-loading/MAIN-MERGE/README.md) supersedes the
pending merge-verification paragraph above. The actual missing translation binding
was fixed at `f3004aaea2`; CI's incomplete Fastify request double was corrected
at `90f9b002a5` without runtime relaxation. The accepted product/harness inputs are
unchanged by that fixture-only correction. PR #1379 uses `codex/menu-integration-sol`
directly, retaining the original branch/worker source history; no duplicate official
branch push is needed. Final-head required CI, green merge and cleanup stay open.
