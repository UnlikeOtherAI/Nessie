# Private email accounts, the owner's assistant and Edit

Part of [connected mailboxes](../connected-mailboxes.md): what a mailbox a
person connects as their own is, who may use it from the start, and how a
connected mailbox is changed without disconnecting it.

## A private owner's Personal Assistant grant

A private mailbox is one account wherever its owner connected it: Clients ›
Add channel › Email › Personal, Your settings or the assistant's own Connect
email card. (Admin › Email addresses connects a team's shared mailbox, which is
not this.) Its owner's Personal Assistant **starts allowed** on it. `grantOwnerAssistantMailboxAccess` writes that grant in the
connecting transaction: on an SMTP/IMAP connect (`createMailboxConnection`), on a
Google sign-in that makes Gmail usable (`persistConnectedAccount`: a new
connection, one coming back from Disconnect, or one that gains its first mail
permission), and for the new owner in a private transfer. A reconnect of mail
that already worked keeps the owner's earlier choice. Migration
`20261202120000_private_mailbox_assistant_access` gave the same grant once to
the private mailboxes that existed before it, except where the owner had
already switched their assistant off. "Off" is the absence of a row, so the
migration reads the audit trail instead: a mailbox and agent whose newest
`mailbox.access.granted` or `mailbox.access.revoked` record is a switch-off
stay off. The Google grant reads the same record (`respectEarlierChoice`), so
an owner who switched their assistant off is not switched back on by a
Disconnect and reconnect, or by losing and regaining the mail permission. A
row an earlier owner left names the wrong issuer, which the runtime rejects;
the migration makes it the present owner's. An assistant created after its
people connected their mail gets the same grants when it is first provisioned
(`grantNewAssistantPrivateMailboxAccess`), so the default does not depend on
which came first. The migration's rows carry no audit entry of their own.

