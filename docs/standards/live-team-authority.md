# Live team identity and recipient authority

The [team model](team-model.md) owns the identity hierarchy. This chapter
defines how runtime readers use that authority without reviving local UOA
copies.

## Local and bound modes

Local `OrganizationMember`, `TeamMember` and `User` data is authoritative only
when the organization and team have no external bindings and the shared runtime
reports that UOA is not configured. A partial or mismatched binding fails
closed. A configured UOA deployment cannot fall back to local people, profiles
or notification audiences when its binding or upstream request is missing.

Bound membership and profile reads ask UOA for the exact selected team. They
follow every page, accept only rows with `status: ACTIVE`, and fail the whole
read if pagination is incomplete or the provider is unavailable. Returned UOA
subjects join only to existing `OrganizationPrincipal` rows; that stable
product reference does not establish membership. Names, email, avatar and
roles are ephemeral fields from that same live roster. A missing profile field
stays null, and a UOA subject without an existing product reference is omitted.
`listLiveTeamPeopleWithNames` requires the caller's admitted `uoaIdentity` by
default. A caller may resolve the stored session identity only by explicitly
setting `allowStoredIdentity: true` for server-owned background work; a bare
local `userId` never opts a reader into background authorization.

The team directory includes only teams whose organization and team bindings
form a complete matching pair and whose external team ID appears in the
request's fresh UOA team set. A cache miss or unavailable UOA directory omits
bound teams. Bound membership counts are unknown, so the directory returns
`memberCount: null`; it does not infer a viewer-membership badge or
`organizationWide` from copied rows. Local membership and organization-wide
behavior remain available in a genuinely unbound install.

Project creation in a bound team requires the actor's current live entitlement
for that exact UOA team. A local organization role or legacy membership row
cannot widen placement. The shared API and worker operation checks this before
creation, then rechecks that the local team and organization bindings did not
change inside the write transaction. Genuinely unbound installs retain their
local organization and team membership rules.

Agent owner labels and lifecycle state follow the same boundary. Lists and
details resolve owners from the selected team's current UOA roster in bound
mode, and from `OrganizationMember` plus `User` only in a genuine local
install. A bound owner missing from the live team is unknown; local profile
rows cannot make that person active or supply a display name. Write responses
that include an owner hydrate after their database transaction ends. Agent
Store review is a distinct server-owned read: it uses the configured
domain-backend organization and people reads, validates the organization
binding, and joins existing principal references. Local names require an
active same-organization member in a genuine local install. It never borrows a
reviewer identity or reads local person or organization profiles in a bound
organization.

## Background notification recipients

Machine-generated notices use the configured read-only UOA domain-backend mode
for the exact organization roster. Team-owned notices intersect that roster
with the exact current team. Every page, ACTIVE status, role and existing
principal mapping must be complete before a recipient set is returned. This
mode is only for resolving machine-notification recipients. It never
authorizes a human management operation, borrows a human subject assertion, or
replaces an actor-attributed job's real authorizer. A provider failure or
incomplete roster propagates so the worker can retry rather than send to a
partial audience.

Knowledge publication attention resolves the space's owning team before any
viewer or roster read. A space with no owning team yields no notification.

## Prepared roster receipts

An operation that must use live roster results after acquiring a database
lock prepares a `PreparedLiveTeamPeopleRead` before the transaction. The
receipt is opaque, process-local, one-use and valid for at most one second. It
binds the actor, local organization, target team, UOA identity and the exact
roster. A bare people array is not a transferable authorization receipt.

At consumption, the transaction rechecks the target team's organization and
team bindings, the actor's current `ProductAccountLink`, and each existing
principal-to-subject mapping. A bound refresh transition carries the exact
previous and next UOA identities plus the source local organization ID. Before
preparing, the source organization and account link must match the previous
identity; the target organization and team plus target account link must match
the next identity. The roster is read under the next identity. Immediately
before the caller advances its session binding, consumption checks both source
and target organization/link snapshots again under the lock. The transition
must retain the same UOA subject and cannot move the token version backwards.
Without a transition, the locked account link must still match the roster
identity exactly. A stale, reused, expired, remapped or mismatched receipt
fails closed.

The runtime's `PreparedUoaEntitlementRead` follows the same prepare-before-lock
and recheck-after-lock pattern for live entitlement decisions. An unavailable
upstream decision is not permission to use a copied local role or membership.
