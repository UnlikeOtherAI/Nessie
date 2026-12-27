# Email received in the common trigger builder

Email setup uses the existing event-trigger engine and its shared mailbox and
Clients writers. It does not create a second scheduler, subscription, sending
approval or identity authority.

The owning surface is Triggers: an agent's existing `?tab=schedule` address and
its private conversation's Triggers panel. The displayed agent tab is Triggers;
the address remains stable. Email received is an arm of the existing Event
builder, with registered receiving-account choices instead of raw event names
or filter JSON. Mailbox settings and Clients roles remain their own canonical
doorways.

## Source and configuration contract

`EmailTriggerSourceSchema` is server-owned public configuration:
`{version:1, account:{kind,id}, senderAccount?:{kind,id}}`. An account kind is
`mailbox` or `provider`. A correspondent is a registered account, not an
arbitrary recipient address. It identifies whose incoming mail may receive a
reply and its outgoing To address; From is always the watched receiving account.
`emailReplyBehavior` is a preference, never an approval.

`configureEmailTrigger` is the single setup writer called by the HTTP builder
and the private-requester tools. Review is the default. It consumes existing
mailbox/tool reach rather than granting it. Generic trigger creation strips
`emailSource` and `emailReplyBehavior`; ordinary edits preserve them.

A private PA watch captures the live requester and selected team on an actual
`comms.email.received` event trigger. It preserves account routing and existing
legacy notification filters and instructions. An exact same source and
destination reuses its existing trigger; moving it to another private
conversation is an explicit conflict, and so is asking it to post in this
conversation (`conversation: 'here'`) while it reports anywhere else, or
choosing a conversation of its own (`conversation: 'own'`, named by the form
or the model) while it reports at its target (no report thread, or one equal
to its target, as a `here` is stored: the chat it was set up from, or the main
conversation). The refusal (`EMAIL_TRIGGER_DESTINATION_CONFLICT`)
says the watch already exists and posts somewhere else, and that moving its
updates changes where it posts: a trigger's form does not. A watch whose report
thread differs from its target (its own conversation, or one its updates were
moved to) re-saves idempotently. The PA tool's own
`own` default for a watch set up from a chat is passed beside the setup
(`conversationDefault`), used only when the watch is created, and is never a
choice against an existing one. A create from an open private PA
conversation carries that exact channel and thread through UI and requester
setup; its panel filters the already-entitled records to that explicit thread.
A saved paused watch stays paused on reuse. An independent private PA watch
requires the effective Inbox action to be None; a generic reader, including the
same PA, owns that arrival otherwise. An explicit Inbox None can admit the watch
while other folders retain a different default. Setup never clears that policy.
Dispatch owns exact-correspondent admission and notification
precedence; it may not infer those from message wording.
A Gmail or Outlook arrival payload also carries keyed digests of the From
address and its domain (`senderAddressKey`, `senderDomainKey`), never the
address. Arrival watches compare their senders with them
([arrival watches](arrival-watches.md)).

An ordinary incoming reader calls `mailAutomationSettings` under its account
lock. The trigger-builder operation preserves explicit folder choices and
their existing reader triggers. It refuses an existing different root reader or
an explicit Inbox action that would send arrivals elsewhere. Options and saved
results expose the root, explicit and effective Inbox actions and the generic
reader wake, so choosing a root reader cannot imply it owns a conflicting Inbox.

The builder never reads those internals out. It shows one line, and only when
somebody else already answers new Inbox email for this kind of trigger: "Lena
already answers new email in Inbox." (or, for a reader blocked by an explicit
Inbox No action, "New email in Inbox is set to No action."), with one press,
**Let {agent} answer instead**, for a person who can manage the mailbox. The
press writes the mailbox's existing folder choices through the same
`mailAutomationSettings` writer as the account detail: a reader takes the whole
mailbox and drops a conflicting Inbox choice; a private watch or a Clients
responder sets Inbox to No action. It grants no access and changes no Clients
role; when another agent is the Clients responder, the line names it and links
to the Clients roles instead. A PA watch's source line on its row and detail
page uses the same line. A routing refusal at Save rereads the options so the
line appears.

Shared Review exposes the ordinary Channel selector. UI and `email_trigger_setup`
may select an already-bound, caller-readable channel in the selected team through
`targetChannelId` (and a matching existing `targetThreadId`). The canonical
reader writer validates the binding, current team and channel visibility inside
its account transaction. Explicit setup edits the same account reader trigger;
omitting the destination preserves its saved channel, never silently moves it
back to a private home. Existing Email received Edit invokes the same readable, bound destination
validator under the account/trigger locks after preparing the live selected-team
requester proof. A channel move resolves a matching destination thread; omitting
it preserves the existing target. The trigger ID, email source and filter survive
that edit, and project-qualified channel labels distinguish each General.
Browser checks match the full required Channel label and verify the selected
option by both its project-qualified name and channel ID before checking the write.
An existing Edit saves as it changes, with no Save or Cancel: the channel at
once when chosen, a name or instructions when the field is left, and Close
sends what was just typed. Each save is that same generic update with the whole
trigger as it stands, so a refusal (a membership Join, a routing conflict) is
said on the dialog's one status line and the stored trigger keeps its last
saved values. Mailbox, correspondent and What happens next stay fixed in Edit;
a create keeps its draft and **Create trigger**.
The captured launch person must remain a channel member, even in a public room:
ordinary readable browsing does not grant standing unattended posts. Setup and
Edit check the saved person, not just the current editor; omitted destinations
are rechecked without moving them. A typed membership refusal leaves the draft
open and links to the existing channel so the person can join. HTTP and MCP
never join a person silently, and dispatch retains its current roster fence.
The generic trigger update MCP mirror carries the same live actor context and
refuses unattended shared email destination changes. Private PA watches retain their own private channel/child restriction;
Clients Draft uses its separate customer and Ask colleagues in destinations.

