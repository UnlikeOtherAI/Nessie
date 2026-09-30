Review complete. All four plan documents read in full, the review commit diff inspected, and every load-bearing source claim spot-checked against baseline `9f135a22c` (fifteen-plus corroborations, zero misses). Raw review follows.

---

# Independent Kimix Adversarial Review — Team Isolation Plan

**Verdict: CHANGES_REQUIRED**

**Scope reviewed:** `docs/plans/2026-09-30-team-isolation/{plan,api-audit,database-audit,flows-audit}.md` at commit `8d369a386` (api-audit; siblings `4676e88c0`, `8b4bb2ab3`, `b684e3b50`, `b496cbfd8`), against code baseline `9f135a22ca13c2735366fbdc92b43af99a4a1703`. Read-only; no subagents, no servers, no data touched.

## What the plan gets right (corroborated, not trusted)

The audits are unusually accurate. Every claim I independently re-derived from source matched exactly:

- **Schema census is exact.** 295 `model` blocks in `api/prisma/schema.prisma`; 730 `@relation(...fields:` edges; zero `CREATE POLICY`/`ROW LEVEL SECURITY` in `api/prisma/migrations`; pgcrypto installed (`20260408000223_phase1_step1_init/migration.sql:1`).
- **Root cause confirmed.** `api/src/services/team-target.ts:124-151` creates the anchor `Project` with only `name`/`organizationId`, leaving canonical `Project.teamId` unset; `Team` has no `organizationId` and the wrong-way `Team.projectId` (`api/prisma/schema.prisma:2666`); `Project.teamId` is nullable (`api/prisma/schema.prisma:1855`).
- **Org-wide bypasses confirmed.** `listAccessibleProjectIds` returns the `'all'` sentinel for org admins (`packages/team-admin/src/project-structure.ts:98-111`); `visibleCommsTeamIds` is literally commented "independently of the active team claim" (`api/src/services/comms/access.ts:7-41`); `resolveSoleReaderScopes` unions all teams/projects (`packages/runtime/src/disclosure-viewer.ts:153-164`); PA/global keys are `pa:{org}:{user}` / `gagent:{slug}:{org}:{user}`.
- **Runtime claims confirmed.** Singleton `PrismaClient` (`packages/db/src/index.ts:111`); `POSTGRES_USER=nessie` shared by API, worker and migrations (`infrastructure/compose/docker-compose.prod.yml:34,205,264`); `QueueJob` fully unscoped with a global `@@unique([idempotencyKey])` (`api/prisma/schema.prisma:6184-6199`); lockfile resolves Prisma **6.19.3**; exactly **nine** production `$transaction([...])` sites in exactly the nine files the database audit names.
- **"Caches are not the primary cause" confirmed.** `readCacheScope` already includes `context.teamId` (`admin/src/providers/read-cache-policy.ts:112`) and the query reset detects team change (`admin/src/providers/auth-session-query-reset.ts:24`) — while `draftKey` (`admin/src/navigation/useDraft.ts:18-24`) and `nessie.recentChannels` do not partition by team. Server-side corpora are the leak, as the audits conclude.
- **Deploy mechanics exist.** `api/prisma/deploy-incompatible-migrations.json` is real and actively maintained — the §8 drain plan plugs into an existing, proven gate.

The design itself is sound: the threat model for signed assertions (HMAC forged-GUC resistance, session/job binding, statement-time expiry, initplan requirement, SECURITY DEFINER verifier with fixed `search_path`), the refusal to hold transactions across HTTP/SSE/run lifetimes, the pinned-transaction-delegate facade instead of Prisma query-extension callbacks, composite-FK existence-oracle analysis (an FK miss on `(parentId, orgA, teamA)` is indistinguishable whether the parent exists in B or nowhere — correct), quarantine-over-guessing for legacy lineage, and the freeze table's closed defaults all survive adversarial scrutiny. Legacy ownership design is **not** vague and I do not flag it.

## Blocker 1 — The provisioning/bootstrap write-lane contradicts the frozen role table

This is the one place the broker design is vague in the way that matters, and I will not waive it.

