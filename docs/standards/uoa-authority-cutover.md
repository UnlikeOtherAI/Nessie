# UOA identity authority cutover

UOA-bound local users, organizations and teams are stable references. Their
email, display name, avatar, pronouns and hierarchy labels are nullable and must
not be written by login, refresh, switch or upstream mutations. Organization
and team memberships exist only in unbound local mode. Reviewed cleanup removes
old bound membership copies after product custody and owner foreign keys have
been migrated to stable user references. Product project/channel grants,
projects, history and identifiers remain intact.

Local-provider accounts and the unbound local organization retain their own
profiles, hierarchy and membership. The transaction boundary refuses a local
principal targeting a bound organization before any principal or membership write.
UOA admission requires explicit recognized org/team roles; creating the first
reference grants no ownership. The default product project is named General;
it is product structure and never a copy of a UOA team name.
First sign-in and repeated sign-in both return before local membership writes
for a bound organisation; no null-role membership anchor is recreated after
reviewed cleanup. Remaining product custody and owner foreign keys use the
stable principal reference.
Account-link updates remove historical copied role and team-list keys from that
link's own metadata. Product team enablement keeps its separate product-owned
metadata; changing its enabled state never reads account-link metadata as a
substitute for the team's own row.

## Live reads

Agent detail reads pass the original admitted actor to the same entitlement
reader as the agent list. A stable user or owner reference alone cannot read
a UOA-bound agent. The selected team, current custody and revocation checks
remain in that reader; opening an agent must not replace its original proof
with a reconstructed actor or local membership row.
Conversation lists, deep links, bindings and trigger setup consume that same
original actor. Native tools must not reopen a bare identity through an
unconfigured transport, and serialized actors cannot regain the receipt.
The same admission gate precedes system-agent home-DM exceptions, direct
conversation metadata reads and conversation creation. Retained product channel
membership cannot replace a refused or missing current human admission.
Replies citing a project use the direct project's content-read policy for the
exact cited projects in the selected team. Public content and an administrator's
read access do not require an explicit project membership. Protected-project
discovery, another team and a removed project never grant their content.

`readCurrentUoaTeamDirectory` reads the canonical `/org/me` hierarchy through
Nessie's existing shared UOA request boundary. It never substitutes local
membership rows, persisted profile fields or an earlier successful directory
when the authority is unavailable. Existing request/in-flight sharing is scoped
to the exact immutable identity and per-instance custody resolver.

The shared pinned request boundary can recover an idempotent `GET` from HTTP
408, 429, 500, 502, 503 or 504, or an explicitly transient transport code. It
makes at most three attempts with 100/200 ms backoff, honors a longer
`Retry-After`, and includes every attempt, response body and wait in the original
ten-second deadline. An earlier caller deadline shortens that budget. A wait
that would consume the remaining budget returns the last failure without
another request. HTTP 400 integration failures remain unavailable but are not
retried; authentication, membership and assurance refusals remain denied.
`GET /org/me` reuses only its still-valid short-lived subject assertion; UOA
checks the current epoch, assurance and membership again on every attempt. That
GET verifier does not consume the token-exchange route's one-use assertion ID.
Malformed successful responses and generic transport failures do not retry.
POST, PUT and DELETE never retry through this boundary, including one-use
confidential token exchange and assurance validation. Recovery creates no new
authority cache, grants or stale-membership fallback.

The runtime, roster and request-authority boundaries preserve an optional
`authorityFailure` diagnostic with a closed kind, HTTP status and allowlisted
public protocol code. Unknown codes remain internal for refusal semantics;
upstream messages, bodies, headers and human identity do not enter the
projection. Evaluation authority errors carry the same projection beside their
existing top-level code so availability failures remain distinguishable from
revocation and selected-team refusal.

Organization summaries and team directories read live UOA names and roles.
Only exact UOA team identifiers map into the local selected organization. A
selected team's member count comes from the same canonical exact-team roster;
counts for other teams are absent. Channels permit a null team label until a
caller supplies a verified live label. Public contact/newsletter forms use their
product-owned form title as `brandName`, rather than a copied team label.

Automatic membership rules retain the original authorizer's immutable assurance
credential ID. Reconciliation captures that same ID and resolves it again after
pacing before each upstream page/write. Health alerts route only to the original stable author reference and retain
rule/team IDs; current administrators find repairs through the live rule surface.
Legacy rules without proof require
reauthorization; a later login cannot lend them new authority.

## Read-only inventory and reviewed apply

Build `@nessie/schemas` through Turbo before using the CLI, which reuses the
canonical structural DM-key readers. Run from the repository root with a privately
exported `DATABASE_URL`:

```powershell
node scripts/uoa-authority-cutover.mjs --organization-id=<local-organization-uuid>
```

Repeat `--organization-id` for an explicit bounded scope, or use `--all-uoa` for
all bound organizations and all UOA principal references. A scoped run inventories
principals attached through retained organization, team, project, channel or
first-party product references. The global
run also covers orphan UOA references. Reports contain stable IDs, copied-field
presence, grant IDs, conflicts and a deterministic SHA-256 digest. They never
print profile values, passwords or confidential assurance material. Dry runs use
a read-only repeatable-read transaction and make no mappings or data changes.