For an enrolled shared mailbox, Draft setup calls
`setCommsEndpointAgentAccess`. Existing responder conflicts remain canonical:
setup never demotes or replaces another primary agent. Clients replies use the
agent's saved instructions; setup never rewrites those global instructions.
Their source descriptor presents Draft, including legacy `auto` rows, and links
to `/comms/accounts/:endpointId`. It is not an `AgentTrigger` record or a second
subscription. Ordinary email replies require human Send. Only an intentional
Share answer can authorize the exact bound fresh customer-question reply
without another Send; see [customer questions](connected-mailboxes.md#customer-questions-in-a-project-channel).
A configured role whose Inbox arrivals belong to a generic reader
or whose endpoint is read-only is presented as inactive for arrivals. Setup
refuses that generic-reader conflict before changing a Clients role; it never
clears Incoming mail actions implicitly.

## Reach and requester tools

Setup options and source presentation select the current team's data and the
requester's own personal accounts. Clients source rows additionally use the
existing endpoint manager reader. All source reads and writes use the exact
live requester’s fresh UOA proof, prepared outside write locks and revalidated
under the existing account/endpoint fence without network calls. Bound identity
failures never use stored membership roles as authority. No credentials or provider message content
are selected for these projections. The author-owned PA list and legacy email
detail admit their current owner in the selected team without granting ordinary
agent management. Reading legacy filters never stamps a new source or consent.

`email_trigger_setup_read` and `email_trigger_setup` require a live private PA
or Designer requester. They reuse fresh UOA authority and the same options and
configuration writer as HTTP. Ordinary grants, shared-room PA presences and
unattended work do not acquire this capability. Strict input parsing happens
before audit or approval persistence. On the live private PA, omit `agentId` to
address that exact PA rather than searching `agent_list`, which is not the PA's
self-discovery surface. The setup read returns its resolved `agentId`; a write
without destination overrides keeps the current exact private channel and child
thread. An explicit agent ID remains supported. Designer must name its target
agent explicitly and never defaults to its own global identity. Self discovery
does not broaden selected-team visibility or create account/tool grants.
Neither tool activates automatic-reply
consent. Caller-visible mailboxes remain selectable when an agent lacks read
access or mail tools. The builder explains that blocker, links to the account's
existing Access controls, and refuses setup without writing a grant. Verified
UOA membership is passed into existing private-agent visibility predicates;
bound setup never requires a second local membership authority.

The focused `test:mail-product` gate includes source provenance, generic-write
protection and real-database requester/setup coverage with `DATABASE_URL`
exported. The common builder's local headless flow covers phone and desktop
choices, conflicts, legacy presentation and the owning Clients doorway.
Run `pnpm --filter @nessie/admin test:e2e:agent-triggers -- --email-only`
headless on the worktree's normal ports for the shared Email received arm,
no-grant account discovery, exact private conversation and owner reply review
at 390 and 1280 pixels. Source/static prerequisites settle before this rendered
gate; the fixture substitutes transport only and mounts the actual shared
builder, source panel and trigger detail.
Refused setup stays in the shared dialog and announces its visible error;
neither a routing conflict nor missing account access closes the draft.
Dashboard trigger lists retain their existing dashboard scope and read-only
controls; agent-wide cached Clients sources and private email creation belong
to the agent or its private conversation, rather than an unrelated dashboard.

The Social comment selector offers only supported Facebook/Instagram providers.
Email or SMS endpoints never acquire a misleading reconnect-for-comments option.
Email received rows describe actual source facts and have no Run now action: a
provider arrival supplies the message reference required by scoped admission.

Canonical shared reader arrivals and queued-run retries admit the explicitly
selected, currently readable and bound selected-team destination. They recheck
the real account/source, captured launch person, current read/tool grant, routing
trigger ID and effective folder choice; changing Inbox to No action or removing
the binding closes an old queued receipt. Shared Review does not borrow private
PA automatic consent or clear private/provider source lineage. Private PA and
legacy personal notifications retain their immutable owner-home checks.

The focused local headless `test:e2e:agent-triggers -- --email-membership-only`
journey verifies the Create/Edit Join refusal and canonical channel doorway at
390 and 1280 pixels; the real database setup/queued-launch cases remain in
`test:mail-product` through Turbo with `DATABASE_URL` exported.

Email setup prepares the exact carried human source through its existing application admission
factory before opening a transaction. Every locked write consumes that same receipt and checks its
original custody row, expiry and selected-team scope. A healthy later login cannot replace revoked
setup authority.
