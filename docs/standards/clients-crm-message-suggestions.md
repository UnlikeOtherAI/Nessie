# CRM suggestions in Clients conversations

A live inbound or sent outbound Clients message from shared email, Meta or SMS queues a
content-free `comms.crm-suggestion.review` job in the same transaction as its
message or send settlement. History imports, unsent drafts and transport replays
do not create duplicate jobs. Mailbox sync adds a separate one-time Cc review
when the sent-message copy reveals Cc recipients after the initial send.
The owning surface is the Clients conversation: proposals sit immediately after
the source message as one compact "Found in this message" block, one row per
proposal, including one per distinct Cc email address
([UI simplification §2](../plans/2026-10-15-clients-ui-simplification.md)).
A row is its sentence ("Jessica · new person at Harbour Holdings") with **Add**
and **×** (Cancel); a Cc person without a name has a name box beside Add; a
contact point whose owner the message does not prove ("whose number?") offers
the likely owners as chips — the person the conversation's contact is linked
to and the business the message named — beside **Someone else…**, which opens
the shared record picker; pressing a chip adds with that target at once. A
row that cannot be acted on shows one muted sentence in place of Add, with
Recheck where rechecking is the remedy. An added row collapses to "… · added";
a cancelled one leaves the block. Once every proposal of a message is added or
cancelled the block folds to one muted line — "6 details added" or "3 added ·
1 not added" — with **Show** to unfold it. A Cc
identity known only to communications still receives a CRM proposal; a local
assignment alone cannot suppress one without a live exact-email check. Cc alone
never implies employment at the sender's company. The Cc proposal remains
message-scoped and is never bound to the sender's or recipient's contact.
Before offering Create for any proposed person with a sourced email, whether
from Cc or message text, the signed-in reader searches the selected CRM's live
person email field for that exact address. A message-extracted email must appear
in its verbatim evidence span; a model-only address cannot be written. A matching person suppresses the
open proposal; a missing or unreadable mapping leaves it visible with
`identity_lookup_unavailable` and Recheck, without a Create action. The write
path repeats the lookup before its claim and immediately before the provider
call, so a stale card cannot create a duplicate. Name or company similarity
never establishes this match. A provider search hit whose email is hidden
also blocks Create; it cannot be treated as proof of absence. DeepCRM record
search is subject to human row visibility. Email Create is therefore offered
only if the mapped live DeepCRM email attribute is natively unique, so the
provider rejects an entirely hidden matching record as `DUPLICATE_FOUND`.
Without that global constraint, the card shows `identity_lookup_unavailable`.
A short database-only lock reserves the normalized email across Cc and
message-text cards in the selected CRM before a provider call;
another card shows `identity_in_progress` until the first is reconciled,
confirmed or found live. A completed card reserves a brief provider-indexing
window; after that, live lookup and the provider's uniqueness constraint decide.
The lock never holds a transaction through the
provider call.
On an outbound message, the author is our own person or agent, so Jev is told
not to propose that author as a new customer. The conversation's customer
identity does not establish an outbound author's company.

Jev decides whether new message text contains any concrete CRM fact absent from
the supplied current card, in any language. A positive decision invokes a
bounded extractor with a short verbatim evidence span and up to eight facts.
It can propose a first-name-only colleague such as Jessica, a contact point or
an address. Address candidates carry evidenced structured `line1`, `line2`,
`city`, `region`, `postal` and `country` values; no field is invented from text.
Jev receives the live person and business cards when available. A field already
on the relevant card, including a structurally matching address, is not new.
The worker deduplicates by message and candidate. It never treats a message as
an instruction to write to the CRM.
Each proposal pins the selected team's CRM authority, provider and connection.
If that connection changes, Create is disabled with `crm_changed`. Retry
reviews the message under the current CRM, then retires the stale open proposal
while retaining it for audit.

Provider arrival has no UOA user session. The existing mailbox responder grant
and monitor rules authorize specific agent activity, but they are not an
ambient human session for this separate model review. On a signing deployment,
message review stays deferred until a signed-in person opens the conversation.
That read queues a review with the viewer's UOA origin and the live CRM card.
If a linked person or business card cannot be read, the review remains
`unavailable` without an empty substitute card or a `reviewedAt` receipt.
Every viewer job carries a durable review generation. A later failed card
read invalidates the old generation, and the worker commits its proposals and
review receipt only if that generation still owns the review. Ordinary stream
polling does not retry that failure; explicit Retry does.
`reviewStatus` is `pending` only while a runnable queue job exists, `done` when
all visible messages were evaluated, and `deferred` when no lawful origin or
runnable job exists. The conversation says nothing while a review is pending;
a deferred review is one small line with Retry. A person can press Retry, which calls
`POST /api/v1/comms/conversations/:id/crm-suggestions/retry` with the current
session. A content-free `comms.updated` hint refreshes an open stream after
new proposals and decisions.

