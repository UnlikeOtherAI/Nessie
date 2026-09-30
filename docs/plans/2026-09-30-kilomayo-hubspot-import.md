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

Sending the supplied personal access key directly as a bearer produced HTTP
401 with `EXPIRED_AUTHENTICATION`. That was the wrong authentication flow,
not evidence that the newly generated key had expired. The official CLI's
exchange, `POST /localdevauth/v1/auth/refresh` with
`encodedOAuthRefreshToken`, succeeded and identified portal **49235508**, KiloMayo.
The derived bearer can read contacts, companies, deals, tasks, notes, calls
and meetings, including their property schemas. Tickets and emails returned
HTTP 403. The email response names `crm.schemas.emails.read`,
`crm.objects.emails.read` and `sales-email-read` as acceptable read scopes.
No customer records have been transferred, and no credential is recorded
in this document or retained in local files.

The settings form initially supported only direct bearer credentials. A second
delivery blocker is independently visible in code: the sync secret store
mints `secret_hubspot_sync_*`, but neither the MCP resolver nor the at-rest
rotation inventory recognises that family. Its current encryption purpose is
`mcp.oauth`; register that existing purpose without changing ciphertext.

Nessie's connection form displayed a sign-in/access repair instead of asking
for a HubSpot connection repair. The portal probe calls the shared transport,
which throws `HubSpotHttpError`; connection validation lets this reach the
route as `CustomerProviderError('UNAUTHORIZED')`. The sync object transport
already translates the same status into `HUBSPOT_RECONNECT_REQUIRED`.

## Repair and verification plan

1. Add an explicit Personal access key choice beside the existing service/private
   app bearer choice on Settings → HubSpot sync. Extend the shared connection
   schema with a distinct `personal_access_key` source. Never infer a credential
   type from its contents or silently retry a refused bearer as a different type.
2. Keep the personal key encrypted in the existing secret store under
   `secret_hubspot_sync_personal_*`; bearer connections retain their current
   family. Register `secret_hubspot_sync_*` as `mcp.oauth` in resolution and
   rotation. No database migration or identity changes are needed.
3. Own the fixed-origin, bounded personal-key exchange in the HubSpot transport
   domain, reusing its timeout, response limit, redirect and safe-fetch rules.
   Validate the returned portal, bearer and expiry. Keep derived bearers only
   in a bounded process cache keyed by a credential digest, coalesce refreshes,
   and renew before expiry. Every provider resolution verifies the portal still
   matches the reviewed connection. Exchange or portal failures happen before
   storing a replacement credential or writing CRM data.
4. Refactor the sync provider's existing HubSpot HTTP-status translation into
   one exported function in its owning module. Reuse it for the connection
   probe. Preserve unrelated DeepCRM/user authorization failures.
5. Add exchange tests for the actual JSON flow, bounds, status translation,
   expiry renewal, overlapping refreshes and portal mismatch. Add encrypted
   credential resolution and rotation regressions for the sync reference family.
   Add a route/database regression for refused portal probes: HTTP 401 asks
   for a HubSpot reconnect, HTTP 403 names missing scopes, and HTTP 429 names
   rate limiting. Confirm failed validation preserves the existing connection,
   config, run and secret reference and stores no submitted replacement key.
6. Extend the existing headless browser flow to choose a personal key, render
   reconnect/scope guidance, remain disconnected after refusal and succeed on
   retry. Verify the control on phones and keep all seven locales complete.
7. Run the focused API/provider/Postgres suite through Turbo against a dedicated
   migrated test database, the headless sync suite, lint and type checks. Keep
   durable logs/screenshots outside disposable worktrees. Deliver through one
   green PR and clean only this task's resources.
8. Continue the live import when the personal key is connected through the
   masked KiloMayo form. Read actual object counts, permissions and both schemas;
   prepare the required DeepCRM fields, map values without truncation, review
   matching/conflicts, apply the import and verify destination counts and
   historical-email records. Report any unsupported data or provider refusal
   rather than claiming an incomplete import succeeded.

## Evidence and scope limits

The supplied key is valid; its granted permissions currently exclude tickets
and email history. A full import needs those permissions separately. Import
the accessible groups only after the real DeepCRM schema, destination access
and reviewed matching path succeed; report excluded groups explicitly.
No HubSpot writes, messages or customer deletions are part of this import.

