# API sections

Nessie runs all 13 HTTP sections by default. Set `NESSIE_API_SECTIONS=messaging,knowledge`
to load just those two route families. Unset the variable to restore the full
API. A blank entry or an unknown name stops startup. Names ignore case and
surrounding whitespace. Repeated names register once.

Every process serves `GET /api/health` and `GET /api/health/ready`.
Operator diagnostics belong to `billing-platform`. The selector controls
server composition only. A request still goes through the shared actor,
billing, supervision, team and route permission checks. For instance, a
dashboard lives under Integrations and still requires Projects access.

## HTTP ownership

Use `/api/v1/<section>` as the root. When the section names the resource,
the root is the collection. Use plural resource names and URL-encode each
identifier as one segment. Choose the owner of the operation, including
when a route references another section's object.

| Section | Example route |
| --- | --- |
| identity | `/api/v1/identity/teams` |
| messaging | `/api/v1/messaging/threads/:threadId/messages` |
| agents | `/api/v1/agents/:agentId` |
| tasks | `/api/v1/tasks/projects`, project and ticket live verification under `/api/v1/tasks` |
| knowledge | `/api/v1/knowledge/pages/:pageId` |
| comms | `/api/v1/comms/mail/accounts` |
| workflows | `/api/v1/workflows/agents/:agentId/triggers` |
| executors | `/api/v1/executors/threads/:threadId/browser-sessions` |
| executors | `POST /api/v1/executors/:executorId/t3-sessions/:threadId/organize` |
| executors | `GET /api/v1/executors/executor-sessions` for native coding sessions |
| executors | `GET /api/v1/executors/dev/machines/t3-sessions` for the selected team's owner-visible live T3 lists, with organization state and groups |
| executors | `GET /api/v1/executors/executor-sessions/catalog/t3` for authorized T3 catalog rows and organization state. A retained row gets its group only from its owner's live list. |
| executors | `POST /api/v1/executors/dev/sessions/:sessionId/organize` |
| integrations | `/api/v1/integrations/dashboards` |
| inference | `/api/v1/inference/teams/:teamId/model-catalog` |
| billing-platform | `/api/v1/billing-platform/ops/health` |
| finance | `/api/v1/finance/access` |
| tables | `/api/v1/tables` |

Keep externally agreed URLs stable. These include session and cookie paths
under `/api/auth`, host checks, signed webhooks, OAuth callbacks, embeds,
published media and attachment links, executor pairing and daemon traffic,
internal service calls, MCP and the T3 gateway. Route these explicitly at
the edge when splitting a deployment. The owning section registers each of
these alongside its application routes.

## Wire contract

Use `createApiResponse` for an ordinary success and `acknowledge()` for
`{"data":{"ok":true}}`. A page carries `data` and sibling `meta`. Use
`createApiPage` to separate pagination from a service view that contains
both. The Research list returns `data.items`. Local inference returns
`data.hosts` and `data.chatgptAvailable`. Both now return `meta` beside
`data`. Clients that need cursors use `getPage`.

Use `routeParams` for required opaque path keys and `scalarQuery` for
single-valued string queries. Use a domain schema for structured, typed or
repeated fields. Validate incoming objects with `parseInput` and outgoing
objects with `parseOutput`. `sendApiError` supplies the HTTP status and
`error.code`, `error.message`, optional `field` and `details`. File transfers,
redirects, event streams, WebSockets and provider protocols retain their
transport formats.

## Adding a route and splitting a process

1. Put the handler under `api/src/routes`. Register it through one
   `api/src/sections/<section>/index.ts`. The registry checks the owning
   prefix during Fastify registration. Keep business logic in services or
   domain packages. Sections receive shared collaborators from the root.
2. Check team policy and rate limits against the registered template.
   Update client facades, native clients, fixtures and examples in the same
   change. Exercise both the full server and a process with the owner selected.
3. For a new section, add its name to `api/src/contracts/api-sections.ts`,
   its loader to the registry and its scheduled work to the owner's
   maintenance group. The shared API inputs trigger all API test partitions.

The application REST paths change together. Older installed clients and
cached web bundles using unversioned application routes need a coordinated
upgrade. The API does not register duplicate REST paths.

This is a split of HTTP registration and scheduled work within one build.
Processes still share the database, session authority, worker, realtime
infrastructure and domain packages. Before deploying separate servers,
route all protocols to their owners, configure the shared infrastructure
and run the worker separately. Splitting data ownership is a separate step.
