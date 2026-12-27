# Clients, businesses and rich CRM profiles

The [CRM records contract](../standards/clients-crm-records.md) names the UI
doorways, provider authority, supported controls and human write gates.
The completed implementation brief
records the reviewed scope.
The rich-profile brief and its
completed review
cover native structures, relationships, typed fields and recoverable setup.

## Repeatable verification

`test:e2e:crm-pagination` opens a filtered record directory at 1280 and 390 pixels.
It refuses the team CRM, catalogue and directory reads in turn. Each Retry
must preserve the team, record type and search, then show the matching row.
A missing record type must never produce an unscoped read or an empty results message.

The admin `test:crm-recovery` Turbo gate checks active/deleted cache separation,
record-prefix and CRM-root invalidation of both views, and revision-only
placeholder reuse within the same authority/team/object/record bindings.
The `test:document-workflow` gate includes the query-key invariant scan: record
view keys must come from `commsCrmKeys.recordDetailView`, while `recordDetail`
remains their invalidation prefix. Export `DATABASE_URL` and run both with
`--filter=@nessie/admin --concurrency=1`. These cache checks use React Query's
real supported interface without rendering a changed UI.

`pnpm --filter @nessie/admin test:e2e:crm-records` starts the hot-reload admin
on the worktree's resolved ports, then walks the real router/components with
intercepted HTTP responses for HubSpot and DeepCRM at 1280 and 390 pixels.
It covers business creation and record fields saved as they change: a
changed-key PATCH on Enter and on leaving a field, the versions read again
between writes (the fixture refuses a stale record or authority version), a
change made elsewhere reloading the record with "Updated by someone else just
now", a DeepCRM confirmation declined and confirmed, a required field held
with its rule and nothing sent, and a refused long text kept for Retry. It
also covers custom definitions and values for both kinds, field
archive/confirmation, permission refusals, same-ID object separation,
redaction, legacy-link ambiguity and discovery failure/retry. Screenshots
use `CRM_SHOTS_DIR`, or the user-state testing directory outside the
checkout; Chromium runs headless.
An admitted create whose response cannot be confirmed sends one request and
asks the person to check the CRM before another attempt.

The `test:e2e:crm-person` journey at both widths refuses the first linked
contact on Details with one and two links. The job title stays available.
Check for a single Retry, no empty message, no substitute language editor
and no duplicate review. Restore the contact and retry to see both addresses.
Open History, then simulate the second contact merging into the first
between the assignments and contact reads. Retry must re-read the assignments
and restore History with one contact. Repeat on iOS and Android with recorded
responses. The native checks are `mobile/test/clients-routes/run.mjs` and
`RecordContactsTest`.

On iOS and Android, open Locations with the same selected-team directory
responses as `admin/e2e/crm-records/mapping-errors.mjs`. A failed CRM scope
with zero records should show just the setup guidance. Members should see
who can finish setup, and admins should see how to review it. With a ready
directory, switch to Deleted and search for a missing name. Expect “No
records match.” Clear the search and expect the deleted records again, or
“No deleted records.” when there are none. The Swift Clients routes check
and Android `RecordDirectoryTest` cover these choices.

For paired field-definition validation captures, set
`CRM_FIELD_VALIDATION_ONLY=1` to stop after the empty name, empty select
options, and empty reference targets (DeepCRM) states at both viewport widths.
Set `FORM_VALIDATION_EXPECT_INLINE=0` when capturing a baseline revision so
the journey records its pre-change submission state without expecting inline
field errors.

The API provider tests and PostgreSQL route tests live in
`api/test/comms-crm-records-{providers,db}.test.ts`. Run them through the
Turbo prerequisite graph or the isolated CI test-leg runner, with a dedicated
migrated `DATABASE_URL`. The route fixture supplies the admitted human ID and
UOA subject directly; it stores no human profile or membership copy.

`pnpm --filter @nessie/admin test:e2e:crm-profiles` walks HubSpot and DeepCRM
at 1280, 820 and 390 pixels (`CRM_PROFILE_WIDTHS=1280,390` walks only
those). It creates two venues belonging to one business, overnight opening
hours and a dated closure, concurrent and historical affiliations, precise
turnover observations and a selected current turnover, social profiles, and a
custom native record type with an editable field. It checks lossless
structured values saved as the composite field is left, parent-specific
creation drafts, relationship replacement recovery after reload, native
confirmation, and identity changes. Every feature screenshot asserts no horizontal overflow.
`CRM_PROFILE_SHOTS_DIR` overrides the user-state screenshot directory.

The same suite exercises reviewed model mappings and setup continuation at
1440 and 390 pixels for both providers. It verifies manual recovery after an
ambiguous provider response, native object doorways, capability refusal in
all seven locales, permission refusal, external approval and reader access.
Fixture provider responses are intercepted; the suite does not write to a
live HubSpot or DeepCRM account.

For the focused read-only hours journey, run `node
admin/e2e/crm-records/hours-readback.mjs` from the repository root. It opens a
location from the ordinary Locations list at 1280 and 390 pixels and checks
weekly, split, overnight and midnight hours, unknown/closed/24-hour states,
time zone and dated exceptions. It also checks empty/malformed values,
redaction, the existing editable control and uninterpreted native JSON, with
no record writes. `CRM_HOURS_SHOTS_DIR` chooses the screenshot directory;
`CRM_HOURS_EXPECT_READABLE=0` captures the base renderer for comparison.

