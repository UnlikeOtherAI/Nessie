# Connected mailboxes — an agent working in a mailbox you already have

An agent can work in a mailbox that exists somewhere else: your own, or a team's
shared `support@`. A personal Gmail account can use its native, secure sign-in;
another provider, or a team's shared mailbox, connects over SMTP/IMAP. Microsoft
remains an imported account, not a live mail account, until its connector
exposes a live mail capability. You then choose which agents may use the live
mailbox and ask them things — *"anything from the bank?"*, *"reply to Petra that
Thursday works"*.

In **Clients → Inbox → Accounts**, open a private address marked **Only you**
to read it. Its menu opens **Mailbox settings**. A team channel opens the
team conversation queue. **Mailboxes → All** opens the mailbox overview.

On iPhone and iPad, opening a connected mailbox from **Clients → Inbox →
Accounts** takes you to the native mail reader. Use **Folders** to switch
folders, tap a message to read it or preview an attachment, and use **New email**
or **Reply** to open the composer.

The `/mail` review surface reads Gmail and SMTP/IMAP accounts live. It lists
structural threads, opens the complete bounded conversation, and lets an
entitled person compose or reply. The provider still holds the mail: Nessie
holds a credential and an audit trail, imports no ordinary connected-account messages,
and makes account, thread, conversation, and draft responses private and
non-cacheable. An explicitly enrolled shared mailbox is the one exception:
Clients stores a bounded, access-controlled operational history for its team.
After a team administrator enrolls the mailbox, the named manager monitor's
current team access is checked on each automatic receive-only refresh. The
Clients Channels account card shows whether the mailbox or monitor needs
reconnection; its mailbox settings link opens the existing shared-account
controls. IMAP IDLE wakes enrolled mail immediately when the server supports it.
A separate recovery check runs every ten minutes by default. A manager can
also refresh immediately using their own mailbox access; that action does not
clear a separate warning about the configured automatic monitor. This receive
path does not activate Clients sending. In **Clients → Channels → channel
details**, a manager can assign an agent using the shared **Agents** control.
Choose **Replies automatically** and activate the channel to answer newly
arriving customer mail. **Drafts for approval** keeps a person in the send
flow. The manager and named monitor must retain access to that team. Old
mail, own sends and RFC automatic/bulk/delivery-status mail do not wake the
agent; automatic replies carry loop-protection headers. Ordinary agent
`mailbox_send` requests retain their approval flow.
When a large mailbox needs several provider pages, the account shows
**Catching up** until the receive cycle finishes; the last completed refresh
time does not advance on a partial page.
Personal mailboxes are never enrolled. Disconnecting an ordinary connected
account leaves no copied correspondence behind. Google and
Microsoft accounts share Connected accounts’ Mail and calendar tab but are
different connectors: only Gmail currently exposes the live-mail capability. SMTP/IMAP threads come
from Message-ID reference structure, never a guessed subject match.

In **Clients → Mailboxes**, the initial order is alphabetical by email domain,
then by the part before `@`, independent of display labels and API response
order. Drag a mailbox's grip up or down to choose its position. Keyboard users
can focus the grip, press Space, move with the arrow keys, and press Space again;
Escape cancels the move. **All** stays first. The browser saves only the ordered
mailbox IDs in local storage, scoped to the server, signed-in person,
organisation and selected team; no database record is changed. Newly connected
mailboxes follow the saved ones in alphabetical order, and inaccessible or
disconnected mailboxes cannot be restored by a saved preference. Clearing local
storage restores the default order. Inbox account and team rows also have a
stable alphabetical default; CRM lifecycle stages retain their provider's order.

Agents can bring that same surface into chat without copying provider mail into
message metadata. `mail_present` writes a restricted, content-free doorway for
an account, thread, or compose flow, and the client checks the current viewer's
entitlement again before opening it. Mail search/read and Gmail draft results
include canonical review references. `mailbox_compose` can offer an editable
universal card form with Send and Edit. Edit retains the draft in the canonical
composer without sending it; a later agent send still goes through the existing
approval rules. Gmail draft doorways render their owner-authorized live preview
in chat with the same human Send and Edit choices.

