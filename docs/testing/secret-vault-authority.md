# Secret-vault authority and verification

The existing Secrets list/create/rotate/revoke/grant routes and an agent card's
`vault_secret` capture are the doors. This repair changes their authorization;
it adds no screen or secret-value retrieval endpoint. The idempotent coding
session Save and saved-secret use/delivery broker remain T13 work.

## Authority

`secret-vault-authority/context.ts` consumes the application's opaque generic
human-admission carrier. It binds the original human, organisation, exact
selected team, UOA subject, token version and assurance custody. Agents and
executor/service actors cannot supply a human id to mint standing. A changed,
serialized, expired or revoked source fails closed. Mutations refresh through
that same application admission factory; org management uses the canonical
organisation-administration API. Reads reuse the admitted request's UOA read
scope. An operation expires within thirty seconds and never extends the UOA
admission's absolute deadline. Custody is consumed again before use and inside
metadata transactions; consumption under locks performs no provider HTTP.

Bound admission never reads `organizationMember` or `teamMember`. An explicit
local install uses its current local membership, team and role checks instead.
The organisation binding decides the mode, not availability of UOA. Non-NULL
blank/whitespace organisation bindings are invalid. This is stricter than the
generic admission's historical empty-string truthiness and prevents an invalid
binding becoming a local-install choice.
Every operation consumption repeats that binding check before generic admission
or local membership reads, including a receipt prepared while the binding was
NULL. A later empty/whitespace binding cannot preserve local standing.

`ProjectMember` is Nessie's product access. It is consulted only after the
human's current UOA team admission, and only for projects in that exact team.
Anchor-project projections cannot establish UOA membership. Owners/admins see
the selected team's shared scopes; personal metadata and manage/delegate rights
still require personal ownership or an unexpired explicit user grant. A use or
reveal grant alone cannot list personal metadata. An explicit product grant
never widens the selected team.

Both capture doors call `admitSecretCreation` before vault I/O, refresh human
standing after I/O, and repeat canonical scope/lock admission in the metadata
transaction. `lockSecretCreation` serializes final creates by org/name, so a
concurrent upper-level lock cannot be ignored. External vault I/O stays outside
the database transaction. Rotate/revoke authorize immediately before their
effect and consume custody/permission again before recording its metadata.
Both capture doors compare the final admitted owner subject and UUID with the
original vault namespace. Card commits also consume the presser's original
opaque application admission; serialized identity fields cannot replay it.
Provider-side changes cannot be made atomic with an external vault operation;
the generic UOA deadline and local custody checks still apply.

Human grant targets use a fresh signed exact-team roster, never a cached
display directory, email lookup or local membership. Subject-only targets may
materialize the existing subject-only principal reference after that admission.
A target receipt expires after thirty seconds, cannot move to another actor's
operation and locks/rechecks the target's subject binding during grant commit.
No human profile or membership writes occur.

## Migration and reconciliation

The prerequisite is T01's immutable
`20261107231500_secret_uoa_subject_authority` migration. It adds:

- `Secret.ownerUoaSubject`, nullable and valid only on personal scopes;
- `SecretGrant.principalUoaSubject`, nullable and valid only on user principals;
- indexes for the owner subject within an org and the grant subject, with
  nonblank/type CHECK constraints.

Both fields are stable UOA references, not identity or membership copies. The
backfill applies only where `external_org_id IS NOT NULL AND
btrim(external_org_id) <> ''`. It reads a nonblank `users.uoa_sub` through the
existing UUID owner/principal reference and stores that subject verbatim. No
email, profile, roster or local membership join supplies identity. Runtime
always compares both the original UUID and the pinned subject. A NULL or
mismatched pinned subject denies bound access. Local rows keep NULL subjects.

