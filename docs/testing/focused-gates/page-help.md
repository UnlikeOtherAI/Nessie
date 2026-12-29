# Page Help and chat

The local-only `@nessie/admin test:e2e:help-header` journey audits Dashboard,
Inbox, connected mail, newsletter pages, models/choices/profiles, Computers,
platform Skills, Website chat, Email addresses and SMS at 1280 and 390 px.
Set `HELP_HEADER_EVIDENCE_DIR` outside the checkout and enable the existing
newsletter/models/computers/platform-skills fixture flags for its Vite server.
It checks one trailing header action or one existing More item, no body Help
buttons, help-present versus chat-only panels, closing/reopening, and browser
errors. `HELP_HEADER_PHASE=before` captures matching base-revision evidence;
`HELP_HEADER_CASES` can narrow a debugging run. Its API and inference answers
are controlled; this does not establish live model inference or native builds.

Run `node admin/e2e/help-header/drawer.mjs` locally and headless with
`HELP_HEADER_EVIDENCE_DIR` outside the checkout and a free `NAV_E2E_ADMIN_PORT`.
It checks shared, help-only and chat-only header toggles, Help and Assistant
modes, draft retention, close/reopen and Escape at 1280 and 390 px.
`HELP_HEADER_PHASE=before` captures matching base evidence.

`test:e2e:help-persistence` serves the same synthetic document at the real
route paths. From Agent designer, choose Help and follow Computers to
`/admin/computers`. Check for **Computers guidance** and no Design Assistant
tab. Repeat after dismissing and reopening the rail and after a reload.
The document interception in this runner keeps reloads inside the fixture.

`test:ui:page-assistants` through Turbo on `@nessie/admin`, with `DATABASE_URL`
exported, checks the specialist tab contract, portal provider/state retention
and agent-design controls locally. General chat draft retention is exercised
by the browser journeys. This focused gate never runs in CI.

`node admin/e2e/help-header/specialists.mjs` checks the real agent-detail and
newsletter-builder specialists at 1280 and 390 px, using the existing fixture
servers. Set `HELP_HEADER_EVIDENCE_DIR` outside the checkout and a free
`NAV_E2E_ADMIN_PORT`. It covers the highlighted third option, specialist default
on reopen, tab and draft retention, send/stop and refusal recovery, and removal
of the option on agent tabs and permission states that do not allow it. The
shared drawer regression above still covers pages without a specialist. These
journeys use controlled API/model answers and run locally, never in CI.
