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
  `GET …/newsletter/records/:recordId` (a team has one CRM, so the record's
  id names it): whether newsletters skip their address and why, and their
  last campaigns.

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
- **One recipient, one message, at most once.** The worker claims a batch of
  `pending` recipients (`FOR UPDATE SKIP LOCKED` → `sending`, `claimedAt`),
  renders each one's copy, and sends them over one SMTP session. A row moves
  to `sent` when the server accepts the message. A claim older than the
  takeover horizon is settled as `failed`: an email whose outcome is unknown
  is never sent again.
- **A refusal is an answer.** A recipient the server rejects outright is
  `bounced` (hard) and the address joins the skip list. A server that says
  "not now" or "too many" pauses the campaign (`pausedUntil`, `pauseReason`);
  the claimed rows return to `pending` and the job runs again after the pause.
  A mailbox that will not sign in pauses it as `senderUnavailable`.
- **The skip list is checked twice**: when the audience is worked out, and
  again as each row is claimed, so somebody who unsubscribed between Schedule
  and the send is not written to.
- **Scheduled campaigns are started by a sweep**, by a conditional update
  from `scheduled` to `sending` when `scheduledFor` has passed and the person
  who scheduled it is still a member of the team; otherwise the campaign
  returns to a draft.
- **A test goes to the person asking**, at their own address, with no
  counting and footer links that lead nowhere. It is not a recipient.
- **Every message carries its way out**: `List-Unsubscribe` (the one-click
  address and a `mailto:` of the sender) and `List-Unsubscribe-Post`.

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

## The admin

The screens are `admin/src/components/features/comms/newsletter/`; why each
element is there is in
[the campaigns UI plan](../plans/2026-10-13-newsletter-campaigns-ui.md).

- **Everything is read and written through one facade**
  (`admin/src/facades/comms-newsletter/hooks.ts`), under one query-key root,
  so a send, a schedule or a settings change refreshes the lists, the open
  campaign and its report together. The browser keeps nothing but what is
  being typed. A page waits for its reads and says so; it never shows
  "nothing here" before it knows.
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

## Verification

- `pnpm exec turbo run test:newsletter` with `DATABASE_URL` exported: the
  schemas, team-admin, API and worker suites.
- `pnpm --filter @nessie/admin test:e2e:newsletter`: every screen at desktop
  and phone width over a mocked API, and the click-through journeys. The
  mocked API reads each request with the contract's schemas and fails the
  suite on one the real API would refuse; the record page and the contact
  list's door run on the routed admin.
