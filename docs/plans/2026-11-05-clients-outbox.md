# Clients › Outbox

Status: **email and SMS implementation.** Clients serves the Outbox at
`/comms/outbox`, with durable requests and individually reviewed messages.
The `clients_outbox` builtin prepares and revises them; only a person's Send
enters the existing Clients sender. The original design fixture remains.
WhatsApp has no Clients sender on this deployment: preparation refuses it
rather than offering a Send that cannot work. Its original design remains an
illustration, not a sending capability. Completing WhatsApp business-number
registration, connecting its sender and verifying delivery are also required
for the requested full functionality. The UnlikeOtherAI team's production
number is now registered in Meta; actual sending remains outstanding. The
user also requires [managed WhatsApp onboarding](2026-11-05-managed-whatsapp.md)
with Twilio and UOA team credits, so customers can connect their number from
Clients without configuring a developer app, credentials or webhooks.
Verification is recorded in
[the Outbox testing guide](../testing/clients-outbox.md).

## What it is for

A person asks an agent to do outreach work without sending anything on its
own: "find the pubs within ten miles of the brewery and write each one an
introduction". The agent researches every pub and prepares a message for
each, written for that pub. Those messages wait in the Outbox. A salesperson
reads each with the agent's reasoning and evidence above it, changes a word
if needed, and presses Send — or sends it back to the agent with a note, or
skips it. Nothing leaves until a person presses Send.

An agent that *was* told to send on its own sends as it does today; the
Outbox holds only what an agent prepared for a person to send.

## Where it lives

- **Home:** Clients › Outbox, a sidebar section **above Inbox** — what the
  team is about to send sits over what customers wrote. Its rows are the four
  lists below; To review and With the agent carry a count. When more than one
  request has messages waiting, a Requests heading lists each with its count,
  so a reviewer can finish one before starting the next.
- **Doorways:**
  1. When an agent finishes preparing, it posts one card in the conversation
     the request came from: "Prepared 486 messages for *Pubs within ten
     miles* — review them in the Outbox", linking to the list narrowed to
     that request. One card per request, never one per message.
  2. A sent message's Inbox conversation shows where it came from ("Sent
     from the Outbox — why"), as `OutreachConversationChip` does for an
     outreach batch, linking back to the answered item and its evidence.
  3. The sent item links forward to its Inbox conversation (built in the
     design: "Open the conversation").

## The four lists

| List | Means | What a person can do |
| --- | --- | --- |
| To review | Prepared, waiting for a person | Edit, Send, Send back, Skip |
| With the agent | Sent back with a note, being rewritten | Read it and the note |
| Sent | Left through the team's channel | Open the conversation |
| Skipped | Will not be sent | Move it back to To review |

A rewritten message returns to To review marked **Rewritten**, with the
reviewer's note above the new words, so the change is checked rather than
trusted.

## One message, top to bottom

1. **Header** — who it goes to (the business, else the person), the channel,
   and which agent prepared it when.
2. **Status notice** — only when there is news: just sent the previous one,
   rewritten after a note, with the agent, sent, skipped.
3. **Why this message** — the agent's reason in its
   own words; what it found, each fact pointing at the evidence it came from;
   and the evidence. It folds to one line and the choice is remembered per
   browser, so a reviewer who has read a hundred can go straight to the words.
   The sending account and recipient remain above this fold, visible when the
   reasons are hidden.
4. **Evidence** — references, never copies: a document, a dashboard the agent
   built, a web page, a contact, a conversation, a research report, a file.
   Each opens where it lives; a web page opens in a new tab.
5. **Message** — edited in place while it waits (subject and text for an
   email; text with a character and SMS-part count for SMS and WhatsApp).
   A changed message says it differs from the agent's version and offers that version.
6. **Answers** — Skip, Send back to agent…, and Send, last and strongest, in
   the same place on every message. Answering opens the next message in the
   same list, and the next one says what just went: "Sent to The Crown &
   Anchor.", with a link to that message's Inbox conversation. The receipt
   remains available when the last message leaves the queue.

**Send back** asks "What should change?" (required). When the same request
has others waiting it offers to send the note with all of them, because
"don't quote the price" should not be typed four hundred times.

## The model the screens take

`admin/src/components/features/comms/outbox/outbox-model.ts` holds the shapes
(`OutboxItem`, `OutboxEvidence`, `OutboxRequest`) and the pure decisions
(criteria from the address, the next item after an answer, whether a message
was edited). They are the screen's shapes, not a wire contract; the API maps
its records onto them. `OutboxScreen` takes the items and one set of actions
per item (`onChange`, `onSend`, `onSendBack`, `onSkip`, `onRestore`).

