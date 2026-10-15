# Astra audit remediation tracker — Nessie and UOA

Last reconciled: 2026-10-15. Scope: every distinct issue, concern and coding-practice observation reported by the twelve Astra reviews, including late reports after the pause. This is the single progress authority for both repositories. The source audits are incomplete and do not establish whole-repository security or runtime correctness.

## Current progress

- 105 distinct issue checkboxes: 68 Nessie, 37 UnlikeOtherAuthenticator.
- 2 accepted closures (U-25 fixed upstream and integrated; U-28 disproved against the explicit contract and guards/tests); 103 issues remain open. Six GPT-6.1 Sol implementation assignments have separate worktrees, including two restarted UOA history forks with verified Full Access. UOA Admin/Auth completed fresh correction validation; combined integration/CI acceptance remains pending.
- All twelve Astra reviewers have stopped/are idle or unloaded; the five-minute audit heartbeat remains PAUSED.
- No production exploit probes or credential rotations have been performed. Initial reports are primarily source inspection; the limited module checks are labeled.
- Audit baselines: Nessie `f7978419beaf57238ce4e94847940776360c2f40`; UOA `0bd21cb71d9b429a0b521b9443a2354a68e5130d`.
- Implementation integration branch in each repository: `fix/sol-audit-integration-20261014`.
- First source prerequisites integrated and pushed: MCP selected-team reach and the shared catalogue predicate (`a5bc9ddaf`, `da6a98c69`). Runtime verification and remaining N-11 credential-target containment are pending; no issue closed.
- Boundaries checkpoint `7a74cd57a` reviewed and integrated/pushed as `c6d75b467`; follow-up fixes and corrected runtime checks remain open. Integration alone closes no issue.
- Validation resources: Identity and Admin explicitly released all compiler children after their frozen machine-attribution gates. Identity6c4660553/tree85032ef02 passed22/22 runtime and36/36APItypecheck; evidence6da16f604 integrated01051b715. Adminb64e0a5dc/treeee5f05d2f passed21/21 exact three-file unit tests0skip (10/10Turbo,7cached,8.045s) and11/11typecheck (9cached,36.156s), actual client-core/Admin checks; evidence718b498ac integrated116759af6. Fresh Maxis28.8GiBfree1%CPU/Fedora7157MiBavailable/load0.00 preceded Admin allocation. Owned Admin children/listeners5584/5585 are zero; Identity SSH55456/exclusive DB retained. Only the UOA reservation remains unreassigned after its safety interruption; do not resume blocked work. No heavy jobs newly allocated; future allocation requires fresh combined load. Prior headless proof remains valid, no repeat.
- UOA API interruption (01:38 UTC check): exec89149 exited1; final JSONL turn.failed reports automatic safety review flagged possible cybersecurity risk. No restart, rephrased retry, model change or new writer was attempted. Corrected expiry and original retained lifecycle retry remain unrun. Read-only process inventory found no process command line matching the owned API worktree; this is not an explicit owner child-release, so its reservation has not been reassigned. Identity and Admin subsequently passed their independent gates and explicitly released their slots. The UOA reservation remains unreassigned. Records/schemas/logs and API tree at eda87af3 remain intact.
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
  - Current verification (23:17 UTC): Corrected identity API gate156/156 PASS,0fail/skip,36/36Turbo tasks35cached,2m25.842s on Maxis/exclusive602-migrated Fedora DB at ef5912e1a/source7f2354250. API typecheck36/36 passed on the same source, including actual worker/API checks; evidenceb478629be integratedf538ea3de. Required combined acceptance/CI pending.
  - Priority / evidence: P1; Source-backed. Owner: N-identity. Status: coherent identity source series reviewed and integrated/pushed through 1dcf18c58 (base b65ad07d9 plus follow-ups). Changed-source lint and earlier prerequisites passed on Maxis; the new API/worker database gate, required worker rebuild and combined acceptance remain queued. No closure inferred from source integration.
  - Source: `api/src/services/mcp-agent/agent-credential.ts:178`; `api/src/lib/global-auth-hook.ts:140`.
  - Usability acceptance: Revoke upstream authority with unchanged local rows; legitimate paired sessions remain independent of browser logout.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-02 — Existing realtime streams outlive upstream revocation**
  - Current verification (23:17 UTC): Corrected identity API gate156/156 PASS,0fail/skip,36/36Turbo tasks35cached,2m25.842s on Maxis/exclusive602-migrated Fedora DB at ef5912e1a/source7f2354250. API typecheck36/36 passed on the same source, including actual worker/API checks; evidenceb478629be integratedf538ea3de. Required combined acceptance/CI pending.
  - Priority / evidence: P1; Source-backed. Owner: N-identity, with document SSE integration owned by N-boundaries. Status: identity live/replay/WS source and outage-watermark corrections integrated through1dcf18c58; document original-proof b2f5395eb integrated878c274c2 and EOF recovery773bb84b3 integrated02abf84c0. Earlier document HTTP/sharing/TTL cases passed owner gate; new EOF/parser/retry regression remains unrun. Client parser/bootstrap proof3157df711 integratedeeb24819f, owner23focused tests passed on Maxis. Producer d72acfece plus catch/final-gap correction cab4bab32 source-reviewed and integrated together as c015f8356; late-pending/final-gap/cursor cases passed in the132pass15fail API run. Shared physical EOF guard and strict once-close fixture c9a346015 now reviewed/integrated252d6b578; corrected API-only rerun74927 is active, with no aggregate pass yet. Final identity/boundary/combined gates pending.
  - Source: `api/src/routes/events.ts:70`; `api/src/realtime/delivery-entitlements.ts:104`.
  - Usability acceptance: Revoked streams stop disclosing events; valid subscriptions reconnect without unnecessary interruption.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-03 — Durable UOA profile and membership mirrors remain authoritative consumers**
  - Next assigned DM reader slice: concrete seam confirmed in channels.ts principalNames (local User.displayName; null name drops PA binding) and sidebar resolvePeopleDirectory/WithConversations (broad UserRecord). Same Identity owner prepares minimal directMessageParticipants on existing ChannelRecord for admitted person/group DMs: stable channel-member IDs, nullable displayName/avatarAvailable, no durable URL; PA presence keeps binding/agent/principal IDs with nullable display/mention labels. Shared list/single projection uses verified exact-original-org/current-original-viewer resolver after admission, bounded/dedup reads,404neutral vs403/503; local no-IdP and committed mutation boundaries preserved. Contract1b89004a8 reviewed/integrated044fd692a and pushed: directMessageParticipants optional array of userId/displayName nullable/avatarAvailable boolean; PA displayName/mentionName nullable, IDs unchanged. Two schema tests authored/unrun. Same Admin owner now has this prerequisite for existing sidebar/person-group-starred DM/PA presence/mention consumers; actual backend helper and consumers/runtime remain pending. Null mention labels must not become string-map keys; current-self and translated own-PA labels remain. Explicit canonical null/false must not revive roster/email/stored-label/avatar fallback; preserve current-self, stable IDs/actions/recency. Parent confirmed channel reads absent from existing durable-cache allowlist; focused serialization/old-hydrate regression required, no new cache policy. Source/light only, no compiler allocation/global UserRecord migration/background cutover/stored-copy neutralization or blocked upstream execution.
  - Next existing-reader tranche assigned to the same identity owner: machine-access human author/ended-by, executor standing-policy rows and ticket coding-session policy-author attribution, with original-record org and current original-viewer proof. Extract shared transient historical-people presentation without changing established message/card refusal, bounded-read or local no-IdP behavior. Preserve stable IDs/actions; background suspension/trigger notices remain explicit upstream dependencies. Nullable prerequisitea4f5ef1d1 reviewed/integrated5b97030fa: TriggerMachineAccessViewSchema.author.name, ExecutorStandingPolicyRowSchema.authorName and ExecutorCodingSessionRecordSchema.ticketWork.authorName accept null while stable references/actions remain. Same Admin owner notified exact pushed prerequisite for dependent neutral-name consumers, finishing card evidence first. Reader/helper implementation and combined gates remain pending. Admin merged prerequisite205848bf2; existing standing-panel and coding-session consumers are being adapted. Bounded owner check confirms intended TriggerDetailPage renders TriggerDetail but no machine-access section/helper/hook; AgentTriggerPanel only mentions it in a comment, and no equivalent inline attribution was found. machineAccessStateLine is definition/test-only and useTriggerMachineAccess has no production consumer. Parent checked the current ticket-work-machine-access specification: per-trigger machine pools/setup are explicitly retired and Computers is the supported home. The no-renderer fact is retained as legacy API scope, not a requirement to recreate retired UI; helper tests still do not establish a rendered trigger surface. Reachable standing/session consumer headless is active in the single allowed Vite5585; no compiler. Source/light only, no compiler allocation or acceptance. Reader checkpoint7882e284b integrateddd6de86e4 after reviewed retention followup52b9b5683 integratedb1ef7d59c resolves the new PG fixture cleanup hold: failed records retained with stable IDs, success-only cleanup and always disconnect including seed failure. Shared resolver extraction preserves error alias/proof/org/404/403/503/bounded behavior; standing-policy list moves beside existing team-admin views, mutation ownership unchanged. Adminc5c626c5f reviewed/integrated85032ef02: rawnull retained to existing neutral labels; current DataTable fixed layout/boundedtracks/wrappedstate/6remEndcolumn resolves actual phone clipping. Final one-full named/null1280/390 four-case headless matrix passed, eight screens owner-inspected; parent sampled390null/1280named. Same ticketlinks/sessionWatch-CloseIDs and one exactpolicyEndPOST preserved. Harness selector/wrap iterations retained, no liveU3/DB/compiler claim; listeners stopped. Combined server gate at frozen6c4660553 (tree85032ef02) reports22/22 PASS0fail/skip/cancel,36/36Turbo4cached5m36.396s (testphase31.038s), including new machine PostgreSQL, existing policy/session routes and changed message/card fixtures. APItypecheck passed36/36 with4cached5m39.466s on the same frozen SHA; explicit all-child release received, evidence6da16f604 reviewed/integrated01051b715 and pushed. Dedicated Admin taskafcff43c9 integratedee5f05d2f selects exactly executor-standing-access, machine-access-presentation and computer-page-data unit files through the existing runner and normal Turbo chain; execution passed21/21 zero skips (10/10Turbo,7cached,8.045s) and Admin typecheck11/11 (9cached,36.156s), including actual client-core/Admin, on frozenb64e0a5dc/treeee5f05d2f. Evidence718b498ac reviewed/integrated116759af6 and pushed; all children/listeners explicitly released. Dummy frontend DATABASE_URL carries no PostgreSQL claim. No headless repeat.
  - Agent-card checkpointccb2f9091 reviewed/integrated9aff8ab29 and pushed: GET passes original viewer proof, respondent/resolver labels reuse the bounded original-thread U3 projector, resolvedBy profile join removed. Stable respondent/resolver IDs and card actions/history remain; absent waiting names use the existing generic state and null resolver names stay null, local no-IdP unchanged. Evidenceb2ce29872 reviewed/integratedcc94d5589: frozen9c5aacd7a focused gate28/28PASS0fail/skip/cancel,36/36Turbo35cached1m11.637s, including four new boundary units and one real PostgreSQL case. APItypecheck36/36PASS35cached45.416s includes actual API compilation. Source remained frozen; owner confirms zero compiler/test children and explicit release, DB/tunnel preserved. Admin22ddb6ffa reviewed/integratedc62325cac: all14 viewport/state combinations across28 feed/thread rendered surfaces passed in scoped1280/390 runs. Parent reviewed harness and sampled390 generic waiting/1280 named resolver screenshots; owner inspected all14. Initial harness payload correction and phone title timeout retained, remaining4phone cases passed targeted; no single uninterrupted matrix claim. Original card/action IDs and one approval POST preserved, no runtime UI change, liveU3/DB claim or repeated prior journeys. Listeners5584/5585 stopped. Scoped card runtime/compiler/render evidence complete. No remaining N03 retirement acceptance.
  - Combined historical-author Admin evidence17a1cf8fe reviewed/integrated/pushed: frozena1b995530 has identical tree to parent72b086e57. Maxis focused audit plus activity-cache194/194PASS0skip,10tasks0cached36.683s; Admin typecheck11/11PASS7cached39.431s, actual client-core/sign-in/Admin checks ran. Both sessions exited0, zero child/listener counts and explicit compiler release. Direct installed Turbo fixed invocation-only separator issue; source unchanged, frontend dummyDATABASE_URL provides noPGclaim. Existing headless author/held-open-drawer evidence retained separately; no ordinary2650/UI repeats. This completes the scoped combined author validation, not remaining N03 retirement or final repository acceptance.
  - Historical-author final evidencea15dd4c9b reviewed/integrated after frozenb59c30d1b recovery7/7PASS0fail/skip/cancel (2realPG+5handoff),36/36Turbo35cached9.38s; APItypecheck36/36PASS31cached1m36.926s on Maxis. Earlier3bad73/75 and intermediate d2f5/7 setup failures preserved; both original failures now passed, no repeated73 cases or false full75 rerun claim. All compiler/test children explicitly released, DB/tunnel preserved. Admin identical-tree candidate allocated next after fresh load; final Admin compiled check and wider N03 retirement still pending.
  - Frozen3bad86800 author session13599 settled73/75PASS,2FAIL,0skip/cancel,35/36Turbo31cached4m57.646s. Both new PostgreSQL fixtures fail before projection at channel creation missing required projectId; owner correcting that shared fixture and the handoff fake missing scoped metadata-read delegates. Seven new authority units and73 total passing cases cover conversation/disclosure/leases/idempotency/routes/activity; actual TeamAdmin/dashboard/MCP/worker builds passed with no broken production .user consumers. Correctiond2f766728 reviewed/integrated765b9922c: adds required fixtureprojectId and scoped handoff read delegates without weakening assertions; followupb59c30d1b adds the second required fixture field, unique channel slug, with no production/assertion changes. Owner reports narrow test:message-author-recovery PASS at frozenb59,36/36Turbo35cached9.38s and no handoff TypeError notices; committed result evidence pending, APItypecheck now active under the same lease; no full75 rerun or N03 acceptance.
  - Historical-author backendd14d72bd4 reviewed/integrated/pushed72b086e57: original message thread/org and original viewer subject/epoch drive exact-org U3; four concurrent deduplicated reads, target404 neutral stable IDs versus viewer403/outage503. Shared message queries no longer join mirrored profiles; committed acknowledgements keep neutral references without external profile calls, local no-IdP presentation remains. Feed/single/reply/activity share the projector; edit/delete registration moved with existing gates/URLs/events preserved and original proof added to disclosure echo. Seven unit and two real-DB/projector-HTTP fixtures authored, runtime/typecheck UNRUN. Parent reviewed code/tests/docs and discovery2906files/41packages plus whitespace passed. Identity started session13599 at clean frozen3bad86800 after merging combined parent72b086e57; DB606 readiness and shared team-admin build passed, dependent builds/tests still pending. Admin prepared identical-treea1b995530, queued behind an explicit release. Full retirement/avatar mutation authority remain open.
  - Admin historical author94a98dbdf reviewed/integrated41234e8b8; duplicate99ad prerequisite skipped. Null label/availability suppresses roster/viewer and stale image fallback; selected-author projection/reactor map and reduced activity contract updated.31focused+2UI+16cache checks and6desktop/phone feed/drawer journeys owner-pass; parent reviewed harness and sampled390revoked drawer/1280active image. Existing persistence allowlist unchanged, new regressions exclude canonical authors and unsupported old snapshots without altering live content/IDs. Open-drawer gap reproduced with cached image retained; correctiona6c1aea70 reviewed/integrated297f14ff7 resolves current admitted embedded author by selected stableID without mutating selection or restarting DM. Sixfocused cases and active-only1280/390 held-open journeys pass: same dialog stays open, row/drawer images detach, one DM request, no extra BFF/stale sources. Parent inspected before1280 and after390 screenshots; original failure retained. Backend source is now integrated as72b086e57; new combined runtime/compiled gate pending, prior585 validation does not cover this source.
  - Next assigned consumer slice: identity owns feed/single/reply/create-ACK historical author DTOs and nullable API/client-core MessageAuthor.displayName, using exact-org U3 under original viewer proof. Existing Admin owner handles only dependent nullable author presentation after the pushed prerequisite. Preserve author IDs/history/local no-IdP; realtime carries IDs/neutral references, no stored profile fallback or new durable copy. Contractacfee1a64 reviewed/integrated08d5a073e: nullable displayName and optional avatarAvailable distinguish unresolved humans from omitted nonhuman metadata; false forbids stale images independently of name. Backend and Admin source subsequently integrated as recorded above; combined runtime/typecheck pending. Admin traced affected message/single/reply queries to in-memory QueryClient; sole durable projectCachedRead allowlist already excludes those keys and message bodies. No new cache/redaction implementation planned. Focused fresh-author serialization exclusion and old unsupported snapshot hydration-refusal proof pending, preserving live product content/IDs and no-IdP behavior; changed-source ESLint/whitespace only; no compiler allocation or acceptance yet.
  - Upstream TCP evidence3dd69bf7/5d0687a5 reviewed/integrated18209bcc/c563874d:6/6PASS63.79s Maxis/ownedFedoraPG, actual uoa_app non-BYPASS plus uoa_admin, RS256 self GET/PATCH, authenticated exact avatar GET, nullable/historical display, post-lock expiry, supported operator/owner directory grant and generic no-store outage. Existing multipart upload fixture does not prove requested original-self avatar PUT/DELETE contract. Full113-writer coverage, remaining consumers and neutralization still open.
  - Hierarchy reader54321e8e1 plus correction2e63f1d4c reviewed/integrated0567c5561/1e7e8dd25: no cold local hierarchy reconstruction or local org-name fallback; exact original subject/org/team/epoch scopes cache, cooldown, refusal and pending reads. Compatible cold callers join before cooldown; refused proof stays403 until exact verified recovery without clearing sibling admission. Expanded profile gate on frozen b6edaa3b8 passed103/103 with0fail/skip/cancel,36/36Turbo35cached54.894s on Maxis with exclusive606-migration FedoraDB. Deferred concurrency/refusal/incompatible-proof regressions and2actualDB fixtures passed; API typecheck passed36/36 with0cached in4m44.088s, including actual API/worker; evidence674647541 integrated1d6a6d099. Both runs exited0 and owner confirmed no compiler/test children, releasing the slot; only owned55456 DB tunnel remains. Source hold resolved; full N03 remains open.
  - Profile gate9ddb9213e/session88390 settled41pass1fail0skip,35/36Turbo tasks4cached5m16.833s; actual prerequisites including worker built successfully. Canonical self/account/original-proof, null/current-email, refusal/outage/recovery and signed-avatar cases passed. Sole failure: unbound-team avatar requireTeam cacheableMiss overwrites private/no-store with max-age300. Correction9dd8a6a84 reviewed/integrated/pushedc44962125 removes the obsolete override while retaining the failing assertion; focused rerun52048 at9dd8 passed42/42 zero failures/skips,36/36Turbo35cached23.817s. Actual602DB case passed; earlier88390 actual dependency/worker builds remain separate evidence. API typecheck subsequently passed36/36 at9dd8; evidence15b2f594c integrated98a2133a3. This earlier gate does not cover the later hierarchy changes.
  - Final Admin validation at frozen585cc92f1: focused test:audit-admin182/182 passed, zero skips,10/10 Turbo tasks3cached53.262s on Maxis; actual schema/spreadsheet/db/client-core/runtime/mock-LLM prerequisites built. Session59478 exited0. Ordinary Admin unit session34087 subsequently passed2650/2650 zero skips; typecheck11/11 passed. All children exited and lease released; evidence81f4aa66d integratedfd8f86e59. Frontend dummy DATABASE_URL provides no PostgreSQL coverage.
  - Followups integrated: Admin6103c164f ->a7f1d9933 removes UOA-self users-directory avatar fallback, preserves local photo precedence;18 focused tests and affected390px stale-avatar journey passed with zero old-byte requests. Identity9ddb9213e ->a11df2520 reads each signed-in account profile using its own refresh-family original proof; refusal hides only that account without deleting cookies, outage remains retryable. Account/runtime cases passed in the corrected42/42 gate; API typecheck36/36 passed. Evidence15b2f594c integrated98a2133a3; no live upstream production connection claimed.
  - Latest source: canonical self/profile and authenticated self/exact-org avatar readers 0ce6cd92e integrated ec1cb57b8; nullable Admin consumers84a0de0fa integrated34386bf4f. Admin62 focused plus15 locale recheck and desktop/phone controlled-HTTP journeys passed; parent sampled mobile null profile. API consumer42/42 and typecheck36/36 passed at9dd8a6a84; current account readers and sidebar fallback are corrected. Remaining mirror writers, historical/hierarchy/background readers, mutation authority, invalidation and neutralization remain unfinished. Final Admin182focused/2650ordinary tests and11/11typecheck tasks passed.
  - Integrated prerequisite: canonical nullable MeUserSchema.displayName f7c0d26a6 reviewed/integrated7df25fc06 with retirement-plan documentation. Identity owns API consumers; Admin adapts affected current-self labels. Current boundary9119 gate deliberately retains frozen earlier inputs; new schema/consumer acceptance remains pending.
  - Current contract dependency: U3 original-self/exact-org avatar GET and self GET/PATCH are confirmed; current Nessie avatar PUT/DELETE use domain-only authority. Requested the existing UOA API owner adapt the existing mutation contract to original-self authority and ordered invalidation, preserving current functionality without a parallel upload system. Queue delivered; owner acknowledgement pending. Identity has verified GET/profile/account consumers and continues the remaining source retirement work; no invented mutation or fallback.
  - Priority / evidence: P1; Source-backed. Owner: N-identity. Status: browser profile/directory projection retirement 619d951c6 reviewed/integrated as 326cb83c6 with owner focused/cache browser evidence; durable backend retirement is still unimplemented. Inventory 68a18946e integrated70dff9e3b. U3/U1 adapters, exact-org historical avatar byte relay and self assertion are required before neutralization migration; current domain-only avatar relay is not the accepted contract. No duplicate-store fallback authorized.
  - Source: `api/prisma/schema.prisma:1335`; `api/src/services/team-principal.ts:116`; `api/src/services/uoa-profile-mirror.ts:38`.
  - Usability acceptance: Migrate to API-backed identity without losing authorship, team selection, product permissions or unbound local-install support.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-04 — PA people search selects hidden system team and falls back to stale profiles**
  - Current verification (23:17 UTC): Corrected identity API gate156/156 PASS,0fail/skip,36/36Turbo tasks35cached,2m25.842s on Maxis/exclusive602-migrated Fedora DB at ef5912e1a/source7f2354250. API typecheck36/36 passed on the same source, including actual worker/API checks; evidenceb478629be integratedf538ea3de. Required combined acceptance/CI pending.
  - Priority / evidence: P2; Source-backed. Owner: N-identity. Status: coherent identity source series reviewed and integrated/pushed through 1dcf18c58 (base b65ad07d9 plus follow-ups). Changed-source lint and earlier prerequisites passed on Maxis; the new API/worker database gate, required worker rebuild and combined acceptance remain queued. No closure inferred from source integration.
  - Source: `worker/src/run/pa-tools/people.ts:153`; `packages/team-admin/src/personal-assistant-home.ts:44`.
  - Usability acceptance: Current authorised people remain searchable; deactivated members disappear; upstream failure is recoverable and visible.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-05 — Local password changes leave paired MCP credentials valid**
  - Current verification (23:17 UTC): Corrected identity API gate156/156 PASS,0fail/skip,36/36Turbo tasks35cached,2m25.842s on Maxis/exclusive602-migrated Fedora DB at ef5912e1a/source7f2354250. API typecheck36/36 passed on the same source, including actual worker/API checks; evidenceb478629be integratedf538ea3de. Required combined acceptance/CI pending.
  - Priority / evidence: P2; Source-backed. Owner: N-identity. Status: coherent identity source series reviewed and integrated/pushed through 1dcf18c58 (base b65ad07d9 plus follow-ups). Changed-source lint and earlier prerequisites passed on Maxis; the new API/worker database gate, required worker rebuild and combined acceptance remain queued. No closure inferred from source integration.
  - Source: `api/src/routes/auth-security.ts:184`; `api/src/services/mcp-agent/agent-credential.ts:194`.
  - Usability acceptance: Password security action invalidates intended credentials; routine single-session logout preserves independent pairing.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-06 — Voice reply polling omits team/UOA authority and returns blank replies**
  - Current verification (23:17 UTC): Corrected identity API gate156/156 PASS,0fail/skip,36/36Turbo tasks35cached,2m25.842s on Maxis/exclusive602-migrated Fedora DB at ef5912e1a/source7f2354250. API typecheck36/36 passed on the same source, including actual worker/API checks; evidenceb478629be integratedf538ea3de. Required combined acceptance/CI pending.
  - Priority / evidence: P2; Source-backed. Owner: N-identity. Status: coherent identity source series reviewed and integrated/pushed through 1dcf18c58 (base b65ad07d9 plus follow-ups). Changed-source lint and earlier prerequisites passed on Maxis; the new API/worker database gate, required worker rebuild and combined acceptance remain queued. No closure inferred from source integration.
  - Source: `api/src/routes/voice-conversation.ts:197`; `packages/runtime/src/uoa-live-entitlements.ts:218`.
  - Usability acceptance: Valid UOA voice callers receive replies; unauthorized callers remain denied. Earlier suspected disclosure leak was falsified.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-07 — Auth me returns stale locally projected roles**
  - Current verification (23:17 UTC): Corrected identity API gate156/156 PASS,0fail/skip,36/36Turbo tasks35cached,2m25.842s on Maxis/exclusive602-migrated Fedora DB at ef5912e1a/source7f2354250. API typecheck36/36 passed on the same source, including actual worker/API checks; evidenceb478629be integratedf538ea3de. Required combined acceptance/CI pending.
  - Priority / evidence: P2; Source-backed. Owner: N-identity. Status: coherent identity source series reviewed and integrated/pushed through 1dcf18c58 (base b65ad07d9 plus follow-ups). Changed-source lint and earlier prerequisites passed on Maxis; the new API/worker database gate, required worker rebuild and combined acceptance remain queued. No closure inferred from source integration.
  - Source: `api/src/services/auth.ts:357`; `api/src/services/request-admission.ts:123`.
  - Usability acceptance: Promotions reveal permitted controls and demotions remove them using the same live decision as API admission.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-08 — Auth me exposes projects outside the selected team**
  - Final Admin gate at585cc92f1: focused182/182 and ordinary2650/2650 unit tests passed0skip; typecheck11/11 passed on Maxis. Existing scoped browser evidence remains separate; frontend dummy DB supplies no PostgreSQL proof. Integrated source, required combined acceptance/CI still pending.
  - Current verification (23:17 UTC): Corrected identity API gate156/156 PASS,0fail/skip,36/36Turbo tasks35cached,2m25.842s on Maxis/exclusive602-migrated Fedora DB at ef5912e1a/source7f2354250. API typecheck36/36 passed on the same source, including actual worker/API checks; evidenceb478629be integratedf538ea3de. Required combined acceptance/CI pending.
  - Priority / evidence: P2; Source-backed. Owner: N-identity and N-admin. Status: backend selected-team project directory plus selectableTeams and optional-project switch contracts reviewed/integrated b65ad07d9/643f9387f. Frontend9cfc5ca99 reviewed/integrated476c07257; owner17pure tests and real-App controlled-HTTP desktop/phone journeys passed on Maxis, including empty project membership, denied/retry admission and another account. Parent inspected settled desktop directory and phone active/denied states. Actual API/UOA admission and final built-declaration/Turbo gates remain pending; synthetic HTTP is not IdP integration proof.
  - Source: `api/src/services/auth.ts:103`; `api/src/services/auth.ts:418`.
  - Usability acceptance: Team chooser remains usable while project metadata follows the selected-team boundary.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-09 — Presence exposes sibling teams' activity and status text**
  - Current verification (23:17 UTC): Corrected identity API gate156/156 PASS,0fail/skip,36/36Turbo tasks35cached,2m25.842s on Maxis/exclusive602-migrated Fedora DB at ef5912e1a/source7f2354250. API typecheck36/36 passed on the same source, including actual worker/API checks; evidenceb478629be integratedf538ea3de. Required combined acceptance/CI pending.
  - Priority / evidence: P2; Source-backed. Owner: N-identity. Status: team-keyed presence, owner-private legacy templates, shared parent-status locks across rule writers and activation, reload/target validation and conditional adoption reviewed/integrated through cb54c6f69. Corrected API gate74927 at c9a346015 completed155pass1fail0skip on Maxis/exclusive Fedora PostgreSQL. Remaining real N09 failure is the old organisation/user-only partial unique active-status index: activating TeamA while TeamB is active raises P2002. Five later race assertions were not reached. Correction7f2354250 reviewed/integrated5135976fd: immutable selected-team/legacy-NULL index migration and same-team advisory serialization, inactive claim before binding, preserving all rows. Actual602-migration apply passed in identity DB; coherent parent now applies606 in workflow DB. New concurrency tests/typecheck remain pending.
  - Source: `api/src/services/presence.ts:212`; `api/src/routes/presence.ts:39`.
  - Usability acceptance: Show legitimate same-team presence without another team's status; preserve users in multiple teams correctly.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-10 — Admin overview discloses sibling-team DeepCRM health**
  - Current verification (23:17 UTC): Corrected identity API gate156/156 PASS,0fail/skip,36/36Turbo tasks35cached,2m25.842s on Maxis/exclusive602-migrated Fedora DB at ef5912e1a/source7f2354250. API typecheck36/36 passed on the same source, including actual worker/API checks; evidenceb478629be integratedf538ea3de. Required combined acceptance/CI pending.
  - Priority / evidence: P2; Source-backed. Owner: N-identity. Status: coherent identity source series reviewed and integrated/pushed through 1dcf18c58 (base b65ad07d9 plus follow-ups). Changed-source lint and earlier prerequisites passed on Maxis; the new API/worker database gate, required worker rebuild and combined acceptance remain queued. No closure inferred from source integration.
  - Source: `api/src/services/admin-overview.ts:100`; `admin/src/components/features/overview/overview-rows.ts:87`.
  - Usability acceptance: Current-team health remains actionable; sibling-team identifiers and counts are absent.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-11 — MCP instance and credential management bypasses selected-team scope**
  - Current verification (23:17 UTC): Corrected identity API gate156/156 PASS,0fail/skip,36/36Turbo tasks35cached,2m25.842s on Maxis/exclusive602-migrated Fedora DB at ef5912e1a/source7f2354250. API typecheck36/36 passed on the same source, including actual worker/API checks; evidenceb478629be integratedf538ea3de. Required combined acceptance/CI pending.
  - Priority / evidence: P1; Source-backed; late finding. Owner: N-identity. Status: partial prerequisite integrated; runtime verification and credential principal-target containment remain open.
  - Source: `api/src/routes/mcp/instances.ts`; `api/src/routes/mcp/credentials.ts`; `packages/mcp-manage/src/mcp-instances.ts:143`; `packages/mcp-manage/src/mcp-credentials.ts:111`.
  - Usability acceptance: Admin can manage selected-team apps and appropriate shared instances; listing cannot expose/delete sibling-team instances or credentials.
  - Closure evidence: agent commits `ce60debde`, `083a0e05b` reviewed and integrated/pushed as `a5bc9ddaf`, `da6a98c69`. Selected-team access and pre-vault rejection tests authored but not yet run. Review preserves own personal connections and legitimate organisation/system configuration; denies sibling-team reach. Focused runtime checks, remaining target containment and CI are pending.
  - Follow-up integration: `f2e6c719b` source-reviewed and integrated/pushed as `63749fc39`; live roles enter scope construction before IDs are expanded. PA connector operations use current member authority. Owner's focused tests and worker rebuild are pending; integration checkout has no installed dependencies yet. No closure inferred from source review.

