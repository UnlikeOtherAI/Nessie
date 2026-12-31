---
name: nessie-mcp-models-connectors
description: >-
  Nessie API architecture, horizontal scaling (N replicas, advisory locks),
  outbound egress (safeFetch/pinnedFetch), Paired Agents (Nessie as MCP server),
  MCP connector management, App Store & API apps, DeepWater research, model
  levels & Ledger inference, provider reasoning/thinking, embeddings, personal
  model subscriptions, builtin web_search, Google Workspace & Microsoft 365 &
  team calendar, tool categories, capability health alerts, DeepTest, App
  Release Agent, and platform skills. Use before editing API infrastructure,
  MCP, connectors, inference/models, egress, scaling, or Google/MS integrations.
---

# Nessie API Infrastructure, MCP, Models & Connectors

## API architecture, horizontal scaling & outbound egress

- Register REST families in the owning [API section](../../../docs/standards/api/sections.md) and update their clients together.

- **API architecture:** Follow [API architecture](../../../docs/standards/api/architecture.md) and tracked criteria in [API architecture review](../../../docs/reviews/2026-10-16-api-architecture-review.md).
- **Horizontal scaling ("nothing a second instance cannot see"):** API and worker run as N replicas: no module-scope mutable state, periodic jobs claim work or take `withSweepLock`, runs are fenced and resumable, `SIGTERM` drains inside 60s, realtime publishes under a per-scope advisory lock across insert+commit (ratcheted in root `eslint.config.js`). Read [horizontal scaling overview](../../../docs/standards/horizontal-scaling/overview.md).
- **IP-pinned outbound egress:** Any outbound call to a caller-, operator-, or model-supplied address uses `@nessie/runtime` `safeFetch`/`pinnedFetch` (raw sockets via `resolveVettedAddresses`); root `eslint.config.js` bans global `fetch`. Read [egress](../../../docs/standards/egress.md).
- **Tool categories & capability health:**
  - `BuiltinToolDefinition.category` is required using `TOOL_CATEGORIES`; never infer category from an id prefix: read [tool categories](../../../docs/standards/tool-categories.md).
  - Failing capabilities classify state + remedy, persist reason, alert once per transition, and recover explicitly (never auto-healed at login): read [capability health alerts](../../../docs/standards/capability-health-alerts.md).

## Paired agents (Nessie as MCP server)

- A paired credential names a human and never exceeds their access; publishing is an approval, never a scope; pairing follows the settings cascade.
- OAuth 2.1 at `/mcp/oauth/*` (ChatGPT/Claude/Claude Code), public ChatGPT app at `/mcp/chatgpt`, device grant for CLI agents, unified consent decision, instance-owned UOA authorizer (`https://nessie.works/mcp` is a proxied alias via `NESSIE_MCP_ALIAS_ORIGINS`, never a redirect).
- Register every new paired tool through section discovery. Keep `tools/list` fixed and load schemas by name.
  There is no section tool count limit. Keep the handshake, section list and section indexes within their size budgets.
