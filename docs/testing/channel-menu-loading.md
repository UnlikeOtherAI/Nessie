# Channels menu loading

The Channels tree uses `GET /api/agents/:agentId/conversation-summaries`.
The DM home, conversation browser and cards continue to use the full
conversation record. Both readers call the same entitled selection, search,
activity ordering and cursor implementation. They share the title/channel
projection and ticket/document metadata parser.

The summary contains product identifiers, display titles, room metadata,
last activity, unread counts and ticket/document references. It does not query
message previews, run outcomes or progress. Its query key is
`agentKeys.sidebarConversations(agentId, channelId, pageSize)`, below the
existing conversation invalidation family and distinct from the rich room list.
Cold lists use the shared loading state; initial failures use its retry state.
The fixed New conversation action stays available in both. Successful rows
remain mounted during a background refresh, including a transient failure.
An empty response shows “No conversations yet”, including after a failed
background refresh. New conversation opens the agent’s home in this state.
The home reads its suggested prompts separately. A refusal for those prompts
leaves the room and sidebar conversation lists available.

## Request authority

Selected-team admission creates a scope for every GET/HEAD without an Upgrade
header. When admission had to ask UOA, the scope already holds that request's
signed canonical `/org/me` response; otherwise the first handler read fills it.
Either way one request makes at most one `/org/me`. `GET /api/people` reuses it
for its administration check and team directory, and the conversation, Documents
root/summary and host routes read through it the same way. The conversation
reader still verifies the product link's subject/epoch and resolves current
local team references before reusing the resulting live entitlements for
agent visibility and message/run disclosure. A handler that outlives its
response — a stream or socket — must not read through `requestUoaReadOf`.
Admission and the conversation reader use the same server-owned assurance
resolver and UOA transport. A different resolver on the second scoped read
raises `UOA_REQUEST_SCOPE_IDENTITY_MISMATCH`, which made the Personal Assistant
sidebar and other agent lists fail with a 500 after successful admission. The
same transport is carried into the Knowledge viewer.

The opaque scope stays outside response schemas, session claims and jobs.
The actor binding includes actor type/id, effective user, organisation,
selected team and exact UOA identity. Different identities/transports and
retired scopes are refused. `onResponse` retires the scope. A following
request's handler reads ask UOA again; its admission may rest on a decision
held until UOA's `recheck_by`
([session assurance](../standards/uoa-session-assurance.md#http-request-admission)).
Writes and sockets get no scope and are admitted freshly.

## Verification

With a migrated `DATABASE_URL`, run `pnpm exec turbo run test:menu-loading
--filter=@nessie/runtime --filter=@nessie/team-admin --filter=@nessie/api
--concurrency=2`. The focused gate covers canonical UOA reads, request scope
binding/retirement, real HTTP admission and cold UOA directory refresh,
directory freshness failures, a scoped conversation-summary HTTP read, the
shared rich/summary contract, real
PostgreSQL room audience and a 990-thread cursor/latency fixture. Package
tests remain non-UI and run through Turbo.

Run `pnpm --filter @nessie/admin test:e2e:channel-menu-loading` locally and
headlessly on the assigned worktree ports. It starts its own Vite server and
uses the actual app with a controlled HTTP/WebSocket boundary, four agents
with twenty conversations each and a Personal Assistant with none. It checks
cold held reads, error/retry, an empty list surviving a failed refresh,
stable rows during a held refresh, More and conversation opening at
1280×800 and 390×844. `CHANNEL_MENU_EVIDENCE_DIR`
selects the screenshot/result directory. The fixtures contain no production
content or credentials.

The local headless admin `test:e2e:channel-doc-cache` gate separately proves
reload restoration with all five expanded agent summary reads held on desktop
and phone. It also refuses one obsolete room and checks that other channels and
their summaries remain visible. The unit `test:channel-doc-cache` gate covers
403/404 retirement during a pending mutation without saving optimistic edits.
The same browser gate checks missed document updates after WebSocket reconnect,
transient exact-read recovery and native bridge pull/foreground refresh. These
checks exercise controlled boundaries, not the person's installed session.
The shared cache bounds, live authority and lack of a server delta cursor are
documented in [saved reads](../navigation/content-and-drafts.md#saved-reads-and-freshness).

Cold message history has a separate rendering lifecycle from saved navigation.
`ChannelMessageFeed` mounts its measured transcript only when it has rows or
live content. An empty transcript used to initialize before the first history
read; replacing its zero-sized contents with 55 messages produced a 0.0989
desktop layout-shift entry despite a fixed outer viewport. The initial rows now
mount together and land at the newest message. Thinking, optimistic posts,
liveness and document chips can still mount a transcript without saved messages.

Run admin `test:chat-virtualization`, `test:ui:channel-history` and typecheck
through Turbo, then local headless `test:e2e:channel-history-loading`. The browser
gate navigates from Appearance with no saved reads, delays metadata reads
150–1300 ms, holds a 55-message history, checks its release and then uses browser
Back/Forward to revisit cached history at 1280×800 and 390×844. Set
`CHANNEL_HISTORY_OUTPUT` to the evidence directory; `CHANNEL_HISTORY_BASELINE=1`
records the actual base without enforcing the history-shift assertion. It
records all shifts and separately asserts zero after history release. A smaller
0.0151 phone header-action shift before that release remains separate from the
transcript correction; the shared header is unchanged.