The backfill does not coalesce historical principal IDs, union permissions or
infer subjects for orphaned rows. A matching subject on a different UUID is not
an alias. Subject rebinding invalidates a previously pinned grant rather than
retargeting it; an explicit new grant must admit the current intended recipient.
UOA's current roster parser normalizes surrounding whitespace; padded legacy
subjects remain verbatim and fail closed instead of being silently merged.

The migration's upgrade fixture covers resolvable and unresolved rows. Review
unresolved references before cutover. Their owners/grants need a separate
evidence-backed metadata reconciliation migration if a stable original subject
can be proven; otherwise they remain denied. Do not repair them through email,
create an identity mirror, or authorize from a historical UUID alone.

`scopeId`, `principalId`, `reference`, unique keys and `vaultReference` stay
unchanged. The vault namespace remains `/nessie/<org>/<scope>/<original UUID>`.
No secret bytes or stored paths are read or rewritten to migrate metadata.
Deploy the additive schema before these readers. Retain it on application
rollback; an older reader that authorizes bound users from local membership is
not an acceptable rollback. Missing schema is an integration blocker, not a
reason to run a legacy compatibility reader.

## Checks and acceptance limits

The API's ordinary Turbo `test` discovers
`secret-vault-authority-postgres.test.ts` and
`secret-vault-authority-routes.test.ts`. They use migrated PostgreSQL and the
actual generic admission, API handlers and card service. UOA is synthetic;
vault methods are mocked before any call. The tests cover absent membership,
revoked mirrors, private owners/admins, exact-team projects/locks, pinned grants,
fresh target subjects, custody/source mismatch, offline/stale denial, subject-only
anchors, metadata/audit secrecy, role change during a save and explicit local
semantics. Additional regressions cover both capture doors when subject, team,
organisation, custody, project scope or an upper lock changes during mocked
vault I/O; serialized card-source refusal; explicit shared permissions; and
actual target-row lock contention. Identity query assertions drain Prisma's
ordered query log with a marker before taking each measurement.
Run through Turbo with explicit isolated `DATABASE_URL`, bounded
concurrency one, and the worker's separate target where the selected graph
requires it. A run with skipped database tests is not acceptance evidence.

The existing `infisical-vault.test.ts` adapter regressions use the actual local
human-admission factory through `secret-vault-authority-local-route-fixture.ts`.
Its scope fake evaluates AND/OR/scalar filters and rejects unknown predicates.
Those adapter checks still capture synthetic transport requests and verify the
original immutable namespace across create, rotate and revoke.

V02 prepared its own frozen, lifecycle-disabled dependencies and generated
Prisma 6.19.3 on Maxis with Node 24.19.0 from private base
`ddb0cd1f381461c10b7fbddc293fac64d3def518`. Normal migrations passed for separate
disposable API and worker databases on the allocated PostgreSQL 16.15 service.
The existing Turbo `test:secret-uoa-subject-authority` gate passed 1/1 with zero
skips. Scoped C04 ESLint passed after correcting 16 line-length errors.
Test discovery passed, and migration integrity reported 743 committed
migrations intact with no warnings. At that checkpoint the new authority/API
regressions were unverified because the three-file focused gate prerequisite
was pending integration. The supported Turbo API typecheck later ran with
concurrency one
after the 10 GiB headroom guard admitted it; 46 prerequisite tasks passed before
`@nessie/memory#typecheck` failed on the missing
`@remember-ninja/learning` declarations. The API task did not run.
Synthetic pnpm canaries demonstrated that consumer settings did not suppress
unrelated root hooks. No real package scripts were enabled through that path.
V03 supplies [audited pinned-source preparation](private-git-preparation.md),
including replacement-object rejection, real compiled private exports and
eight tooling checks with zero skips.