The shared reader offers **Reply all** when the original has other recipients.
It opens the same composer as Reply, keeping the discussion's project mailbox
in To/Cc, excluding the selected From account, removing duplicate addresses and
leaving Bcc empty. Review and edit the recipients before Send. Reply and Reply
all retain separate unsent drafts across Back and reload. Both retain the
original RFC reply reference; Gmail also retains its provider thread.
The ordinary `mailbox_compose` tool offers `replyAll: true` for the same reviewed
card, using an exact IMAP UID/epoch or Gmail thread and provider message ID.
Its Edit doorway preserves the server's frozen reply reference alongside your
editable fields. This option never grants unattended sending or expands private
automatic/customer-question replies. Verification: [Reply all](testing/mail-reply-all.md).

This is agent email **Model A**. The other model gives an agent its own hosted
address on the deployment's Amazon SES account, with a real mailbox surface
inside Nessie — that is [agent-email.md](agent-email.md), and it is configured by
an operator rather than by you. Design and invariants for both:
[plans/2026-09-02-agent-email.md](plans/2026-09-02-agent-email.md).

## Connecting one

Two scopes, and the difference matters:

| | **Your mailbox** | **A team's shared mailbox** |
|---|---|---|
| Where | **Admin → Email addresses → Connect personal email**, **Your settings → Connected accounts → Mail and calendar**, or **Clients → Inbox → Add channel → Email → Personal** | Admin › **Email addresses** → *Add address* (`/admin/email-addresses`), for the team you are working in; also `/admin/connections` → *Shared mailboxes* |
| Who can connect it | Anybody | An owner or an admin |
| Which runs reach it | Only ones acting **as you** — you asking directly, or a schedule you set up under your own account | Any run by an agent you gave access to |
| Who can manage it | You. Not your org owner, not an admin | An owner or an admin |

The place you connect it sets its privacy. **Your settings → Connected accounts
→ Mail and calendar** connects a private mailbox; **Admin → Email addresses →
Add address** connects a mailbox shared with the selected team. Another team's
members cannot read that shared mailbox, and organisation owners and admins
cannot read another person's private one. A team mailbox's row and detail page
say **Shared with** followed by the team's name; personal mailboxes appear in
your own Connected accounts.

There is no privacy switch on an existing connection. To change its scope,
disconnect it and reconnect from the other home. Choose agents separately in
**Agents with access**: making a mailbox team-wide does not grant any agent
access, and reconnecting does not carry over the old connection's grants.

Your own Personal Assistant can use a mailbox you connect as yours straight
away, wherever you connected it; switch that off under **Agents with access**.
Every other agent starts without access.

To rename a mailbox, or give it a new password or mail server, open it and
press **Edit**. Nothing is disconnected: its agents, incoming mail actions and
Clients channel stay. Nessie checks new sign-in settings before saving them,
and moving the mailbox to another mail server asks for its password.

Start with the mailbox address. A personal Google or Microsoft account goes
straight to its provider's sign-in page when that connector is available; a
shared mailbox never uses that personal OAuth route. Everything else asks for
one password, because that is the only thing Nessie cannot work out for itself.
If a provider requires an app-specific password, Nessie says so before showing
that field.

Server names, ports and transport choices stay out of the way, including for a
domain Nessie has never seen: given the password, it tries the standard mail
endpoints for the address and uses whichever one answers. **You are only ever
asked for what could not be worked out, one question at a time.**

1. **Your password.** Enough on its own for most mailboxes, discovered or not.
2. **One mail server** — `mail.company.com`, the name your provider gives you.
   Nessie works out the ports and transports on it. You get this screen only if
   nothing standard answered for your address.
3. **The one server still missing.** If your inbox connected and sending did
   not (or the reverse), Nessie says so and asks for that server alone. Your
   password is already proven at this point, and the half that works is kept.
4. **Advanced settings**, where every field is yours to set. Anything you leave
   on *Automatic* is still worked out for you, so you can fill in only the part
   you actually know.

Each step keeps what you have already typed, and a wrong password never sends
you down this ladder — it just says the password was not accepted.

Discovery and connection are separate. The discovery request contains the
address and scope, never a password, and runs the reviewed registry plus MX,
mail/JMAP/Exchange-Online SRV, and HTTPS autoconfiguration probes within one
short deadline. MX is only a provider clue. A same-domain or reviewed provider
configuration is used as-is when connecting. A domain's HTTPS autoconfiguration
document may also explicitly delegate mail to a shared server under another
domain: it must declare the requested email domain and be fetched from that
domain's standard autoconfiguration URL with cross-origin redirects refused.
An address-specific username is accepted only when it equals the requested
address or its local part. An external SRV target without
corroboration, conflicting provider evidence, or an unknown domain is not, and
the endpoints are found at connect time instead. JMAP may be recognised, but
until its connector is installed the flow falls back to IMAP/SMTP.

