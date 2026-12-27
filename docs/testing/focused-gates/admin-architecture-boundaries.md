# Admin architecture boundaries

Run `test:admin-architecture` through Turbo for `@nessie/admin` and `@nessie/api`, with
`DATABASE_URL` exported and concurrency 1. The API task requires a real migrated PostgreSQL database: it creates isolated
fixtures and verifies regular and organisation-wide team creation responses.
It also covers public policy action serialization, wire response rejection,
identity-snapshot migration, in-memory entitlement retirement, route dispatch, key families and registry totality.
Local-only `test:ui:admin-architecture` covers scoped Knowledge selection,
policy command refusal/invalidation, cache retirement and avatar presentation.
The unit-only ordinary admin test command remains unchanged.
[Navigation gates](../admin-homes-navigation.md) cover route admission, shared Agents tabs, Super users access and the Workflows menu; local headless `@nessie/admin test:e2e:admin-menu-placement` covers menu placement, the red Danger tab and tool-review selection/recovery.

`test:e2e:admin-architecture` runs the actual team settings and Ops routes with
controlled HTTP at desktop/phone widths: parsed externally managed teams,
reload, v1 cleanup, malformed responses, telemetry refresh and manager refusal.
Set `ADMIN_ARCHITECTURE_EVIDENCE_DIR` outside the checkout for screenshots.
`node admin/e2e/navigation-forms/run.mjs --surface=policy` narrows the existing
form journey to the moved policy operations. `--surface=security` captures and
asserts the change-password field errors at 1280 and 390 px; add `--before` when
running the same capture script against the base revision. `--surface=sprint`,
`--surface=custom-app` and `--surface=pricing` capture the sprint name, malformed
custom app address and pricing required/rate errors at 1280 and 390 px. The
synthetic API asserts invalid submissions do not persist; the custom app's
malformed URL attempt is rejected by the fixture API after the browser check is
disabled. Discovery refusal and URL field validation both give a single
correction beneath App address. Editing clears the error and keeps Name.
An empty address stays local. For paired captures, apply the fixture and runner changes to the
`30f9d27e89` checkout without product-source changes, run the selected surface
with `--before`, then run it on the final branch without that flag. The
unfiltered fixture also tests unrelated news, security and backlog flows.
Billing-cycle/invoice and routed tool-feedback journeys cover the other moved
facades. The composer-send-recovery
journey verifies uploaded attachment persistence/retry; the connected-mail
journey accepts `--attachments-only` to cover Gmail/mailbox upload, removal,
reload and send without unrelated mail workflows. Contextual menu history uses
`NESSIE_TREE_RETURN_ONLY=1 node --import tsx admin/e2e/agent-conversations/run.mjs`
with a real migrated test database. The current-team relay and generated-image
fallback use `node admin/e2e/team-avatar-switcher/run.mjs`.

The focused `@nessie/admin` journey `test:e2e:form-validation-settings` captures
submit-time errors from the real login and bootstrap pages, automatic-membership
domain form, secret dialog, telephone number form, APNS and FCM credential cards,
and status creation and scheduling forms. It asserts field error associations
and that invalid submissions do not call their mutations. Run with
`--surface=<name>` and `--before` to collect matching baseline screenshots;
screenshots use 1280×800 and 390×844 viewports.

`pnpm --filter @nessie/admin test:e2e:billing-privacy` exercises the fixed-seat
upgrade refusal on the plan controls at 1280×900 and 390×844. An empty
seat count shows the shared inline field error, associates it with the number
input, and makes no hosted billing request. Credit-budget creation saves only
when Add budget is clicked. Clicking it with the required cap blank now shows a
shared inline field error and sends no write; the same journey then adds a
valid budget. It verifies desktop and mobile layouts, field ARIA and write
blocking. Billing uses `test:billing-mode` (API/team-admin), `@nessie/admin test:e2e:billing-mode` and `test:e2e:billing-access`; see [customer billing](../../standards/customer-billing.md).

`pnpm --filter @nessie/admin test:e2e:app-store-purchases` renders the credits,
plan, add-on, statement and credit-refusal surfaces as each shell publishes
itself: web (1280 and 390), the Developer ID Mac app, Android, the iOS app and
the Mac App Store build. The first four must show every purchase control and the
two App Store apps none, while all keep the balance, owned add-ons and
cancellation. `--before` only captures screenshots; set
`NESSIE_APP_STORE_PURCHASES_PROOF_DIR` to choose where.