- [ ] **N-12 — Workflow mutations use organisation-only authorization**
  - Current verification (23:17 UTC): Workflow b7 build36/36, knowledge15/15 and worker19/19 passed on Maxis/exclusive Fedora DB. API92/93 had one new backlog fixture omission; corrected773 targeted approval12/12 passed0skip with35 cached prerequisites. Evidence b1d7d61ff integrated5a8e12405. Historical missing human proof remains preserved where applicable; combined CI pending.
  - Priority / evidence: P1; Source-backed. Owner: N-workflow. Status: checkpoint integrated; final runtime checks and recovery follow-ups pending.
  - Source: `api/src/services/workflow-run-controls.ts:44`; `api/src/services/workflow-templates.ts:206`; `packages/team-admin/src/workflow-trigger-create.ts:60`.
  - Usability acceptance: Authorized selected-team cancellation, edits and trigger creation work; known IDs from another team are refused.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: owner commit `9e7ecc595` reviewed and integrated/pushed as `c8c8e4309`. Final API gate remains unverified (last reported 45/46, zero skips); no accepted closure.

- [ ] **N-13 — Scheduled workflow listing leaks sibling-team entries**
  - Current verification (23:17 UTC): Workflow b7 build36/36, knowledge15/15 and worker19/19 passed on Maxis/exclusive Fedora DB. API92/93 had one new backlog fixture omission; corrected773 targeted approval12/12 passed0skip with35 cached prerequisites. Evidence b1d7d61ff integrated5a8e12405. Historical missing human proof remains preserved where applicable; combined CI pending.
  - Priority / evidence: P2; Source-backed. Owner: N-workflow. Status: initial checkpoint integrated; follow-up replaces caller-influenced summary-prefix admission with structural executionAdmittedAt and an additive migration/old-writer enqueue trigger. Source lint passed; coherent checkpoint, migration/build and corrected runtime gate pending. Prior API test totals could not be recovered from session50807; stale Turbo logs are not evidence.
  - Source: `api/src/services/trigger-crud.ts:93`; `api/src/routes/trigger-index.ts:49`.
  - Usability acceptance: Current-team schedules remain discoverable through existing lists and doorways.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: owner commit `9e7ecc595` reviewed and integrated/pushed as `c8c8e4309`. Final API gate remains unverified (last reported 45/46, zero skips); no accepted closure.

