# KiloMayo HubSpot import diagnosis

## Requested outcome

Import KiloMayo's HubSpot customer records and recorded email history into
the real KiloMayo DeepCRM team. Resolve existing customer/company matches
before creation. Emails remain historical DeepCRM activities.

## Live evidence

The entitled team selected through Nessie's team switcher is KiloMayo
(`85af45a5-da72-4e9f-ab69-be7716b02c22`). The supplied session was initially
scoped to UnlikeOtherAI; the existing renewable browser session successfully
switched to KiloMayo on the canonical application host.

HubSpot refused both `GET /integrations/v1/me` and a bounded
`GET /crm/v3/objects/contacts` read with HTTP 401 and the structured category
`EXPIRED_AUTHENTICATION`. Connection validation failed before storing a
credential or starting an import. No customer records were transferred.
The rejected key was cleared from the masked form. No credential is recorded
in this document or retained in local files.

Nessie's connection form displayed a sign-in/access repair instead of asking
for a current HubSpot token. The portal probe calls the shared transport,
which throws `HubSpotHttpError`; connection validation lets this reach the
route as `CustomerProviderError('UNAUTHORIZED')`. The sync object transport
already translates the same status into `HUBSPOT_RECONNECT_REQUIRED`.

## Repair and verification plan

1. Refactor the sync provider's existing HubSpot HTTP-status translation into
   one exported function in its owning module. Reuse it for the connection
   probe. Preserve unrelated DeepCRM/user authorization failures.
2. Add a route/database regression for refused portal probes: HTTP 401 asks
   for a HubSpot reconnect, HTTP 403 names missing scopes, and HTTP 429 names
   rate limiting. Confirm failed validation preserves the existing connection,
   config, run and secret reference and stores no submitted replacement key.
3. Extend the existing headless browser flow to render the reconnect guidance,
   remain disconnected after refusal and succeed on a corrected retry.
4. Run the focused API/provider/Postgres suite through Turbo against a dedicated
   migrated test database, the headless sync suite, lint and type checks. Keep
   durable logs/screenshots outside disposable worktrees. Deliver through one
   green PR and clean only this task's resources.
5. Continue the live import when a current token is connected through the
   masked KiloMayo form. Read actual object counts, permissions and both schemas;
   prepare the required DeepCRM fields, map values without truncation, review
   matching/conflicts, apply the import and verify destination counts and
   historical-email records. Report any unsupported data or provider refusal
   rather than claiming an incomplete import succeeded.

## Current blocker

A current HubSpot token is required to read the portal or run the import.
The user has been asked to enter it directly in the encrypted connection flow.
No HubSpot writes, messages or customer deletions are part of this import.
