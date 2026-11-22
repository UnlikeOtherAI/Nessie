# Clients mailbox enrollment

How an email address becomes a Clients channel, who may make it one, and what
sharing a personal mailbox with the team moves. The product contract is
[personal and team channels](../plans/2026-11-21-clients-channel-audience.md);
the account-level mailbox rules stay in [connected mailboxes](connected-mailboxes.md).

## Personal or Team

Every live member of the selected team opens **Clients → Inbox → Add channel →
Email → Add email address**. `ChannelAudiencePicker` asks **Who can use this
channel?** with **Personal** selected first.

- **Personal** connects the address as the member's own connected mailbox
  (`MailboxConnectionForm scope="user"`). It is listed under Inbox › Accounts
  as **Only you** and creates no team-visible endpoint. Only the owner reads,
  replies and manages it; assignment, supervision and organisation
  administration confer no access.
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
conversations, Drive and Calendar stay with the owner.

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
