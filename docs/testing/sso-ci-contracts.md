# SSO CI contracts

Focused gates for UOA original-authority, memory transport and SSO fixtures. Indexed from [focused verification gates](focused-gates.md).

`test:remember-protocol` on `@nessie/api` and `@nessie/memory`, with normal
Turbo prerequisites and `DATABASE_URL`, checks signed memory transport and
callbacks against exact encrypted original custody. Its real PostgreSQL
fixtures retain stable UOA references without local profile or membership copies;
a healthy later sign-in cannot replace a withdrawn callback or learning origin.

The API's `test:sso-action-unit` and `test:sso-action-postgres` gates cover
provider connections, recovery, triggers, retained run readers, voice and
effect consumers against their original-authorizer contracts. Run them through
Turbo with `DATABASE_URL` exported; the PostgreSQL gate uses real scoped rows.
Saved actions and runs must capture their actual original source, and bound
fixtures use encrypted custody and canonical UOA membership without local copies.

Run `test:run-authority` and `typecheck` on `@nessie/schemas`, and `test`,
`build`, and `typecheck` on `@nessie/cli` through Turbo for branded original
authority captures and nullable stable account labels. `@nessie/worker`
`test:deepcrm-display` checks structural receipt denials against real PostgreSQL.
The full `test:smoke:multi` harness requires its own freshly migrated database
and S3 bucket; its UOA fixture commits encrypted original assurance custody,
removes copied memberships/profiles, and validates exact signed subject, scope,
client authentication and opaque assurance reference before returning canonical
roles and scoped roster records. Seeded runs use the production
`enqueueRunExecution` original-authorizer capture. Failed scenario rows remain
for diagnosis; only passing runs receive fixture cleanup. Build the API and
worker prerequisites before starting that harness.

API original-authority fixture regressions use `test:sso-admission-fixtures` for
the local-principal/canonical-display boundary and current channel roster, plus
`test:sso-local-contracts` and
`test:sso-uoa-contracts` through Turbo on `@nessie/api`, with an exclusive
migrated `*_test` database. Local fixtures identify actual unbound principals
explicitly; bound positive proofs use encrypted original custody and current
signed canonical responses rather than copied identity or role-only receipts.
The UOA contract gate includes account and landing cookies, invitation/ownership
relays, canonical hierarchy changes, exact-team avatars and stable-subject recovery;
its real database recovery/materialization cases retain no local UOA memberships.
The current channel roster queries canonical ACTIVE membership in batches of
at most 100 referenced subjects and rechecks the original authority after
remote reads. Profile availability never determines membership; local rosters
require an active unbound principal in the selected team. The gate covers
removal, sibling-team refusal, null profiles and withdrawal during a read.

The shared team-roster happy-path fixture contains only valid UOA subjects.
Missing, empty or whitespace-padded subjects belong in refusal cases: a malformed
row must reject the whole directory and must not authorize automatic membership
rules, even when the response advertises `addMember`. When changing this fixture,
run `test:sso-route-contracts` on `@nessie/api` through Turbo; it includes every
route suite that imports `uoa-team-members-fixture.ts`.
That gate also checks executor access confirmations. Test expiry by advancing
Node's mocked `Date` beyond the prepared deadline, then reset it; never rewrite
the continuation's immutable original deadline in PostgreSQL.
