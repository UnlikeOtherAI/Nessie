# Private email accounts, the owner's assistant and Edit

Part of [connected mailboxes](../connected-mailboxes.md): what a mailbox a
person connects as their own is, who may use it from the start, and how a
connected mailbox is changed without disconnecting it.

## A private owner's Personal Assistant grant

A private mailbox is one account wherever its owner connected it: Clients ›
Add channel › Email › Personal, Your settings, Email addresses or the
assistant's own Connect email card. Its owner's Personal Assistant **starts
allowed** on it. `grantOwnerAssistantMailboxAccess` writes that grant in the
connecting transaction: on an SMTP/IMAP connect (`createMailboxConnection`), on a
Google sign-in that makes Gmail usable (`persistConnectedAccount`: a new
connection, one coming back from Disconnect, or one that gains its first mail
permission), and for the new owner in a private transfer. A reconnect of mail
that already worked keeps the owner's earlier choice. Migration
`20261202120000_private_mailbox_assistant_access` gave the same grant once to
the private mailboxes that existed before it. Asking a person to allow their
own assistant afterwards read as a second, different connection, and sent them
back to a connect form that could only answer "already connected".

The existing account page's **Agents with access** includes the organisation's
system Personal Assistant only for the private mailbox's owner. That row is the
grant above, in the same per-mailbox access table as ordinary agent grants, and
the owner can switch it off there. No other agent is allowed by a connect.
Only a system-managed `personal_assistant` with `act_as_requesting_user`
delegation is eligible. Other system agents, another person's owned assistant
and shared-team mailboxes are excluded. Discovery requires the current effective
user to own the private connection and to have issued that exact access row;
the resulting read basis is that person's private scope. A stale grant issued
by another person cannot make the assistant's row allowed or grant runtime access.
The account’s **Used in** names that eligible assistant after the grant.
Grant writes lock the mailbox row and reread its owner, serializing with ownership
transfer. The assistant's intrinsic builtins remain a separate decision, and
ordinary `mailbox_send` still needs approval.

Worker capability guidance uses the same explicit-grant selector and disclosure
basis as mail tools. An entitled private mailbox with `teamId: null` counts as
native mail access only for its current effective owner; shared mailbox access
counts only in the selected team. A narrowed tool catalogue never inspects
mailbox grants it cannot use.

## Editing a connected mailbox

**Edit** on a mailbox's account page and on its Clients channel changes a
connected SMTP/IMAP mailbox in place: its name, username, password and mail
servers. The address is its identity and is never changed. Before this the only
way to rename a mailbox, or give it the password its provider now wants, was to
disconnect and connect it again, which dropped its agent grants, its incoming
mail actions and, for a Clients channel, the channel.

`PATCH /api/mailbox-connections/:id` (`updateMailboxConnection`) saves a rename
as it stands and renames the mailbox's Clients channel with it. Anything that
changes the sign-in is proved before it is saved, through
`resolveMailboxSignIn`, the resolution a connect uses; a refused sign-in changes
nothing. A proved sign-in clears `needs_reauthorization`, advances
`ownershipRevision` as a successful Test does, and drops the arrival watcher's
lease so it dials the new endpoints. A field left out keeps its stored value; a
leg moved to another host is resolved afresh, because the old port and
transport belonged to the old server.

**A stored password is only ever sent to the hosts it was proved on.** Moving a
server to another host needs the password in the same request, typed by the
person, and the form asks for it before saving. The program and assistant
schemas (`UpdateMailboxConnectionProgramInputSchema`) carry no password and no
host, so an edit made by a program, or by a model talked into it, cannot hand a
mailbox's password to a host named in a field.

`loadEditableMailboxConnection` decides who may edit: a person's own mailbox,
that person; a team's shared mailbox, an owner or admin in that team or whoever
manages its Clients channel; an address a member connected for Clients only,
whoever manages its channel, or the member who connected it while it has none.
A disconnected Clients address is not edited. `GET /api/mailbox-connections/:id`
answers the form for the same people. The write records
`mailbox.connection.updated` with the names of the changed fields, never a
value. Verification: `mailbox-connection-update-db.test.ts` in
`@nessie/team-admin`'s `test:private-mailboxes`, and `@nessie/admin`'s
`test:mailbox-onboarding`.

The Personal Assistant's `email_account_update` and the MCP tools in
[mailbox sign-in over MCP](mcp.md) call the same function.

## "Already connected" in Connect email

Discovery reports an existing connection only for a mailbox whose mail works
for the caller: their own SMTP/IMAP mailbox, a shared one an administrator is
adding again, or their Google account when it is active and holds a mail
permission. A Google sign-in without mail, or one that needs signing in again,
continues to Google, which repairs that same account; a disconnected one is
never reported. **Open existing** opens the account's page
(`existingMailboxPath`), from every doorway.