V03's integrated verification uses private
`d3e5f6fb84150ba1a0f1c20994dec10bd3de2025`, public executor
`2bc2a8411c68908586c6df5d3352fb82506a6d60`, Node 24.19.0, pnpm 10.22.0,
TypeScript 5.9.3 and Turbo 2.9.5 on Maxis. The two owner-only disposable targets
`t3_444a8059_v03authority_{api,worker}_62f075ad` independently report PostgreSQL
16.15, pgvector 0.8.7, pgcrypto 1.3, pg_trgm 1.6 and all 747 migrations applied.
The fixture's environment file has a protected DACL granting only its owner
access. This is database-fixture custody, not native secret-delivery ACL proof.
The separate [computer-grant write boundary](executor-session-authority.md)
remains T03B work and is not repaired by these read/vault gates.

### V03 integrated run

The registered Turbo batch ran with exported isolated `DATABASE_URL`, `TZ=UTC`,
the hosted encryption fixture inputs, `TURBO_FORCE=true`, concurrency one and
compiler heaps capped at 5 GiB. It completed 86/89 tasks, zero cache replays, in
28 minutes 12 seconds. These results apply to the exact revision pair above:

| Registered task | Actual result | Skips |
| --- | --- | --- |
| API `test:secret-uoa-subject-authority` | 1/1 passed | 0 |
| Executor-manage `test:executor-session-authority` | 12/12 passed | 0 |
| API `test:executor-session-authority` | 7/7 passed | 0 |
| API `test:executor-sessions` | 119/120 passed | 0 |
| API `test:build-declarations` | 105/108 passed | 0 |
| API `test:secret-vault-authority` | 34/41 passed | 0 |
| Supported API and executor-manage `typecheck` | Both reached and passed | — |

All seven vault failures reached `lockSecretCreation`: selecting PostgreSQL's
`void` lock result caused Prisma P2010 before the intended HTTP/card outcome.
The correction selects a scalar from the same transaction-lock function with
the unchanged organisation/name key. A new real-PostgreSQL regression checks
the original key, contention, independent names and commit/rollback release;
the adapter fake admits only that driver-safe SQL shape.

The one session-suite failure was the standing-policy fixture's unindexed MCP
summary. It now proves that an unindexed summary stays hidden while ordinary
MCP availability survives, then supplies the canonical session index row before
expecting ticket-work metadata. It does not weaken C06 entitlement or create a
human grant. The three declaration failures are the source package's
`contracts`, `contracts/settings` and `contracts/relay` exports: their real built
declarations existed, but the API's direct mappings were absent in that run.
The package owner
supplied reviewed `22c6cba432253c13b99b00475999ec2894e70cd1`; that prerequisite
is now merged into the V03 branch with all three exact declaration paths.
The corrected declaration gate has not rerun.

The SQL/fixture corrections have scoped lint and source review, but their
registered gates have not rerun. The primary lane was explicitly released after
this completed batch; the coordinator serializes the corrected recheck after
package qualification. No failed task is recorded as a pass.

The exact combined recheck is:

```sh
pnpm exec turbo run test:secret-vault-authority \
  test:secret-uoa-subject-authority test:executor-session-authority \
  test:executor-sessions test:build-declarations typecheck \
  --filter=@nessie/api --filter=@nessie/executor-manage \
  --concurrency=1 --continue
```

Migrate both owned targets from the chosen recheck revision first. A later
T03B grant-invalidation checkpoint needs its canonical bound regrant service;
never clear invalidation or stamp subject fields to preserve an old fixture.

In the owned Windows worktree, restore the allocated owner-only environment
with `. .artifacts/t3-test-db/v03authority-62f075ad.env.ps1` and set
`$env:NODE_OPTIONS='--max-old-space-size=5120'` before the same Turbo command.
The integrated run log's SHA-256 is
`13e74dcf77564825351aad186c12815eb2364d32a826cbbe2013833b796a9e65`.

No live UOA, live vault, browser or native behavior has been verified by these
fixtures. Before final delivery, manually use Secrets
list/save/rotate/revoke/grant and agent-card capture in an authorized test
deployment, including refusal/retry paths. Record the environment and revision.
External credentials/access are required for that proof; this prerequisite's
fixtures do not supply them.
