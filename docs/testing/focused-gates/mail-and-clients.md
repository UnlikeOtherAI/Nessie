# Mail and Clients focused gates

Mail processing, attachments, sender inboxes, Clients composition and Gmail Send recovery
follow the [mail verification checklist](../../standards/testing.md#mail-verification),
which retains their focused Turbo gates and local headless journeys.
Original hosted-mail authority is covered by `test:agent-email-processing` and
`test:agent-email-external` on the worker, `test:agent-email-identity` on team-admin,
and `test:agent-email` on the API. Runtime `test:enterprise-sso` also verifies the
canonical self-profile boundary. Export a migrated isolated `DATABASE_URL` for
all Turbo runs; the processing gate includes pending-work retention when the
original UOA credential is unavailable.

Customer-answer recovery and ordinary restart context fences share the API/worker
`test:clients-questions` gate in [support verification](../clients-questions.md).
Saved replies have a standalone local headless gate,
`pnpm --filter @nessie/admin test:e2e:comms-saved-replies`, for desktop WebMCP
list/create/import/picker/save-as edit and fixture readback plus the phone
directory layout. It uses the shared Comms API fixture and real admin components;
all writes are intercepted and no message is sent.

- Website chat — the contract's own tests run in `@nessie/schemas` `test` (`src/__tests__/website-chat.test.ts`), the widget's in `@nessie/website-chat` `test` (its look under a strict Content-Security-Policy is the local `pnpm --filter @nessie/website-chat check:csp`, headless Chromium, never CI), and the admin page's headless journey is `test:e2e:website-chat` on `@nessie/admin`; see [browser suites](../browser-suites.md) and [the plan](../../plans/2026-10-16-website-chat/overview.md#verification-built-here). The server's admin routes, the `web` endpoint record, a person's reply to a visitor and `GET /api/widget/v1/chat.js` are `test:website-chat-admin` on `@nessie/api` (Turbo, with a migrated `DATABASE_URL` and `TZ=UTC`); the Support template's prompt and policy are in `@nessie/team-admin` `test` (`test/website-chat-support-template.test.ts`). The public routes and intake have the Postgres gate `test:website-chat-public` on `@nessie/api` (export `DATABASE_URL`); it also checks primary-locale greeting translation, shared cache hits, source-generation invalidation, disabled policy, retries and publisher revocation. [api.md → Tests](../../plans/2026-10-16-website-chat/api.md#tests) lists the full coverage.
- Website chat CRM capture — `DATABASE_URL=… TZ=UTC pnpm exec turbo run test:website-chat-crm --filter=@nessie/worker` on a migrated database: the worker job against real rows with a fake DeepCRM that records every call and whom it was signed as ([the plan](../../plans/2026-10-16-website-chat/api.md#the-crm-capture-built)). It proves no live DeepCRM or HubSpot write.
- Website chat agent boundary — `DATABASE_URL=… TZ=UTC pnpm exec turbo run test:website-chat-agent --filter=@nessie/worker` on a migrated database: a visitor's wake gets only the Clients tools and knowledge reads fenced to the widget's team-wide answer folders, a read outside them is refused, and the widget's daily budget and pause stop the agent ([the Support agent](../../plans/2026-10-16-website-chat/support-agent.md#verification-to-write-with-it)).

- Mail arrival receivers, leased listeners and account recovery intervals use the focused `test:mail-events` Turbo gate and local headless account journey in [mail arrivals](../mail-arrival-events.md).

- SMS Admin mock review and Twilio field/flow evidence follow [the provider contract](../clients-sms-provider-contract.md) and [journey evaluation](../clients-sms-ui-evaluation.md); `dev:sms-review` uses the worktree's normal port resolver and no live provider calls.

- Production SMS credentials, shared API/worker runtime and unavailable UOA quotation/admission boundaries follow [deployment configuration](../../deployment/configuration.md#clients-sms-runtime); provider recovery and source evidence follow [the production ledger](../clients-sms-production-provider.md).

- Clients Add contacts (by hand, import, pasted text) and contact-list verification follow [the client import evaluation](../client-import-e2e.md), using this worktree's ports and a dedicated migrated database for API tests.

- Customer services follow [customer services](../../standards/clients-services.md#verification): `test:clients-services` through Turbo with a migrated `DATABASE_URL` exported; the schemas contract (`src/__tests__/customer-comms-services.test.ts`) and the drain-alone purpose in `@nessie/db` run there today, with the services writer's authority, revision and refusal cases in `@nessie/team-admin`, `@nessie/api` and `@nessie/worker` (`clients_service_configure`) and its strict tool arguments in `@nessie/runtime`; and in `@nessie/worker` the service run's toolset and refusals (`src/run/execute/clients-service-setup.test.ts`), its browser origin refusals (`test/clients-service-browser.test.ts`, also in `test:browser-control`), named-account/calendar transport and refusal coverage (`test/clients-service-calendar.test.ts`), and the durable ten-minute deadline interrupting a stalled inference (`run-control.test.ts`, `run-inference-interruption.test.ts`) and its start, result, release and hand-over against the database (`test/db/clients-service-run.test.ts`); and the customer run's tools and kickoff (`test/clients-services-customer.test.ts`, `test/db/clients-service-request.test.ts`, `test/db/clients-service-website-chat.test.ts`).

- The customer services admin surface (channel Services section, website chat page, Inbox request lines) has the headless `@nessie/admin test:e2e:clients-services` journey at 1280 and 390 px over a mocked `/api`; it runs locally only, never in CI ([admin surface](../../standards/clients-services.md#admin-surface)).

The service calendar transport fixture owns and restores its synthetic encryption
ring, so the focused service gate does not require CI encryption settings.
Clients MCP parity and the requested photo-to-hours user journey follow
[photo and MCP verification](../clients-mcp-photo.md); the API outreach gate
includes the MCP SDK/PostgreSQL authority and UI-readback cases.

- Clients operator defaults, client language routing, exact-model team policy, cached message translation and reviewed translated replies follow [Clients translation](../../standards/clients-translation.md).

Lifecycle stage dropdowns, the in-context stage editor and collapsed Records
navigation follow [client CRM records](../../standards/clients-crm-records.md#lifecycle-stages).
Run `test:clients-lifecycle` through Turbo on API, schemas and admin with
`DATABASE_URL` exported, and the local headless `test:e2e:clients-lifecycle` journey.

Newsletter campaigns, sending, tracking and the email builder follow
[newsletter](../../standards/newsletter.md#verification): `test:newsletter` (or the one-case `test:newsletter-overlap` claim gate)
through Turbo with `DATABASE_URL` exported, and the local headless
`test:e2e:newsletter` screens and journeys.
The signup forms' embed script and its route also run alone, with no database:
`pnpm exec turbo run test:newsletter-embed --filter=@nessie/api`.
Signup forms in the admin, their hosted pages, marketing consent on a record,
the Spam protection settings and the website rows on Clients › Channels run as
the local headless `test:e2e:newsletter-signup` screens and journeys at 1280
and 390 ([browser suites](../browser-suites.md)).
Contact forms follow [contact forms](../../standards/contact-forms.md#verification):
`test:contact-forms` through Turbo on `@nessie/api` and `@nessie/worker` with
`DATABASE_URL` exported; the shared signup machinery stays under `test:newsletter`.
Outreach batches and message templates follow [outreach](../../standards/outreach.md#verification):
`test:outreach` through Turbo on `@nessie/schemas`, `@nessie/team-admin`, `@nessie/api`,
`@nessie/worker` and `@nessie/admin` with `DATABASE_URL` exported. The API gate covers
review-before-Send, loss of the manager grant, same-manager replacement reviews
(including a newly observed contact language), and changes before a delayed approval effect.
The team-admin gate rechecks exact approved WhatsApp revisions at admission
and overlapping rendering preparation on the same revision.
`test:alerts` on `@nessie/db` also verifies service-health alerts stay in the
channel's tenant/team and disappear through service recovery without deleting their rows.
The worker gate includes two OS sender processes overlapping on one batch; the
same fixture runs before the full worker replicas start in `test:smoke:multi`.
The local headless admin journey is `test:e2e:outreach`; customer services uses
`test:e2e:clients-services`. Browser checks never run in CI.
For the shared disclosure renderer, run `node scripts/run-tests.mjs ui
test/agent-card-details-block.test.ts` from `admin/` locally. The outreach browser
journey checks expanded wording, replacement reviews, phone action bounds and
resolved approvals, batch-specific field values and recipient settlement refresh;
the services journey checks inserted fields and draft reload.
Both journeys start a fresh Vite process with the existing source-fixture
aliases enabled, so dependency builds cannot reload the page by rewriting `dist`.
