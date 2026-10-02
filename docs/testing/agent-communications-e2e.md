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
reachable. View the captured exchange and denial screenshots before delivery.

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
`setNavigationStyle` helpers. Supply these persisted records:

- `activeConversation: { id }` in `fixture.dmRoom`.
- `exchanges: [{ id, title, correspondent, brief, result }, ...]`: exactly two
  authorized exchanges with the same topic and different recipient names.
- `otherConversation: { id, channelId, title, roomLabel, body }` in another
  authorized room.
- `openTreeMenu(page, agent)`: the harness's existing phone menu/agent branch
  opener, used only when the Tree doorway is outside the visible layout.

The extension makes no API interceptions. It reads the persisted exchanges
through the existing chat conversation browser, checks full attributed messages
and Back, opens the other room's ordinary transcript, and reaches Activity
through the Tree doorway. Its caller must seed the records through the real
fixture and run it against the integrated API; the mocked source evaluation
cannot establish that result.
