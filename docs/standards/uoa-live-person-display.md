# Live person display

`createLivePersonDisplayResolver` in `@nessie/team-admin` constructs one
application's display resolver. API and worker composition each create their
own instance with their own assurance resolver. Importing the module creates
no cache or mutable identity directory.

The caller first authorizes the product resources, then passes their stable
person references and exact selected organisation/team. A bound organisation
reads only stable local subject mappings. It hydrates those subjects through
UOA's selected-team roster in batches of at most 100. It never reads a copied
name, email, avatar or local membership to decide bound identity or access.

Missing upstream subjects produce explicit null display fields. Missing or
mismatched proof fails closed; transport failure remains a retryable error.
Neither case borrows a prior profile. An unbound local installation reads its
own profiles, narrowed by organisation and selected-team membership.

The existing bounded live cache owns TTL, weight, concurrency and invalidation.
Each application holds separate entries; the shared invalidation registry can
only discard entries. It cannot serve one application's data to another.

The render-free `@nessie/team-admin test:enterprise-sso` gate checks app
isolation, invalidation during an outage, exact-team proof, batching, rejection
of unrequested subjects and the local-only profile query. Run it through Turbo
with `DATABASE_URL` exported. Those projection tests use strict query fakes and
controlled upstream HTTP; they do not establish database migration coverage.

Private Agent Store checks receive canonical private identifiers through
`PrivateIdentifierInventoryDeps.readCanonicalIdentity`. The owning worker
composition binds that callback to the original publisher's captured proof and
selected team. A bound organisation with no callback or an unavailable authority
refuses the scan before reading local identity fields. Reviewer and foreign-org
proof cannot substitute for the publisher. Local installations retain their own
identifier inventory. These identifiers stay in process memory for the scan.

`test:live-identity-readers` on `@nessie/team-admin` covers that refusal, exact
source scope and outage behaviour alongside the display resolver checks. Local
avatar attachment references remain local; bound UOA profiles never receive a
local avatar attachment as fallback.

## API readers and fresh recipients

The API creates its person display resolver and identity directory once per app.
Authorized task, message, project, channel and watcher pages batch stable person IDs
inside the selected team. A missing canonical subject remains a null display;
transport outages return 503 and invalid acting proof returns 403. Neither path
borrows a copied profile. The signed-in account reads `self_identity` from the
same authenticated `/org/me` scope as its organisation hierarchy.

`listSelectedTeamPeople` validates the exact local organisation/team bindings and
acting UOA scope, then calls `uoaIdentityDirectory.listCurrent`. This fresh method
bypasses display caching. DM recipient checks and board watcher additions use its
current IDs rather than the person display cache or local UOA membership rows.
Creating a product principal stores only the verified stable UOA subject.
Bound private conversations retain product labels, not copied participant names;
participants are presented through live identity readers.

Local mode continues to read its own profiles and membership. Public contact and
newsletter forms use their product-owned form title for branding. A foreign bound
publisher without a permitted live identity scope has a null publisher label.

An ownership picker must let a person identify the recipient. Private mailbox
transfer refuses confirmation when both permitted canonical name and email are
unavailable. The API repeats that check on its fresh exact-team recipient read,
before any ownership transaction; it never requires a duplicate bound local
membership to make the transfer work.

The ownership transaction consumes the original caller's prepared human-authority
carrier under its row lock, including current local proof custody. It performs no
network request while locked. A private, process-local recipient snapshot binds the
fresh exact-team read to that actor, selected team and original proof; it expires
30 seconds after the read starts and cannot survive serialization. Revocation,
expired reads and an unidentifiable recipient leave ownership unchanged. The
mailbox owner foreign key references only the stable user anchor, not a copied
organisation membership; local mode still checks its own active membership.

Worker transcript cards, conversation searches, Clients history and DeepCRM
request labels use the worker's injected exact-team person reader. Missing names
stay unnamed; a directory outage pauses a human-authorized read and never serves
a durable profile copy. Machine-purpose work receives no person's directory
authority. Direct messages check current selected-team recipients, consume the
original actor under their write transaction, and persist the product label
`Direct Message`, without copying a target's name into the channel.

Public contact and signup mail use the product-owned form title as their sender
label. An unattended public submission does not read a UOA team profile.

Clients dashboard assignments, team members, assignee pickers and channel access
lists render a missing canonical name with the existing translated `Unknown user`
label. An assigned person with no available name remains assigned; the UI never
turns that state into `Unassigned`. Sorting preserves null DTO fields and puts
unavailable names after named people.


API card waiters and resolution attribution use the request's current people reader.
Account team labels are projected through the original request's exact selected-team
UOA proof, including administrative overview rows; retained SQL team names cannot
supply a bound label. Operational usage is selected-team scoped and names its people
and teams through those same current request readers. Billing compares the stable
person subject and exact team binding; a later product-account login does not replace
or invalidate the captured billing proof, whose custody is checked when signing.

Coding-session ticket work retains a null canonical author through the response
and computer view model. The existing session row renders the shared translated
`Unknown user` label; it does not borrow the machine owner or an old ticket label.
Computer ownership and standing-access attribution resolve that same common
translation namespace explicitly. Website-chat preview branding uses its
product-owned channel label, matching the public widget contract.

The agent index, pinned-model list and assistant detail/list tools consume the
original request or run carrier before listing private agents. A stable owner
foreign key alone grants no visibility; serialized or revoked custody returns no
bound rows. Current canonical organisation roles decide the admin arm. Owner
names on the index are projected through that same request's exact-team directory.
Coding-session ticket attribution checks the selected team's project access before
returning the ticket or author; the author name comes from the current directory.

Mailbox and Clients thread, browser and channel readers receive the actual original
request carrier. Realtime subscriptions re-prepare their captured socket proof;
delivery uses that same proof and current custody, never a later account login.
A bound organisation event does not depend on a copied local membership. Agent
activity and todo projections consume the reader before constructing the shared
private-agent predicate. Local installations keep their actual membership checks.