- [ ] **N-14 — Approval decisions commit without durable continuation intent**
  - Current verification (23:17 UTC): Workflow b7 build36/36, knowledge15/15 and worker19/19 passed on Maxis/exclusive Fedora DB. API92/93 had one new backlog fixture omission; corrected773 targeted approval12/12 passed0skip with35 cached prerequisites. Evidence b1d7d61ff integrated5a8e12405. Historical missing human proof remains preserved where applicable; combined CI pending.
  - Priority / evidence: P1; Source-backed. Owner: N-workflow. Status: checkpoint integrated; final runtime checks and recovery follow-ups pending.
  - Source: `api/src/services/approvals.ts:326`; `api/src/services/approval-resume.ts:60`.
  - Usability acceptance: Crash/retry resumes existing work once without inventing actor authority, deleting a stuck item or demanding duplicate approvals.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: owner commit `9e7ecc595` reviewed and integrated/pushed as `c8c8e4309`. Final API gate remains unverified (last reported 45/46, zero skips); no accepted closure.

- [ ] **N-15 — Publication can publish a version never approved**
  - Current verification (23:17 UTC): Workflow b7 build36/36, knowledge15/15 and worker19/19 passed on Maxis/exclusive Fedora DB. API92/93 had one new backlog fixture omission; corrected773 targeted approval12/12 passed0skip with35 cached prerequisites. Evidence b1d7d61ff integrated5a8e12405. Historical missing human proof remains preserved where applicable; combined CI pending.
  - Priority / evidence: P1; Source-backed. Owner: N-workflow. Status: checkpoint integrated; final runtime checks and recovery follow-ups pending.
  - Source: `api/src/services/approval-effects.ts:67`; `packages/knowledge/src/native-provider.ts:216`.
  - Usability acceptance: Publish exactly reviewed content; concurrent edits receive a clear recoverable conflict.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: owner commit `9e7ecc595` reviewed and integrated/pushed as `c8c8e4309`. Final API gate remains unverified (last reported 45/46, zero skips); no accepted closure.

- [ ] **N-16 — Queued workflow release omits required actor context**
  - Current verification (23:17 UTC): Workflow b7 build36/36, knowledge15/15 and worker19/19 passed on Maxis/exclusive Fedora DB. API92/93 had one new backlog fixture omission; corrected773 targeted approval12/12 passed0skip with35 cached prerequisites. Evidence b1d7d61ff integrated5a8e12405. Historical missing human proof remains preserved where applicable; combined CI pending.
  - Priority / evidence: P1; Source-backed. Owner: N-workflow. Status: initial checkpoint integrated; b76c92566 follow-up held for bounded-batch starvation beyond ten missing-proof predecessors, with real-interval regression assigned.
  - Source: `api/src/services/workflow-run-controls.ts:175`; `worker/src/control/workflows.ts:611`; `packages/schemas/src/jobs.ts:416`.
  - Usability acceptance: Queued work runs after capacity frees with its authorized durable origin; pre-existing malformed work recovers safely.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: owner commit `9e7ecc595` reviewed and integrated/pushed as `c8c8e4309`. Final API gate remains unverified (last reported 45/46, zero skips); no accepted closure.

- [ ] **N-17 — Workflow retry operator identity conflicts with durable starter**
  - Current verification (23:17 UTC): Workflow b7 build36/36, knowledge15/15 and worker19/19 passed on Maxis/exclusive Fedora DB. API92/93 had one new backlog fixture omission; corrected773 targeted approval12/12 passed0skip with35 cached prerequisites. Evidence b1d7d61ff integrated5a8e12405. Historical missing human proof remains preserved where applicable; combined CI pending.
  - Priority / evidence: P2; Source-backed. Owner: N-workflow. Status: checkpoint integrated; final runtime checks and recovery follow-ups pending.
  - Source: `api/src/services/workflow-runs.ts:264`; `worker/src/control/workflows.ts:658`.
  - Usability acceptance: Admin retry/skip/unblock remains possible without falsifying attribution or removing identity guards.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: owner commit `9e7ecc595` reviewed and integrated/pushed as `c8c8e4309`. Final API gate remains unverified (last reported 45/46, zero skips); no accepted closure.

- [ ] **N-18 — Concurrency admission fails to reserve admitted pending capacity**
  - Current verification (23:17 UTC): Workflow b7 build36/36, knowledge15/15 and worker19/19 passed on Maxis/exclusive Fedora DB. API92/93 had one new backlog fixture omission; corrected773 targeted approval12/12 passed0skip with35 cached prerequisites. Evidence b1d7d61ff integrated5a8e12405. Historical missing human proof remains preserved where applicable; combined CI pending.
  - Priority / evidence: P2; Source-backed. Owner: N-workflow. Status: checkpoint integrated; final runtime checks and recovery follow-ups pending.
  - Source: `packages/team-admin/src/workflow-concurrency.ts:124`; `packages/team-admin/src/workflow-run-start.ts:56`.
  - Usability acceptance: Pending work reserves capacity; configured queue/skip behavior stays understandable and does not deadlock.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: owner commit `9e7ecc595` reviewed and integrated/pushed as `c8c8e4309`. Final API gate remains unverified (last reported 45/46, zero skips); no accepted closure.

- [ ] **N-19 — Manual workflow triggers bypass overlap admission**
  - Current verification (23:17 UTC): Workflow b7 build36/36, knowledge15/15 and worker19/19 passed on Maxis/exclusive Fedora DB. API92/93 had one new backlog fixture omission; corrected773 targeted approval12/12 passed0skip with35 cached prerequisites. Evidence b1d7d61ff integrated5a8e12405. Historical missing human proof remains preserved where applicable; combined CI pending.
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
  - Final Admin gate at585cc92f1: focused182/182 and ordinary2650/2650 unit tests passed0skip; typecheck11/11 passed on Maxis. Existing scoped browser evidence remains separate; frontend dummy DB supplies no PostgreSQL proof. Integrated source, required combined acceptance/CI still pending.
  - Priority / evidence: P1; Source-backed. Owner: N-admin. Status: checkpoint 9c3cd57d5 reviewed and integrated/pushed as 55539dad7. Owner local unit/UI/typecheck/headless evidence passed; combined integration and required CI acceptance remain pending.
  - Source: `admin/src/pages/project/settings/ProjectGeneralSection.tsx:59`.
  - Usability acceptance: Editing description never reopens a project; concurrent legitimate settings edits remain possible with clear conflict handling.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-28 — Model-authored Markdown loads unsolicited remote images**
  - Final Admin gate at585cc92f1: focused182/182 and ordinary2650/2650 unit tests passed0skip; typecheck11/11 passed on Maxis. Existing scoped browser evidence remains separate; frontend dummy DB supplies no PostgreSQL proof. Integrated source, required combined acceptance/CI still pending.
  - Priority / evidence: P1/P2; Source-backed; severity differed between reviewers. Owner: N-admin. Status: checkpoint 9c3cd57d5 reviewed and integrated/pushed as 55539dad7. Owner local unit/UI/typecheck/headless evidence passed; combined integration and required CI acceptance remain pending.
  - Source: `admin/src/components/features/channels/MessageMarkdown.tsx:81`; `admin/src/components/features/channels/AgentCardBlocks.tsx:75`.
  - Usability acceptance: No unsolicited requests from ordinary, streamed or card model prose; preserve authenticated attachments, reviewed inventories and intentional human sharing.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-29 — Live permission changes bypass content-cache reset**
  - Final Admin gate at585cc92f1: focused182/182 and ordinary2650/2650 unit tests passed0skip; typecheck11/11 passed on Maxis. Existing scoped browser evidence remains separate; frontend dummy DB supplies no PostgreSQL proof. Integrated source, required combined acceptance/CI still pending.
  - Priority / evidence: P2; Source-backed; narrow module check only. Owner: N-admin. Status: initial55539dad7 and follow-up326cb83c6 source integrated. Known legacy identity namespaces are sanitized without activating other accounts or changing drafts. Owner reports54focused unit/2render and desktop/phone cache journeys passed; latest Turbo/typecheck and combined CI acceptance pending.
  - Source: `admin/src/providers/AuthSessionProvider.tsx:331`; `admin/src/lib/read-query-cache.ts:97`.
  - Usability acceptance: Revoked cached content clears; unrelated valid data and normal navigation do not become blank or endlessly refetch.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-30 — Standalone documents lack Edit and History consumers**
  - Final Admin gate at585cc92f1: focused182/182 and ordinary2650/2650 unit tests passed0skip; typecheck11/11 passed on Maxis. Existing scoped browser evidence remains separate; frontend dummy DB supplies no PostgreSQL proof. Integrated source, required combined acceptance/CI still pending.
  - Priority / evidence: P2; Source-backed. Owner: N-admin. Status: checkpoint 9c3cd57d5 reviewed and integrated/pushed as 55539dad7. Owner local unit/UI/typecheck/headless evidence passed; combined integration and required CI acceptance remain pending.
  - Source: `admin/src/pages/DocumentWindowPage.tsx:31`; `admin/src/components/features/knowledge/KnowledgeWorkspace.tsx:224`.
  - Usability acceptance: Existing Edit/History and breadcrumb actions open the shared surfaces with correct Back behavior.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-31 — Retry after partial create/publish duplicates documents**
  - Final Admin gate at585cc92f1: focused182/182 and ordinary2650/2650 unit tests passed0skip; typecheck11/11 passed on Maxis. Existing scoped browser evidence remains separate; frontend dummy DB supplies no PostgreSQL proof. Integrated source, required combined acceptance/CI still pending.
  - Priority / evidence: P2; Source-backed. Owner: N-admin. Status: checkpoint 9c3cd57d5 reviewed and integrated/pushed as 55539dad7. Owner local unit/UI/typecheck/headless evidence passed; combined integration and required CI acceptance remain pending.
  - Source: `admin/src/components/features/knowledge/useKnowledgeMutations.ts:100`.
  - Usability acceptance: Retain created identity and unsaved text; retry exact publication without deleting or duplicating content.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-32 — Rapid board binding changes overwrite each other**
  - Final Admin gate at585cc92f1: focused182/182 and ordinary2650/2650 unit tests passed0skip; typecheck11/11 passed on Maxis. Existing scoped browser evidence remains separate; frontend dummy DB supplies no PostgreSQL proof. Integrated source, required combined acceptance/CI still pending.
  - Priority / evidence: P2; Source-backed. Owner: N-admin. Status: checkpoint 9c3cd57d5 reviewed and integrated/pushed as 55539dad7. Owner local unit/UI/typecheck/headless evidence passed; combined integration and required CI acceptance remain pending.
  - Source: `admin/src/pages/project/settings/BoardColumnsEditor.tsx:111`.
  - Usability acceptance: Multiple rapid selections survive delayed/reversed responses and remain visibly pending until saved.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-33 — Patch queue failure discards changes without rolling back all switches**
  - Final Admin gate at585cc92f1: focused182/182 and ordinary2650/2650 unit tests passed0skip; typecheck11/11 passed on Maxis. Existing scoped browser evidence remains separate; frontend dummy DB supplies no PostgreSQL proof. Integrated source, required combined acceptance/CI still pending.
  - Priority / evidence: P2; Source-backed. Owner: N-admin. Status: checkpoint 9c3cd57d5 reviewed and integrated/pushed as 55539dad7. Owner local unit/UI/typecheck/headless evidence passed; combined integration and required CI acceptance remain pending.
  - Source: `admin/src/hooks/usePatchQueue.ts:53`; `admin/src/components/features/channels/details/DetailsRoomForm.tsx:99`.
  - Usability acceptance: Displayed settings match confirmed saves after queued failure; retry remains clear and usable.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-34 — New-document draft identity collides across destinations**
  - Final Admin gate at585cc92f1: focused182/182 and ordinary2650/2650 unit tests passed0skip; typecheck11/11 passed on Maxis. Existing scoped browser evidence remains separate; frontend dummy DB supplies no PostgreSQL proof. Integrated source, required combined acceptance/CI still pending.
  - Priority / evidence: P2; Source-backed. Owner: N-admin. Status: checkpoint 9c3cd57d5 reviewed and integrated/pushed as 55539dad7. Owner local unit/UI/typecheck/headless evidence passed; combined integration and required CI acceptance remain pending.
  - Source: `admin/src/components/features/knowledge/PageEditor.tsx:124`.
  - Usability acceptance: Keep independent drafts per space/folder and restore the correct parent without losing existing drafts.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-35 — Production CSP blocks intended announcement video embeds**
  - Final Admin gate at585cc92f1: focused182/182 and ordinary2650/2650 unit tests passed0skip; typecheck11/11 passed on Maxis. Existing scoped browser evidence remains separate; frontend dummy DB supplies no PostgreSQL proof. Integrated source, required combined acceptance/CI still pending.
  - Priority / evidence: P2; Source-backed. Owner: N-admin. Status: checkpoint 9c3cd57d5 reviewed and integrated/pushed as 55539dad7. Owner local unit/UI/typecheck/headless evidence passed; combined integration and required CI acceptance remain pending.
  - Source: `infrastructure/docker/admin-nginx.conf:45`.
  - Usability acceptance: Approved video embeds render under production headers without broadening frame permissions unnecessarily.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-36 — Newsletter autosave loses latest edit or undo**
  - Final Admin gate at585cc92f1: focused182/182 and ordinary2650/2650 unit tests passed0skip; typecheck11/11 passed on Maxis. Existing scoped browser evidence remains separate; frontend dummy DB supplies no PostgreSQL proof. Integrated source, required combined acceptance/CI still pending.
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
  - Source8e1ab61e1 reviewed/integrated/pushed0fcd82012: named creation/configuration/appearance/bindings/activity, dashboard ingestion/sharing and knowledge space/page/history modules preserve shared access/context caches. Parent independently AST-compared all56 method/path pairs and handler bodies: identical, no omissions/additions. Three unrestricted exemptions removed; existing500-code-line cap now also applies to root lint policy. Owner four negative cap tests and changed-source lint pass. Formattinge5760e5a4 integrated35cb233fb after parent parsed-source comparison found all13 files identical. Owner frozen9b2977ae8 API build passed36/36 tasks,0cached,5m10s with concurrency1/max5GiB. Focused route-size gate passed45/45,0fail/skip,99s with35cached prerequisites on retained exclusive FedoraDB. Registration case exercised56 endpoints/auth-before-DB. Evidencebe00165a3 reviewed/integrated; all compiler/test children and owned55452 tunnel released, data/logs preserved. Scoped implementation verified; final combined CI pending.
  - Priority / evidence: P3; Maintainability observation. Owner: N-workflow. Status: exact three named legacy route exemptions resolved in integrated source; scoped compiled/runtime validation passed; final combined CI pending. Other grandfathered exemptions remain outside this item.
  - Source: `api/src/routes/agents.ts`; `api/src/routes/dashboards.ts`; `api/src/routes/knowledge-base.ts`; `eslint.config.js:638`.
  - Usability acceptance: Refactor only coherent responsibilities; size alone does not prove broken lint. Preserve endpoints and avoid mechanical helper dumping.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-40 — Voice-device credentials may use stale local authority**
  - Priority / evidence: Source-backed by implementation owner; verifier relies on local subject/epoch and role. Owner: N-identity. Status: coherent identity source series reviewed and integrated/pushed through 1dcf18c58 (base b65ad07d9 plus follow-ups). Changed-source lint and earlier prerequisites passed on Maxis; the new API/worker database gate, required worker rebuild and combined acceptance remain queued. No closure inferred from source integration.
  - Source: `api/src/services/voice/voice-device-credential.ts:192`.
  - Usability acceptance: Trace downstream Ledger/disclosure checks before changing behavior; valid voice pairing must remain functional.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-41 — Shutdown may not await in-flight maintenance sweeps**
  - Current verification (23:17 UTC): Workflow b7 build36/36, knowledge15/15 and worker19/19 passed on Maxis/exclusive Fedora DB. API92/93 had one new backlog fixture omission; corrected773 targeted approval12/12 passed0skip with35 cached prerequisites. Evidence b1d7d61ff integrated5a8e12405. Historical missing human proof remains preserved where applicable; combined CI pending.
  - Priority / evidence: Source-backed by implementation owner; timer stop does not await running sweep. Owner: N-workflow. Status: shutdown barrier checkpoint integrated in c8c8e4309; final focused validation remains pending.
  - Source: `API maintenance and shutdown paths`; `architecture report`.
  - Usability acceptance: Verify bounded drain and idempotent recovery; do not extend shutdown indefinitely.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: owner commit `9e7ecc595` reviewed and integrated/pushed as `c8c8e4309`. Final API gate remains unverified (last reported 45/46, zero skips); no accepted closure.

