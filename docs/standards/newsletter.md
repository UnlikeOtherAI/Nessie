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
- **An audience is its reader's.** `audienceProgress.byUserId` names who the
  people were read as, and a send is admitted only on the audience its own
  sender read: a colleague who presses Send works it out again as themselves
  (`NEWSLETTER_AUDIENCE_NOT_READY` until they have). Asking as somebody else,
  under a CRM the team has since changed, or with `{ restart: true }` starts
  it over; changing the campaign's list drops it.
- **An audience is of the list as it stands.** The reading keeps how the list
  stood when it began (`audienceProgress.list`: its members counted, and when
  the newest joined). Once somebody has joined or left, a send is refused
  (`NEWSLETTER_AUDIENCE_NOT_READY`) and asking for the audience reads the
  list afresh, so a person taken off a list a minute ago is not written to.
  A scheduled campaign is the exception the next rule states.
- **A CRM that cannot be reached is not a list of unreadable people.** The
  request answers the CRM's failure (`CRM_UNAVAILABLE`), what was read stays
  read, and nobody is counted as skipped for it.
- **A scheduled campaign goes to the people who were on the list when it was
  scheduled.** Its audience is fixed then, by the person who scheduled it.
  Somebody who joins later is who *Resend › joined since* is for. Unscheduling
  drops the audience with the schedule.
- **A recipient row holds what the send made true**: the record reference
  (`authorityId`, `providerRecordId`), the address and name the email went to
  on the day, and what came back. It is searched and listed from here; the
  row's link opens the CRM record, where the person is.
- **What a person did is shown on their record.** The record page reads
  `GET …/newsletter/records/:recordId` (a team has one CRM, so the record's
  id names it): whether newsletters skip their address and why, and their
  last campaigns.

## The email

- **One document, the builder's own.** `NewsletterEmailDocumentSchema` is the
  `@puckeditor/core` `Data` shape: a `root` whose props are the style (font,
  three colours) and a `content` list of `{ type, props }` blocks — Logo,
  Heading, Text, Picture, Button, Columns, Section, Divider, Spacer. The
  canvas edits it, the API stores it, the sender renders it; nothing is
  translated between them.
- **Three deep at most, and where a block may go is one rule.** A Section is
  a band of colour from one edge of the card to the other (the builder calls
  it a Band); it sits in the email itself and holds blocks and Columns. A
  Columns block holds single blocks in two columns, or three (`thirds`, the
  only layout with a `middle`). `newsletterSlotHolds` is that rule for the
  stored email, the designer's tools and the canvas's drop zones alike, and
  the tree edits are `newsletter-email-edit.ts`. Three columns falling to two
  keep the middle's blocks, after the left's. Text on a band is the email's
  own colour while it reads there, else white or near-black
  (`newsletterBandTextColor`), so a dark band needs no second setting.
