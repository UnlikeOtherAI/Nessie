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
conversation is an explicit conflict. Another agent's root mailbox reader is
also a conflict. Dispatch owns exact-correspondent admission and notification
precedence; it may not infer those from message wording.

An ordinary incoming reader calls `mailAutomationSettings` under its account
lock. The trigger-builder operation preserves explicit folder choices and
their existing reader triggers. It refuses an existing different root reader or
an explicit Inbox action that would send arrivals elsewhere. Options and saved
results expose the root, explicit and effective Inbox actions and the generic
reader wake, so choosing a root reader cannot imply it owns a conflicting Inbox.

For an enrolled shared mailbox, draft or automatic replies call
`setCommsEndpointAgentAccess`. Existing responder conflicts remain canonical:
setup never demotes or replaces another primary agent. Clients replies use the
agent's saved instructions; setup never rewrites those global instructions.
Their source descriptor is derived from the real `draft`/`auto` role and links
to `/comms/accounts/:endpointId`. It is not an `AgentTrigger` record or a second
subscription. A configured role whose Inbox arrivals belong to a generic reader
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
are selected for these projections.

`email_trigger_setup_read` and `email_trigger_setup` require a live private PA
or Designer requester. They reuse fresh UOA authority and the same options and
configuration writer as HTTP. Ordinary grants, shared-room PA presences and
unattended work do not acquire this capability. Strict input parsing happens
before audit or approval persistence; neither tool activates automatic-reply
consent.

The focused `test:mail-product` gate includes source provenance, generic-write
protection and real-database requester/setup coverage with `DATABASE_URL`
exported. The common builder's local headless flow covers phone and desktop
choices, conflicts, legacy presentation and the owning Clients doorway.
