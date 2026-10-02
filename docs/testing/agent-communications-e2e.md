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
server search, older exchanges, Back, denied detail without message content,
recoverable list failure and an empty withheld page whose next page remains
reachable. View the captured exchange and denial screenshots before delivery.

Integrated verification also needs persisted specialist and peer assignments,
visible updates and ordinary conversations in distinct authorized rooms. Check
that the same user can open them from their active agent chat, that denied
participants and previews never enter the responses, and that a fresh reader
recovers the full exchange. That verification belongs to the real API and
worker fixture, not the mocked browser evaluation.
