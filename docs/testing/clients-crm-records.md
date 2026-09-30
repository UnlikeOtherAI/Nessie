# Businesses and contact/business custom fields

The [CRM records contract](../standards/clients-crm-records.md) names the UI
doorways, provider authority, supported controls and human write gates.
The [completed implementation brief](../done/2026-09-29-clients-businesses-fields.md)
records the reviewed scope.

## Repeatable verification

`pnpm --filter @nessie/admin test:e2e:crm-records` starts the hot-reload admin
on the worktree's resolved ports, then walks the real router/components with
intercepted HTTP responses for HubSpot and DeepCRM at 1440 and 390 pixels.
It covers business creation and changed-key edits, custom definitions and
values for both kinds, field archive/confirmation, permission refusals,
same-ID object separation, redaction, legacy-link ambiguity and discovery
failure/retry. Screenshots use `CRM_SHOTS_DIR`, or the user-state testing
directory outside the checkout; Chromium runs headless.
An admitted create whose response cannot be confirmed sends one request and
asks the person to check the CRM before another attempt.

The API provider tests and PostgreSQL route tests live in
`api/test/comms-crm-records-{providers,db}.test.ts`. Run them through the
Turbo prerequisite graph or the isolated CI test-leg runner, with a dedicated
migrated `DATABASE_URL`. The route fixture supplies the admitted human ID and
UOA subject directly; it stores no human profile or membership copy.

## 2026-09-30 verification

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

The browser data is a fixture, and the API tests use controlled provider
responses. These results do not prove live-provider writes or production
promotion. HubSpot has no atomic record compare-and-swap. The older internal
User profile mirrors remain a separate
[UOA refactor and migration](../plans/2026-08-14-uoa-sso-gap-analysis.md).
