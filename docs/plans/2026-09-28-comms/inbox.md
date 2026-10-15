# Clients Inbox layout

Status: direction approved by the user on 28 September 2026; this is the
implementation contract. When a brief and this document disagree, this
document wins; when the code and this document disagree, the code wins and
the deviation is reported. Built on branch `claude/clients-inbox`; each place
where the build departs from the text below is marked **As built**.

**As built (first messages, 2026-10-14):** the inbox header offers New message
for sendable SMS/email accounts. An account filter fixes From, and its compose
action is reachable with no conversations. SMS allocations grant their creator
the initial sending role; original allocators can repair an older omitted grant
without undoing an explicit revocation. First email reuses the shared-mail reply
transport and preserves RFC reply continuity. See
[first-message verification](../../testing/clients-first-messages.md).

**Assignee identity contract (2026-10-15):** conversation list/detail reads
resolve a retained human assignee through the original viewer's UOA historical
display authority after selected-team and stream admission. `assignedUserLabel`
may be canonical null while `assignedUserId` remains set; this still represents
an assigned conversation. Refusal/outage is explicit, never a copied-name
fallback. Genuine no-IdP names remain locally owned. The source cutover and
pending consumer verification are tracked in
[identity retirement](../2026-10-14-uoa-identity-retirement.md).

