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
modes, draft retention, close/reopen and Escape at 1280 and 390 px. The real Clients trial
dialog must cover an open assistant, retain focus, and restore the rail after
Start or Escape. `HELP_HEADER_PHASE=before` captures matching base evidence.
