# Agent memories in the profile

Memories belongs to Admin → Agents → the agent → Memories. The Documents
Finder and the Instructions tab show documents without a Documents/Memories
switch. The profile reuses `AgentLearningPane`, with compact content spacing
and without the configuration Designer.

## Evidence

The screenshots use the actual components with synthetic API responses on
Maxis, headless Chromium, the same default light palette, en-GB, and viewports
of 1280 × 900 and 390 × 900.

- Before: application source `fd8d2847f32399817887cca06802b39214116780`,
  with the final test transport on `c920b72c17`.
- After: application and test source `cbc8123da85ff7e5940d6b4df3b396d6f9e42fb6`.
- Each device has matching Documents, Instructions, Instructions → documents,
  loaded memories, memory detail, shared memories, empty, disconnected,
  loading and error captures. Before memories is reached through Documents;
  After it is reached through the profile's own Memories tab.

## Verification

Maxis passed both phases of `pnpm --filter @nessie/admin test:e2e:agent-memories`.
The final phase checks the profile doorway, URL/reload restoration, route Back,
no memory reads from Documents, no unsupported built-in Memories tab, and a
read-only memory switch for a viewer without change authority. Both widths
have no horizontal page overflow or browser page errors.

`pnpm exec turbo run test typecheck --filter=@nessie/admin --concurrency=2`
passed: 2,878 unit tests, none skipped. Changed-file ESLint,
`pnpm lint:translations` in all seven locales, and navigation surface lint plus
its seven root tests passed. Server code and native app inputs did not change.
The browser proof uses synthetic memory responses; it does not establish
production Remember availability or perform live memory changes.
