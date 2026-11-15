# Central browser billing checks

Run `test:browser-billing` through Turbo for browser-cloud, runtime, team-admin and admin
with a migrated `DATABASE_URL`. The billing adapter and UI recovery checks distinguish
credit shortages, budget limits, payment setup/held seats, operator configuration,
access and temporary outages. Only HTTP 402 `NESSIE_BILLING_SETUP_REQUIRED` or
`BILLING_SEAT_PAYMENT_REQUIRED` offers neutral payment recovery; the same codes
with another status and `BILLING_PAYMENT_METHOD_BINDING_UNPROVEN` remain generic
temporary failures.
Run browser-cloud's full test task and worker/API `test:finance-browser` for lifecycle changes.
The latter also covers account-directory retirement, operator-only management, cookie-import payer identity,
Clients service configuration, and the independent deployment credentials. The admin billing gate includes
its navigation, route-catalog and mutation-feedback checks; team-admin checks the Designer's setup guidance.
Service tests simulate platform configuration with scoped backing rows through a Prisma query extension,
so parallel suites never create or modify a shared installation singleton.
See [central browser billing](../../standards/central-browser-billing.md#deployment-and-verification)
for provider recovery cases and the required Kelpie walkthrough; synthetic receipts do not prove live billing.

Run `pnpm exec turbo run test:browser-contract --filter=@nessie/team-admin`
with `DATABASE_URL` pointing to the migrated Nessie `browser_billing` test database,
`UOA_BROWSER_CONTRACT_ROOT` naming the prepared UOA candidate checkout and
`UOA_BROWSER_CONTRACT_DATABASE_URL` pointing to its separate `browser_billing` database.
Prepare UOA dependencies, its generated Prisma client and protocol build first.
Turbo builds the Nessie adapter and its dependencies. UOA creates a freshly migrated
schema for each case; cleanup removes only fixture-owned Nessie rows and that schema.

This gate sends the production Nessie adapter through UOA's actual Fastify routes,
actor signatures, scoped assurance, runtime-key checks, wallet locks and ledger.
It covers shared-session attribution, concurrent holds, 60/60.001-second rating,
revocation, wrong key purpose/issuer and lost create/settlement responses.
Browserbase HTTP, opening credit and Stripe account identity are synthetic.
The gate does not establish real provider response compatibility, payment collection
or a paid production debit. Capture and verify those separately through Kelpie.

`browserbase-usage.test.ts` replays the sanitized real lookup and terminal response
captured on 15 November 2026. The bounded live REST probe that produced it created
one session with a 60-second timeout, found that exact session by metadata and
confirmed completion after requesting release: 3.213 seconds and zero proxy bytes.
Its dashboard state was inspected and captured in Kelpie on the Mac. It did not
pass through a production UOA wallet or navigate a customer page.

To repeat the production-client provider contract, set
`NESSIE_BROWSERBASE_BILLING_PROOF=1`, `BROWSERBASE_API_KEY` and
`BROWSERBASE_PROJECT_ID` in a protected test environment and run browser-cloud's
`test:browser-billing` task through Turbo with those variables passed through.
This opt-in test creates one paid session, limits it to 60 seconds and confirms
metadata lookup and terminal receipt parsing. Never print or commit its key.

For manual refusal checks, start the isolated real API and select Vite config
`admin/e2e/browser-cloud/billing-manual.config.ts`. Set
`NESSIE_BROWSER_BILLING_FIXTURE=1` and `NESSIE_BROWSER_BILLING_FIXTURE_STATE`
to an owned scratch text file containing one of `provider`, `repair`, `setup`,
`access`, `outage`, `credits`, `budget`, `payment`, `paymentGate` or `outageGate`.
The last two exercise the general API access hook refusing before the browser route.
The real admin receives explicit HTTP
fixtures only for availability and direct browser opening; every open is refused.
Use Kelpie on the Mac to navigate Settings → Connected accounts → Browsers and
the Browser column of a private self-conversation. Check the different messages,
Billing links, explicit retry and `/_manual/browser-billing-proof` request count.
This fixture never proves a provider session, live wallet debit or successful funding.