Official exchange contract:
[HubSpot CLI implementation](https://github.com/HubSpot/hubspot-local-dev-lib/blob/main/utils/personalAccessKey.ts).
HubSpot recommends service keys for durable data integrations; supporting an
explicit personal key here serves the requested authenticated manual import
and does not widen its scopes or grant new write authority.

## Destination discovery

Saving KiloMayo's DeepCRM choice succeeded with the live human session and
reported that the team is ready. The customer directory then returned HTTP
400, before calling DeepCRM: the actual response was `VALIDATION_ERROR`,
unrecognised query key `direction`. The shared pager sends `direction=forward`;
this directory's strict list schema omits it, while the CRM record-editor list
already declares optional `direction: 'forward'`.

Align the customer directory with that existing forward-only contract. Accept
optional literal `forward`, continue to reject `backward`, retain explicit-team
cursor continuation and verify the HTTP path with the entitled database fixture.
This repairs the doorway used to inspect imported customers without introducing
a second pager or changing entitlement. The seven accessible HubSpot groups
contain 14,105 non-archived records according to the live search totals.
The portal's account currency is CZK. A complete read of all 1,441 deal
currency properties confirms CZK on every deal, including thirteen distinct
pipeline/stage combinations. Import mappings must preserve those stages.

## Implemented repair and local verification

The explicit personal-key flow, encrypted reference resolution/rotation,
connection error translation and forward directory contract are implemented.
The dedicated Postgres suite passes all 79 HubSpot sync tests with none skipped.
Schema, MCP management and admin suites pass 516, 483 and 2,963 tests respectively.
The headless browser suite passes the connection, refusal/retry, reviewed
matching, history and recovery flows; all seven phone locales were visually
checked. The first browser attempt lacked the admin's built client-core dependency;
building that dependency through the admin Turbo test closure resolved it.

The live DeepCRM record-type directory confirms Activities, Companies, Deals,
Notes, People and Tasks for KiloMayo. Its Companies editor reports no visible
records. These live reads verify destination access, not a completed import.
Durable local logs and screenshots live outside the disposable worktrees in
`~/.nessie/testing/kilomayo-hubspot-import-20260930/`.

## Live connection and matching repair

PR #1037 was merged and promoted to production. The real KiloMayo team is
connected to portal 49235508 through the masked personal-key form. The company
sync reference was prepared, and five explicit company field mappings were
saved for HubSpot-to-DeepCRM import. Industry and lifecycle options preserve
the source labels; existing choices were retained. The one populated company
annual-revenue amount declares USD in `hs_annual_revenue_currency_code`, so
that mapping uses USD independently of the account/deal currency.

The company preview read its first page of 25 HubSpot IDs, then paused with
`DEEPCRM_VALIDATION_FAILED` before the first customer write. The native query
compiler confirms that multi domains/emails require exact element membership
rather than scalar equality. The reviewed repair is recorded in
[the identifier query review](../reviews/2026-09-30-hubspot-identifier-query.md).
Dirty identifiers remain in per-record review instead of ending the scan.

The complete readable source census is contacts 2,661; companies 3,350;
deals 1,441; tasks 4,035; notes 1,080; calls 150; meetings 1,388. It totals
14,105 non-archived records. Company domains include 148 duplicate groups
covering 568 source companies; a shared domain must never collapse those IDs.

Deal objects/properties are readable, but both the legacy and current
`2026-09` pipelines endpoints return HTTP 403 with an explicit refusal of
user-level OAuth tokens. Tickets and emails also remain unreadable. A full
import requires a service/private-app connection with the required read
permissions; adding a scope to the current personal key is not proof that its
pipeline restriction is repaired. No HubSpot writes or customer deletions
are authorised. At this checkpoint, no customer records have been imported.

## Company preview after promotion

PR #1041 was promoted at `36ee8fdbc14ba1b2a2fefba2323ae3f012ccb04a`.
Resuming the existing preview through the human settings page succeeded and
advanced beyond 200 company records. Every new pair remains in review, with
zero handled records and no customer writes.

The matching model test answers, but each suggestion call consumes the entire
250-token completion allowance without usable JSON. The reviewed diagnosis
and purpose-specific allowance repair are recorded in
[the matching output review](../reviews/2026-09-30-hubspot-matching-output-budget.md).

A fresh native-validator census now reads 3,351 source companies: 1,566 lack
domains, and 160 canonical domain collision groups cover 624 companies.
Contacts still number 2,661, with 1,268 missing both first and last names.
DeepCRM requires a populated person name. Those source gaps need review;
names must not be invented and shared domains must not collapse source IDs.
