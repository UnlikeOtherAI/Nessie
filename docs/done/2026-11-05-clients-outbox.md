# Clients › Outbox

Status: **interface designed, not served.** The screens exist as components
over a typed view model and are drawn by a fixture over invented data. No
route, API, storage or sending exists yet, and production does not show the
Outbox. The next change builds the storage and sending under these screens
and turns the route and menu section on.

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
- **Doorways (to build with the backend):**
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
3. **Why this message** — the recipient and address; the agent's reason in its
   own words; what it found, each fact pointing at the evidence it came from;
   and the evidence. It folds to one line and the choice is remembered per
   browser, so a reviewer who has read a hundred can go straight to the words.
4. **Evidence** — references, never copies: a document, a dashboard the agent
   built, a web page, a contact, a conversation, a research report, a file.
   Each opens where it lives; a web page opens in a new tab.
5. **Message** — edited in place while it waits (subject and text for an
   email; text with a character and SMS-part count for SMS and WhatsApp).
   A changed message says "You changed this" and offers the agent's version.
6. **Answers** — Skip, Send back to agent…, and Send, last and strongest, in
   the same place on every message. Answering opens the next message in the
   same list, and the next one says what just went: "Sent to The Crown &
   Anchor."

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

## Decisions for the backend change

- **Not an approval list.** The approval standard has no list of approvals
  ([approval gating](../approval-gating-spec.md#2-core-rules)). An Outbox item
  is not an approval request: it is a prepared message a person sends from a
  work queue, as they reply from the Inbox. Do not create an `approvalGate`
  per item; the doorway card above is the conversation's only trace.
- **Scope.** Items belong to the selected team. Proposed reader: anyone in
  the team who may reply on the sending account, plus the person who made the
  request. Narrowing within that is an explicit filter (request), never a
  session default ([team model](../standards/team-model.md#the-team-is-the-data-boundary)).
- **Sending** goes through the existing Clients send path for the account, so
  the message lands in its Inbox conversation and the conversation's
  delivery, signature and translation rules apply unchanged.
- **Sent back** re-enters the preparing agent as a run in its request's
  thread, carrying the note and the current words; "send with all waiting"
  is one run over the set, not one per item.
- **Evidence** is stored as references (kind, title, detail, address). The
  reader of an item may not be able to open everything it references; the
  evidence row must then say so rather than disappear.
- **Relation to Outreach.** An outreach batch is one message to many people,
  approved once. The Outbox is one message per person, each written for them
  and reviewed one by one. They stay separate sections.

## Seeing it

`pnpm --filter @nessie/admin test:e2e:outbox` serves the fixture
(`admin/e2e/outbox/`) and screenshots the list, each channel, each state, a
request filter, the first-time Outbox and the send-back dialog at 1280 and
390 px, then edits, sends and checks the next message opens. Open
`/e2e/outbox/index.html?path=/comms/outbox` on a running admin to click
through it; `state=empty` shows the first-time Outbox.
