# Board-source original authority

The existing Tickets connections settings owns account connection and reconnect.
A project's Sources panel owns source attachment, health and repair. This is a
server authority change within those surfaces; it adds no configuration page.

A connection belongs to one organisation, one selected team and one stable local
owner reference. The same provider account can be connected independently in two
selected teams. List, attach, reconnect, container inspection and removal keep
that team boundary. Owner names are current API-backed presentation data.

## Immutable credential epochs

Every explicit OAuth, Trello-token or pasted-key connection creates a new
`BoardSourceAuthorityEpoch`. Its stable organisation/team/owner and captured
original human proof references are immutable. It stores encrypted provider
credentials, never UOA profiles, roles, copied membership or confidential UOA
assurance references. The connection points to its current epoch. An earlier
source cannot become current again, even after clearing the pointer.

OAuth initiation captures the original selected scope and proof before leaving
Nessie. Callback completion re-admits that exact source. A new browser login or
changed selected team cannot substitute its authority. Provider verification
precedes publication of the epoch; custody is consumed again in the publication
transaction. A failed admission leaves the previous epoch untouched.

The provider's GET callback explicitly opts into public route admission: a
browser redirect cannot supply Nessie's bearer header. It remains globally
rate limited and consumes a single-use, expiring OAuth state before exchange.
This exception applies only to the callback; account listing, initiation,
API-key submission, Trello completion, container reads and removal require
normal bearer admission. Missing or invalid state cannot publish credentials.

Refresh rotates encrypted provider material within the same epoch. Its bounded
durable claim prevents concurrent refresh-token exchanges. Network requests run
outside product transactions; the response is written only after consuming the
same original proof and checking the current epoch again. A reconnect wins over
an old refresh response.

## Use and frozen publication

Credential loading resolves only the current epoch's original authorizer through
the application's human-admission factory. It never reconstructs a subject from
`ProductAccountLink`, local organisation membership or the caller's later login.
Each use consumes the prepared receipt and current-epoch fence under a transaction
without HTTP. Canonical selected-team membership and product project access must
still admit the original authorizer. The authoritative deadline is absolute and
at most sixty seconds; operation hops never extend it.

Provider adapters check the same attempt before and after their operations.
Their network envelope carries its original guard and deadline signal through
multi-request operations. Read results are not a new authorization grant.

Ticket-comment preparation freezes the exact connection epoch in both its
server-owned lifecycle row and its reviewed arguments/destination hash. The
connection's original grant is independent of the ticket-work owner grant. A
reconnect does not update an old draft or authorize it under the newer credential.
Ambiguous provider delivery retains the existing unknown-outcome handling.

## Deployment and legacy repair

Migration `20261018009000_capture_board_source_authority` is in the existing
deploy-incompatible drain manifest because it replaces the old organisation-wide
unique index used by previous Prisma upsert writers. Drain those replicas before
applying it. The additive tables do not backfill authority. Keep enterprise
activation gated until the original-source consumers and reviewed cutover are
verified. Existing sources without an epoch require explicit owner reconnect.


Migrations do not infer a selected team or original proof for old credentials.
Missing original authority refuses provider use. A legacy record is repairable
only by its actual owner in the current organisation, with every attached source
project inside the selected team. Explicit reconnect can bind that selected team;
a record spanning teams requires reviewed splitting. Source IDs, product grants,
identity links, tasks and historical receipts are preserved. No background job
adopts a new login or silently rebinds an old publication.


## Provider-person mappings

A mapping's internal storage key is the unambiguous JSON tuple of immutable
connection ID and the real provider tenant. It never enters a provider request
or an administrative label. Independent selected-team connections cannot read
one another's mappings. Legacy unscoped rows remain preserved but unread; the
existing People mapping editor creates explicit, scoped replacements.

Bound organisations never adopt provider users by email. Manual targets are
stable references admitted by the original epoch's canonical selected-team
roster. Saving consumes that snapshot, the actual caller and the independent
epoch under the same transaction as mapping writes and task reprojection. No
canonical profile or local membership row is created. Source-specific provider
attempts check the exact project's product permissions; losing a sibling
project's access does not disable other healthy sources on the connection.

The provider callback uses the existing trusted public-admin-origin resolver for
its exact opener message target and fixed Accounts return path. Missing origin
configuration supplies no handoff. It accepts no return URL from the browser.
Historical epoch access/refresh envelopes participate in the existing at-rest
key-rotation inventory with purpose validation and ciphertext compare-and-swap.


Provider result acceptance also locks the current source binding and consumes
its epoch in the write transaction. A late old attempt cannot overwrite a
reconnected source's health, checkpoint or webhook registration, or undo an
explicit pause. Denied/outage health writes are fenced to the captured epoch
without requiring a new human proof; they never authorize provider work.
Confirmed provider receipts reconcile against their verified frozen epoch and
never invoke the provider again or acquire the reconnect's grant.


Provider authentication lives in each adapter's OAuth/authentication module;
source operations keep their existing connection and epoch fences. Shared
`board-source-records` owns source read projection, while
`board-source-assignee-writeback` owns outbound person mapping. The existing
structure/write-back entry points re-export those public APIs. Route error
presentation remains separate from source workflows. These responsibility
boundaries do not change authority, credential custody or transaction ordering.
