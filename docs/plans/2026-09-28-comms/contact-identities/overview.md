# Contact identities, merge suggestions and the Contacts section

Status: design contract, 28 September 2026, amended the same day with the
user's decisions (§"Settled"), for the Opus implementation waves in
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
| [Identity model](identity-model.md) | What a channel identity is per provider, the sender name it carries, how it is captured from the existing intake, the contact that groups identities, the contact-anchored CRM link that replaces the per-conversation link, scoping, Prisma shapes, the migration |
| [Suggestions](suggestions.md) | The closed list of evidence, exact name equality, the model-judged shortlist and its judge call, when each source is evaluated, dedupe and persistent dismissal, entitlement, the run-time agent tool |
| [Merge](merge.md) | What a merge writes locally and in each CRM, survivorship, redirects, unmerge and its limits per provider, split, audit, concurrency |
| [Surfaces](surfaces.md) | The Contacts section and submenu, the list and its columns, contact detail, the review dialog, the Dashboard card, the in-conversation doorway, phone and Back, the registry rows, copy and aria |
| [API](api.md) | Route contracts, queue jobs, error codes, who may do what, refresh |
| [Delivery](delivery.md) | Three waves with exclusive paths, verification cases, documentation obligations |

## Decisions, each once

| Decision | Choice |
| --- | --- |
| Where the person lives | The CRM record, read live through the existing `CustomerProvider` facade (`packages/team-admin/src/comms-customer-provider.ts`). Nessie stores no company, lifecycle, email or phone of its own; the one name it stores is the sender name a channel reported for an identity ([identity model](identity-model.md) §1). |
| What Nessie persists | `CommsContactIdentity` (provider-stable sender key and the provider's sender name, captured at ingestion), `CommsContact` (the grouping, no profile fields), `CommsContactRecordLink` (contact → one CRM record per authority), `CommsContactSuggestion` (evidence and its dismissal), `CommsContactJudgement` (one model verdict per pair), `CommsContactNameEmbedding` (a projection of the sender name), `CommsContactMerge` (the reversible act), and `CommsActivity` rows for each decision. |
| Scope | A contact belongs to one Clients team, the team of the endpoint that received the identity (`CommsEndpoint.teamId`, `api/prisma/schema.prisma:10929`). Suggestions, judgements and merges never cross a team ([architecture](../architecture.md) §2 "no silent cross-team merge"). Brands stay endpoint filters. |
| The conversation's customer | Derived: conversation → streams → identity → contact. `CommsCustomerLink` (per conversation, `schema.prisma:11122-11139`) is replaced by the contact-anchored link and its rows are migrated. |
| Evidence | Structural facts — a CRM record's phone or email equal to an identity's key, an Instagram username equal across two Instagram endpoints, an adapter-supplied provider link — plus the two forms of name evidence the user authorised on 28 September 2026: **exact name equality** (`exact_name`: NFC, trimmed, whitespace collapsed, case-folded, diacritics kept; deterministic, no model call) and a **model judgement** (`model_judgement`) over a bounded embedding shortlist for every other candidate. `AGENTS.md:162-177` governs meaning and intent; an equality check interprets nothing, and everything short of equality is judged by the model, never by another string rule. |
| The judge | A worker job on the deployment's utility-model lane (`worker/src/run/execute/utility-model.ts:14-39`, falling back to the deployment model exactly as memory extraction does), attributed to Ledger with `systemComponent: 'comms-contact-judge'` under the origin that caused the work. Input is names, handles, providers and endpoint labels only. Each pair is judged once per input hash, `not_same` is persisted and never re-asked, and a per-team hourly cap bounds spend ([suggestions](suggestions.md) §6). |
| Merge | Always local. CRM records merge only when both contacts are linked to different records in the same authority and the person opts in: DeepCRM through `crm_merge_records` (reversible), HubSpot through its contacts merge (irreversible, opt-in per merge, "Also merge in HubSpot (cannot be undone)", off by default). |
| Unmerge | Restores exactly what the merge moved. DeepCRM records are restored through `crm_unmerge`; a HubSpot record cannot be, and the restored contact returns unlinked with the reason on screen. |
| Who may act | `manager` on every endpoint either contact was reached through (`api/src/services/comms/access.ts:171-174`), the standing that links a customer today. |
| Providers' evaluation asymmetry | HubSpot evidence is evaluated at ingestion under the team token; DeepCRM's on demand under the viewer, because DeepCRM reads need that person's own connection (`api/src/services/comms/customer-provider-resolution.ts:76-87`). |
| Home and doorways | Contacts (`/comms/customers`) with the submenu All · Merge suggestions · Lifecycle; contact detail at `/comms/customers/:contactId`; the Dashboard Merge suggestions card; the conversation's customer panel; the Inbox row's customer label. |
| Out of scope, and why | Segments, Tags and Blocked contacts. Segments and tags are CRM attributes (HubSpot lists and properties; DeepCRM `crm_list_*` and `crm_view_*`), and a Nessie copy would be the second customer store this plan forbids. Blocking is a sending policy that belongs with the automatic-reply grants ([architecture](../architecture.md) §6), not an identity fact. Facebook Messenger ingestion stays out of these waves: the page-scoped key shape is reserved ([identity model](identity-model.md) §1) and lands with the Meta integration adapter being built in a separate session. Endpoint verification (the verifier capability, [architecture](../architecture.md) §4) is a separate slice and hangs on the identity, which is why the link moves off the conversation now. |
| The `agent` evidence kind | Kept beside `model_judgement`, because the two differ in input, principal and disclosure: the judge reads names under a bounded background job; the agent tool is a run reading conversation content, whose reads must feed the disclosure sink. The tool ships with agent triage ([suggestions](suggestions.md) §5). |
| Refresh | Bounded polling and mutation invalidation, as the rest of Clients (`admin/src/facades/comms/hooks.ts:35-36,57,74`). No new realtime kind. |

## Vocabulary

| Term | Meaning here |
| --- | --- |
| Endpoint | One connected business identity: a mailbox, a WhatsApp number, an Instagram professional account (`CommsEndpoint`). |
| Stream | Ordered correspondence between one endpoint and one customer address (`CommsStream`, `schema.prisma:10985-11003`). |
| Channel identity | One provider-stable way a person reached an endpoint: an email address, a WhatsApp `wa_id`, an Instagram-scoped user id — with the sender name the provider attached. |
| Contact | The Nessie grouping of a person's channel identities inside one Clients team. It carries no profile. |
| Record | The customer in the selected CRM, addressed by `CommsCustomerKey` (`packages/schemas/src/comms-customers.ts:4-9`). |
| Record link | The contact's association with one record per authority. |
| Suggestion | A persisted, dismissible claim that two contacts are one person (`merge`) or that a contact is one CRM record (`link`), with its evidence. |
| Judgement | One persisted model verdict on one pair of contacts: same, not the same, or unsure, with a short reason. |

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

## Settled

The five questions the first version left to the user were answered on
28 September 2026 and are recorded above, each once:

1. Name matching — the user overruled "names are not evidence": exact
   equality is structural evidence and every other candidate is judged by a
   model within these waves (Evidence, The judge).
2. HubSpot write-through — as designed, opt-in per merge, off by default (Merge).
3. Who may merge — manager on every endpoint either contact came through (Who may act).
4. DeepCRM on demand versus HubSpot at ingestion — accepted as designed, an
   orchestrator decision (Providers' evaluation asymmetry).
5. Facebook Messenger — out of these waves; the reserved key shape lands with
   the Meta adapter (Out of scope).

No open questions remain.
