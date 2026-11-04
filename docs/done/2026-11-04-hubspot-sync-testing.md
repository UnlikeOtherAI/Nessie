> Retired on 2026-11-04. Historical design only; HubSpot is now an agent connector.

# HubSpot sync verification

Read [the testing standard](../standards/testing.md) first. Do not run these
tests against a customer or shared development database, and do not start a
server on another worktree's ports. Announce heavy work on Resources — Minis.

## Provider and database contract

Create and migrate a disposable Postgres database using the normal Prisma
workflow. Export its `DATABASE_URL` and the fixture encryption ring/version
from CI, then run:

```sh
TURBO_CONCURRENCY=1 pnpm exec turbo run test:hubspot-sync --filter=@nessie/api --concurrency=1
```

This uncached Turbo task builds workspace prerequisites before the focused
API tests. It includes the existing HubSpot customer and delegated DeepCRM
resolution and Clients record-editor tests beside `api/test/hubspot-sync-*.test.ts`. Database tests
require `DATABASE_URL`; a run reporting skips is not database proof.

The provider fixtures exercise bounded pages, historical email content and
its redaction marker, unique customer upserts, pipeline/stage identifiers,
DeepCRM's schema/approval contract, activity timestamps and additive
relationships. Field tests exercise both-way baselines/conflicts, names,
addresses, lists, currency, dates, option IDs, payload size and privacy.
Matching tests exercise exact identifiers, non-English names and companies,
model unavailability, incomplete searches and invalid candidate IDs.
The real shared-model client is exercised through a reasoning-completion
protocol fixture: the former small allowances exhaust before JSON, while
query suggestions and ranking complete with the matching allowance. A
still-truncated response preserves review and performs no customer writes.
Provider identifier tests cover multi email/domain membership, scalar equality,
case canonicalization, shared identifiers, missing/archived attributes, and
dirty identifiers held for review without hiding unrelated provider refusals.

Postgres tests use the production services and route gates with fixture
provider boundaries. They cover live entitlement, members/agents/foreign
teams, Origin/JSON mutation requirements, connection encryption/reuse,
paired-record re-import, historical email without inbox or agent activity,
stale previews, unknown delivery reconciliation, competing leases and stop
fences. Seeds and cleanup are scoped to each fixture organization.

## Rendered flow

With free, fixed ports for this worktree, run:

```sh
NESSIE_API_PORT=5514 NESSIE_ADMIN_PORT=5515 \
NAV_E2E_API_PORT=5514 NAV_E2E_ADMIN_PORT=5515 \
pnpm --filter @nessie/admin test:e2e:hubspot-sync
```

The suite owns a Vite dev server, verifies the served `@vite/client`, runs
Chromium headless and stops its own server. HTTP fixtures drive the real
router, settings navigation, facade and components; no CRM credential or
customer account is touched. The fixture never claims a live provider pass.

The desktop flow opens Clients' CRM doorway, connects a masked token,
chooses directions (each saved as it is chosen, with no Save button), edits
stage/currency/custom mappings, reviews similar
names with distinct companies, resolves a field conflict, imports historical
email and reaches completed progress. Recovery cases cover pause/reload,
stale preview, unknown delivery, exact-ID search, adoption and stop, bounded
scan-window continuation, connection
reuse, account/team draft boundaries and an unavailable team deep link.
Phone checks cover all seven locales, accessible direction controls and
horizontal overflow and control clipping after a choice; phone mappings,
matching and historical email review are exercised too. Member and
missing-template screens are also captured.

Screenshots are saved outside the disposable worktree under
`~/.nessie/testing/hubspot-sync-20260930/screenshots/`. Inspect the desktop
matching/history screens and representative phone captures before delivery.

## Verified on 2026-09-30

The macOS worktree used two dedicated migrated databases on the existing
Minis Postgres container, leaving `nessie_shared` untouched:

- Focused API/provider/database suite: **68 passed, zero skipped** through Turbo,
  including continuation from a saved cursor without losing scanned items.
- Clients spreadsheet-import/provider regression suite: **111 passed, zero skipped**,
  including shared-transport write-refusal classification after integration.
- Admin and shared-schema suites: **2,965 and 496 passed, zero skipped** through Turbo.
- Browser-cloud regression suite: **94 passed, zero skipped** in two runs,
  including a barrier proving overlapping personal-grant activation.
- API, admin and browser-cloud TypeScript checks passed. A cold API declaration
  build passed with its package-scoped 5 GiB heap; diagnostics reported about
  4.2 GiB used by the combined schema graph.
- Root `pnpm lint` passed all repository guards and 44 package lint tasks.
- Headless Chromium passed desktop setup/review/recovery, all seven phone
  locales, phone mappings/matching/history, member status and schema repair.
  German/French phone layouts and customer/email review screenshots were inspected.

## Limits of this evidence

The tests do not connect a real HubSpot portal, obtain real UOA delegation,
import customer data, download attachment bytes or verify production
promotion. A real connection still needs the selected object scopes,
`sales-email-read` for history, the DeepCRM templates and schema permissions.
