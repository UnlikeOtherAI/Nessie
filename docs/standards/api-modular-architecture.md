# Modular API Architecture & Service Split Standard

> Status: authoritative architecture standard and migration contract.

This document defines the canonical URL structure, data format contract,
internal module layout, and server-split boundaries for `@nessie/api`.
Every new route and every migrated domain follows this standard.

## 1. Goals

1. **Consistent paths** — every domain owns one canonical versioned root
   prefix: `/api/v1/<section>/...` (greenfield, no legacy aliases except
   protocol-mandated root endpoints such as `/.well-known/*` and `/mcp`).
2. **Consistent data formats** — one response envelope (`ApiResponse<T>`),
   one error envelope (`ApiError`), one cursor pagination shape
   (`PaginationMeta`), uniform mutation acknowledgements, and Zod validation
   across `params`, `query`, and `body` with zero raw casts.
3. **Server-ready modular boundaries** — the API is organised into **11
   bounded-context sections** under `api/src/sections/<section>/`, each with
   narrow explicit dependencies, an explicit `public.ts` cross-section facade,
   owned maintenance sweeps, and a standalone Fastify server builder so any
   section can be deployed as an independent server via
   `NESSIE_API_SECTIONS=<section>` or extracted into its own package.

## 2. The 11 Bounded-Context Sections

| Section | Canonical Base Path | Domain Ownership | Legacy Prefixes Consolidated |
| --- | --- | --- | --- |
| `identity` | `/api/v1/identity` | Auth, sessions, accounts, users, people, organizations, teams, memberships, invitations, hosts, presence, statuses, avatars, brand | `/api/auth`, `/api/accounts`, `/api/users`, `/api/people`, `/api/organization`, `/api/organizations`, `/api/team`, `/api/teams`, `/api/hosts`, `/api/presence`, `/api/push-surfaces`, `/api/statuses`, `/api/brand` |
| `messaging` | `/api/v1/messaging` | Channels, DMs, messages, threads, calls, voice, favorites, search, realtime SSE/WS, alerts, push/devices, meeting links | `/api/channels`, `/api/dm`, `/api/direct-messages`, `/api/messages`, `/api/threads`, `/api/calls`, `/api/voice`, `/api/favorites`, `/api/activity`, `/api/alerts`, `/api/devices`, `/api/push`, `/api/meetings` |
| `agents` | `/api/v1/agents` | Agents, personal assistant, specialists, agent conversations, cards, todos, designer, thoughts/experience, runs, outcome jobs, plans | `/api/agents`, `/api/personal-assistant`, `/api/global-agents`, `/api/agent-cards`, `/api/todos`, `/api/designer`, `/api/thoughts`, `/api/experience`, `/api/runs`, `/api/outcome-jobs`, `/api/plans` |
| `tasks` | `/api/v1/tasks` | Projects, boards, board watchers, tasks, fields, labels, types, comments, attachments, checklists, iterations, task sets, board sources, ticket work | `/api/projects`, `/api/tasks`, `/api/task-sets`, `/api/iterations`, `/api/board-sources`, `/api/threads/:threadId/ticket-work` |
| `knowledge` | `/api/v1/knowledge` | Knowledge spaces, pages, versions, files, spreadsheets, comments, links, shares, finder, librarian, summary, transfers, uploads & attachments | `/api/knowledge-base`, `/api/uploads`, `/api/attachments` |
| `comms` | `/api/v1/comms` | Customer comms endpoints/conversations/replies/dispositions/automations, contacts, Meta/Google/Microsoft/Slack connections & webhooks, mail/mailbox/gmail/connected-mail, agent email | `/api/comms`, `/api/mail`, `/api/mailbox`, `/api/mailbox-connections`, `/api/gmail`, `/api/agent-email` |
| `workflows` | `/api/v1/workflows` | Workflows, installations, runs, step runs, triggers, events, document triggers, standing policies, policy, approvals, audit log, disclosure grants, secrets, resource locks, scoped settings | `/api/workflows`, `/api/workflow-installations`, `/api/workflow-runs`, `/api/workflow-step-runs`, `/api/triggers`, `/api/events`, `/api/standing-policies`, `/api/policy`, `/api/approvals`, `/api/audit-log`, `/api/disclosure-grants`, `/api/secrets`, `/api/resource-locks`, `/api/settings` |
| `executors` | `/api/v1/executors` | Executors, daemon protocol, pairing, enrollments, leases, sessions, access changes, workspace reviews/promotions, execution environments, browser cloud & cookie imports | `/api/executors`, `/api/executor-*`, `/api/execution-*`, `/api/browser-cloud`, `/api/browser-sessions`, `/api/browser-cookie-imports`, `/api/browser-personal-access-grants` |
| `integrations` | `/api/v1/integrations` | Apps, app connections/requests, MCP connectors & OAuth, MCP agent endpoint, tool registry/bundles, dashboards/widgets/sources/embeds/grants, capabilities, external agents, web search, DeepWater/DeepCRM | `/api/apps`, `/api/app-connections`, `/api/agent-app-connection-requests`, `/api/integrations`, `/api/mcp`, `/api/tools`, `/api/dashboards`, `/api/dashboard-*`, `/api/capabilities`, `/api/web-search` |
| `inference` | `/api/v1/inference` | Inference control plane (providers, credentials, models, routing profiles), deployment & team model catalog, model tiers, personal model subscriptions, local inference hosts/consent/daemon | `/api/inference`, `/api/local-inference`, `/api/model-subscriptions`, `/api/agents/:agentId/local-inference`, `/api/teams/:teamId/inference/model-catalog` |
| `billing-platform` | `/api/v1/billing-platform` | Billing capability/credits/addons/statements/actions, token & usage ledger, pricing profiles, budgets, admin overview, platform announcements/news, platform push credentials, feedback, health/ops probes | `/api/billing`, `/api/ledger`, `/api/admin`, `/api/announcements`, `/api/news`, `/api/platform`, `/api/feedback`, `/api/health`, `/api/ops` |

