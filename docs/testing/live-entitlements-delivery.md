# Live entitlement reset delivery

This scoped N-29 delivery starts from reviewed main
ec1ddd69b9f58d3fa2496fd1841cf6bc2e17b73a and extracts the completed seam from
canonical c8143275750a2919003a4db9362b6a501fb43cff. Overall N-29 remains open.
The initial assembly was unrun at source review; the allocated verification
below applies to the corrected frozen source. Historical broad audit passes
are not proof for it. No backend, schema, endpoint or grant changes are included.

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
before relabeling its scope. readCacheScope includes the already-public
organizationWide boolean beside each team ID; missing and false are equivalent.
TeamQueryProvider effect cleanup stops writers and cancels reads without
discarding restored product data during StrictMode replay. Actual entitlement
retirement still clears both its memory and snapshot through the existing
abort listener.

Main's projectCachedRead projector and team-query-state are preserved. No
sanitizeReadSnapshot/sanitizeStoredReadSnapshots implementation, legacy
identity projection test/import, directory/profile disk retirement or held
U3/membership backend/avatar work is copied. Existing retireTeamContent,
createSessionQueryBoundary, me-response-identity and the current team query
state remain the direct dependencies. No alternate boundary logic is added.

## Focused verification after parent review and allocation

Use normal Turbo prerequisites/cache, concurrency 1, max 5120 MiB, TZ=UTC and
an explicitly exported frontend dummy DATABASE_URL. No PostgreSQL proof is
implied. Allocated minimal gates:

1. `pnpm exec turbo run test:live-entitlements --filter=@nessie/admin --concurrency=1`
   runs six focused cases plus three existing me-identity cases (nine unit cases). The extracted
   live ordering/stale-token case and cache scope-switch regression retain their
   original assertions. Additional cases cover unchanged permissions/preference
   echoes, overlapping updates and organizationWide scope changes.
2. Local-only `pnpm exec turbo run test:ui:live-entitlements --filter=@nessie/admin --concurrency=1`
   runs the existing StrictMode hydration/real retirement/writer-teardown case,
   using the shared controlled typed local MeResponse. UI rendering remains
   outside CI and the ordinary unit-only test command.
3. Normal `pnpm exec turbo run typecheck --filter=@nessie/admin --concurrency=1`
   verifies the async signature propagation and branded fixture DTOs.
4. Headless `pnpm --filter @nessie/admin test:e2e:live-entitlements` uses the
   normal port resolver and allocated fixed pair at 1280/390. It mounts actual
   AuthSessionProvider, useSessionMe, ApiClientProvider and TeamQueryProvider
   under StrictMode against controlled local HTTP, without held people imports.

The browser seeds a valid product snapshot only after the actual auth provider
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
unit/UI/compiler/browser passes. At the initial source-review checkpoint no
runtime gate had run. The existing Documents, identity, Skills and mutations
runners are unchanged.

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
count increases from eight to nine. Runtime verification followed parent
review, source freeze and a separate allocation as recorded below.

## Allocated verification results — 15 October 2026

All four gates passed on Maxis against clean, pushed source
08023123344a5975149f35f73fa0a829cec30df8, tree
d1feb94d48f6762c3059c06e49505c2290ba0f83. Gates ran serially with the settings
above, existing dependencies and normal Turbo prerequisites/cache. No install,
generation, separate build, database, UOA or live-provider operation ran.

- Unit: 9 passed, zero failed/skipped/cancelled; 10 successful Turbo tasks,
  9 cached, 1.601 seconds (test duration 993.3365 ms).
- Local renderer: 1 passed, zero failed/skipped/cancelled; 10 successful Turbo
  tasks, 9 cached, 6.711 seconds (test duration 6124.9688 ms).
- Normal Admin typecheck: 11 successful tasks, 10 cached, 35.92 seconds.
  Admin's compiler executed; dependency cache hits are not new build evidence.
- Headless browser: both 1280 and 390 passed restoration after StrictMode
  replay, unchanged refresh without generation retirement/project refetch,
  then authenticated owner-to-member revocation. Each finished with four
  project reads, an empty persisted project list and zero page errors.
  Health returned HTTP 200 with @vite/client present.

All six PNGs were opened and visually inspected: restored and unchanged states
show the previously entitled project; revoked states show member access and no
project at both widths. This is a controlled local HTTP fixture using the real
providers and hooks, not a whole-product or live-backend/UOA acceptance claim.

Evidence lives outside the worktree at
`C:\Users\ondre\.nessie\testing\live-entitlements-delivery-20261015`.
The fresh browser directory is `run-zkiTOp`. Raw logs use the
`gate-080231233-` prefix: unit.log, ui.log, typecheck.log and browser.log.
The manifest records exact byte lengths and SHA-256 for all four logs, baseline,
observed PID/parent/creation-time inventory, both release audits, six PNGs,
health.json and results.json:

`gate-080231233-manifest.json` — 4496 bytes; SHA-256
`612416c2a4a2a7505c7625c8a0b863725f1d649951c5a8925456744462f86e34`.

Baseline was captured at 21:55:47Z. The 21:57:51Z recursive owned-process,
observed-PID and listener audit found all owned runtimes gone and ports
5584/5585 empty; its gate-window inventory retained one transient console
wrapper. The 21:59:38Z follow-up found that wrapper and its parent gone too,
with observedRemaining, previousGateWindowRemaining, owned and listeners all
empty. No process was killed to obtain release. The first audit is preserved.
Only this evidence guide changed after runtime release. Overall N-29 remains
open; these results establish only the scoped live-entitlement delivery.

## Merge and production promotion

[PR1352](https://github.com/UnlikeOtherAI/Nessie/pull/1352) merged at
2026-10-15T22:07:17Z as `7b02c1b13d38f3ee0bc9e08800b83d58d3ddc4e8`.
All12 required checks passed on unchanged source080231233/tree d1feb94d4:
deliveryCI38813627871, its actual aggregate Test116695443522, and
Desktop38813627864 succeeded. The owner run sharing the SHA was not used as
a substitute for the delivery aggregate. Parent fetched exact origin/main and
verified the merge ancestry. Accepted local gates were not repeated.

MainCI38814901650 succeeded. Initial automatic Deploy38814901637 completed
overall SUCCESS but actual Publish116697103779 and Hetzner116697104459 skipped.
The initial skipped wake is preserved; no manual dispatch or rerun was requested.

Automatic Deploy38816071922 then completed SUCCESS on exact merged7b02.
Actual Publish verified CI image steps and jobs succeeded for admin116701040591,
app116701040620 and web116701040885; the final app publication step completed
at22:21:11Z. Hetzner116702423504 Deploy prebuilt images succeeded at22:24:58Z,
and the job completed at22:25:00Z. Parent fetched exact origin/main7b02 and
verified deployed ancestry. This scoped batch is production-confirmed; overall
N-29 and broader remediation acceptance remain open. No passing gate was repeated.
