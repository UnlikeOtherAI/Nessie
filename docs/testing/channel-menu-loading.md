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

## Request authority

Only explicitly reviewed finite routes set `config.reuseUoaRead: true`;
`GET /api/people` reuses it for its administration check and team directory.
Admission creates a scope only for GET/HEAD without an Upgrade header. The
scope holds the signed canonical `/org/me` answer the request's bounded verdict
came from, and also serves Me's directory and profile when the route reads Me. The conversation
reader still verifies the product link's subject/epoch and resolves current
local team references before reusing the resulting live entitlements for
agent visibility and message/run disclosure.
Admission and the conversation reader use the same server-owned assurance
resolver and UOA transport. A different resolver on the second scoped read
raises `UOA_REQUEST_SCOPE_IDENTITY_MISMATCH`, which made the Personal Assistant
sidebar and other agent lists fail with a 500 after successful admission. The
same transport is carried into the Knowledge viewer.

The opaque scope stays outside response schemas, session claims and jobs.
The actor binding includes actor type/id, effective user, organisation,
selected team and exact UOA identity. Different identities/transports and
retired scopes are refused. `onResponse` retires the scope. A request after
the verdict's deadline checks UOA again, so it observes revocation within at
most sixty seconds. Writes, sockets, streams and unflagged reads keep their own
downstream reads.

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
uses the actual app with a controlled HTTP/WebSocket boundary, five expanded
agents and twenty conversations per agent. It checks cold held reads,
error/retry, stable rows during a realtime-triggered held refresh, More and
conversation opening at 1280×800 and 390×844. `CHANNEL_MENU_EVIDENCE_DIR`
selects the screenshot/result directory. The fixtures contain no production
content or credentials.

Reload snapshot projection belongs to MENU-D in the
[run checklist](../plans/2026-10-16-menu-loading.md). A successful cold/menu
journey does not prove summary restoration before held responses. The final
integrated read-cache suite must prove that separately. The user's original
session-specific miss has not yet been reproduced; existing baseline cache
restoration worked in a controlled diagnostic.
