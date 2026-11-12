# Dashboard results and private sources

The focused regression gates passed on Maxis at `abb1cf4fe2`: dashboard 64,
worker 11, API 4, schemas 24 and admin 9, with zero skips. Browser verification
passed for the designer, visuals, links and tables at desktop and phone sizes.
Do not roll out until the remaining integrated checks and cached-client
compatibility checks below are complete.

## Contract

A source reader can publish selected results to a dashboard in the same team.
Dashboard and embed-container grants admit recipients independently of raw
source access. The source's archive state and original authority still gate
current, historical, snapshot and conversation reads. Removing a widget does
not erase the authority floor of its retained conversation/version history.

HTTP sources retain the existing immutable epoch, prepare/consume primitives
and source grants. Static imports capture `authorizerOrigin` on their immutable
material row with `captureHumanAuthorityReference`. A read prepares that saved
original through the request's admission, then consumes current original
custody, team membership and source basis. No profile or UOA membership is
copied. Serialized or substituted prepared objects are not receipts. Raw files
still use `assertDashboardSourceReadable`; the generic attachment and retained
attachment import paths cannot substitute an uploader or dashboard grant.

Bindings and changed/removed filter predicates require source access. Layout
changes do not. Display-only filter labels remain visible, but source predicate
values are absent for readers without source access; their empty values arrays
are intentionally invalid as write inputs. Source notes expose private names,
URLs, references and digests only to source readers. An explicitly authored
attribution label is dashboard content. Parser and attachment IDs are not notes.

## One display computation

`packages/schemas/src/dashboard-result.ts` computes the server result and the
existing admin fixture renderers' input. Production renderers consume that
result without aggregating it again. Formatting and the existing React chart,
table, link and interaction components remain in place.

- Stat: latest numeric value, comparison ratio and selected sparkline series.
- Status: mapped state and selected timestamp, without the raw state value.
- Gauge: latest measurement and target.
- Time series: bound time and numeric series, in existing source order.
- Bar: category aggregation, existing sort and category limit.
- Donut: positive category totals and existing limit, then palette-sized slices
  and the aggregate Other value. Hidden category names do not cross the boundary.
- Scatter: numeric pairs and explicitly bound labels; undrawn rows are removed.
- Table: sorted selected rows, selected columns and bound link destinations;
  total row count and bar maxima preserve the existing footer and scales.

Stored filters run before the existing compact cap, then result projection.
Frozen snapshots retain presentation and exact dataset together. They never
use today's filters or latest source dataset. Archived-project reads retain
their pinned dataset and frozen source presentation. Reads recheck after
storage yields; snapshot capture rechecks the widget and presentation under
the dashboard/widget locks.
Snapshot reads also recheck the recipient and current container after a storage
failure. A revoked recipient receives no frozen definition or error projection;
an admitted recipient still receives the existing unreadable-dataset state.

## Legacy inventory and deployment hold

Migration `20261112091000_dashboard_result_authority` is additive and performs
no authority or filter backfill. It is in the existing incompatible-migration
manifest: drain old API/worker readers and writers because they can still return
raw datasets and create uncaptured records. Deploy the matching admin renderer.
Do not treat database compatibility alone as permission to serve old clients.
Older cached admin versions ignore the new aggregate metadata and can display
incorrect stat comparisons, donut Other totals and table scales. This candidate
does not add a client-version negotiation framework; verify the existing admin
update/compatibility mechanism before rollout, including cached native web views.

Run these read-only inventories on the actual deployment database and record
the counts in deployment evidence. An empty fixture database does not establish
that a deployment has no legacy rows. These queries require the additive
columns; before migration, every existing material and snapshot is legacy,
so omit the corresponding `IS NULL` predicate.

```sql
SELECT s.organization_id, s.team_id, count(*) AS held_static_sources
FROM dashboard_data_sources s JOIN dashboard_source_materials m ON m.source_id = s.id
WHERE s.kind = 'static' AND m.authorizer_origin IS NULL
GROUP BY s.organization_id, s.team_id;

SELECT organization_id, dashboard_id, count(*) AS held_snapshots
FROM dashboard_widget_snapshots WHERE presentation IS NULL
GROUP BY organization_id, dashboard_id;

SELECT s.id AS source_id, w.dashboard_id
FROM dashboard_data_sources s JOIN dashboard_source_materials m ON m.source_id = s.id
JOIN dashboard_widgets w ON w.source_id = s.id
WHERE s.kind = 'static' AND m.authorizer_origin IS NULL;
```