- [ ] **N-42 — App recovery fixed batch may starve later requests or abort on one error**
  - Final focused correction evidence: fresh transport73e90ca12 ->195501396 and evidenceb29bf7af3 ->9f84f7ee4 integrated. Corrected9/9 zero skips, APIbuild36/36 passed on Maxis/exclusive FedoraDB; whole gate194/197 plus targeted resolution retained, no fictional aggregate rerun. Owner explicitly released all compiler/test children.
  - Latest correction: 973db15b5 reviewed/integrated as 3420d6d7a; canonical isSelectedTeam rejects the truthy missing-team sentinel before recovery or connector metadata access. Owner narrow three-file Turbo gate passed 9/9, zero skips (36/36 tasks, 33 cached, 1m29.603s); final API build remains active. Spreadsheet transport fixture fidelity follow-up requested; overall acceptance remains open.
  - Concrete follow-up: boundary owner diagnosed truthy NO_SELECTED_TEAM_ID defeating a !teamId refusal in catalogue/recovery. Correcting with canonical isSelectedTeam and preserving missing-team negative plus valid-team positives. Existing issue scope; source checkpoint and narrow changed-dependency gate pending. Other frozen-gate failures were fixture predicates/reconnection after deliberate EOF, not newly established bypasses.
  - Priority / evidence: Triage; Unverified original fairness claim. Owner: N-boundaries. Status: saved-actor live-proof/team correction cdd436032 integrated6eaf4a705; coherent prepared-authority/selected-team probe follow-up25484382b source-reviewed and integrated8abf05206. Canonical opaque receipt rechecks subject/binding/epoch and expires; remote preparation precedes claim/grant locks. Selected team reaches manual, Apps, repair and worker probes, while absent-team and effective-user OAuth behavior remains explicit. Owner MCP probe gate11/11 passed on Maxis, zero skips, all19 build prerequisites cached; receipt/recovery API tests and full corrected API/worker gate remain queued. Original fairness and usability acceptance remain open.
  - Source: `App-connection recovery fixed batch of 200`; `architecture report`.
  - Usability acceptance: Older/newer requests progress fairly and one failure does not hide others; preserve live stuck records.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: agent 7a74cd57a incorporated as c6d75b467. API focused run was 93/102; corrected rerun and issue-specific acceptance remain pending. See the progress log and boundary verification guide for limitations.

- [ ] **N-43 — Designer tool metadata may be organisation-wide**
  - Final focused correction evidence: fresh transport73e90ca12 ->195501396 and evidenceb29bf7af3 ->9f84f7ee4 integrated. Corrected9/9 zero skips, APIbuild36/36 passed on Maxis/exclusive FedoraDB; whole gate194/197 plus targeted resolution retained, no fictional aggregate rerun. Owner explicitly released all compiler/test children.
  - Latest correction: 973db15b5 reviewed/integrated as 3420d6d7a; canonical isSelectedTeam rejects the truthy missing-team sentinel before recovery or connector metadata access. Owner narrow three-file Turbo gate passed 9/9, zero skips (36/36 tasks, 33 cached, 1m29.603s); final API build remains active. Spreadsheet transport fixture fidelity follow-up requested; overall acceptance remains open.
  - Concrete follow-up: boundary owner diagnosed truthy NO_SELECTED_TEAM_ID defeating a !teamId refusal in catalogue/recovery. Correcting with canonical isSelectedTeam and preserving missing-team negative plus valid-team positives. Existing issue scope; source checkpoint and narrow changed-dependency gate pending. Other frozen-gate failures were fixture predicates/reconnection after deliberate EOF, not newly established bypasses.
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
  - Current verification (23:17 UTC): Corrected identity API gate156/156 PASS,0fail/skip,36/36Turbo tasks35cached,2m25.842s on Maxis/exclusive602-migrated Fedora DB at ef5912e1a/source7f2354250. API typecheck36/36 passed on the same source, including actual worker/API checks; evidenceb478629be integratedf538ea3de. Required combined acceptance/CI pending.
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
  - Current verification (23:17 UTC): Corrected identity API gate156/156 PASS,0fail/skip,36/36Turbo tasks35cached,2m25.842s on Maxis/exclusive602-migrated Fedora DB at ef5912e1a/source7f2354250. API typecheck36/36 passed on the same source, including actual worker/API checks; evidenceb478629be integratedf538ea3de. Required combined acceptance/CI pending.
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
  - Final Admin gate at585cc92f1: focused182/182 and ordinary2650/2650 unit tests passed0skip; typecheck11/11 passed on Maxis. Existing scoped browser evidence remains separate; frontend dummy DB supplies no PostgreSQL proof. Integrated source, required combined acceptance/CI still pending.
  - Priority / evidence: P2; source-backed by implementation owner. Owner: N-admin frontend and N-boundaries API. Status: server checkpoints integrated; shared four-launcher frontend hook under parent source review. Authenticated Trello success/denial/replay browser gate passed per owner; final launcher rerun and API callback gate remain pending.
  - Source: `admin/src/pages/project/settings/ConnectSourceDialog.tsx:117`; `api/src/routes/board-sources/callback-page.ts:17`. Admin expects its own origin while API posts to its own origin; hosted/local split origins do not complete the UI refresh.
  - Usability acceptance: Legitimate provider completion returns to correct opener; reject foreign origins without stranding setup. Start returns `{authorizeUrl, callbackOrigin, state}` and completion carries `{source:'nessie-board-source', ok, state}`; exact popup, origin and attempt must match before authorized refetch. Provider callback routes need public metadata while retaining state/provider verification. One shared configured admin-origin resolver must drive the callback target and existing MCP flow.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.
  - Integration checkpoint: agent 7a74cd57a incorporated as c6d75b467. API focused run was 93/102; corrected rerun and issue-specific acceptance remain pending. See the progress log and boundary verification guide for limitations.

- [ ] **N-55 — Authenticated upload helpers may accept insufficiently constrained paths**
  - Final Admin gate at585cc92f1: focused182/182 and ordinary2650/2650 unit tests passed0skip; typecheck11/11 passed on Maxis. Existing scoped browser evidence remains separate; frontend dummy DB supplies no PostgreSQL proof. Integrated source, required combined acceptance/CI still pending.
  - Priority / evidence: Unconstrained helper source confirmed; all traced consumers intend root-relative API paths, no remote exploit established. Owner: N-admin. Status: checkpoint 9c3cd57d5 reviewed and integrated/pushed as 55539dad7. Owner local unit/UI/typecheck/headless evidence passed; combined integration and required CI acceptance remain pending.
  - Source: `Admin architecture extended report`; `upload helpers`.
  - Usability acceptance: Bearer credentials stay at approved origin/path while legitimate upload endpoints work.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **N-56 — Native recovery redirects may be insufficiently constrained**
  - Final Admin gate at585cc92f1: focused182/182 and ordinary2650/2650 unit tests passed0skip; typecheck11/11 passed on Maxis. Existing scoped browser evidence remains separate; frontend dummy DB supplies no PostgreSQL proof. Integrated source, required combined acceptance/CI still pending.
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
  - Final Admin gate at585cc92f1: focused182/182 and ordinary2650/2650 unit tests passed0skip; typecheck11/11 passed on Maxis. Existing scoped browser evidence remains separate; frontend dummy DB supplies no PostgreSQL proof. Integrated source, required combined acceptance/CI still pending.
  - Priority / evidence: P2; N-admin reports source confirmation and headless Chromium request exhaustion. Owner: N-admin. Status: checkpoint 9c3cd57d5 reviewed and integrated/pushed as 55539dad7. Owner local unit/UI/typecheck/headless evidence passed; combined integration and required CI acceptance remain pending.
  - Source: `admin/src/providers/useContentMutation.ts`; `NewsContent` mark-read effect depends on the recreated callback.
  - Usability acceptance: Reading an announcement makes its intended request once; normal mutation feedback, account/team changes and live revocation retain current generation guards. Reuse the shared hook rather than special-casing the announcement.
  - Closure evidence: pending pushed fix, stable-callback/context-change tests, headless announcement verification, source review and integration.

- [ ] **N-60 — Lost document-create response or editor remount can duplicate a document**
  - Final Admin gate at585cc92f1: focused182/182 and ordinary2650/2650 unit tests passed0skip; typecheck11/11 passed on Maxis. Existing scoped browser evidence remains separate; frontend dummy DB supplies no PostgreSQL proof. Integrated source, required combined acceptance/CI still pending.
  - Current verification (23:17 UTC): Frontend82b46d2e0/f9ebc928f reviewed and integrated/pushed6866e72f6/ada76a6b1. Durable original UUID/input, authenticated receipt, exact pending-command/CAS recovery and location-only move are wired. Owner26 unit+7draftUI PASS0skip, controlled HTTP real KnowledgeProvider/editor1280/390 lost response/reload/new words/quota journeys PASS; parent inspected restored mobile words and desktop quota evidence. Seven real server HTTP creation/move/publication cases passed atb7. Latest Admin Turbo/typecheck and combined CI pending.
  - Priority / evidence: P2; Source-confirmed by admin owner and parent request-path review. Owner: N-workflow API/knowledge and N-admin draft/editor. Status: server dfd0dd8ef plus corrected43a23e727 reviewed/integrated7e80a88b8/7d81e59b5. Receipt GET now takes the same scoped operation lock as POST, with deferred commit/rollback regressions. Source hold resolved; exclusive605 migrations passed, build and real database/HTTP gate running, frontend recovery pending. Admin strict durable-write preparation has seven local UI tests passed but is not API-wired. Explicit successful durable acknowledgement is required before POST, scoped to creation recovery; preserve current text/key and existing error/retry on failure, never mint another key. Full lost-response/remount and N68 deferred-ACK coverage remain pending.
  - Source: `admin/src/facades/knowledge/hooks.ts:useCreateKnowledgePage` posts without a creation operation identity; `api/src/routes/knowledge-base.ts` invokes `provider.createPage` on each admitted POST; `CreatePageInput.id` is internal-only. N-31's new acknowledged-page recovery currently lives in a mounted provider ref.
  - Usability acceptance: A lost create response and later retry/remount recover the same authorized document. Concurrent same-operation requests cannot duplicate it; changed payload or scope cannot reuse an unrelated result. Preserve drafts and existing documents, live authorization on replay, and the prohibition on arbitrary client-selected page IDs.
  - Implementation direction: Reuse existing idempotency primitives where suitable; agree a scoped operation identity and payload fingerprint across API and persisted scoped drafts. Server ownership is workflow/knowledge; frontend ownership stays admin. This is separate from N-31's acknowledged-create/publish-failure recovery.
  - Agreed draft contract: existing create POST accepts UUID Idempotency-Key and retains PageRecord response. GET `/api/knowledge-base/spaces/:spaceId/page-creations/:key` returns currently authorized page plus creation key/contentHash/parentPageId/createdRevision/createdVersionId. Exact parsed-body replay returns the existing page; changed body returns KNOWLEDGE_CREATION_CONFLICT with authorized details only, known missing/deleted result returns KNOWLEDGE_CREATION_GONE. Absent receipt is 404 KNOWLEDGE_CREATION_NOT_FOUND, after scoped GET/POST convergence; retained missing/deleted result is 410. Fingerprints use shared canonical JSON; contentHash excludes tree position/parent. Receipt and page must commit atomically, with durable retry retention. Current-page revision must not silently authorize overwriting another writer when applying newer local words.
  - Closure evidence: pending scoped commits, atomic/replay/conflict and cross-scope tests, headless lost-response/remount recovery, parent integration and required CI.

- [ ] **N-61 — Core-document stale update can commit partial writes before staged-file cleanup**
  - Current verification (23:17 UTC): Knowledge15/15 PASS0skip atb7 now includes rollback/native-core/shared-attachment overlap and invalid/deleted private-owner preservation. Source already integrated; workflow evidence b1d7d61ff integrated5a8e12405. Remaining boundary API gate and combined CI pending.
  - Priority / evidence: P2; Source-confirmed by parent and boundary owner; concurrent runtime reproduction pending. Owner: N-boundaries, preserving N-workflow page/publication locks. Status: correction and focused regressions assigned.
  - Source: `packages/knowledge/src/agent-core-migration.ts:updateAgentCoreDocuments` inserts versions and advances roles, then returns stale from inside the transaction when a later compare-and-swap fails. `agent-core-write.ts` treats stale as failure and deletes staged attachments. Native human core editing/restoration is permitted by `native-version-writer.ts`.
  - Usability acceptance: Both core documents update atomically or neither changes; a stale/conflicting edit keeps prior documents and bytes readable. Human editing and restore stay available. No committed attachment may be removed by failure cleanup.
  - Implementation direction: Lock existing mapped pages in stable order before attachment claims, reload mappings after locks, throw on any post-write compare-and-swap loss and translate stale only after rollback. Coordinate lock order with N-51 and exact publication with N-15.
  - Closure evidence: pending scoped commits, deterministic second-role conflict/rollback and concurrent native-writer tests, retained-byte evidence, integration and required CI.

