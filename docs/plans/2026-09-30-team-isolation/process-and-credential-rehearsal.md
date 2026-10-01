# Original process and credential rehearsal

The isolated PostgreSQL rehearsal uses the real five restricted serving logins,
genuine API/worker BOOT receipts, session admission and fixed control functions.
Migration credentials are confined to its explicitly owned offline fixture.
The fixture is not a production database or a shared development database.

Expired refresh retirement is owned by the live API process's original BOOT
and fixed `expired_refresh_retirement` tick. The legacy deploy reconciliation
CLI no longer opens an unrelated lock pool or invokes the retired raw-client
sweep. Its remaining organization-wide policy, protected-grant and contact
backfills still lack the required original sources and remain a production
cutover blocker; this signature cleanup does not establish safe reconciliation.

The process-control suite passed 13 assertions with zero skips. It checks startup
without product-content seeding, both mandatory BOOT purposes, the real shared
database-clock request counters, copied-runtime and caller-input refusals,
failed-startup retirement and shutdown while the embedded worker is held. One
BOOT retiring does not retire a second process. These are actual composition
tests; they do not prove production HTTP startup or live UOA exchanges.

The model-subscription producer suite passed six assertions with zero skips.
One provider account produces separate pointers for each person and selected
Team. A held vault read cannot return a successor pointer. Erasing a retired
UUID address while reconnecting preserves the replacement address. An original
mint journals its address before the external write, and a database-clock
expiry witnessed before release refuses late pointer publication while leaving
the original journal eligible for another erasure attempt. The serving Prisma
facade deliberately normalizes database errors; the test checks that public
refusal instead of relying on stripped SQL metadata.

The replay suite passed seven assertions with zero skips, including actual
PostgreSQL lock-wait expiry rollback, both Team histories, restricted content
grants and physical BIGINT keys above JavaScript's safe integer limit. The
append-only sweep delegation correction preserves those original-tick checks
and makes ordinary sweep kinds consume their signed nonce exactly once.
All five actual serving-login catalogue checks and focused lint passed.

## Release-gate fixture refusal and forward-only repair

Required-gate run 36879034327 on the integration base refused every protected
fixture, including Upgrade Path, at `all_five_closed_catalogues`. The
diagnostic showed no function mismatches and exactly two table/sequence
definition mismatches with matching structure digests:
`security.notification_intent_effects` and `public.realtime_events_id_seq`.
The committed `20261001090001_original_notification_materialization` closing
attestation named only the public tables, so the deferred
`original_notification_materialization` constraint trigger and the
`nessie_notification_commit_owner` sequence USAGE,SELECT grant were never
re-attested; both registry rows still held their previous fingerprints.

On a new owned fixture with all connections closed, a rolled-back transaction
dropping only that trigger and revoking only those two privileges restored
both `table_contract_digest` values to their exact previously attested
fingerprints. The immutable committed migrations are untouched; the forward
correction `20261001120000_original_notification_contract_reattestation`
begins one transaction, reverses exactly those two mutations, refuses unless
both live objects equal their frozen registered definition and structure
digests byte-for-byte (any unrelated drift aborts the deploy), recreates the
identical deferred trigger and owner sequence privileges, and re-attests only
these two objects through `security.record_table_contracts`. The five closed
catalogue guards, FORCE RLS, owners, and every original author/recipient
trigger and permission are unchanged. This repair is source-reviewed only; it
establishes no runtime or production proof by itself.

The same gate run also failed Lint, Build and the production app/admin images
on one `max-len` line in `packages/db/src/index.ts`, and Type Check on the
super-admin CLI's non-nullable `ListedSuperAdmin` DTO against the nullable
`User.email`/`User.displayName` schema contract; both are corrected in source.
The legacy deploy reconciliation/app-seed composition recorded above as a
cutover blocker was unchanged by that repair; it is retired in the tranche
documented at the end of this file.

This checkpoint was rehearsed on committed base `ea864b3cc`, the explicit frozen
draft39 digest
`b8d6fcb2ead6391e8590bee63c1c80ea8ab26fbba8d634c4e16a6ab0404cbfe6`
and the candidate `20260930131650_original_sweep_control_delegation` correction.
## Committed lexical replay

At integration commit `ee4d69f46`, the official fixture provisioner replayed the
complete immutable migration manifest, including published39, AUTH217, AUTH219,
POLICY317 and the sweep delegation correction. The exclusive fixture
`nessie_team_isolation_db_api_0930_15303781` used no draft SQL overlays. The
model producer suite passed six assertions and the replay suite passed seven,
both with zero skips. Connected model/runtime type checks passed all six tasks.
The 13 process-control assertions above retain their earlier rehearsal tier;
they have not yet been rerun on this committed baseline.

The explicit content-transaction guard passed five actual PostgreSQL assertions
on that same fresh committed fixture. They cover absent admission, implicit
queries, an actual nested callback, a genuinely admitted sibling Team and a
callback escaping beyond commit. DB and runtime builds, focused lint and
connected type checks passed. This establishes the private original callback
boundary; it does not establish the pending dual-source notification permit.

Historical ownership activation, recipient-commit serialization, provider
teardown and production cutover remain separate release requirements.

## Credential scope variable qualification

