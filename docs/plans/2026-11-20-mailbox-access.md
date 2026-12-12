# Mailbox access in Clients

## Inbox and settings

Open **Clients → Inbox → Accounts**. A personal address opens the owner's live
mail reader. A team channel opens its conversation queue. Each address has a
settings action. A person who connects only a private mailbox still sees
Accounts. Match a shared channel to its mailbox by the connection ID. An
identical address on a private connection is a separate access decision.

**Only you** describes the human audience of the personal reader. The settings
page should name the owner, the selected team for a team mailbox, and any agents
with permission. Use the existing account detail and its Back destination.
Personal mail never contributes to shared counts, search results or new-message
alerts. Keep the overview and Connect action available under **Mailboxes**.

## Share with a team

1. The private owner chooses **Share with team** in mailbox settings. Show the
   address and the selected team by name. Explain that members will be able to
   read existing and future mail and attachments. Conversations and contacts
   already imported into Clients can persist after disconnection.
2. The owner connects a separate shared mailbox credential. For Gmail, explain
   the Google app password requirement before requesting it. If the provider
   prevents this sign-in, explain the provider setting and leave the private
   connection usable. Keep the draft credential sealed and out of all reader,
   send, sync and agent queries until confirmation.
3. Verify the address against provider identity or by receiving a fresh challenge
   sent to that address through this exact connection. A successful IMAP login
   on its own only proves access to an inbox.
4. A current team administrator can **Enable team access** after the owner has
   consented. If the owner is the administrator this is one confirmation. For
   two people, the administrator sees the address, team and requested access
   while the owner sees a pending request and **Cancel request**. Neither needs
   to forward credentials.
5. Under one lock, check both people's live authority, the source revision,
   consent, verified target and current audience. Create the shared connection
   and receive-only endpoint together. Sending needs a separate activation.
   If a shared connection exists already, show its audience and sending state
   and require a fresh decision before linking it. Cancellation and expiry erase
   staged credentials. Keep only one incoming automation for the same delivery.

## Transfer to a person

**Transfer ownership** opens the current team's people picker. The confirmation
names who loses access, who receives it and what happens to agent permissions,
routing and pending work. For SMTP/IMAP use the existing ownership transfer.
Tell the new owner to rotate the provider password if the previous owner knew it.

For Gmail the named recipient accepts and signs in afresh. Check the verified
email address and immutable Google subject. A sign-in for another account,
expired transfer, destination collision or lost team membership leaves the source
usable. Limit the destination to mail capabilities. If the provider returns
additional scopes they must stay inaccessible. Explain any effect on Calendar
or Drive on the source before the owner confirms.

Commit the recipient credential and local retirement of the source together.
Invalidate earlier OAuth starts and agent grants and fence sync, refresh,
drafts, pending sends, attachments and late reads by source revision. Preserve
the actor recorded on historical sends. Close open private views on a change
of ownership, including in other tabs. Notify both people. Do not stop the
Google mailbox watch or revoke the application's Google grant during cutover.
Renew delivery for the recipient. Test with a disposable provider account.

## Allow an agent

**Allow mailbox access** on the account detail shows agents visible to the owner
in the selected team. The initial state for explicit Gmail mailbox access is
empty. Explain that an allowed agent can read mail and prepare drafts on the
owner's behalf. Show who can see the answer before disclosing private email in a
shared conversation. Sending requires a separate human decision.

Apply a Gmail grant to this exact account, agent and owner at the credential
boundary. Apply the same decision to interactive work, schedules, message and
attachment reads, mutations and draft actions. Revocation must take effect on
already queued work before it reads or writes. The owner's direct reader needs
no agent grant. Distinguish mailbox access from the agent's own hosted address
and from the person assigned to a single conversation. Keep those two actions
in agent settings and the conversation respectively.

## Identity authority and release checks

Use current UOA authority and stable person and team references on bound
installations. Reuse the existing authority cutover for old local membership
rows. Its inventory and dry run precede any cleanup. Never restore membership
from a mailbox's address, creator, stored team label or past grant. Local
membership checks serve installations with no identity provider.

Agent mail cards and compose actions use the original actor's authority for
the selected team. Verify current UOA access and the exact mailbox grant again
inside the transaction that posts the card. Deferred notifications need a
fresh decision at delivery. When access has ended the notification stays
private. Reading personal mail in a shared conversation keeps its reply
restricted to the owner.

Before retiring local roster rows, use the existing identity cutover inventory
to map affected references to stable UOA subject, organisation and team IDs.
Flag unresolved references for reconciliation with UOA. Switch bound readers
and writers to UOA, then verify revoked memberships, team switches, copied
mail cards and attachment links with two FullSend users. Retire obsolete
bound roster rows only after these checks pass. Preserve local rosters for
installations with no identity provider.

Exercise an owner with no team channels, a different team member opening a
private reader and attachment, and a scheduled agent after revocation. Cover
cancellation and loss of admin authority between verification and publication.
During Gmail handover run a stale callback, read and held send against the old
account and confirm that the recipient's new sign-in and watch still work.
Use synthetic mailboxes for all access and provider tests.
