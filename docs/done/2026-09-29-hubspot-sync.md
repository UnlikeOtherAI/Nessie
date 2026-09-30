# HubSpot ↔ DeepCRM customer sync

Implemented on 2026-09-30. The current contract is in
[HubSpot sync](../hubspot-sync.md), with actual local results in
[the verification guide](../testing/hubspot-sync.md). This is the reviewed
implementation plan; a fixture pass does not prove a live customer import.

## Brief and verified starting point

The user wants a Settings page that chooses **To HubSpot**, **From HubSpot**,
or **Both ways** for customer data, including existing names/company matches
and HubSpot email history. Email history belongs **only in DeepCRM activities**;
it must not enter Clients' inbox or wake replying agents.

At base `65e516ade9fe5a89c9ad42bc30ecdec287281fac`, Nessie already has a
team-scoped HubSpot private-app connection in Clients › CRM settings. Its
encrypted credential is a `CommsCrmAuthority.connectionRef`, its portal is
verified, and it reads HubSpot contacts directly. Choosing HubSpot there
replaces DeepCRM as the Clients authority and disables DeepCRM agent tools.
It is not a sync connection. No HubSpot-specific App Store integration is
seeded. Apps already owns generic MCP OAuth; creating a second OAuth stack
would be a defect. DeepCRM remains the external CRM; Nessie must not acquire
another customer/profile database or map HubSpot owners to UOA users by name.

