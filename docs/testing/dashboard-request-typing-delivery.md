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

## Acceptance path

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
installation, bypass, source repair or rerun followed that allocation; acceptance
then awaited separately authorized prerequisite correction and fresh capacity.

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

## Authorized generated-prerequisite retry — 2026-10-15

A fresh sole allocation returned this worktree to the same frozen `1736bad7a`
checkpoint/tree above in a detached checkout, retaining the failed-attempt
evidence branch. Before generation, the entire physical worktree-owned client
was copied outside the checkout: **18 files, 90,092,867 bytes**, each copy's size
and SHA-256 checked. The backup directory is
`prisma-client-before-retry-20261015T2246` in the same external evidence area.
Its 2,750-byte manifest has SHA-256
`9fcef984e1f8cb01395c716d3bed87f5583883aa1c29f0935e040db6e38b8eff`.

Normal `pnpm prisma:generate` ran **once**, serially, with a nonconnecting dummy
database URL: exit 0, Prisma 6.19.3, generation time 2.66s. The diagnosed field
now matches the source declaration including its optional JSON type and database
mapping. An initial literal-spacing comparison rejected Prisma's column
alignment and stopped its wrapper before typecheck; that artifact is retained.
Whitespace-normalized declaration comparison confirmed compatibility, without
repeating generation or changing source. No database connection was made.

The same normal API typecheck then **passed**, exit 0: **36/36 successful tasks,
30 cached, 2m26.607s**. The API compiler actually executed after cache miss
`ddc9eaa429127280`, using the 5120 MiB bound and normal prerequisites. Compiler
PID 56240, parent wrapper 68560, created 23:47:25.308721 +01:00, was observed
and later exited. Tracked source stayed unchanged throughout; these compiler
results are not unit/browser, database, live-provider or deployment evidence.

Separate retry artifacts preserve the first failure intact:

- `retry-20261015T2246-generation.log`: 670 bytes; SHA-256
  `9adfcb4be045b9b2cf36615e125a0d1822ed3fb6a5d71173b7c9c9c349f86aa8`.
- `retry-20261015T2246-api-typecheck.log`: 16,162 bytes; SHA-256
  `28e293156d5cd8cbca507b462bb8eade405791eef49a2b4af3347983b95ef037`.
- `retry-20261015T2246-release.json`: 1,303 bytes; SHA-256
  `6f5f3192492eb55b7be9c3cc2c21867b51878f490005db89055cb702d8168a8f`.

`retry-20261015T2246-artifacts.manifest.json` lists sizes/hashes for all 13
generation, compiler, compatibility, backup-manifest and process-proof files.
At 22:48:35.3484586 UTC all 17 observed process identities had exited: zero owned
roots/wrappers, observed or recursive descendants, new engines or owned
listeners remained. The transient follow-up was also empty. Baseline SSH
35564/50340 retained their creation identities and 55446/55456 listeners. The
parent received explicit all-child release before returning to the retained
evidence branch and making this documentation-only update. Parent delivery
remains frozen at `1736bad7a`; no PR, source repair or extra verification ran.

## Parent delivery — PR1354

Parent accepted the local proof and reviewed the evidence-only guide checkpoint
`dbf0fc6b637b948f53967ed57b042eb75702683a`. All four production blobs remained
identical to frozen1736; the delivery head was not pushed for evidence alone.
All12 required checks passed on that exact head. Delivery CI38818032376 passed,
including its actual aggregate Test116715300783 and all eight test legs;
Desktop CI38818032387 passed. The duplicate owner run was not substituted for
the parent delivery Test result.

[PR1354](https://github.com/UnlikeOtherAI/Nessie/pull/1354) merged in the same
turn at2026-10-15 22:58:23 UTC as
`73a3467756995e59bfe0101afef98ccec5b14f36`. Parent fetched exact origin/main and
verified merge ancestry. Main CI38820648599 and automatic Deploy38820648705
started22:58:26Z. At merge, production still required actual app/admin/web
publications, the Hetzner deployment step and overall run completion.
No local passing check was repeated and no runtime remains allocated.

Initial automatic Deploy38820648705 completed overall success: gate116716386050
passed, but actual Publish116716481181 and Hetzner116716481758 were skipped.
Preserve that wake as skipped evidence, not production completion.

Main CI38820648599 and automatic Deploy38823097091 subsequently succeeded.
Actual web116724220403, admin116724220477 and app116724221099 publication
steps/jobs passed, with publication steps ending23:22:25Z,23:22:20Z and23:25:44Z.
Actual Hetzner116725458844 targeted the exact merge73a346775; its Deploy
prebuilt images step succeeded23:29:57Z and the job completed23:29:59Z.
The workflow metadata head795189774 differed from its selected deployment SHA;
commit-filtered discovery initially missed this automatic run. The selected
job and its successful deployment step establish which commit was promoted.
Parent fetched origin/main7951897749ead23e79833cfa56e5cf9d60d0e5fe at23:33Z
and verified deployed73a346775 ancestry with exit0. Production delivery is
confirmed. No manual workflow action, passing repeat or new runtime was needed.
