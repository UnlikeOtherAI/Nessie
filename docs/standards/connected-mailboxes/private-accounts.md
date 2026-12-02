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
the private mailboxes that existed before it, except where the owner had
already switched their assistant off. "Off" is the absence of a row, so the
migration reads the audit trail instead: a mailbox and agent with a
`mailbox.access.revoked` record and no row today stay off. Asking a person to allow their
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
mailbox's password to a host named in a field. An edit that needs a password
it was not given, for a move or because the stored one is gone, is refused as
`password_required` before anything is dialled, which is a different answer
from a password the mail server rejected (`credential_rejected`).

`mailboxEditAuthority` is the one rule for who may edit, and what of the
sign-in they may change:

| Mailbox | Who edits | Servers | Username |
| --- | --- | --- | --- |
| A person's own | That person, and nobody else whatever their role | Any | Any |
| A team's shared mailbox | An owner or admin in that team | Any | Any |
| A team's shared mailbox | Its Clients channel's manager who is not an owner or admin | Fixed | Fixed |
| An address a member connected for Clients only | Its channel's manager, or the member who connected it while it has no channel | Its provider's or its own domain's | Fixed: it signs in as itself |

**Sharing proved one sign-in, and managing the channel is not a way round
it.** A member who shares a mailbox with the team passes two challenges that
show this credential receives and sends as this exact address
([enrollment](../clients-mailbox-enrollment.md)). That member then manages the
team channel. They may rename the mailbox and give it a new password, port or
transport on the servers already proved; moving it to other servers or another
username would point the team's address at an account nobody proved, so only an
owner or admin, who may connect a team mailbox on any server to begin with, can
do that. The route refuses it as `not_permitted` before dialling.

The route (`loadEditableMailboxConnection`) adds what the rule cannot know: the
selected team and live membership of it. A disconnected Clients address is not
edited. `GET /api/mailbox-connections/:id` answers the form for the same people
and carries `canChangeServers` and `canChangeUsername`, so the form shows a
fixed field as fixed and says why. A Clients channel's record carries
`canEditMailbox` from the same function, which is why its **Edit** appears
exactly where the route will accept one; `canManage` is the channel's rule and
is not consulted. The write records `mailbox.connection.updated` with the names
of the changed fields, never a value.

The form sends only what changed and drops nothing in silence: an emptied name
or username goes back to the address, as on connect; a port that is not one, or
an emptied server, is an error on the form; and an edit has no **Automatic**,
because a stored port and transport are always known. A server that moves is
resolved afresh unless a different port is typed. Host names compare without
letter case, in the browser as on the server. The form opens on the read that
opening made, never on a remembered copy. A refusal is said in an edit's own
words and names the server that refused.

Verification: `mailbox-connection-update-db.test.ts` in `@nessie/team-admin`'s
`test:private-mailboxes`; `comms-endpoint-comments-record.test.ts` for the
channel's answer; the backfill's own SQL in
`personal-assistant-mailbox-grants.test.ts`; `@nessie/admin`'s
`test:mailbox-onboarding`; and the headless `test:e2e:mailbox-edit` journey.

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