### Protocol-Mandated Root Paths

Endpoints mandated by external RFCs or standards remain at their required root
paths (mounted by the owning section via `registerRootRoutes`):

- `/.well-known/oauth-protected-resource` (`integrations`)
- `/.well-known/oauth-client.json` (`integrations`)
- `/.well-known/jwks.json` (`identity`)
- `/mcp` (`integrations`)
- `/api/v1/health` and `/api/v1/health/ready` (mounted automatically on every
  server shell so both the monolith and any split single-section server answer
  readiness/liveness probes identically)

## 3. URL Naming Rules

1. **Prefix ownership**: Every section route is registered inside a Fastify
   encapsulated plugin with `prefix: '/api/v1/<section>'`. Route files never
   hardcode `/api/...` — they declare relative paths such as `'/providers'` or
   `'/local/hosts/:hostId/pause'`.
2. **Plural resource nouns, lowercase kebab-case**: Use plural nouns for
   collections (`/providers`, `/routing-profiles`, `/subscriptions`, `/hosts`)
   and singular names only for true singletons (`/settings`, `/model-catalog`,
   `/consent-display`).
3. **Scoped sub-resources stay inside the owning section**: A team-scoped
   inference catalogue lives at `/api/v1/inference/teams/:teamId/model-catalog`
   (owned by `inference`), not under `identity`'s `/teams`. An agent-scoped
   local inference binding lives at `/api/v1/inference/local/agents/:agentId/*`
   (owned by `inference`), not under `agents`. This guarantees that splitting
   servers never splits one capability across two deployments.
4. **Explicit action verbs only for non-CRUD state transitions**: Use
   `POST /<resource>/:id/<verb>` (e.g., `/approve`, `/revoke`, `/pause`,
   `/resume`, `/test`) when an operation is a domain command rather than a
   partial attribute patch.
5. **Descriptive camelCase path parameters**: Always name IDs specifically
   (`:providerId`, `:modelId`, `:profileId`, `:bindingId`, `:subscriptionId`,
   `:hostId`, `:agentId`, `:teamId`) — never bare `:id` when ambiguity exists.

## 4. Canonical Data Format Contract

All contracts derive from `@nessie/schemas` (`packages/schemas/src/api.ts` and
`packages/schemas/src/pagination.ts`) and are enforced via `api/src/platform/http.ts`.

### 4.1 Success Envelope

Every JSON response uses:

```json
{
  "data": "<T>",
  "meta": {
    "hasMore": false,
    "nextCursor": null,
    "prevCursor": null,
    "total": 42
  }
}
```

- Single resources return `{ "data": T }` (`200` on read/update, `201` on create).
- Collections return `{ "data": T[] }` or `{ "data": T[], "meta": PaginationMeta }`.
- **Never nest `meta` inside `data`** (e.g. `{ data: { hosts: [...], meta } }`
  is forbidden; use `{ data: [...], meta }`).
- **Never return raw unwrapped JSON** from API endpoints (exceptions exist only
  for RFC-mandated protocol endpoints such as JWKS, OAuth device/token
  exchanges, or binary/HTML downloads).

### 4.2 Mutation & Delete Acknowledgements

- `DELETE` on a resource returns **`204 No Content`** with an empty body
  (`sendNoContent(reply)`) when no return payload is required, or `200` with
  `{ "data": T }` when returning the mutated/archived entity.
- State-transition commands (`POST .../:id/pause`, `/resume`, `/revoke`,
  `/goodbye`, `/frame`, `/result`, `/termination`) return either the updated
  entity `{ "data": T }` or the single canonical ack `{ "data": { "ok": true } }`
  via `sendAck(reply)`. Do not invent per-route synonym flags (`acknowledged`,
  `success`, `removed`, `deleted`).

