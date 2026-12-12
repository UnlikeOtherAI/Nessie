> Retired on 2026-11-04. Historical design only; HubSpot is now an agent connector.

# HubSpot ↔ DeepCRM sync

**Your settings › HubSpot sync** owns the connection, directions, field
mappings and reviewed sync runs. **Clients › Settings › CRM** links to the
same page for its active team. `/settings/hubspot?team=<team-id>` is the
direct doorway. Teams come from the viewer's live entitlement, not the
session's ambient team. A team owner or administrator configures and runs
sync; ordinary members see redacted status. Directions and field mappings
save as they change — a direction at once, a mapping once it rests — as one
whole configuration, and **Preview sync** waits until the last change has
been saved, since it reads the saved state.

The Clients CRM directory accepts the shared pager's optional
`direction=forward`. Provider cursors require an explicitly selected team;
Previous follows the cursors already visited rather than asking the CRM
for backward pagination.

## Connect and choose data

The page can reuse a team's existing HubSpot connection from Clients, or
accept a dedicated HubSpot service key/private-app access token. Choose
**Personal access key** in **Key type** to use a personal key instead. It verifies
the portal and contact read access before storing an encrypted secret. The
token must have object and property access for every enabled group; email
content additionally requires `sales-email-read`. A successful initial
connection does not assert write permission for every object. Missing
permission is reported when preparing fields, previewing or transferring.
The portal confirmation matters: its customer data is shared with this
team, rather than governed by each person's DeepCRM record permissions.

Personal keys use HubSpot's fixed `localdevauth` JSON exchange rather than
being sent as CRM bearers. The key remains encrypted under the sync reference;
derived access tokens stay in a bounded process cache and renew on their next
use within a minute of expiry. Refused exchanges are not cached. The returned
portal must match the saved connection on every provider resolution. This
supports the permissions granted to that key; it does not add email or ticket
access. HubSpot recommends service keys for durable data integrations.

Clients, spreadsheet import and sync share one bounded HubSpot bearer
transport, also used by the personal-key exchange. It preserves upstream HTTP status for definite write refusals,
while sync can pause on rate limits and treat an ambiguous delivery separately.
Connection probes report HubSpot reconnect, missing-scope and rate-limit
repairs separately from the person's Nessie/DeepCRM access.

The existing instance-level DeepCRM MCP configuration and the current
person's UOA delegation supply DeepCRM access. This page does not install
another OAuth flow or change Clients' choice of CRM. Generic Apps connections
and a connection in another application do not supply a credential to this
page. UOA still owns human identity and membership; CRM customer data stays
in HubSpot and DeepCRM.

Clients, its record editor and sync share the same human DeepCRM transport,
including current-session delegation for the exact external team and record
editor continuations. A missing UOA organisation or team binding is refused
before delegation is requested.

Contacts, companies, deals, tickets, tasks, notes, calls, meetings and email
history each have **Off**, **To HubSpot**, **From HubSpot**, and **Both ways**.
All start off. Expand **Field mappings** to choose the fields to transfer,
including custom fields. The editor reads both schemas live. Stage values
need explicit option mappings, amounts need their currency, and structured
names/addresses/lists need enough destination properties. No name splitting,
currency conversion, list truncation or owner-name-to-UOA mapping occurs.
An unsupported value is held for review.

**Prepare sync fields** adds a unique external reference to customer objects
and the DeepCRM historical-email metadata/note-date fields where needed.
DeepCRM can require its own approval. Missing object templates are repaired
in DeepCRM (`standard_crm`, `standard_service` for tickets, and the system
activity/task/note template); preparation creates integration fields, not
replacement object templates.

## Review before syncing

**Preview sync** reads bounded pages, companies before contacts and customer
records before activities. Previously paired IDs are revalidated. Exact
email/domain matches can nominate a counterpart; names and company context
can produce model suggestions. Every new pair still requires a person's
choice. Incomplete search or unavailable model suggestions never prove
that a customer is new.

