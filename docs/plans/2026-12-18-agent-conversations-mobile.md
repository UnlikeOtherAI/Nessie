# Agent conversations on mobile

This supplements the [conversation design](2026-12-17-agent-conversation-organisation.md).
The agent DM is the home for Ongoing and Chats. The conversation header and its Triggers
tab are the places to move future updates. Existing messages stay where they were.

## The shared library

Use `NessieConversationRow` in SwiftUI, Compose and React Native. The host supplies the title,
preview, timestamp, selection, unread count and translated source and status labels. A project
uses the checklist icon. Read the actual unread count aloud even when the badge shows 99+.
The row has a single activation target. The library gallery shows busy, failed and ordinary
chats. Keep the component proposed pending review of both themes on both platforms.

The library owns message and conversation rows, date and unread dividers, reactions, reply
summaries, sections, notices, loading states, actions and the simple composer. The host supplies
authenticated portraits, cards, rich content and permitted actions. It owns data, routes,
scroll anchors, attachments, dictation and editing. A busy send
keeps its original text. Preserve an unsent draft when the screen is covered. The iOS pod and
React Native workspace use the same library source as the galleries.

## Access and navigation

- Require a one-person DM with one eligible agent. A group, dashboard or external-agent
  room cannot acquire a private list or actions by returning a single agent in the directory.
  Keep the selected team and the owning agent distinct for personal and global agents.
- Verify each named conversation against its room before fetching messages, acknowledging
  reads or opening replies. Use the room ID supplied by the route when calling
  `GET /api/v1/tasks/threads/:threadId/ticket-work?channelId=:channelId`. A different room
  returns 404 even when both rooms are readable. An ordinary thread returns null.
- A room reader outside the project may see work updates even when the conversation record
  is withheld. Check `viewerCanPost` separately for both composers. Show read-only text
  without a project link when the person cannot post.
- A DM participant sees their own sources and completed schedules. The manager controls
  require manager access. A denied optional read clears the corresponding private rows quietly.
  Keep the last successful page during a temporary failure and retry the page that failed.
- New shells declare `conversationSections: 1`. Keep Conversations reachable in Tree mode
  even on older shells without a native tree. Use the existing hosted presenter for unsupported
  tabs. A hosted partial move keeps its explanation through the transition. Dismissal replaces
  only the destination entry. Back returns to the originating tab, including on split iPad.
- Refresh the lists on ordinary messages, replies, reads, disclosure changes and deletions as
  well as conversation updates and reconnection. Ignore responses from a retired team or screen.

## Retries and queued work

A lost response leaves the outcome unconfirmed. Retain the request ID and original payload
through authentication renewal and Back within the same team. Show retained sources on the
first received partial result even if the server processed the request earlier. Dismissal must
survive Back. Clear personal state on a team or account change.

A keyed first message reserves one thread. A retry rechecks the original room and agent
binding and verifies the message ID recorded during insertion. A deleted room or thread never
redirects a retry to a new default. An empty conversation still follows the empty-chat policy.

The worker locks the live agent before the trigger and checks the launch revision before
folding new events into a waiting message. A stale kickoff cannot absorb a newer update.
An executor must win the run claim before committing a subscription choice or a terminal
outcome. Stop takes precedence over setup failure. Keep recorded usage, finish the plan and
close a started stream even when the member should receive no reply.

## Verification

Run the Playwright agent-conversations suite at desktop, tablet and phone widths, the Swift
native-chat and API renewal harnesses, the mobile test suite, and the gallery checks. Exercise
a lost opener and move response, a partial move and dismissal, revoked access, the read-only
ticket thread and an ordinary writable chat. On iPad also check the system Back action and
swipe after leaving a hosted trigger tab. Check VoiceOver and TalkBack on a selected row with
124 unread messages. Database coverage includes concurrent first sends, stale wake retirement,
a rule edit while a run is busy, recovery after Stop and overlapping executor claims.