### 4.3 Error Envelope & Domain Errors

Every error response uses:

```json
{
  "error": {
    "code": "MACHINE_READABLE_CODE",
    "message": "Human-readable explanation",
    "field": "optionalFieldOrBoundary",
    "details": {}
  }
}
```

- Domain services throw `ApiDomainError` (`api/src/platform/errors.ts`) with
  explicit `statusCode`, `code`, `message`, and optional `field` / `details`.
- The platform error handler (`registerApiErrorHandler`) catches
  `ApiDomainError`, `ZodError`, Prisma `P2023`/`P2025`, and client Fastify 4xx
  errors in one place, eliminating duplicated per-route `send*Error` boilerplate.
- Unhandled 5xx errors log server-side and return fixed safe wording
  (`INTERNAL_ERROR`) without echoing raw exception messages.

### 4.4 Boundary Input Validation

- Every migrated route validates `params`, `query`, and `body` through
  `parseRequest` / `parseInput` (`api/src/platform/http.ts`) with Zod schemas.
- Raw `request.params as ...`, `request.query as ...`, and `request.body as ...`
  casts are forbidden inside `api/src/sections/` and rejected by
  `scripts/lint-api-sections.mjs`.

### 4.5 Declarative Route Metadata

Routes declare cross-cutting transport metadata directly on Fastify route
`config` instead of maintaining central URL string tables:

- `config.public: true` — opt out of session authentication
- `config.rateLimitBucket: RateLimitBucketName` — bind a rate-limit bucket
  directly to the route (so renaming paths or splitting servers never drifts
  from rate-limit enforcement)
- `config.voiceCredential: true` / `config.agentCredential: true` — scoped
  non-session credential opt-in

## 5. Module Layout & Server-Split Seam

```text
api/src/
  platform/                 # Section-agnostic runtime (extractable to @nessie/api-platform)
    http.ts                 # Canonical response/ack/error/Zod parseRequest helpers
    errors.ts               # ApiDomainError + central Fastify error/not-found handler
    section.ts              # API_SECTION_NAMES, ApiSectionDefinition, defineApiSection, NESSIE_API_SECTIONS
    server-shell.ts         # createApiServerShell, buildSectionApp (standalone server builder)
    audit.ts                # Transactional audit writer facade
    contracts.ts            # Shared Zod & JSON helpers
    rate-limit.ts           # Rate-limit bucket guard helpers
    team-target.ts          # Organization team lookup guard
  sections/
    registry.ts             # Composes all migrated sections (filtered by NESSIE_API_SECTIONS)
    <section>/
      index.ts              # Exports <section>Section (ApiSectionDefinition) + build<Section>App()
      deps.ts               # Narrow dependency contract (only what this section needs)
      public.ts             # Explicit cross-section facade (future inter-service RPC/HTTP seam)
      routes/               # Encapsulated Fastify route modules (relative paths only)
      services/             # Domain business logic & transactions
      contracts/            # Zod request/response schemas owned by this section
```

### 5.1 Boundary Enforcement (`scripts/lint-api-sections.mjs`)

Wired into `pnpm lint`, the section boundary gate enforces:

1. Files inside `api/src/sections/<section>/` may only import from:
   - their own section (`./...`)
   - `api/src/platform/*`
   - another section's `public.ts` (`api/src/sections/<other>/public.js`)
   - workspace (`@nessie/*`) and third-party packages
2. Files outside `api/src/sections/<section>/` may only import a section via
   its `index.ts` or `public.ts` — never its internal `routes/`, `services/`,
   or `contracts/`.
3. Route files inside `api/src/sections/*/routes/**` must not use raw
   `request.params/query/body as ...` casts and must not hardcode `/api/` URL
   prefixes.
4. Any temporary legacy edge to an unmigrated file is explicitly listed in a
   shrinking allowlist with a reason and deleted as soon as the target section
   migrates.

### 5.2 Selective Boot & Future Server Split

Every migrated section supports two deployment modes with zero code changes:

- **Modular monolith (default)**: `NESSIE_API_SECTIONS` unset boots all
  sections in one Fastify server (`buildApp()`).
- **Standalone section server**: `NESSIE_API_SECTIONS=inference` (or calling
  `buildInferenceApp()` directly) boots only that section's routes,
  dependencies, and maintenance sweeps alongside `/api/v1/health` and
  `/api/v1/health/ready`.

When ready to split a section into an independent server/deployable:

1. Point edge routing (Caddy / ingress) for `/api/v1/<section>/*` to the
   section's container running with `NESSIE_API_SECTIONS=<section>`.
2. Replace in-process calls to `sections/<other>/public.ts` with typed HTTP or
   queue clients behind that same `public.ts` interface.
3. Optionally extract `api/src/platform` to `packages/api-platform` and move
   `api/src/sections/<section>` to its own workspace package.

## 6. Migration Roadmap

