# Live entitlement reset delivery

This scoped N-29 delivery starts from reviewed main
ec1ddd69b9f58d3fa2496fd1841cf6bc2e17b73a and extracts the completed seam from
canonical c8143275750a2919003a4db9362b6a501fb43cff. Overall N-29 remains open.
This new assembled tree is UNRUN; historical broad audit passes are not proof
for it. No backend, schema, endpoint or grant changes are included.

## Existing home and boundary

Existing authenticated screens own their reads inside the selected team. A
person standing in a project list must stop seeing revoked content when the
normal /me poll refreshes their live permissions, without signing out or
inventing a new navigation surface. The unchanged-refresh path must preserve
usable content. The real Project list and existing session poll are the owning
surface and doorway; the evaluation fixture adds no product UI.

AuthSessionProvider wires createLiveMeResponseApplier through the existing
session query boundary. Changed entitlements retire content and finish query
cancellation/clearing before publishing the new /me and activating its content
generation. Equal echoes do not publish a new object; queued responses and a
token change during reset cannot publish an older response over the winner.
The async applyMeResponse signature propagates to its three existing auth
facade consumers: polling explicitly discards the promise, preferences await
it, and the local-avatar callback returns it. The avatar change is signature
propagation only and establishes no avatar acceptance or new authority.

read-query-cache activation cancels and clears a previously active client
before relabeling its scope. Version-2 readCacheScope contains stable references only. Membership/role changes
retire the content generation through live /me admission; they are not durable scope metadata.
TeamQueryProvider effect cleanup stops writers and cancels reads without
discarding restored product data during StrictMode replay. Actual entitlement
retirement still clears both its memory and snapshot through the existing
abort listener.

The admin architecture implementation additionally deletes version-1 snapshots
and excludes identity-bearing directory projections. It preserves product state
and the existing admission owners. Existing retireTeamContent,
createSessionQueryBoundary, me-response-identity and the current team query
state remain the direct dependencies. No alternate boundary logic is added.

## Focused verification after parent review and allocation

Use normal Turbo prerequisites/cache, concurrency 1, max 5120 MiB, TZ=UTC and
an explicitly exported frontend dummy DATABASE_URL. No PostgreSQL proof is
implied. Proposed minimal gates:

1. `pnpm exec turbo run test:live-entitlements --filter=@nessie/admin --concurrency=1`
   runs six focused cases plus three existing me-identity cases (nine unit cases). The extracted
   live ordering/stale-token case and cache scope-switch regression retain their
   original assertions. Additional cases cover unchanged permissions/preference
   echoes, overlapping updates and organizationWide scope changes.
2. Local-only `pnpm exec turbo run test:ui:live-entitlements --filter=@nessie/admin --concurrency=1`
   runs the existing StrictMode hydration/real retirement/writer-teardown case,
   using stable favorite references and the shared controlled typed local MeResponse. UI rendering remains
   outside CI and the ordinary unit-only test command.
3. Normal `pnpm exec turbo run typecheck --filter=@nessie/admin --concurrency=1`
   verifies the async signature propagation and branded fixture DTOs.
4. Headless `pnpm --filter @nessie/admin test:e2e:live-entitlements` uses the
   normal port resolver and allocated fixed pair at 1280/390. It mounts actual
   AuthSessionProvider, useSessionMe, ApiClientProvider and TeamQueryProvider
   under StrictMode against controlled local HTTP, without held people imports.

The browser seeds a stale entity snapshot to prove it cannot restore before a live read. It then verifies live revocation.

Historical delivery evidence below predates this cold-read change.

The earlier browser seeded a valid product snapshot only after the actual auth provider
admits the local fixture session, using the real scoped storage key and scope
functions. Its first project response is held, so the initial visible project
must come from StrictMode-preserved restoration. The fixture observes two
actual child effect setups and pending revalidation
before asserting the restored project, so an initial pre-cleanup paint alone
cannot satisfy the checkpoint. After releasing that read,
an unchanged permissions refresh must retain the generation, visible project
and project-read count. A later owner-to-member /me refresh must change the
actual generation, remove the old project while staying authenticated, and
leave no revoked project text in delayed read-cache persistence after 1100 ms.
No manual cache removal or alternate session publisher is used.

The browser expects six PNGs (restored, unchanged, revoked at each width),
HTTP 200/@vite/client health and results JSON. Each run gets a fresh external
directory under `~/.nessie/testing/live-entitlements-delivery-20261015`;
LIVE_ENTITLEMENTS_EVIDENCE_DIR may select another external parent. Unexpected
API requests and page errors fail. Failure artifacts and server output remain
preserved; nested cleanup releases held fixture responses and closes all owned
contexts, Vite and HTTP servers. Inspect every PNG and audit owned recursive
processes, PID creation times, wrappers, gate-window candidates and fixed
listeners before reporting explicit runtime release or editing evidence.

Source/light syntax, lint, discovery, layering and whitespace checks are not
unit/UI/compiler/browser passes. No install, build, compiler, test, server,
database, migration, UOA or provider operation has run for this assembly. The
existing Documents, identity, Skills and mutations runners are unchanged.

Source checks passed: scoped ESLint includes every changed production/test/
fixture file and the .mjs runner; node --check, staged whitespace checks,
test discovery (2924 files across 41 packages), Admin layers (2267 files,
seven existing allowlisted edges) and Markdown structure (896 tracked files).
The AGENTS signpost shares the existing verification line to retain its
1000-line cap. These are source checks, not regression or compiler results.

## Source-review correction before runtime freeze

Checkpoint 258c6ca5d6968e6879560d615ced29bcf763e107 remains preserved as
the initial source-review assembly; no runtime pass occurred there. Parent
review found that a second live echo queued behind a blocked boundary could
enter beforeApply after credentials/current /me had changed. Its final stale
guard prevented publication but could not undo clearing the new team's valid
content.

Queued work now checks its captured token, current-response identity and request
revision before invoking beforeApply. The final post-await freshness guard is
retained. Same-session newest-wins behavior, including a queued unchanged echo
after a prior reset, remains covered by the existing overlap case.
The added regression blocks the first reset, queues a second old-session echo,
then installs a new token/current team and valid query content before releasing
the first. It requires exactly one boundary call/reset, zero commits, the new
session unchanged and its admitted query data intact. This correction changes
only the existing helper, focused unit file and guide. Expected focused unit
count increases from eight to nine; all unit/UI/compiler/browser checks remain
UNRUN pending parent review/freeze and a separate allocation.