`pnpm --filter @nessie/admin test:e2e:clients-menu` checks the Clients menu at
320, 820 and 1280 pixels. It verifies standalone Dashboard and Channels,
uppercase toggle-only sections with chevrons, and the Contacts plus opening
the shared creation dialog for the current team. `test:e2e:comms` covers the
full existing Clients workflow, including import recovery in seven locales.

`pnpm --filter @nessie/admin test:e2e:clients-lifecycle` opens the People
disclosure from Outbox at 1280 pixels and the Clients menu at 390 pixels.
It checks the named loading state, setup and team messages, a ready list
with no stages, Retry after provider failure and refusal without Retry.
Check that folding finishes before the children disappear and that the saved
choice survives reload. On iOS and Android, tap People to open the directory,
then return and use its arrow. Verify links appear before counts, a failed
refresh keeps the links with Retry, and a refusal removes them.

`pnpm --filter @nessie/admin test:e2e:clients-loading` exercises the actual
Clients menu, Inbox, Contacts and conversation reader at 1280 and 390 pixels.
It holds definition reads to inspect the shared loading state, then holds counts
while asserting stage links work, reloads a collapsed Lifecycle branch and
reopens it, holds a background Inbox refresh while checking existing rows, and
verifies collapsed parents do not fetch their expanded children. It retains
rows during transient Inbox/Contacts failures and checks accurate refresh copy
remains visible after scrolling long lists. It tests both HTTP 503 and a
typed provider-unavailable answer after stage labels were ready, then a 403
that removes those labels and shows an access note without Retry. Restoring
access and reloading restores the choices. A separate cold failure retains
load-failure wording and Retry. `COMMS_SHOTS_DIR` chooses its
screenshot directory. The HTTP fixture boundary is explicit; it makes no live
CRM requests. The focused `test:clients-lifecycle` Turbo gate includes provider
metadata/count contracts, caller-scoped cache/revision/denial checks, and the
PostgreSQL Inbox and overview route suites. Export `DATABASE_URL` for that gate.

For a repeatable call-count profile, run `node --import tsx
api/scripts/profile-comms-stage-reads.ts <output.json>` after the focused Turbo
prerequisites. It compares the previous label operation (`lifecycleSummary`)
against `lifecycleStages` using the actual HubSpot and DeepCRM adapters, ten
stages and a synthetic delayed transport. Its timings exclude authentication,
SQL and actual CRM latency; they are not production latency measurements.

With a dedicated migrated `DATABASE_URL` exported, run the focused API
prerequisites and suites together:

```sh
pnpm exec turbo run test:crm-profiles test:customer-imports test:hubspot-sync --filter=@nessie/api --concurrency=1
```

These suites cover provider-native model setup and receipts, automatic
standard record-type provisioning (`client-profiles-auto-provision-db.test.ts`:
member refusal, idempotent install, kept custom mappings, approval back-off and
agent-run refusal), frozen DeepCRM confirmation, relationship recovery, schema administration, live human/team
entitlements, scoped native IDs, existing contact/business records, import
and sync. Some provider and record tests belong to more than one suite;
their per-suite counts are not a unique-test total.

## 2026-09-30 foundation verification (PR #1031)

- On Minis (Windows), 32 CRM provider/route/entitlement tests passed with
  zero skips, including the existing customer adapter tests. The database
  tests used an isolated disposable PostgreSQL database.
- After integrating spreadsheet import, all 110 focused import tests also
  passed with zero skips. Canonical and ambiguous legacy contact read routes
  are covered by the expanded PostgreSQL fixture.
- All 39 API/admin typecheck tasks passed. All 2,964 admin and 496 shared-schema
  tests passed with zero skips.
- On dictator (macOS), all four provider/viewport CRM browser workflows
  passed. Desktop, phone, field-definition and discovery-failure screenshots
  were inspected; pages had no uncaught errors or horizontal overflow.
- The existing Clients browser workflow passed, including contact creation,
  import recovery in seven locales, and the native screen bar's Back action
  returning to the Clients menu. Imported values use the shared editor, and
  field permission refusal preserves the basic contact read with Retry.
- Scoped ESLint and `git diff --check` passed. Required CI checks remain
  the merge gate; local browser suites are not part of GitHub Actions.

## 2026-09-30 integrated rich-profile verification

- On dictator (macOS), 14 profile/record tests, 111 customer-import tests
  and 68 sync/provider/record tests passed through Turbo, all with zero skips.
  PostgreSQL coverage used a migrated disposable database on the existing
  Minis container, never the shared development database.
- All 2,963 admin tests and 516 shared-schema tests passed with zero skips.
  All 39 API/admin typecheck tasks, root lint and `git diff --check` passed.
- All six rich-profile browser journeys passed, together with the four
  responsive setup flows and all seven locale/capability states. Desktop,
  tablet and phone screenshots were inspected, with no uncaught page errors
  or horizontal overflow.
- The four existing contact/business browser journeys, the complete Clients
  workflow, the three-width menu evaluation and standalone import recovery
  passed. The regression fixtures use each provider's actual object-ID shape.

The browser data is a fixture, and the API tests use controlled provider
responses. These results do not prove live-provider writes or production
promotion. HubSpot has no atomic record compare-and-swap. The older internal
User profile mirrors remain a separate
UOA refactor and migration.