| Phase | Section(s) | Status |
| --- | --- | --- |
| Phase 0 | Platform core (`api/src/platform/`), section registry, `lint-api-sections` gate, declarative `rateLimitBucket` | Complete |
| Phase 1 (Pilot) | `inference` (`/api/v1/inference/*` — control plane, org & team model catalog, model tiers, subscriptions, local inference) | Complete |
| Phase 2 | `billing-platform`, `identity` (`/api/v1/billing-platform/*`, `/api/v1/identity/*`) | Complete |
| Phase 3 | `tasks`, `knowledge` (`/api/v1/tasks/*`, `/api/v1/knowledge/*`) | Complete |
| Phase 4 | `messaging`, `comms` (`/api/v1/messaging/*`, `/api/v1/comms/*`) | Complete |
| Phase 5 | `agents`, `workflows` (`/api/v1/agents/*`, `/api/v1/workflows/*`) | Complete |
| Phase 6 | `executors`, `integrations` (`/api/v1/executors/*`, `/api/v1/integrations/*` + root `/mcp`, `/.well-known/*`), retire legacy `register-api-routes.ts` | Complete |

### Pilot Section Canonical Route Table (`inference`)

Base prefix: `/api/v1/inference`

| Method | Path | Replaces |
| --- | --- | --- |
| `GET`, `POST` | `/providers` | `/api/inference/providers` |
| `GET`, `PATCH` | `/providers/:providerId` | `/api/inference/providers/:providerId` |
| `POST` | `/providers/:providerId/approve` | `/api/inference/providers/:providerId/approve` |
| `POST` | `/providers/:providerId/health` | `/api/inference/providers/:providerId/health` |
| `GET`, `POST` | `/credentials` | `/api/inference/credentials` |
| `POST` | `/credentials/:bindingId/revoke` | `/api/inference/credentials/:bindingId/revoke` |
| `GET`, `POST` | `/models` | `/api/inference/models` |
| `GET`, `PATCH` | `/models/:modelId` | `/api/inference/models/:modelId` |
| `POST` | `/models/:modelId/approve` | `/api/inference/models/:modelId/approve` |
| `POST` | `/models/test` | `/api/inference/models/test` |
| `GET`, `PATCH` | `/model-catalog` | `/api/inference/model-catalog` |
| `PATCH` | `/model-catalog/bulk` | `/api/inference/model-catalog/bulk` |
| `GET`, `PATCH` | `/teams/:teamId/model-catalog` | `/api/teams/:teamId/inference/model-catalog` |
| `PATCH` | `/teams/:teamId/model-catalog/bulk` | `/api/teams/:teamId/inference/model-catalog/bulk` |
| `GET` | `/model-tiers` | `/api/inference/model-tiers` |
| `GET`, `PUT` | `/model-tiers/settings` | `/api/inference/model-tiers/settings` |
| `GET`, `POST` | `/routing-profiles` | `/api/inference/routing-profiles` |
| `GET`, `PATCH` | `/routing-profiles/:profileId` | `/api/inference/routing-profiles/:profileId` |
| `POST` | `/routing-profiles/:profileId/approve` | `/api/inference/routing-profiles/:profileId/approve` |
| `GET` | `/subscriptions/providers` | `/api/model-subscriptions/providers` |
| `GET`, `POST` | `/subscriptions` | `/api/model-subscriptions` |
| `POST` | `/subscriptions/device/start` | `/api/model-subscriptions/device/start` |
| `POST` | `/subscriptions/device/poll` | `/api/model-subscriptions/device/poll` |
| `POST` | `/subscriptions/device/confirm` | `/api/model-subscriptions/device/confirm` |
| `POST` | `/subscriptions/device/cancel` | `/api/model-subscriptions/device/cancel` |
| `DELETE` | `/subscriptions/:subscriptionId` | `/api/model-subscriptions/:id` |
| `GET` | `/local/hosts` | `/api/local-inference/hosts` (normalised to `{ data: Host[], meta }`) |
| `POST` | `/local/hosts/enroll` | `/api/local-inference/hosts/enroll` |
| `POST` | `/local/hosts/:hostId/confirm` | `/api/local-inference/hosts/:hostId/confirm` |
| `POST` | `/local/hosts/:hostId/capacity` | `/api/local-inference/hosts/:hostId/capacity` |
| `POST` | `/local/hosts/:hostId/pause` | `/api/local-inference/hosts/:hostId/pause` |
| `POST` | `/local/hosts/:hostId/resume` | `/api/local-inference/hosts/:hostId/resume` |
| `POST` | `/local/hosts/:hostId/revoke` | `/api/local-inference/hosts/:hostId/revoke` |
| `POST` | `/local/consent-display` | `/api/local-inference/consent-display` |
| `POST` | `/local/agents/:agentId/prepare` | `/api/agents/:agentId/local-inference/prepare` |
| `POST` | `/local/agents/:agentId/confirm` | `/api/agents/:agentId/local-inference/confirm` |
| `GET` | `/local/agents/:agentId/bindings/:bindingId/status` | `/api/agents/:agentId/local-inference/bindings/:bindingId/status` |
| `POST` | `/local/daemon/challenge` | `/api/local-inference/daemon/challenge` |
| `POST` | `/local/daemon/claim` | `/api/local-inference/daemon/claim` |
| `POST` | `/local/daemon/heartbeat` | `/api/local-inference/daemon/heartbeat` |
| `POST` | `/local/daemon/goodbye` | `/api/local-inference/daemon/goodbye` |
| `POST` | `/local/daemon/executor-host` | `/api/local-inference/daemon/executor-host` |
| `POST` | `/local/daemon/resource` | `/api/local-inference/daemon/resource` |
| `POST` | `/local/daemon/attempts/poll` | `/api/local-inference/daemon/attempts/poll` |
| `POST` | `/local/daemon/attempts/control` | `/api/local-inference/daemon/attempts/control` |
| `POST` | `/local/daemon/attempts/frame` | `/api/local-inference/daemon/attempts/frame` |
| `POST` | `/local/daemon/attempts/result` | `/api/local-inference/daemon/attempts/result` |
| `POST` | `/local/daemon/attempts/termination` | `/api/local-inference/daemon/attempts/termination` |

