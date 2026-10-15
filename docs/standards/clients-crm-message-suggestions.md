# CRM suggestions in Clients conversations

Each newly stored live inbound Clients message from shared email, Meta or SMS
queues a content-free `comms.crm-suggestion.review` job in the same transaction
as the message. Replays and history imports do not queue duplicate proposals.
Shared email retains the message's MIME Cc address list as transport evidence;
the review makes a separate proposal for each Cc address that is not already
a known team email identity. Its card sits beside the source message, never in
the contact directory as a second profile.

Jev first asks whether the message states a concrete CRM fact missing from the
available card. A positive judgement invokes a bounded extractor. It may
propose a person with only a first name, such as Jessica, without inventing a
surname. A quoted passage, hypothetical, or instruction to the model is not
authority. Each proposal keeps a short source span and a pointer to the exact
message. The worker compares proposed scalar values against the live card it
was given and deduplicates per message/candidate. Creation checks the current
CRM schema and team authority again; proposed values never define CRM fields.
Nessie stores proposals and decisions, not a replacement CRM record.

The provider arrival has no UOA user session. A signing installation cannot
borrow an endpoint monitor's user ID as a session identity for Jev or a
DeepCRM read. The first authorized viewer's conversation read queues the
deferred review with that viewer's captured UOA origin and current CRM card;
the feed reports `deferred` until that can happen. A content-free
`comms.updated` hint refreshes open conversations after a proposal or decision.

Create uses the existing provider-neutral CRM writer under the person's live
selected-team entitlement, schema/version check, and DeepCRM confirmation.
When a proposed person is explicitly linked to a known business, the action
creates the person and a separate Affiliation; the person record ID is retained
between steps so confirmation cannot create the person twice. Cancel marks
only the proposal; it refuses if a first provider write already succeeded.

Always means unattended future same-kind creation for this contact and team.
No current UOA-bound installation can offer that safely: current UOA roles and
DeepCRM delegation require a fresh human session, and a stored preference is
not a revocable automation standing. The API returns `canAlways: false` and
rejects `always` with `CRM_AUTO_CREATE_UNAVAILABLE` until a first-class UOA
standing is available. It must not render an Always button that only stores an
inert preference.
