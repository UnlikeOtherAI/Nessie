# Clients mailbox enrollment

How an email address becomes a Clients channel, who may make it one, and what
sharing a personal mailbox with the team moves. The product contract is
[personal and team channels](../plans/2026-11-21-clients-channel-audience.md);
the account-level mailbox rules stay in [connected mailboxes](connected-mailboxes.md).

## Personal or Team

Every live member of the selected team opens **Clients → Inbox → Add channel →
Email → Add email address**. `ChannelAudiencePicker` asks **Who is this for?**
with **Personal** selected first.

- **Personal** connects the address as the member's own connected mailbox
  (`MailboxConnectionForm scope="user"`). It is listed under Inbox › Accounts
  as **Only you** and creates no team-visible endpoint. Only the owner reads,
  replies and manages it; assignment, supervision and organisation
  administration confer no access. It is the same private mailbox Your
  settings connects, so its owner's Personal Assistant can use it from the
  start ([the grant](connected-mailboxes/private-accounts.md#a-private-owners-personal-assistant-grant)).
- **Team** connects the same personal mailbox and then opens its share review
  (`?reviewChannel=team`), so a newly connected Team email channel is a shared
  personal mailbox (below). When the caller can enroll existing mailboxes, Team first
  lists them: an organisation owner or admin may enroll any team-owned
  `MailboxConnection`, a member only a Clients-only one they created. That
  enrollment keeps the earlier shape: a null-audience endpoint that starts
  `read_only` until sender activation, with responder and manager grants
  deciding who answers. Existing grant-restricted channels keep their audience
  and reply rules.

On a `team` endpoint any current team member may reply whoever is assigned;
assignment records who handles the conversation. Agents still need their own
channel grant and authority for the conversation at dispatch. The connecting
member holds the manager grant; `findManagedCommsEndpoint` also admits current
organisation owners and admins of the team for `team` endpoints, so they can
reconnect, disconnect and change agent grants.

An email channel on a connected SMTP/IMAP mailbox shows **Edit** to the people
who may edit that mailbox: its name, password and mail servers change in place
([editing a connected mailbox](connected-mailboxes/private-accounts.md#editing-a-connected-mailbox)).
A Google-backed email channel's **Edit** renames the channel. A member who
connected an address for Clients only can take it as their private mailbox
without typing its password again
([a Clients-only address of your own](connected-mailboxes/private-accounts.md#a-clients-only-address-of-your-own)).

## Sharing a personal mailbox

`canShareMailboxInTeam` is the one authority check: a human session without an
agent credential, and live membership of the selected team (UOA entitlements in
a bound organisation, active organisation and team membership otherwise). No
administrator approves. The owner reaches `ShareMailbox` from the account page
(**Your settings → Connected accounts**, or **Open mailbox settings** from the
Clients row). A review that finds a team-wide channel for the address in the
team (`existingTeamMailChannel`) offers **Open team channel** only; the
caller's personal copy keeps its audience. Any other connection on the address
answers `ADDRESS_IN_USE` without naming its owner.

**Gmail** (`gmail-sharing.ts`). The owner's Google connection must hold an
approved, granted `gmail.read` plus `gmail.send` or `gmail.compose`; otherwise
the dialog requests incremental consent for that connection with the address as
login hint and rereads the review afterwards. `shareGoogleMailbox` locks the
`comms_connections` row, rechecks the reviewed team, address and authorization
revision, takes the team-and-address advisory lock and refuses `ADDRESS_IN_USE`
for any other channel or mailbox on that address. It then locks the owner's
unsettled Gmail draft actions, refuses `SEND_IN_PROGRESS` while one is
`dispatching`, returns `sending` drafts to `draft` and revokes open send
authorization grants. Only then does it create an active `team` endpoint bound
to the connection and its Google subject (`gmailConnectionId`,
`gmailProviderAccountId`), with the owner as monitor and manager, queue the
initial history sync and turn off the owner's incoming actions for that team.
Live delivery uses the owner's Google grant: `sharedMailboxIsActive` requires
the same owner, team and Google subject, so a revoked grant, a transfer or a
lost membership stops the channel. Personal drafts, labels, mail-run
conversations, Drive and Calendar stay with the owner. Sharing the same Google
subject again after Disconnect rebinds that disconnected channel in place,
keeping its history and audience, and restarts its history sync; mail that
arrived meanwhile comes in as history. Gmail's `internalDate` is the message's
`arrivedAt`, so a live delivery after activation counts as new inbound mail.

**SMTP/IMAP** (`mailbox-sharing.ts`). The owner enters a password for the team
connection. `stageMailboxShare` tests it, then creates a 24-hour
`MailboxShareRequest` holding the sealed staged credential and two hashed
nonces. Nessie's own mail sender delivers the inbound challenge to the
address; the staged SMTP credential sends the separate sender challenge from
the address to itself. The inbound nonce never passes through the SMTP service
under test.
`verifyMailboxShare` searches the staged INBOX and requires both subjects, each
addressed to the exact address, and the sender challenge's From to equal it.
`approveMailboxShare`, by the same owner, rechecks membership and the captured
authority, locks the source and the address, refuses `SEND_IN_PROGRESS`, pins
ready private sends to the source revision and advances the source's
`ownershipRevision` so an older private job cannot reach SMTP. It then creates
a team-owned `MailboxConnection` and enrolls it as an active `team` endpoint
with sending activated.

Both paths publish in one transaction. Sharing is one-way; disconnecting ends
future delivery and leaves shared history with the team. Earlier private notes
stay author-only, and pending personal drafts and approval cards stay with the
owner.

## Verification

`DATABASE_URL=… pnpm --filter @nessie/api test:private-mailboxes` runs
`mailbox-access-changes-db.test.ts` (Team, Personal and null-audience reply
rights, Gmail sharing, the owner-only dual SMTP proof) with the private
mailbox transfer routes. The browser
journey and its waivers are in the product contract's Verification section.

## Refreshing mail

**Sync now** checks the signed-in manager's own authority against the selected
team and mailbox before each read. A shared Gmail channel also checks the
saved sharing authority. Scheduled refreshes continue to use the designated
monitor. Renewing the monitor cannot substitute for the manager's sign-in.

## MCP

Use `nessie_clients_channel_disconnect` with `clients_write` and `confirm: true`
to disconnect a Clients-only email channel, a shared Gmail or a WhatsApp number
you manage, as in its channel details.

Use these tools in the selected team. The same access checks apply as on the
channel page: management needs a manager grant, and on a `team` endpoint the
team's current organisation owners and admins also manage it.

| Scope | Tool | What it does |
| --- | --- | --- |
| `clients_read` | `nessie_clients_channel_list` | Lists visible channels and your role, sync health, history and permissions. |
| `clients_read` | `nessie_clients_channel_get` | Reads one channel, including sync times, replies and provider connection state. |
| `clients_read` | `nessie_clients_channel_mailboxes_list` | Lists connected mailboxes available in Add channel. |
| `clients_write` | `nessie_clients_channel_email_add` | Enrols a connected mailbox as a read-only channel. |
| `clients_write` | `nessie_clients_channel_sync` | Runs Sync now. Set `history` to request mailbox history. |
| `clients_read` | `nessie_clients_channel_grants_list` | Reads channel grants and the current monitor. |
| `clients_read` | `nessie_clients_channel_grant_candidates_list` | Lists eligible team members. |
| `clients_write` | `nessie_clients_channel_grant_set` | Gives a member responder or manager access. |
| `clients_write` | `nessie_clients_channel_grant_remove` | Removes access after a monitor change if needed. The channel must keep a manager. |
| `clients_write` | `nessie_clients_channel_monitor_set` | Sets a current manager as monitor. |
| `clients_write` | `nessie_clients_channel_email_activate` | Records the prior sender's stop time and handover reference, and enables replies once history, verification and monitoring are ready. |

See [channel agents and Meta connections](clients-meta-channels.md#mcp) and
[mailbox sign-in and account settings](connected-mailboxes/mcp.md).