`--apply --reviewed-digest=<digest>` requires an unchanged reviewed inventory and
no conflicts in a serializable transaction. It clears owned profile/hierarchy
fields and deletes local UOA organisation/team membership copies, removes known
copied roster keys from
first-party account-link metadata, and verifies project/channel grant IDs remain
unchanged. Missing bindings, flattened hierarchy, local credentials on a UOA
principal and mismatched product subjects stop the whole transaction. Repeated
application with a newly reviewed digest is idempotent.

The same inventory lists bound-organisation DeepCRM approval IDs and presence
bits for historical `context.deepCrm.requesterName` and `teamName`, without their
values. Reviewed apply sets only those two labels to JSON null. Stable requester,
team and approval references, decisions, frozen arguments and continuation proof
remain intact. A malformed or foreign-team DeepCRM context stops apply for review;
no migration silently rewrites these approval snapshots. Reviewed apply preserves
the remaining approval contract and its original authority.

The report also inventories saved run, DeepWater research and queued action originals,
personal binding, Board and Dashboard epochs, outcome
approval, connected-account, monitor, endpoint grant, question release,
newsletter, disclosure and native coding authority. It prints stable row IDs,
presence bits and SHA-256 reference fingerprints, never the captured actor or
assurance material. A present reference is not a live admission. These rows and
fingerprints must survive reviewed cleanup unchanged; a concurrent explicit
reauthorisation invalidates the reviewed report. Missing legacy originals are
reported for explicit repair, never reconstructed from the current login.

DeepWater action inventory selects only `deep_water.brief.action` jobs in the
reviewed organisation scope and fingerprints only their captured `sourceActor`.
It never prints the queued question, action body or captured actor. Both the
immutable research source and independent action source survive cleanup.

Native bindings additionally report whether their original coding namespace was
captured, and retained coding sources report terminal withdrawal presence. An
uncaptured historical binding cannot establish whether an old daemon still
holds a live namespace. Before an SSO pilot, operators must establish the
protected UOA capability floor `2` and non-rolling holder stop proof described in
[credential-authority cutover](../deployment/server-codex-retirement.md).
The inventory neither guesses a namespace nor closes unrelated successor or
pairing access, and its apply command does not grant deployment readiness.

The inventory also lists exact bound human-DM IDs and their planned generic
product labels. Canonical person/self keys become `Direct Message`; group keys
with human participants become `Private chat`. Product-owned agent room labels
remain unchanged. Unclassified human-room keys are conflicts requiring review;
no profile or old-label text is used to infer a mapping. Apply normalizes only
those reviewed room labels and verifies DM IDs and all channel grants survive.

The shipped command advertises `UOA_AUTHORITY_READER_VERSION=1` for the reviewed
canonical readers. Apply still requires the unchanged reviewed digest and an
inventory with no conflicts; an explicit reader version zero is refused. This
code capability neither enables customer SSO nor attests that a production
migration has run. Review the actual read-only inventory and establish the native
UOA capability floor `2` and holder stop proof before a production cutover.
Codex-only floor `1` does not exclude earlier UOA mirror writers.

## Orphan bootstrap-team prerequisite

`TEAM_UNBOUND` still blocks the authority cleanup. A separate reviewed command
can retire a legacy bootstrap team only when its existing anchor project already
explicitly belongs to a different canonical UOA-bound team in that same bound
organisation. Supply all five stable IDs; no mapping comes from a name, a person,
a role, or a later sign-in:

```powershell
node scripts/uoa-legacy-team-migration.mjs --organization-id=<local-org-id> --legacy-team-id=<legacy-local-team-id> --target-team-id=<canonical-local-team-id> --uoa-organization-id=<exact-uoa-org-id> --uoa-team-id=<exact-uoa-team-id>
```

The default is a read-only repeatable-read inventory. It prints only stable IDs,
field/reference fingerprints, preservation evidence, conflicts and a SHA-256
digest. Explicit mappings must match the organisation binding, target UOA team
and anchor project's current owning-team ID. System teams, organisation-wide
teams, existing external bindings, deleted/root projects and local-only members
are refused.

Only standard non-system channels in that same anchor project may follow its
already-existing owning team, and only with empty threads and no other dependent
features. The catalog inventories actual foreign keys, including future tables
and compound keys; unexpected team/channel dependents or loose team-ID columns
block apply. Domain-owned saved authority inventory, exact queued-payload
references and organisation-scoped JSON references also block retirement if they
still name the legacy team. Original custody, continuation and queued work are
never rewritten or deleted to resolve a conflict.

After reviewing a conflict-free report, rerun the same explicit mapping with
`--apply --reviewed-digest=<digest>`. A serializable transaction locks the mapped
teams, anchor project and affected channels, rechecks the complete report and
refuses any change since review. It changes only those channels' team foreign
key, removes the legacy local UOA membership copies and retires the orphan team.
Channel/thread IDs, content/configuration, timestamps, member grants and product
project grants survive. No membership is copied to the target, no external team
is rebound, and no new authority is issued. Rerun the main authority inventory
afterward; this prerequisite never suppresses its remaining conflicts. A source
team that has already been retired is reported as missing and cannot be applied
again from an earlier digest.