**Human message author contract (2026-10-15):** `CommsMessage.authorLabel` is
already nullable. Detail, cursor history and admitted sender feeds must resolve
human authors with the original viewer's historical-display authority, retain
`authorUserId` and all message facts under canonical null, and never fall back
to a stored `authorLabel` snapshot. Customer/provider labels and product-agent
names keep their own authority. Timeline grouping uses stable human IDs;
null display is rendered by the existing unknown-author presentation. The
`CommsLatestMessage` content preview has no author identity fields, so this
cutover adds neither author data nor new preview UI. Source integration and
verification are tracked in the identity retirement plan.
An unavailable human author keeps that localized unknown-author text while
the shared message-group avatar receives raw null and suppresses all image
resolution. Each loaded conversation/sender collection projects human display
before message-ID deduplication: an explicit null for a retained human ID
suppresses older names for that ID across groups and notes. Raw messages and
query caches are unchanged; no display decision is retained outside that
collection. Customer/provider labels and product-agent presentation retain
their existing paths. The same renderer serves detail, earlier history and
sender-feed messages; stable-ID grouping and actions are unchanged. The
opt-in Admin `test:ui:comms-message-people` render gate is local-only, never CI;
the focused `test:comms-message-people` gate pins stable-ID grouping and local
headless `test:e2e:comms-message-people` verifies same-ID named-to-null reads.
See [consumer verification](../../testing/admin-audit-remediation.md#clients-human-message-avatar-presentation).
The existing Inbox owner slot classifies a person by `assignedUserId`, before
agent automation; canonical null uses the localized unknown-user caption and
neutral shared avatar. The reader header's assignee control uses the same
presentation without inventing a roster choice for a retained former assignee.
Current roster eligibility, assignment/claim permissions and ID/revision-based
actions remain unchanged. Mutation acknowledgements supply no display data:
the existing list/detail invalidation rereads those admitted surfaces.
Focused Admin verification is `test:comms-assignee-people` through Turbo with
`DATABASE_URL` exported, and local headless `test:e2e:comms-assignee-people`;
see [the audit evidence](../../testing/admin-audit-remediation.md#clients-historical-assignee-presentation).

The user asked for the Inbox to work like Respond.io's: a compact
conversation list with message previews, a one-row conversation header, chat
bubbles, and one reply card. Behaviour stays the same: claiming, assignment,
state changes, dispositions, fenced replies, drafts, saved replies and #939's
tablet fit all keep their current contracts. This is a layout and density
change plus the small API additions it needs.

**As built (sender inbox, 2026-10-13):** email conversations now share one
second-column row per canonical sender within the selected team. Grouping
precedes pagination and spans mailboxes unless an account filter is selected;
non-email and identity-less conversations keep their individual rows. A sender
row aggregates unread messages, the latest preview and the oldest outstanding
reply, and names its source conversation count. Menu counts still count source
conversations, so they can exceed the number of grouped rows.

Opening a sender shows incoming emails, replies and agent activity oldest first,
starts at the bottom and follows new content while the reader is at the bottom.
The bottom **Ask agent** composer can address all available incoming emails or
an exact selection in click order. The agent prepares replies in the existing
review cards; posting an instruction does not send an email. Each email links to
its original conversation for the individual controls below. The current
behavior and verification contract is [sender inbox and reviewed email
replies](../../testing/sender-inbox.md).

## 1. Decisions

- **Sort is one icon button with no label.** It opens a menu with three
  choices: **Waiting longest** (the oldest outstanding customer reply first),
  **Newest** and **Oldest** (by the latest message). The choice is saved in
  this browser and becomes the person's default. A first visit starts on
  Waiting longest. Sort is a per-browser preference, not URL state.
- **The Inbox shows open conversations unless asked otherwise.** A missing
  `state` means `open`. Menu counts measure source conversations; sender
  grouping can combine several of them into one row.
  **All states** is an explicit choice in the state menu.
- **The account filter leaves the list header.** The menu's Accounts rows
  already set `endpoint`, and the active account shows as a removable chip.
- **The conversation header is one row.** Customer details moves to an icon
  button in that header.
- **Messages are bubbles.** Customer messages sit on the left, the team's on
  the right, and internal notes are a tinted card between them. "No reply
  needed" and "Save as reply" move into a per-message menu.
  **As built:** the per-message menu holds §4's items — No reply needed or
  Needs a reply, and Copy text. **Save as reply** stays on the composer
  toolbar, as §5 specifies, because its body rule is the unsent reply, not a
  message already in the timeline.
- **The composer is one card.** Reply and Internal note are tabs on the card.
  Typing `/` opens saved replies. The card is tinted in note mode.
- **Out of scope:** calls, collaborators, search inside a conversation, AI
  Assist and Summarize (they belong with the agent-reply work), snooze with a
  wake time (the API refuses `snoozed` until a wake workflow exists,
  `customer-comms-conversations.ts`, `STATE_REQUIRES_WORKFLOW`), assignment and
  state events inline in the timeline, and email quote folding.
  **As built:** attachments followed as their own slice — the timeline's
  files (§4), the composer's paperclip (§5) and their wire (§6); the rule is
  [Facebook and Instagram channels](../../standards/clients-meta-channels.md)
  → "Files".

## 2. Conversation list (`CommsQueue.tsx`)

The pinned width goes from 260px to 300px. #939's fit measurement in
`CommsPage` stays the single decision about pinning; move its thresholds with
the width and keep its tablet walk green.
**As built:** superseded by the resizable columns that landed on `main`
beside this work (`0aa986f05`): the queue is a drag-resizable column on the
shared `ColumnEdgeResizer`, 260 to 560px, opening at 340px and remembered per
browser, narrowing so the reader keeps its 448px (`inbox-columns.ts`). #939's
fit still decides whether the queue sits beside the reader, at the queue's
260px minimum, so its thresholds did not move. The header and rows are laid
out for that whole range: the state label truncates first, and search takes
the header's right side at any width.

**Header**, one row, 44px tall:

```
Inbox · All            [Open ▾]  [⇅]  [⌕]
```

- The title keeps today's `Inbox · {view}` and the h1 rule from the current
  code.
  **As built:** on a phone (`single`) the shared page header already reads
  "Inbox", so the row drops "Inbox ·" and keeps only the view ("All",
  "Mine") as a small `--tx3` label before its state, sort and search; the
  view still says something the header does not. Split and tablet layouts
  keep `Inbox · {view}`, and the shared header keeps the phone's h1.
- **State menu**: a compact text button showing the current state label with
  a chevron. It opens a `Popover` list: Open (the default), Needs reply,
  Waiting on customer, Snoozed, Needs routing, Resolved, Closed for inactivity,
  then All states. It writes `state` to the URL. Choosing Open removes the
  parameter.
- **Sort**: a 28px icon button with an arrows-up-down glyph. Its `aria-label`
  is "Sort: {current}", and its tooltip is the same text. It opens a `Popover`
  menu (`role="menu"`, `menuitemradio` items with a check on the active one).
  The choice is stored with `setStoredJson('nessie.admin.comms.inbox-sort',
  value)` from `admin/src/lib/storage.ts` and read with `getStoredJson`. A
  missing or unknown value means `waiting`.
  **As built:** every Inbox menu is the shared `ContextMenu`, which is a
  `Popover role="menu"` on a split layout and a bottom `Sheet` holding the
  same `role="menu"` list on a phone. The storage is
  `components/features/comms/inbox-sort.ts`.
- **Search**: a 28px icon button. Pressing it swaps the header's right side for
  an input that has focus, placeholder "Search conversations", Enter to apply
  and Escape or ✕ to close and clear. An active search keeps the input open and
  shows its chip.
- Chips (`CommsInboxChips`) sit on the row below when any non-default
  criterion is active: account, team, assignee, search or a non-open state.
  **As built:** All states is `state=all` in the URL and sends no state to
  the API, whose own default stays every state for its other callers; the
  open default is sent as `state=open`. `commsInboxCriteria` reads
  `state=open` as the default, so the Dashboard's doorways drop it and an
  older `&state=open` link still lands on the same queue and menu row
  (`dashboard.md` §4's View all URLs are superseded by that spelling).
  **As built (contact identities):** `contact` joins the criteria. A contact's
  page opens its conversations with `?contact=`, and the chip reads
  "Contact: {name}", the name read off the rows it narrowed the queue to. The
  chip list is `FilterChipList`, which Contacts draws its criteria with too.
- The sync control for a selected account stays, as one compact line under
  the chips.
  **As built (first-run review, 2026-10-10):** the state button and the sort
  icon are one control, as Respond.io's list has it — its text reads the
  state and the order ("Open, Newest"), on a second header row beneath the
  queue's name and search, as Respond.io's list lays them out (the one row
  truncated the control at the queue's narrow widths); its menu holds both as two radio
  groups, and its name for assistive tech is "Show: {state}, sorted by
  {order}" — and an **Unreplied** switch beside it adds an independent positive
  filter: on shows only conversations with an outstanding incoming reply;
  off includes replied and unreplied within the chosen state and other filters.
  The URL stores `unreplied=true`, sent as `onlyUnreplied=true` to the API.
  It never replaces the status choice or selects replied-only. Search is unchanged
  ([review](../2026-10-10-clients-first-run-review.md) §6a).

**Row**, about 76px, the whole row one link:

```
[avatar●]  Customer label                         11:30
           ↙ Last message preview, one line…
           [Topic pill]                        (assignee)
```

- **Avatar**: 36px `CustomerIdentityTile`, with a 14px provider badge at its
  bottom-right in the `PresenceBadge` style. The badge reuses the provider
  marks in `CommsProviderMark.tsx`; draw no new icons.
- **Line 1**: the customer label (14px semibold, truncated) and the latest
  message time on the right (12px `--tx3`), using the existing
  `queueDateLabel`.
- **Line 2**: a direction arrow and the preview (13px `--tx2`, one line). The
  arrow is ↙ in `--warning-text` with the label "Customer wrote last", or ↗ in
  `--accent` with "Replied". With no message it shows the topic.
  **As built (receipts):** when the latest message is a reply, the reply's
  ticks (§4) sit between the arrow and the preview, from the summary's
  `latestDelivery` (§6).
- **Line 3**: the topic as a small pill (12px, `--overlay` background). When
  `oldestNeedsReplyAt` is set, a wait label ("2d", "5h") in `--warning-text`
  follows, titled "Waiting for a reply since {date}". An 18px `UserAvatar` for
  the assignee sits on the right, or nothing when unassigned.
- **Selected**: `--overlay` background and a 2px `--accent` bar on the left
  edge, plus `aria-current="page"`.
  **As built:** the wait reads in its largest whole unit (`formatWaitShort`
  in `inbox-format.ts`), and the provider badge draws the existing mark at
  9px inside the 14px badge. That badge is the row's one channel mark:
  `0aa986f05` also put the account's mark beside its label on the row's last
  line, and the row keeps only the badge rather than drawing the network
  twice.
  **As built (presence):** the assignee's 18px avatar wears the shared
  presence mark (`UserAvatar showPresence`, which is `AvatarBadges` over
  `PresenceBadge`, with a 1.5px separating ring), so a glance down the list
  says which conversations sit with someone who is not there. The customer's
  picture never wears one; §3 says why.

**As built (inbox rows, 2026-10-11):** the row is Respond.io's, which the user
asked the Inbox to match ([review](../2026-10-10-clients-first-run-review.md)
§6a):

```
[avatar●]  Customer label                         Friday
           ↙ Last message preview, one line…        (3)
           [Customer] [Subject]  2d                (av)
```

- **Line 1**: the time is the clock today, "Yesterday", the weekday within
  the past week, then a short date, with its year once it is not this year's
  (`queueDateLabel` in `inbox-format.ts`).
- **Line 2**: the ↙ arrow only on a customer's message; the team's own last
  message carries no arrow (screen-reader text still says "Replied"), and a
  delivery glyph for it has its place before the text. At the right, the
  **unread badge**: the customer messages this person has not read, in an
  accent circle, "99+" beyond 99. An unread row draws its name and preview
  bold.
- **Line 3**: the contact's **lifecycle stage** as a pill in its stage's
  tone, then the topic pill **only for email**, where the subject says what
  the name does not (a chat's topic is its first words again), then the wait,
  and the assignee or the agent at the far right. A stage's tone is decided by
  its CRM key alone (`lifecycle-stage.ts`): the standard keys keep the colour
  their meaning carries (lead and prospect blue, active amber, customer green,
  partner violet, former and other grey) and any other key — a team's own
  stage — takes one of the four colours by hash, never grey. The Clients
  menu's stage icons use the same tone, under Inbox and Contacts alike.
- **Unread clears live**: opening the conversation moves this person's read
  marker on the server, and the open conversation's answer writes its count
  into every cached list row at once (`facades/comms/unread.ts`), rather than
  at the list's next poll.
- **Stage as a criterion**: `stage` joins the URL criteria
  (`inbox-criteria.ts`); the chip reads "Stage: {name}", the name read off a
  row or the team's stage list, and a failure to read the CRM under a stage
  says so ("Remove the stage filter or try again in a minute").
- The row holds at every queue width from 260 to 560px and on a 390px phone:
  the name, the preview and both pills truncate, and the time, the badge, the
  wait and the assignee never do.

### Texting a customer first

When the person may send from one of the selected team's SMS channels (the
endpoint record's `canReply`, which for SMS is its current number being
active, routed and registered, plus a responder or manager grant), the
queue's first row carries a New text message button (`NewCommsConversation.tsx`).
It asks only what the person alone knows — the mobile number with its country
code and the words — and the channel only when there are several, then calls
`POST /api/comms/sms/conversations`. The server opens the conversation for that
number on the channel, held by the sender, and sends through the reply's own
path (`startCommsSmsConversation`: claim, fences, prepaid hold, destination
check). A number that already has a conversation on the channel sends nothing.
The form explains this, preserves the text and offers a link to the existing
conversation to reply through its ownership controls. A refusal decided before sending (an address
without a country code, too little prepaid credit) keeps the words and takes a
new send key for the next try.

## 3. Conversation header (`CommsReader.tsx`)

One row, 56px, with a bottom border:

```
[avatar] Customer label                   [(av) Sofia Rossi ▾] [Resolve ▾] [👤] [⋯]
         Topic · Needs reply · waiting 2d
```

- The avatar is 32px. The subtitle joins the topic, the state label and the
  wait (when `oldestNeedsReplyAt` is set) with middle dots.
  **As built (presence):** the subtitle's second part, after where they
  wrote from, is "Last active {relative time}" — early, so a narrow header
  still shows it — and the customer panel repeats it under the customer's name
  (`customer-activity.ts`): the newest of the customer's messages the reader
  holds, the summary's latest message when it is theirs, and their contact's
  newest sighting on any channel. That is all that can honestly be said:
  no network Clients connects — Facebook Messenger, Instagram, email, SMS —
  tells a business whether a customer is online or typing, so a customer
  never gets a presence mark, green or otherwise. Our own people do.
- **Assignee picker**: a compact button with a 20px avatar, name and chevron,
  or "Unassigned". It opens a `Popover` list of eligible assignees from
  `useCommsAssignees`, each with its avatar. **Assign to me** comes first when
  the viewer may claim, and **Unassigned** comes last. It calls the existing
  `claim` and `update` mutations with `expectedRevision`. Without
  `canAssign`, the control is read-only text.
  **As built:** a responder without `canAssign` who may claim an unassigned
  conversation still gets the picker with **Assign to me** alone, because
  claiming is an existing contract this change must keep; read-only text is
  for someone who can do neither. A manager's Assign to me on a colleague's
  conversation is an assignment (`update`), since claim takes only an
  unassigned one. Below a 560px header the holder's name is visually hidden
  and the picture stays; below 420px the chevron goes too, so a phone's
  header keeps the customer's name readable on one row.
  **As built (presence):** every avatar in the control and its menu wears
  the shared presence mark, and the eligible people are listed online first,
  then away, then offline, each group in the API's name order
  (`lib/presence-order.ts`, which the Dashboard's team card sorts with too).
  The decision it serves is handing a customer to someone who can answer
  now; a screen reader hears each person's state before their name. The same
  mark sits on the Dashboard's Inbox and Team members cards and beside each
  person in a channel's People section (`ChannelPeopleSection`), so every
  teammate Clients names wears it.
- **State split button**: the main part performs **Resolve**. The chevron
  opens exactly the transitions the API allows: Resolve and Waiting on
  customer. An option the server would refuse because a customer reply is
  outstanding stays visible, disabled, with the reason "Reply to the customer
  or mark their message as not needing a reply first." A resolved or closed
  conversation shows a read-only state label instead. No state the API refuses
  (snoozed, needs routing, closed for inactivity) is offered.
  **As built:** Waiting on customer is left out while the conversation is
  already waiting on the customer. The disabled Resolve is `aria-disabled`
  with its reason as the title and description; pressing it also puts the
  reason in the header's alert line, because a touch screen has no hover.
- **Customer details**: a 28px person icon button. It toggles the existing
  context panel when #939's fit allows a column, and otherwise opens the
  existing `/comms/conversations/:id/client` route. `aria-pressed` reflects the
  open panel.
  **As built:** the button moves between the conversation's address and its
  `/client` address; `CommsPage`'s measured fit, unchanged, decides whether
  that address draws the panel beside the reader or its own screen. The panel
  itself is the conversation's contact since the contact-identities admin wave
  ([surfaces](contact-identities/surfaces.md) §7).
- **⋯** holds only real actions. In this slice that is **Copy link**; the menu
  is omitted if nothing else qualifies.
- Action errors show as they do today, as an alert line under the header.

## 4. Timeline (`CommsTimeline.tsx`)

- **Day separators**: a centred 12px `--tx3` label, "Today", "Yesterday" or
  "28 Sept", from `Intl`.
- **Groups**: consecutive messages of the same kind and author less than 5
  minutes apart form a group. The meta line (author name and time, 12px
  `--tx3`) appears once per group, and every bubble carries its full time as a
  `title`.
- **Inbound**: left-aligned, with a 28px customer avatar beside the group's
  last bubble. The bubble has a `--panel` surface, a 1px `--sep` border and a
  16px radius with a 4px corner at the avatar side. Width is at most 72%.
- **Outbound**: right-aligned, with a 28px `UserAvatar` of the author. The
  bubble is `--accent-soft` with `--tx` text, mirroring the inbound radii.
  Delivery shows at the bubble's bottom-right as a 12px glyph with its label as
  `title` and screen-reader text:
  - pending or dispatching: a clock;
  - sent: a check;
  - delivery unknown: `--warning-text` "Delivery unknown", with the existing
    **Check delivery** reached from the composer;
  - failed: `--danger-text` "Not sent".
  **As built (receipts):** the glyphs are `CommsDeliveryTicks`, shared with
  the Inbox row, and follow a chat app's ticks: a clock while sending, one
  `--tx3` tick once sent, two `--tx3` ticks once the provider reported it
  delivered, two `--accent` ticks once the customer opened it, at 14px so the
  double tick stays legible. The label carries the instant — "Sent 12:04",
  "Delivered 12:04", "Seen 12:10", with the date before today, and for email
  "Sent 12:04 · email gives no delivery receipt" — and the seen ticks take
  `Highlight` in a forced-colors palette. Receipts and who records them are
  in [the Meta standard](../../standards/clients-meta-channels.md#receipts).
- **Note**: a centred card, at most 80% wide, on `--warning-soft` with a
  `--warning-border` border. Its label reads "Internal note · {author} ·
  {time}", in `--warning-text`.
- **Per-message menu**: a ⋯ button that appears on hover and focus, and is
  always visible on touch layouts. It holds:
  - on an inbound message whose disposition allows it, **No reply needed**
    or **Needs a reply**, calling the existing `disposition` mutation;
  - **Copy text**.
  Remove the underlined link under each message.
- **Long bodies**: more than 12 lines clamp, with a **Show more** toggle.
  **As built:** an inbound message marked as needing no reply says so under
  its text, since the underlined control that used to say it is gone.
  Text stays `whitespace-pre-wrap` with `overflow-wrap:anywhere`, so the
  long-URL case in the Clients browser suite stays inside the bubble.
- **Files** (`CommsMessageAttachments`, inside the bubble under its text):
  - a picture is its preview, never the original — alone at most 320 px with
    its shape kept, several as a two-column grid of square tiles — and opens
    the shared full-size viewer (`useAttachmentViewer`: Escape closes it,
    Download is in its header), owned once by the timeline and reached
    through `comms-attachment-actions.ts` rather than threaded through groups;
  - a video shows its poster when there is one and plays in the browser's
    own player, its bytes fetched only when the reader presses play;
  - a voice message or other audio uses `<audio controls>`;
  - any other file is a card: an icon for its type, the name (a PDF's opens
    the viewer), the size, and Download;
  - an entry Nessie holds no file for keeps today's pill; while the file is
    being fetched it says "Getting the file…", and once given up on, "Couldn't
    get the file" with **Try again** for a reader who manages the channel
    (`permissions.canManage`). A label with nothing to fetch on Facebook or
    Instagram still says where to see it.
  Everything is capped at `min(320px, 100%)`, so a 390 px phone never
  overflows.
- **Earlier messages** and every scroll rule stay exactly as they are: open at
  the bottom, follow only while at the bottom, and keep the position when
  history loads.
  **As built:** following at the bottom also covers the timeline getting
  shorter — the reply card opening, or a draft growing — so the newest
  message is never left under the card.

## 5. Composer (`CommsConversationComposer.tsx`)

One card with the design-system radius, a 1px `--sep` border and `--panel`
surface. In note mode it switches to `--warning-soft`, `--warning-border` and a
"Only your team sees this" hint.

```
[Reply | Internal note]              From Help email → casey@acme.example ▾
Write a reply… Type / for saved replies
[📑] [＋ Save as reply]                                              [Send ▸]
```

- **Tabs**: the shared `TabBar` in its compact size. A mode the viewer lacks
  is absent, as today.
- **Sender line** (reply mode only): "From {endpoint label} → {customer
  address}". When there is more than one reply stream, it is a compact picker
  over the existing `streamChoice`. The rules for the default and the stream
  pinned after submitting are unchanged.
- **Textarea**: grows from one to eight lines with no border inside the card.
  Cmd/Ctrl+Enter sends; Enter adds a newline.
- **`/` shortcut**: a `/` typed at the start of the text, or after whitespace,
  opens `SavedReplyPicker` as a popover anchored to the caret line, filtered by
  the text after the slash. Arrow keys and Enter choose; Escape closes and
  leaves the slash. Choosing replaces the slash token with the reply. The
  existing toolbar button opens the same picker. There is no second picker.
  **As built:** whitespace ends the token, so the query is one word and a
  sentence typed after a stray slash can never pick a reply by Enter.
  Picking from the toolbar button appends the reply after a blank line, as
  before. The caret line is found by laying the text out again in an unseen
  copy (`lib/textarea-caret.ts`).
- **Toolbar**: 28px icon buttons for Saved replies and Save as reply (the
  existing `SaveAsReply` component with its current body rule), then the send
  button on the right: accent, "Send" or "Add note", disabled until there is
  text. The delivery states from `reply-draft-state.ts` (sending, check
  delivery, failed with retry) keep their behaviour and show as one line under
  the toolbar. "Reply sent." becomes a status line that clears on the next
  keystroke.
- **Files**: on an email or Facebook stream the toolbar starts with a
  paperclip (`CommsComposerFiles.tsx`). Files are staged through the chat
  composer's own upload path (`useComposerAttachments`, `POST /api/uploads`)
  and shown as its strip under the editor, each with progress and remove;
  finished uploads are kept in the reply draft. Send is enabled with words,
  files or both, and waits while an upload runs or has failed. Instagram and
  SMS streams have no paperclip: both take a file only by a public link,
  which Nessie does not mint. A refused file has its own sentence
  (`reply-failure.ts`): no longer available, too large together, or a
  channel that sends words only.
- The phone keeps the fixed composer and its clearance rules
  ([native shell](../../navigation/native-shell.md)).
  **As built:** the card is the shared `ComposerShell`, which gained a
  `className` and a `note` tone; the tabs and sender line are its first row,
  so at rest the card is that row and one editor line beside Send, and the
  toolbar unfolds under the editor on focus, as every composer does.

## 6. API and wire changes

All changes are additive and required on the wire. Update every construction
site: list, detail, the Dashboard queue if it shares the row, the admin
fixtures in `admin/e2e/**` and any cached fixture snapshot. A missing field
fails `.parse` in production.

- **`CommsConversationListQuerySchema`** gains `sort: 'waiting' | 'newest' |
  'oldest'`, defaulting to `waiting`.
  - `waiting` is today's `COMMS_INBOX_ORDER`.
  - `newest` is `latestMessageAt desc nulls last, id desc`.
  - `oldest` is `latestMessageAt asc nulls last, id asc`.
  The cursor encodes the sort with its key, and a cursor from another sort
  answers `400 VALIDATION_ERROR`. The where-builder is unchanged; the order
  and cursor live beside it in `conversation-query.ts`.
  **As built:** a cursor without a sort, from before this change, is refused
  the same way.
- **`CommsConversationSummarySchema`** gains `provider` (the first stream's
  endpoint provider) and `latestMessage: { kind: 'inbound' | 'outbound';
  preview: string; occurredAt: string } | null`, built from the latest inbound
  or outbound message with the Dashboard's `commsMessagePreview`. Notes are
  never previewed. One preview builder serves both surfaces.
  **As built:** `api/src/services/comms/message-preview.ts` holds the
  builder and one `DISTINCT ON` read over the `(conversation_id,
  occurred_at)` index that the list, the open conversation and the
  Dashboard queue all use; the queue's nested Prisma `take`, which loaded
  every message to keep one, is gone. The latest-message schema moved to
  `customer-comms.ts` as `CommsLatestMessageSchema`, with
  `COMMS_MESSAGE_PREVIEW_LENGTH`.
- **`CommsMessageSchema`** gains `authorUserId: string | null`, from
  `CommsMessage.authorUserId`, so an outbound bubble can draw its author's
  `UserAvatar`.
- No schema migration.

**As built (inbox rows, 2026-10-11):** the row's unread count and lifecycle
stage, and the stage as a filter. Both summary fields carry a Zod default for
the blue-green swap; every route builder sends the real value.

- **`CommsConversationRead`** (`comms_conversation_reads`, migration
  `20261011120000_comms_conversation_reads`): one person's read marker per
  conversation, `(conversation_id, user_id)` → `last_read_at`. The marker is
  the arrival time (`created_at`) of the newest message the opening read could
  see, never the wall clock, so a message whose intake had not committed stays
  unread; it only moves forward (`greatest`), so two replicas answering two
  opens in either order agree. `GET /api/comms/conversations/:id` writes it
  first, before the messages are read — a person opening the conversation;
  the route answers people only, so no agent run writes one
  (`services/comms/conversation-reads.ts`).
- **`CommsConversationSummarySchema`** gains `unreadCount` — the customer
  messages (`kind = inbound`, not unsent by the customer) that arrived after
  the viewer's marker, every one of them without a marker — in one grouped
  read for the page; and `lifecycle: { key, label } | null` — the contact's
  linked record's stage key, read live as the viewer through the record
  reader the contact names already use (one read per record, cached for a
  minute), named by the team's CRM stage list (`overview-lifecycle.ts`, now one
  reader the Dashboard, the menu and the Inbox share, whose concurrent misses
  share one CRM read). A contact without a record, a record the viewer may not
  read, or a stage the CRM does not list gives `null`.
- **`CommsConversationListQuerySchema`** gains `stage`: only conversations
  whose streams reached a contact in that stage of the selected team's CRM,
  among the contacts the rest of the criteria reach. A stage lives in the CRM,
  so it is resolved by reading the linked records of those contacts, at most
  200 (`COMMS_STAGE_CONTACT_LIMIT`, `conversation-stages.ts`); a CRM that did
  not answer, or more contacts than that, answers `503 CRM_UNAVAILABLE`, never
  a stage that only looks empty.
- **`GET /api/comms/conversations/stage-counts?teamId=`** answers the open
  conversations per stage key (`CommsConversationStageCountsSchema`,
  `packages/schemas/src/comms-overview.ts`), counted exactly as the filter
  narrows — a conversation is in every stage one of its streams' contacts is
  in — or `{ state: 'unavailable' }` under the same rule as the filter.

**Files (later slice).** Additive, with Zod defaults for the blue-green swap:

- `CommsMessageSchema.attachments[]` entries grow from `{ kind }` to
  `{ kind, id, name, contentType, sizeBytes, downloadUrl, thumbnailUrl,
  width, height, fetch }`: a stored file carries the rest, a kind-only entry
  keeps nulls, and `fetch` is `pending` or `failed` for one Nessie is still
  fetching or gave up on. The paths are the ordinary attachment routes
  (`/api/attachments/:id`, `/thumbnail`), read with the bearer token. Built by
  `api/src/services/comms/message-attachments.ts` from the stored entries
  and one read of the files they name.
- `CommsLatestMessageSchema.attachment`: the first kind a message with no
  words carried, read from `attachment_summary` in the same `DISTINCT ON`
  query, whose `preview` then reads "(Photo)" with the English label
  (`COMMS_ATTACHMENT_LABELS`). The rows render `preview` today;
  `latestMessagePreview` (`latest-preview.ts`) says the same in the reader's
  language for a row that adopts it.
- `CommsConversationPermissionsSchema.canManage`: the viewer manages every
  channel the conversation is on.
- `CommsReplyInputSchema.attachmentIds` (default `[]`); a reply needs words or
  a file. `POST /api/comms/messages/:id/attachments/retry` answers
  `{ retried }`.
- One migration adds `attachments.comms_message_id` and its index.

**As built (receipts, 2026-10-11):** a later, additive change, with its own
migration (`20261011120000_comms_delivery_receipts`).
- `CommsMessageSchema` gains `deliveredAt` and `readAt` (ISO or null,
  defaulting to null for a replica one deploy behind); `deliveryState` keeps
  its five values. The vocabulary is `customer-comms-receipts.ts`.
- `CommsConversationSummarySchema` gains `latestDelivery: { deliveryState,
  deliveredAt, readAt } | null` — `latestMessage`'s delivery when it is a
  reply. It is a sibling of `latestMessage` rather than a field inside it,
  because `CommsLatestMessageSchema` is strict and an admin tab one build
  behind would refuse the whole list. `services/comms/latest-delivery.ts`
  reads it for the rows whose latest message is a reply, in the preview's
  order and only at the preview's instant, so a row never pairs one
  message's ticks with another's words; `message-preview.ts` is unchanged.
- `POST /api/comms/conversations/:id/seen` with `{ messageId }` answers
  `{ marked }`; the reader posts the newest customer message it shows
  (`facades/comms/seen.ts`, from `CommsTimeline`), and only a person who may
  reply there tells the customer.

## 7. Verification

- **API tests on Postgres.** Each sort orders correctly across two cursor
  pages. A cross-sort cursor is refused. `latestMessage` skips notes and
  truncates. `authorUserId` is present on outbound messages and null on
  inbound. The counts still equal the list for `state` absent, treated as
  open, in the admin. Prove one test red without its fix.
- **Admin unit tests.** The stored sort is read and written, and an unknown
  value falls back to `waiting`. Group and day-separator bucketing is
  correct. The `/` token detection covers start, after a space, mid-word (no
  trigger) and Escape.
- **Browser** (`pnpm --filter @nessie/admin test:e2e:comms`, extended).
  Screenshots at 1440, 1280, 768×1024 and 390 px, light and dark. Cover:
  - the list with previews, badges and wait labels;
  - the sort menu open, then Newest chosen, persisting across a reload, and
    storage cleared returning to Waiting longest;
  - the header with the assignee picker open and a disabled Resolve with its
    reason;
  - bubbles with a note, every delivery state and a long URL;
  - the composer in reply and note modes with the `/` picker open;
  - #939's tablet walk.
  **As built (presence):** `e2e/comms/presence.mjs` asserts each teammate's
  mark (`data-presence`) on the Dashboard's team card with its "Since" line,
  on an Inbox row's assignee, on the header's assignee and in the picker
  in online-first order, and "Last active" in the header and the customer
  panel; `test:e2e:comms-meta` asserts the typing signals the composer posts.
  `admin/test/comms-presence.test.ts` pins the order, the last-active rule
  and the typing throttle; `api/test/presence-since-postgres.test.ts` and
  `comms-meta-typing-postgres.test.ts` the server sides.
- **Docs.** Update [Interface](interface.md) §4–5 where they describe the
  list or the composer, and record the slice in
  [Implementation](implementation.md).

**As built (inbox rows, 2026-10-11):** `api/test/comms-inbox-rows-postgres.test.ts`
covers the unread count (notes, replies and unsent messages excluded; a list
read marks nothing; one person's open is not another's; a later message is
unread; the marker never moves back — red without the marker write), the
row's stage (named by the CRM's list; null unlinked, unlisted or unreadable;
each record read once a page) and the stage filter and counts (inside the
team, open only, equal to the rows they open, `503`/`unavailable` when the CRM
does not answer). `admin/test/comms-inbox-rows.test.ts` pins the row times,
the badge, the stage tones, the stage criterion and the live clear; the menu
tests pin the stage queues. In the browser (`test:e2e:comms`,
`test:e2e:clients-menu`), the fixtures give rows unread counts and stages:
the walk asserts the badge on a bold row, the stage pill in its tone, the
subject pill on email only, the arrow on a customer's message only, the
Customer queue in the menu with its count, its chip and its narrowed list,
the badge clearing when the conversation opens, and no row overflowing at
1440, 1280, 768 and 390px or at the queue's 260px floor.
