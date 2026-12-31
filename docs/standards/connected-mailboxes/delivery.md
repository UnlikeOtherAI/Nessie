# What became of a sent email

**Scope:** every email a person, a program or an agent sends through a connected
IMAP/SMTP mailbox, and the drafts Gmail and Microsoft 365 send for them: the
domain check before it is accepted, its delivery, the copy in Sent, a returned
email and who hears about it.

**Gate:** `pnpm --filter @nessie/agent-mail test:mcp-mail`,
`DATABASE_URL=… pnpm --filter @nessie/team-admin test:mcp-mail`,
`DATABASE_URL=… pnpm --filter @nessie/api test:mcp-mail`.

One contract says it everywhere: `MailDeliverySchema` (`@nessie/schemas`,
`mail-delivery.ts`). `readMailboxDelivery` reads it from `MailboxSendAction`,
`readDraftDelivery` from a Gmail or Microsoft draft action. Both answer the
sender only.

| State | Meaning |
| --- | --- |
| `held` | Inside its Undo window. |
| `sending` | Handed to the mail server, no answer yet. |
| `sent` | The mail server took it. `watchedUntil` says until when a return still changes this. |
| `bounced` | It left, and at least one recipient's server sent it back. `bounces` names each address and reason. |
| `not_sent` | It never left. `reason` says why. |
| `unknown` | The connection was lost while it was handed over. It is never sent again by itself. |
| `cancelled` | Undone inside the window. |

`final` is true once nothing can change the answer. A reason is read from SMTP
codes and RFC 3463 statuses (`delivery-reason.ts`), never from a server's
sentence. `detail` keeps what the server wrote: it is untrusted text, shown to a
program with that warning and never to a person as Nessie's own words.

## Before it is accepted

A recipient's domain is looked up before Nessie accepts the email, while its
sender can still correct the address (`recipient-domain.ts`). Only a definite
answer refuses, with `RECIPIENT_DOMAIN_UNREACHABLE` and `details.domains`:

- `missing`: DNS says the domain does not exist.
- `no_mail`: it publishes a null MX (RFC 7505), or it has no MX and no address
  record. A domain without an MX still receives at its own address
  (RFC 5321 5.1), so a missing MX alone refuses nothing.

The lookups of one email share two seconds. One that fails or is still open then
refuses nothing. The sender's own domain and private suffixes (`.local`,
`.internal`, …) are never looked up, because the company's own server routes
them. A replayed request is not looked up again. A program's email that Gmail or
Microsoft 365 will send is looked up before its draft is made, so a refusal
leaves no draft behind. The API passes `recipientDomainDns` at start-up; a test
app has none unless it brings one. Unattended agent sends and Clients replies
are not checked before they leave, and hear of a dead address from the bounce.

## Handing it over

The SMTP client says how far a failed attempt got (`failedBeforeDelivery`). A
server that could not be reached, a refused sign-in, and any 4yz or 5yz answer
mean the email did not leave: the action returns to `ready` with its reason.
`delivery_unknown` is for a connection lost after the message was handed over,
and for an answer that is not SMTP. A 5yz answer, a refused sign-in or a size
limit is final. After a 4yz answer or an unreachable server a held email is
tried again for two minutes before its sender is told. A composer that is still
open takes the email back and says why.

Gmail and Microsoft 365 send a draft, so one that did not leave is a draft
again. `failure_reason` says why and `undone_at` that a person undid it; a new
send clears both. `draft_changed` means the draft was edited or deleted in the
mail app itself during the Undo window. A provider that cannot be reached is
asked again for the same two minutes (`draft-send-settlement.ts`).

Only the attempt that holds the claim settles an email, and the sender's notice
is written in the same transaction. A worker that lost its claim changes
nothing and tells nobody, with one exception: a slow server may accept an email
after its claim was given up as `unknown`. That email becomes `sent`, is
followed up like any other, and the bell row about it is taken back. Gmail and
Outlook sends follow the same rule (`settleSentDraft`).

## Afterwards

A sent action carries `follow_up_at`. The worker's mail sweep takes what is due,
one sign-in for all of a mailbox's emails (`mailbox-send-follow-up.ts`), at 20
seconds, 1, 5 and 15 minutes, 1, 4 and 12 hours, then 1, 2, 3, 5 and 6 days
after the send. New mail in that mailbox brings the next look forward: at most
once a minute in the first hour, then once an hour. The date read is part of the
claim, so one worker takes each email. Returned mail is read before copies are
filed, so a copy the server will not take never hides a bounce.

- **The copy in Sent.** The sealed MIME waits in `sent_copy_ciphertext`. The
  first look searches Sent for the `Message-ID` and keeps a copy that is already
  there. Otherwise Nessie appends the exact message with `\Seen`, and its Bcc
  line, which only the sender's copy has. The sealed copy is erased once it is
  filed, or after 24 hours. Gmail's and Microsoft's own servers file what is sent
  through them, so Nessie adds nothing there. It does not search first either:
  such a server may give its copy another `Message-ID`, and a second copy would
  appear beside it.
- **A returned email.** The Inbox and Junk are read without marking anything as
  seen. A notice counts only when it is an RFC 3464 report whose returned
  headers carry the email's own `Message-ID` and whose recipient action is
  `failed`. A delay changes nothing. Each failed recipient is added to `bounces`
  once. A report attached to somebody's letter is not a notice.

Watching ends after six days, when the mailbox changes owner, or when its access
ends or is switched off. A mailbox that has to sign in again keeps its watch,
and a last look that failed is repeated every hour for another day. Gmail and
Microsoft 365 file their own Sent copies, and their bounces are not watched:
`watchedUntil` is null and a failure arrives as an email.

## Who hears about it

The sender gets one `mail_delivery` row in their own bell for each address an
email came back from (five at most per email), one for an email that did not
leave, and one for an unknown outcome (`mail-delivery-alerts.ts`). Gmail and
Microsoft 365 emails ring for the last two. The row names the address and the
reason. An email that did not leave and was for several people names none of
them, because the refusal may be about any one. The row opens the mailbox, or
the customer's conversation when the email was a reply to one. Nobody else in
the team sees it, for a shared mailbox too. There is no switch, and no phone
push: a push has to prove a team, and a private mailbox belongs to none. A send
whose caller waits for its answer rings nothing, because the caller is told
directly. An email from the Clients Outbox reports on its own row there and
rings nothing.

A program reads the same with `nessie_mail_send_status`
([mcp.md](mcp.md#sending-and-replying)).
