# Executor session authority checks

Run the registered `test:executor-session-authority` Turbo task on
`@nessie/executor-manage` and `@nessie/api`, and `test:executor-sessions` on
`@nessie/api`, with an exported isolated migrated `DATABASE_URL`, `TZ=UTC`,
the standard encryption fixture inputs and concurrency one. Migrate the
separate worker target from the same revision first. These tests use synthetic
UOA/vault boundaries; they do not authorize live account or retained-session use.

The package gate covers current consumed UOA admission, exact selected team,
opaque custody, private owners and explicit read shares. The API gate covers
both legacy management metadata doors: coding-sessions and access/localMcp.
Computer administration, session reading and Close/input remain independent.
Hydration-time grant/custody loss must remove coding summaries while unrelated
MCP availability, descriptors and computer-management facts survive. Filtering
must not delete retained index history or widen offline/revoked/foreign access.

The bound metadata fixture uses its existing computer administrator and admits
a fresh one-session share through the canonical service. The session-only
member separately proves that a share grants no whole-computer access. No
local membership is inserted to make either read pass.

## Reproduced computer-grant write boundary

The first V03 run on Maxis reached 11/12 package authority checks with zero
skips. Its new private-assignment fixture insert failed with PostgreSQL P0001,
`private executor user must belong to its organization`, after the fixture had
removed local membership mirrors. The immutable
`20260812110000_executor_persistence` migration's
`assert_executor_private_assignment()` trigger reads `organization_members`
for every user assignment insert/update. Changing the read fixture does not
repair or verify new bound computer-grant writes.

The coordinator must pair fresh canonical UOA actor/recipient admission with an
additive trigger migration and evidence-backed product-grant reconciliation.
Preserve structural tenant/principal constraints and explicit local-install
semantics; never refill membership/profile mirrors, bypass the trigger in a
fixture, or rewrite the committed migration. That write path remains a separate
integration blocker until its real supported interface passes without mirrors.

The same initial run passed the Security subject-migration gate 1/1, zero skips.
Turbo stopped before the API vault/session gates, so those checks have no
verdict from that run. Live UOA/vault/browser/provider and installed-native
acceptance remain separate from these synthetic PostgreSQL checks.