### `billing-platform` Section Canonical Route Table

Base prefix: `/api/v1/billing-platform` (root liveness/readiness probes `/api/v1/health` and `/api/v1/health/ready` live on `createApiServerShell`)

| Method | Path | Replaces |
| --- | --- | --- |
| `GET` | `/overview` | `/api/admin/overview` |
| `GET`, `POST` | `/feedback` | `/api/feedback` |
| `GET` | `/ops/health` | `/api/ops/health` |
| `GET` | `/announcements` | `/api/platform/announcements` |
| `GET`, `PUT` | `/announcements/banner` | `GET /api/announcements/banner`, `PUT /api/platform/announcements/banner` |
| `GET`, `POST` | `/news` | `GET /api/news`, `POST /api/platform/announcements/news` |
| `POST` | `/news/read` | `/api/news/read` |
| `PATCH` | `/news/preferences` | `/api/news/preferences` |
| `PUT`, `DELETE` | `/news/:id` | `/api/platform/announcements/news/:id` (`DELETE` returns `204`) |
| `GET`, `POST` | `/news/:id/image` | `GET /api/news/:id/image`, `POST /api/platform/announcements/news/:id/image` |
| `GET` | `/push/status` | `/api/platform/push/status` |
| `PUT`, `DELETE` | `/push/apns` | `/api/platform/push/apns` |
| `PUT`, `DELETE` | `/push/fcm` | `/api/platform/push/fcm` |
| `POST` | `/push/test` | `/api/platform/push/test` |
| `GET` | `/billing/capability` | `/api/billing/capability` |
| `GET` | `/billing/credits` | `/api/billing/credits` |
| `POST` | `/billing/credits/top-ups/:offerId` | `/api/billing/credits/top-ups/:offerId` |
| `POST` | `/billing/credits/auto-top-up/options/:optionId/setup` | `/api/billing/credits/auto-top-up/options/:optionId/setup` |
| `POST` | `/billing/credits/auto-top-up/options/:optionId/select` | `/api/billing/credits/auto-top-up/options/:optionId/select` |
| `POST` | `/billing/credits/auto-top-up/disable` | `/api/billing/credits/auto-top-up/disable` |
| `POST` | `/billing/credits/auto-top-up/recover` | `/api/billing/credits/auto-top-up/recover` |
| `GET` | `/billing/recurring-addons` | `/api/billing/recurring-addons` |
| `POST` | `/billing/recurring-addons/offers/:offerId/subscribe` | `/api/billing/recurring-addons/offers/:offerId/subscribe` |
| `POST` | `/billing/recurring-addons/subscriptions/:subscriptionId/cancellation/preview` | `/api/billing/recurring-addons/subscriptions/:subscriptionId/cancellation/preview` |
| `POST` | `/billing/recurring-addons/cancellation/confirm` | `/api/billing/recurring-addons/cancellation/confirm` |
| `GET` | `/billing/statement` | `/api/billing/statement` |
| `POST` | `/billing/actions/upgrade`, `/billing/actions/portal` | `/api/billing/actions/upgrade`, `/api/billing/actions/portal` |
| `POST` | `/billing/cancellation/preview` | `/api/billing/cancellation/preview` |
| `POST` | `/billing/cancellation/confirm` | `/api/billing/cancellation/confirm` |
| `GET` | `/ledger/usage` | `/api/ledger/usage` |
| `GET` | `/ledger/tokens/summary` | `/api/ledger/tokens/summary` |
| `GET` | `/ledger/runs/timing` | `/api/ledger/runs/timing` |
| `GET` | `/ledger/tokens/by-outcome` | `/api/ledger/tokens/by-outcome` |
| `GET` | `/ledger/connectors/summary` | `/api/ledger/connectors/summary` |
| `GET` | `/ledger/files/summary` | `/api/ledger/files/summary` |
| `GET` | `/ledger/tokens/monthly-estimate` | `/api/ledger/tokens/monthly-estimate` |
| `GET`, `POST` | `/ledger/tokens/pricing` | `/api/ledger/tokens/pricing` |
| `POST` | `/ledger/tokens/pricing/sync` | `/api/ledger/tokens/pricing/sync` |
| `DELETE` | `/ledger/tokens/pricing/:profileId` | `/api/ledger/tokens/pricing/:profileId` |
| `POST` | `/ledger/tokens/recompute-costs` | `/api/ledger/tokens/recompute-costs` |
| `GET` | `/ledger/budgets` | `/api/ledger/budgets` |
| `PUT`, `DELETE` | `/ledger/budget` | `/api/ledger/budget` |

