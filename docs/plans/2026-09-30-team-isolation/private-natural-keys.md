# Exact private namespaces

Migrations `20260930102900` and `20260930103000` close the remaining private
scope shapes and natural keys. The pre-change actual public PostgreSQL
catalogue contains 702 unique indexes. `natural-key-coverage.json` records a
closed disposition for each one; its compiler refuses an unclassified index.
The compact baseline retains exact columns, predicates, expression metadata
and the original definition digest. Primary and server-issued physical or
credential identities remain global anti-alias keys. Existing immutable
exact-Team parent IDs remain structural identity keys. The future-agent
reservation key still requires the separate fixed allocation contract.

There are 53 corrected private/control keys on 40 exact tables. Private keys
lead with `(organization_id,team_id)` and cover active rows only. Sealed
historical rows retain their original bytes and cannot suppress new work.
The 12 retained control counterparts require their explicit immutable kind;
they never become an organization-wide permission on the private branch.
The resulting 712 actual indexes are checked against the complete retained
or replacement list. The catalogue migration refreshes only the 40 affected
table contracts, preserving role, function and other table fingerprints.

The canonical Prisma schema exposes 33 revised private selectors. The exact
old/new field lists and selector names are in
`packages/db/scripts/private-key-selectors.json`. SQL-only partial predicates
remain SQL contracts. Private connector slugs, user notifications/presence,
provider account bindings, correlation keys, subscription settings, ledger
deduplication and tool grants cannot conflict across real teams. Fixed public
descriptors and approved inherited policy keys have separate typed namespaces;
publishing a private row cannot change its immutable kind or owner.

Prisma serving upserts execute real delegates on the existing pinned
READ COMMITTED callback transaction. They obtain the exact same Team structural
advisory lock as database lineage writers, then perform scoped lookup and
update/create. The lock tuple is derived exclusively from the original branded
admission. No caller supplies a lock name, alternate pool or organization/team
tuple. Select/include/omit, nested same-scope callbacks, rollback and pre-commit
authority checks continue to apply. No mechanical scope gains INSERT permission.
Native SQL with an explicit conflict target must match the active predicate and
complete owning key. Native `ON CONFLICT DO NOTHING` has the same scoped indexes.

Runtime private budget upserts and local-inference reservation lookups now use
the original branded admission's organization and Team in those selectors.
Budget updates retain immutable ownership. Organization budget configuration
requires the fixed policy broker; the ordinary private CRUD function refuses it.
The integration runtime dependency/type checks pass after these two conversions.
The API organization-policy caller and the remaining selector consumers still
need their separate full-route verification.

Private user browser connections and mailboxes retain both canonical Team
and stable subject. The historical browser `organization` scope label stays
within that real team. Person settings have Team plus user; only the fixed
`ORG_ACCESS_SETTING` branch has no Team/user and is inherited through the
policy broker. The three active CHECK contracts reject malformed shapes.

Actual proof uses the dedicated disposable PostgreSQL database and restricted
serving login through the uncached Turbo task. The six DB suites pass 54 checks
with zero skips. New checks cover complete actual unique-index closure,
identical A/B recipient event keys, sealed predecessors, select/omit and nested
upsert return behavior, rollback, concurrent same-Team increments without lost
updates, native positive results, sibling owner/reference refusal, and positive
private browser/mailbox/person-setting writes. Canonical schema validation,
private Prisma generation, DB lint and DB typecheck pass. These are fixture
and branch proofs; production cutover is owned by the integration/deployment
tranche and is still gated on the remaining foundation work.
