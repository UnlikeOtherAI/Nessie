All verification complete. Every anchor checked across both review rounds is accurate. Here is my complete final report.

---

# Independent Kimix Final Review — Amended Team Isolation Package

**Verdict: APPROVE**

**Package:** commit `859329d912b04464c078d3386cdd41cbcb5ce922`, branch `review/team-isolation-kimix-final`. **Implementation baseline:** main `6a87572c46534da46e9d2090b8e9dd204679c5bb` (verified ancestor of HEAD; schema SHA-256 `4e52efdf…06e42` independently re-hashed and matching the manifest). **Original audit baseline:** `9f135a22c`, unchanged counts. Read-only review: no app edits, migrations, servers, data or implementation tests. Validator run was source-only.

**Approval scope:** this approves the plan for implementation start (jointly with Astra). It is not implementation, CI, deployment or production evidence.

## Method

Re-read AGENTS.md and the complete package: `plan.md` (395→501 lines), all three audits (`flows-audit.md` +29 lines of new leak evidence; api/database audits unchanged), `transaction-and-audit-contracts.md`, `runtime-and-event-contracts.md`, `control-plane-contracts.md`, `relation-integrity.md`, `relation-integrity-manifest.json`, `reviews/dispositions.md`, and my preserved `reviews/kimix-initial.md`. Ran `validate-relation-manifest.py` — PASS on all five gates (schema hash, exact 295/730/9 FK set closure, 636 scalar refs, 208 JSON fields/50 unions, source path/line validity). Read the validator's 154 lines: it asserts exact-set equality, per-edge key/column parity against the parsed schema, union branch closure and live file/line anchors — not counts alone. Sampled manifest entries (Team D:2657, Project T:1825, ResourceShare X with all six FKs, QueueJob Q FK-free, ToolGrant T) — all match source.

## Disposition of my four original blockers — all resolved

**B1 (provisioning lane contradiction) — resolved concretely.** The directory-first protocol (my option (b), credited) is frozen in `control-plane-contracts.md:63-127` and plan §5: `bindVerifiedTeam` writes only the Organization/Team D-class bindings under external-pair locks and a one-use intent, returning `BindingRef` with no content write; `issueScopedSession` needs no root Project; `ensureTeamRoots` runs on the first ordinary scoped request under the normal signed team transaction, per-real-team advisory lock, idempotent and atomic, with crash-retry and concurrent-first-request convergence specified. The auth broker's "no content DML" grant is now consistent with the whole flow. Negative tests are named (no Project/board/channel/home DML on auth credentials; crash between binding/session/seed; requested-target mismatch).

**B2 (M/Q per-table freeze) — resolved beyond what I asked.** `control-plane-contracts.md` freezes all 17 original M tables and 7 Q tables with per-table kinds, named operations, closed DTOs and forbidden fields (ToolGrant resolved entirely to T; org builtin restrictions via typed `PolicyRule.ORG_ACCESS_POLICY` only). Tranche 1 explicitly names the kind/split/projection manifest as the first reviewed artifact wired into the coverage gate so an unfrozen table or reference fails. The 62-entry sweep/startup manifest is exhaustive with per-row source lines — I verified `worker-sweeps.ts:66-68,89,245,513` and `packages/runtime/src/realtime.ts:483` exactly. The `relation-integrity.md:247` registry names every new security-only SQL object; rollout compares live `pg_catalog` against it and blocks serving on any unregistered accessible object.

**B3 (`Team.projectId` retirement) — resolved exactly as requested.** Plan §2 and control contracts §6: add `Team.organizationId`, migrate all readers to canonical `Project.teamId`, drop the inverted link in an explicitly registered deploy-incompatible migration; disagreement between legacy inverse and canonical linkage quarantines the lineage with no precedence rule.

**B4 (cross-org sharing specs) — resolved.** Plan §8 retires `docs/plans/2026-09-19-cross-organisation-sharing/{overview,architecture,delivery}.md` to `docs/done/` with the cutover consequence recorded, and the structural quarantine report enumerates drained `ResourceShare` grants by ID without content. X-class freeze (`closed_cross_team_share` contract in the manifest) matches.

My non-blocking observations are also addressed: the 30-second bound is now numeric (assertion lifetime; fresh UOA per request with only in-flight dedup; ≤30s admission renewal for long work); tranche 1 includes the Prisma-fake fidelity line; the final PR must cite per-tranche reviewable branches ("No branch is accepted only because its summary says it is finished").

## Astra's six findings — verified resolved, not merely claimed

