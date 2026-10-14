# Newsletter

Clients › Newsletter sends one email to one contact list, counts what the
recipients did with it, and lets them leave. This file is the standard for
everything under it: the tables, the routes, the worker's sender, the public
addresses in a sent email, the builder, and the agent tools. The contract
types are `packages/schemas/src/newsletter*.ts`; the tables are the
`Newsletter*` models.

## Words

- **Campaign**: one email sent once to one list. `draft` → (`scheduled` →)
  `sending` → `sent`. A sent campaign is the record of what went out and is
  never deleted or edited; a draft is.
- **Recipient**: one person one campaign went to. The delivery record, not a
  contact.
- **Resend**: a new campaign that names the one it re-sends (`resendOfId`)
  and goes to the people that one missed: those who joined the list after it
  was sent, those it reached who did not open it, or both.
- **Follow-up agent**: the agent told what recipients did. A campaign's own
  choice wins, then its list's, then the team's default
  (`newsletterEffectiveAgent`).

## The people are the CRM's

A list member is a CRM record by reference
([contact lists](comms-contact-lists.md)); nothing here stores a person.

- **The audience is read as the person sending.** When somebody presses Send
  or Schedule, the list's members are read from the CRM as that person, a
  slice a request (`POST …/campaigns/:id/audience`, repeated until `ready`),
  and each becomes a `NewsletterRecipient` row. A record the sender cannot
  read, one with no email address, a second record with an address already on
  the send, and an address the team's newsletters skip are not recipients;
  they are counted in `audienceProgress.skipped` and shown before the send is
  confirmed. No worker reads the CRM: DeepCRM answers a person, and a queue
  job is not one.
- **A scheduled campaign goes to the people who were on the list when it was
  scheduled.** Its audience is fixed then, by the person who scheduled it.
  Somebody who joins later is who *Resend › joined since* is for. Unscheduling
  drops the audience with the schedule.
- **A recipient row holds what the send made true**: the record reference
  (`authorityId`, `providerRecordId`), the address and name the email went to
  on the day, and what came back. It is searched and listed from here; the
  row's link opens the CRM record, where the person is.
- **What a person did is shown on their record.** The record page reads
  `GET …/newsletter/records/:authorityId/:recordId`: whether newsletters skip
  their address and why, and their last campaigns.

## The email

- **One document, the builder's own.** `NewsletterEmailDocumentSchema` is the
  `@puckeditor/core` `Data` shape: a `root` whose props are the style (font,
  three colours) and a `content` list of `{ type, props }` blocks — Logo,
  Heading, Text, Picture, Button, Columns, Divider, Spacer — two deep at most.
  The canvas edits it, the API stores it, the sender renders it; nothing is
  translated between them.
- **Every write is parsed and its rich text reduced.** A Text block's `html`
  is cut down to `NEWSLETTER_RICH_TEXT` (paragraphs, lists, bold, italic,
  underline, strike, links, quotes; a paragraph's alignment) by
  `sanitizeNewsletterDocument` (`@nessie/team-admin`) on every write, from a
  route or a tool, so what one person or agent saved is safe on the next
  person's canvas and in a recipient's inbox. Links are `http`, `https`,
  `mailto` or `tel`.
- **One renderer.** `renderNewsletterHtml` and `renderNewsletterText`
  (`@nessie/schemas`) are the only code that turns a document into an email:
  tables and inline styles, the columns stacking on a phone, Outlook told the
  fallback font. The builder's preview shows that HTML in a sandboxed frame,
  so "as it will arrive" is the thing itself. The canvas draws blocks with
  React for editing and takes its sizes from `NEWSLETTER_EMAIL_METRICS`, the
  same table the renderer reads.
- **The footer is fixed.** Why they got it, *Unsubscribe from this list*,
  *Unsubscribe from every newsletter from {team}*, and the team's postal
  address, in the sender's language (`NEWSLETTER_FOOTER_WORDS`). It is not a
  block and cannot be removed. A list's name is the team's own label and is
  never shown to a recipient.
- **Content writes carry the revision they were made over.**
  `PUT …/campaigns/:id/content` takes `baseRevision` and answers
  `NEWSLETTER_CONTENT_CONFLICT` when the stored revision moved; the builder
  reloads rather than overwrite.

### Fonts

Every family Google Fonts serves, in `newsletter-font-catalog.ts`, generated
by `node scripts/update-google-fonts.mjs` from Google's public catalogue (no
key, nothing asked of Google at runtime). The style holds only the family's
name; the stack, the fallback and the stylesheet address come from the
catalogue (`newsletter-fonts.ts`). Bold is requested only where the family
has it.