## Verification

`pnpm exec turbo run test:authority-cutover --filter=@nessie/api --concurrency=1`
with `DATABASE_URL` exported verifies redaction, reviewed-digest binding,
conflict refusal, idempotence and preserved product grants on isolated fixtures.
The additive nullable migration changes no existing values; the reviewed command
owns data cleanup after reader readiness. Production mappings are never inferred
from email or names.

The worker constructs its assurance resolver, human admission factory and bounded
person display resolver for each `startWorker` invocation. Run execution receives
those same instances through its dependency context. Parallel worker instances
must not share an import-time identity cache or admission receipts. Display data
remains separate from the receipt consumed for authorization.

Board editing in bound organizations requires exact live selected-team entitlement facts. `canActorEditProjectBoards` consumes the actual actor’s process-local receipt; a role boolean or local organization membership projection cannot authorize it. Local mode checks active unbound membership before the same product project grant.

Reviewed history cleanup also inventories bound call realtime event IDs and copied
field presence, without their values. Incoming signals keep their original IDs,
scopes, timestamps and call/channel/revision references; updated signals lose only
the provider meeting URI. Structurally marked missed-call messages become the
generic product notice `Missed call`, preserving their IDs, metadata and history.
Malformed call event references stop apply for review. The same reviewed-digest
and conflict checks cover those history changes.

The dry-run report also names remaining foreign keys to local membership tables.
Any such dependency blocks apply until the corresponding stable-principal
migration has landed. Cleanup preserves private-agent owners, personal machine
custody, product grants and stable user/org/team IDs; it does not translate a
missing canonical membership into a local reference row.

Bound board-source identity mappings are also inventoried by stable row ID and
display-name presence only. Reviewed apply clears their historical copied human
label and preserves the mapping, provider subject and tenant, product principal
reference and creator. It never re-matches a provider account from an email or
name. The preserved mapping IDs are checked alongside project and channel grants.

Newsletter publication contexts are inventoried by ID, presence and fingerprint
separately from send authority. They preserve the footer, link table and assets
that were fixed for the published email; they never supply current identity,
membership or sender permission. Cleanup preserves that message history. New
publication labels use the campaign's explicit From name. An unsent historical
source without the required original authority and sender binding stays held
until a person reviews and authorizes it through the existing campaign report.

The inventory includes every immutable newsletter send epoch as a separate
original authority, including retired and incomplete review epochs. Cleanup
preserves each original actor reference and the campaign's current-epoch pointer;
it does not replace history with the current login. Attempt and review records
retain their epoch references and immutable sender, audience and deadline pins.

DeepCRM sync inventory fingerprints only the saved original at
`ProductTeamEnablement.metadata.sync.identity.authorizerOrigin`, scoped to the
reviewed organisation and `deep-crm` product. Other sync metadata stays private;
changing the original invalidates review. Cleanup preserves the captured source
and product configuration and never replaces it with a later sign-in.

The reviewed inventory also lists UOA-human Clients message IDs, their stable
author references, whether a copied `authorLabel` is present, and its digest.
Changing that label invalidates the reviewed inventory. Apply clears only the
reviewed human snapshots, preserving message bytes/IDs and agent/provider labels.
No automatic migration clears these records ahead of reviewed apply.

## Refresh retains its original

An ordinary UOA refresh rotates transport credentials while retaining its exact
original assurance reference, assurance ID, absolute deadline, client domain,
connection, selected organisation/team and token version. The local decoder's
new random UUID is discarded only after the confidential provider proof matches
the predecessor's encrypted custody. Refresh creates no assurance row before or
during successor publication; it reuses the existing stable custody ID. A legacy
family with no proof may continue without one and cannot acquire a returned
proof through refresh.

Successor publication locks and rechecks that same original, including concurrent
revocation, and compares the original credential binding in the family update.
A rejected substitution rolls back the successor and all binding changes. The
transport deadline cannot slide beyond its predecessor or original deadline.
Proof-bearing cross-scope changes use UOA's non-consuming `INTERACTION_REQUIRED`
outcome; the source family remains intact, including a resumed intent. Fresh
target authorization creates its own family and original. Legacy no-proof switch
mechanics do not issue original authority or lend a newer login's proof.

Proof-bearing token exchanges require the explicit `assurance_version: 1` claim before any directory read or custody publication. Missing or unsupported versions fail closed; proof-free legacy exchanges remain proof-free. Database availability and transaction failures while reading or fencing original custody remain retryable and do not become definitive session revocations.

Reviewed normalization of copied missed-call text and human-DM labels in archived projects uses the single-use maintenance receipts in [identity lifecycle recovery](data-lifecycle-recovery.md#archive-safe-reviewed-cleanup); archive status and ordinary write protection remain intact.