### `tasks` Section Canonical Route Table

Base prefix: `/api/v1/tasks`

| Method | Path | Replaces |
| --- | --- | --- |
| `GET`, `POST` | `/` | `/api/tasks` |
| `GET` | `/assignees` | `/api/tasks/assignees` |
| `GET` | `/search` | `/api/tasks/search` |
| `POST` | `/archive-done` | `/api/tasks/archive-done` |
| `GET`, `PATCH` | `/:taskId` | `/api/tasks/:taskId` |
| `POST` | `/:taskId/assign` | `/api/tasks/:taskId/assign` |
| `POST` | `/:taskId/move` | `/api/tasks/:taskId/move` |
| `POST` | `/:taskId/iteration` | `/api/tasks/:taskId/iteration` |
| `POST` | `/:taskId/transition` | `/api/tasks/:taskId/transition` |
| `GET`, `POST` | `/:taskId/checklist` | `/api/tasks/:taskId/checklist` |
| `PATCH` | `/:taskId/checklist/steps/:stepKey` | `/api/tasks/:taskId/checklist/steps/:stepKey` |
| `GET`, `POST` | `/:taskId/comments` | `/api/tasks/:taskId/comments` |
| `PATCH`, `DELETE` | `/:taskId/comments/:commentId` | `/api/tasks/:taskId/comments/:commentId` |
| `GET`, `POST` | `/:taskId/attachments` | `/api/tasks/:taskId/attachments` |
| `DELETE` | `/:taskId/attachments/:attachmentId` | `/api/tasks/:taskId/attachments/:attachmentId` |
| `GET` | `/:taskId/work` | `/api/tasks/:taskId/work` |
| `DELETE` | `/:taskId/work/reminders/:reminderId` | `/api/tasks/:taskId/work/reminders/:reminderId` |
| `GET` | `/sets/processors` | `/api/task-sets/processors` |
| `GET`, `POST` | `/sets` | `/api/task-sets` |
| `GET`, `PATCH` | `/sets/:id` | `/api/task-sets/:id` |
| `POST` | `/sets/:id/actions` | `/api/task-sets/:id/actions` |
| `GET`, `POST` | `/sets/:id/items` | `/api/task-sets/:id/items` |
| `GET`, `PATCH` | `/sets/:id/items/:itemId` | `/api/task-sets/:id/items/:itemId` |
| `GET`, `POST` | `/projects` | `/api/projects` |
| `GET` | `/projects/directory` | `/api/projects/directory` |
| `GET` | `/projects/search` | `/api/projects/search` |
| `GET`, `PATCH`, `DELETE` | `/projects/:projectId` | `/api/projects/:projectId` |
| `GET`, `POST` | `/projects/:projectId/members` | `/api/projects/:projectId/members` |
| `DELETE` | `/projects/:projectId/members/:userId` | `/api/projects/:projectId/members/:userId` |
| `GET`, `POST` | `/projects/:projectId/boards` | `/api/projects/:projectId/boards` |
| `PATCH` | `/projects/:projectId/boards/:boardId` | `/api/projects/:projectId/boards/:boardId` |
| `POST` | `/projects/:projectId/boards/:boardId/remove` | `/api/projects/:projectId/boards/:boardId/remove` |
| `GET` | `/projects/:projectId/boards/:boardId/tasks` | `/api/projects/:projectId/boards/:boardId/tasks` |
| `POST` | `/projects/:projectId/boards/:boardId/columns` | `/api/projects/:projectId/boards/:boardId/columns` |
| `PATCH`, `DELETE` | `/projects/:projectId/boards/:boardId/columns/:columnId` | `/api/projects/:projectId/boards/:boardId/columns/:columnId` |
| `GET`, `PUT` | `/projects/:projectId/boards/:boardId/watchers` | `/api/projects/:projectId/boards/:boardId/watchers` |
| `DELETE` | `/projects/:projectId/boards/:boardId/watchers/me` | `/api/projects/:projectId/boards/:boardId/watchers/me` |
| `GET` | `/projects/:projectId/boards/:boardId/ticket-work` | `/api/projects/:projectId/boards/:boardId/ticket-work` |
| `GET`, `POST` | `/projects/:projectId/fields` | `/api/projects/:projectId/fields` |
| `PATCH`, `DELETE` | `/projects/:projectId/fields/:fieldId` | `/api/projects/:projectId/fields/:fieldId` |
| `GET` | `/projects/:projectId/labels` | `/api/projects/:projectId/labels` |
| `GET`, `POST` | `/projects/:projectId/boards/:boardId/labels` | `/api/projects/:projectId/boards/:boardId/labels` |
| `PATCH`, `DELETE` | `/projects/:projectId/boards/:boardId/labels/:labelId` | `/api/projects/:projectId/boards/:boardId/labels/:labelId` |
| `GET`, `POST` | `/projects/:projectId/boards/:boardId/types` | `/api/projects/:projectId/boards/:boardId/types` |
| `PATCH` | `/projects/:projectId/boards/:boardId/types/:typeId` | `/api/projects/:projectId/boards/:boardId/types/:typeId` |
| `POST` | `/projects/:projectId/boards/:boardId/types/:typeId/delete` | `/api/projects/:projectId/boards/:boardId/types/:typeId/delete` |
| `GET`, `POST` | `/projects/:projectId/iterations` | `/api/projects/:projectId/iterations` |
| `GET` | `/projects/:projectId/insights` | `/api/projects/:projectId/insights` |
| `PATCH`, `DELETE` | `/iterations/:iterationId` | `/api/iterations/:iterationId` |
| `GET`, `POST` | `/projects/:projectId/sources` | `/api/projects/:projectId/sources` |
| `GET`, `PATCH`, `DELETE` | `/projects/:projectId/sources/:sourceId` | `/api/projects/:projectId/sources/:sourceId` |
| `PUT` | `/projects/:projectId/sources/:sourceId/mappings` | `/api/projects/:projectId/sources/:sourceId/mappings` |
| `POST` | `/projects/:projectId/sources/:sourceId/{sync,pause,resume,retry}` | `/api/projects/:projectId/sources/:sourceId/{sync,pause,resume,retry}` |
| `GET` | `/board-sources/providers` | `/api/board-sources/providers` |
| `GET` | `/board-sources/connections` | `/api/board-sources/connections` |
| `POST` | `/board-sources/connections/:provider/start` | `/api/board-sources/connections/:provider/start` |
| `GET` | `/board-sources/connections/:provider/callback` | `/api/board-sources/connections/:provider/callback` |
| `POST` | `/board-sources/connections/trello/complete` | `/api/board-sources/connections/trello/complete` |
| `POST` | `/board-sources/connections/:provider/api-key` | `/api/board-sources/connections/:provider/api-key` |
| `GET` | `/board-sources/connections/:id/containers` | `/api/board-sources/connections/:id/containers` |
| `DELETE` | `/board-sources/connections/:id` | `/api/board-sources/connections/:id` |
| `HEAD`, `POST` | `/board-sources/webhooks/:provider` | `/api/board-sources/webhooks/:provider` |
| `HEAD`, `POST` | `/board-sources/webhooks/:provider/:token` | `/api/board-sources/webhooks/:provider/:token` |
| `GET` | `/threads/:threadId/ticket-work` | `/api/threads/:threadId/ticket-work` |

