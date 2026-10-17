# UOA identity authority cutover

UOA-bound local users, organizations and teams are stable references. Their
email, display name, avatar, pronouns and hierarchy labels are nullable and must
not be written by login, refresh, switch or upstream mutations. Organization
membership rows can retain product tenancy foreign keys with null role/status;
team references carry no local membership role. Product project/channel grants,
projects, history and identifiers remain intact.

Local-provider accounts and the unbound local organization retain their own
profiles, hierarchy and membership. The transaction boundary refuses a local
principal targeting a bound organization before any principal or membership write.
UOA admission requires explicit recognized org/team roles; creating the first
reference grants no ownership. The default product project is named General;
it is product structure and never a copy of a UOA team name.

## Live reads

<<<<<<< HEAD
`readCurrentUoaTeamDirectory` reads the canonical `/org/me` hierarchy through
Nessie's existing shared UOA request boundary. It never substitutes local
membership rows, persisted profile fields or an earlier successful directory
when the authority is unavailable. Existing request/in-flight sharing is scoped
to the exact immutable identity and per-instance custody resolver.

Organization summaries and team directories read live UOA names and roles.
Only exact UOA team identifiers map into the local selected organization. A
selected team's member count comes from the same canonical exact-team roster;
counts for other teams are absent. Channels permit a null team label until a
caller supplies a verified live label. Public contact/newsletter forms use their
product-owned form title as `brandName`, rather than a copied team label.

Automatic membership rules retain the original authorizer's immutable assurance
credential ID. Reconciliation captures that same ID and resolves it again after
pacing before each upstream page/write. Legacy rules without proof require
reauthorization; a later login cannot lend them new authority.

## Read-only inventory and reviewed apply

Run from the repository root with a privately exported `DATABASE_URL`:

```powershell
node scripts/uoa-authority-cutover.mjs --organization-id=<local-organization-uuid>
```

Repeat `--organization-id` for an explicit bounded scope, or use `--all-uoa` for
all bound organizations and all UOA principal references. A scoped run inventories
principals attached through retained organization tenancy references. The global
run also covers orphan UOA references. Reports contain stable IDs, copied-field
presence, grant IDs, conflicts and a deterministic SHA-256 digest. They never
print profile values, passwords or confidential assurance material. Dry runs use
a read-only repeatable-read transaction and make no mappings or data changes.

`--apply --reviewed-digest=<digest>` requires an unchanged reviewed inventory and
no conflicts in a serializable transaction. It clears owned profile/hierarchy
fields and local UOA role/status copies, removes known copied roster keys from
first-party account-link metadata, and verifies project/channel grant IDs remain
unchanged. Missing bindings, flattened hierarchy, local credentials on a UOA
principal and mismatched product subjects stop the whole transaction. Repeated
application with a newly reviewed digest is idempotent.

The shipped command's apply path is disabled by `UOA_AUTHORITY_READER_VERSION=0`.
Raise it only after every API/worker/tool/export/search/notification consumer has
been audited and the integrated gates pass. This is a deployment precondition,
not a user enablement flag or UOA protocol downgrade. No production cutover is
authorized until its read-only conflict inventory has been reviewed.

## Verification

`pnpm exec turbo run test:authority-cutover --filter=@nessie/api --concurrency=1`
with `DATABASE_URL` exported verifies redaction, reviewed-digest binding,
conflict refusal, idempotence and preserved product grants on isolated fixtures.
The additive nullable migration changes no existing values; the reviewed command
owns data cleanup after reader readiness. Production mappings are never inferred
from email or names.
=======
The subsequent scoped cutover must preserve every principal/container ID and
product-specific grant, clear only UOA-owned fields after its strict preconditions,
and be idempotent. Its inventory and execution records must contain stable IDs,
counts and reason codes, never profile or credential values. No production
cutover is authorized by deploying this additive migration.


`@nessie/runtime.ensureUoaPrincipalReference(prisma, subject)` atomically creates
or resolves the product foreign-key anchor after a caller verifies the subject
through UOA. It persists only the stable subject, leaves local profile and
credential fields null, and creates no memberships or grants. Concurrent readers
receive the same stable local ID. Calling this helper is never an authorization
check and must not replace the upstream roster or current access proof.
>>>>>>> 4af1660763 (feat(identity): resolve stable UOA product references without profiles)
