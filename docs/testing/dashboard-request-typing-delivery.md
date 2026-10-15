# Dashboard request typing delivery — N-38

This source-only batch starts at reviewed main
`7b02c1b13d38f3ee0bc9e08800b83d58d3ddc4e8` and extracts only N-38 from donor
`2fffab472b353bab6e4f7a9d56d12874428c3edf`. Its production manifest is:

- `api/src/routes/dashboard-route-context.ts`: import Fastify request/reply
  types, type `contextFor` with them, and pass the original request/reply
  directly to actor admission and revision-conflict response helpers.
- `api/src/routes/dashboards.ts`: remove context-call reply casts and the
  malformed-If-Match reply cast.
- `api/src/routes/dashboard-sources-routes.ts` and
  `api/src/routes/dashboard-sharing-routes.ts`: remove context-call reply casts.

The change removes 30 `as never` assertions: 27 context-call reply casts, one
actor-admission request cast and the two response-helper reply casts. The new
import is type-only; all changed annotations/assertions are erased at runtime.
No request value, handler body, authorization decision, response, service call,
error mapping or registration order changes.

## Direct dependencies and self-review

`RouteDeps` still derives from the existing `ServerContext`.
`requireActorContext` already accepts `FastifyRequest`/`FastifyReply`, and
`requireUserActor`, `sendApiError`, `sendRevisionConflict` and
`sendMalformedIfMatch` already accept `FastifyReply`. No helper, dependency,
schema, migration, grant, identity, service or worker change is required.

The exported `DashboardRouteContext` alias and both callers' type imports remain
intact. The source-notes handler remains in `dashboards.ts`; source and sharing
registrars still run before the versions handler. Existing comments and
`api/src/contracts/dashboards.ts` remain main-identical. The donor's handler
relocation, alias removal, comment deletion and formatting changes are excluded.
The top-level registrar in `api/src/register-api-routes.ts` stays unchanged.
The existing Dashboard surface and its doorways are unchanged; no new capability
or product UI is introduced.

The direct `route-size-boundaries.test.ts` consumer uses manually constructed
request/reply doubles. That unchanged suite runs through type-erasing `tsx`;
API production typecheck includes `src` only. No new tests merely mirror removed
casts, and the passing N-39 suites are not rerun for this annotation change.

## Acceptance still required

Source lint, diff checks and exact intended-transformation comparison are light
checks, not a TypeScript acceptance pass. Parent review, integration and a frozen
revision must precede a separate fresh-capacity runtime allocation. The minimal
changed-source check is the normal API production-source typecheck:

```sh
pnpm exec turbo run typecheck --filter=@nessie/api --concurrency=1
```

Retain normal prerequisite chains and the bounded 5 GiB heap. This assembly runs
no install, compiler, build, unit/browser suite, server, database, provider,
native or Prisma operation. It makes no runtime or production delivery claim.

## Allocated compiler attempt — 2026-10-15

The sole allocated normal API typecheck ran on Windows Maxis at frozen checkpoint
`1736bad7a147b1d59138c4454454077a939f677e`, tree
`d5960d3a95136433d1279130c6d2a8ae82210052`. Tracked source remained clean.
UTC, serial Turbo concurrency and the 5120 MiB heap bound were set; normal
prerequisites and caching were preserved. No database operation was needed.

The run exited **2** after 3m22.221s: **30 successful tasks of 32, seven cached**.
The `@nessie/team-admin` prerequisite actually compiled after cache miss
`0930fb5c9423faa2` and reported TS2339/TS2353 at
`packages/team-admin/src/comms-mailbox-sync.ts:309`, `:311` and `:329` because
the generated Prisma types lack `CommsMessage.ccAddresses`. The API compiler
was **not reached**: no API compiler execution or cached API acceptance occurred.
Read-only inspection confirmed that the checked-in Prisma schema declares this
field while `node_modules/.prisma/client/schema.prisma` does not. Both source
schema and prerequisite source are unchanged by this batch. No generation,
installation, bypass, source repair or rerun followed; API acceptance remains
pending a separately authorized prerequisite correction and fresh allocation.

Raw artifacts remain outside the worktree under
`C:/Users/ondre/.codex/audit-evidence/dashboard-typing-delivery-20261015/`:

- `api-typecheck-1736bad7a.log`: 15,335 bytes; SHA-256
  `825d4cfa4fb8d43ac24032b5f7239cd4d92a3a51b50a2397cf929b4d8598e22f`.
- `api-typecheck-1736bad7a.result.json`: 72 bytes; SHA-256
  `e72ab9e588ff31bbe02e93c8f2de7441dc1750f3a945384df6a088c1db14274e`.
- `typecheck-release-1736bad7a.json`: 1,156 bytes; SHA-256
  `15d6a361ebe5d8e8aff126f9d46032da6b51870ef02b8639b8590d927b326b73`.

The baseline, runner and observed-process JSON files retain PID, parent and
creation identities, including runner 64944, parent 20684, created
2026-10-15 23:36:43.348684 +01:00. At 22:40:53.915204 UTC, all 16 observed
identities had exited: zero owned roots/wrappers, observed processes, recursive
descendants or owned listeners remained. A 22:41:07.9477024 UTC follow-up
confirmed recursive exit with PID-reuse guards. Baseline SSH 35564/50340 and
their original creation identities and 55446/55456 listeners remained intact.
The parent received explicit all-child release before this evidence-only edit.