- [ ] **N-62 — Shared document move hook omits the API's required position**
  - Final Admin gate at585cc92f1: focused182/182 and ordinary2650/2650 unit tests passed0skip; typecheck11/11 passed on Maxis. Existing scoped browser evidence remains separate; frontend dummy DB supplies no PostgreSQL proof. Integrated source, required combined acceptance/CI still pending.
  - Current verification (23:17 UTC): Frontend82b46d2e0/f9ebc928f reviewed and integrated/pushed6866e72f6/ada76a6b1. Durable original UUID/input, authenticated receipt, exact pending-command/CAS recovery and location-only move are wired. Owner26 unit+7draftUI PASS0skip, controlled HTTP real KnowledgeProvider/editor1280/390 lost response/reload/new words/quota journeys PASS; parent inspected restored mobile words and desktop quota evidence. Seven real server HTTP creation/move/publication cases passed atb7. Latest Admin Turbo/typecheck and combined CI pending.
  - Priority / evidence: P2; Source-confirmed by admin owner and parent; real-API browser reproduction pending. Owner: N-workflow API/knowledge and N-admin shared move hook. Status: dfd0dd8ef reviewed/integrated7e80a88b8 adds omitted-position append under the shared tree lock, preserves explicit reorder, and guards same-parent no-op with revision/core checks. Real-route concurrent-append and stale-revision tests authored; current workflow gate pending.
  - Source: `admin/src/facades/knowledge/finder-hooks.ts:useMovePages` posts only parentPageId; `api/src/contracts/knowledge-base.ts:MoveKnowledgePageBodySchema` requires position, consumed by the move route. Ordinary page PATCH strips parentPageId, so N-60 recovery cannot silently move via update.
  - Usability acceptance: Ordinary folder moves and explicit reorder both work, retain revision/team/share/destination checks and preserve the selected destination on recovery. Do not guess append position from a partial client list or duplicate the move implementation.
  - Implementation direction: Reconcile explicit-position versus server-derived append semantics with the existing provider, then reuse the corrected shared move hook during acknowledged document recovery.
  - Closure evidence: pending scoped commits, real-route movement/order/conflict/authorization regressions, headless normal move and edited recovery, integration and required CI.

- [ ] **N-63 — Native restore and core-document updates acquire shared locks in opposite order**
  - Current verification (23:17 UTC): Knowledge15/15 PASS0skip atb7 now includes rollback/native-core/shared-attachment overlap and invalid/deleted private-owner preservation. Source already integrated; workflow evidence b1d7d61ff integrated5a8e12405. Remaining boundary API gate and combined CI pending.
  - Priority / evidence: P2; Runtime-reproduced by N-boundaries on Maxis with its isolated PostgreSQL database: deterministic native-restore/core overlap returned PostgreSQL 40P01 (10 tests passed, one failed, zero skipped). Owner: N-boundaries. Status: prior policy/page/attachment correction integrated and owner knowledge11 passed deterministic native/core cases. Related create-path inversion now corrected in dfd0dd8ef/43a23e727, integrated7d81e59b5: inherited actual-owner policy prelock, held/revalidated space, and native-create/shared-attachment overlap regression. New runtime gate and combined acceptance remain pending. Owner found a source-invariant edge: create prelookup filters agent by organisation, while canonical index lookup follows the inherited private UUID without that filter, so an invalid foreign-org reference can acquire a policy lock late. Corrections1400b45ab and20105af6c reviewed and integrated/pushed as4667d5f22 anda4cf2ed2b: reject missing/foreign private owner before claims, then revalidate existence/current organisation from the held owner row after policy wait. Same-org overlap and deletion-during-wait regressions are authored but not yet run. No new exploit claim or issue ID.
  - Source: Core update acquires the agent tool-policy advisory lock before mapped page rows; the native version/restore path holds a page row before entering a callback requiring that advisory lock. This is separate from N-61 partial commits and related to N-51 attachment ordering.
  - Usability acceptance: Normal human restoration and agent updates can overlap without deadlock or losing either side's existing data; stale edits remain explicit and retryable. Preserve the failing concurrency test and historical records.
  - Implementation direction: Establish and enforce one shared policy/page/attachment lock order across both writers and callbacks; do not conceal the inversion with retries or remove the overlap test.
  - Closure evidence: pending corrected scoped commit, passing deterministic overlap/rollback/attachment tests, integration and required CI.

- [ ] **N-64 — StrictMode effect replay clears hydrated product reads**
  - Final Admin gate at585cc92f1: focused182/182 and ordinary2650/2650 unit tests passed0skip; typecheck11/11 passed on Maxis. Existing scoped browser evidence remains separate; frontend dummy DB supplies no PostgreSQL proof. Integrated source, required combined acceptance/CI still pending.
  - Priority / evidence: P2; N-admin reproduced a reload with held board requests losing hydrated entries; parent confirmed source path. Owner: N-admin. Status: 619d951c6 reviewed/integrated326cb83c6. Owner54focused unit/2render and desktop/phone held-board reload journeys passed0skip on Maxis. Parent inspected phone cached-board screenshot and lifecycle source; final Turbo/typecheck and combined CI pending.
  - Source: `admin/src/providers/TeamQueryProvider.tsx` render-time cache activation and ordinary effect cleanup `client.clear()`; `admin/src/lib/read-query-cache.ts` same-scope activation early return.
  - Failure: React StrictMode replays effect cleanup after render-time hydration, clearing the query client; the next setup does not hydrate again and the same scope prevents reactivation. Saved product reads fail to appear while their network refresh is pending. This is distinct from UOA-owned projection retirement in N-03/N-29.
  - Usability acceptance: unchanged-owner effect replay and reload retain authorized product reads; real logout/account/team retirement still synchronously clears/fences old state and subscriptions. Preserve drafts and sanitized product bytes, without restoring durable identity projections or claiming a fully offline directory.
  - Closure evidence: parent source-confirmed; owner browser reproduction reported. Focused lifecycle/retirement tests, headless before/after evidence, reviewed checkpoint, integration and required CI pending.

- [ ] **N-65 — Cold Channels sidebar reports empty data while reads are pending**
  - Final Admin gate at585cc92f1: focused182/182 and ordinary2650/2650 unit tests passed0skip; typecheck11/11 passed on Maxis. Existing scoped browser evidence remains separate; frontend dummy DB supplies no PostgreSQL proof. Integrated source, required combined acceptance/CI still pending.
  - Priority / evidence: P2; source-confirmed by parent during N-admin browser verification. Owner: N-admin. Status: 619d951c6 source integrated326cb83c6; corrected scoped browser evidence in caf1753ba integrated760b56667. Parent inspected settled screenshot with both actual sidebar Retry controls and main lookup error. Owner headless recovery and exact3157 focused164/full2631unit plus11-task typecheck passed on Maxis; combined integration/CI acceptance remains pending.
  - Source: `admin/src/layouts/admin-shell/channels-menu/buildChannelsMenuModel.tsx` sets projects/channels items to status ready and derives empty notes from fallback arrays without query state.
  - Usability acceptance: distinguish pending, failed and successfully empty canonical reads. Preserve current navigation and retry recovery; show no false empty organisation/team and no stale identity fallback.
  - Closure evidence: parent source review and owner observation; focused model/render checks, held-network/error/recovery desktop and phone journey, checkpoint/integration and required CI pending.

- [ ] **N-66 — Assigned tickets appear unassigned while a human name is unresolved**
  - Final Admin gate at585cc92f1: focused182/182 and ordinary2650/2650 unit tests passed0skip; typecheck11/11 passed on Maxis. Existing scoped browser evidence remains separate; frontend dummy DB supplies no PostgreSQL proof. Integrated source, required combined acceptance/CI still pending.
  - Priority / evidence: P2; source-confirmed presentation defect exposed by identity-cache retirement. Owner: N-admin. Status: 619d951c6 reviewed/integrated326cb83c6; stable assignee reference preserves neutral localized assignment until canonical name returns. Owner focused rendering and delayed-name browser checks passed; parent inspected phone pending-assignee screenshot. Exact3157 focused164/full2631unit and11-task typecheck passed on Maxis; combined acceptance pending.
  - Source: `admin/src/components/features/projects/kanban/ticket-meta.tsx` TicketAssigneePill accepts name/delegation/provider display but ignores stable assigneeUserId and maps a null name to Unassigned.
  - Usability acceptance: a present assignee reference stays visibly assigned while canonical name hydration is pending; use localized neutral wording, restore the current authorized name when available, and preserve genuinely unassigned, delegated and provider-person cases. Never persist a duplicate identity to fix the label.
  - Closure evidence: source review complete; focused presentation checks, headless delayed-name recovery evidence, checkpoint/integration and required CI pending.

- [ ] **N-67 — Main channel pane presents an empty conversation when channel lookup fails**
  - Final Admin gate at585cc92f1: focused182/182 and ordinary2650/2650 unit tests passed0skip; typecheck11/11 passed on Maxis. Existing scoped browser evidence remains separate; frontend dummy DB supplies no PostgreSQL proof. Integrated source, required combined acceptance/CI still pending.
  - Priority / evidence: P2; owner screenshot observation during controlled channel-directory 503; parent source confirmed missing prerequisite state propagation and null-channel Members action. Owner: N-admin. Status: caf1753ba source reviewed/integrated760b56667. Existing shared lookup boundary retains workspace hooks/draft/route and withholds false-empty conversation/roster while loading or failed. Owner focused render1pass0skip and desktop/phone headless recovery passed with preserved unsent draft and zero message POSTs. Parent reviewed source and settled failure screen; exact3157 focused164/full2631unit and11-task typecheck passed on Maxis; combined acceptance pending.
  - Source: `admin/src/components/features/channels/workspace/useChannelWorkspaceScope.ts` discards direct lookup query state; `ChannelWorkspace.tsx` renders conversation with absent activeChannel; `ChannelHeader.tsx` null type passes the non-DM Members predicate. Feed empty state must account for unresolved channel prerequisites.
  - Usability acceptance: use the existing loading/error/retry presentation while the selected channel is unavailable, preserve draft and route, recover the real conversation after retry, and retain genuine empty-thread behavior. Do not report zero members or no messages as established data during failure.
  - Closure evidence: controlled browser observation plus parent source review; exact route/direct-query reproduction, focused and headless recovery tests, reviewed checkpoint/integration and required CI pending.

- [ ] **N-68 — Late document-save acknowledgement discards newer edits or closes another editor**
  - Final Admin gate at585cc92f1: focused182/182 and ordinary2650/2650 unit tests passed0skip; typecheck11/11 passed on Maxis. Existing scoped browser evidence remains separate; frontend dummy DB supplies no PostgreSQL proof. Integrated source, required combined acceptance/CI still pending.
  - Current verification (23:17 UTC): Fix931c58f95 integrateda5ba20485; held-save new typing/scope/cancel/reopen/edit/unchanged-success journeys passed1280/390, including real Platform Skills router. Parent reviewed runtime and sampled fixed editor images. Followup durable recovery integrated6866e72f6. Latest Admin typecheck/combined CI remain pending.
  - Priority / evidence: P2; source-confirmed by owner and parent; owner reproduced through the real PageEditor in headless Chromium: hold save, type newer unsent words, release acknowledgement, and the actual title becomes empty. Failing assertion and external N68-before-late-ack-cleared.png preserved; parent inspected the cleared real-editor screenshot. Owner: N-admin, coordinated with N-workflow N-60 receipt contract. Status: scoped inner-editor lifecycle and authored-snapshot/owner guards being implemented; no fix pass yet.
  - Source: `admin/src/components/features/knowledge/PageEditor.tsx:197` awaits onSubmit then unconditionally clears the draft; fields/location/cancel remain usable while pending. `useKnowledgeMutations.ts:94` captures an editor, awaits create/update, then navigates/closes without checking current editor ownership or the current authored snapshot. Create-mode `KnowledgeEditorPane` also reuses its editor across draft scopes.
  - Failure: a delayed save can acknowledge an older submitted snapshot while newer words or another editor are current, then clear/close that newer work. This differs from N-60 duplicate creation after lost response/remount.
  - Usability acceptance: preserve edits made during save and unrelated draft destinations; only clear, close or navigate for the still-owning editor and unchanged submitted snapshot. A successful create receipt binds later edits to that same page; an unknown create outcome must resolve its original receipt before applying changed content. Preserve ordinary successful saves, cancel/reopen and explicit retries without freezing all typing or cancelling/deleting durable work.
  - Closure evidence: pending deferred-acknowledgement tests for create/edit, new text, scope change/cancel/reopen and unchanged success; local headless recovery evidence, scoped checkpoint, parent integration and required CI.

## UnlikeOtherAuthenticator issues