- **Every write is parsed and its rich text reduced.** A Text block's `html`
  is cut down to `NEWSLETTER_RICH_TEXT` (paragraphs, lists, bold, italic,
  underline, strike, links, quotes; a paragraph's alignment) by
  `sanitizeNewsletterDocument` (`@nessie/team-admin`) on every write, from a
  route or a tool, so what one person or agent saved is safe on the next
  person's canvas and in a recipient's inbox. Links are `http`, `https`,
  `mailto` or `tel`.
- **One renderer.** `renderNewsletterHtml` and `renderNewsletterText`
  (`@nessie/schemas`) are the only code that turns a document into an email:
  tables and inline styles, the card drawn row by row so a band meets its
  edges, the columns stacking on a phone, Outlook told the fallback font. The
  builder's preview shows that HTML in a sandboxed frame, so "as it will
  arrive" is the thing itself. The canvas draws blocks with React for editing
  and takes its sizes from `NEWSLETTER_EMAIL_METRICS`, the same table the
  renderer reads.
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
The generator only adds: a stored email names its font and is refused when
the font is not in the catalogue, so a family Google stops serving stays,
listed after the ones it serves.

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

Naming the folder is what lets its pictures be shown to the world, so the
person naming it must be able to open it, and it must be a folder of the
team's own Documents (`NEWSLETTER_PICTURES_FOLDER_NOT_FOUND` otherwise). A
picture is a `file` page directly in that folder whose current version is a
PNG, JPEG, GIF or WebP (`findNewsletterPictures`); a page anywhere else is
never copied to a public address, and an email that names one is refused
whole (`NEWSLETTER_PICTURE_UNAVAILABLE`, with the page ids) rather than sent
with a hole in it. A copy is made once per version of a file (`sourceKey`
`page:<page>:<version>`, or `logo:<sha256>`) and shared by every campaign
that shows it.

## Sending

- **Through the team's own mailbox.** The sender is a team
  `MailboxConnection` (Admin › Email addresses) and its address is the From;
  the message goes out over that mailbox's SMTP. Replies arrive where the
  team already reads mail. A mailbox is offered (`GET …/newsletter/senders`)
  when it belongs to the selected team, is active, and the caller may send
  from it.
- **A new campaign is from whoever the last one was from.** A team mostly
  sends from one mailbox under one name, so a new campaign takes the From
  name of the team's last campaign that had a sender, and its mailbox when
  the person starting it may send from that mailbox.
- **Who may send from a mailbox is the rule mail already has.**
  `listNewsletterSenders` is its one statement here: an active mailbox of the
  selected team whose member the person is, as `mailboxForActor` reads one;
  and once that mailbox is enrolled as a Clients channel, only somebody the
  channel grants (`CommsEndpointGrant`) while the channel is switched on for
  sending, as `requireCommsDispatchClaim` requires of a reply. A campaign
  cannot name a mailbox its writer may not use, and a send is checked again
  for whoever presses it (`NEWSLETTER_SENDER_UNAVAILABLE`). A newsletter does
  not go through `dispatchMailboxSendAction`: that is a conversation's reply
  under a conversation's claim.
- **Admission is one transaction.** Send and Schedule require a draft with
  nothing missing (`newsletterMissingSteps`), an audience that is `ready` and
  not empty, and a usable sender. They fix `sendContext` — the footer's
  language, the team's name and postal address, the picture and logo
  addresses, and the link table — set the status, and enqueue
  `newsletter.send` (once, under `newsletter-send:<campaignId>`; Schedule
  enqueues nothing). Every refusal is answered before a picture is copied,
  and the transaction admits only the content revision the context was built
  from.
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
(`NEWSLETTER_PUBLIC_PATHS`), and a signup form five more
(`NEWSLETTER_SIGNUP_PUBLIC_PATHS`, [below](#signup-forms)). Each carries a token that is the row's id and an
HMAC over it (`newsletter-tokens.ts`, keyed by the auth secret); tokens do not
expire, because an unsubscribe link that stops working makes people press
"spam".

| Address | What it does |
| --- | --- |
| `GET /api/newsletter/o/:token.gif` | Counts an open, answers a one-pixel image |
| `GET /api/newsletter/c/:token/:index` | Counts a click, redirects to that place in the campaign's link table and nowhere else |
| `GET` / `POST /api/newsletter/unsubscribe/:token` | What the page shows; unsubscribes (JSON `{ scope, reason }`, or a mail app's one-click form); `…/resubscribe` undoes it |
| `GET /api/newsletter/assets/:token` | A picture's bytes, with an image type pinned |
| `GET /api/newsletter/forms/:id/public` | A signup form as the world sees it: no CRM, `cache-control: no-store`, any site |
| `GET /api/newsletter/forms/:id/challenge` | The proof-of-work challenge the script solves before it posts; any site, `no-store` |
| `POST /api/newsletter/subscribe/post-json?f=` | A script's submit, JSON or form body; any site, with its preflight |
| `GET /api/newsletter/subscribe/post-json?f=&c=` | The same submit as JSONP |
| `POST /api/newsletter/subscribe/post?f=` | A plain form's submit, answered `303` to the hosted pages |
| `GET /api/newsletter/subscribe/confirm/:token` | Confirms a signup, redirects to the team's page or the hosted one; `HEAD` confirms nothing |

A token that does not verify is `404`, never a hint. The public page
(`/newsletter/unsubscribe/:token`, outside the signed-in shell) is told only
the address and the team's name: what the email's holder already knows.

Counting writes the fact where it is read: the event row (opens and clicks,
for totals, the first day and the link table), the recipient's own counters,
and the campaign's unique counts, in one transaction. Mail apps that fetch
pictures ahead of the reader count as opens; the report says so.

- **A person counts once.** The campaign's `openedCount`, `clickedCount` and
  unsubscribe counts move only the first time a recipient does the thing. A
  second pixel load within a minute of the last is the same look and writes
  nothing. A first click is also a first open: somebody who presses a link
  has the email open even when their mail app shows no pictures, so
  `opened` is never less than `clicked`.
- **Only a reader counts.** A `HEAD` is told where a link leads and is not a
  click; the pixel has no `HEAD` at all. A copy that never reached a mail
  server (`pending`, `failed`, `bounced`) counts nothing.
- **One lock order.** A recording transaction takes the recipient's row and
  then its campaign's. Anything else that writes both in one transaction —
  the sender settling a delivery — takes them in that order, or the two can
  wait on each other.
- **One-click is a form.** A mail app's own unsubscribe posts
  `List-Unsubscribe=One-Click` as `application/x-www-form-urlencoded` or
  `multipart/form-data` (RFC 8058); the unsubscribe route alone takes either,
  and leaves the list the email was sent to.

## Leaving, and coming back

`NewsletterSuppression` is the team's skip list, by address: `unsubscribed`
from one list (`scopeKey` the list's id) or from every newsletter (`all`), or
`bounced`. Unsubscribing takes effect in the request that asks for it. The
page offers *Subscribe again*, which removes the row; so does the record page
for somebody on the team.

Asking twice changes nothing but a reason given late, and widening from the
list to everything moves the person from one of the campaign's counts to the
other. Leaving everything declines marketing in the CRM, and *Subscribe again*
confirms it ([consent](#consent)); leaving one list changes neither. A campaign whose list has since been deleted has no "this list" left,
so leaving it stops every newsletter. *Subscribe again* is the person's own
undo: it lifts their stops for that list and for everything, and the
campaign no longer counts them as lost; a stop they asked for on another
list, and a bounce, stay. Somebody on the team lifting a row
(`DELETE …/newsletter/suppressions/:id`) changes the skip list only: what a
campaign recorded of its recipient stands.

## Follow-up

A campaign's follow-up agent is told what recipients did in batches, not once
per open: counting an open, a click or a first unsubscribe enqueues
`newsletter.follow-up` for the campaign ten minutes out, under
`newsletter-follow-up:<campaignId>:<ten-minute window>`, so everything in a
window is one job; nothing is enqueued when no agent follows up.
That job (`worker/src/control/newsletter/follow-up.ts`) fires the
internal event `newsletter.activity` ([internal events](internal-events.md))
for the campaign's effective agent alone, in one transaction under the
campaign's row lock.

- **Choosing the agent is the whole setup.** The write that names an agent —
  the team's default, a list's, a campaign's — calls
  `chooseNewsletterFollowUpAgent` (`@nessie/team-admin`) in its own
  transaction: the agent must be one the person may choose, and it then
  holds an enabled `newsletter.activity` trigger
  (`ensureNewsletterFollowUpTrigger`), installed by the person who chose it.
  An agent that cannot hold one is refused as `NEWSLETTER_AGENT_NOT_ALLOWED`. It is on the agent's
  Triggers page, which is where its standing instructions are written. An
  agent holds one such trigger; a team agent that is not archived may hold
  it, and nobody else. Choosing an agent whose trigger was paused, or stopped
  by its health, switches it back on: the choice in Newsletter is the switch.
  A trigger stays when its agent is no longer chosen anywhere; it is then
  never fired.
- **One room per team.** The event owns its channel
  (`ensureNewsletterFollowUpRoom`): an ordinary public channel among the
  team's shared rooms, `newsletter-follow-up`, made when the team's first
  agent is chosen and found afterwards through the triggers that use it, so
  renaming it changes nothing. Each campaign is a thread there, named after
  the campaign, where the team reads what the agent did and answers its
  approval cards. The campaign's report links to that thread
  (`followUpConversation`: the latest wake that ran, while the reader may
  open the room) and to nothing before the first wake. An email the agent
  writes in answer waits for a person's approval like any other. A room somebody archived stops the trigger with its
  health reason; choosing the agent again gives it a new one.
- **What a wake carries**: the campaign (name, subject, list), the window
  (`since` the cursor, `until` the newest activity read), how many people
  clicked, opened without clicking or leaving, and unsubscribed; the links
  clicked, most clicked first; and the people — who clicked and which links,
  who opened, who left with the scope and the reason — each with the CRM
  record they are. Every list is bounded (`NEWSLETTER_ACTIVITY_BOUNDS`), the
  link table keeps to a quarter of the inline limit, and the payload gives up
  openers, then leavers, then clickers until it fits
  (`buildNewsletterActivityPayload`); `more` counts whoever is not named, and
  `newsletter_recipients_read` lists them. The delivery stores the window and
  the counts, nobody's name or address.
- **The event is trusted.** Nothing in a wake was written outside the
  workspace: the campaign's words and links are the team's, a recipient's name
  and address are the team's CRM record as the sender read it, and an
  unsubscribe's scope and reason are enums. So the wake holds the agent's own
  tools, which following up needs.
- **The cursor is the dedupe.** `followUpCursorAt` moves to the newest
  activity read — never to the worker's clock — in the transaction that wrote
  the wake, so a second job finds nothing after it and fires nothing. It moves
  only when the agent was told: a run started, queued behind another, or its
  payload folded into a kickoff still waiting. With no agent, no live trigger
  or a wake limit reached it stays, and the next wake covers the same activity
  and whatever came after. The wake's own dedupe key is the campaign and the
  queue job, so a job handed out twice is one delivery.
- **Wake limits**: six an hour, which is the job's own pace, and 48 a day per
  campaign. A wake the limit refused is enqueued again by the job, an hour on,
  because a campaign that has gone quiet enqueues nothing more.
- **A job reads only settled activity.** A moment is stamped when its
  transaction starts and seen when it commits, so a job reads up to thirty
  seconds ago (`NEWSLETTER_FOLLOW_UP_SETTLE_MS`), longer than any tracking
  write takes to commit; otherwise the cursor could pass an open stamped
  earlier that committed later, and no wake would hold it. When newer activity
  is there the job enqueues one more look for when it has settled, because the
  job that activity enqueued may be this one.

## Agents

An agent prepares a campaign; a person sends it. Every button short of Send
is a function in `@nessie/team-admin` that its route and its builtin tool
both call ([personal-assistant tools](personal-assistant-tools.md)). The
nine tools (`packages/runtime/src/builtin-newsletter-tools.ts`, handlers in
`worker/src/run/pa-tools/newsletter-*.ts`):

| Tool | The route's function |
| --- | --- |
| `newsletter_campaign_list` | `listNewsletterCampaigns`, with `readNewsletterChoices`: the team's contact lists, the mailboxes the person may send from (`listNewsletterSenders`) and the agents they may choose (`listNewsletterAgents`), by id |
| `newsletter_campaign_read` | `readNewsletterCampaign`; the email in the designer's view (`newsletterDesignerView`), its `contentRevision` and the team's pictures (`listNewsletterPictures`) |
| `newsletter_campaign_create` | `createNewsletterCampaign`, blank, from a template or from another campaign's email |
| `newsletter_campaign_update` | `updateNewsletterCampaign`, the route's own `NewsletterCampaignUpdateSchema` |
| `newsletter_content_set` | `writeNewsletterContent`, over the revision read |
| `newsletter_report_read` | `readNewsletterReport` |
| `newsletter_recipients_read` | `listNewsletterRecipients`, the route's own `NewsletterRecipientQuerySchema` |
| `newsletter_template_list` / `_save` | `listNewsletterTemplates` / `saveNewsletterTemplate` (a campaign's email) |

There is no tool that sends, schedules, unschedules, sends a test, resends or
deletes. Working out who a campaign goes to reads the CRM as a signed-in
person, which a run is not, and an email to a whole list is the one press
here that cannot be taken back. An agent that has a draft ready says so and
links the campaign (`/comms/newsletter/campaigns/<id>`); the person opens it,
sees who it goes to, and presses Send.

- **As the person, in the run's team.** A tool acts for the person the run
  carries (`effectiveUserId`, or a person's own turn), inside the run's team
  (`resolveRunTeamId`), while they read Clients there — the route's
  `scopeFor`, asked of the same authority: UOA's live roles where the
  organisation is bound, the team's own membership where it is not
  (`resolveNewsletterPerson`). The lists, mailboxes and agents a write may
  name are the person's own, as the pickers offer them; another team's
  campaign, list, mailbox or template answers as a missing one. A create, an
  update and a template save leave the route's audit entry, as the person,
  with the agent named. A run with nobody behind it reaches nothing.
- **Their own category, `newsletter`.** A customer's wake holds every
  `clients` tool, and a stranger's message must never reach a team's
  campaigns or its recipients, so the tools are not Clients'. The writes are
  in the effect ledger (`EFFECTFUL_TOOL_CATEGORY_IDS`): a draft is something
  the team acts on. They are ordinary builtins — no grant, no approval —
  because each does exactly what the person could, and none sends.
- **The email in the designer's form.** `newsletter_content_set` takes what
  `email_set` takes — blocks without ids, a Text block's words as markup, a
  Section only in the email itself, Columns `equal`, `wideLeft`, `wideRight`
  or `thirds` with a `middle` — and its JSON schema is `email_set`'s own.
  The call is made with the designer's function on the email as it is stored
  (`runNewsletterDesignerCall`), its picture ids vetted against the team's
  folder as the builder lists it (`findNewsletterPictures`), and the result
  is written through the content route's write, which reduces its rich text
  and holds it to `baseRevision`. A refusal begins "Not written" and says
  why; a moved revision says which it is now, for the model to read again.
  Only a draft's email changes.
- **What a read brings into a run.** Every tool stamps the team on the run's
  disclosure sink before anything is read: the campaigns are the team's, and
  the people they went to are the team's CRM records as the sender read them.
  Campaigns are listed without their emails; a read shows the email as
  blocks, never the stored document or the send-time context; recipients
  come a page at a time, by address, filtered by fact as the route filters.
- **What a write may carry.** A campaign is the whole team's to read, and its
  list's once a person sends it, and it keeps no basis of its own. So a
  create, an update, an email and a template are written only from what the
  team or the organisation may read (`assertNewsletterWriteDestination`, the
  ticket writes' rule for their project, for the team): a run that read a
  project's documents, a private room or a person's own mail is refused. A
  shared agent that read a private conversation writes none of them either
  (`UNSCOPED_CONTENT_SINKS`, the private-conversation write gate); the
  Personal Assistant, writing as its person in their own conversation, may.
- **A follow-up wake reads its own campaign.** A `newsletter.activity` wake
  has nobody behind it, so it holds `newsletter_campaign_read`,
  `newsletter_report_read` and `newsletter_recipients_read` alone
  (`NEWSLETTER_FOLLOW_UP_TOOL_IDS`), each of the campaign its delivery names,
  in the run's team, while the run's agent is still that campaign's effective
  follow-up agent. `newsletter_recipients_read` is how it lists the people
  past the payload's bounds. A run is offered only the tools it can use
  (`newsletterRunAccess` in `resolveWithheldRunToolIds`); every call resolves
  who it acts for again.

### The newsletter designer

The designer beside the canvas is the Agent Designer's chat panel and loop
with seven tools that edit the email open in the browser
(`POST /api/comms/newsletter/designer/chat`, `NEWSLETTER_DESIGNER_TOOLS`):
`email_set`, `email_insert_block`, `email_update_block`,
`email_move_block`, `email_remove_block`, `email_set_style` and
`email_set_subject`. The person's Done saves what it made. It opens on its
own only at the widest breakpoint (`2xl`), where four columns have room;
narrower, a person opens it from the bar over the canvas, and while it is
open the Blocks and Style panels give it their room and come back as the
sheets the phone layout uses, so the email never shrinks to a thumbnail
beside it (`BuilderLayout.tsx`).

- **The request carries the email**: the conversation, the document as it is
  on the canvas, the subject and preview text, and the team's pictures by id
  and name. The route reads and writes no campaign. It answers a member of
  the selected Clients team, behind the Designer's budget gate, on the
  Designer's model (`resolveDesignerModel`), in at most eight turns.
- **The model writes a compact form**: a block's kind and its settings, and a
  Text block's words as markup — paragraphs, lists, a quotation, bold, italic
  and links (`newsletter-designer-markup.ts`). That one conversion produces
  only what `NEWSLETTER_RICH_TEXT` allows, and reads rich text back as the
  same markup, which is how the model is shown the email: JSON with every
  block's id. A sentence that begins with a date ("10. října…") is not a
  numbered list.
- **Every call is made on the server's copy first**
  (`runNewsletterDesignerCall`). Its tool result is whether the change could
  be made; a refusal begins "Not changed" and says why — a block id that is
  not there lists the ones that are, a picture nobody listed, a font that is
  not a Google Fonts family, a band or Columns block where it cannot go — so
  the model corrects itself in the same turn. A new block's id is the
  server's, told to the model in the result.
- **The browser makes the checked change** (`tool_call.done` carries the
  operation; `applyNewsletterDesignerOperation`) on the email as it is on the
  canvas then, with the function the server used and through the canvas's own
  `applyDocument`, so it can be undone there and an edit the person made
  meanwhile stays. A change the canvas can no longer take is sent with the
  next message (`notApplied`) for the model to correct.
- **One loop, two designers.** `api/src/services/chat-tool-loop.ts` is the
  stream reader and the bounded rounds both the Agent Designer's sidebar and
  this route run on, and `admin/src/facades/designer/chat-stream.ts` the
  transport both hooks share (`useDesignerChat`,
  `useNewsletterDesignerChat`). Neither has a copy of its own.

## Signup forms

Clients › Newsletter › Signup forms lets people put themselves on one of the
team's contact lists: a snippet the team pastes into its own site, a hosted
page it links to from anywhere, or a form a coding assistant wires by hand
from the brief. Whoever fills one in gets one confirmation email and joins the
list only after pressing the link in it — double opt-in, always, because the
confirmation is what makes an address the person's own. The contract is
`packages/schemas/src/newsletter-signup.ts`; the tables are
`NewsletterSignupForm` and `NewsletterSignup`; the functions are
`packages/team-admin/src/newsletter-signup-*.ts`.

- **Form**: the team's, for one list, sent from one team mailbox, in one
  language. **Signup**: one row per address per form (`@@unique([formId,
  email])`), `pending` → `confirmed` → `added`, or `blocked` with a
  `blockedCode`, or `expired`. It holds what was typed (`values`) only until
  the record is written; from then on it names the record by reference.
- **Fixed words**: `NEWSLETTER_SIGNUP_WORDS`, per `UiLanguage`. The words
  around a form — the required marker, every answer a submit gets, the
  confirmation email, the hosted pages — are shown to the world by code with
  no session and no admin catalogue, so they live in one table the
  renderer, the embed script, the public routes and the worker all read. A
  new form takes its title, its button and its email field's label from the
  table in its language; the team may change all three.

### A form

- **Every member of the team writes every form of it**, as with campaigns; a
  form of another team answers `NEWSLETTER_FORM_NOT_FOUND`. A team keeps at
  most fifty (`NEWSLETTER_FORM_LIMIT`).
- **A field is a promise to write a CRM property**, so a form asks only for
  what the CRM lets the person saving it write. `GET …/forms/properties` is
  the import's own reading of the CRM (`properties()`, through the import's
  gate, `requireCustomerImportAuthority`), narrowed to the writable `text`,
  `personal_name`, `email`, `phone` and `enum` properties, a choice's options
  cut to fifty. A save of `fields` is held to the same reading
  (`checkNewsletterSignupFields`): the property exists, is writable and is
  asked for in its own kind (`newsletterSignupFieldKindFor`); the email field
  is the CRM's email identity, which duplicates are found by; a choice offers
  only the property's own options; and no property is asked twice except a
  person's name, whose given and family name are joined in field order.
  Anything else is `NEWSLETTER_FORM_FIELD_INVALID` with the tags at fault.
- **A new form sends from whoever the team's last campaign was from**, when
  the person creating it may send from that mailbox (`newsletterLastFrom`); a
  mailbox is chosen through `requireNewsletterSender`, and a list must be the
  team's (`NEWSLETTER_LIST_NOT_FOUND`).
- **`blocked` says why a form takes nobody**: `noList` when its list was
  deleted, `noSender` when it has no mailbox of the team's that is switched
  on. A mailbox that needs reconnecting still counts — the email waits for it,
  as a newsletter does, rather than the form turning people away. While
  `blocked` is set the public routes answer `words.errors.notAccepting` and
  the public form says `accepting: false`.

### A submit

The script posts the form to `post-json`, a site's plain `<form>` posts to
`post`, and a site that called Mailchimp with `post-json?c=?` gets JSONP from
the same address. Every answer is `200` and `NewsletterSubscribeResultSchema`
(`{ result, msg, field }`) in the form's language, with `field` naming the
input at fault; only a form that is not there answers `404`, and only on the
form read. A submit meets, in order:

1. the form exists and is not `blocked` (`words.errors.notAccepting`);
2. the honeypot (`newsletterSignupHoneypotName`) is empty — a filled one is
   answered as a success and nothing is kept;
3. the limits below (`words.errors.tooMany`), then the proof of work and the
   team's managed challenge ([keeping the forms clean](#keeping-the-forms-clean),
   `words.errors.challenge`);
4. `EMAIL` is one bare address a mail server takes (`normalizeOutboundAddress`;
   `words.errors.email`, `field: 'EMAIL'`);
5. every required field has a value, none is longer than
   `fieldValueCharacters`, and a choice is one of its options
   (`words.errors.required` with the field); tags the form does not have are
   not read;
6. an address the team's mail bounced from for good is refused as
   `words.errors.email`; one that unsubscribed may sign up again.

Then the address's one row (`recordNewsletterSignup`): none — a `pending`
row, its confirmation email and a consent write; `pending` — the new values
and another email, at most one per address per five minutes; `expired` — a
new signup on the same row, with its own days to confirm; `confirmed`,
`added` or `blocked` — `words.alreadySubscribed`, and nothing changes.
`source` is `hosted` when the request's `Origin` (or `Referer`) is the
admin's, else `embed`; `pageOrigin` is that page's host.

A plain post is answered `303`: to the admin's `sentPage?email=` (with
`&already=1` for somebody already in), or to `page?error=<key>&field=<tag>`,
where `<key>` names the entry of `words.errors` the page shows. A JSONP
callback is a name (`[A-Za-z_$][\w$]{0,63}`), never code, and the answer is
`application/javascript`.

### Confirming

The confirmation email links `…/subscribe/confirm/:token`, a `signup` token
of `newsletter-tokens.ts`. Pressing it makes a `pending` row `confirmed`,
lifts the person's own stops on the form's list and on every newsletter — it
is their *Subscribe again* — and queues their consent; a bounce stays. It
lands on the form's own `redirectUrl`, else the admin's `confirmedPage`. A
link pressed again lands in the same place and changes nothing; an expired
signup's lands on `invalidPage`; a token that names nobody is `404`
(`NEWSLETTER_SIGNUP_LINK_INVALID`). A link checker's `HEAD` is told where the
link leads and confirms nobody.

### Consent

Whether a person may be sent marketing is a fact of the person, kept in the
CRM with three values: `not_confirmed` (never confirmed — imported people,
and a signup whose link is not pressed yet), `confirmed` (they pressed the
link, or a colleague recorded consent they hold), `declined` (they left every
newsletter, or asked not to be written to). DeepCRM keeps it in three system
attributes of the person (`NEWSLETTER_CONSENT_DEEPCRM_ATTRIBUTES`), and
`declined` is also its own do-not-contact entry, so every product that asks
DeepCRM hears it; HubSpot keeps it in three contact properties Nessie defines
the first time it writes one (`NEWSLETTER_CONSENT_HUBSPOT_PROPERTIES`).

- **It moves on the person's own act, at once.** Signing up, pressing the
  link, unsubscribing from everything and subscribing again each queue one
  `newsletter.consent-write` job (`enqueueNewsletterConsentWrite`) in the
  transaction that made the act durable here, named by the team, a hash of
  the address and the moment. The worker writes it, and for a signup the
  record and its place on the list, through DeepCRM's subject-attested call —
  Nessie's app key and a context saying `actor: "subject"` for the one tool,
  with no person and no delegation (`subjectToolCallHeaders`,
  `createDeepCrmSubjectToolCall`) — or HubSpot's sync token. Nothing waits for
  a colleague to open a page.

  | The act | The job |
  | --- | --- |
  | A submit that makes a `pending` row (or starts an expired one again) | `not_confirmed`, `signup_form`, with the signup and the form |
  | Pressing the confirmation link | `confirmed`, `signup_form`, with the signup and the form |
  | Unsubscribing from every newsletter (`scope: 'all'`) | `declined`, `unsubscribe` |
  | *Subscribe again* on the unsubscribe page | `confirmed`, `resubscribe` |

  Leaving one list and resending a pending person's email queue nothing.
- **A colleague reads and sets it as themselves.** The record page's
  `GET …/records/:recordId` carries `consent`, read from the record as the
  person looking, never from a cache (`null` when the CRM could not say). `PUT
  …/records/:recordId/consent` (`NewsletterConsentUpdateSchema`) records it in
  the CRM as them, as `manual` — DeepCRM's `crm_consent_set` under their
  delegation, or HubSpot's properties — and `confirmed` needs where the
  consent came from. The audit names the state, never the reason's words.
- **The audience leaves out `declined`**, read from the record as the sender
  reads it, and counts them in `skipped.declined`. `not_confirmed` people
  still receive, as imported lists always have: the state is evidence, not a
  gate.

### Limits

Through the API's limiter (`services/rate-limit.ts`), on its fixed windows,
failing open, handler-applied so a refusal is the form's own words rather
than a `429`:

| Bucket | Key | Default |
| --- | --- | --- |
| `newsletterSubscribeIp` | the place a submit with a solved challenge comes from | 20 a minute |
| `newsletterSubscribePlainIp` | the place a plain submit comes from | 5 a minute |
| `newsletterSubscribeForm` | the form | 600 an hour |
| `newsletterSignupAddress` | the address, when an email would go | 1 in five minutes |
| `newsletterSignupAddressDay` | the address, when an email would go | 5 a day |
| `newsletterChallengeIp` | the place a challenge is asked from (a `429`, not words) | 60 a minute |

A place over its limit does not spend the form's. The public routes still
count against the `publicRouteIp` floor every public route has.

### Any site may read and post

The form read, the challenge and `post-json` (with its preflight) answer
`Access-Control-Allow-Origin: *`, without credentials, allowing the one
`content-type` header the script sends. They say so in their own route
`config.cors`, which the API's single `@fastify/cors` registration
(`createApiCorsOptions`) reads over its allow-list; every other route answers
that allow-list exactly as before. The answers carry nothing of anybody's
session.

### Keeping the forms clean

Every public form is protected by layers that run on Nessie's own servers and
send nothing to anybody; a team that wants a managed challenge as well brings
its own Turnstile or hCaptcha keys. A challenge proves work, not a person, so
passing one never lifts a limit, and every refusal is the one generic
`words.errors.challenge` or `words.errors.tooMany`: a bot learns nothing from
`msg`. The rules, in the order a submit meets them:

| Layer | Rule |
| --- | --- |
| Honeypot | `b_<id>` not empty → answered as a success, nothing kept |
| Limits | per place 20 a minute with a solved challenge, 5 without (`newsletterSubscribeIp`, `newsletterSubscribePlainIp`); per form 600 an hour |
| Proof of work | `GET /api/newsletter/forms/:id/challenge` answers an ALTCHA challenge (`altcha-lib`, `PBKDF2/SHA-256`, cost 5000, counter 5000–10000, ten minutes, signed with keys derived from `NESSIE_AUTH_SECRET`, naming the form and the moment it was issued). The script posts the solution as `altcha`; the routes verify it, refuse one that is forged, expired, for another form or handed in under three seconds after issue, and spend it once in `public_form_challenges` (by its signature; the sweep forgets expired rows, `sweepPublicFormChallenges`) |
| Plain post | a post with no `altcha` is the no-script path: allowed under the tighter limit, and refused by a form that asks for a managed challenge |
| Managed challenge | a form with `challenge` on and a team provider: the token in `cf-turnstile-response` or `h-captcha-response` is checked at the provider's siteverify through `safeFetch`, five seconds, no answer is a refusal; `success` is required, and for Turnstile the answer's `hostname` must be the posting page's host |
| Confirmation emails | per address one in five minutes and five a day (`newsletterSignupAddress`, `newsletterSignupAddressDay`), counted only when an email would go |
| Flags | never a refusal; the Signups tab shows them: `disposable` (the registrable domain is on `disposable-email-domains-js`), `fast` (solved within three to five seconds), `repeated` (the address came to one of the team's forms in the last day) |

A team's provider, site key and secret are Newsletter › Settings
(`NewsletterSettingsSchema.challenge`). The secret is sealed in the secret
store the moment it is written and only its reference is kept
(`challengeSecretRef`); settings answer `secretSet`, never the secret. A new
site key keeps the secret, another provider drops it, and removing the
provider drops both and turns the challenge off on every form of the team. A
form may ask for the challenge only while the team holds a provider's key and
secret (`NEWSLETTER_CHALLENGE_NOT_CONFIGURED`); the public form says which
widget to draw (`challenge: { provider, siteKey }`).

### Where a form is live

A form is installed when its snippet runs on a real page: the script asks for
its challenge as the page loads, and a post counts too. The challenge and post
routes take the page's origin from `Origin`, else the `Referer`'s origin, and
note it on the form (`installation`: first and last seen, up to twenty origins
in the order first seen) in one conditional statement, at most once an hour
for an origin already known (`recordNewsletterSignupFormSeen`). Outside a
browser an `Origin` can be forged, so a later caller only adds to the list and
never renames the channel, which is named after the first; once twenty are
held, new origins are dropped. The challenge route answers a place at most 60
times a minute (`newsletterChallengeIp`), since it writes. Nessie's own hosted page and
the admin's preview never count, nor does a page with an opaque origin; in
production neither does a developer's `localhost`. Recording is a by-product
of answering the page: its failure never fails the request. An installed form
is listed under Clients › Channels only when the team turns `channel` on — a
signup does not ask to be contacted — and is recorded either way.

A new form created with no list (`listId: null`) gets a contact list of its
own, named after the form (with " (2)", " (3)"… when the team has that name),
in the same transaction, so the form is that list's one source; it counts
against the team's 200 lists like any other.

### Routes

Signed in, under `/api/comms/newsletter`, through the newsletter route
context: `GET` and `POST /forms`; `GET /forms/properties`; `GET`, `PATCH`
and `DELETE /forms/:id`; `GET /forms/:id/signups` (newest first, by state,
`q` over the address and the typed name, paged by when they signed up);
`POST /forms/:id/signups/:signupId/resend` (a pending person's email again,
`NEWSLETTER_SIGNUP_NOT_PENDING` otherwise); `DELETE
/forms/:id/signups/:signupId` (the row goes; the CRM is not touched); `GET
/records/:recordId` and `PUT /records/:recordId/consent`. Forms are audited
when created, changed and deleted, a signup when a colleague takes it out,
and consent when a colleague sets it — by field name and state, never by
what anybody typed.

## Who may do what

The selected team is the boundary ([team model](team-model.md)): every read
and write resolves the caller's Clients team (`resolveCommsConversationScope`)
and a campaign of another team answers `NEWSLETTER_CAMPAIGN_NOT_FOUND`. Any
member of the team may write, schedule and send to the team's lists, through
a mailbox they may send from. Refusals carry a `NEWSLETTER_*` code
(`NEWSLETTER_ERROR_CODES`) the admin maps to its own sentence.

Routes, all under `/api/comms/newsletter` (`routes/comms/newsletter*.ts`),
each the `@nessie/team-admin` function of the same job: `GET` and `POST
/campaigns`; `GET`, `PATCH` and `DELETE /campaigns/:id`; `PUT …/content`;
`POST …/duplicate`, `…/audience`, `…/send`, `…/schedule`, `…/unschedule`,
`…/test` and `…/resend`; `GET …/report` and `…/recipients`; `GET` and `POST
/templates`, `DELETE /templates/:id`; `GET` and `PUT /settings`, `PUT
/settings/list-agents/:listId`; `GET /senders` and `/agents`; `GET
/records/:recordId`; `DELETE /suppressions/:id`. A change comes from a
permitted browser origin with a JSON body, a delete with `{ "delete": true }`;
a created campaign or template answers `201` and a delete `204`. A person who
has selected no team they belong to is answered empty lists and `404` for
anything else.

An agent may be put in charge of following up — on a campaign, a list or by
default — when the Clients channel picker would offer it to the person
choosing (`listCommsEndpointAgentCandidates`): an ordinary shared agent of
the team that the whole team sees and that person can see working. Anything
else is `NEWSLETTER_AGENT_NOT_ALLOWED`; a choice already made is not asked
again of the next person who edits beside it.

The report's recipients are filtered by fact, not by the outcome shown on
the row, so each filter's rows add up to the campaign's own count of it:
somebody who opened and then left is under both. They are paged by address,
which is unique on a send and never changes.

## The admin

The screens are `admin/src/components/features/comms/newsletter/`; why each
element is there is in
[the campaigns UI plan](../done/2026-10-13-newsletter-campaigns-ui.md).

- **Everything is read and written through one facade**
  (`admin/src/facades/comms-newsletter/hooks.ts`), under one query-key root,
  so a send, a schedule or a settings change refreshes the lists, the open
  campaign and its report together. The browser keeps nothing but what is
  being typed. A page waits for its reads and says so; it never shows
  "nothing here" before it knows.
- **A campaign starts from a layout, a design, a template or a past campaign**
  (`StartingPoints`, one choice across four tabs). Layouts
  (`email/layouts.ts`) are arrangements with nothing of the team's in them
  yet — one column, 1:2, 1:2:1, 1:3, 1:3:1, a picture beside its text, and
  banded versions — drawn as their shape (`EmailWireframe`), every picture an
  empty frame for the builder's warnings to point at. Designs (`presets.ts`)
  are finished emails to reword, drawn as themselves (`EmailThumbnail`, laid
  out at a desktop's width). Both are written in the reader's language and
  sent as the new campaign's content; Blank is the first layout. A draft
  whose email was never begun asks again when *Write the email* is pressed
  (`StartEmailDialog`, the same tabs through `useStartingPoint`), writes the
  choice as the campaign's email and opens the builder on it.
- **The draft page is a checklist.** The four steps a campaign cannot go
  without — recipients, sender, subject, email — carry a tick once done
  (`newsletterMissingSteps`); who follows up is a choice and has none.
- **A draft saves as it changes**: a choice when it is made, a text field
  when it is left or after a short rest, never on every key. A refusal is
  said beside the control that caused it, in the admin's own sentence for
  the `NEWSLETTER_*` code ([localization](localization.md)).
- **Send and Schedule ask only after the audience is known.** Their dialog
  starts the audience over (`restart`), repeats the request until `ready`
  while showing how far the list has been read, and then states the exact
  count and one line per reason people are left out. Nobody to send to
  cannot be confirmed. A send or schedule refused with
  `NEWSLETTER_AUDIENCE_NOT_READY` (the list moved since it was read, or
  somebody else read it) takes the dialog back to the reading step and says
  why, rather than stopping. A CRM that could not be read (`CRM_*`) is named
  as such, with Try again, and counts nobody as left out. The language the
  admin is showing the sender goes with the send, the schedule and the test.
- **A test needs everything but a list**, since it goes to the person
  asking; *Send a test to my inbox* is offered before a list is chosen. A
  send, schedule or test refused with `NEWSLETTER_PICTURE_UNAVAILABLE` says
  that a picture left the folder and that the builder shows which.
- **An empty postal address is a note, not a step**: the setup page says the
  footer will go without one and links to Settings.
- **A resend is made, then sent.** The dialog's two counts are the report's
  `resendAudience`; Continue makes the campaign, whose own audience is then
  worked out like any other's before it is sent. Left there, it is an
  ordinary draft in the list.
- **Numbers.** Every rate is a share of delivered emails
  (`newsletterDelivered`); a campaign that is still going out shows how far
  it has got and no rates. The recipients strip counts the whole send from
  the campaign's `counts`; the rows, their total, the filter and the search
  are the route's. A filter is a fact, not the row's one outcome — somebody
  who opened and then left is under Opened and under Unsubscribed both — so
  the strip and the totals agree. Rows come by email address, and more load
  forward only.
- **Where it shows on other pages.** A person's record
  (`/comms/customers/…`) has a Newsletters section when newsletters skip an
  address of theirs or a campaign reached them, with the action that undoes
  a stop. A contact list's header has *Send a newsletter to this list*,
  which opens New campaign with that list chosen
  (`/comms/newsletter?new=1&list=<id>`, consumed once).
- **The public page reads back what it wrote**: after it unsubscribes or
  resubscribes, it reads the address's standing again and shows that.

## Signup forms: the confirmation email and the embed script

The rest of the signup forms — the form, its fields and the public routes —
are the plan's (`docs/plans/2026-10-16-newsletter-signup-forms.md`) until their
chapter lands here. This is the part no request waits for, and the script.

- **One confirmation email per ask.** Every submit that makes or revives a
  pending signup, and every Resend, raises `confirmationCount` and queues
  `newsletter.signup-confirmation` with that count
  (`NewsletterSignupConfirmationJobSchema`). The job
  (`worker/src/control/newsletter/signup-confirmation.ts`) sends nothing for a
  signup that is no longer `pending`, or whose count is above the job's: that
  job is a resend's older twin, and the resend's own job answers it.
- **It is one transactional email.** `renderNewsletterSignupConfirmationEmail`
  (`@nessie/schemas`) draws it from `NEWSLETTER_SIGNUP_WORDS[form.language].email`
  — the team's name, the lead, one button, the "not you" line, then the
  "because" line with the team's postal address under it, as a newsletter's
  footer carries it — with a plain-text twin. The button is the signup's
  confirm link on the API origin (`issueNewsletterSignupToken`, the `signup`
  token kind). No open pixel, no counted link, no `List-Unsubscribe`.
- **Through the form's mailbox, read as a campaign's is.** `resolveNewsletterSender`
  reads the form's `senderConnectionId`: the team's own, active mailbox, or
  nothing. The From name is the team's.
- **Claimed, sent, stamped.** The row is claimed by a conditional update of
  `claimed_at` before the message is handed over, so two workers never send it
  at once; a job that finds another worker's live claim waits it out in the
  queue, and a claim past five minutes was left by a worker that is gone and is
  taken over. An accepted message sets `confirmation_sent_at` (and
  `updated_at`) and lets the claim go. A job that finds an email accepted since
  it fell due (`QueueJob.enqueuedAt`) sends nothing, so a lost acknowledgement
  does not send it twice.
- **What the mail server's answer does.** A "not now" (`classifySmtpRefusal`'s
  `notNow`, or any `4yz`), a connection that fails, and a mailbox that needs a
  person — none chosen, gone, not active, its password refused (which marks it
  for reconnecting) — are tried again by the queue (`QueueRetryAfterError`)
  after one minute, doubling, never more than six hours apart, for one day;
  then the signup is left pending and unclaimed, and the failure is logged. A
  `5yz` to `RCPT` is the address refused for good: nothing is tried again.
- **The sweep forgets who never confirmed.** The newsletter sweep's pass
  (`signup-sweep.ts`) turns a `pending` signup nobody has written to for
  `confirmationDays` into `expired`, and deletes an `expired` one nobody has
  written to for ninety days. The clock is `updated_at` — made, submitted again,
  resent, or its email sent — and the sweep's own writes leave it as it was.
  Each statement takes a bounded batch `FOR UPDATE SKIP LOCKED`.
- **Consent is written on the person's own act** (`newsletter.consent-write`,
  `worker/src/control/newsletter/consent-write.ts`). The team's CRM authority
  decides where; a team with none writes nothing. DeepCRM takes one
  subject-attested `crm_consent_set` (state, source, `at`, an idempotency key
  per act, and for a signup `create.data` from the form's own fields: a name
  asked twice joined as one `personal_name`, the email attribute from `EMAIL`);
  HubSpot is written with the authority's own connection — the contact found by
  address or made for a signup, `nessie_marketing_consent`, `…_at` and
  `…_source` made on first use, and a later act already recorded left standing.
  A signup job acts only on the row in the state it expects: `not_confirmed`
  records the record on a `pending` row, `confirmed` adds it to the form's list
  through `addContactListMembers` (`@nessie/team-admin`, the one membership
  writer) and marks the row `added` with nothing typed kept. A refusal blocks
  the row as `approvalRequired`, `denied`, `invalid` or `duplicate`, a gone list
  as `noList`, and a CRM that does not answer is asked again on the
  confirmation email's schedule for a day, then `unavailable`.
- **The embed script** is one dependency-free ES5 file,
  `api/src/newsletter-embed/embed.js`, served at `GET /api/newsletter/embed.js`
  (public, `application/javascript`, `cache-control: public, max-age=3600`,
  `nosniff`). The API's build writes it minified into `dist`
  (`api/scripts/copy-static.mjs`, esbuild, ES5 in and out), which is what sites
  download and what the 8 KB budget holds; the dev server serves the source.
  The route reads it once at start. It takes up the configs queued on
  `window.nessieSignup` and replaces `push`, so the snippet's two scripts may
  run in either order, and a second copy of it does nothing. It listens for
  the submit of any `form[data-nessie-form]` whose config it holds, scopes every
  lookup to that form, checks required fields and the email's shape with the
  config's words (`input.nessie_inline_error` and a `div.nessie_inline_error`
  after it, the first focused), and posts every field of the form — a managed
  challenge's own response field included — urlencoded with `fetch` to its
  action with `/post?` made `/post-json?`, `credentials: 'omit'`. Success shows
  `msg` in `#nessie-success-response` and resets the form; an error shows it in
  `#nessie-error-response` and marks the field it names; no answer shows
  `words.failed`. The button is disabled while a post is in flight. Without
  `fetch` the browser's own post goes ahead.
- **The proof of work.** When its config arrives, each form fetches its
  challenge (`NEWSLETTER_SIGNUP_PUBLIC_PATHS.challenge`, `credentials: 'omit'`,
  with the page's own `Origin`), which is how the API learns where the form is
  installed before anybody signs up; nothing waits on it and nothing is
  computed. The first focus of a field solves it — ALTCHA v2 as `altcha-lib`
  issues it: the counter whose `KDF(nonce ‖ uint32be(counter), salt, cost)`
  starts with `keyPrefix`, with WebCrypto `PBKDF2` or iterated `digest` — in up
  to four Workers built from the script's own source, or on the page when the
  page allows none. A challenge fetched on load that failed or expires within
  the minute is fetched again. The submit waits up to thirty seconds for the
  solution and posts it as `altcha` (`{ challenge, solution }` as JSON in
  base64); with none it posts without, under the server's no-script limits. A
  challenge is good for one post: after any answer but success the next one is
  fetched and solved at once.

## Verification

- `pnpm exec turbo run test:newsletter-overlap --filter=@nessie/worker --concurrency=1`
  with an exclusive migrated `DATABASE_URL`, `TZ=UTC` and the hosted test
  encryption ring: one real PostgreSQL two-worker claim/send case, normal
  `^build`, uncached. `SKIP LOCKED` takes row locks as scans advance, so concurrent
  batches may split 30 rows as 14/16 or 10/20. The test observes each worker's
  actual returned claim IDs and checks positive batches bounded by 20, disjoint
  and exhaustive ownership, and exactly one matching send per owned ID. It does
  not require a particular split. Both sessions wait until both claims finish;
  no sleep or retry selects a favorable schedule. Failed fixtures retain their
  IDs and rows; only successful scoped cleanup deletes them, and Prisma always
  disconnects. The full newsletter gate remains the broader subsystem check.
- `pnpm exec turbo run test:newsletter` with `DATABASE_URL` and `TZ=UTC`
  exported: the schemas, agent-mail, team-admin, API and worker suites. The
  worker's (`worker/test/db/newsletter-*.test.ts`) cover the follow-up job and
  the trigger a choice installs, and send through a mail server that is a
  function, and once over real SMTP framing to a local socket; they drive the
  sweeps, which look at every campaign in the database, so they need a
  database of their own.
- Signup forms and consent: `api/test/newsletter-signup-*-db.test.ts` and
  `newsletter-consent-db.test.ts` (forms, the public routes, the layers that
  keep forms clean, where a form is live, the signups page, consent) and the
  team-admin `newsletter-signup-fields.test.ts`, in the same gate.
- Signup forms' confirmation email and embed script: `packages/schemas`
  `newsletter-signup-email.test.ts` (every language, escaping),
  `worker/test/db/newsletter-signup-confirmation.test.ts` (sent once, a lost
  acknowledgement, a resend's count, every retry and refusal, two workers, the
  sweep), `newsletter-consent-write.test.ts` (DeepCRM through to `added`, an
  unsubscribe, every refusal, the retry, HubSpot, a team without a CRM), and
  the API's `newsletter-embed-*.test.ts` — the served (minified) script in
  `jsdom` on a page with the snippet, solving real `altcha-lib` challenges that
  `verifySolution` then accepts, Workers included, and the route's headers —
  which also run alone, with no database, as
  `pnpm exec turbo run test:newsletter-embed --filter=@nessie/api`.
  `api/test/support/altcha-solution.ts` solves a challenge as the script does,
  for route tests that post like it.
- The agent tools: `packages/runtime` `builtin-newsletter-tools.test.ts` (the
  nine, their category, the designer's form, and no tool that sends) and
  `worker/test/db/newsletter-tools.test.ts` (a draft prepared as a person,
  every refusal at the team's edge and the person's rights, a sent campaign
  left as it went, a follow-up wake paging past its payload and reaching
  nothing else), both in the same `test:newsletter` gate.
- The designer: `packages/schemas` `newsletter-designer*.test.ts` (the
  markup, each tool call and every refusal), `api/test/newsletter-designer.test.ts`
  (the route and the loop with a scripted model, requests in several
  languages and misspelled) and the admin's `test/newsletter-designer-chat*.test.ts`.
- `pnpm --filter @nessie/admin test:e2e:newsletter`: every screen at desktop
  and phone width over a mocked API, and the click-through journeys. The
  mocked API reads each request with the contract's schemas and fails the
  suite on one the real API would refuse; the record page and the contact
  list's door run on the routed admin.