- The switch path provisions atomically: `materializeTeamTargetInTransaction` (under `lockExternalTeam`, `api/src/services/team-target.ts:104-119`) creates the Team row **and** T-class content roots (Project, board seed, #general) in one transaction.
- api-audit finding 3 correctly requires "provisioning must atomically establish canonical Project ownership and all content roots under the new real team."
- But plan §1 says the switch "completes in the narrow auth control plane," and the database-audit role table grants the auth/policy broker **"no SELECT/DML on team content."** Under `FORCE RLS` + `WITH CHECK`, inserting the anchor `Project`/`Channel` requires a verified assertion naming the new team — which has no existing binding to admit against; admission for the switch verified a *switch intent* (I-class), not team content scope.
- The same unanswered question applies to first-entry seeding of per-team PA/global-agent homes and My Docs (`packages/knowledge/src/provisioning.ts:81-117`).

As written, no named role may perform the exact write finding 3 mandates. Tranche 1/2 implementers will hit this on day one and either punch a bypass (forbidden) or invent divergent provisioning wrappers (the exact defect the "foundation first" tranche ordering exists to prevent).

**Minimal amendment (plan §3 + §5, one subsection):** "Provisioning and first-entry seeding lane." Pick and state one resolution:
- (a) a `purpose=provision` assertion, minted only by the auth control plane, bound to the verified external org/team tuple **and** the one-use switch-intent ID, valid for the single provisioning transaction, ordering Team row (D, broker) → provision assertion → content roots under app-generated UUIDs; negative tests: provision assertions cannot write to an existing team, cannot be reused, cannot mint content outside the intent; or
- (b) switch creates only the D-class Team row via the broker, and anchor content is seeded by the first scoped request under the new session's ordinary assertion, with idempotent/concurrent-entry handling replacing the current advisory-lock atomicity.
Either is acceptable; silence is not.

## Blocker 2 — M/Q per-table discriminator manifest must be a named, frozen tranche-1 deliverable

The 295-model classification is exhaustive, but the ~24 M/Q rows (`InferenceProvider`, `InferenceCredentialBinding`, `InferenceRoutingProfile{,Revision}`, `ToolRegistryEntry`, `ToolGrant`, `McpCatalogEntry`, `McpServerHealth`, `PolicyRule`, `PolicyBinding`, `Budget`, `ScopedSetting`, `ModelPricingProfile`, `LocalInferencePolicyVersion`, `EmailDomain`, `McpOAuthSecret/State/Client`, `ProductWebhookSecret`, `PushSendClaim`, `ExecutorPairingCode`, `AgentAuthorizationRequest`, `QueueJob`, …) carry class-template text, not a per-table decision. The plan freeze table fixes *class-level* projections; the audit's own limits section admits "M/Q typed subcases … must be frozen in the reviewed combined plan." They are not yet frozen per-table, and nothing in the tranche list names the artifact that does so.

**Minimal amendment (tranche 1):** the schema contract's first reviewed artifact, before any migration authoring, is the per-table M/Q/X kind manifest — table → discriminator/kind column or split → owning role/broker → allowed projection — mechanically wired into the coverage gate so an unfrozen table fails the gate. The plan already has the gate ("unclassified content fails"); this just names who produces the input and when.

## Blocker 3 — `Team.projectId` retirement and the two-linkage conflict rule are unstated

Plan §2 says "complete the ownership inversion" but never orders the contract-phase drop of the wrong-way `Team.projectId` (`api/prisma/schema.prisma:2666`), and never states the backfill rule when the two existing linkages disagree (`Team.projectId → Project.organizationId` vs `Project.teamId`). team-model.md itself flags the FK as pointing the wrong way, so this plan is the change that must resolve it.

**Minimal amendment (plan §2, two sentences):** state the expand/contract — `Team.organizationId` added, all readers moved to `Project.teamId`, `Team.projectId` dropped in the contract phase (registered as its own deploy-incompatible migration) — and that disagreement between the two linkages is conflicting lineage → quarantine, never a preferred side.

## Blocker 4 — The cross-organisation-sharing specs are not routed for retirement

X-class revokes `ResourceShare` effective grants, but `docs/plans/2026-09-19-cross-organisation-sharing/{overview,architecture,delivery}.md` remain live specs describing a feature — recipient-organisation/team sharing — that the new contract forbids outright. §8's documentation list (team-model, disclosure, global-agents, knowledge/search, notifications, account/resource, deployment/testing) does not name them. AGENTS.md requires removed-or-superseded features' docs to move to `docs/done/` in the same turn, and the cutover report must state the user-facing consequence: existing cross-team/cross-org shares stop resolving.

**Minimal amendment (plan §8):** add the three sharing docs to the update/retire list and require the quarantine report to enumerate drained `ResourceShare` grants by ID.

## Non-blocking observations (record, do not gate)

- **Revocation latency:** "UOA revocation fails the next request/work admission" coexists with bounded process caches (decision 6) and the five-second delivery-entitlements TTL. State the numeric bound once — revocation effective within the named TTL, never waived for the team check.
- **Prisma-fake fidelity:** adding non-null org/team columns across the T surface will churn the Prisma fakes; a one-line reminder in tranche 1 keeps Turbo legs from greening on stale fakes (the isolation evidence itself is already real-Postgres-only, correctly).
- **Mega-PR shape:** the single final PR will be very large; the integration-worktree flow implies per-tranche reviewable branches — say so explicitly so "audit the complete brief/manifest" has per-tranche anchors.
- **Killing the union is contract-correct.** The disclosure sole-reader declassification removal (with its `disclosure-boundaries.md` rewrite), per-team PA histories (users lose org-rooted history to quarantine pending audited assignment), and X-class share revocation are all deliberate, documented reach losses consistent with the user's stated contract. I verified each is recorded as such rather than smuggled.

## Re-review condition

All four blockers are surgical text amendments to `plan.md` (§2, §3, §5, §8, tranche 1) — no re-audit, no redesign. With the provisioning lane named, the M/Q manifest gated, `Team.projectId` retirement explicit, and the sharing docs routed, this plan is executable as written and I would approve it.