- [ ] **U-01 — User access tokens contain live domain backend bearer**
  - Access-policy correction runtime1244f230 reviewed/integrated0e387f4e: actual PG assignment/lifecycle race passes with both commits/contiguous revisions, APItypecheck passes. Five admission cases also passed; aggregate6PASS1FAIL108.11s, later files unrun. Invite expiry fixture blocked fresh-member FK insertion after a valid claim, not the pre-claim recheck; correctededa87af3 integrated901fbb9f holds existing membership row before decisionNow refresh, preserving401/400 policy and nonconsumption assertions. Original failed schema retained. Recovery469aef02 integrated42691805 targets owned55460/audit-schema only and retries supported lifecycle on original no-domain-role subject, preserves prior outbox/member and checks next revision; authored/unrun. Bounded corrected expiry/original retry continuation was queued, but exec89149 subsequently exited1 with an automatic safety-review rejection before further result. No retry/bypass was attempted; those checks remain unrun and no aggregate acceptance is claimed. Independent Nessie work continues.
  - Completed server-free result3ab64f90 reviewed/integratedbe9d9bcd:419files/2762testsPASS,154files/771database-backed testsSKIP,425.99s/exit0, one3072MiBworker on Maxis. Parent checked final summary; skips are excluded from PG acceptance and no113-writer closure. Production inputs remained8720163e corrections; stale profile fake now passes. Source50dc078a integratede4bf6302 updates only existing product-policy race authenticated stable ClientDomain ID, all assertions retained; PG result pending. No repeat full suite needed.
  - Fixture/evidencee79add7c reviewed/integrated44b4c329: ownership-scope organisation.findMany added to the profile route fake; all assertions and production guards retained. Build passed, prior unit run474PASS/1FAIL146.01s preserved; corrected runtime still pending. Owner subsequently launched another complete server-free suite despite queued scoped-only guidance; latest log reports active, not aggregate acceptance. No additional broad rerun authorized. Avatar testdaffec0b/768adf06 integrateddfea1762/199251e9 replaces the unrun exact-expiry assumption with actual epoch revocation while upload waits on canonical user lock; asserts401/noavatar/onlyepoch event. This remains authored/unrun and does not establish original-subject assertion PUT/DELETE or expiry-after-wait acceptance; those N03 gaps remain open.
  - Registration/social/private-factor source2a98d765/9a6d9681 reviewed/integrated3ad7ba10/ca303bc6: actual placement and enclosing rollback, owner-only social profile invalidation, private TOTP counter concurrency, factor disable/reset rollback, lifecycle-only proof and existing-account email password/name HTTP invalidation assertions. All ten authored cases remain unrun. Owner reports correction build passed and another full unit suite active before access-policy PG rerun; parent queued no further broad/default suites, prioritize bounded corrected race and remaining already-assigned avatar contract. Latest owner log: unit run stopped after474passes on stale profile-route fixture missing ownership lookup; no aggregate pass. Parent explicitly queued failing-fixture-only rerun then corrected access-policy PostgreSQL race, no further full suite. Final UOA child release and scope acknowledgement pending.
  - Admission/delegation evidence31226a10 reviewed/integratedbebd0d15: six files22/22PASS242.19s on Maxis/owned FedoraPG, one worker3072MiB. Actual RS256 issuance versus mapping creation/deletion/disable, password reset3, 2FA reset2, optional canonical name4, action-bound verification7 and social selection3 pass. New invite suspension/unsupported-role assertions60d605ba integrated56b50946 remain unrun. Separate access-assignment race9ad0bf24 integrated7cf457f7 reproduced40P01 user-before-policy inversion; evidence96504e37 integrated0cda86fb retains failed schema and passing APItypecheck. Correction8720163e integrated47500c62 takes shared policy before canonical user in the exported assignment entry, preserving lifecycle checks and directory mutation. Corrected runtime and normal retained-record retry remain pending; no full113-writer acceptance or issue closure.
  - Org/team followups3da5d3cf/55486dbf/2ccfc7ba/f6db2ea8 reviewed/integrated: signed backend-management opt-in is confined to the new fixture; nonexistent Group.slug removed, production guards unchanged. Actual APItypecheck passes; four PG/TCP cases pass org/default-team provisioning/update, org member restoration/group cleanup, team role/status changes and self-join, then ownership test failed its newly assumed automatic grant invalidation. Parent checked directory-provisioning contract and grant/credential guards: current canonical owner controls grant mutation, existing exact-org consent is checked independently on reads. Revised test preserves consent and strengthens former-owner403/new-ownerrevoke200/subsequentread403; runtime pending, no production authorization change. New six-case invite/team-avatar/admission rollback/quota/expiry test source reviewed but unrun; failed schemas preserved. No aggregate113-writer acceptance.
  - Retained placement recovery749d7332 reviewed/integrated2f90cfb4: original failed user/products complete normal concurrent authorization/token exchange1/1PASS3.56s, one org/team/member set, no reseeding/reset/manual repair. New org/team writer and delegation race fixtures reviewed/source integrated, runtime acceptance pending. Strengthened three-org runtime exposed missing ownership-only profile PATCH invalidation (60e4ac52->488b0ba4). Correction272ef2ed->27be778a reuses complete membership-plus-ownership resolver under exclusive user lock before sorted org locks; fixture68ad0719->170eb543 preserves assertions. Evidence3fc43694->e72a173f: actual APIbuild+21focusedchecks PASS; seven real-PG/TCP writer cases now PASS across ownership-only/membership-only/combined scopes. Next org/team test failed correctly at backend-disabled signed fixture401; remaining selected files did not run, owner corrects test config only. Failed schemas retained; no full113-writer acceptance.
  - Placement correction691934e1 now has passing actual API TypeScript build and8/8 real PostgreSQL cases across3files,152.75s on Maxis: two-product contention, email GET/POST placement and rollback, four membership/code races. Parent checked log totals;39642de5 reviewed/integrated/pushed5448bb0f. Retained-record retry first failed before writes because email was not a unique Prisma selector; same commit corrects findUniqueOrThrow to findFirstOrThrow without record resets. Normal retained retry evidence is now integrated as2f90cfb4; final resource release remains pending explicit acknowledgement. Remaining writer coverage stays open.
  - First-placement integration found a real shared-to-exclusive canonical-user lock upgrade deadlock at749709b2:9passed/1failed, five later files unrun,199.46s on Maxis/owned PostgreSQL. Evidenceeca71c4a reviewed/integratedbee58cf4; failed schema and original user/products retained. Source691934e1 reviewed/integrated0df4eba8: take exclusive canonical-user lock before placement serialization, observe the actual exclusive waiter in the regression, and retry retained records through normal authorization/exchange without reseeding or deleting. Runtime proof remains pending; no checkbox closure. Fresh Maxis28.8GiBfree/2%CPU and Fedora7178MiBavailable/load0.23 observed before queued continuation of the existing single API reservation, conditional on prior child exit; queue acknowledgement is not execution acknowledgement.
  - Latest complete unit/source verification: frozen76790e42 passes397files,2661tests with3existing skips,242.31s/exit0 on Maxis, one worker/3072MiB and no database configured. Parent checked the recorded summary and reviewed749709b2, integrated/pushed9ee9e19a. This validates unit/source behavior after group repair, not the remaining113-writer runtime contract. Subsequent bounded batch passed email first-placement3, email-verification5 and social binding1, then failed the concurrent placement test as recorded above; remaining five files did not run. U01 and N03 remain open.
  - Reviewed/integrated/pushed correctionc6c1e366->7aa5739c plus1e25dd87->9b44dab4: post-lock exact-org membership/current lifecycle check, schema-pinned tenant-bound SECURITY DEFINER boolean guard and older-writer INSERT/key-change trigger. Forward migration207 repairs orphaned/REMOVED grants with policy/user/org ordering and atomic invalidations, retaining DEACTIVATED metadata and failed records. Existing team response joinPolicy/icon fields restored. Build/13focused units passed; evidence d540e4f5->7bcf152d verifies fresh200-to207 upgrade44.01s. Corrected real uoa_app/TCP/RLS writer gate7/7 passed61.16s, including observed race, tenant confinement, deleting-subject/old-writer refusal and outage rollback;73338de9->13cbf6b6. Original failed grant repaired by normal206-to207 migration, old events and REMOVED membership preserved, one repair event added, repeat deploy idempotent;1/1PASS3.31s,a2ac1103->50c25836. Concrete group defect verified fixed; full U01 acceptance remains open.
  - U1 writer gate at cb7e0697 settled3pass1fail/4 on Maxis/realPG/TCP/RLS,57.82s; evidencee1220668 reviewed/integrated9bef05c6. Cross-org profile/avatar/epoch invalidation, seven group mutation events and tenant-RLS rollback pass. It reproduced an org-removal/group-insertion race: addGroupMember relies on membership checked before waiting on the canonical lock. Same API owner is correcting locked revalidation and an older-writer database guard, with transactional repair events. Original failed schema/row/event preserved; runner/listener completed, final all-child release confirmation requested. Correction and retained-record repair subsequently passed as recorded above; existing113-writer coverage remains open. No new issue or closure inferred.
  - Corrected rollout gate832c4eca integrated6f9d7031: all17 checks pass(5actual pre-audit/current-reader PostgreSQL cases plus12 rollout units),62.83s/exit0 on Maxis. Final revoked-pairing refusal and nonconsumption passed; no production cutover or credential rotation. Earlier4/5 failure remains historical evidence, not current failure.
  - Latest verified gates:4b42fe97 integrated58c2354a records19 lifecycle plus5 real-PG dependency-refusal cases and1 structural guard PASS(25total),357.97s on Maxis/ownedFedoraPG. Scale completes26subjects/250audit rows/contiguous revisions/final terminal event in155.313s, unchanged15s production transactions. Mixed actual old/new reader gate83c48d37 integratedd458981a:4PASS1fixtureFAIL; exact config/domain mismatches passed before wrong secret FK blocked revocation assertions. Fixturef1d1a448 integrated19f83ccd corrects domainId/deactivatedAt, no production changes; corrected final case pending.
  - Mixed-reader regression d6541be9 reviewed/integrated0383c38e: extracts actual pre-audit0bd21cb7 refresh service and tests old/new rotation/replay, independent debug sessions/revoke, stable-mode legacy refusal, bridge reading stable rows, exact config/domain and revoked pairing. Existing production code unchanged; PostgreSQL execution pending after the frozen lifecycle run. This supplements the already-passed pre-deployment reader-floor shell guard.
  - Latest lifecycle evidence: 5b9c347f passed14 cases and resolved begin-deletion within the unchanged15s production budget, but the multi-stage scale case exceeded its60s end-to-end allowance; four later cases and refusal/source files did not run. Evidence698797f3 integratedaede4421. Test-only1391d4d0 integrated7ef1ebb2 permits240s and adds explicit owned-database retained-job continuation through natural lease expiry; no lease/progress edits or cleanup. Retained recovery passed at1391d4d0: one real-PG test93.85s, six normal service calls completed all26 subjects from8/26, preserved/scrubbed250audit rows and unchanged terminal directory cursor; evidencea6cd0ced reviewed/integrated. Full lifecycle/refusal now passes as recorded above;113-writer coverage and combined acceptance remain pending.
  - Upgrade evidence57d95a7b integratedbb5b7c5a: real PostgreSQL pinned200-migration baseline plus6 current migrations passed, preserving legacy identity/membership/avatar with no invented exact-org provenance/outbox revisions; pronoun constraint and first atomic event verified. Separate lifecycle/refusal validation remains pending; this does not establish full113-writer acceptance.
  - Priority / evidence: P1; Source-backed. Owner: U-api. Status: cumulative API source through b95098a6 reviewed and integrated/pushed with the Admin series. Pinned focused evidence is recorded below; corrected default harness at5de6df8c now passes2661tests across397files with3existing domain-role skips and Auth assets/SSR build PASS. Real PostgreSQL race/upgrade coverage, combined acceptance and required CI remain pending.
  - Source: `API/src/services/domain-secret.service.ts:127`; `API/src/routes/auth/token-exchange.ts:225`; `API/src/services/token-signing.service.ts:31`; `API/src/services/refresh-token.service.ts:208`.
  - Usability acceptance: Replace secret claim with non-secret identity, test refresh and relying products, and plan exposure cleanup/rotation without silently breaking sign-in.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

  - Rollout review22:49: cd3514c7 removes request-path family conversion and adds bridge/stable storage separation plus CLI reader-floor checks. Parent holds acceptance: deploy-main accepts stable mode via enum validation alone; stable writers can emit incompatible IDs before pre-bridge readers retire, whereas the CLI check happens only at later cleanup. Queued enforced compatible-reader floor before stable writer/traffic activation and staged-transition regression. No production action was performed. Owner reports fa539978 API/shared builds, Prisma validation/generation and all206 migrations passed on an isolated Fedora database; serial runtime/RLS gate is active, not accepted complete.