- **Replay:** assertions bind database OID, `pg_backend_pid()` and full epoch-aware `pg_current_xact_id()` read after BEGIN on the pinned connection; fresh assertion per transaction/retry; verifier compares against PostgreSQL's own execution context. A captured A assertion is invalid in any later transaction even on the same pooled backend. Sound.
- **Audit chain:** v1 payload bytes/hashes preserved verbatim under a separate offline integrity role with sealed checkpoint; per-team v2 genesis chains; member verify reports `legacyIndividualHashes` and `unchainedCount` and never claims filtered v1 adjacency; quarantined rows still join the sealed v1 walk while staying unreadable. Sound and upgrade-testable.
- **Admission caching:** text corrected — fresh UOA on every request; only in-flight dedup; the ≤30s cache covers known *local revocation* only, never positive UOA authorization.
- **Repeatable read:** READ COMMITTED only, stronger options explicitly rejected, the existing repeatable-read executor array transaction converted to a callback retaining lock semantics; between-statement committed-revocation tests required.
- **M/Q callable permissions:** frozen operation tables with grants per role (`nessie_runtime/auth_control/policy_control/dispatch_control/descriptor_control`, NOLOGIN predicate/asset owners), each with "never allowed" columns.
- **730 edges:** manifest + validator, independently re-run and sampled.

## Adversarial pass on the new material — no fresh blockers

- **Legacy inverse anchor (commit `859329d91`)** is correctly constrained: exactly one non-system real Team claimant, organisation and external binding verified *independently* of the inverse link itself (Team.externalOrgId → unique Organization.externalOrgId → must equal Project.organizationId), every canonical/dependent proof must agree, offline migration use only, conflicting or multiply claimed anchors quarantine, and no serving reader retains the link (it is dropped at contract phase). This is what prevents every provisioned team's anchor project from mass-quarantining at cutover, without opening a name/session/oldest-row guessing path. I specifically probed multi-claim (no unique constraint on `Team.projectId`) — multiply claimed → quarantine covers it.
- **New flows evidence is accurate.** Spot-verified: `packages/memory/src/scopes.ts:26-32` (org/user scope resolution feeding native pg recall), `worker/src/control/push-badge.ts:13-58` (org-wide unread aggregate — counts as content), `worker/src/run/pa-tools/access.ts:180-186` (org-public/member channel predicate), `worker/src/run/execute/memory.ts:72-88` (private-home destination exemption). Plan §6/§7 carry matching coverage (voice outbox, OAuth markers, debug export, badges, mentions, push generations).
- **Budget enforcement catch is real.** `getPeriodUsage` (`packages/runtime/src/budget.ts:196-209`) indeed omits the `billingSource` exclusion that the schema comment (`api/prisma/schema.prisma:6975-6984`) mandates and that `worker/src/run/execute/budget-gate.ts:24-31,138-140` honors for subscription-pinned runs. The freeze correctly forbids carrying that discrepancy into the new predicate; the NOLOGIN owner gets decision-enum output only, never totals.
- **Anchor accuracy on refresh-specific claims:** `auth-session-registry.ts:46-64` fail-open-on-missing-sid confirmed (with its own "tightens to fail-closed" comment matching the contract's requirement); `product-webhook-secret.ts:96-154` scan-and-first-match confirmed; `writeOriginGate`/tx-threading in `session-pool.ts:157+` and `browser-tool-access.ts:107+` confirmed.
- **Threat-model coherence held:** digest-only claim receipts (32 random bytes, SHA-256 at rest, worker-boot proof); ControlTickClaim disjoint union that cannot reach the signer or a content handler; NOTIFY envelope content-free with persist-before-announce, 60s transient expiry and scoped hydration; ingress rejects ambiguous source matches and only fans out to independently verified installs; push/badge/deep-link bound to one verified selected org/team plus generation; LocalDirectoryAsset isolates no-IdP identity bytes from team Attachments with quarantine for mixed lineage; the bounded one-gesture browser lock stays inside the 10s transaction ceiling with pre/post authority rechecks.

## Residual risks accepted as deliberate (recorded, not gating)

- Fresh-UOA-per-request couples product availability to UOA availability (fail-closed 503). This is the user's "authoritative UOA admission" contract made literal; the bounded 30s window applies only to in-flight long work, never to new requests.
- Source-only evidence limits are stated honestly throughout (validator output, `sqlScanLimit`, "not live pg_catalog proof"); production role attributes, pool behavior and manual SQL objects are rollout-gate checks, not claimed audit results.
- Implementation remains gated on Astra's matching approval; even then, the durable gates (restricted-role RLS proof, upgrade fixtures, dual-team headless flows, exact-SHA deploy with drained old replicas) are all specified as required evidence before delivery is claimed.

Across both review rounds I checked roughly thirty source anchors cited by these documents; every one was exact. The amended package resolves all four Kimix blockers and all six Astra findings with frozen, testable contracts, and introduces no new material architecture, security, brief or flow-plan risk I can identify. **APPROVE.**