What this does **not** cover: Microsoft 365 has no mail an agent reads, so no
grant exists to give. An address a member connected for Clients only
(`clientsOnly`, from before Add channel offered Personal and Team) is a
team-owned channel that no assistant uses; its member takes it as their private
mailbox as [below](#a-clients-only-address-of-your-own). Asking a person to allow their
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

`PATCH /api/v1/comms/mailbox-connections/:id` (`updateMailboxConnection`) saves a rename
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

| Mailbox | Who edits | Servers, ports and transport | Username |
| --- | --- | --- | --- |
| A person's own | That person, and nobody else whatever their role | Any | Any |
| A team's shared mailbox | An owner or admin in that team | Any | Any |
| A team's shared mailbox | Its Clients channel's manager who is not an owner or admin | Fixed | Fixed |
| An address a member connected for Clients only | Its channel's manager, or the member who connected it while it has no channel | Its own domain's; fixed on a registered provider, whose servers are always used | Fixed: it signs in as itself |

**Sharing proved one sign-in, and managing the channel is not a way round
it.** A member who shares a mailbox with the team passes two challenges that
show this credential receives and sends as this exact address
([enrollment](../clients-mailbox-enrollment.md)). That member then manages the
team channel. They may rename the mailbox and give it a new password on the
servers already proved; pointing it at other servers or another username would
aim the team's address at an account nobody proved, so only an owner or admin,
who may connect a team mailbox on any server to begin with, can do that. The
route refuses it as `not_permitted` before dialling. Their new password also
leaves in place the owner or admin the arrival watcher answers to
(`authorizationOrigin`): replacing it with a member would stop arrivals. A
manager grant removed while the edit was being proved does not save it; the
save takes the lock a grant change takes and reads the grant again.

The promise about stored passwords holds between two edits as well. The servers
and the stored password are two reads, and an edit that moves the mailbox and
rotates its password may commit between them, so the stored password is dialled
only after the row is read again and found unchanged.

Sign-in checks through Edit have a shared budget, per person and per person and
mailbox (`mailbox.edit.proof.*`, refused as `rate_limited`), because each is a
real login at the provider and a failing one never saves. A rename is free.

The route (`loadEditableMailboxConnection`) adds what the rule cannot know: the
selected team and live membership of it. A disconnected Clients address is not
edited. `GET /api/v1/comms/mailbox-connections/:id` answers the form for the same people
and carries `canChangeServers`, `canChangeUsername` and `clientsOnly`, so the
form shows a fixed field as fixed and says why; it carries no agent list. A
Clients channel's record carries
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

Discovery reports an existing connection for the caller's own SMTP/IMAP
mailbox (one that needs its password again included: its page's **Edit** is
where that is repaired; a disabled one never), a shared one an administrator is
adding again, their Google account when it is active and its inbox can be read
(`gmailInboxUsable`: the permission granted and not switched off here), or
their Microsoft account when it is active. A provider sign-in that needs
signing in again, or a Google one that cannot read mail, continues to the
provider, which repairs that same account; a disconnected one is never
reported. **Open existing** opens the account's page (`existingMailboxPath`)
and keeps what the doorway was on its way to do (`existingQuery`): from Add
channel › Team it opens the share review, as a fresh connect does.

## A Clients-only address of your own

Before Add channel offered Personal and Team, a member's own address in Clients
was a team-owned, Clients-only mailbox. Connecting it privately asked for its
password a second time and made an unrelated account. Discovery now recognises
it (`adoptableClientsMailbox`: Clients-only, in this team, connected by the
caller, who still manages its channel or it has none) and answers
`existingConnection.adoptable`. Connect email then offers **Use as my private
mailbox** instead of a password field, from every doorway, and goes on as a
connect does.

`POST /api/v1/comms/mailbox-connections/:id/adopt` (`adoptClientsMailboxAsPrivate`)
writes a private mailbox of the member's own from what is stored: the same
address, servers and sealed password, so nothing is typed and nothing is
dialled, and its owner's assistant starts allowed. **The Clients channel and
its mailbox are not touched.** Their history, audience, grants and agents are a
team channel's; turning the team's row into a person's would move them. The two
are separate accounts on one address from then on, as a private connect of it
has always made them, each edited and disconnected on its own. Who holds a
mailbox is a person's decision: the route takes their own session and refuses a
program's credential, and no tool calls it.

## Every email channel has Edit

A channel on an IMAP/SMTP mailbox opens that mailbox's Edit. A Google-backed
email channel has no stored sign-in, so its **Edit** renames the channel
(`renameChannel`, `POST /api/v1/comms/endpoints/:id/label`,
`nessie_clients_channel_rename`) and says its password and sign-in stay with
Google; the same route renames a mailbox-backed channel and its mailbox
together. A Google or Microsoft account's own page says its name, address and
password are its provider's, which is why it has no Edit.

## Programs and the page

A program reaches Edit four ways, each over the same function
(`editMailboxConnection`, or `updateMailboxConnection` under it): the paired MCP
tools in [mailbox sign-in over MCP](mcp.md); the Personal Assistant's
`email_account_update`; an agent's own Clients tool
`clients_email_account_manage`; and the page tools the Edit button registers
(`email_account_settings_read`, `email_account_settings_save`). None takes a
password or a mail server.

`clients_email_account_manage` is in an agent's **Clients** tools beside the
other management tools: explicitly granted, on the live requesting person's
turn, in their selected team (`prepareClientsManagementActor`). Its actions are
`account_list`, `account_get` and `account_update`, and it travels the same
`client_management` transport to `api/src/services/comms/clients-management.ts`.
The person's authority decides what may be edited, by the rule above. One thing
is added for an agent: **a person's own mailbox is an agent's only where that
person allowed this agent to use it** (its row under Agents with access). The
grant that lets an agent work in a mailbox is the one that lets it see and edit
that mailbox's settings; a team's mailbox needs no such row. A save is a team
write, like the other Clients management writes: once the run has read beyond
the team's material it goes ahead only when the person asking can read every
source right now
([requester authority](../disclosure-boundaries/requester-authority.md)).

**The rest of Clients** reaches an agent through two more Clients tools, over
the paired MCP server's own Clients tools (`api/src/mcp/clients-workspace.ts`):
`clients_workspace_read` lists the sections, describes named tools and runs any
read; `clients_workspace_change` runs any other change or removal by name, and
is approved by the person on a card for each call. They run as the live
requesting person with `clients_read`, or `clients_read` and `clients_write`,
and never `clients_send`, so sending to a customer, placing a call and buying a
number stay with the person. A Clients action therefore gains an agent the day
it gains an MCP tool, and neither does what the person could not.
