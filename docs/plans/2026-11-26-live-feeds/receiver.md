# Live feeds: the Feedwire receiver

Nessie implements a conforming Feedwire v1 **receiver**
([SPEC.md §13](https://github.com/UnlikeOtherAI/feedwire/blob/main/SPEC.md#13-conformance)). This page fixes
only what the spec leaves to receivers. Where this page and the spec disagree, the spec wins and the
disagreement is a bug here. Back to the [overview](overview.md).

## The spec inside Nessie

* `packages/feedwire` holds `schemas/feed-schema.json`, `schemas/messages.json` and `examples/` copied
  byte-for-byte from the pinned Feedwire tag, plus `feedwire.upstream.sha256`. `scripts/verify-feedwire-vendor.mjs`
  (modelled on `verify-billing-protocol-vendor.mjs`) fails `pnpm lint` when a byte differs. `.gitattributes`
  marks the directory `-text` so Windows checkouts keep LF.
* The package exports typed validators compiled from those schemas (Ajv 2020, pinned) and the event-schema
  derivation of [§6.2](https://github.com/UnlikeOtherAI/feedwire/blob/main/SPEC.md#62-validation), ported
  from `scripts/validate.py`. Its tests replay `examples/session.jsonl` exactly as the reference script does
  and run the reference negative cases; a receiver reply that differs fails.
* Until Feedwire tags `v1.0.0`, Nessie pins the commit and bumps it in its own PR.

## Feeds

Prisma, main database (identity rule: a UOA subject reference only, never names or emails):

```prisma
model Feed {
  id              String     @id @default(cuid())
  organizationId  String
  teamId          String
  name            String     // 1–80, shown in Tables and to agents
  tokenHash       String?    @unique // null until first issuance
  tokenHint       String?    // last 4 characters, for "…a3f9" in the interface
  policy          Json       // FeedPolicy, storage.md
  state           FeedState  @default(waiting)
  schema          Json?      // the current feed schema, as received
  schemaHash      String?
  schemaVersion   Int        @default(0)
  streams         Json?      // stream name → table ids and column map, storage.md
  connectionId    String?    // the live connection, see "One connection per feed"
  lastConnectedAt DateTime?
  lastEventAt     DateTime?
  createdBySubject String    // UOA subject of the person, or of the person the agent acts for
  createdInThreadId String?  // when an agent created it: where the first schema is posted
  createdAt       DateTime   @default(now())
  updatedAt       DateTime   @updatedAt
  versions        FeedSchemaVersion[]
  @@index([teamId])
}

model FeedSchemaVersion { feedId String; version Int; hash String; schema Json; receivedAt DateTime @default(now())
  feed Feed @relation(fields: [feedId], references: [id], onDelete: Cascade)
  @@id([feedId, version]) }

enum FeedState { waiting connected disconnected paused full }
```

`waiting`: created, never connected. `paused`: a person paused it; connections are refused with 4401 until
resumed. `full`: the team's Tables limits refused a stream's tables (4006).

## Tokens

* Format `nfd_` + 32 random bytes, base64url. Stored as sha256 only; shown once, in the creation dialog and
  after a rotation. A rotation or revocation closes the live connection with 4401 (via the control channel
  below).
* `feed_create` leaves the token hash empty and returns the feed ID and a setup link. An authenticated
  person with permission to manage that feed opens the link and issues the token once. The API generates
  the token and atomically saves its hash and hint only while the hash is empty. Only the request that
  commits the update receives the token. If that response is lost, the person can rotate the token.
* A token is write-only: no Feedwire message reads stored data, and no Nessie route accepts a feed token.

## Endpoints

| | |
|---|---|
| WebSocket | `GET /api/feeds/v1` with `Upgrade`, registered `{ websocket: true, config: { public: true } }` like the executor daemon socket; auth inside the handler |
| HTTPS fallback | `POST /api/feeds/v1/events`, `PUT /api/feeds/v1/schema` ([§9](https://github.com/UnlikeOtherAI/feedwire/blob/main/SPEC.md#9-http-fallback)) |
| Hosts | any API host; the token selects the team. Tenant-host CORS does not apply (no browser) |

The upgrade is refused (HTTP 400) without `Sec-WebSocket-Protocol: feedwire.v1`, and with 401 without a valid
token, before the socket opens. `session.hello` announces:

```json
{"protocol":"feedwire.v1","receiver":{"name":"nessie","version":"<release>"},
 "feed":{"id":"<Feed.id>","schemaHash":"<Feed.schemaHash|null>"},
 "limits":{"frameBytes":65536,"eventsPerPush":500,"eventsPerSecond":50,"burst":500},
 "retention":{"detail":"<policy.detail>","keep":"<policy.keep>"},"features":[]}
```

`eventsPerPush` is 500 because Tables writes at most 500 rows per call (`TABLE_FIXED_LIMITS.maxRowsPerWrite`).

## One connection per feed, across API instances

A socket lives on one API process. Control messages travel on a Postgres NOTIFY channel `feed_control`
through the existing `PgRealtimeTransport`:

| Message | Sent when | The process holding the socket |
| --- | --- | --- |
| `{feedId, connectionId, kind: "claim"}` | a new connection authenticated (after writing `Feed.connectionId`) | closes its older socket with 4409 |
| `{feedId, kind: "refresh"}` | a person or agent asked for a schema refresh | sends `schema.get` |
| `{feedId, kind: "revoke"}` | token rotated or revoked, feed paused or deleted | closes with 4401 |

A refresh while no socket is open sets nothing: the next connection asks for the schema anyway.

## Validation and answers

Exactly the spec, using `packages/feedwire`:

1. Every frame is parsed and validated against `#/$defs/fromProducer`; failures are answered with -32700,
   -32600, -32601 or -32602 and counted. Ten in 60 s close the socket with 1008.
2. A schema reply is validated (JSON Schema, cross-field rules, and Tables' own rules: field keys reserved in
   Tables are mapped, see [storage.md](storage.md#columns)), then stored as a new `FeedSchemaVersion` when its
   hash differs. Invalid: error 4005 back to the producer, previous schema kept, the feed shows the error.
3. `events.push` without a schema: 4001. Unknown stream: 4002. More than 500 events: 4004.
4. Every event is validated against its stream's derived event schema plus `future_time` and `too_old`
   (older than `policy.keep`). Any error: 4007 with every error, nothing stored.
5. Otherwise the events are written ([storage.md](storage.md#writing)) and the result is sent after the
   transaction commits.

## Rate and size

* Per connection a token bucket of 50 events/s with a burst of 500; an empty bucket answers 4003 with
  `retryAfterMs`. A producer that keeps pushing into an empty bucket for 60 s is closed with 4429.
* HTTPS pushes share the bucket through the existing database-backed rate limiter, keyed by feed.
* Frames over 64 KiB close with 1009 (the WebSocket plugin's `maxPayload`).
* Pings every 30 s; 90 s without traffic or pong closes with 1001. No total lifetime.

## Feed states in the interface

| State | Shown as | Clears when |
| --- | --- | --- |
| waiting | "Waiting for the first connection" with the endpoint and an example | the producer connects |
| connected, no schema | "Connected — the producer has not described its data" | a valid schema arrives |
| connected | "Live" with last event time and events today | — |
| schema invalid | "The producer's description has errors" with the 4005 list | a valid schema arrives |
| disconnected | "Last seen <time>" | the producer reconnects |
| paused / full | "Paused" / "Out of room in Tables" with what to do | a person resumes / makes room |

## Errors from Nessie's side

| Situation | Answer |
| --- | --- |
| Tables disabled for the deployment (`NESSIE_TEAM_DATA=off`) | upgrade refused with 503; feeds hidden in the interface |
| Team database out of room (`maxBytes`, `maxTables`, `maxColumns`, `maxRows`) | 4006 `feed_full`; feed state `full`; a notification to the feed's creator |
| Team database unavailable or moving | 4003 with `retryAfterMs` 5000 (the producer resends; nothing lost) |
