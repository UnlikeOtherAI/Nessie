# UOA directory events and profile authority

UOA owns people, their names, email addresses, pictures and memberships. Nessie
stores the stable `User.uoaSub` reference and its product-specific data. UOA-bound
principals have null local profile/password fields; the migration removes old
copies and a database constraint prevents reintroducing them. Local and generic
OIDC accounts retain their existing fields.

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
`GET /api/users/by-subject/:subject` and updates or removes that subject's cached
row. A missing/removed person returns404. A newly admitted person materialises a
subject-only product reference, never a profile or membership copy.

The exact read calls UOA's
`POST /org/organisations/:orgId/teams/:teamId/people/resolve` with at most100
explicit subjects and the current reader's signed assertion. UOA authorizes the
selected team and returns only requested subjects. Team managers alone receive
email addresses. `@nessie/team-admin` owns the shared batched reader;
`readUoaPersonDisplays` joins already entitled product rows to current UOA
profiles without treating old local membership projections as identity proof.

Deploy UOA's exact resolver and outbox migration before deploying Nessie's
profile-removal migration. Configure the dedicated webhook secret at both
services, with the UOA target's domain equal to Nessie's `UOA_DOMAIN` and HTTPS
URL equal to the Nessie endpoint. Pending deliveries remain durable during a
consumer outage. Registration/configuration and a real provider change must be
verified separately from synthetic test evidence; merging either repository
alone does not establish live synchronization.

## Clients human references

Clients message authors, Inbox assignees, dashboard assignees, endpoint grants,
contact merge actors and record-link actors resolve only the exact human IDs
already admitted by their source read. `readPersonDisplayNames` uses local
profiles only in an unbound installation. A bound organisation reads UOA as the
original selected-team reader and never falls back to stored author labels.
If no authorised reader or display name is available, the response retains its
stable actor ID and omits the name (nullable author fields or empty legacy
label fields). Provider-owned customer identities and agent names keep their
own authorities.

An anonymous website visitor has no UOA directory grant. The public transcript
therefore omits a UOA human author's first name; it does not expose a durable
profile snapshot. Restoring that name requires an explicit purpose-bound UOA
contract for the published reply, rather than a backend impersonation grant.
