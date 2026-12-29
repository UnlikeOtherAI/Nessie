# Agent communication reader evaluation

The source fixture in `admin/e2e/agent-communications/` mounts the actual
`AgentConversationBrowser`, shared conversation list, registered exchange page,
chat message feed and navigation providers. The browser harness replaces only
the API responses; it does not establish API authorization or durable writes.

Start this worktree's admin dev server on a free, fixed port. No API server is
needed for this fixture. Run headless:

```sh
NESSIE_COMMUNICATION_UI_URL=http://localhost:5467 \
NESSIE_COMMUNICATION_ARTIFACTS=/absolute/durable/evidence/directory \
pnpm --filter @nessie/admin test:e2e:agent-communications
```

The evaluation checks desktop and 390px phone layouts, full brief and result
text with separate sender attribution, Copy without mutation controls,
server search, two recipients for one topic, Show more, Back, denied detail without message content,
recoverable list failure and an empty withheld page whose next page remains
reachable. In both the conversation browser and the Activity list
(`?activity`), the next exchange page fails once. Confirm Try again reuses the
same cursor, the earlier rows stay visible, and a 403 removes them. View the
captured exchange, retry and denial screenshots before delivery.

## Ongoing and communication retries

The following URLs answer API reads entirely inside the fixture and reject
writes. Use `/e2e/agent-communications/index.html` on the central UI.

- With `?sample=retry`, choose Show more below October timetable. Expect
  one Try again, October still visible and the exchange still readable.
  Leave it through a 20-second refresh. Try again stays available and
  loads September once.
- With `?sample=withheld`, the first page has a cursor but no visible row.
  Show more and Try again must still reach September.
  The browser journey adds `&holdPoll` to pause a first-page refresh before
  each press. Each press must request the older cursor immediately. Releasing
  the refresh must leave exactly one September row after the retry.
- With `?sample=refused`, the older read returns 403. Hide October, keep
  the exchange, then recheck the first page before requesting older rows.
  With `?sample=refused-refresh` the first refresh after the refusal fails
  too, even if the page already refreshed before Show more. October must
  stay hidden through that failure until a successful first-page read.
- With `?activity&sample=detail`, open Compare the timetables. Retry the
  failed detail or let the 15-second refresh load the two messages.
  No send control appears.

## Helpers in Activity

The agent page journey (`test:e2e:agent-page`) checks the independent helper
list alongside conversations, failures and the tool log. In the Agent Setup
fixture, open Activity with `page=1&navigation=1&state=helpers-retry&docs=loading`.
Leave the tool log open and select **Retry** by the helper error. Expect
Delivery researcher and Carrier reviewer, each with a single description or
fallback label. The tool log stays open. A successful empty list hides the
whole helper section. The `activity-loading` scene holds the request open.

On iOS and Android, use a synthetic agent with the same two helpers. Refuse
its first `GET /api/v1/agents/:agentId/children`, then retry in Activity.
Check that the other sections remain available and each helper opens its own
agent page. Repeat with a successful empty response and expect no helper heading.

## Conversation history

On iOS and Android, use synthetic conversations with an empty first exchange
page and an older page. Open Advanced → Activity, then Show more. Refuse the
older page once with a 503, retry and open the older exchange. Repeat in
conversation history. Change the search before the previous read completes
and confirm only the new results appear. The iOS `agent-conversations` model
checks also exercise a session change while an exchange read is outstanding.

Integrated verification also needs persisted specialist and peer assignments,
visible updates and ordinary conversations in distinct authorized rooms. Check
that the same user can open them from their active agent chat, that denied
participants and previews never enter the responses, and that a fresh reader
recovers the full exchange. That verification belongs to the real API and
worker fixture, not the mocked browser evaluation.

## Persisted browser fixture extension

`admin/e2e/agent-conversations/communications-history.mjs` exports
`exerciseAgentCommunicationHistory` for the existing real API harness. Invoke it
after count-sensitive cases, using its `fixture`, `gallery`, `goto` and
`setNavigationStyle` helpers and durable `screenshots` directory. Supply these persisted records:

- `activeConversation: { id }` in `fixture.dmRoom`.
- `exchanges: [{ id, title, correspondent, brief, result }, ...]`: exactly two
  authorized exchanges with the same topic and different recipient names.
- `otherConversation: { id, channelId, title, roomLabel, body }` in another
  authorized room.
- `openTreeMenu(page, agent)`: the harness's existing menu/agent branch opener,
  used to check the Channels menu has no separate history link.

The extension makes no API interceptions. It reads the persisted exchanges
through the existing chat conversation browser, checks full attributed messages
and Back, opens the other room's ordinary transcript, and reaches the clean conversation history
through its direct route in Tree navigation. It asserts that designer, run status and empty-room
placeholder content is absent, opens the full exchange there, and returns Back. Its caller must seed the records through the real
fixture and run it against the integrated API; the mocked source evaluation
cannot establish that result.

The existing real-stack harness invokes this extension after its count-sensitive
cases. Its focused mode seeds the ordinary agent/rooms and durable delegation
records without the unrelated Personal Assistant cases:

```sh
NAV_E2E_API_PORT=5476 NAV_E2E_ADMIN_PORT=5477 \
NESSIE_COMMUNICATION_ONLY=1 \
NESSIE_COMMUNICATION_ARTIFACTS=/absolute/durable/evidence/directory \
pnpm --filter @nessie/admin test:e2e:agent-conversations
```

Export `DATABASE_URL` for a separate migrated fixture database. The harness
starts and checks its own source API and Vite servers, then stops them and
removes its tenant records. Build the API dependency closure and worker first
through bounded Turbo; no production admin build is needed. Besides browser
reads, the focused evaluation checks the real list includes both exchanges and
an outsider receives 403/404 without the private brief.

For the Tree navigation return journey, set `NESSIE_TREE_RETURN_ONLY=1` on the
same command. It seeds one spoken conversation, opens its menu row at desktop,
tablet and phone widths, returns to the Channels menu using both app and
browser Back, then checks entry from another room and **Start with the latest
conversation** at the same three widths. It saves screenshots
under `e2e/screenshots/agent-conversations/tree-menu-return/`.