### Pictures

Pictures are files in one Documents folder the team names
(`NewsletterSettings.picturesSpaceId` / `picturesFolderPageId`); a Picture
block holds the file's page id. The builder lists and uploads through the
Documents routes it already has. When a send is admitted, each picture's
current bytes and the team's logo are copied to a `NewsletterAsset`
(`fileService.copy`), and the email names that copy's public address — so a
sent email keeps showing what was sent, and a mail app needs no session. A
logo that is not a raster image is left out and the team's name is written
instead.

## Sending

- **Through the team's own mailbox.** The sender is a team
  `MailboxConnection` (Admin › Email addresses) and its address is the From;
  the message goes out over that mailbox's SMTP. Replies arrive where the
  team already reads mail. A mailbox is offered (`GET …/newsletter/senders`)
  when it belongs to the selected team, is active, and the caller may send
  from it.
- **Admission is one transaction.** Send and Schedule require a draft with
  nothing missing (`newsletterMissingSteps`), an audience that is `ready` and
  not empty, and a usable sender. They fix `sendContext` — the footer's
  language, the team's name and postal address, the picture and logo
  addresses, and the link table — set the status, and enqueue
  `newsletter.send`.
- **One recipient, one message, at most once.** A `newsletter.send` job is one
  batch: it claims `pending` recipients (`FOR UPDATE SKIP LOCKED` → `sending`,
  `claimedAt`), signs in to the mailbox once, and hands over each copy in
  turn, settling every row from the server's answer before the next is begun.
  The Message-ID a copy goes out under is written onto its row, under the
  claim, before the copy leaves — and that write is also the question "is this
  claim still mine?", so a worker that lost its rows sends nothing. A claim
  older than the horizon (four minutes, inside the queue's five-minute lock)
  was left by a worker that is gone, and is read by what its row carries: with
  a Message-ID the email may have left, its outcome is not known, and the row
  is `failed` for good; without one no server was ever offered it, and the row
  returns to `pending`. An email whose outcome is unknown is never sent again.
- **A batch a minute.** Twenty recipients, then the next job a minute later.
  A job is named by the minute it is due in (`enqueueNewsletterSend`), so a
  second replica, a retry and a sweep asking for the same minute are one job,
  and a campaign goes no faster however many workers there are. The numbers,
  and the providers' limits they come from, are in
  `worker/src/control/newsletter/pacing.ts`. The campaign is `sent`, with
  `completedAt`, when no row is waiting or held.
- **A refusal is an answer**, read from the step it came at, its code and its
  RFC 3463 status — never from its sentence (`classifySmtpRefusal`). The table
  below is the whole of it.
- **The skip list is checked twice**: when the audience is worked out, and
  again as each row is claimed, so somebody who unsubscribed between Schedule
  and the send is not written to. A claimed row whose address has joined the
  list stops being a recipient, as it would have at the first check: the row
  is deleted and `recipientCount` goes down by one. It is nowhere counted as
  sent to, failed or delivered. `audienceProgress` is admission's record of
  what it skipped and is not written while a campaign sends, so these late
  skips are not among its counts.
- **A pause ends by itself.** A pause is `pausedUntil` on the database's
  clock and the job that ends it, written together; a job that arrives while
  the campaign is paused goes back in the queue until just after the pause
  (`QueueRetryAfterError`), so a second pause set in the same minute — whose
  job a minute's key swallows — is still ended. After a provider's "not now",
  and after a connection that failed, the wait is twice the time since a
  message was last accepted, between five minutes and six hours. A mailbox
  that needs a person — gone, disconnected, another team's, its password
  refused — is looked at again every ten minutes, by reading its row and never
  by signing in. The first accepted message ends the pause. A pause holds back
  the rows still waiting: a batch that leaves none ends the campaign instead.
- **Scheduled campaigns are started by a sweep**, by a conditional update
  from `scheduled` to `sending`, with `sentAt`, when `scheduledFor` has passed
  and the person who scheduled it is still a member of the team; otherwise the
  campaign returns to a draft, its audience dropped with its schedule
  (`returnScheduledNewsletterToDraft`). When the identity provider does not
  answer, the campaign waits for the next pass: no answer is not a "no".
- **A campaign that lost its job gets one back.** A campaign still `sending`
  always has a live job — admission, a scheduled start, every batch and every
  pause queue the next before letting go — so the same sweep looks for one
  with none, by its jobs and never by when the campaign was last written
  (opens and clicks write to it long after a chain may have died), and queues
  one, named by the ten minutes it falls in.
- **Admission's job and the chain's are named apart.** Admission queues the
  first job as `newsletter-send:<campaign>`; the sender names every later one
  `newsletter-send:<campaign>:<minute>` (`enqueueNewsletterSend`), and a
  revival `newsletter-send:<campaign>:revive:<ten minutes>`.
- **A test goes to the person asking**, at their own address, with no
  counting and footer links that lead nowhere. It is not a recipient.
- **Every message carries its way out**: `List-Unsubscribe` (the one-click
  address and a `mailto:` of the sender) and `List-Unsubscribe-Post`.

### What the server's answer does

Only a `4yz` or `5yz` reply is a refusal. Any other reply where an answer
belongs — a stray `2yz`, a line with no code — says nothing, and after the body
it is the same as no answer.

| The mail server's answer | The recipient | The campaign |
| --- | --- | --- |
| Accepted | `sent` | goes on; a pause ends |
| Refused at `RCPT`, with a status that names the address: `5.1.1`, `5.1.2`, `5.1.3`, `5.1.6`, `5.1.10`, `5.2.1` | `bounced`, hard; the address joins the skip list | goes on |
| Refused at `RCPT` because the mailbox will not take it now: `x.2.x`, `4.1.x`, a bare `450` | `failed`, `bounce` soft: it never left; not skipped | goes on |
| Refused at `RCPT` for good, with nothing saying the address is at fault: no status, a provider's own, a policy | Goes behind everybody not yet tried. Refused again on that turn, it is `failed` with the server's words. Never bounced, never skipped | goes on |
| "Not now": any other `4yz`, the sender's own address refused at `RCPT` (`x.1.7`, `x.1.8`), and any refusal of the sender, of `DATA` or of the body | as the row above | pauses as `providerLimit` |
| No answer after the body left | `failed` (`NEWSLETTER_OUTCOME_UNKNOWN`), never sent again | pauses as `senderUnavailable` |
| The connection fails before the body left | Goes behind everybody not yet tried; on a second such turn `failed` (`NEWSLETTER_CONNECTION_LOST`). Nothing left either time | pauses as `senderUnavailable` |
| The mailbox will not sign in, has no password, is not active or is not the team's | `pending` | pauses as `senderUnavailable`; a refused password marks the mailbox for reconnecting |

Three refusals in a row with none accepted between pause the campaign as
`providerLimit`, whatever they say and whether or not they settle their rows:
a server that answers everybody alike is answering about the sender, and must
not work through the list a settled recipient at a time.

Only a status that names the address suppresses it. A server that answers a
sending limit with a bare `550` at `RCPT` would otherwise put a whole list on
the skip list in minutes; an address that is in fact dead is caught by the
notification that follows, below.

### What a send leaves behind

- **The states the rest of the product reads.** `bounced` is always a hard
  bounce. A soft bounce is a mark (`bounce = 'soft'`) on a row that stays
  `sent` when the message had left, or on a `failed` one when it never did, so
  opens and clicks — counted on `sending` and `sent` rows — and the resend's
  "did not open" audience (`sent`, no bounce) read it as they should.
- **The counts.** `sentCount` counts the rows `sent` or `bounced` — every copy
  a mail server took, or refused because the address takes no mail — so
  delivered is `sent − bounced` (`newsletterDelivered`). `bouncedCount` and
  `failedCount` count their states, and `recipientCount` the rows. The
  statement that settles a row moves the counts with it, locking the
  recipient's row before the campaign's: the order every newsletter write
  takes them in, the API's opens, clicks and unsubscribes included.
- **`failure`** is the mail server's own reply, or one of
  `NEWSLETTER_SEND_FAILURES` where no server said anything; the admin words
  those.
- **A bounce that arrives later** is a delivery-status notification in the
  mailbox the campaign went out through, seen when Clients reads that mailbox
  (`syncCommsMailboxEndpoint`). The mail reader hands over the notification's
  own RFC 3464 fields, from the group about a recipient that failed — what the
  reporting server did, its status, the address it was trying, the refusing
  server's words, and the Message-ID it returns (`deliveryReport`) — and
  `recordNewsletterDeliveryReport` settles the recipient that Message-ID
  names, in the team that sent it, in the transaction that stores the
  notification. A `failed` report whose status names the address — the same
  six as in the table (`statusNamesDeadAddress`) — and whose address is the
  recipient's own is a hard bounce, and the address joins the skip list with
  the campaign and the CRM record it belonged to. Any other `failed` report is
  a soft bounce and skips nobody: a full mailbox, a message refused for the
  sender's own domain, which every recipient's server says at once, or mail
  the recipient forwards on to an address that is gone. `delayed` is a server
  still trying. A row `failed` because its outcome was not known, or still
  `sending`, was handed over after all and is counted as sent from then on. A
  mailbox the team does not read in Clients reports no late bounces.
- **What the worker needs.** Links are signed with `NESSIE_AUTH_SECRET` and
  built on `NESSIE_API_PUBLIC_URL` and `NESSIE_ADMIN_PUBLIC_URL`
  (`newsletterOrigins`). Outside local mode a job fails before it claims
  anything when one is missing. A local install must set the secret too: the
  API's stand-in for an unset one is its own, and no worker can sign with it.

## Public addresses

A sent email names four kinds of address that work without a session
(`NEWSLETTER_PUBLIC_PATHS`). Each carries a token that is the row's id and an
HMAC over it (`newsletter-tokens.ts`, keyed by the auth secret); tokens do not
expire, because an unsubscribe link that stops working makes people press
"spam".

| Address | What it does |
| --- | --- |
| `GET /api/newsletter/o/:token.gif` | Counts an open, answers a one-pixel image |
| `GET /api/newsletter/c/:token/:index` | Counts a click, redirects to that place in the campaign's link table and nowhere else |
| `GET` / `POST /api/newsletter/unsubscribe/:token` | What the page shows; unsubscribes (JSON `{ scope, reason }`, or a mail app's one-click form); `…/resubscribe` undoes it |
| `GET /api/newsletter/assets/:token` | A picture's bytes, with an image type pinned |

A token that does not verify is `404`, never a hint. The public page
(`/newsletter/unsubscribe/:token`, outside the signed-in shell) is told only
the address and the team's name: what the email's holder already knows.

Counting writes the fact where it is read: the event row (opens and clicks,
for totals, the first day and the link table), the recipient's own counters,
and the campaign's unique counts, in one transaction. Mail apps that fetch
pictures ahead of the reader count as opens; the report says so.

## Leaving, and coming back

`NewsletterSuppression` is the team's skip list, by address: `unsubscribed`
from one list (`scopeKey` the list's id) or from every newsletter (`all`), or
`bounced`. Unsubscribing takes effect in the request that asks for it. The
page offers *Subscribe again*, which removes the row; so does the record page
for somebody on the team.

## Follow-up

A campaign's follow-up agent is told what recipients did in batches, not once
per open: counting an open, a click or an unsubscribe enqueues
`newsletter.follow-up` for the campaign with a delay and a window-bucketed
key, and that job fires the internal event `newsletter.activity`
([internal events](internal-events.md)) for the effective agent with what
happened since `followUpCursorAt` — who clicked which link, who opened, who
left and why — then moves the cursor, in one transaction. An email the agent
writes in answer waits for a person's approval like any other.

## Agents

Every button is a function in `@nessie/team-admin` that its route and its
builtin tool both call ([personal-assistant tools](personal-assistant-tools.md)):
`newsletter_campaign_list` / `_read` / `_create` / `_update`,
`newsletter_content_set`, `newsletter_send`, `newsletter_schedule` /
`_unschedule`, `newsletter_resend`, `newsletter_report_read`,
`newsletter_recipients_read`, `newsletter_template_list` / `_save`. Sending
and scheduling ask a person first. The newsletter designer beside the canvas
is the Agent Designer's chat with tools that edit the open document in the
browser; the person's Done saves it.

## Who may do what

The selected team is the boundary ([team model](team-model.md)): every read
and write resolves the caller's Clients team (`resolveCommsConversationScope`)
and a campaign of another team answers `NEWSLETTER_CAMPAIGN_NOT_FOUND`. Any
member of the team may write, schedule and send to the team's lists, through
a mailbox they may send from. Refusals carry a `NEWSLETTER_*` code
(`NEWSLETTER_ERROR_CODES`) the admin maps to its own sentence.

## Verification

- `pnpm exec turbo run test:newsletter` with `DATABASE_URL` and `TZ=UTC`
  exported: the schemas, agent-mail, team-admin, API and worker suites. The
  worker's (`worker/test/db/newsletter-*.test.ts`) send through a mail server
  that is a function, and once over real SMTP framing to a local socket; they
  drive the sweeps, which look at every campaign in the database, so they need
  a database of their own.
- `pnpm --filter @nessie/admin test:e2e:newsletter`: every screen at desktop
  and phone width over a mocked API, and the click-through journeys.
