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
  confirmed. Whoever declined marketing is skipped on any list; on a list
  that requires consent — a [contact form's](contact-forms.md#a-list-that-requires-consent) —
  so is everybody whose consent is not `confirmed` (`notConfirmed`). No worker reads the CRM: DeepCRM answers a person, and a queue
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
  `@puckeditor/core` `Data` shape: a `root` whose props are the style (fonts,
  colours, button corners) and a `content` list of `{ type, props }` blocks of
  the 31 kinds in `NEWSLETTER_BLOCK_TYPES`: eight parts (Logo, Heading, Text,
  Picture, Button, Social, Divider, Spacer), three that hold others and twenty
  finished elements (`newsletter-email-elements.ts`, Hero to Products). Every
  setting added since the first nine kinds is optional, so a stored email
  stays valid. The canvas edits it, the API stores it, the sender renders it.
- **Where a block may go is one rule.** A Section is a band of colour across
  the card, or a box inside its margins (the builder calls it a Band); it sits
  in the email itself and holds blocks, Cards and Columns. Columns hold single
  blocks and Cards in up to four places; a Card holds single blocks on a
  colour or outline of its own. `newsletterSlotHolds` is that rule for the
  stored email, the designer's tools and the canvas's drop zones alike, and
  the tree edits are `newsletter-email-edit.ts`. Columns falling to fewer keep
  the dropped place's blocks, after the place before it.
- **What reads where is decided once.** Text, links, a button's label and the
  footer take the colour with the better contrast on the surface they sit on
  (`newsletter-email-look.ts`), so a dark band needs no second setting, and
  `auditNewsletterContrast` names any pair that still falls short: a design
  must pass it, and the designer is told what a change made hard to read.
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
The admin canvas does not fetch that external stylesheet: its CSP permits
local font sources only. It retains the selected family's CSS stack and uses
an installed matching font or the existing category fallback, as production
already did when CSP blocked the request. Outbound email keeps the catalogue's
Google stylesheet for mail clients that support it; its renderer and stored
font choice are unchanged.
The generator only adds: a stored email names its font and is refused when
the font is not in the catalogue, so a family Google stops serving stays,
listed after the ones it serves.

### Pictures

Pictures are files in one Documents folder the team names
(`NewsletterSettings.picturesSpaceId` / `picturesFolderPageId`); a block holds
the file's page id (`pictureId`), or names one of Nessie's stock pictures
(`stockId`, a public file of the admin addressed from `assetOrigin`, never
copied). The builder lists and uploads through the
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

### Designs

Nessie's ready-made emails live in `@nessie/newsletter-designs`
(`packages/newsletter-designs/src/catalogue/`, one module a design, loaded
lazily through `NEWSLETTER_DESIGN_LOADERS`), so the admin's design store, the
API and the worker read the same designs. `designEmail` makes a design's email
for one choice — colour scheme, font pair, whose pictures (a trade's stock
pictures, the team's own, or each design's own mix) — with the team's brand
(`NewsletterSettings.brand`: trade, social pages, own pictures by place); the
store, `nessie_newsletter_design_use`, `newsletter_design_use` and the
designer's `email_use_design` all call it, and `designMetaPatch` gives the
design's subject and preview text to a campaign that has none. A search
(`newsletterDesignMatches`) finds a design by the words of its name or summary
in any language, accents and a typing slip aside. A picture a design names is
a stock picture (`newsletter-stock.ts`: twelve trades, sixteen places, `stockId`
`<trade>/<place>`) unless the team's own fills its place.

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
- **Send permission keeps its original source.** Admission appends a
  `NewsletterSendAuthorityEpoch` containing the actual person's captured
  authority reference, selected organisation/team, content revision and mailbox.
  The campaign points to its current epoch; replacing that pointer never rewrites
  an earlier source or the original 654 `sendActorContext`. UOA teams use the
  application's live opaque admission, not copied local membership. Workers
  prepare the same original source before locks and consume it under the
  recipient/campaign transaction before every SMTP handoff.
- **A permission pause has an explicit way forward.** Campaign report → the
  existing sending progress → **Resume** → its confirmation dialog. The person
  confirms the unchanged email, mailbox and remaining recipient count. Bounded
  requests re-read each pending CRM reference as that same current person,
  including its exact stored delivery address. A review pins the remaining set,
  CRM configuration, content revision, mailbox, previous epoch and captured
  person. Publication consumes current access and checks those pins under locks,
  appends the new source and queues its first batch atomically. The first
  canonical admission deadline bounds the whole review and cannot be extended
  by later requests; expiration restarts the checks in the same dialog. A different login
  never adopts or revives an old send automatically. Sent, bounced, failed and
  unknown deliveries are excluded; in-flight claims must finish or recover through
  their existing stale-claim handling first.
- **Installed campaign readers remain compatible.** The strict campaign response
  and existing `pauseReason` values stay unchanged. The selected-team
  `GET …/campaigns/:id/send-authorization` read tells the updated progress view
  whether permission is active, needs explicit confirmation, or cannot currently
  be checked. `POST …/campaigns/:id/resume` advances the same confirmation review
  in bounded slices. Permission withdrawal is separate from a mailbox/provider
  outage and does not queue an automatic permission replacement.
- **Attempts cannot cross a replacement.** Each claim appends a
  `NewsletterSendAttempt` pinned to its immutable source epoch and recipient.
  New Message-IDs name that attempt; historical Message-IDs remain valid for
  their exact stored delivery. Jobs, claims, SMTP stamps and campaign completion
  name the epoch. New epochs pin a digest of the confirmed mailbox address,
  ownership revision and non-secret SMTP configuration, checked again before
  SMTP authentication and each message handoff. A late result may settle only its own attempt and recipient;
  it cannot clear a successor's pause or change its authority. Migration 657 copies
  historical 654 sources verbatim only when present. Missing sources are held;
  neither migration nor a later session invents permission. Migration 663 holds
  historical bound epochs without a sender pin for explicit repair and makes
  review deadlines/source pins immutable.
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
confirms it ([consent](newsletter-signup-forms.md#consent)); leaving one list changes neither. A campaign whose list has since been deleted has no "this list" left,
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

Campaign lists preserve the requested status, including drafts, and do not imply
further reads or writes; see [communication list scope](agent-communication-scope.md).

A builtin agent run prepares a campaign for a person to send. The
[Personal Assistant](personal-assistant-tools.md) calls the same
`@nessie/team-admin` functions as the browser routes for these nineteen tools (`packages/runtime/src/builtin-newsletter-tools.ts`, `builtin-newsletter-design-tools.ts` and `builtin-newsletter-draft-tools.ts`, handlers in
`worker/src/run/pa-tools/newsletter-*.ts`); every click in Newsletter against its doors is the
[parity table](newsletter-agent-parity.md):

| Tool | The route's function |
| --- | --- |
| `newsletter_campaign_list` | `listNewsletterCampaigns` in the Newsletter home's order (when sent, due or last changed) and search (name or subject), a page at a time (`cursor`), with `readNewsletterChoices`: the team's contact lists, the mailboxes the person may send from (`listNewsletterSenders`) and the agents they may choose (`listNewsletterAgents`), by id |
| `newsletter_campaign_read` | `readNewsletterCampaign`, a resend named as one; the email in the designer's view (`newsletterDesignerView`), its `contentRevision` and the team's pictures as the picker lists them for the person (`listNewsletterPictures`) |
| `newsletter_campaign_create` | `createNewsletterCampaign`, blank, from a template or from another campaign's email |
| `newsletter_campaign_update` | `updateNewsletterCampaign`, the route's own `NewsletterCampaignUpdateSchema` |
| `newsletter_campaign_duplicate` / `_resend` | `duplicateNewsletterCampaign` / `createNewsletterResend`: a new draft, with the route's `campaign_created` entry |
| `newsletter_content_set` | `writeNewsletterContent`, over the revision read |
| `newsletter_content_start` | `startNewsletterContent`: Write the email from a saved template or another campaign's email on a draft that exists, written by `writeNewsletterContent` over the revision read |
| `newsletter_content_edit` | `editNewsletterContent`: the designer's calls but `email_set`, in order, each made by `runNewsletterDesignerCall` on the email as stored; one refused call writes nothing. A changed subject or preview text is written by `updateNewsletterCampaign` |
| `newsletter_report_read` | `readNewsletterReport`, under the CRM authority `ensureDeepCrmTeamLink` links as the route's `listVisibleCustomerAuthorities` does; the follow-up conversation as a link |
| `newsletter_recipients_read` | `listNewsletterRecipients`, the route's own `NewsletterRecipientQuerySchema` |
| `newsletter_template_list` / `_save` | `listNewsletterTemplates` / `saveNewsletterTemplate` (a campaign's email; a name the team uses, in any case, is refused) |
| `newsletter_design_list` / `_read` | `loadNewsletterDesignListings` and `newsletterDesignMatches`; `designEmail` with the team's brand (`readNewsletterSettings`); a design's words default to the language the person reads Nessie in |
| `newsletter_design_use` | `designEmail`, written by `writeNewsletterContent` over the revision read, then `updateNewsletterCampaign` with `designMetaPatch` |
| `newsletter_stock_list` | the stock trades and places (`newsletter-stock.ts`) |
| `newsletter_brand_read` / `_update` | `readNewsletterSettings` and `listNewsletterPictures` / `updateNewsletterSettings` with `{ brand }`, leaving the settings route's audit entry |

A builtin run links its draft at `/comms/newsletter/campaigns/<id>` for a
person to review and send. Working out the audience requires the sender’s
CRM authority. A paired MCP credential can act as that person when they
explicitly grant `clients_send`.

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
  The pictures are listed as the builder's picker lists them for the person:
  their own listing of the folder's space (`listPageSummaries` with their
  disclosure viewer), so a picture they may not read is not there, and a folder
  in a space they cannot open lists none. Each listed picture's versions feed
  the sink as `kb_list` feeds them; the folder's space adds no scope, because
  naming the folder released its pictures to the team's newsletters.
  Campaigns are listed without their emails; a read shows the email as
  blocks, never the stored document or the send-time context; recipients
  come a page at a time, by address, filtered by fact as the route filters.
- **What a write may carry.** A campaign is the whole team's to read, and its
  list's once a person sends it, and it keeps no basis of its own. So a
  create, an update, an email and a template are written only from what the
  whole team may read (`assertNewsletterWriteDestination`, the Outbox's and
  the tables' test `teamAudienceBeyondTeamReadable`): a run that read a
  closed project's documents, a private room or a person's own mail is
  refused. A shared agent that read a private conversation writes none of
  them either (`UNSCOPED_CONTENT_SINKS`, and the same rule here); the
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
`email_set_subject`, and two of the design store's
(`api/src/services/newsletter-designer-designs.ts`): `email_list_designs` and
`email_use_design`, which replaces the email with a design made with the team's
brand, read by the route, and hands the canvas a `set` operation (and a `meta`
one for an empty subject or preview text). The person's Done saves what it made. It opens on its
own only at the widest breakpoint (`2xl`), where four columns have room;
narrower, a person opens the shared title-bar Assistant action. Newsletter
designer is the highlighted third choice beside Help and Assistant and is
selected whenever the closed rail is reopened. Its conversation and Puck
providers remain mounted through the shared page-assistant portal. While the
rail is open the Blocks and Style panels give it their room and come back as the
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
  server's, told to the model in the result. The two calls that write blocks
  forgive a slip rather than have the email written again
  (`newsletter-designer-forgiving.ts`): a list sent as its JSON text is read,
  and a setting the place does not have is left out and named in the result.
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

## Paired MCP programs

In Clients › Newsletter, open a campaign to write and send it or save its
email as a template. Open Settings to choose a follow-up agent, pictures
folder, postal address or signup challenge. Open a CRM record to see marketing
consent and suppressions.
The same selected-team services back those screens and the following
`nessie_newsletter_*` tools.

| Tool suffix | Scope | What it does |
| --- | --- | --- |
| `campaign_list`, `campaign_get` | `clients_read` | List campaigns with their counts; read a campaign’s email, designer view, content revision, what a draft still `needs`, and a sending one’s `sendAuthorization` |
| `campaign_create`, `campaign_update`, `campaign_delete` | `clients_write` | Start a draft, change campaign fields including its follow-up agent, and delete a draft |
| `campaign_duplicate` | `clients_write` | Copy a campaign into a new draft with its email, subject, preview text, from name, list and sender |
| `pictures_list` | `clients_read` | List the pictures in the team’s Documents folder that the caller may read, newest first |
| `design_list`, `design_get`, `stock_list` | `clients_read` | Find designs by kind or words in any language; read one with the team’s brand in a scheme, font pair, pictures and language; list the stock trades and places |
| `design_use` | `clients_write` | Replace a draft’s email with a design at the last read `baseRevision`, filling an empty subject and preview text |
| `content_set` | `clients_write` | Write the full email from designer blocks without ids, of all 31 kinds as `NEWSLETTER_DESIGNER_BLOCK_REFERENCE` describes them, at the last read `baseRevision` |
| `content_start` | `clients_write` | Replace a draft’s email with a saved template’s or another campaign’s at the last read `baseRevision`, as Write the email does (`startNewsletterContent`) |
| `content_edit` | `clients_write` | Change a draft’s email with an ordered list of the designer’s calls (`email_insert_block`, `_update_block`, `_move_block`, `_remove_block`, `email_set_style`, `email_set_subject`) at the last read `baseRevision`; one refused call writes nothing and names itself (`editNewsletterContent`) |
| `senders_list`, `agents_list`, `templates_list` | `clients_read` | Discover eligible mailboxes, follow-up agents and saved designs |
| `template_save`, `template_delete` | `clients_write` | Save a campaign’s email (`campaignId`, or a content document) as a template under a name the team does not use yet, and delete a saved design |
| `campaign_audience_resolve` | `clients_write` | Resolve the audience as the caller until ready, with recipient and skip counts |
| `campaign_test_send`, `campaign_send`, `campaign_schedule` | `clients_send` | Send a test to the caller’s own email, send now or schedule for later (`at` with Z or an offset). A send also needs `clients_write` for its audience |
| `campaign_unschedule` | `clients_write` | Return a scheduled campaign to draft and discard the resolved audience |
| `campaign_resend` | `clients_write` | Create a draft for unopened recipients, new list members or both |
| `campaign_send_authorization_get` | `clients_read` | Read the held-send authorization and review inputs |
| `campaign_resume` | `clients_send` | Review and resume a held send at the exact authorization epoch and content revision |
| `report_read`, `recipients_list` | `clients_read` | Read delivery, tracking, resend counts and recipient details |
| `settings_get` | `clients_read` | Read newsletter settings, the brand included, and get the browser address for entering the form challenge secret |
| `settings_update`, `list_agent_set` | `clients_write` | Change newsletter defaults, per-list follow-up, pictures folder, postal address, the brand (trade, social pages, own pictures by place) and the challenge provider and site key; another provider while a secret is held is refused (`NEWSLETTER_CHALLENGE_NOT_CONFIGURED`) |
| `subscriber_alerts_get`, `subscriber_alert_agents_list` | `clients_read` | Read your own subscriber alert settings and eligible agents |
| `subscriber_alerts_update` | `clients_write` | Set your own subscriber alert preference |
| `record_get` | `clients_read` | Read a CRM record’s marketing consent, suppressions and recent campaigns |
| `record_consent_set`, `suppression_remove` | `clients_write` | Record marketing consent and remove a suppression entry |

Read the configured pictures folder with `settings_get`. Upload a picture
there with `nessie_doc_file_create` (`documents_write`), then use its
`pictures_list` id in a Picture block.

Resolve and review the audience as the sender before sending or scheduling.
The same sender access, audience freshness, consent, funding and authorization
checks apply as in the browser. A resend creates a draft with its own audience
review. A held send can resume only after the route’s review of the remaining
recipients under current authority. Enter a form challenge secret yourself
at the browser address returned by the settings tools.

## Signup forms

Signup forms, their confirmation email, the embed script, marketing consent
and the layers that keep the forms clean follow
[newsletter signup forms](newsletter-signup-forms.md).

### Signup forms over MCP

- `clients_read` grants `nessie_newsletter_signup_form_list`,
  `nessie_newsletter_signup_form_get` (including `embedCode` and `pageUrl`),
  `nessie_newsletter_signup_form_properties` (CRM field options), and
  `nessie_newsletter_signup_list` (entries and confirmation status).
- `clients_write` grants `nessie_newsletter_signup_form_create`,
  `nessie_newsletter_signup_form_update`, `nessie_newsletter_signup_form_delete`,
  and `nessie_newsletter_signup_delete`. To change fields, read the form and
  send the complete ordered field array in `changes.fields`.
- `clients_send` grants `nessie_newsletter_signup_resend`, which queues
  another confirmation email for a pending signup.

Enter challenge keys in Clients › Newsletter › Settings. If the keys are
missing when a tool enables a challenge, its refusal includes
`challengeSetupUrl` for the person to open.

Members can opt into new subscriber agent messages or email and choose per-subscriber,
daily or weekly delivery in Clients › Newsletter › Settings; the event,
team-scoped entitlement and local-time delivery rules are in
[new subscriber alerts](newsletter-signup-forms.md#new-subscriber-alerts).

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

## Current-page Site agent

The campaign builder's `NewsletterEditor` owns Puck's document, schema-checked
`onChange`, and the shared Site agent registration. Config-owned block renderers
publish their own element refs. Inspection clips those elements against their
frame viewport, visible parent preview and scroll ancestors. It never walks a
frame document or exposes held child arrays, stored block IDs or picture IDs.
Each result has bounded text and transient block references; capability names
and schemas contain no campaign or team data.
Settings are read only for blocks the preview shows in full: a partially
clipped block cannot expose its offscreen text through backing props, and a
block taller than the preview counts as shown while it fills it. Every block is
also listed in an `outline` (kind, place and a short reference, no settings),
and `newsletter_select` brings any outlined block into view, centred or
top-aligned when it is taller than the preview, before it is read or edited
(`newsletter_select_to_read_first`). The page root needs only an intersection
so unrelated fully visible blocks remain available.
Protected descendants exclude their whole block without hiding unrelated
blocks. Inspection returns only properties represented by the canvas; stored
link targets and picture alt drafts remain with their fields and picker.

The design store and Settings › Brand carry page tools of their own over the
state and settings write their controls use
(`designs/design-store-site-agent.ts`, `designs/brand-site-agent.ts`).
`newsletter_designs_inspect` reports the store's step, kind, search and whose
pictures, and either the designs shown (24 at most, one-use refs with id, name,
summary and colour scheme ids) or the open design's colour schemes, font pairs,
picture places and widths; `newsletter_designs_filter` sets the kind and search through the
search box's state (`newsletterDesignMatches`), `newsletter_designs_pictures`
chooses whose pictures (naming a trade keeps it as the team's, as the store's
picker does), and `newsletter_designs_open`, `_choose`, `_width`, `_back` and
`_use` (the button's own `onUse`) follow. `newsletter_brand_inspect` reports
the trade, the pages rows and which places have the team's own picture;
`newsletter_brand_trade`, `_pages` and `_clear_picture` write through
`useUpdateNewsletterSettings`; `newsletter_brand_open_picker` only opens
`PicturePicker`, whose choice stays with its own controls. Every call is fenced
by the selected team, the surface, cancellation, its schema and a one-use
observation. `test:site-agents` covers both; the local headless
`test:e2e:site-agent-newsletter-designs` runs the store and panel at 1280 and
390 px. The whole map of clicks to tools is the
[parity table](newsletter-agent-parity.md).

`newsletter_inspect`, `newsletter_select`, `newsletter_edit`, `newsletter_order`,
`newsletter_insert`, `newsletter_remove`, `newsletter_duplicate` and
`newsletter_style` use Puck's public selection, `setData` and action API plus
the shared document operations; `newsletter_duplicate` dispatches the action
the block's own Duplicate button dispatches. Rich text is authored as the
designer's safe markup, never raw HTML, and a Text block keeps its alignment
unless `align` names another. A list's items are identified by the `item`
handle inspection gives each one: an edit that echoes a handle keeps that
item's picture, link and the other settings the agent cannot read wherever the
item is placed, an entry without a handle is a new item, and an unknown or
repeated handle is refused (`newsletter_unknown_list_item`). `newsletter_style`
takes `null` for the heading font, the email colour and the button corners,
which go back to their defaults. Picture selection stays in the authorized
picture picker. A container is moved, removed or given another column layout
once its children are outlined; they need not all be visible. The fixed footer
is outside the editable block inventory.

Writes require a fresh observation and the selected block where applicable.
Document, selection, preview geometry, save-state, permissions, active editor,
readonly, captured selected-team generation and lifetime checks fence every
callback. Completion waits for the
owner's rendered update; it says `applied_locally`, `persisted: false`. The
existing `useBuilderSave` hook alone writes content with its base revision, and
its conflict state disables further agent writes. No save route, identity
store, sending tool or persistent content index is added.
The active-editor guard follows the document that currently has focus. A frame's
retained `activeElement` after focus moves to the agent is not an unfinished
edit; completed radio/select choices do not count as text-entry drafts.

The focused admin `test:site-agents` gate covers visible inventory, safe edits,
ordering, schema refusals, stale observations, readonly, draft and disposal
guards. Rendered verification is manual and headless; browser suites stay out
of CI.
`pnpm --filter @nessie/admin test:e2e:site-agent-newsletter` builds only the
actual `NewsletterEditor` source fixture and exercises Puck plus the real
`useBuilderSave` hook at 1280 and 390 px. The schema-checked mock endpoint
retains base-revision admission and conflict refusal; this proves the browser
owner, not a production newsletter send. It runs inside the combined Site
agent frame suite too. Set `SITE_AGENT_PILOT_EVIDENCE_DIR` outside the checkout;
screenshots cover visible/edited/ordered/readonly/conflict states and failures
retain bounded browser diagnostics. Ordinary selection, edits and autosave must
keep registration stable; permissions and owner changes retire it.
The composite capability fingerprint also covers DOM interaction shapes:
selecting a block can reveal different settings controls and must refresh that
fingerprint while the seven semantic definitions remain stable.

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
- `pnpm exec turbo run test:newsletter-mcp --filter=@nessie/api` with
  `DATABASE_URL` and `TZ=UTC` checks newsletter actions and refusals over
  `/mcp` using paired credentials, API readbacks and a local SMTP fixture.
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
  unsubscribe, every refusal, the retry, refusal of legacy HubSpot writes, a team without a CRM), and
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
- Designs: `@nessie/newsletter-designs` `test/catalogue.test.ts` (the loaders,
  the listing, searches in several languages and misspelled, requests and
  their refusals), the admin's `test/newsletter-designs.test.ts` (every design
  against the contract, hosted fonts and stock files),
  `worker/test/db/newsletter-design-tools.test.ts`,
  `api/test/newsletter-designs-mcp-db.test.ts` (also in `test:newsletter-mcp`:
  designs, brand and all 31 kinds over `/mcp`) and
  `api/test/newsletter-designer-designs.test.ts`.
- The designer: `packages/schemas` `newsletter-designer*.test.ts` (the
  markup, each tool call and every refusal), `api/test/newsletter-designer.test.ts`
  (the route and the loop with a scripted model, requests in several
  languages and misspelled) and the admin's `test/newsletter-designer-chat*.test.ts`.
- `pnpm --filter @nessie/admin test:e2e:newsletter`: every screen at desktop
  and phone width over a mocked API, and the click-through journeys. The
  mocked API reads each request with the contract's schemas and fails the
  suite on one the real API would refuse; the record page and the contact
  list's door run on the routed admin.

Paired marketing MCP calls resolve the selected team's live UOA membership and
roles before using the newsletter, outreach or form services. Mailbox admission
and CRM access use the same person and selected team. Resend preparation only
creates a draft and uses `clients_write`. Send, schedule and test delivery
require `clients_send`.

### Original authority for scheduled sending and subscriber alerts

Send and Schedule capture the exact original human source with the campaign. Every scheduled start, mailbox use and recipient handover re-admits that source through the worker application and consumes its local custody under the existing database locks. A replacement login cannot revive an earlier send. An admitted source is immutable. A held send resumes only when a current person explicitly reviews its remaining recipients and mailbox, creating a successor epoch without replacing history. Legacy bound sends without a captured source remain held for that review. Unattached personal mailboxes are usable only by their owner; enrolled Clients endpoints use their explicit grants.

Subscriber preferences capture the person who explicitly saves them. Changing or re-authorizing a preference starts a new delivery window, and pending work compares that window and source under lock before delivery. Recipient contact data comes from the current exact-team UOA directory through that original opt-in; local profile copies never supply an email address. Local installs retain their own exact team membership checks. Migration `20261018017000_capture_scheduled_source_authority` adds nullable references without inferring any old login.

Newly admitted email footers use the campaign’s configured sender name (`fromName`), not a stored UOA team label. Unsubscribe pages retain an already-rendered historical footer name when present; otherwise they use that same product-owned campaign name. Previously rendered message content is preserved.