Matching uses bounded JSON extractions with room for the configured model's
reasoning before the answer. Exhausted, malformed or refused responses leave
the source row in review; they do not authorise customer creation.

Identifier searches follow DeepCRM's live field cardinality: multi email/domain
fields use exact canonical element membership; scalar fields use equality.
A malformed email/domain keeps that source record in review with an incomplete
search, while the preview continues. Schema, access and other provider failures
still pause the run. A shared domain never automatically links records.

Compare the live records and choose **Link these records**, search for
another name/company, use an exact record ID, **Create a separate record**,
or **Skip**. Linking pairs records; it does not merge or delete them.
Both-way conflicts offer **Use HubSpot** or **Use DeepCRM** for each field.
One-way sync writes only its chosen destination. Both-way sync compares
per-side field baselines so an unchanged field does not echo back.

Associated customers must already be paired and readable. Relationships
are additive. An existing DeepCRM relationship with a single-valued side
must be reviewed in DeepCRM; sync cannot replace that relationship.
Private or restricted DeepCRM records, including associated customers,
cannot be exported into a team-wide HubSpot portal.

## Historical emails

HubSpot email engagements import **only into DeepCRM activity history**.
They do not create mail, conversation messages, notifications or replying
agent runs in Nessie. This imports recorded CRM engagements, rather than
every message in a connected mailbox.

The activity preserves the original timestamp, subject, body, direction,
sender/recipient headers, HTML and attachment references where the provider
exposes them. At least one visible paired customer is required. Metadata
and body size limits fail visibly rather than truncating history. HTML is
shown as text in review; scripts and remote images do not execute. File
bytes are not downloaded or uploaded. Keep the required metadata and
historical-date mappings enabled. Re-imports use the same portal/email
reference and update the existing historical record.

Exporting an email creates a historical HubSpot CRM engagement, not an
email delivery. Sync has no SMTP or send-email path.

## Progress and recovery

**Sync now** runs through bounded HTTP requests while the owning person's
page is open. Saved directions do not schedule automatic sync. Closing the
page leaves durable progress; return to continue or resume a paused run.
Each source scans at most 400 pages before pausing. **Resume** (or explicit
adoption) opens the next bounded window at the saved provider cursor, retaining
the records already read. A large import is never marked complete just because
that window ended.
Another entitled administrator can explicitly **Resume as me and review**,
which invalidates previous unsent approvals and rechecks live records.
Only one active run exists per connection, and a database lease prevents
two pages/API instances from executing the same step concurrently.

Changes to mappings stop the old run and require a new preview. Stop,
disconnect and reconnect invalidate its lease. A provider request already
sent can still finish. A journaled write whose response is lost becomes
**Reconcile delivery**: locate and confirm the delivered record, or explicitly
skip it after inspection. Configuration changes, new runs and blind creation
are blocked while delivery is unresolved. A checkpointed created ID remains
available for reconciliation. Customer creation uses unique reference
upserts where supported; engagement creation without a unique property is
never blindly replayed.

DeepCRM updates use `expected_version`. HubSpot is read immediately before
an update, but its API has no general compare-and-swap: an edit arriving
between that final read and PATCH can race the update. Rate limits, missing
permissions, stale previews and exhausted page limits remain visible
incomplete states. Deletions and relationship removals are not propagated.

Nessie stores encrypted connection references, scoped paired IDs, operation
identities, versions, cursors and keyed field hashes. Customer labels, field
values, email bodies and model prompts are read live and are not retained
in sync tables or audit payloads. Audit entries describe scoped transitions
and counts. Disconnecting does not delete either CRM's customer records or
a Clients credential that the page reused.

## Verification

The provider, database and headless browser checks are documented in
[HubSpot sync testing](testing/hubspot-sync.md). Fixture passes prove the
implementation and recovery contracts; they do not prove a live portal's
permissions, installed DeepCRM templates or imported customer data.