`20260930170035` repairs the original credential verifier's PL/pgSQL name
collision between its `team_id` local and Agent/Voice credential table columns.
The forward migration renames only that local to `scope_team_id`. Its remaining
function body is byte-identical to immutable012 after reversing those five
identifier substitutions; every original Team, principal, token epoch,
revocation and expiry predicate remains conjunctive. The existing owner and
ACL are preserved, and only the named verifier's registered definition digest
changes. No earlier committed migration is rewritten.

The candidate installed on the owned b09 rehearsal database with all five
restricted serving-role catalogues passing. This is an explicit candidate
overlay, not a fresh committed lexical replay or production claim. Genuine
Agent/Voice admission and original configured-credential expiry proofs remain
in the dependent AUTH213 and AUTH220 tranches.

## Main integration: personal model-subscription agent grants

`origin/main` (21 commits over the branch base) adds `ModelSubscriptionAgentGrant`,
`Agent`/`Run.modelFundingVersion`, `Run.modelSubscriptionModel` and
`AgentCard.modelReplacement` for the shipped personal-funding and
model-replacement behaviour. The merge keeps both strict Team isolation and
that behaviour; conflicts in `schema.prisma`, `agents.ts`,
`team-admin/package.json`, `agent-create.ts` and `agent-card-post.ts` were
resolved by keeping the admitted-scope authority checks and the in-transaction
isolated mention alerts while taking main's model-catalog registrar and
funding-version grant writes.

The merged grant table is private Team content and arrives unregistered, so
the closed catalogue would refuse every protected fixture. The forward-only
correction `20261001130000_personal_grant_team_isolation` (no committed
migration is rewritten) gives it the standard T-class treatment already proved
for `tool_grants` and `model_subscription_model_restrictions`:

- `team_id`/`isolation_state` columns with the owner CHECK; historical rows
  activate only when the original active agent and the original active
  personal subscription provably share one real Team — cross-Team rows are
  quarantined, never re-homed, so no private subscription is widened.
- `FORCE RLS`, `nessie_data_owner` ownership, `exact_team` runtime policy,
  owner guard, stable-identity/parent-serial/structural statement triggers and
  compiled-style `isolation_100`/`isolation_110` reference and parent-lineage
  guards owned by `nessie_reference_guard_owner`. No mechanical sweep guards:
  no reviewed sweep targets this table.
- Main's two original cascade foreign keys stay for lifecycle; canonical
  composite tuples to `agents`, `model_subscriptions` and `teams` bind active
  rows to their exact team-scoped parents (NOT VALID, deferred, house style).
- The four new `security` functions are registered in the protected catalogue,
  and `record_table_contracts` re-attests exactly the five objects the merge
  altered: `model_subscription_agent_grants`, `agent_cards`, `agents`, `runs`,
  `model_subscriptions`.

The planning manifest `relation-integrity-manifest.json` stays pinned to its
declared audited base (`9f135a22`, status
`AUDIT_AND_PLAN_ONLY_NOT_IMPLEMENTED`); it is a historical audit snapshot and
was deliberately not rewritten for the merged schema.

## Deploy composition: the global reconcile and app seed are retired

The cutover blocker recorded above is resolved by removal, not by a new
authority path. `infrastructure/compose/redeploy.sh` no longer invokes
`seed:apps` or `reconcile` after installing FORCE RLS, and both CLIs are
deleted with their unscoped `getPrismaClient()` entry points:

- **Policy defaults** are installed only by the original live administrator:
  `seedDefaultPolicies` hard-requires `freshTeamAuthority()` (human session,
  exact organisation and principal, admin role) and routes through
  `getOrgPolicy().ensureOrganizationDefaults`; the admitted sign-in,
  original-team-switch and local-bootstrap session paths call it.
- **Personal Assistant default grants** are provisioned per request by the
  owning assistant path (`reconcilePersonalAssistantDefaultToolGrants`); the
  once-per-startup global wrapper is removed.
- **Protected-MCP grants** are written by the live descriptor-bound policy
  mutation (`setAgentToolPolicyForRegistryEntry`); the historical legacy
  `Agent.toolPolicy` backfill ran to completion on every past deploy and its
  global writer is removed. No denied tombstone is refreshed.
- **Contact name folding/claims** were a one-off historical fold, already
  applied; live intake and the exact-name pass keep their own paths.
- **Catalogue presentation**: the three curated public connectors (context7,
  deep.agent Crawl, DeepCRM) are owned whole by the compiled native manifest
  through the genuine `core_code_descriptor_seed` tick, so the deploy keeps
  only `seed:connectors`. The three first-party rows keep their
  migration-owned presentation; their curated App Store copy is already
  durable on the existing deployment from the retired seed's past idempotent
  runs.

Exact residual blocker, stated rather than skipped: the curated first-party
copy cannot be re-expressed as a forward migration, because
`security.install_fixed_local_seed_descriptors()` (immutable
`20260930121800_original_local_installation`, catalogue-registered) pins those
three rows' exact migration bytes for the no-IdP bootstrap proof, and any
migration that enriches them would fail that actual-Postgres gate on fresh
installs. A fresh hosted install therefore renders the first-party cards with
their migration-owned copy until root approves an offline presentation
channel; the existing deployment is unaffected, and no checker was weakened
to force it through.

This tranche is source-reviewed only; it establishes no runtime or production
proof by itself.
