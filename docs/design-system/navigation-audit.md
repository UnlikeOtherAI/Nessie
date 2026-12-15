# Navigation consistency audit

This source audit follows the [navigation contract](../navigation/overview.md).
The [app map](app-map.md) inventories route declarations and source families;
it does not establish rendered coverage. Header slots and action ordering belong
to the [header actions audit](header-actions-audit.md). The navigation pass covers browser rendering; native verification is recorded in that separate ledger.

## Owners and boundaries

| Concern | Canonical source | Review result |
| --- | --- | --- |
| Route entrypoints and classification | `admin/src/router.tsx`, `router-clients-routes.tsx`, `navigation/surfaces.ts` and family registries | Composition and declared surface coverage are checked by `lint:navigation-surfaces`. |
| Person actions | `admin/src/navigation/useOpenRoute.ts:7` | Direct `useNavigate` calls remain in this framework adapter, `redirect.ts` and `PhoneNavigationProvider.tsx`; similarly named DM hooks are domain doorways, not router bypasses. |
| Automatic replacements | `admin/src/navigation/redirect.ts:17` | Waits for settlement and rejects a stale location/team. Two consumers corrected below. |
| Back | `admin/src/components/shared/ScreenHeader.tsx:161` | The effective Back resolves through the framework; a page supplying a fallback callback alone is not evidence that it bypasses the resolver. Flow/panel ownership is deliberate. |
| In-page tabs | `admin/src/navigation/useTabParam.ts:40` | URL-backed replacement retains entry state. `TabBar` owns presentation; it does not own route history. |
| Document breadcrumbs and column browsing | `admin/src/components/features/knowledge/KnowledgeDocumentPane.tsx:130` | Breadcrumbs call the owning `browseTo`/`openPagePath` APIs. Columns and pushed screens are distinct layout contracts. |
| Dashboard tile navigation | `admin/src/components/features/projects/ProjectNavigationTiles.tsx:85` | The tile uses `useOpenRoute` and includes its rectangle on both phone and desktop. Arrival cleanup requires an actual phone/reload/rotation check. |
| External document navigation | OAuth, tenant handoff and billing entrypoints | Full-document redirects are legitimate where authentication or another origin owns the next step. A raw location call is not sufficient evidence of an internal navigation defect. |

## Confirmed corrections

1. `admin/src/pages/TriggersPage.tsx:43`: legacy `?trigger=` selection was
   an effect calling the person-action dispatcher. It now uses `useRedirect`
   and forwards incoming location state to the canonical detail address.
2. `admin/src/pages/project/ProjectDashboardPage.tsx:105`: completed tile
   expansion used the person-action dispatcher and discarded all route state
   and the URL fragment. Cleanup now uses `useRedirect`, keeps pathname/query/
   fragment and removes only `expandFrom` from a copied state object.

Both corrections preserve the existing screen appearance. They implement the
standing automatic-navigation contract; no assertion is made that every lost
state field had a demonstrated user-visible consumer.

## Consumer verification

The actual dashboard arrival journey passed at 1280 and 390 pixels on PR base
and final source, including origin Back, rectangle cleanup, phone reload and
rotation. Its [evidence ledger](evidence/navigation/README.md) records source
provenance and limitations. The legacy trigger journey's navigation assertions
also passed both widths with settled-history screenshots on the integrated
team-path source. Its [paired evidence](evidence/navigation/trigger/README.md)
includes all sixteen frames, assertion results, provenance and image hashes.
The actual PR-base phone journey retained `expandFrom` through reload. Rotating
that entry to desktop consumed it through the split-layout expansion path.
The corrected single-layout arrival consumes the unused rectangle after stack
settlement without running tile motion. Final browser verification passed.

Actual retained single/split model-account journeys confirm that ordinary
Accounts/Back already preserves the Store dialog and its scroll on both revisions.
The baseline subscription chooser opens a popup; New Agent's adjacent in-app link
requires discarding a durable draft. Store Cancel/reopen resets editable choices,
and a full document restart loses the baseline dialog because its route does not
own it. The correction uses the shared in-app account doorway, removes only the
durable New Agent leave guard, and gives installation shared draft persistence and
route-owned modal state. Existing-agent edit guards remain.

Final account verification passed on Maxis headless Chrome: ten creation/install
and eight existing-agent Settings cases per revision at 1280×900 and 390×900 touch,
plus final team-prefix navigation. The actual production viewport retains route
layers. The full document restart preserves the current production route through
the fixture address and browser storage; it is not a provider OAuth test. The
[268-frame ledger](evidence/navigation/accounts/README.md) records full exact-base
source, final source, synthetic transport limits, completion and fresh-form states.
The earlier simplified-frame ordinary-Back loss observation was a fixture artifact
and is excluded from the final evidence.

Before screenshots use PR base `c004348f7c26cf22320839e6be87bbb18ed1874b`;
the extension implementation base is `8ebd915d2b753bc1fe1712bcd22b0bfaa49db856`.
Maxis scoped ESLint passed for the modified product sources and trigger runner.
The navigation totality gate passed: 195 router paths, 138 surface rows,
11 seeded shadows and no dead rows. Admin TypeScript, including the e2e fixture
sources, passed. The focused Turbo install-draft gate passed all eight unit
tests with no skips; it checks current model/plan authority, not a database.

The local-only `pnpm --filter @nessie/admin test:e2e:legacy-trigger-context`
runner uses the actual SPA with controlled HTTP responses. Set
`NESSIE_TRIGGER_EVIDENCE_DIR` to an absolute directory outside the checkout;
`NESSIE_TRIGGER_MODE=before` records the old state loss on the PR base. It
checks canonical detail arrival, replacement history length, reload context
and browser Back to Projects at 1280 and touch-enabled 390. Each viewport
captures origin, canonical detail, reloaded detail and return. This fixture
uses incoming marker state to pin preservation; it does not claim that the
trigger page consumes that marker. Both widths passed against the PR base and
final source `81c4d6f90b`, including the upstream team-path integration.
Localhost uses an unprefixed route; tenant-basename coverage is separate.
