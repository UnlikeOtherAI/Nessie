# Central browser billing checks

Run `test:browser-billing` through Turbo for browser-cloud, runtime, team-admin and admin
with a migrated `DATABASE_URL`. The billing adapter and UI recovery checks distinguish
credit shortages, budget limits, operator configuration, access and temporary outages.
Run browser-cloud's full test task and worker/API `test:finance-browser` for lifecycle changes.
See [central browser billing](../../standards/central-browser-billing.md#deployment-and-verification)
for provider recovery cases and the required Kelpie walkthrough; synthetic receipts do not prove live billing.

For manual refusal checks, start the isolated real API and select Vite config
`admin/e2e/browser-cloud/billing-manual.config.ts`. Set
`NESSIE_BROWSER_BILLING_FIXTURE=1` and `NESSIE_BROWSER_BILLING_FIXTURE_STATE`
to an owned scratch text file containing one of `provider`, `repair`, `setup`,
`access`, `outage`, `credits` or `budget`. The real admin receives explicit HTTP
fixtures only for availability and direct browser opening; every open is refused.
Use Kelpie on the Mac to navigate Settings → Connected accounts → Browsers and
the Browser column of a private self-conversation. Check the different messages,
Billing links, explicit retry and `/_manual/browser-billing-proof` request count.
This fixture never proves a provider session, live wallet debit or successful funding.
