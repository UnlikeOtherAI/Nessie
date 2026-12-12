# UOA directory events and profile authority

UOA owns people, their names, email addresses, pictures and memberships. Nessie
stores the stable `User.uoaSub` reference and its product-specific data. UOA-bound
principals use the existing API-backed display readers. The authority cutover's
read-only inventory and reviewed apply remove historical copies after original
assurance, hierarchy and stable-reference prerequisites pass. Webhook delivery
never bypasses that cleanup or grants identity authority. See
[UOA authority cutover](uoa-authority-cutover.md). Local accounts retain their
existing local profiles.

UOA issues genuine version-one proof after fresh completed independent confidential
authorization, including below the legacy enforcement floor. Raising
`minimum_assurance_version` is not a prerequisite for that issuance. Verify an
actual fresh Nessie authorization has the exact selected organisation/team and
original confidential custody before promoting the strict consumer. Another
product's global proof cannot establish Nessie's scope. Proof-less legacy
refresh families never acquire authority from a later sign-in. Producer issuance,
the protected deployment floor and reviewed identity cleanup are separate gates.

The producer is `UnlikeOtherAI/UnlikeOtherAuthenticator`, not the marketing
website repository. UOA writes reference-only directory outbox rows in the same
transaction as profile/avatar and organisation/team membership changes. Its
operator-configured delivery worker POSTs `person.changed` to Nessie's
`/api/auth/uoa/directory-webhook` endpoint. The dedicated
`UOA_DIRECTORY_WEBHOOK_SECRET` must match that product's UOA target secret; it
must never reuse a domain bearer, signing key or user credential.

Headers `X-UOA-Timestamp` (Unix seconds) and `X-UOA-Signature` (hex HMAC-SHA256)
authenticate the original bytes of `<timestamp>.<body>`. Nessie rejects clock
skew greater than five minutes, mismatched domains and malformed events. UOA
re-signs retries with the current timestamp, retaining the original event id and
occurrence time. The payload contains only ids: event, product domain, UOA
organisation/team and subject. Names and email addresses never enter durable
webhook or realtime logs.

Nessie resolves only an exact mapped organisation/team and publishes the
reference through its existing team-scoped `directory.updated` websocket/SSE
transport. The event's idempotency key and occurrence timestamp remain stable
across retries; the realtime row and its notification commit together. Delivery
checks the current reader's team entitlement. An open view reads just
`GET /api/v1/identity/users/by-subject/:subject` and updates or removes that subject's cached
row. A missing/removed person returns 404. A newly admitted person materialises a
subject-only product reference, never a profile or membership copy.

The exact read reuses UOA's existing selected-subject members API:
`GET /org/organisations/:orgId/teams/:teamId/members?subject_ids=<subject>&status=ACTIVE&limit=100`.
The reader supplies its original-assurance credential through the shared signed
assertion builder; the request never borrows a later sign-in's proof. The current
team and per-field permissions remain UOA's decision. The single-person path
bypasses display reuse, and the receiving API instance invalidates only this
external organisation's bounded in-memory display caches. Every API replica
receiving the PostgreSQL person event does the same before fan-out.

Configure the dedicated webhook secret at both services, with the UOA target's
domain equal to Nessie's `UOA_DOMAIN` and HTTPS URL equal to the Nessie endpoint.
Pending deliveries remain durable during a consumer outage. Follow the existing
reviewed authority rollout before applying profile/hierarchy cleanup. Registration
and a real provider change must be verified separately from synthetic evidence;
merging either repository alone does not establish live synchronization.

Pure team directory publications are durable: `realtime_events.team_id` retains
the audience, and replay selects only the current selected team. The original
team-only transport was ephemeral, so a webhook retry could otherwise lose both
its notification and its idempotency key. Mixed audiences such as a private
agent plus a team retain their existing live-only semantics; they are never
converted into team-wide replay. SSE hydration rechecks current team entitlement
before returning the backlog or flushing pending events.

Open WebSockets also retain a directory-only cursor. After a PostgreSQL LISTEN
gap, the hub replays only that socket's exact team's durable directory IDs,
rechecks current original-assurance entitlement and invalidates its organisation's
display reuse. Live events arriving during repair are buffered and merged by id.
Private agent/channel/message streams do not acquire a new replay audience.
Recovery rechecks current entitlement and socket liveness after every replay
read, before sending its references; withdrawal closes the socket without
advancing its cursor.

Socket registration is synchronous so drain and close can remove a socket even
while its initial directory cursor query is pending. Exact-team directory hints
received during that query are held until an authorized subscription replays
from before the earliest captured id. Cursor failures close the socket for
reconnect; completion never re-registers an already closed socket.

## App sign-in team classification

For signed native app entry configs, the Authenticator uses the sibling endpoint
`POST /api/auth/uoa/team-interfaces` at the registered directory target. The same
HMAC headers authenticate a version 1 `team.interfaces` body, containing the
product domain and up to 40 exact `orgId` and `teamId` pairs. Nessie returns only
those pairs and their product interface. Existing and pending product-created
families remain family before and after local materialization. Deploy the
Authenticator’s interface-aware release before enabling the matching Nessie
sign-in configs.
