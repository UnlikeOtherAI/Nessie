# Message reply threads, reply placement, thinking bubbles, liveness

Authoritative standard, moved verbatim out of [`AGENTS.md`](../../AGENTS.md) so
it is read when the work touches reply threads or run reply routing rather
than loaded into every session. `AGENTS.md` → "Architecture" carries the
one-line summary and points here; **this file is the rule.**

## Reply threads (#233)

`Thread` is a conversation *container* (channel → named threads); Slack-style *reply threads* live one level deep on messages: `Message.rootMessageId` (nullable self-FK; replies to replies attach to the same root), with materialized per-root `replyCount`/`lastReplyAt`/`replyParticipantIds` updated atomically via `@nessie/runtime` `applyReplyBookkeeping` in the message-create transaction, and `MessageThreadFollow` per (user, root) with auto-follow on participate (author the root, reply, or be mentioned in a reply) plus explicit unfollow. Reply visibility inherits the container; deleted roots tombstone and keep their replies; "Also send to #channel" posts an inline top-level copy carrying `metadata.replyBroadcast.rootMessageId`. Message-create accepts `rootMessageId` (validated same-container top-level root); list defaults to top-level posts and takes `?rootMessageId=` for paginated replies; realtime adds `message.reply` + `message.reply.meta`. In a room with other people in it, a run triggered by a message replies **into that message's reply thread** by default (root = `triggerMessage.rootMessageId ?? triggerMessage.id`) — a room whose only person is the one talking answers in its main chat instead (see "One-on-one rooms" below) — and thread-following scopes to that reply thread; the legacy DeepWater launcher handoff and external-agent paths stay top-level and byte-identical. **A DeepWater research lives under its research card:** its results, notices and hidden wake kickoffs are posted at `card.rootMessageId ?? card.id` (`deepWaterReplyRoot`), so a woken agent's run answers in that reply thread, because placement follows its kickoff's root. The one exception is a notice about a person's brief that was never launched: the room was never shown it, so it goes top-level to the requester's own Personal Assistant conversation ([deepwater.md](deepwater.md) → "Delivery"). **Where a run replies and what it reads are separate questions, and the reply root answers only the first** (`resolveReplyRootMessageId`): the exchange it names is always read, and the room is read besides. Every run reads its conversation through two windows, one transcript (`loadConversation`): the *room window* is the container thread — its main chat and every reply thread in it, `system` rows excluded — under the step rule (`conversationWindowSize`), and a run with a reply root also reads that root's *exchange window* — the root, its replies, and a main-chat message that answered one of its cards — sized by its own count through the same rule, so a thread returned to after sixty messages is still read whole. The union is deduplicated by id in time order, a `ticket.work` run narrows both windows alike, and disclosure runs once over it. The window is where a run's reading starts, not where it stops: everything that arrives in the conversation after it is appended at the run's next boundary through the same admission and the same labels — extended, never rebuilt ([working-run-messages.md](working-run-messages.md)). Every turn opens with a content-free **thread token**, `#` and the first six hex characters of its root message's id (`worker/src/run/execute/thread-token.ts`): `[#a3f9c1 2026-10-25]` on a top-level message, which is its own root, and `[in #a3f9c1 2026-10-25]` on a reply. The date is the UTC day that message was written (its own `createdAt`), so an old turn from another thread reads as old; a caller with no creation date gets the undated `[#a3f9c1]` / `[in #a3f9c1]` rather than an invented day. A withheld turn keeps its placeholder and no label; a visible reply under a withheld root still names its thread. The label is a function of the message alone — its ids and creation time, never a window or the clock — so it reads the same in every run, window and continuation, keeps the provider's cached prefix matching, and stays valid for a root the window never held. The delivery fact names it too: the answer is posted "inside thread #a3f9c1 of this conversation", or "inside the thread #a3f9c1 that opens under the message you were asked in" when it opens a thread under its top-level trigger. Admin: reply-summary bar under roots and a deep-linkable right-hand thread panel (`/channels/:id/threads/:threadId/replies/:rootId`); how it presents per layout, and how it closes, is the navigation framework's call ([docs/navigation/overview.md](../navigation/overview.md) §7, "The reply thread panel on `split`"). Reply-unread counters (#212) and the Threads inbox (#213) build on `MessageThreadFollow`.

