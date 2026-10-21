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
