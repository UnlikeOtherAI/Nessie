# Contact identities, merge suggestions and the Contacts section

Status: design contract, 28 September 2026, for the Opus implementation waves in
[delivery](delivery.md). Nothing here is a shipping claim. When a brief and
this document disagree, this document wins; when the code and this document
disagree, the code wins and the deviation is reported in the PR.

One person reaches the business through several identities: a WhatsApp
number, an Instagram account per brand, an email address. Respond.io answers
this with a local contact store, Merge Suggestions on its Dashboard and a
Contacts section (All, Lifecycle, Segments, Blocked Contacts). Nessie's
Clients section answers it without a second customer store: the selected CRM
owns the person's record ([architecture](../architecture.md) §2); Nessie owns
the **channel identities** it ingests, the **contact** that groups them, the
**link** from that contact to one CRM record per scope, the **suggestions**
that two contacts are one person, and the **merge** that acts on them.

## Table of Contents

| Chapter | What it decides |
| --- | --- |
| [Identity model](identity-model.md) | What a channel identity is per provider, how it is captured from the existing intake, the contact that groups identities, the contact-anchored CRM link that replaces the per-conversation link, scoping, Prisma shapes, the migration |
| [Suggestions](suggestions.md) | The closed list of structural evidence, when each source is evaluated, dedupe and persistent dismissal, entitlement, where model judgment fits |
| [Merge](merge.md) | What a merge writes locally and in each CRM, survivorship, redirects, unmerge and its limits per provider, split, audit, concurrency |
| [Surfaces](surfaces.md) | The Contacts section and submenu, the list and its columns, contact detail, the review dialog, the Dashboard card, the in-conversation doorway, phone and Back, the registry rows, copy and aria |
| [API](api.md) | Route contracts, error codes, who may do what, refresh |
| [Delivery](delivery.md) | Three waves with exclusive paths, verification cases, documentation obligations |

## Decisions, each once

| Decision | Choice |
| --- | --- |
| Where the person lives | The CRM record, read live through the existing `CustomerProvider` facade (`api/src/services/comms/customer-provider.ts:4-8`). Nessie stores no name, company, lifecycle, email or phone of its own. |
| What Nessie persists | `CommsContactIdentity` (provider-stable sender key captured at ingestion), `CommsContact` (the grouping, no profile fields), `CommsContactRecordLink` (contact → one CRM record per authority), `CommsContactSuggestion` (evidence and its dismissal), `CommsContactMerge` (the reversible act), and `CommsActivity` rows for each decision. |
| Scope | A contact belongs to one Clients team, the team of the endpoint that received the identity (`CommsEndpoint.teamId`, `api/prisma/schema.prisma:10929`). Suggestions and merges never cross a team ([architecture](../architecture.md) §2 "no silent cross-team merge"). Brands stay endpoint filters. |
| The conversation's customer | Derived: conversation → streams → identity → contact. `CommsCustomerLink` (per conversation, `schema.prisma:11122-11139`) is replaced by the contact-anchored link and its rows are migrated. |
| Evidence | Structural facts only: a CRM record's phone or email equal to an identity's key, an Instagram username equal across two Instagram endpoints, an adapter-supplied provider link. Names are never compared by code (`AGENTS.md:162-177`). An agent may later file a suggestion as model judgment; it never merges. |
| Merge | Always local. CRM records merge only when both contacts are linked to different records in the same authority and the person opts in: DeepCRM through `crm_merge_records` (reversible), HubSpot through its contacts merge (irreversible, opt-in per merge, default off). |
| Unmerge | Restores exactly what the merge moved. DeepCRM records are restored through `crm_unmerge`; a HubSpot record cannot be, and the restored contact returns unlinked with the reason on screen. |
| Home and doorways | Contacts (`/comms/customers`) with the submenu All · Merge suggestions · Lifecycle; contact detail at `/comms/customers/:contactId`; the Dashboard Merge suggestions card; the conversation's customer panel; the Inbox row's customer label. |
| Out of scope, and why | Segments, Tags and Blocked contacts. Segments and tags are CRM attributes (HubSpot lists and properties; DeepCRM `crm_list_*` and `crm_view_*`), and a Nessie copy would be the second customer store this plan forbids. Blocking is a sending policy that belongs with the automatic-reply grants ([architecture](../architecture.md) §6), not an identity fact. Facebook Messenger ingestion is not in scope; the identity model reserves its shape. Endpoint verification (the verifier capability, [architecture](../architecture.md) §4) is a separate slice and hangs on the identity, which is why the link moves off the conversation now. |
| Refresh | Bounded polling and mutation invalidation, as the rest of Clients (`admin/src/facades/comms/hooks.ts:35-36,57,74`). No new realtime kind. |

## Vocabulary

| Term | Meaning here |
| --- | --- |
| Endpoint | One connected business identity: a mailbox, a WhatsApp number, an Instagram professional account (`CommsEndpoint`). |
| Stream | Ordered correspondence between one endpoint and one customer address (`CommsStream`, `schema.prisma:10985-11003`). |
| Channel identity | One provider-stable way a person reached an endpoint: an email address, a WhatsApp `wa_id`, an Instagram-scoped user id. |
| Contact | The Nessie grouping of a person's channel identities inside one Clients team. It carries no profile. |
| Record | The customer in the selected CRM, addressed by `CommsCustomerKey` (`packages/schemas/src/comms-customers.ts:4-9`). |
| Record link | The contact's association with one record per authority. |
| Suggestion | A persisted, dismissible claim that two contacts are one person (`merge`) or that a contact is one CRM record (`link`), with its evidence. |

## Where the existing code contradicts the plan documents

- [Interface](../interface.md) §1 says the first visit opens the Inbox; the
  code and [dashboard](../dashboard.md) §1 open the Dashboard. This document
  follows the Dashboard contract.
- [Architecture](../architecture.md) §4 places verification on the exact
  receiving endpoint; the code places `verification` on a per-conversation
  link (`schema.prisma:11128`). This document moves the link to the contact
  and leaves verification to the verifier slice, on the identity.
- The Contacts directory today lists CRM records and doubles as the link
  chooser (`admin/src/pages/comms/CommsCustomersPage.tsx:14-134`). This
  document makes it a list of contacts and moves the chooser into a dialog on
  the contact and on the conversation's customer panel.

## Open questions for the user

1. **HubSpot write-through.** Default: a merge of two contacts linked to two
   different HubSpot records merges the HubSpot records only when the person
   ticks "Also merge in HubSpot (cannot be undone)", off by default. The
   alternative is never writing a merge to HubSpot and leaving the second
   record linked to nothing. Confirm the default.
2. **Facebook Messenger.** Not in scope here; the identity key shape is
   reserved (page-scoped id). Confirm it stays out until an adapter exists.
3. **Who may merge.** Default: the same standing that links a customer today,
   `manager` on every endpoint either contact was reached through
   (`api/src/services/comms/access.ts:171-174`). The alternative is team
   owner or admin standing (`canConfigure`,
   `api/src/routes/comms/customer-authorities.ts:33-35`). Confirm.
4. **DeepCRM link suggestions are evaluated on demand under the viewer**,
   because DeepCRM reads need that person's own connection
   (`api/src/services/comms/customer-provider-resolution.ts:76-87`). HubSpot's
   are evaluated at ingestion under the team token. Accept the asymmetry, or
   defer HubSpot's to on-demand too so both providers behave the same.
5. **Agent-filed suggestions.** The evidence kind `agent` is reserved and the
   tool ships with agent triage, not in these waves. Confirm, or pull the
   tool into wave 1.
