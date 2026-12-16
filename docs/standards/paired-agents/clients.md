# Paired agents: Clients tools

This chapter of [paired agents](../paired-agents.md) lists what a paired
program can do in Clients and the scope each action needs. The invariants,
scopes and consent rules in the main standard apply to every tool here.

- [Newsletter signup forms](../newsletter.md#signup-forms-over-mcp) and
  [contact forms](../contact-forms.md#mcp) use the selected team's form editor
  permissions. Resending a signup confirmation requires `clients_send`.

Three scopes reach Clients: `clients_read` (the inbox, contacts, contact
lists, newsletters and contact forms), `clients_write` (notes, taking,
assigning and closing conversations, contact lists, preparing newsletters) and
`clients_send` (a reply, a first email or a first text — anything a customer
receives). Each tool calls the function the Clients route calls; the
conversation note, claim and update routes and tools share
`services/comms/conversation-changes.ts`.

- **`clients_send` allows customer messages.** It is
  a standing permission, unlike publishing, because the product owner decided that
  a program may answer customers for a person who allows it; the person can
  leave it off and keep every send to themselves. A send needs everything the
  person's own Send needs — the conversation assigned to them, a responder
  grant, the reply to the customer's latest message, the revisions they read —
  and leaves a `comms.customer_message.sent` audit entry carrying the
  credential, because the message itself is authored as the person.
- **A program is never Meta's human agent.** Its Facebook and Instagram
  replies keep the standard 24-hour window (`McpClientsRuntime`), as Nessie's
  own agents do ([`clients-meta-channels.md`](../clients-meta-channels.md)).
  Reading tells a customer nothing: no read receipt, no typing bubble, and a
  program's read does not mark the conversation read for the person.
- **Newsletter** tools draft emails, start them from Nessie's designs, keep the
  team's brand, configure follow-up, review audiences and read delivery. Test send, Send, Schedule, Resend and Resume require
  `clients_send` and the same authority as in Clients › Newsletter.
  See the [paired newsletter tools](../newsletter.md#paired-mcp-programs).
- [Clients conversations](../clients-conversations.md#mcp) covers Inbox filters,
  sender history, linked tickets, message dispositions, resuming the channel agent,
  received files and images, and draft review.
- Channel services, outreach batches and message templates use the same
  selected-team services as their UI. `clients_read` discovers channels,
  definitions, batch reports, templates and service-request outcomes;
  `clients_write` configures services, prepares and reviews batches, changes
  wording and submits WhatsApp wording for provider approval. Batch Send and
  Resume require `clients_send` and the channel's current send authority.
  Send admits only the exact completed review revision. MCP cannot resolve a
  human approval card. Service setup cannot grant an app, browser or calendar
  connection; the existing writer validates each named resource.
- CRM business/location records and structured opening hours use canonical
  Clients product actions and DeepCRM's native MCP under the same selected UOA team. Nessie does not introduce
  a second CRM store or substitute a generic note for typed hours. Photo
  interpretation belongs to the model; see the [photo journey](../../testing/clients-mcp-photo.md).
- Paired clients can review and act on [message CRM suggestions](../clients-crm-message-suggestions.md#mcp)
  and run [Add contacts imports](../comms-contact-lists.md#mcp), including file uploads.
  The person opens the provider address for Mailchimp or LinkedIn sign-in.
- Paired agents can manage [sales stages](../clients-outbox.md#mcp), read the
  [Clients dashboard](../clients-dashboard.md#mcp) and draft or import
  [saved replies](../clients-saved-replies.md#mcp) in the selected team. A person publishes each saved reply.
- Which agents work a channel follows the channel page's Agents section and
  the agent's Access tab: `nessie_clients_channel_agents_list` (`clients_read`)
  reads a channel's agents, their roles and instructions;
  `nessie_clients_channel_agent_set` (`clients_write`) adds an agent or changes
  its role (`read`, `on_request`, `draft`, `auto`) or instructions;
  `nessie_clients_channel_agent_remove` (`clients_write`) takes it off; and
  `nessie_agent_clients_channels_list` (`clients_read`) lists the channels one
  agent is on. Only the channel's manager may read or change its agents.
- Clients channel tools read sync health and permissions with `clients_read`.
  People who can see a channel can also read its agent activity. `clients_write`
  covers email enrollment, sync, access changes, handover and disconnection
  within the user's current channel authority. Each of these changes, and an
  agent set or removed, first prepares the person's live UOA authority
  (`withClientsPerson`), as the browser request does: the selected-team MCP
  actor is rebuilt without it, and a change that saves its authorizer (the
  channel monitor, an agent's grantor) otherwise read as not found. Agent
  candidates count the person's own team agents only once UOA confirms their
  membership (`uoaMembershipVerified`). Provider
  consent and mailbox passwords stay with the person.
  [Channel management](../clients-mailbox-enrollment.md#mcp), [Meta and channel agents](../clients-meta-channels.md#mcp), [mailbox sign-in](../connected-mailboxes.md#mcp).
- Paired agents manage [SMS numbers and prepaid credit](../../plans/clients-sms-implementation.md#running-an-sms-number-over-mcp)
  within the selected team. Setting aside or settling prepaid credits and
  [placing or transferring a call](../voice-calling.md#phone-calls-over-mcp) require `clients_send`.
- [Telephone profile tools](../voice-calling.md#telephone-profile-over-mcp) read or
  change the connected person’s number and visibility. The person enters the
  SMS code in Your settings › Profile.
- [Customer service tools](../clients-services.md#mcp) manage a channel’s service
  definitions and read a conversation’s request outcomes.
- `nessie_clients_outbox_tracking_get` reads the team switch with `clients_read`.
  `nessie_clients_outbox_tracking_set` needs `clients_write` and team management access. Turning
  it off deletes recorded opens and retires outstanding pixels. `nessie_clients_outbox_message_tracking_set`
  requires `clients_write`, permission to edit the waiting email and its current revision.
- [Clients translation](../clients-translation.md#mcp) covers team settings,
  personal language preferences, conversation overrides, message and draft
  translation, and contact language policy. Sending a translated reply
  requires `clients_send`.
- The [website chat tools](../../plans/2026-10-16-website-chat/api.md#mcp) mirror Clients → Channels.
  Reads require `clients_read`. Creation and changes require `clients_write` and the same access as the page.
- [SMS number acquisition](../../plans/clients-sms-implementation.md#sms-acquisition-over-mcp)
  lists the number, application and checkout tools and the authority each requires.
- `nessie_clients_outbox_list` (`clients_read`) reads one Clients › Outbox list
  for the selected team with the reviewed revision. `nessie_clients_outbox_email_senders_list`
  (`clients_read`) lists the mailboxes the caller can send from. Use
  `nessie_clients_outbox_email_update` (`clients_write`) to save From, To and Cc,
  then `nessie_clients_outbox_email_send` (`clients_send`) to send or schedule
  the reviewed revision. See [Outbox](../clients-outbox.md#mcp) for the mailbox and draft checks.
- Paired tools list and filter People, assign identities, link records, and manage
  merges and suggestions under the People page's access rules. The CRM tools also
  read deleted records and soft-delete or restore them with the record editor's
  revision and confirmation checks. See [contact tools](../comms-contacts.md#mcp)
  and [record lifecycle tools](../clients-crm-records.md#mcp).
- `clients_read` also opens individual items and requests
  (`nessie_clients_outbox_item_get`, `nessie_clients_outbox_request_get`), reads
  `nessie_clients_outbox_summary`, and opens history with
  `nessie_clients_outbox_versions_list` and `nessie_clients_outbox_version_get`.
  With `clients_write`, use `nessie_clients_outbox_update` to save the draft,
  or `nessie_clients_outbox_send_back`, `nessie_clients_outbox_skip`,
  `nessie_clients_outbox_restore` and `nessie_clients_outbox_unschedule` to move it.
  `nessie_clients_outbox_followup_prepare` takes the latest customer message and
  conversation revisions. `nessie_clients_outbox_sms_send` uses `clients_send`.
- Use `nessie_clients_file_upload` with `clients_write` to upload a file for
  `nessie_clients_email_start` or `nessie_clients_reply_send`. Email-ready
  pictures also return Markdown, as does `nessie_clients_email_link_preview`.
  With `clients_read`, `nessie_clients_email_media_check` shows what a person's
  Outbox Send would share. Sending over MCP requires an active link for each
  document. A person can share it in Documents or send it from the Outbox.
- MCP reaches everything a person does in Clients. A few steps stay with the
  person, and a tool that leads to one returns the address they open: the
  consent click on a provider’s own page (Google, Microsoft, Meta, Mailchimp,
  LinkedIn); typing a password or secret, which never passes through a tool
  argument; paying for an SMS number and the carrier’s identity check;
  creating a public document link; answering an approval card that is
  human-only; publishing a Knowledge page, saved replies included; hiring
  a Nessie recruit; and deciding who else may use a mailbox or number of
  yours (agents with access, sharing it with the team, transferring it), with
  disconnecting a personal or shared mailbox; taking a Clients-only address as
  a private mailbox; and setting up a WhatsApp number, which happens in Meta's
  own sign-up window. A personal WhatsApp or mobile
  number's conversations are its owner's alone and are not shown to a
  program. A program’s read never sends a read receipt or a typing
  indicator.
- Email signatures use `nessie_clients_signature_get`, `nessie_clients_signature_values_get`
  and `nessie_clients_signature_address_get` with `clients_read`. With
  `clients_write`, use `nessie_clients_signature_template_set`,
  `nessie_clients_signature_field_create`, `nessie_clients_signature_field_update`,
  `nessie_clients_signature_field_delete`, `nessie_clients_signature_values_set`,
  `nessie_clients_signature_picture_upload` and `nessie_clients_signature_address_set`.
  The [email signature standard](../email-signatures.md#paired-mcp-tools) covers
  who can change each setting and how to preview an address.

## CRM records and fields

The bounded `nessie_clients_crm_*` tools adapt the Clients CRM application
services: catalogue, object schema and its write revisions alone; record
search/read/create/update and bulk upsert with its task read; field
define/edit/archive; object definition; relationship list/write/pending; native
timeline/context and note/interaction writes. Values follow each object's live
schema, including structured opening hours and custom fields. DeepCRM remains
the only durable record store.

These are bounded product operations under the credential's human authority,
as the other public Clients tools are. They are not an arbitrary DeepCRM MCP
proxy and do not impersonate a Nessie agent. The credential's identifier stays
audit attribution, never an invented DeepCRM agent identity. Internal agents
discover DeepCRM's native `mcp_crm_*` tools under their own agent/run provenance
and the canonical `clients_crm_read/record_write/schema_write` product actions
for typed fields and the Clients presentation. The latter use the same selected
human/team and exact own-source disclosure contract as the product service.
Canonical template/outreach/profile management uses the same one-use source
proof with its own server-resolved target and canonical input limits; templates
and settings do not require CRM configuration. Internal outreach additionally
discovers the selected team's channels and contact lists through shared domain
services. Native approval and customer Send remain separate human decisions.

Each tool resolves the admitted selected team's live Clients membership and
the canonical service rechecks the native CRM authority. The input cannot
override that team or choose another provider. Reads require `clients_read`;
writes require `clients_write` plus the human's normal record/schema rights.
Writes retain the live authority/schema/record revision checks. A failed or
redacted read cannot become a writable value. Product-record confirmation uses
`nessie_clients_crm_record_confirm`, with only a sealed actor/subject/scope/native
target-bound continuation and explicit `confirmed:true`; it accepts no raw tool
arguments or substituted request state. Current rights and exact native schema
remain required, and exact-create recovery retains the original attempt key.
Object definitions, relationships and journal entries have separate sealed
continuation families: `nessie_clients_crm_object_confirm`, `relation_confirm`
and `journal_confirm` call those exact canonical services. Tokens cannot be
interchanged between families or applied to another record. All are public
human decisions, with current rights and native checks; internal PAs gain no
confirmation or approval action.

`nessie_clients_crm_decision_list/get/answer` reaches only the existing native
`deepcrm.tool.continue` approval family. It reuses canonical selected-team
visibility, current human UOA standing and decision/effect services. Native
confirmation belongs to its original person; approval requires a different
human with the native required admin/owner role. Device-grant attribution stays
on the actor, never an invented agent identity. Generic `tool.invoke`, document
publication and customer-send approvals are not exposed by these tools; their
separate human-decision boundaries remain. Internal PAs cannot self-approve.

An explicitly confirmed public profile advance can answer only the existing
reviewed setup's native confirmation through canonical `profile.advance`, with
current admin rights, setup owner/subject, proposal/schema and native checks.
Its internal PA counterpart still cannot accept a native continuation itself.
The schema and fields screens remain their owning UI surfaces.

`nessie_clients_task_search/list/get/people/create/change` mirrors Clients →
Tasks and the record's Follow-ups doorway. These are Nessie operational Tasks,
not duplicate CRM tasks. The canonical service validates the CRM reference and
current assignee, preserves reminder lead time/history and refuses closed tasks.
Create takes a stable caller-generated `requestId` for exact retry. A public
credential's existing token origin cannot start another agent's ticket work.

`nessie_clients_crm_watch_targets_get/watch_get/watch_save` mirrors the record's
eye control. It reads and changes only the granting person's own preference,
with expected revision, current schema/authority and existing target checks.
It grants no agent access. Disabling during an outage uses the same canonical
path. These follow-up/watch reads require `clients_read`, changes `clients_write`.

The focused `@nessie/api test:mcp-crm` Turbo gate covers the actual MCP SDK and
the canonical record service against PostgreSQL, with the native provider
boundary controlled. The separate live photo journey and its UI/native MCP
readback remain [manual acceptance](../../testing/clients-mcp-photo.md).
