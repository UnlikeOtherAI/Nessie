# Clients import browser evaluation

The durable importer flow uses the real admin router, account coordinator,
facades, shared Dialog, form controls and table components. Only the import
and CRM HTTP boundaries are fixtures. It never writes to a provider or a local
database. Backend parser, provider and real Postgres integration tests remain
necessary to verify those boundaries.

Install frozen dependencies, build the admin prerequisite packages through
Turbo, and run headless on the worktree's own fixed port pair:

```sh
pnpm install --offline --frozen-lockfile
pnpm exec turbo run build --filter='@nessie/admin^...' --concurrency=2
NESSIE_API_PORT=5504 NESSIE_ADMIN_PORT=5505 \
  COMMS_SHOTS_DIR="$HOME/.nessie/testing/clients-import/screenshots" \
  pnpm --filter @nessie/admin test:e2e:comms-import
```

Choose a free pair before starting; the numbers above are an example. The
existing browser harness verifies that Vite belongs to this worktree, verifies
`@vite/client`, and stops the server it starts. `CHROMIUM_PATH` can point to an
installed Chromium when Playwright's usual browser path is unavailable. The
flow also runs within `test:e2e:comms`, sharing the same page harness.

`admin/e2e/comms/client-import.mjs` proves:

- Explicit destination, upload formats including TXT, saved native version
  selection and private-source disclosure refusal before preview.
- A real model failure state, deliberate suggestion retry, editable literal
  sample columns, duplicate/blank headers, Ignore and a new property's label.
- Validation of every row beyond the sample, receipt paging, corrections back
  to mappings, optional validation skip and named property-preparation states
  with zero row executions.
- Serialized pages using the hash returned by confirmation, partial outcomes,
  final uncertainty routed to Results, authenticated issues download,
  deliberate replay and reconciled counts.
- Existing record links, independent live custom properties, and an inline
  property access error with Retry while the base record stays readable.
- Closing after one in-flight page, URL reload without automatic writes,
  explicit resume, refused cancellation staying paused and account switching
  without previous-account samples or further requests.
- Changed authority after one page with immutable mappings and reachable
  partial receipts, explicit resume after repair without property preparation,
  followed by expired staging without a sample or row replay.
- A fresh source-access refusal clears the previously authorized sample and
  permits a new import without requiring cancellation of the revoked batch.
  A refused receipt read also clears source metadata and fences the response
  from an already-admitted replay.
- Receipts beyond the 200-row API bound, plus mapping at 390 and 1440 pixels
  in Czech, German, both English variants, Spanish, French and Italian.

Screenshots are written outside the worktree and should be inspected before
delivery. This evaluation proves product reachability and interaction; it does
not claim live provider, production promotion or native-device verification.

The meaningful pure regression cases live in
`admin/test/customer-import-mapping.test.ts`: original column positions,
required/default/read-only destinations, cross-language structural property
keys, blocked lifecycle recovery, safe errors and the source-query contract.
Run package tests through Turbo with `DATABASE_URL` supplied as required by
[the testing standard](../standards/testing.md); do not rely on a direct
package invocation against stale shared package builds.

The focused API suite runs real spreadsheet bytes, provider HTTP fixtures,
exact saved-version authorization, PostgreSQL claims and receipts, cleanup,
and encryption-root rotation. Use a dedicated disposable database, generate
Prisma and apply migrations before running it; do not use the shared dev DB.
With that database's `DATABASE_URL` exported:

```sh
pnpm prisma:generate
pnpm --filter @nessie/api prisma:migrate:deploy
pnpm exec turbo run test:customer-imports --filter=@nessie/api --concurrency=2
```

The ordinary API test glob includes these regression files too. Provider and
model responses are controlled fixtures; passing this suite does not claim a
live CRM write or production promotion.
