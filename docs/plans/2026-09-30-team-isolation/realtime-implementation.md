# Team isolation realtime implementation

The existing live document, thread, user-event and WebSocket surfaces retain
their current entry points. Product events belong to the originating real team;
an organisation subscription or a recipient user cannot expand that owner.

## Publication and metadata wire

All product publications persist first in a signed, pinned native transaction.
Thread publications use `ThreadStreamEvent`; user and transient publications
use `RealtimeEvent`. A transient document or thinking row expires after sixty
seconds and never enters durable reconnect replay. Document diffs stay intact
in that scoped row even when they exceed PostgreSQL's notification limit.

The sole product channel is `nessie_realtime`. Each notification has exactly
`v`, `eventId`, `organizationId`, `teamId` and `lane`. Event text, document cells,
audiences, identity labels, credentials and session revocations are excluded.
Unknown/extended shapes and cursors exceeding PostgreSQL bigint are refused.
Thread cursors additionally fit the existing JavaScript safe-integer protocol.

Insertion and announcement commit together. Ordering advisory locks include
organisation, team and resource; idempotency keys are unique within the real
team. A publisher resolves every structural audience target under its own
admission before inserting. Database reference guards additionally enforce
payload source relationships.

## Subscriber authority and recovery

The private listener uses the dispatch metadata credential and checks its
closed catalogue. It cannot hydrate a product row. The hub first matches each
connection's immutable real-team tuple, then refreshes that connection's
original verified `TeamAdmission` outside both authority contexts. Hydration,
resource predicates and delivery execute under that fresh authority. The
session generation, subject version, original capability fence and external
bindings must still match immediately before sending.

Each subscriber orders its own references. Its queue holds at most 128
references; hydration buffers hold at most 5,000 durable events. Overflow
announces the existing content-free `realtime.gap` recovery frame and closes
the affected generation. Thread replay is bounded at 5,000 rows with an explicit
truncation result. Failed listener recovery closes the unreadable generation
and discards its buffer. A retired connection never flushes buffered content.

Replay includes the canonical owner in every predicate. Resource audience and
executor-presence access checks also apply to replay; recipient equality does
not skip them. Live-only thread events retain their existing exclusion from
backlog painting. Transient events recover through the existing document
bootstrap, spreadsheet catch-up or presence refresh paths.

## Evidence and remaining delivery

The uncached Turbo `test:team-isolation` runtime task combines the shared
authority tests and the actual restricted PostgreSQL realtime suite. With the
private dedicated fixture exported, 22 tests passed with zero skips. Its
realtime checks cover large content over an exact metadata wire, sibling-team
hydrate/replay exclusion, independent equal idempotency keys, rejected foreign
targets/audiences, transient expiry, concurrent publication order, malformed
wire rejection and original-session revocation. Fixture directory provisioning
uses the isolated migrator; every product creation/publication/read uses the
restricted facade. The fixture never modifies the shared development database.

That evidence covers the transport and signed PostgreSQL boundary. It does not
prove the complete API hub, rendered team switches, native delivery or production.
The fixed replay-prune broker, full historical realtime regression migration,
integrated API flow tests and headless rendered verification remain required.
The ordered incompatible cutover must drain every old content-bearing listener
before this wire becomes live; old generations cannot serve alongside it.
The obsolete replica revocation callback and old-build compatibility tests are
removed: their publisher and wire no longer exist. The genuine restricted
realtime suite above verifies the fixed metadata wire and original-session
refusal instead. Logout does not broadcast a second session authority channel.
