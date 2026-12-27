# Customer services and outreach focused gates

- Customer services follow [customer services](../../standards/clients-services.md#verification): `test:clients-services` through Turbo with a migrated `DATABASE_URL` exported; the schemas contract (`src/__tests__/customer-comms-services.test.ts`) and the drain-alone purpose in `@nessie/db` run there today, with the services writer's authority, revision and refusal cases in `@nessie/team-admin`, `@nessie/api` and `@nessie/worker` (`clients_service_configure`) and its strict tool arguments in `@nessie/runtime`; and in `@nessie/worker` the service run's toolset and refusals (`src/run/execute/clients-service-setup.test.ts`), its browser origin refusals (`test/clients-service-browser.test.ts`, also in `test:browser-control`), named-account/calendar transport and refusal coverage (`test/clients-service-calendar.test.ts`), its effort advice with no count or duration refusal (`clients-service-setup.test.ts`, `run-control.test.ts`), and its start, result, release and hand-over against the database (`test/db/clients-service-run.test.ts`); and the customer run's tools and kickoff (`test/clients-services-customer.test.ts`, `test/db/clients-service-request.test.ts`, `test/db/clients-service-website-chat.test.ts`).

- The customer services admin surface (channel Services section, website chat page, Inbox request lines) has the headless `@nessie/admin test:e2e:clients-services` journey at 1280 and 390 px over a mocked `/api`; it runs locally only, never in CI ([admin surface](../../standards/clients-services.md#admin-surface)).

The service calendar transport fixture owns and restores its synthetic encryption
ring, so the focused service gate does not require CI encryption settings.
Clients MCP parity and the requested photo-to-hours user journey follow
[photo and MCP verification](../clients-mcp-photo.md); the API outreach gate
includes the MCP SDK/PostgreSQL authority and UI-readback cases.
Typed CRM record adapters use `test:mcp-crm --filter=@nessie/api` through Turbo
with a migrated `DATABASE_URL` exported. The actual SDK drives the canonical
record service; native provider responses are controlled, while team admission,
scope refusals, revision guards and value-free audit writes use PostgreSQL.
`test:clients-management` through Turbo on `@nessie/schemas`, `@nessie/worker`
and `@nessie/api`, with `DATABASE_URL` exported, verifies internal management
schemas/discovery, customer-wake/source refusals, live PA admission and the same
saved template read through the actual public MCP SDK. The API gate also runs
canonical record-watch and follow-up database cases. Existing UI homes remain
Clients → Outreach, Tasks and the record eye control; these adapters add no UI.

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
It also covers changed CRM consent, claimed-row release and recovery on a CRM
outage, and the original human/team carried by the shared DeepCRM transport.
The team-admin gate checks language-specific fields and unapproved WhatsApp
revisions. The API `test:client-tasks` gate retains the shared human-transport
regressions after its move to `@nessie/mcp-manage`.
The local headless admin journey is `test:e2e:outreach`; customer services uses
`test:e2e:clients-services`. Browser checks never run in CI.
For the shared disclosure renderer, run `node scripts/run-tests.mjs ui
test/agent-card-details-block.test.ts` from `admin/` locally. The outreach browser
journey checks expanded wording, replacement reviews, phone action bounds and
resolved approvals, batch-specific field values and recipient settlement refresh.
In the draft with `state=save-conflict`, change Purpose to Marketing. The first
save conflicts with a colleague's new message. Check that the message appears
and Purpose returns to Service. Retry must keep the message, show Marketing and
enable Review. With `OUTREACH_FLOW=choices`, `state=retry-options` refuses the
first channel, list and template reads. Check the linked list, name and message
after each retry. Changing from SMS to email with `hold-email-templates` must
hide the SMS templates. Review waits for a saved draft's list and template.
The services journey checks inserted fields and draft reload.
Both journeys start a fresh Vite process with the existing source-fixture
aliases enabled, so dependency builds cannot reload the page by rewriting `dist`.

`api/test/outreach-native-fields.test.ts` is included in the API `test:outreach`
gate. It covers native custom values, current human/team reads, per-record
redaction and denial, language-specific field reads and retained values, and
retry of the same batch after a provider outage. Its formatter checks exact
decimals, zero/false, typed names, multiple choice labels and refusal to stringify
arbitrary JSON.

The local-only `node admin/e2e/crm-records/setup-review.mjs` journey opens the
real channel service editor and Outreach template routes at 1280 and 390 pixels.
It checks inspecting saved connector scope without a PUT, native CRM field
choices, reserved/duplicate-name errors and failed metadata recovery.
`CRM_SETUP_SHOTS_DIR` chooses its screenshot directory;
`CRM_SETUP_EXPECT_FIXED=0` captures the base controls for comparison.

The local headless `admin/e2e/crm-records/setup-review.mjs` checks connector
scope preservation and live custom template-field selection/validation. Set
`CRM_SETUP_CONTEXT=1` to exercise initial saved app/account inspection through
the existing service record DTO. `mapping-errors.mjs` checks all three CRM
setup failures, as a team administrator (sent to the assistant) and as a member
(told a team owner or admin finishes it), and healthy recovery. `CRM_HOURS_COMPANY=1` on
`hours-readback.mjs` checks the ordinary Businesses list and record link with
an empty advanced profile mapping. These are HTTP fixtures, not a claim of
native persistence. Use the worktree port resolver and existing CRM source
fixture aliases; never run UI gates in CI.

`node admin/e2e/crm-records/create-recovery.mjs` is a local-only headless
ordinary Businesses → Add business journey at desktop/phone sizes. It models
accepted creation with two lost responses, a cache-only authority bump, normal
retry, reload/reopen and eventual same-record recovery; exactly one creation
is allowed. It also checks blocked draft storage prevents dispatch, explicit
not-applied proof permits correction with a new key, and dismissed/reopened
native confirmation continues only after an explicit Confirm. The fixture is
an HTTP boundary; native attempt-receipt gates must establish server recovery.
`CRM_CREATE_EXPECT_FIXED=0` captures the prior lost-draft failure.

The local headless `admin/e2e/crm-records/contact-recovery.mjs` uses the actual
People → Add contacts → By hand doorway with a native typed first/last name.
At desktop and phone widths it checks the host's visible Retry, locked original
values, an unrelated incomplete list choice, exact-body/key replay and the
same resulting person. `CRM_CONTACT_EXPECT_FIXED=0` captures the actual base
failure state. The create-recovery journey also includes lost initial
confirmation and recovery of the same retained challenge before explicit
Confirm (`CRM_CREATE_INITIAL_ONLY=1` runs that case alone).

The Clients Outbox (prepared messages a person sends now, schedules, sends back
or skips) follows [the Outbox standard](../../standards/clients-outbox.md#verification):
`test:outbox` through Turbo on `@nessie/schemas`, `@nessie/team-admin`,
`@nessie/worker`, `@nessie/api` and `@nessie/admin` with `DATABASE_URL` exported
(an exclusive migrated database). The headless `@nessie/admin test:e2e:outbox`
journey drives the real page over a mocked API at 1280 and 390 px; it runs
locally only, never in CI.