- [ ] **U-02 — Website password login ignores enabled authentication methods**
  - Priority / evidence: P1; Source-backed. Owner: U-api. Status: cumulative API source through b95098a6 reviewed and integrated/pushed with the Admin series. Pinned focused evidence is recorded below; corrected default harness at5de6df8c now passes2661tests across397files with3existing domain-role skips and Auth assets/SSR build PASS. Real PostgreSQL race/upgrade coverage, combined acceptance and required CI remain pending.
  - Source: `API/src/routes/auth/login.ts:73`.
  - Usability acceptance: Disabled methods are refused; configured password/social paths and second-factor completion remain usable.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-03 — Email login code is not bound to originating client and method policy**
  - Priority / evidence: P1; Source-backed. Owner: U-api. Status: cumulative API source through b95098a6 reviewed and integrated/pushed with the Admin series. Pinned focused evidence is recorded below; corrected default harness at5de6df8c now passes2661tests across397files with3existing domain-role skips and Auth assets/SSR build PASS. Real PostgreSQL race/upgrade coverage, combined acceptance and required CI remain pending.
  - Source: `API/src/services/login-code.service.ts:109`; `API/src/routes/auth/auth-verify-code.ts:66`.
  - Usability acceptance: Reject reuse across clients/configs; legitimate email-code login and approved presentation-only config variants succeed.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-04 — Native password login skips bans and email allowlists**
  - Priority / evidence: P1; Source-backed. Owner: U-api. Status: cumulative API source through b95098a6 reviewed and integrated/pushed with the Admin series. Pinned focused evidence is recorded below; corrected default harness at5de6df8c now passes2661tests across397files with3existing domain-role skips and Auth assets/SSR build PASS. Real PostgreSQL race/upgrade coverage, combined acceptance and required CI remain pending.
  - Source: `API/src/routes/oauth/login.ts:79`; `API/src/services/ban-policy.service.ts:100`.
  - Usability acceptance: Blocked users cannot obtain codes; authorized native users retain normal factors, callbacks and app revision checks.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-05 — Wrong email-code attempt counter rolls back on failure**
  - Priority / evidence: P2; Source-backed. Owners: U-api and U-admin. Status: fd54d5fa separates current account lifecycle status from independent membershipStatus (active/deactivated/removed), avoiding one masking the other. Parent reviewed the projection contract; owner reports seven focused cases passed. Existing Members surface must render both meanings; assigned to the same U-admin CLI owner after its prior validation completed. API integration, frontend correction/browser proof and combined checks remain pending.
  - Source: `API/src/services/login-code.service.ts:171`; `API/tests/unit/login-code.service.test.ts:176`.
  - Usability acceptance: Failed guesses exhaust intended limit; a legitimate retry/resend remains predictable and transaction tests cover persistence.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-06 — Open self-join restores a removed team administrator role**
  - Priority / evidence: P1; Source-backed. Owner: U-api. Status: cumulative API source through b95098a6 reviewed and integrated/pushed with the Admin series. Pinned focused evidence is recorded below; corrected default harness at5de6df8c now passes2661tests across397files with3existing domain-role skips and Auth assets/SSR build PASS. Real PostgreSQL race/upgrade coverage, combined acceptance and required CI remain pending.
  - Source: `API/src/services/team.service.members.ts:356`; `API/src/services/team.service.members.ts:447`.
  - Usability acceptance: Self-join restores ordinary allowed membership, not revoked privileges; explicit admin promotion still works.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-07 — Delegation mapping changes race with token issuance**
  - Priority / evidence: P2; Source-backed. Owner: U-api. Status: cumulative API source through b95098a6 reviewed and integrated/pushed with the Admin series. Pinned focused evidence is recorded below; corrected default harness at5de6df8c now passes2661tests across397files with3existing domain-role skips and Auth assets/SSR build PASS. Real PostgreSQL race/upgrade coverage, combined acceptance and required CI remain pending.
  - Source: `API/src/services/confidential-delegation.service.ts:324`; `API/src/services/confidential-token-exchange.service.ts:179`.
  - Usability acceptance: Revocation/scope reduction serializes with new grants; normal exchange does not deadlock and issued-token TTL contract stays explicit.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-08 — Chained exchange rejects supported subfolder service identities**
  - Priority / evidence: P2; Source-backed. Owner: U-api. Status: cumulative API source through b95098a6 reviewed and integrated/pushed with the Admin series. Pinned focused evidence is recorded below; corrected default harness at5de6df8c now passes2661tests across397files with3existing domain-role skips and Auth assets/SSR build PASS. Real PostgreSQL race/upgrade coverage, combined acceptance and required CI remain pending.
  - Source: `API/src/services/confidential-chained-token-exchange.service.ts:138`; `Docs/brief.md:2984`.
  - Usability acceptance: Canonical mounted services authenticate without conflating hostname-only or sibling mount identities.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-09 — Cross-product invite links fail origin-only scope check**
  - Priority / evidence: P2; Source-backed. Owner: U-api. Status: cumulative API source through b95098a6 reviewed and integrated/pushed with the Admin series. Pinned focused evidence is recorded below; corrected default harness at5de6df8c now passes2661tests across397files with3existing domain-role skips and Auth assets/SSR build PASS. Real PostgreSQL race/upgrade coverage, combined acceptance and required CI remain pending.
  - Source: `API/src/services/team-invite-link.service.ts:423`; `API/src/routes/auth/auth-select-team.ts:207`.
  - Usability acceptance: Recognized products redeem valid links with current membership/product checks; unrelated domains stay denied.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-10 — Admin projection hardcodes organisation members active**
  - Priority / evidence: P2; source-backed. Owners: U-api and U-admin. API fd54d5fa separates account lifecycle from membership status; Admin019b6fa9 renders both independently. Evidence15eaec15 reports Maxis Admin typecheck/build and two desktop/mobile headless journeys passed with no failures/skips/retries; six settled screenshots owner-inspected, earlier24 focused tests passed. Parent source/harness reviewed, sampled desktop and phone screenshots readable; integrated/pushed019b6fa9 to96f9cb77 and15eaec15 to250c40e2. Combined API runtime and required CI remain pending.
  - Source: `API/src/services/internal-admin.service.base.ts:138`.
  - Usability acceptance: Operators see true lifecycle/membership states, with distinct disabled versus removed meanings.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-11 — Domain count compares ACTIVE with persisted active**
  - Priority / evidence: P2; Mismatch source-backed; presentation unverified. Owner: U-api. Status: cumulative API source through b95098a6 reviewed and integrated/pushed with the Admin series. Pinned focused evidence is recorded below; corrected default harness at5de6df8c now passes2661tests across397files with3existing domain-role skips and Auth assets/SSR build PASS. Real PostgreSQL race/upgrade coverage, combined acceptance and required CI remain pending.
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
  - Priority / evidence: Triage; Unverified. Owner: U-api. Status: cumulative API source through b95098a6 reviewed and integrated/pushed with the Admin series. Pinned focused evidence is recorded below; corrected default harness at5de6df8c now passes2661tests across397files with3existing domain-role skips and Auth assets/SSR build PASS. Real PostgreSQL race/upgrade coverage, combined acceptance and required CI remain pending.
  - Source: `API/src/middleware/product-api-bulkhead.ts`; `API transaction wrapper`.
  - Usability acceptance: Disconnected work cannot evade concurrency cap; cancellation and new legitimate requests remain responsive.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-21 — Translation timeout ends at headers before body completes**
  - Priority / evidence: Triage; Unverified. Owner: U-admin. Status: checkpoints through a63665a4 report Maxis 167 Admin + 162 Auth + 5 translation tests, builds/typechecks and 12 desktop/mobile journeys passed. Parent source review completed; the series through follow-up 57455d4d is integrated/pushed as UOA 22f9634a. Final follow-up build/headless reruns, combined checks and required CI remain pending.
  - Source: `API/src/services/translation.service.ts translateWithOpenAi`.
  - Usability acceptance: Bound full response processing and provide recoverable language fallback without abandoned requests.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-22 — Billing scheduler availability may depend incorrectly on Stripe deployment gates**
  - Priority / evidence: Triage; owner reports source-confirmed deployment mismatch, parent validation pending. Owner: U-api. Status: cumulative API source through b95098a6 reviewed and integrated/pushed with the Admin series. Pinned focused evidence is recorded below; corrected default harness at5de6df8c now passes2661tests across397files with3existing domain-role skips and Auth assets/SSR build PASS. Real PostgreSQL race/upgrade coverage, combined acceptance and required CI remain pending.
  - Source: `API billing schedulers`; `Docs/deployment.md`.
  - Usability acceptance: Required background jobs progress in supported deployments without introducing needless always-on costs.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-23 — RLS documentation describes savepoints while code reuses outer transaction**
  - Priority / evidence: Docs; Confirmed documentation contradiction. Owner: U-api. Status: cumulative API source through b95098a6 reviewed and integrated/pushed with the Admin series. Pinned focused evidence is recorded below; corrected default harness at5de6df8c now passes2661tests across397files with3existing domain-role skips and Auth assets/SSR build PASS. Real PostgreSQL race/upgrade coverage, combined acceptance and required CI remain pending.
  - Source: `API/src/db/tenant-context.ts`; `RLS documentation`.
  - Usability acceptance: Correct the contract so future callers understand rollback/atomicity; do not change transactions to match obsolete prose.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-24 — Role/token documentation mixes historical and shipped shapes**
  - Priority / evidence: Docs; Confirmed documentation contradiction. Owner: U-api. Status: cumulative API source through b95098a6 reviewed and integrated/pushed with the Admin series. Pinned focused evidence is recorded below; corrected default harness at5de6df8c now passes2661tests across397files with3existing domain-role skips and Auth assets/SSR build PASS. Real PostgreSQL race/upgrade coverage, combined acceptance and required CI remain pending.
  - Source: `Docs/brief.md`; `role/ACL and ReBAC documents`.
  - Usability acceptance: Clearly label superseded requirements; preserve historical content under repository rules and current integrator guidance.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [x] **U-25 — Partner JWKS DNS outages may be treated as invalid authentication**
  - Priority / evidence: Confirmed and fixed upstream. Owner: U-api; accepted by orchestrator after source/CI review. Status: resolved by merged [UOA PR #114](https://github.com/UnlikeOtherAI/UnlikeOtherAuthenticator/pull/114), incorporated into this run's UOA integration branch.
  - Source: `API/src/utils/ssrf.ts`, `resolvePublicDestinations`; `API/src/services/jwks-fetch.service.ts`, `fetchPartnerJwks`. Temporary `EAI_AGAIN` previously became a definitive unsafe-destination rejection and invalid subject token; it now returns retryable unavailability before any authority lookup.
  - Usability acceptance: Temporary provider outages are retryable without accepting unverifiable signatures or destroying sessions.
  - Closure evidence: source commit `da1be8a0`, upstream merge `ab432f1d`, parent integration/push `40ce1133`. Orchestrator reviewed resolver, verifier and actual org-guard regression changes; definitive unsafe/private/mixed/invalid destinations and invalid signatures remain rejected. PR reports 80/80 focused tests with zero skips, API typecheck and scoped lint on Maxis. GitHub CI Dependency audit and API tests (Postgres) both verified SUCCESS. These checks were not rerun by this orchestrator; final combined integration remains covered by release gates. This is a real finding fixed upstream, not a falsified hypothesis.

- [ ] **U-26 — Native account verification may mask database outages**
  - Priority / evidence: Triage; Unverified. Owner: U-api. Status: cumulative API source through b95098a6 reviewed and integrated/pushed with the Admin series. Pinned focused evidence is recorded below; corrected default harness at5de6df8c now passes2661tests across397files with3existing domain-role skips and Auth assets/SSR build PASS. Real PostgreSQL race/upgrade coverage, combined acceptance and required CI remain pending.
  - Source: `Native account verification`; `API security report`.
  - Usability acceptance: Distinguish unavailable service from invalid credentials without user enumeration.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-27 — Native password throttling lacks website account-based limits**
  - Priority / evidence: Triage; Unverified. Owner: U-api. Status: cumulative API source through b95098a6 reviewed and integrated/pushed with the Admin series. Pinned focused evidence is recorded below; corrected default harness at5de6df8c now passes2661tests across397files with3existing domain-role skips and Auth assets/SSR build PASS. Real PostgreSQL race/upgrade coverage, combined acceptance and required CI remain pending.
  - Source: `API/src/routes/oauth/login.ts and rate-limit helpers`.
  - Usability acceptance: Prevent distributed guessing while avoiding unjustified lockout or breaking shared-network native clients.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [x] **U-28 — Caller-defined capabilities may elevate shared canonical memberships**
  - Disposition: accepted disproved for the reported broad hypothesis. Brief section24.1a and the2026-09-30 protected-ownership amendment explicitly make domain-authored custom-role capabilities authoritative. Treating that supported trust contract as an unauthorized elevation would remove required behavior. No role-model change is warranted.
  - Guards: API/src/middleware/org-role-guard.ts verifies matching token/config domain and admitted backend opt-in; an invalid supplied user token cannot fall back to backend authority. Organisation capability checks require current active membership; ordinary add/role changes reject owner and protected owners cannot be altered through that path. Existing ownership transfer remains a separate locked operation.
  - Accepted evidence: Maxis b95098a6 default harness recorded passing config.role-grants14, role-grants15, organisation.service.capabilities15, team.service.capabilities11, org-role-guard28, subject-assertion6, backend-origin4 and domain-hash-auth3. Inspected negative cases cover invalid vocabulary/grants, missing actor, mismatched token/config domain, absent backend admission and invalid-token fallback. Earlier fa539978 real signed HTTP/PostgreSQL org-team-role-grants17/17 passed on Maxis/owned Fedora PG55460, including custom/absent grants, scope distinctions and protected ownership.
  - Integration: cumulative source b95098a6 and sanitized gate evidence02878e3b integrated/pushed as b3c2e183. Evidence: UOA Docs/audit-evidence/2026-10-14-api/b95098a6/README.md and unit-gate.txt; earlier fa539978 gate record. This is a no-change disproval, not acceptance of the unrelated75 failed cases or unfinished writer coverage. Required final combined verification/CI for the run remains open.
  - Usability: legitimate custom roles and default Owner/Admin parity remain available; protected ownership is preserved. No UI changed and no new browser run was needed for this disposition.

- [ ] **U-29 — Native app policy/factor enrollment may race security edits**
  - Priority / evidence: Triage; Unverified. Owner: U-api. Status: cumulative API source through b95098a6 reviewed and integrated/pushed with the Admin series. Pinned focused evidence is recorded below; corrected default harness at5de6df8c now passes2661tests across397files with3existing domain-role skips and Auth assets/SSR build PASS. Real PostgreSQL race/upgrade coverage, combined acceptance and required CI remain pending.
  - Source: `Native password app policy lock and finalization`.
  - Usability acceptance: Disabled/edited apps cannot commit unintended factor changes; existing legitimate setup remains recoverable.
  - Closure evidence: pending commit, focused checks and host, usability review, integration and required CI. A disproved hypothesis needs cited counterevidence instead.

- [ ] **U-30 — Invite-link redemption may skip config and membership quotas**
  - Priority / evidence: Triage; owner reports source-confirmed quota omission and suspended-membership restoration, parent validation pending. Owner: U-api. Status: cumulative API source through b95098a6 reviewed and integrated/pushed with the Admin series. Pinned focused evidence is recorded below; corrected default harness at5de6df8c now passes2661tests across397files with3existing domain-role skips and Auth assets/SSR build PASS. Real PostgreSQL race/upgrade coverage, combined acceptance and required CI remain pending.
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
  - Priority / evidence: Triage; Contract unresolved. Owner: U-api. Status: exact-bearer expiring digest correction is on the API branch; real admin-debug-login HTTP/PostgreSQL gate passed3/3 atfa539978 on Maxis/owned Fedora PG55460. Presented bearer is revoked, sibling sessions remain usable and global epoch is unchanged. Evidence4ea3f24c reviewed; cumulative API source is now integrated/pushed throughb95098a6. Corrected default-harness failures and required combined/CI acceptance remain pending.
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

## Historical progress

The earlier [progress log](2026-10-14-astra-audit-progress-history.md) is preserved separately; all issue checkboxes remain above.

## Reconciliation at 2026-10-14 22:56 UTC

- N63 source hold resolved: reviewed1400b45ab plus20105af6c, integrated/pushed4667d5f22/a4cf2ed2b. Locked owner existence and organisation are rechecked after policy wait; staged attachment preservation and deletion-before-lock regressions remain unrun. Workflow now holds one compiler slot for fixed201 build and focused DB gate.
- Identity74927 settled155pass1fail0skip/156,35/36Turbo tasks successful35cached2m23s. Earlier15 failures corrected, including replay catch/final gap/EOF and live org-wide admission. N09 old global active-status unique index causes genuine cross-team P2002; immutable migration and atomic activation follow-up assigned. Five later race checks and API typecheck remain pending. Owner explicitly released with no children.
- UOA fixedfa539978 shared/API builds and206 owned Fedora PostgreSQL migrations passed. Runtime gate1 settled60pass1fail/61 across4files: signed capability17, Admin debug/logout3 and socket bulkhead37 passed; directory ordering3 passed and one ACTIVE-org-without-owner fixture failed before direct RLS assertions. No aggregate or direct-RLS pass. Committed evidence4ea3f24c source-read; cumulative API integration remains pending.
- API owner states release after runner exit; final no-compiler/test-child confirmation requested through supported CLI queue. No reallocation of that slot yet. Fresh Maxis25.5GiB free/2%CPU and Fedora7263MiB available/load0.05 preceded workflow allocation after identity release.
- Workflow reports related N14 approval-intent starvation: default ascending retry timestamps put untried NULL rows behind50 due retries at real60s sweep timing. Owner will add NULLS FIRST and backlog regression only after frozen201 gate settles. Parent source/runtime verification pending; existing N14, no new issue.
- U28 contract counterevidence now has17 real signed HTTP/PostgreSQL passes. Exact domain/config/actor-negative evidence remains to reconcile; no checkbox changed. U35 exact logout3 passes recorded independently from failed direct-RLS fixture. All105issues remain,1closed104open.

## Delivery focus and verification at 2026-10-14 23:01 UTC

- User reports half the weekly quota consumed. Stop broad exploratory audit expansion and repeated review; finish the existing assigned fixes, concrete failures, coherent integration and smallest necessary checks. All existing105 issues remain tracked; source integration is not main delivery. Only U25 is accepted closed.
- Workflow201 build27188 failed at API,35/36tasks successful30cached1m28s. Own UUID schema import needs the existing API contracts/common export. Several identity diagnostics came from older source than reviewed parent043/c9; owners coordinate current prerequisites before another build. No database gate ran. Workflow explicitly released/no compiler children.
- Boundary7359f9931 contains the reviewed native creation correction through a4cf2ed2b and all three creator regressions in its focused knowledge gate. Source frozen, no children, queued until coherent API prerequisites; no pointless full-gate allocation.
- UOA7dac9a3f second gate reports23/23 PASS:11 real U1/U3 HTTP/PostgreSQL cases,4 directory ordering/RLS cases and8 real-socket bulkhead cases. The runner exited successfully. Parent read all11 profile/directory tests and the48-line machine-only provisioning guide; verified the tests use real uoa_app/noBYPASSRLS, exact self writes/outbox, nullable and retained history, authenticated avatar bytes, current-owner grants, observed expiry lock waits and serialized revocation. Final committed gate evidence and cumulative source integration remain pending.
- UOA owner has now acknowledged the U01 stable-writer activation reader-floor requirement and is implementing that guard. No production actions. Remaining writer-family coverage is still explicitly open; no whole-repository acceptance.
- Identity receives the pinned U1/U3 progress for its already-assigned API-backed N03 consumers after N09/compiler corrections. No durable mirror or premature neutralization migration; ordered invalidation and consuming authority acceptance remain required.
- N-admin reports14 focused editor/recovery unit and7 draft UI checks passed. Knowledge editor held-save desktop/phone cases pass; the real Platform Skills consumer remains under verification before a coherent checkpoint. N60/N62 recovery wiring remains open. No wider UI audit requested.

## Integrated corrections at 2026-10-14 23:05 UTC

- Reviewed/integrated/pushed identity7f2354250 as5135976fd and workflow45bf4444a asf43437964. N09 scope constraint/compiler corrections and N14 never-tried-first approval ordering are in the parent. New same-team activation and50-intent backlog regressions remain pending. Migration lint:598 committed migrations intact,8 new,34 deploy-incompatible,0 warnings; this is not rollout acceptance.
- Workflow merged current parent asb7b1b1a9d, source frozen; Prisma generation2.63s and606 migrations passed in its exclusive database. One5GiB/concurrency1 compiler lease for API build then focused API/knowledge and changed-admission worker prerequisite. This supersedes the older failed201 build.
- N68 source931c58f95 reviewed and integrated/pusheda5ba20485. Shared editor completion checks current authored buffer, keyed mounted session, owning provider and navigation-layer coverage. Platform Skills reuses acknowledged-save recovery with original revision. Owner14 unit/7 draft UI checks plus desktop/phone held-save journeys passed; parent inspected readable1280 newer words and390 reopened-editor screenshots. Latest typecheck and combined verification pending; N60 receipt/remount wiring remains distinct and unfinished.
- Identity proof ledgeref5912e1a reviewed/integrated separately, retaining exact prior failures and remaining N03/runtime gaps.
- UOA b95098a6 pre-stable deployment guard source reviewed: direct retained-revision inventory and reviewed compatible image digests are required before stable writer deployment; absent/legacy/retiring/duplicate phase/unreviewed zero-traffic revisions refuse. Actual workflow shell tested against10 synthetic inventories by owner; no live provider call or production configuration changed. U01 activation source hold resolved; cumulative API integration, full writer coverage and required verification remain pending.
- Fresh Maxis24.2GiB free/3%CPU and Fedora7285MiB available/load0.05 recorded. Current leases workflow plus UOA API; API default harness active with fixture/client-ID failures, await frozen-run totals before changes. No extra compiler or restarted Admin.
- All six delegated task models verified gpt-6.1-sol by read-only metadata. Only the orchestrator may use Astra; paused Astra review heartbeat remains PAUSED. No new reviewers/audit scope.

## UOA source integration at 2026-10-14 23:09 UTC

- Completed the remaining scoped initial authentication/code/token/invitation/authority source diff review and the rollout correction review. Fast-forwarded UOA integration250c40e2 through the complete coherent API series to reviewedb95098a6 and pushed. Existing Admin/Auth changes are ancestors and retained. This is source integration, not release acceptance or an exhaustive113-writer audit.
- Committed runtime evidence7828dc5f records23 passing U1/U3/RLS/real-socket cases at7dac9a3f. Earlier signed capability17 and exact Admin logout3 passed. No production deployment, credential rotation or live provider probe.
- UOA complete default-harness run atb950 built successfully and settled2586pass75fail3skip across395 files. Owner reports fixture/delegate omissions, stale secret-shaped client-ID expectations and Admin revocation mocks among failures; complete failure grouping and fixes remain pending. No aggregate pass; no checkbox closed.
- UOA owner states release and is checking child exit. Keep its reservation until confirmed; workflow focused database gate remains active atb7. Subsequent verification should rerun concrete failing groups after their fixes before repeating the aggregate gate. No wider exploratory audit.
- Nessie identity owner notified that the UOA source/contract prerequisite is integrated. N03 consumer retirement and migration remain unfinished and governed by the existing authority/invalidation acceptance requirements.

## Verified checkpoints at 2026-10-14 23:17 UTC

- Identity reports156/156 API cases passed with zero skips, including dual-team status, legacy activation and all edit/activation races. API typecheck is still running; no overall acceptance.
- Workflow final scoped handoff b1d7d61ff reviewed/integrated5a8e12405. Corrected773 approval12/12 PASS,0skip,35cached prerequisites; no unchanged full-suite rerun claimed. Owner released all children and stopped only its owned tunnel, preserving database/evidence.
- N60/N62 frontend82b46d2e0 plus whitespace f9ebc928f reviewed/integrated6866e72f6/ada76a6b1. The only merge conflict was equivalent gap-watermark prose. Parent sampled mobile restored newer words and desktop quota retention. Scoped final Admin gate remains queued.
- Parent Maxis Markdown884 documents, test discovery2898 files/41 packages and whitespace checks passed. All105 issue IDs remain; one accepted closure,104 open. No new audits or agents.

## UOA evidence reconciliation at 2026-10-14 23:21 UTC

- Integrated/pushed sanitized full default-harness evidence02878e3b as UOA b3c2e183. Build passed;2586pass75fail3skip is still not aggregate acceptance. The owner is correcting concrete fixtures, chooser transaction reuse and missing Auth assets.
- Accepted U28 as disproved using the explicit brief/amendment and recorded domain/config/actor/capability negative cases plus17 real HTTP/PostgreSQL cases. No security guard was weakened and no required custom-role feature was removed. Tracker now105issues,2acceptedclosures,103open.
- N03 original-self avatar mutation contract dependency was queued to the existing UOA API owner. Current UOA reservation explicitly permits the necessary serial Auth build and failed-group validation after fresh combined host/guest load; identity typecheck owns the other slot. No new agent, broad audit or duplicate writer.

## Identity validation complete at 2026-10-14 23:22 UTC

- Frozen ef5912e1a/source7f2354250 API156/156 PASS0skip,36/36Turbo tasks35cached2m25.842s; API typecheck36/36 PASS6cached7m19.702s includes actual worker and API. Both exec61467/35517 exited0 on Maxis/exclusive602-migrated Fedora DB. Owner explicitly confirmed no child compiler/test processes and released. This supersedes earlier pending typecheck notes; final combined CI and N03 retirement remain open.
- Boundary allocated the released slot after fresh combined load, consuming reviewed parent4bcf59476 before remaining API/worker/client checks. Reuse valid caches; do not duplicate unchanged knowledge15/nativecreate verification. UOA API remains second owner, Admin queued. Identity continues existing N03 consumer work without heavy jobs.

- Boundary confirmed clean merge/pushed frozen9119f964a and started exclusive boundary generation/migration through its55446 tunnel, then scoped API/worker/Admin-client/MCP audit gate at concurrency1/max5GiB. Knowledge excluded because unchanged source already passed15 cases in workflow. Startup acknowledged; no result yet.
- N03 nullable canonical self displayName requires the existing Admin consumer owner to adapt the affected current-self/profile surfaces. Assigned narrow null/non-null handling with existing neutral presentation, no synthetic/stored fallback and no email-edit UI. Identity owns schema/API, Admin owns frontend. Final Admin compiler waits for this coherent prerequisite to avoid repeated checks.

## Concrete validation progress at 2026-10-14 23:25 UTC

- Boundary frozen9119f964a generated/applied606 migrations; client7/MCP11/worker16 PASS0skip, verified worker build cache HIT038762bf69d195d0. API runner87877 remains active, no aggregate result. Knowledge15 was intentionally not repeated on unchanged inputs.
- UOA fixture correction5de6df8c reviewed/integrated/pusheda60d3e34. Checked stable client-ID expectations, explicit directory/revocation delegates, fresh transaction-client fixtures, lock-order assertions and preservation of all moved group/social cases. No production guard was weakened; the source harness inherits the normal30s test budget. Auth build and prior HTML/CSP cases now pass; complete corrected API suite remains running, not accepted yet.
- Latest parent sources Nessie7df25fc06 and UOAa60d3e34 are pushed.105unique issues remain,2acceptedclosures103open. Individual issue notes and this reconciliation distinguish implemented, tested, integrated and final acceptance.

## Unit gate accepted and remaining boundary failures at 2026-10-14 23:30 UTC

- UOA complete normal API unit/source gate at5de6df8c passed397files/2661tests,3existing skips in domain-role.service.test.ts,248.37s,exit0 on Maxis; Auth assets/TypeScript/SSR build passed. Evidence884523f6 reviewed/integrated/pusheddd507105. This resolves all75 prior failures, not the separate real-database acceptance requirements.
- Pinned legacy upgrade regressionec856936 reviewed/integrated8890a59a: builds isolated schema from a8daff44/200migrations, seeds retained legacy identity/avatar/membership, then applies206 and checks no fabricated historical provenance or outbox revisions. Audit schemas are retained; ordinary test cleanup unchanged. New upgrade/runtime suite is active, no result yet. Parent did not claim upgrade success.
- Boundary frozen9119 finished API194pass3fail0skip/197, worker16/client7/MCP11 PASS0skip,40/41Turbo tasks37cached6m15s. Failures are revoked-membership fixture, Designer metadata expectation and spreadsheet live-share positive; owner diagnosing/correcting without weakening predicates, then reruns only failing coverage. Knowledge15 and unchanged builds are not repeated.
- Both active validation owners remain boundary and UOA API. N03 actual API-backed consumer retirement and original-self avatar mutations still unfinished; Admin nullable-name rendering checks ongoing without a heavy slot.105issues remain,2closed103open.

## Focused boundary correction integrated

- Source 973db15b5 -> 3420d6d7a pushed. Narrow gate2549 passed9/9 with zero skips and actual changed MCP/worker builds; all three prior failing files passed. Original expanded result remains194/197, with this targeted correction recorded separately. Final API build uses the same boundary lease.
- Requested a fresh recorder object for the spreadsheet reconnect fixture instead of re-registering the refused transport; this is a test-fidelity follow-up, not claimed live transport proof.
- Identity pushed0ce6cd92e current-self/profile and authenticated avatar-reader consumers; parent review and focused runtime/typecheck remain pending. Existing mirror writers, historical/account readers, avatar mutations and neutralization remain open.
- Count unchanged:105 issues,2 accepted closures,103 open.

## Profile integration and final boundary verification

- Parent reviewed/integrated/pushed195501396/9f84f7ee4/ec1cb57b8/34386bf4f. APIpackage insertion conflict retained all profile, boundary and approval test tasks. Source acceptance is separate from pending profile-consumer runtime/typecheck.
- UOA reports26 actual PostgreSQL native/shared-reader passes; upgrade fixture Git archive exceeded default capture buffer before migrations, so no upgrade pass. Lifecycle transaction failure remains unresolved. API owner explicitly released compiler children.
- Older progress history moved intact to its linked document after the canonical file reached the1000-line structure limit. All105 issue IDs remain,2acceptedclosures103open.

## Final Admin gates and UOA lifecycle correction

- Admin frozen585cc92f1 (parent34386bf4f plus6103) passed focused182/182 zero skips,10/10tasks3cached53.262s; ordinary2650/2650 zero skips,10/10tasks9cached27.547s; typecheck11/11tasks4cached1m9.604s. All59478/34087/71161 exited0; owner confirmed no process/listener children. Actual changed declarations compiled. Evidence81f4aa66d reviewed/integrated/pushedfd8f86e59; no unchanged UI rerun.
- UOA d99efd5e/ca776c7e evidence integrated156199d3/046d90c8; lifecycle14pass1timeout4notrun and native/shared-reader26pass/upgradeGitbufferfail retained accurately. f7253b04 reviewed/integratedac22d55e: resolve candidate lock set first, full deletion preview once under locks, consolidate EXISTS/billing queries and batch domains; production15s budget/refusal order retained. New PostgreSQL refusal fixture failed at invalid DELETED identity before later cases; owner correcting fixture, no runtime acceptance yet. Upgrade buffer corrected but upgrade remains unverified. Failed schemas preserved.
- Identity focused profile/account gate still active at9ddb; N03 mirror writers/retirement/avatar mutation dependency open.105uniqueissues2closures103open remain.

- UOA f725 build evidence2d6494cc integrated40188f51 and valid erased-identity fixturec8983e3c integratedf264a6b8. Parent reviewed the fixture clears fields required by the unchanged lifecycle constraint; no production guard changes. Owner now reports upgrade-only gate first, then refusal and original lifecycle regression under the prospectively reassigned slot. No new runtime pass yet.

## Legacy upgrade verified

- UOA57d95a7b ->bb5b7c5a reviewed/integrated/pushed: legacy authority upgrade passed on owned PostgreSQL16. Four dependency-refusal cases passed; live financial responsibility was refused correctly, then release fixture lacked required metadata. Correction5b9c347f ->6ed0e0af supplies releasedAt/releasedByUserId and strengthens the existing25-member lifecycle test with contiguous directory revisions and terminal organisation.deleted cursor. New refusal/lifecycle/source-guard run active, no final result yet.
- API single slot reserved through this bounded correction tranche after fresh Maxis27GiBfree0%CPU/Fedora7193MiBavailable/load0.29. Identity remains the other owner for frozen9dd8 API typecheck; focused42/42 zero skips passed. Admin final evidence is complete and integrated; workflow N39 source-only.

## Canonical profile verification and retained deletion recovery

- Identity frozen9dd8a6a84:42/42 profile/account/avatar cases passed, zero skips,36/36Turbo tasks35cached23.817s; API typecheck36/36 passed4cached5m21.97s including actual worker/API checks on Maxis. Evidence15b2f594c reviewed/integrated98a2133a3 and pushed. Both child processes exited0 and owner explicitly released; remaining N03 retirement stays assigned and open.
- UOA698797f3/1391d4d0 reviewed/integratedaede4421/7ef1ebb2 and pushed. The production transaction limit remains15s; only the multi-stage test allowance changes. Existing failed schema/job/progress remain intact and the supported service resumes after natural lease expiry. Retained recovery now passed1/1 in93.85s through six normal service calls,26/26 subjects complete,250audit rows preserved/scrubbed and terminal cursor unchanged; evidencea6cd0ced reviewed/integrated/pushed. Full lifecycle/refusal now passes25/25(24realPG plus1sourceguard), evidence4b42fe97 integrated58c2354a; no unchanged upgrade or native rerun requested.
- Resources now only UOA API allocated; fresh combined load recorded above.105 issue checkboxes retained,2 accepted closures and103 open. No new reviewer, broader audit or final delivery claim.

## Route responsibility checkpoint and validation allocation

- N39 source8e1ab61e1 integrated0fcd82012 and pushed after parent56-handler AST parity check and review of shared provider/context/cache ownership. Requested small formatting followup before frozen validation. Four negative cap checks passed for the three routes and ESLint config; runtime gate pending.
- Workflow receives the free second compiler slot alongside UOA API after fresh combined load and prior identity no-child release. Root lint-policy changes invalidate all36 API prerequisite builds; reuse valid caches where available, but do not bypass the required declaration chain. UOA frozen lifecycle run remains active and separately prepares existing U01 old/new reader tests outside loaded inputs.
- Parent Markdown887 documents, discovery2901 tests/41 packages and whitespace checks passed.105 issues remain,2 accepted closures103 open. Astra review automation verified PAUSED.

## Lifecycle gate complete; mixed-reader fixture correction

- Reviewed/integrated/pushed UOA58c2354a/d458981a/19f83ccd. Retained-job recovery and fresh full lifecycle/refusal verification both pass with unchanged production transaction budgets. Mixed old/new readers pass four scenarios; fifth config/domain checks pass but revocation fixture correction awaits runtime result. No all-writer or release acceptance inferred.
- Workflow frozen9b2977ae8 API build remains active; identity corrects the held cold-directory retry behavior without heavy jobs. Current reservations stay workflow+UOAAPI; fresh Maxis26.2GiBfree0%CPU/Fedora7175MiBavailable/load0.57 observed. No third compiler or repeated passed suite.105 issues retained,2 accepted closures103open.

## Mixed-reader and TCP authority gates verified

- UOA3dd69bf7/832c4eca/5d0687a5 reviewed/integrated18209bcc/6f9d7031/c563874d and pushed. Corrected mixed-reader gate17/17 and realTCP profile/directory gate6/6 pass; no repeated unchanged default/upgrade/lifecycle suite. Evidence keeps source guards separate from real PostgreSQL/socket checks.
- UOA owner reports release to add remaining writer tests; reservation stays until coordinated final no-child status, avoiding an unacknowledged third compiler. Workflow frozen route gate remains active, identity cache correction source-only. All105 issue IDs remain,2 accepted closures103 open.

## Coherent directory reader correction integrated

- Integrated54321e8e1/2e63f1d4c as0567c5561/1e7e8dd25 after reviewing original-proof cache writers/readers, pending-read ordering, persistent refusal and deferred tests. API package conflicts preserved route-size/boundary/approval tasks while updating only the profile-consumer task. Parent Markdown887/discovery2902/whitespace passed; new runtime/typecheck remains queued, prior42pass does not cover these changes.
- Workflow moved-agent and document access/recovery cases reported passing so far; final56-route registration check/totals pending. No compiler release or aggregate pass inferred.

## N39 verified and directory slot allocated

- Workflowbe00165a3 evidence reviewed/integrated after45/45 focused tests0skip and36/36 APIbuild;4/4cap checks passed. Parent independently verified56 unchanged handlers and13 formatting-only files. Owner released all children/owned55452 tunnel, retaining DB and evidence.
- Fresh combined load permits identity to merge current reviewed integration and freeze expandedprofile+APItypecheck. Identity merged reviewed parent as clean/frozen b6edaa3b8; session7936 started, exclusive606 migrations passed, genuine Prisma generation precedes expanded profile and API typecheck. Expanded profile gate103/103 passed with0fail/skip/cancel,36/36Turbo35cached54.894s; genuine Prisma6.19.3 generation passed5.12s. Includes deferred matching/incompatible proof, refusal/recovery and2actualDB fixtures; API typecheck passed36/36 with0cached4m44.088s on the same SHA; evidence674647541 integrated1d6a6d099. Owner explicitly released compiler/test children. Full N03 retirement remains open. APIwriter regressions46234f83/cb7e0697 reviewed/integratedfed52ed9/3b301823: two-org profile/avatar/epoch events, all7group mutation paths, tenant-RLS rollback and observed removal-vs-insertion lock wait. Gate settled3pass1fail: stale pre-lock membership permits insertion after removal; evidencee1220668 integrated9bef05c6, failed records retained for supported repair verification. No113-writer acceptance claimed.

- Resource reconciliation: UOA log resumed correction compilation after its stated release before fresh allocation acknowledgement. Parent now prospectively allocates one concurrency1/max5GiB slot for the bounded c6c1/1e25 correction gate after Maxis28.8GiBfree5%CPU/Fedora7176MiBavailable load0.21; no retroactive approval or third compiler. Identity/Admin source-only. No checkbox closures.

- Existing credential-epoch/membership/domain-disable/refresh-replay PostgreSQL fixtures8f1f4745 reviewed/integratedfa6ff4fe: use current stable client-domain IDs and explicit authenticated client identity; all original race assertions retained. Final real PostgreSQL authority gate passes21/21 across4files in219.60s: refresh10, membership4, credential-epoch4, domain-disable3, both lock orders/refusal nonconsumption and subsequent revocation verified. Evidence5a84c4f3 reviewed/integrateda580eb04. Followup76790e42->a3c27cb3 relocates unchanged group docs beside rosters and strengthens global invalidation fixture with separate membership-only/ownership-only scopes; changed fixture runtime pending. Full API unit/source gate at76790e42 subsequently passed397files/2661tests/3existing skips,242.31s;749709b2 integrated9ee9e19a. Remaining writer integration acceptance is pending. No repeated default/lifecycle/group/upgrade suites requested.
