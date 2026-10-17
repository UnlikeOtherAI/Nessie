# UOA authority cutover

UOA-bound rows retain stable product principal and container references. The
additive `20261017210000_uoa_owned_fields_nullable` migration relaxes the local
profile, organization/team label and membership-role columns. It does not clear
or move data, remove grants, infer mappings or enable enterprise assurance.

`User.email` and `displayName`, `Organization.name`, `Team.name`, and the
organization/team membership roles become nullable so UOA-owned values can be
inapplicable. Local and generic-provider modes keep their own profile and role
values. A retained organization-member row is a tenancy foreign-key anchor for
product extensions; its existence or null status is never a UOA access grant.
Project and channel grants, content authors and audit history keep their IDs.

This is a dependency base for the API-backed reader and materializer conversion,
not a deployable cutover by itself. Before clearing historical copies, complete
all consumer conversions, run the scoped read-only conflict inventory, verify
canonical upstream bindings and review the exact stable-ID report. Conflicts
must stop the cutover. No email matching, automatic owner assignment, guessed
organization mapping or project/channel grant deletion is permitted.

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