### Migrated Section Canonical Route Table (`agents`)

Base prefix: `/api/v1/agents`

| Method | Path | Replaces |
| --- | --- | --- |
| `GET`, `POST` | `/` | `/api/agents` |
| `GET` | `/paused-private-count` | `/api/agents/paused-private-count` |
| `GET` | `/models` | `/api/agents/models` |
| `GET` | `/pinned` | `/api/agents/pinned` |
| `PUT`, `DELETE` | `/:agentId` | `/api/agents/:agentId` |
| `PATCH` | `/:agentId/avatar` | `/api/agents/:agentId/avatar` |
| `POST` | `/:agentId/avatar/generate` | `/api/agents/:agentId/avatar/generate` |
| `POST` | `/:agentId/bindings` | `/api/agents/:agentId/bindings` |
| `DELETE` | `/:agentId/bindings/:channelId` | `/api/agents/:agentId/bindings/:channelId` |
| `POST` | `/:agentId/clone` | `/api/agents/:agentId/clone` |
| `GET` | `/:agentId/status` | `/api/agents/:agentId/status` |
| `GET` | `/:agentId/availability` | `/api/agents/:agentId/availability` |
| `GET` | `/:agentId/activity` | `/api/agents/:agentId/activity` |
| `GET` | `/:agentId/run-failures` | `/api/agents/:agentId/run-failures` |
| `GET` | `/:agentId/messages` | `/api/agents/:agentId/messages` |
| `GET` | `/:agentId/children` | `/api/agents/:agentId/children` |
| `GET` | `/:agentId/runs/:runId/tools` | `/api/agents/:agentId/runs/:runId/tools` |
| `GET` | `/:agentId/docs` | `/api/agents/:agentId/docs` |
| `GET` | `/:agentId/specialists` | `/api/agents/:agentId/specialists` |
| `GET` | `/:agentId/specialists/candidates` | `/api/agents/:agentId/specialists/candidates` |
| `PUT`, `DELETE` | `/:agentId/specialists/:specialistId` | `/api/agents/:agentId/specialists/:specialistId` |
| `GET`, `POST` | `/:agentId/conversations` | `/api/agents/:agentId/conversations` |
| `GET` | `/:agentId/conversation-suggestions` | `/api/agents/:agentId/conversation-suggestions` |
| `GET`, `PATCH` | `/threads/:threadId/conversation` | `GET /api/threads/:threadId/conversation`, `PATCH /api/threads/:threadId` |
| `PATCH` | `/channels/:channelId/conversation-start` | `/api/channels/:channelId/conversation-start` |
| `GET`, `POST` | `/:agentId/todo-templates` | `/api/agents/:agentId/todo-templates` |
| `PUT` | `/:agentId/todo-templates/:templateId` | `/api/agents/:agentId/todo-templates/:templateId` |
| `POST` | `/:agentId/todo-templates/:templateId/archive` | `/api/agents/:agentId/todo-templates/:templateId/archive` |
| `GET`, `POST` | `/:agentId/todos` | `/api/agents/:agentId/todos` |
| `GET` | `/:agentId/todos/:todoId` | `/api/agents/:agentId/todos/:todoId` |
| `GET` | `/todos/:todoId` | `/api/todos/:todoId` |
| `POST` | `/:agentId/todos/:todoId/run` | `/api/agents/:agentId/todos/:todoId/run` |
| `POST` | `/:agentId/todos/:todoId/steps/:stepKey` | `/api/agents/:agentId/todos/:todoId/steps/:stepKey` |
| `POST` | `/:agentId/todos/:todoId/cancel` | `/api/agents/:agentId/todos/:todoId/cancel` |
| `POST` | `/global/:slug/home` | `/api/global-agents/:slug/home` |
| `GET` | `/personal-assistant` | `/api/personal-assistant` |
| `POST` | `/personal-assistant/bootstrap` | `/api/personal-assistant/bootstrap` |
| `POST`, `DELETE` | `/personal-assistant/channels/:channelId` | `/api/channels/:channelId/personal-assistant` |
| `GET` | `/cards/:cardId` | `/api/agent-cards/:cardId` |
| `POST` | `/cards/:cardId/respond` | `/api/agent-cards/:cardId/respond` |
| `POST` | `/designer/chat` | `/api/designer/chat` |
| `POST` | `/designer/continue-in-chat` | `/api/designer/continue-in-chat` |
| `POST` | `/thoughts` | `/api/thoughts` |
| `POST` | `/thoughts/search` | `/api/thoughts/search` |
| `PUT` | `/thoughts/:thoughtId/outcome` | `/api/thoughts/:id/outcome` |
| `PUT` | `/thoughts/recalls/:recallId/signal` | `/api/thoughts/recalls/:id/signal` |
| `POST` | `/thoughts/:thoughtId/link` | `/api/thoughts/:id/link` |
| `GET` | `/experience/stats` | `/api/experience/stats` |
| `GET` | `/runs/active` | `/api/runs/active` |
| `POST` | `/runs/:runId/cancel` | `/api/runs/:runId/cancel` |
| `POST` | `/runs/:runId/restart` | `/api/runs/:runId/restart` |
| `POST` | `/runs/:runId/continue` | `/api/runs/:runId/continue` |
| `GET` | `/outcome-jobs` | `/api/outcome-jobs` |
| `GET` | `/outcome-jobs/:jobId` | `/api/outcome-jobs/:jobId` |
| `GET` | `/outcome-jobs/:jobId/graph` | `/api/outcome-jobs/:jobId/graph` |
| `POST` | `/outcome-jobs/:jobId/finish` | `/api/outcome-jobs/:jobId/finish` |
| `POST` | `/outcome-jobs/:jobId/stop` | `/api/outcome-jobs/:jobId/stop` |
| `POST` | `/outcome-jobs/:jobId/save-team` | `/api/outcome-jobs/:jobId/save-team` |
| `POST` | `/outcome-jobs/:jobId/access/:blockId/resume` | `/api/outcome-jobs/:jobId/access/:blockId/resume` |
| `GET`, `POST` | `/plans` | `/api/plans` |
| `GET` | `/plans/:planId` | `/api/plans/:planId` |
| `POST` | `/plans/:planId/steps` | `/api/plans/:planId/steps` |