Existing provenance, basis and `createdBy` do not identify an original UOA
receipt. Existing snapshots do not identify their original filter state. Do not
adopt a newer login, overwrite those rows, silently rebind widgets or declare a
current filter to be historical. Static legacy rows are held; snapshot rows
without a captured presentation render unsupported. Other installations need
their own inventory and an approved repair or deletion decision. No new
consent/sign-in control is implemented, and deployment never deletes these rows
automatically.

On 12 November 2026, the user explicitly chose deletion for the hosted greenfield
deployment. A fresh inventory matched the original 13 static imports and eight
widgets on one archived dashboard, with zero snapshots, document-version
references or embeds. A transaction rehearsal rolled back successfully before
the cleanup was applied. The cleanup removed those imports, 13 normalized
datasets, eight widgets, nine dependent versions and eight delta records;
it retained the dashboard container and the separate live dashboard's seven
widgets. The deployed FileService then deleted the 26 exclusively owned original
and normalized attachments with storage accounting. Direct storage reads
confirmed all 26 objects absent. Both stages appended audit entries under
request `e75be78f-1d18-4db3-9182-88f1485ad638`. No original-authority backfill or
editor re-import is required for those deleted imports. This was a bounded
operator cleanup of the inventoried IDs, not a migration policy for other data.

## Required Maxis verification

Use an isolated freshly migrated database, `TZ=UTC`, the repository's normal
hosted test encryption ring, and bounded Turbo concurrency. Keep the connection
string and ring out of logs. From the integrated revision on Maxis:

```powershell
# DATABASE_URL and the hosted test ring are exported through the existing test harness.
$env:TZ = 'UTC'
$env:TURBO_CONCURRENCY = '2'
pnpm exec turbo run test:dashboard-authority --filter=@nessie/dashboard --filter=@nessie/api --filter=@nessie/worker --concurrency=1
pnpm exec turbo run test:dashboard-links --filter=@nessie/schemas --filter=@nessie/admin --concurrency=1
pnpm exec turbo run lint typecheck build --filter=@nessie/dashboard --filter=@nessie/schemas --filter=@nessie/admin --filter=@nessie/api --filter=@nessie/worker --filter=@nessie/web --concurrency=2
pnpm lint:translations
pnpm lint:migrations
pnpm lint:release-notes
pnpm --filter @nessie/admin test:e2e:dashboard-designer
pnpm --filter @nessie/admin test:e2e:dashboard-visuals
pnpm --filter @nessie/admin test:e2e:dashboard-links
pnpm --filter @nessie/admin test:e2e:dashboard-tables
```

The focused gate adds pure result tests for every widget kind and real
PostgreSQL/FileService/filesystem cases for private import publication, raw
denial, layout versus filter changes, frozen filters, archived projects,
unauthorised containers, cross-team denial, mid-read archival, zero-mirror UOA
original custody and serialized/revoked receipt rejection. Existing independent
HTTP-grant and parent attachment regressions remain in the same gate. These
cases are included in the passing focused gates recorded above. Those gates
use the isolated `nessie_sanitation_test_20261112` PostgreSQL database and real
filesystem storage; they do not establish production migration readiness.

Manually use the real project Dashboard doorway at desktop and phone sizes on
base and candidate. Compare all eight kinds, zero/null/negative values, category
ties, folded Other, compact embeds, table scrolling/links/expansion/footer/bar
scales and active filter labels. Exercise private-source creator and recipient
accounts; inspect API responses and attempted source list/probe/credential/raw
downloads. Check shared conversations and historical views after revocation,
source deletion and dashboard/container access changes. Review the changed
`/docs/dashboards` paragraph under English and another locale header.

The four browser journeys above capture screenshots only with `--capture`;
ordinary checks retain their assertions without spending the PR image budget.
Table geometry reports still use the configured external evidence directory.
No screenshots were captured for this candidate. UI suites remain local-only;
no native build is requested.