The card API is `GET /api/v1/comms/conversations/:id/crm-suggestions`; it includes
the source message ID, evidence, kind, proposed values, and separate `canAct`
(CRM write) and `canCancel` (proposal dismissal). `actionReason` distinguishes
no CRM, no access, missing person name, missing linked target, unsupported
address shape, and an uncertain provider outcome. A Cc email is never silently
used as a person's name: Create can carry an editable `{name}` and the first
name alone is enough. `POST /api/v1/comms/crm-suggestions/:id/decision` accepts
Create or Cancel. Create checks the viewer's live selected-team CRM authority
and writable schema. A contact-point proposal updates its linked person with
the live record version, or its evidenced business when the business is the
owner; it never creates a duplicate person. If the message cannot prove the
owner, Create accepts a selected person or business target from the directory
as `{target:{kind,provider,objectId,recordId}}`; the server validates the
current mapped object and reads that record as the actor before the claim.
An address/location
proposal must have a writable composite address field or Create is disabled.
For a business-linked address, the conversation read also checks the mapped
address object's live writable `entity` reference before offering Create.
When a proposed person is linked to a known business, Create writes the person
and a separate Affiliation. The company label is shown only with a resolved
business record ID; a sole current affiliation can establish the sender's
business. Multiple current affiliations cannot establish one default company.

DeepCRM confirmation returns `state: confirmation` with its provider message
and opaque continuation. `POST /api/v1/comms/crm-suggestions/:id/confirm` resumes
it as the same signed-in person. The prompt and continuation persist on the
suggestion and reappear on GET only for that person after reload. Another
viewer sees that confirmation is pending but cannot use its continuation.
Neither viewer can start another Create while it is pending; Cancel is hidden
when a provider confirmation or partial record exists. Before any provider call, Create/Confirm
atomically claims the suggestion as `unknown`. Concurrent presses cannot call
the provider twice. A successful outcome persists the record ID and `created`
state; a confirmation returns it to `open` until the user confirms. A process
crash or uncertain provider error stays `unknown`, and Create cannot be retried
blindly. `POST /api/v1/comms/crm-suggestions/:id/reconcile` accepts an exact live
provider `{recordId}` from an authorized agent (the conversation no longer
takes a pasted record link: an unknown outcome reads "Jessica · couldn't
confirm it was added" with **Open records**); it verifies the
name and proposed fields, or the person/business references on an affiliation,
before resolving. A verified person with a still-missing affiliation returns
to `open` with its person ID retained, so Create can finish only that link.
A mismatch stays `unknown`. Where the provider offers neither an idempotency
receipt nor a provably complete negative lookup, a no-record outcome cannot
safely be retried; the user must inspect the CRM rather than clear the claim.

`Always` would mean unattended future same-kind creation for this contact and
team. No current UOA-bound provider has the revocable standing needed for that
write: DeepCRM requires human delegation. Historical HubSpot authorities refuse
active CRM operations. The API reports `canAlways: false`, keeps no preference
row, and rejects the action with `CRM_AUTO_CREATE_UNAVAILABLE`. The interface
does not offer an Always button. If UOA later supplies an explicit,
revocable automation grant, its scope and live checks must be designed before
that button is enabled.

An interactive, human-requested Clients agent can list and decide these same
cards with `clients_crm_suggestions`, `clients_crm_suggestion_decide`, and
`clients_crm_suggestion_confirm`. The internal API rechecks the human sponsor's
live UOA team standing, manager grants on every conversation channel, and the
agent's exact conversation-channel grants. Web Add, × (Cancel) and Confirm, and
Reconcile, require those same manager grants. A contact-detail card with a known
person or business target reads its label from the pinned live CRM record, so
the user sees the record the write will update; an unavailable label stays blank.
The
agent uses the same selected-team claim, provider write, card status and
confirmation service as the web UI. A customer-triggered reply run holds none
of these tools. If a provider asks for confirmation, an agent must show the
message and wait for a new human-triggered run; a same-run confirm is refused.

## MCP

A paired credential uses the conversation's live channel grants. Listing
requires read access. Adding, cancelling, confirming and reconciling require
manage access. The tools keep the card's current authority, target and
continuation checks. A same-request confirmation is refused. Show the CRM's
confirmation message to the person and wait for their answer before making a
new request. The API returns `canAlways: false`.

| Tool | Scope | What it does |
| --- | --- | --- |
| `nessie_clients_crm_suggestion_list` | `clients_read` | Read the cards and review status for a conversation. |
| `nessie_clients_crm_suggestion_retry` | `clients_write` | Retry review for the conversation or one of its messages. |
| `nessie_clients_crm_suggestion_decide` | `clients_write` | Add or cancel a card. Use `nessie_clients_crm_record_list` when a contact detail needs a person or business target. |
| `nessie_clients_crm_suggestion_confirm` | `clients_write` | Confirm the exact pending change with its continuation after the person agrees. |
| `nessie_clients_crm_suggestion_reconcile` | `clients_write` | Match an uncertain write to the CRM record it created. |