- Tools declare `effect`, `title`, and external reach; [tool sections](../../../docs/standards/paired-agents.md#tool-sections) each have a typed [section skill](../../../docs/standards/paired-agents.md#section-skills) in `api/src/mcp/skills/` (including [Team avatar replacement](../../../docs/standards/paired-agents.md#replace-the-selected-teams-avatar)). Clients send/call/purchase/batch requires `clients_send`; CRM adapters follow [CRM records and fields](../../../docs/standards/paired-agents.md#crm-records-and-fields); `website_tools`, `agents_read`/`agents_write`, `calendar_read`/`calendar_write` mirror UI functions.
- Another UnlikeOtherAI product (DeepTest) calls `POST /mcp` for its signed-in person with three proofs and no stored token: [product delegation](../../../docs/standards/product-delegation.md).
- Read [paired agents](../../../docs/standards/paired-agents.md) (including [OAuth credential issuance and recovery](../../../docs/standards/paired-agents.md#oauth-credential-issuance-and-recovery) and [pairing dialog contract](../../../docs/standards/paired-agents.md#personal-security-navigation)), [connecting MCP clients](../../../docs/connecting-mcp-clients.md), [card tool coverage](../../../docs/testing/card-tools.md), and [MCP directory submissions](../../../docs/mcp-directory-submissions.md).

## App Store, MCP connectors & DeepWater

- **App Store (`/admin/apps`) & API apps:** One row = one `McpCatalogEntry`; Nessie's own apps are JSON files in `packages/nessie-apps` synced at deploy via `sync:apps`; agents can offer private connection and routine-recovery cards. Read [App Store](../../../docs/standards/app-store.md) and [API apps](../../../docs/standards/api-apps.md) (`write` operations always ask the person).
- **MCP connector management:** Catalog, instances, probe, projection, credentials, secret store, library, discovery, and OAuth live in `@nessie/mcp-manage` (never forked); user-authored MCP connectors allow HTTP/SSE remote endpoints only (cloud stdio disabled; SSRF guard required; custom-app transport correction preserves saved endpoint/creds); `tool_catalog` loads guides/schemas; personal MCP checks use `test:app-recovery`. Read [MCP connectors](../../../docs/standards/mcp-connectors.md).
- **DeepWater research:** Default OFF, explicit per-agent grant, always routed via Ledger; brief agreed with planner first; DeepWater pushes progress/settled turns/outcomes to signed receiver (`deep-water-watch` backstop reads as requester and delivers once; `report.md` and `sources.csv` stay behind viewer predicate; unlaunched brief is private). Read [DeepWater](../../../docs/standards/deepwater.md) (checks in [focused gates](../../../docs/testing/focused-gates.md)).

## Models, reasoning, embeddings, subscriptions & web search

- **Model levels & Ledger routing:** Super users map 6 tiers (Standard/Deep effort per place); agents store tier + Thinking (never a model ID); single resolver fails closed; personal models sit outside this; customer prices are advisory UOA-rated credits ([price disclosure](../../../docs/standards/inference-model-availability.md#customer-price-disclosure)). Read [inference model availability](../../../docs/standards/inference-model-availability.md). Production chat defaults to `deepseek/deepseek-flash` via Ledger: [inference and embeddings](../../../docs/deployment/inference-and-embeddings.md).
- **Provider reasoning ("thinking"):** Parse both reasoning spellings on OpenAI-shaped streams; per-dialect switch at transport boundary (DeepSeek `thinking`, DashScope `enable_thinking`, others `reasoning_effort`); streamed non-JSON turns only; retain reasoning on assistant message for DeepSeek tool rounds. Read [inference reasoning](../../../docs/standards/inference-reasoning.md).
- **Embeddings:** Configured independently (`NESSIE_EMBEDDING_*` in `createModelClient`); `EMBEDDING_DIMENSIONS` is the sole source of truth for vector width. Read [embeddings](../../../docs/standards/embeddings.md).
- **Personal model subscriptions:** Pinned at admission, never fall back to Ledger credits. Server-side Codex is retired; new ChatGPT connections use personal OAuth on Nessie Computer. Read [personal model subscriptions](../../../docs/standards/personal-model-subscriptions.md).
- **Builtin `web_search`:** Ledger-only with signed provenance (Purpose API route or Serper); `present` posts a search card. Read [web search](../../../docs/standards/web-search.md).

## Google, Microsoft, calendars & platform utilities

- **Google & Microsoft 365:** Provider scopes are capabilities in one catalog failing closed; approvals bind content, not handle. Read [Google Workspace](../../../docs/standards/google-workspace.md), [Microsoft 365](../../../docs/standards/microsoft-365.md), [Microsoft calendar](../../../docs/standards/microsoft-calendar.md), [team calendar](../../../docs/standards/team-calendar.md), and [Nessie calendars](../../../docs/standards/nessie-calendars.md).
- **Platform skills, DeepTest & App Release Agent:**
  - Bounded skill discovery, exact-release search, empty-page recovery: [platform skills](../../../docs/standards/platform-skills.md).
  - Code reviews (security projects, architecture reviews of any project, findings to tickets, their MCP and agent tools): [code reviews](../../../docs/standards/deeptest-reviews.md).
  - DeepTest local source & scoped execution: [DeepTest native adapters](../../../docs/standards/deeptest-native-adapter.md).
  - App Release Agent & publication prerequisites: [app release agent](../../../docs/standards/app-release-agent.md).