Provider evidence: HubSpot's [OAuth/private app guidance](https://developers.hubspot.com/blog/hubspot-integration-choosing-private-public-hubspot-apps),
[unique-property upserts](https://developers.hubspot.com/docs/api-reference/legacy/crm/objects/objects/batch/upsert-objects),
and [email content permission](https://developers.hubspot.com/changelog/announcement-new-scope-required-to-get-the-content-of-email-engagements).
DeepCRM's local primary source verifies `crm_records_query`, `crm_record_get`,
`crm_record_create/update/assert`, `crm_links_list`, `crm_link`, and
`crm_activity_log`; the latter has a replay-safe `external_ref` and `about`
links. Its current `standard_crm` template has person/company/deal; its system
template owns activity/note/task, and `standard_service` adds tickets.

## Home and doorways

- One page, `/settings/hubspot`, in Your settings, with an explicit entitled
  team selector persisted as `?team=<id>`; changing account/team clears private
  drafts and preview data. A cold link to an unavailable team is an error.
- Clients › CRM settings links to the same page for its selected team. This
  page shows a sync connection; it never changes the Clients CRM choice.
- The page owns connection status/repair, one direction per object group,
  field/stage mapping, **Preview sync**, matching/conflict review, **Sync now**,
  durable progress, **Stop**, and **Resume**. Shared Settings/PageBody,
  FormField, TabBar/ChoiceGroup, Dialog and navigation surfaces are reused.
- The first delivery runs when a person presses Sync now. Every bounded step
  is a request driven by that person's open page and current sign-in; the
  worker and cron never execute the run. Closing the page leaves a resumable
  checkpoint. Saved directions are not an automatic schedule.

## Connection and authority

Use the existing encrypted secret store and HubSpot fixed-origin transport.
An entitled team owner/admin can reuse the team's existing HubSpot authority
credential, or connect a dedicated private-app token without changing CRM
authority. Probe the portal and required read scopes before storing it. Never
return the token/reference. A portal cannot silently change while links exist.
Disconnect stops runs and releases credentials only when unreferenced; customer
data in either CRM stays. A shared HubSpot portal is not per-user ACL: require
the same dedicated-team confirmation as the current HubSpot connection.

Every DeepCRM call uses the current person's UOA delegation for the exact
organisation/team and Nessie's existing instance MCP endpoint. All reads and
writes recheck live team entitlement and configuration standing. No background
admin impersonation, fallback identity, duplicate profile or UOA owner mapping.
An ordinary member sees read-only status; an agent cannot invoke setup routes.

## Coverage and mappings

Directions include **Off**, **To HubSpot**, **From HubSpot**, **Both ways**.
Group rows cover contacts, companies, deals, tickets, tasks, notes, calls,
meetings, and email history. Default all off. Contacts/companies precede deals;
record links precede activity history. Missing DeepCRM schemas or provider
permissions leave the relevant group visibly unavailable with its reason.

Read both schemas live. Populate explicit field mappings for the current
standard templates, retaining typed personal names, lists, phones, domains,
currency, dates, lifecycle/pipeline stages, email subject/body/date/direction,
and record relationships. Extra customer fields are mapped explicitly using
the same schema-backed editor, rather than silently dropped. Different select
option and pipeline IDs require saved option mappings; unmapped required
values block that record. HubSpot owner IDs never become UOA actor references.
Read-only/system/computed attributes are not writable destinations. Files
are referenced only when the provider offers authorized readable metadata;
inaccessible attachments are counted and named as incomplete coverage, never
claimed imported. No remote attachment download or email sending is introduced.

Emails are historical CRM engagements, not every email in a connected inbox.
Use HubSpot's email engagement API with its required content scope; preserve
sender/recipients, timestamp, subject, body and associated customer IDs in
DeepCRM activity data where its schema supports them. References include
portal and source email ID. Repeated imports update the same historical
activity. An email without a visible linked customer is held for review.
HTML is treated as untrusted provider content; no script or remote image runs.

## Matching before creation

1. Revalidate an existing pair by portal/team/object/record IDs.
2. Exact unique email/domain identifiers can nominate an existing counterpart;
   ambiguity (multiple candidates, duplicate identifiers or conflicting links)
   always blocks. A nominee is a **link**, never a destructive CRM merge.
3. Name/company matching uses the model through the existing Ledger inference
   path. Plan a domain refactor before reusing the contact judge; its current
   contact-only payload cannot be reused unchanged for CRM company/deal rows.
   Name spellings, aliases, non-English names and company suffixes are evidence
   for the model, never deterministic meaning heuristics.
4. Preview presents candidates side by side with the reason and source IDs:
   **Link these**, **Choose another**, **Create a separate record**, **Skip**.
   No name-only automatic merge. The model has no tool authority.
5. An incomplete candidate search or unavailable judge does not prove a record
   is new: block creation until the person explicitly chooses a separate row.

Persist only scoped paired IDs, reviewed dispositions, source versions,
HMAC field baselines and run/cursor metadata in Nessie. Read preview labels and
values live as the reviewing person; do not persist copied profiles, email
bodies or model payloads. Freeze a reviewed preview by versions; stale source
or changed mapping invalidates it before writes.

## Transfers, conflict review and recovery

- One-way modes only write the chosen destination. Both ways compare mapped
  fields with the last successful per-side baseline; unchanged fields do not
  echo back. If both changed a field, hold the record for **Use HubSpot**,
  **Use DeepCRM**, or **Skip**. Initial conflicting existing records also need
  that choice. Additive relationships are linked idempotently; deletions,
  destructive merges and relationship removals are not propagated.
- Use DeepCRM expected_version and deterministic idempotency keys. HubSpot
  creates use a verified unique external-reference property with batch upsert,
  so a lost response cannot duplicate a customer record. Activity object types
  that cannot carry a unique property use an operation journal: a lost create
  response enters delivery-unknown and requires reconciliation before retry.
  Probe/prepare the property
  before the run; schema refusal leaves the run blocked rather than retrying a
  blind POST. Creating/defining a field must respect the provider's approval
  contract. Read HubSpot again just before patching; it offers no general CAS,
  so the remaining upstream edit race is documented rather than called solved.
- A durable run freezes directions/mappings and progresses in bounded steps
  under a database lease and fence, checkpointing each successful record.
  Reload resumes from the checkpoint; a second API cannot run it concurrently.
  No mutable per-process authority. Each step acts for its current authorized
  human; another person must explicitly adopt/resume with refreshed preview.
- Stop/disconnect fence subsequent writes. A provider write already sent can
  finish; reconcile its unique reference on resume. Retry timeouts/rate limits
  with bounded Retry-After, never a blind create. Errors and partial coverage
  are reported by category/count; an exhausted page cap means incomplete,
  never success. Explicit Resume opens another bounded window from the saved
  cursor so large imports can continue. Audit transitions/counts/IDs, never
  tokens or customer text.

## Verification and delivery

Shared schema/route tests cover owner/admin/member/foreign-team/agent gates,
CSRF, credential redaction, token reuse and portal rotation, unavailable schema,
required scopes and malformed provider results. Sync tests cover all directions,
typed mappings, option conflicts, pagination, matching and changed previews,
existing/duplicate names and domains, both-side edits, repeated email import,
associated records, inaccessible/large email bodies, ambiguous writes,
rate limits, disconnect/stop and two-process claims.

Run package tests through Turbo with an isolated migrated DATABASE_URL,
focused lint/typechecks and headless Playwright at desktop/phone widths. The
durable browser flow opens the Settings doorway, connects a fixture, saves
directions, reviews matching names/companies, imports historical email, checks
progress/reload/resume and read-only/failed states. Inspect screenshots. Local
provider fixtures do not prove a live portal import. All commits are pushed;
one final PR is opened only after the brief audit and checks, and merged when
the required gate is green. Clean up this task's worktrees/branches afterward.

## Review

Kimix approved the plan on 2026-09-29 with a required execution clarification
and two repair-UX improvements. The run model above is explicitly driven by
the person's current HTTP requests, and group repair names missing scopes and
the required DeepCRM schema. The review was read and its verified repository
claims corroborated. CLI ancillary ChatGPT authentication emitted warnings;
the Kimi model round-trip and completed report succeeded. The report is in
`docs/reviews/2026-09-29-hubspot-sync-plan-kimix.md`.