Server-authored rows (`packages/team-admin/src/system-authored-message.ts`) are their
own door beside `createThreadMessage`, because none of a person's send
invariants — idempotency by `clientMessageId`, structured mention validation,
durable mention alerts, "also send to #channel" — apply to a product handoff
prompt, a mirrored external-agent turn, an executor notice, or a card press.
A server-authored reply may still be *addressed*: a DeepWater result or notice
alerts its requester explicitly, in the row's own transaction, with a durable
event key (`createMentionUserAlerts`, see
[user-alerts.md](user-alerts.md)), never by parsing mentions out of its text.
`followedByUserIds` is the caller's own claim about who participated: a live
product-handoff message auto-follows its requester, while mirrored
external-agent history deliberately follows nobody — auto-following two
hundred imported turns would bury the Threads inbox it exists to serve.
Posting *into* an existing reply thread rather than opening one goes through
`createSystemAuthoredReply`, which does the root's materialized
`replyCount`/`lastReplyAt`/`replyParticipantIds` bookkeeping in the same
transaction as the row and follows the *root* (not the reply) with the
caller's `followedByUserIds` — participate-to-follow is a property of the
conversation, and a server-authored notice usually adds nobody because the
people who owe it an answer already follow.

A read acknowledgement's cursor search is bounded, not exhaustive:
`findThreadForUser`/the read-state service (`api/src/services/message-read-state.ts`)
looks at only the newest `READ_CURSOR_CANDIDATE_LIMIT` (200) replies for a
readable one, because only the newest readable reply ever moves the cursor
and a reply panel with thousands of replies used to load every one of them on
every acknowledgement. If that newest page is entirely withheld by
disclosure, the cursor stays at the root — under-marking rather than
over-marking, the safe direction for a read receipt.

**What a reader is shown, the acknowledgement accepts.** `markThreadRead`
decides whether the caller may read the root and the reply with the request's
own admitted authority (`sourceActor`), for the viewer and for grants alike —
the authority `listThreadMessages` and the Threads inbox use. Where sign-in is
UOA's, a viewer rebuilt from the session's identity fields reads as an outage,
so every reply with a disclosure basis was listed as unread and then refused by
`POST /api/threads/:threadId/read` with `404 REPLY_ROOT_NOT_FOUND`; its badge
could never clear. The unread direct-message previews and the inbox's grant
lookups take the same authority. Coverage:
`api/test/mark-read-authority-postgres.test.ts` (in `test:boot-queries`).

Read badges count live, non-self messages that the chat renders; hidden
system kickoffs and deleted rows contribute nothing. Visible ticket-work event
rows remain eligible. The channel, conversation, native push badge and direct-message inbox use
the same cursor predicate (`packages/team-admin/src/message-unread.ts`), including
message-id ordering when reply timestamps tie. Opening the main chat reads its
roots and keeps replies unread; every collapsed reply summary carries its own
`unreadReplyCount` badge, batched with the message page from the same cursors.
Opening that reply panel clears only its badge, including live replies under a
tombstoned root. Successful acknowledgements and
recipient-private `thread.read` events refresh the channel totals, conversation
lists/cards, reply summaries and unread DM inbox together. The headless
`pnpm --filter @nessie/admin test:e2e:unread-badges` evaluation checks chat reads,
sibling reply badges and Classic/Tree conversation lists on desktop and phone.

**Every count has somewhere to be seen.** A room's count covers every thread
in it, so each place that can hide a room says what it hides:

- A folded section of the Channels menu (Starred, Projects, Shared channels,
  Direct messages) shows the total under it, as a folded project does
  ([sidebar menu](../plans/2026-09-28-sidebar-menu-component.md)).
- A starred agent's row carries its DM's count. Starred is the only row that DM
  has — Direct messages leaves starred rooms out — and the row used to carry no
  count at all.
- The section buttons (rail, phone tab bar) carry the section's count, from the
  same function as the app icon's total
  ([native shell](../navigation/native-shell.md), `nessie:attention`).
