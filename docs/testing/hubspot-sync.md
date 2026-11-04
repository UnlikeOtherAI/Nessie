# DeepCRM-only CRM verification

Run `pnpm exec turbo run test:crm-storage --concurrency=2` with `DATABASE_URL`
exported for an isolated test database. This checks automatic DeepCRM linking,
team/role boundaries, retry after a failed preparation, rejected HubSpot
selection, preserved historical credentials and no direct HubSpot consent or
import or contact-form traffic. These are local PostgreSQL checks, not production mutations.

Run `pnpm --filter @nessie/admin test:e2e:crm-storage` headless on Maxis for the
rendered provider-free settings, Clients setup, import choices and retired-route
redirect. Run `pnpm lint:translations` and `pnpm lint:navigation-surfaces` before
opening the PR. Browser suites are local-only and never invoked by CI.

Capture the base and final revisions with matching fixtures, theme and desktop/
phone viewports using `CRM_STORAGE_REVISION=before|after` and
`CRM_STORAGE_SHOTS_DIR`. The harness's assertions apply to the final revision;
the base capture records the former provider choice for review.

The [archived sync tests](../done/2026-11-04-hubspot-sync-testing.md) describe the
retired sync service, not an available product workflow.