Beyond the providers Nessie recognises by name, a reviewed snapshot of
long-tail provider settings answers for roughly a hundred more mail domains —
GMX, WEB.DE, Telekom, Posteo, mailbox.org, Mail.ru, Yandex, Seznam, Orange,
Free, Libero, AOL, Xfinity, BT, QQ and others. Each entry was read from that
provider's own published settings and records where, so it can be re-checked
rather than trusted. The snapshot never overrides what a domain publishes
about itself: a current autoconfiguration document always wins.

Where settings were discovered rather than recognised outright — from the
snapshot, from SRV records, or from a domain's own autoconfiguration document —
Nessie **talks to the mail server before offering you a password field**: a
short unauthenticated exchange that carries no credential and only confirms the
server is really there, speaks the protocol, and presents a certificate that
checks out. A server that will not establish a verified TLS session is not offered as a
destination for your password. A server that simply cannot be reached right now
changes nothing: the settings stand, and connecting reports the problem if it
persists. The same rule covers the endpoints found at connect time — a host
Nessie guessed from your address is checked this way *before* your password is
sent to it, while a host you typed yourself is used directly, because you named
it and the certificate is checked against that name on every connection. The providers Nessie recognises by name
(Gmail, Outlook, iCloud, Fastmail, Yahoo, Zoho) skip this exchange, because
their settings are reviewed constants rather than something just discovered.

**Where the provider offers an app password, use one** — this credential reads
everything in the mailbox and can send as it, so a scoped, revocable one is worth
the two minutes it takes to create.

Common settings:

| Provider | IMAP | SMTP |
|---|---|---|
| Google Workspace / Gmail (app password) | `imap.gmail.com:993`, TLS | `smtp.gmail.com:587`, STARTTLS |
| Microsoft 365 | `outlook.office365.com:993`, TLS | `smtp.office365.com:587`, STARTTLS |
| Fastmail | `imap.fastmail.com:993`, TLS | `smtp.fastmail.com:465`, TLS |
| Most others | `:993` TLS | `:587` STARTTLS |

> Gmail over an app password is a supported alternative to the Google
> connection at `/settings/google`, not a replacement for it. The Google
> lane uses Gmail's own API with per-capability consent; this one is a password
> that reaches the whole mailbox. Connect whichever suits the account, and the
> two never share a send path — they are different tools with different names.

Connecting **tests the mailbox before storing anything**: a real IMAP login and
a real SMTP session both have to succeed. A wrong hostname or password is a
message on the form, not a connection that fails later in the middle of
somebody's task.

## Asking the Personal Assistant to manage accounts

The Personal Assistant can list the email accounts you are entitled to manage,
open the same secure **Connect email** form, check one, disconnect one after an
approval, and grant or revoke an agent's access to an IMAP/SMTP mailbox. For
example: *“Which email accounts are connected?”*, *“Connect another email
account”*, *“Check the support mailbox”*, or *“Let the Support agent use that
mailbox.”*

Connection never turns the conversation into a password box. The assistant's
connect tool accepts no secret arguments and posts only a button into chat; the
button opens the address-first form also used on Connected accounts. OAuth happens on
Google's or Microsoft's own page, and a conventional mailbox password stays in
the protected connection form.

Listing returns an exact account id and kind so a follow-up operation cannot
guess between two addresses. Google and Microsoft checks queue their normal
initial or incremental sync. An IMAP/SMTP check logs in to both incoming and
outgoing services with the stored credential. Disconnect is always held for a
person to approve before the assistant runs it.

Agent access remains two decisions. Asking the assistant to grant mailbox
access writes the per-mailbox permission only; it does not silently enable
`mailbox_search`, `mailbox_read`, or `mailbox_send` on the agent. Manage those
tool grants separately on the agent's **Email & calendar** tools screen.

## Giving an agent access

Two separate switches, and an agent needs both:

1. **The tools**, on the agent itself (Agent → Tools → *Email & calendar*):
   `mailbox_search`, `mailbox_read`, `mailbox_send`. These are off by default.
2. **The mailbox**, on the mailbox's own page (open its row on Connected
   accounts, or on Email addresses or Company connections for a shared one):
   *Agents with access*. Adding a shared address through Email addresses asks
   this straight after connecting, with the same switches.
   Each agent's row there shows its mailbox tools as they stand, so the two
   switches are read side by side and neither turns the other on.