## Storage, authority and delivery

`ClientsOutboxRequest` binds one preparing agent, original conversation,
requesting person and selected team. `ClientsOutboxItem` keeps the original
agent wording, current reviewed wording, referenced evidence, revisions,
reviewer notes and provider send key. Only stable user IDs are retained;
reviewer names are hydrated through the live identity directory.

`clients_outbox` has `prepare`, `read` and `rewrite` operations. Preparation
requires a live human request and their responder/manager grant on the
selected team's active email/SMS endpoint. Up to 100 individually written
messages can be appended per call; stable per-request item keys make replay
idempotent. Appending updates the one conversation doorway card. Reading is
paged and marks which items this wake may rewrite. Rewrites take up to 100
individually written revisions per atomic batch, so a large request does not
need one tool call per recipient. Every item must carry the exact send-back
wake and current revision; a conflict rolls back the batch. Another turn
cannot silently replace a person's reviewed words.

All human writes compare the displayed revision and state. Send freezes the
wording and one attempt key before entering the existing email/SMS sender;
that sender rechecks both the person's channel grant and the frozen attempt
immediately before dispatch. Concurrent Send, edits and bulk send-back cannot
reopen a dispatched item. No agent operation sends or approves an item.

The API recovery sweep reconciles interrupted attempts from the existing
`CommsMessage`/mailbox send receipt. A stale attempt with no dispatch becomes
retryable; uncertain delivery remains read-only and links to the Inbox.
Its row says **Delivery unconfirmed** and its warning explains why Send and
editing are unavailable. An open item returned by the agent moves to To review
without closing it, and refreshes the list and counts.
Recovery never calls a provider. Failed or incomplete rewrite turns retain
their note and messages and offer an explicit new request to the agent.
SMS credit refusals retain the authoritative code and reuse the shared billing
recovery notice; a reload never turns an exhausted balance into an ambiguous
provider failure.
After a refused Send the reader refreshes its frozen attempt's revision before
allowing a retry, while retaining the person's reviewed wording.

Prepared words are visible to the account's reviewers. The existing team-write
source gate refuses copying restricted source content into this shared queue;
an evidence link does not widen its resource's own audience.

Internal evidence references are checked through the resource's usual read
predicate. Include `resourceId` and the actual Nessie `href` when preparing
one. A reference the reviewer cannot open stays listed with an unavailable
notice. Findings and the evidence list share the same reference link.

## Product decisions

- **Not an approval list.** The approval standard has no list of approvals
  ([approval gating](../approval-gating-spec.md#2-core-rules)). An Outbox item
  is not an approval request: it is a prepared message a person sends from a
  work queue, as they reply from the Inbox. Do not create an `approvalGate`
  per item; the doorway card above is the conversation's only trace.
- **Scope.** Items belong to the selected team. The reader is anyone in
  the team who may reply on the sending account, plus the person who made the
  request. Narrowing within that is an explicit filter (request), never a
  session default ([team model](../standards/team-model.md#the-team-is-the-data-boundary)).
- **Sending** goes through the existing Clients send path for the account, so
  the message lands in its Inbox conversation and the conversation's
  delivery, signature and translation rules apply unchanged.
- **Sent back** re-enters the preparing agent as a run in its request's
  thread, carrying the note and the current words; "send with all waiting"
  is one run over the set, not one per item.
  The reviewer must also be able to read the original conversation; a
  sending-account grant never opens another person's private conversation.
- **Evidence** is stored as references (kind, title, detail, address). The
  reader of an item may not be able to open everything it references; the
  evidence row must then say so rather than disappear.
- **Relation to Outreach.** An outreach batch is one message to many people,
  approved once. The Outbox is one message per person, each written for them
  and reviewed one by one. They stay separate sections.

## Seeing it

`pnpm --filter @nessie/admin test:e2e:outbox-live` exercises the production
page, facade, API, PostgreSQL store, mailbox sender and agent rewrite writer
against an isolated test database. Its provider transport is synthetic; no
customer is contacted. The guide gives the required environment and checks.

`pnpm --filter @nessie/admin test:e2e:outbox` serves the fixture
(`admin/e2e/outbox/`) and screenshots the list, each channel, each state, a
request filter, the first-time Outbox and the send-back dialog at 1280 and
390 px, then edits, sends and checks the next message opens. Open
`/e2e/outbox/index.html?path=/comms/outbox` on a running admin to click
through it; `state=empty` shows the first-time Outbox.