- In a room, the Chats tool carries the unread of the room's conversations
  other than the one on screen (`unreadInOtherConversations`, read by the
  dock's existing per-agent watcher). A room whose main chat is empty can still
  hold seven unread in its agents' conversations; that tool is where they are
  listed.

**A whole room is read in one press, and so is Threads.** "Mark as read" sits
in the "⋯" of a channel, direct-message, agent and project row of the Channels
menu (a project's marks each of its channels) while the row has something
unread, and in the room's header. It is `POST /api/channels/:channelId/read`
(`api/src/routes/channel-read.ts`, `api/src/services/room-read.ts`): inside
the selected team, every thread of the room the caller may open
(`listReadableChannelThreadIds`) has its roots read, then each reply thread
still holding unread (`loadRootsWithUnreadReplies`) is acknowledged through
`markThreadRead` with the request's own authority, so a reply the person may
not read stays unread. Threads' header carries **Mark all read**,
`POST /api/threads/activity/read`, which acknowledges what the inbox's own
read model lists as unread. Both are bounded per call (50 threads, 100 reply
threads), answer `{ complete, threadIds }`, and publish one recipient-private
`thread.read` per thread they touched, without a `rootMessageId`, which the
admin now reads as "this thread changed" rather than dropping. The admin asks
again while a call stopped at its bound and still read something, five calls
at most. Coverage: `api/test/room-read-postgres.test.ts` (in
`test:boot-queries`) and the `test:e2e:unread-badges` room and Threads cases.

**A room's conversations are findable from its main chat and on a phone.** The
tool dock's per-agent watcher runs on every layout now, so its count
(`unreadConversationTotal`) also stands on the header's Chats tool on a
single-column layout (a `badge` on the header action and the native bar item)
and, while the room's main chat is on screen, as one quiet line above the
composer — "2 unread in this room's chats", with **Show chats** opening the
list (`ConversationsUnreadNotice`).

**Reading is seeing, in front of the person.** The open conversation is
acknowledged when its newest message has rendered *and the page is visible*
(`useThreadReadMarker`, `useDocumentVisible`): a conversation left open in a
background tab used to clear every badge the moment a message arrived. A
Threads inbox card is acknowledged when the end of its replies is on screen in
a visible page (`useSeenInForeground`), without a press; **Mark read** remains.
Under **Unread only**, a card read during the visit keeps its place until the
filter or the page changes (`holdReadThreadCards`), so the list does not move
under the person reading it. An acknowledgement the server refuses is not asked
again for the same newest message — the read marker's effect runs on every
render, and without that a refusal repeated for as long as the conversation
stayed open.

**Counts do not depend on the notification setting.** The stream subscription
that refreshes the channel list on `message.new`/`message.reply` follows the
session; turning notifications off only silences the banner
(`useMessageNotifications`).

## Container threads as conversations

The Threads inbox pages followed activity in SQL and hydrates message bodies
only for that page. Private-message admission is bound to the preflight
message's disclosure scopes, sources, agent and channel. A newly private reply
or changed disclosure record cannot contribute a preview, reply count or
unread count using earlier admission. Page hydration repeats the current room
and disclosure checks using the request's admitted human authority. If a
selected message loses access, the read retries once; continued changes return
HTTP 409 so a later read can recover without exposing stale content.

A `Thread` whose `agent_id` is set is a **conversation with that agent** — a
second, isolated context inside the same room, with its own model window, its
own run slot and its own title
([docs/plans/2026-09-08-agent-conversations.md](../plans/2026-09-08-agent-conversations.md)).
The room is still the audience: a conversation is readable by exactly the
people who can read its channel, so there is no ACL of its own, and the General
thread of a room keeps `agent_id NULL` and is not "with" anyone.
`startedByUserId` records who opened it, which is what the rename door reads.

**Titles.** A conversation opened empty carries the placeholder until somebody
speaks. The first top-level `user` message in a thread with `agent_id` whose
title is still NULL names it at once with its own first line, clipped to
`CONVERSATION_TITLE_MAX_WORDS` (8) words and 80 characters
(`nameConversationFromMessage` and `deriveConversationTitle` in
`packages/team-admin/src/conversation-title.ts`, the one helper
`startAgentConversation` uses too; reported once on that send's 201 as
`conversationTitle`). That is the interim title: the same transaction enqueues
`conversation.title` (keyed on the message), and the worker
(`worker/src/control/conversation-title.ts`) asks the shared model for a name
of four or five words from that one message — a summary of the topic, never
its opening words — with room for the model to reason before it answers (a
300-token cap left the reasoning model no answer, so every title stayed the
copied line), clips it the same way, and swaps
it in only while the interim title still stands — the guard is the title
itself, so a rename made meanwhile wins. A conversation started *with* its
first message (the home's suggestions, `POST …/conversations` with `message`)
was named at creation and enqueues the same job when that message lands.
With no model, no session identity where Ledger signs, or an answer that is
not a title, the interim title stays. So does a conversation with an agent on
a model on somebody's own computer — its own pin, or a built-in's private
choice for the person who started it (`agentAnswersOnLocalModel`): the shared
model is a cloud one, which would move that conversation off the computer and
spend credits on work that is otherwise free. Every title change — the model's and a
rename — publishes the content-free `conversation.updated` on the room's
channel scope (`publishConversationUpdated`), so an open header and the agent's
lists refetch it through their own entitled reads. After that only the person
who started it or someone who can manage its room may rename it — the doorway
is the conversation header's **Rename** action
(`admin/src/components/features/channels/rename-conversation.ts`). A title a
person types is theirs: nothing replaces it, and it is bound by length alone.
The assistant's `agent_conversation_start` names its conversation from its
opener with the same helper and asks for no model title.

**Previews.** A conversation's `lastMessagePreview` is the newest message *this
viewer* may read — `resolveDisclosureViewer` + `viewerSatisfiesBasis`, the same
predicate `listThreadMessages` withholds a feed row with — so a newest message
whose basis the viewer does not satisfy contributes null rather than an older
readable line, and grants are deliberately not consulted, which makes a preview
strictly more closed than the thread it quotes.

**The list rule**, stated once and implemented once in
`listAgentConversationsForUser` (`packages/team-admin/src/agent-conversations.ts`):
a thread is in agent X's list for viewer V when it passes
`buildViewerThreadWhere(V)` — the extracted predicate `findThreadForUser`
itself is now written on top of, so the read-state service, the list and the
start door cannot disagree — **and** either `thread.agentId = X`, or it is the
General thread of a channel holding an `agent_bindings` row for X whose
`principalUserId` is `NULL` or equals V. The second arm is what puts the rooms
an agent merely works in on its list (they are conversations too); the
`principalUserId` clause is what keeps one person's Personal Assistant presence
in a shared room out of another person's list. A conversation is listed only
once something has been said in it (any message — the same structural fact the
start door calls empty): the one "New conversation" just opened is shown only
to the person standing in it, as the first row of every list on their screen
(`unlistedStandingConversation`, `AgentConversationList`), and leaving it is
what makes it go. It is not deleted — the start door hands the same thread back
to its owner's next bare start. X itself is resolved as
`{ id: X, organizationId: { in: [tenant, null] } }` rather than through
`isAgentAccessibleToActor`, which refuses every system-managed agent and would
404 the assistant in its own DM; an agent the viewer cannot otherwise see
(`isAgentVisibleToUser` false) is a 404, so an id never confirms an agent
exists.

**The structural-address rule.** A top-level `user` message in a conversation
engages that thread's agent the way a message in its DM does — placement
`thread` in a shared room and the main chat in a one-on-one one, no
engagement judgement, no model call — decided in
`resolveConversationDecisions` (`worker/src/run/orchestrate.ts`) beside the
existing system-DM branch. That is what lets a conversation be started empty
and still be answered by its first message. It is keyed on structure only:
`thread.agentId` (a column), a top-level trigger (a message inside a reply
thread is a side discussion and keeps today's behaviour), the agent still being
bound to the room, and **`role === 'user'`** — the same anti-loop bound
`decideAgentEngagement` states, so an assistant-authored turn inside a
conversation engages nobody and two agents cannot talk each other in a circle
inside one. Other bound agents engage only when explicitly @mentioned, composed
in through the ordinary `resolveMentionedAgentDecisions` rather than a second
resolver.

**The `agentId: null` pin.** Every resolution of "the channel's thread" now
carries it, because a conversation created before a room's General row would
otherwise be mistaken for it:
`packages/team-admin/src/channel-records.ts` (`ensureDefaultThread` and the
channel-record read), `api/src/services/channels.ts` (the list's
`defaultThreadId`, which keeps meaning the General thread),
`worker/src/control/channels.ts` and
`worker/src/run/pa-tools/message-destination.ts`. `Channel.unreadCount` and
`Channel.lastMessageAt` are the opposite: they read **every** thread of the
channel the viewer can see, so the sidebar still says "something new here" when
the new thing is inside a conversation, and an agent DM whose talk is all in
conversations counts as started and stays in Direct messages — it is also the
agent's own doorway (`isStartedConversation`).

**The doors.** `GET`/`POST /api/agents/:agentId/conversations`,
`PATCH /api/threads/:threadId` (rename; refused for a General thread with
`THREAD_TITLE_FIXED`) and `GET /api/threads/:threadId/conversation`, all in
`api/src/routes/agent-conversations.ts` and all UUID-guarding the path id
before it reaches a `uuid` column. The assistant reaches the same functions
through `agent_conversation_start` / `agent_conversations_list`
([personal-assistant-tools.md](personal-assistant-tools.md)), and every agent
can point at one with `conversation_reference`; what those write is the
`metadata.conversationRef` doorway ([agent-cards.md](agent-cards.md)). The
browser proof is `admin/e2e/agent-conversations/`.

**Agent communication history.** The DM's existing conversation browser lists
all conversations and agent exchanges the caller may read in the selected team.
An exchange row names the other agents beside its topic, so exchanges about
the same topic remain distinct. A row outside the current DM names its room; choosing an ordinary conversation
opens the existing chat. Historical specialist briefs and peer requests open a
read-only exchange, rendered by the same chat feed with each sender's name,
full text and time. Copy is available; projected messages have no reaction,
reply, edit or delete actions. Activity's Conversations section and the existing
Conversations tool reuse this same list. Direct history links open a clean history
page with the agent's name, Back, search and this same browser. The Channels menu
lists the DM's own conversations without a separate history link. History excludes empty
room placeholders and administrative status/designer panels.
No second DM panel or new agent tab is added. Search and Show more reach the server's authorized history. Hidden
system instructions remain outside this view. Exchange Back returns to the
originating screen; a cold link returns to this clean conversation history.

**Navigation style.** Where the DM's list lives is the reader's choice
(`User.preferences.navigationStyle`, made in Appearance; absent is Classic;
[the plan](../done/2026-09-29-navigation-style-preference.md)). In **Tree** an
agent DM is the parent of its conversations in the left navigation tree; in
**Classic** its row is a plain row with nothing under it and the DM lists its
conversations itself, as described below. Never both: the same list twice is
the duplicate surface Rule zero refuses. The one row that keeps its tree in
Classic is a product assistant's (`treeInClassic`): a room cannot place it, so
its DM page resolves no agent and draws neither the column nor the home, and
the tree is the only doorway to its conversations and to a new one. The
converse is a group DM of people and one agent (`conversationListStyle`): the
menu lists it among the groups, with no agent row that could carry a tree, so
its page keeps its column or section in Tree too. The sidebar tree remains **the DM's own conversations**: it asks for one room (`GET /api/agents/:agentId/conversations?channelId=`,
`listAgentConversationsForUser`'s `channelId`), so the rooms the agent merely
works in — the second arm of the list rule, a `#random` it posts jokes to or a
channel since retired — never appear under the DM as if they were
conversations, and neither does a conversation with the agent held in another
room (that room's Conversations tool lists it). A room-scoped list names the
room's General thread only once something has been said in it: it is there so
the DM's older messages stay reachable, and an empty one would only be the
room's name posing as a conversation. The tree opens with what was said in
the last two days — never fewer than three rows, never more than fifteen
(`initialTreeReveal`, `sidebar-tree-window.ts`) — and, when more exist, a
**Load more** row adds ten to whatever is shown, in place, as often as it is
pressed (`loadMoreStep`). The list is read fifteen rows a page
(`SIDEBAR_TREE_PAGE_SIZE`, so opening a row is one read), and a press that
reaches past the rows loaded asks for the next page. "The last two days" is
measured from when the row was opened, and the window follows what the list
holds until Load more is pressed, then holds; closing the row forgets it. Until
the DM holds a conversation the tree is its **New conversation** row alone,
and that row leads to the DM's session home instead of opening an empty thread
— the home is where a first conversation starts; standing on it already, the
press goes nowhere. Selecting a tree child or **New conversation** from the
Channels menu carries that menu as its return address. Back and the edge swipe
return directly to the menu on a phone, even when the menu was opened over an
Agent detail or another conversation; the desktop and iPad history controls
use the same return address. The agent row does this too when **Start with the
latest conversation** opens the latest thread. Conversations opened from the
room itself still return to the room. An empty list is an empty page, never a
404, for any agent the reader
may be told exists: `listAgentConversationsForUser` and `startAgentConversation`
ask one question (`isAgentVisibleForConversations` — the agent entitlement, or
the caller's own DM with the agent), because the entitlement alone refuses
every system-managed agent and a Personal Assistant DM nobody had talked in
once read "Couldn't load these conversations". In Classic, once it holds a
conversation the DM lists them on every one of its routes, as a column on the
left where the conversation keeps a readable width beside it and otherwise as
its first section, Conversations, which the home opens on — one component,
`AgentConversationBrowser`, with New
conversation, a server-side search (`?q=`) and 30 rows a page
(`isConversationsColumnShown`, `isConversationsTabAvailable`). In Tree the page
draws neither, at any width: the list is under the agent in the menu, which is
how the reader got there. Tree has no search of its own — the
column's `?q=` search is Classic's — and Load more reaches every conversation.
The placement rule, the search and its
disclosure boundary are in the plan's "The agent DM's own column"
([2026-09-08-agent-conversations.md](../plans/2026-09-08-agent-conversations.md)).
The column and the section reuse `AgentConversationList` (`roomId`) and the
tree reads the same rows through `useAgentConversationRows` (`limit`,
`pageSize`), so what is listed and in what order cannot differ; all of them use
the access scoped query. Selecting the agent's bare DM opens its session
home — a message box that starts a conversation, and example requests — and
selecting a child opens that exact thread. The existing Conversations tool remains a doorway inside
shared rooms, where agents do not have a dedicated DM row in the sidebar, and
it still lists every room's. In an agent DM the Conversations rail, phone
header action and info action are hidden; Browser remains available when the
agent has that grant.

**Where the agent's entry lands.** Once the DM holds a conversation, the
home's bottom-right switch, **Start with the latest conversation**, is the
reader's own choice for that DM,
stored on their membership beside `muted`
(`channel_members.start_with_latest_conversation`, projected as
`ChannelRecord.startWithLatestConversation`, written by
`PATCH /api/channels/:channelId/conversation-start` through
`setConversationStartForUser`, which refuses a room with no agent in it). On,
pressing the agent's sidebar entry — every layout's, the phone's list
included — reads that choice afresh from the team's Channels API, then opens
the DM's latest conversation instead of its home: the first row of the DM's
own list, asked for afresh and skipping a ticket's or a
document's thread (`useAgentDmEntry`, `useLatestAgentConversation`), as one
page of fifteen under a key of its own (`agentKeys.latestConversation`), so a
list a reader has paged deep is never re-read page by page for the press to wait
on. With nothing said in the DM yet it opens the home. Pressed while already in that
DM, the entry opens the home, which is where the choice is unmade. A menu
selection returns to Channels with one Back on every layout, including when
the setting opened the latest conversation. Only the newest press navigates,
so a slow answer never pulls the reader back from somewhere they went since.

### The home's message box

The home starts a conversation with the conversation composer, not a button:
what a person writes there is the first message of a conversation that does
not exist yet (`AgentSessionHome`, `ConversationSurfaceComposer`). It is the
workspace's one composer with its send handed to the home
(`useChannelComposer` → `deliver`, `composer-delivery.ts`,
`useAgentSessionHome`), so the draft, files, mentions, dictation, credential
capture, oversize paste and retry are the ones every conversation has.

- **Two doors, both existing.** Sending calls the bare start
  (`POST /api/agents/:agentId/conversations` with the DM's `channelId`), which
  hands back the person's still-empty conversation rather than stacking a
  second, and then the thread's own `POST /api/threads/:threadId/messages`.
  The opener therefore carries whatever a message can — files, mentions, a
  goal — is named by the same first-message rule (see "Titles"), and has one
  idempotency key. The start route's own `message` field carries text only
  and is no longer used by the home. A suggestion is sent the same way, and
  leaves whatever is typed in the box alone.
- **A retry is the same message in the same conversation.** The conversation
  the start opened is kept with the attempt before the message goes
  (`sendAttempt.threadId`, stored with the draft), so Retry — after a reload
  too — says it there instead of opening another.
- **Nothing typed is lost.** A start that fails has said nothing anywhere, so
  the words stay editable with the reason above the box
  (`MessageNotSentError`). Only a message whose answer was lost locks into the
  composer's "could not confirm … Retry". The conversation opens after the
  composer has let the sent draft go, so coming back to the home never finds a
  sent message waiting to be sent again. The unsent first message is the
  home's own draft (`draft:agent-home:<channelId>`), never the General
  thread's.
- **Where it stands.** With room it stands open in the middle of the page, a
  little above the centre, and takes the caret when the page opens on a fine
  pointer; standing open means focus and blur move nothing under it. On the
  single-column (phone) layout it is the surface's bottom composer, one line
  at rest like any chat's, and is never focused on arrival, so the keyboard
  does not cover the page.
- **What it leaves out.** A research brief, Run on a computer, a browser and a
  lease chip each act on a conversation that exists, so the home's box does
  not offer them; they are in the conversation's box a moment later.

## One-on-one rooms

Reply threads keep an exchange from interrupting the other people in a room. A
**single-person room** — a DM whose only member is the person talking
(`isSinglePersonRoom` in `packages/runtime/src/one-on-one-room.ts`:
`channel.type === 'dm'` and one `channel_members` row), which covers the
Personal Assistant's DM, a global agent's home, a private agent's home, a
shared agent's per-person DM and every conversation inside them — has nobody to
interrupt, so its answers go to the **main chat**. Standard channels, DMs
between people, group DMs and conversations in shared rooms keep the default
above. A turn written inside a reply thread still continues there in every
room: `resolveReplyRootMessageId`'s in-thread rule outranks any placement.

When the room also has exactly one agent (`isOneOnOneAgentRoom`; an
external-agent DM is excluded because every turn is proxied to its own
product), each message is structurally addressed to that agent, so **Jev**
decides *how* it answers, in one evaluation before the run — the bubble
anchors where the reply will land from its first thinking token
(`judgeOneOnOneTurn` in `packages/runtime/src/one-on-one-decisions.ts`, called
from `decideOneOnOneTurn`):

- **response** — `reply`, a written answer; `act`, do what was asked with the
  agent's tools, where the run is told no written reply is owed and to answer
  with a bare ✅ when done — not silence, which the loop reads as a failed
  provider and asks again — and the platform turns an answer with nothing worth
  reading into a ✅ on the person's message, in the run's own commit
  (`isMarkedDone`); or `acknowledge`, a reaction only — 👍, 🎉 or ❤️ — and no
  run.
- **earlier** — whether the message goes back to one of the recent top-level
  messages above the immediate exchange (the two newest are skipped, because
  that is where a reply already sits; at most twelve are offered), and which.
  Never asked for a message inside a reply thread.
- **offer_answer / offer_exact** — asked only when the message right above is
  the agent's own open card with prepared buttons that this person may answer:
  which button the words take, and whether they take it exactly as offered.
  Both at 0.95 or more resolve the card with this message as its answer, and
  the run executes that button's prepared call before the model is asked
  anything ([agent-cards.md](agent-cards.md) → "A prepared button runs its
  call").
- **reference** — how the answer points there: `mention`, in the main chat and
  in words; `link`, in the main chat with `metadata.messageRef` drawn as a chip
  that jumps to the earlier message (`MessageRefChip`, resolved from the
  reader's own feed, never a copy kept on the reply); or `thread`, posted in the
  earlier message's reply thread (the rule after the in-thread one in
  `resolveReplyRootMessageId`).

Every choice below 0.8 falls back — to a written reply, no earlier message,
`mention`, 👍. No judgement at all — no Ledger evaluation client, an evaluation
that failed or took longer than four seconds, a pinned snapshot that no longer
names the room's agent — leaves the room its structural answer: the system-DM
or conversation rule, or for an ordinary agent DM a written reply by its one
agent, placed in the main chat (`answerInMainChat`). The engagement model is
never asked in a one-on-one room: it may choose silence, and a message there
is always the agent's to answer. A typed answer a concurrent delivery claimed
for a card while this one was judging is still owed its card's run, whichever
judgement won the pin (`resolveCardResponseDecisions` is asked again after
the judgement). Nothing is posted about a missing
judgement; a notice on every message of a private chat would be worse than the
plain answer it replaces.

The judgement is pinned once on the trigger's `Message.channelDecision`: a
`ChannelDecisionSnapshotSchema` with `policyFingerprint: 'one-on-one'`, no
authorizer, and the lineage of every turn Jev read exactly as the transcript
would admit them (`conversationTurnLineage`) — so a redelivered decide job reads
it back instead of judging again, and the run admits what its plan was derived
from (`admitTriggerMessageLineage`). The run reads its plan from that snapshot
(`readOneOnOnePlan`, `worker/src/run/execute/one-on-one-plan.ts`) and is told
what the message goes back to — quoted only from its own admitted transcript —
and whether no written reply is owed (`buildOneOnOnePlanBlock`, behind the
clock). The Personal Assistant's `agent_conversation_start` places the target's
answer by the same rule: the main chat when the destination is the requester's
own room.

## Reply placement + thinking bubbles

([docs/plans/2026-08-05-agent-thinking-bubbles-and-reply-routing.md](../plans/2026-08-05-agent-thinking-bubbles-and-reply-routing.md)): where a run's reply lands is decided **before** the run starts — engagement decisions carry a model-judged `replyPlacement` (`thread` = answer owed to the asker's exchange; `channel` = standalone message to the room; @mentions stamp `thread` and system DMs `channel` structurally, and a one-on-one room takes Jev's placement or the main chat — never content heuristics) persisted on `Run.replyPlacement`; `resolveReplyRootMessageId` (`worker/src/run/execute/reply-placement.ts`) applies it after the DeepWater-handoff/external-agent/PA-delegation carve-outs and persists the resolved anchor on `Run.replyRootMessageId`. While a run thinks, a per-run `ThinkingRecorder` coalesces visible reasoning deltas (2 KiB/250 ms) plus tool-activity lines into durable `run_thinking_chunks` rows, each also published on the thread SSE stream with its chunk id (`stream.reasoning` / `stream.thinking.tool`; `stream.start` now carries the reply anchor, and `stream.done` is always published last). A tool line can be rewritten in place — the same row, republished under the same chunk id — so a call that watches something for minutes (a coding-session wait) keeps one current line rather than one per look, and still names the ToolCall its call became (`ThinkingRecorder.replaceToolLine`); the admin replaces that entry where it stands (`appendThinkingEntry`). The admin renders a dashed, full-width **thinking bubble** with a live thought ticker (one row — name, the latest line truncated, its Pause and Stop — on a `split` layout and always in the compact marker; two ticker lines under the name for the full bubble on a phone, `single`) wherever the reply will land — bottom of the channel feed for top-level replies; compact under the root row plus full bubble in the thread panel for threaded ones (reply text streams only where the reply will land) — and clicking it opens a centered thought-process dialog that streams live and merges the durable log (`GET /api/threads/:id/thinking` bootstrap for mid-run joiners, `GET /api/threads/:id/runs/:runId/thinking` full log, both thread-visibility-gated; `stream.*` stays excluded from SSE backlog replay). The dialog always reads the full log, and again each time another tool line is known to have returned, because only the full log carries a tool line's screenshots: the recorder names the `ToolCall` a line became once its call ends (`run_thinking_chunks.tool_call_id`), and a line whose call returned a local program's images carries their refs, drawn as thumbnails under it ([executor-local-mcp.md](executor-local-mcp.md) → "People see a call's screenshots where they read the call").

**The thought process outlives the run.** Every message a run writes into its
own thread records the run that posted it (`metadata.postedByRunId`, stamped by
`createAgentMessage`: the reply, a stop, pause, failure or waiting notice, a
card; the rolling watch line names the sweep whose words it holds). So the log
stays reachable from the reply it posted once the bubble is gone: the message's
action strip reopens the same thought-process dialog on its finished record,
read from the full log through the message's thread behind the same two gates,
with the people's rows that directed the run. A run's post into another
conversation records nothing, because that conversation cannot answer for the
run's log; a message written before the record existed has no doorway.

## Liveness (client only, no server events)

The thread SSE reconnect policy lives in `admin/src/facades/threads/stream-retry.ts`: only **403/404** end the loop (the viewer cannot see this thread); every other outcome — 401 mid token rotation, any 5xx, a bodyless 200, a network error — reconnects with equal-jitter exponential backoff (1 s base, 30 s cap) that resets on each established connection. It used to `break` on any non-OK response, which killed bubbles and streaming text for the rest of the component's mount while replies kept arriving over the WebSocket refetch path. Because `stream.start` only fires after queue pickup, the engagement-decision call, a second queue hop, run claim, the admin also shows one **anonymous ambient line** — a translated “Waiting for a reply” label with three muted `.liveness-dots`, no name, no avatar (`liveness-hint.ts` + `useAgentLivenessHint.ts`, `ChannelMessageFeed` `showLivenessHint`) — from the moment the viewer posts into a surface that structurally has an agent (bound agent, PA DM, or external-agent DM). It never names an actor because the engagement decision is model-judged and may decline, and it clears on the first of: a pending stream entry for that surface (the bubble *is* the indicator, so the two are never painted together — visibility is derived during render, not cleared in an effect), a message from anyone but the viewer, a settled agent reaction (`acknowledge`), or 60 s without a new working marker. 👀 is work in progress, not an acknowledgement: it keeps the hint alive until the run bubble or result takes over. Idle renders nothing; the channel feed and the reply panel share the one hook and the one feed component.


The run publishes `stream.start` immediately after its successful execution claim
and working marker, before prompt/plan, toolset and memory setup. Setup failures
use the same terminal stream cleanup as inference failures. A model may post,
continue thinking, and post again: streaming text is retained, and full thinking
bubbles follow all visible reply text at the tail of their surface. The resolved
reply location is also passed to the model as platform context: accepted final
answers are delivered automatically, without a separate send tool. This grants
no authority to change saved schedules or instructions.

Thinking surfaces show readable progress rather than argument JSON. Tool lines
use the tool's display label; full arguments remain on the linked ToolCall for
audit. The worker resolves each line from facts the run already holds
(`worker/src/run/execute/tool-progress.ts`), never by parsing text: a builtin
reads "Using <label>."; a connected app's call reads "Using <app>: <tool>." —
the app is its catalog entry's label and the tool its registry row's `label`
(the server's MCP `Tool.title`, or the name in words, `crm_record_create` →
"record create", until the server sends one); a `tool_catalog` step reads what
it does ("Looking through tools.", "Opening DeepCRM tools.", "Loading DeepCRM
tools.", "Putting tools away."), naming a capability only by the label the
run's catalog gives it, never an id or argument the model passed. Anything
else reads "Working with a connected app.". A delegate sub-agent's reasoning
stays silent, but each of its calls gets a line in the parent run's thought
process, described the same way. The admin draws these lines as they are.
Historical tool lines are presented as action labels, and JSON/code blocks are
omitted from visible reasoning while surrounding prose and screenshot links
remain. Progress prompts request short, human-readable sentences. These are
presentation rules, not changes to tool authorization or disclosure gates.
A message a working run read mid-run is a `message` entry where it read it —
its person's steer, and any other message that arrived in its conversation,
from any thread and any sender, which it read as context
([working-run-messages.md](working-run-messages.md)) — and the bubble, the
compact marker and the panel draw every
such entry as the one fixed line "Reading new messages…"; only the
thought-process dialog shows the message itself, a turn the run was withheld
has no entry, and only a steer gets 👀 in the feed.

For model-judged placement of top-level human messages, an explicitly requested
destination wins over the usual exchange/thread default, including a later retry
that refers to that request. All three room judges use the same guidance (see
[channel decision policy](channel-decision-policy.md#requested-reply-destination)).
The reply panel's root is a separate single-message cache: live reaction mutations
update it alongside channel and reply pages, so its 👀 does not wait for a remount.

Switching reply roots or container conversations retires the panel's transient
state and pending close timer. Root and reply queries use only the requested
identity's cache; a slow or refused root read cannot show the previous root's
card beside the new conversation's replies.

The human **Open conversation** doors on an agent page and Agents list use the
same per-person DM opener as an agent mention (`POST /api/channels/conversations`).
The server resolves the stable DM within the selected team and verifies the
caller's live authority. This permits meeting an entitled newly created agent
without first placing it in a shared room. Named conversation threads start
from that DM's existing New conversation door. The generic
`agent_conversation_start` remains a container-thread operation over existing
permitted rooms; these human doors do not alter its placement authority.

The focused headless renderer proof is
`pnpm --filter @nessie/admin test:e2e:conversation-ui`. It reuses the finance
cards fixture and records desktop/phone required-field focus, human DM success
and refusal, and same-mounted-hook root changes under slow and failed reads.
Its stubbed client proves rendered routing and state, not production DM
entitlement, server persistence, or phone reachability of its external fixture
navigation buttons. Normal server authorization tests retain those boundaries.