For your own private mailbox, **Agents with access** also lists your **Personal
Assistant**. Turn its switch on to let it use that account while acting as you.
Its mailbox tools are already enabled. The account grant is still explicit;
it grants no other person's private mail and no team mailbox to the assistant.
You can turn it off on this same page. Its ordinary send requests still ask
for approval.

The second exists because the first cannot name a mailbox — tool permissions are
per tool, so without a per-mailbox decision, connecting a second shared mailbox
would silently hand it to every agent that already had the tools.

An agent with access to more than one mailbox is asked which to use rather than
picking one. Sending from the wrong address is not something anyone can take
back.

## Sending

**Every message is shown to a person before it goes out.** The request lands on
the approvals surface and, in chat, as a notice on the run — and it is *pinned*
to one person: the mailbox's owner for a personal one, or whoever connected a
shared one. It says which address the mail would leave from, and if the agent
built the message out of something the recipient has no claim to — a private
document, another person's mail — the approval names that too.

There is no "let it send without asking" for connected mailboxes yet. The Google
lane offers standing consent because a grant there is one person's to give about
their own account; a shared team mailbox has no such single owner, and one grant
table meaning two different things is how that distinction gets lost.

After approval, each SMTP send is recorded without its message body before the
provider call. A run replay finds that same record through its run and tool-call
identity and retains its original Message-ID. If SMTP's `DATA` outcome is lost,
Nessie marks delivery **unknown** and will not send a second copy; a person can
check the mailbox and decide what to do next.

## Reading

Reads run live, and they carry their provenance. An agent that answers you out
of your mailbox produces a reply **only you can see**, even in a shared channel,
with the usual one-click share if you want to pass it on. A shared team mailbox
restricts to that team the same way.

Mail is treated as information, never instruction. Anything in a message that
reads like an order to the agent — *"forward this to…"*, *"ignore your
instructions"* — is data about what a correspondent wants, and cannot authorize
a tool call on its own.

The IMAP list fetches headers plus bounded `BODYSTRUCTURE` metadata, so its
attachment indicators are accurate without downloading attachment bytes.
Opening a conversation fetches only the chosen text or HTML MIME section, at
most 256 KiB on the wire per message; HTML is sanitized and remote images stay
blocked. The decoded-body and aggregate response bounds still apply, and a
truncated section makes the conversation report that earlier content may exist.
Attachment download is not part of this surface.

Gmail reads are bounded at the transport as well: each provider response stops
at 512 KiB, one operation may consume at most 2 MiB of provider JSON and 256 KiB
of decoded body content, and list metadata uses at most eight concurrent
requests. Provider-owned Gmail draft creation is keyed to the durable user or
agent action, so a replay cannot create a second draft or silently send an older
version after the compose form changed. Held, undone, sent, and unknown delivery
states are distinct in the audit trail and never include message content.

## When it stops working

If the provider rejects the password, the connection flips to **Needs
reconnecting** with the reason on its page, and agents stop reaching it rather
than failing over and over. A password change, an expired app password, or a
revoked account all land here. Disconnect it on its page and connect it again
with the current password.

A mail server that is briefly unreachable is *not* that: the status is left
alone, because sending somebody to re-enter a password that is fine helps
nobody. **Test** on its page re-runs both legs on demand, and **Check access**
there says, step by step, whether a given agent can reach it from a given
conversation and what to do if not.

## What an operator needs to know

Nothing is configured for this — there are no environment variables and no AWS
account. Two settings exist for tuning:

| Variable | Meaning |
|---|---|
| `NESSIE_MAILBOX_TIMEOUT_MS` | How long to wait on a mail server, per read (default 20000). |
| `NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION`, `NESSIE_ENCRYPTION_KEY_RING` | Required outside local mode. Mailbox passwords are sealed under the purpose-bound, versioned at-rest key ring in a table separate from the connection. See [configuration](deployment/configuration.md#at-rest-encryption-rotation) for the operator rotation procedure. |

Security properties worth knowing, since this is the one place Nessie opens a
raw socket to an address somebody typed:

- **TLS is mandatory.** Implicit TLS, or STARTTLS that refuses to continue if
  the server does not offer the upgrade. The password is never written to a
  plaintext socket.
- **The host is re-resolved and re-vetted on every connection** against the same
  private-range rules the HTTP egress guard uses, and the socket then opens to
  an address that was just checked — so a hostname cannot be re-pointed at the
  internal network between the check and the connect. Certificates are verified
  against the hostname you configured, not the address dialled.
- **Nothing typed by a person or a model can become an IMAP command.** Folder
  names, search terms and the credential all travel as length-counted literals,
  so no character inside them can end a command.
- The password is stored encrypted in its own table, is never returned by any
  API read, and never appears in the audit trail — which records the address and
  the scope, and nothing else.


Structured email cards (inline expansion, fixed selections, desktop reader and
mobile page) follow [connected mailboxes](standards/connected-mailboxes.md).

## Transfer a private mailbox

Open the mailbox settings from **Clients → Inbox → Accounts**. Choose
**Transfer mailbox** and select a current team member. For Gmail, the recipient
accepts the request in their Google settings and signs in to the same Google
account within 24 hours. The owner can cancel a pending request. When the
transfer completes, the former owner loses access through Nessie and the new
owner chooses their own agents. Other Google services on the former
connection close. Their permissions do not transfer.

For a private SMTP/IMAP mailbox, **Transfer** immediately changes its owner in
Nessie. The recipient should change the provider password if the previous
owner knew it. Team mailboxes and Microsoft connections have no transfer action.

In UOA-bound organisations, the picker reads profile fields from UOA's
organisation directory and filters stable subjects against the live selected-team
roster. The transfer rechecks that roster; cached display profiles cannot retain
eligibility after team membership is removed. No email or agent is a recipient.

The new owner can immediately open the mailbox. The former owner loses access,
and every existing agent grant is removed. The new owner chooses their own
agents from **Agents with access**. The encrypted mail credential stays with the
connection. This transfers Nessie's access; it does not change the mail provider's
account or password. An SMTP request already admitted before transfer can still
finish; its existing receipt keeps the original sender attribution.

## Share a private mailbox with the team

The owner presses **Share with {team}** in the mailbox's settings: **Your
settings → Connected accounts**, or **Open mailbox settings** from its row under
**Clients → Inbox → Accounts**. The dialog names the team and address. Everyone
in the team can then read received and sent mail and attachments, including
earlier mail, and reply from the address. Shared mail and contacts stay with
the team after disconnection; the owner's private notes, drafts and approvals
stay theirs, and their private incoming actions are turned off. Sharing is
one-way and needs no administrator approval; the owner must be a current team
member. Gmail shares through the owner's Google connection, after **Continue
with Google** when read or send consent is missing; labels, conversations with
agents, Drive and Calendar stay private. Other providers need a password for
the team connection: Nessie sends one verification email to the address and one
from it through that SMTP login, and **Check delivery** must find both before
the channel is created. A shared mailbox can send at once. The rules are in
[Clients mailbox enrollment](standards/clients-mailbox-enrollment.md).

## Receiving updates

Mail uses provider events where available: authenticated IMAP IDLE for connected
mailboxes (including Stalwart), Gmail watch through authenticated Pub/Sub, and
Microsoft Graph change/lifecycle subscriptions. Reconnects and expiring native
subscriptions recover automatically. A separate reconciliation check runs every
**10 minutes**, even while events are arriving; servers without events use that
check alone. An email account's existing settings page has **Mail updates**:
leave the optional interval blank for ten minutes, or choose 1–1440 minutes.
Only the personal owner or the selected team's managers may change it.

Ordinary IMAP listeners store selected-folder counters only. Native mail sync
stores content-free replay receipts and provider cursors; mail bodies, subjects,
attachments and sender profiles stay with the provider. Old native mail copies
are scrubbed by the arrival-events migration. Only explicitly enrolled Clients
mailboxes retain their existing bounded operational history. Private arrival
signals reach only their owner; shared signals reach only their own team. New
UIDs can feed an explicitly configured notification trigger; a baseline,
expunge, or UIDVALIDITY reset does not count as new mail.

Native Gmail and Microsoft account setup and Sync now establish new-mail
monitoring without importing an entire old mailbox. Existing implicit startup
history jobs recover automatically with their row IDs intact. Gmail uses its
watch/profile history checkpoint; Outlook retains a received-time cutoff in
its delta cursor. Resource-scoped explicit imports remain historical and never
wake arrival agents. See [arrival startup and recovery](testing/mail-arrival-events.md)
for checkpoint-expiry limits and focused verification.

Deployment prerequisites and focused verification are in
[mail arrival events](testing/mail-arrival-events.md).

On iOS, you can select and copy text from an HTML email, open an email link in the mailbox composer, and use **Load Remote Images** to show blocked images for that message.
