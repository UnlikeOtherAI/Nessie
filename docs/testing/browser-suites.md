# Browser suites

Which headless `@nessie/admin` browser suite covers what, and how to run it.
They run locally on request, never in GitHub Actions; the rules are in
[the testing standard](../standards/testing.md#browser-usability-evaluations).

- **Enterprise sign-in:** `pnpm --filter @nessie/admin test:e2e:enterprise-sso`
  runs the live-status, canonical UOA owner doorway and bounded PKCE intent
  journeys at 390px and 1280px against this worktree's real admin. See
  [scope and limitations](enterprise-sso-ui.md).

- **Browser miniature and pop-out window:** `pnpm --filter @nessie/admin test:e2e:browser-pip`
  drives the miniature's lights, Take control, a real picture-in-picture
  pop-out and the window at each size over a fake browser. See
  [watching a live browser](../standards/browser-watching.md#verification).
- Project peer tools and task-owned Checklist (independent of private agent to-dos) are covered by
  [the collaboration standard](../standards/global-agents.md) and
  [the sales verification walkthrough](../testing/sales-agent-collaboration.md).
- **Verification is Playwright, headless, against this worktree's admin port** —
  `http://localhost:5455` unless it set `NESSIE_ADMIN_PORT`.
  Every UI change is screenshotted and confirmed rendering before the work is
  considered done — see [`AGENTS.md`](../../AGENTS.md) → "Verification". Do not ask a
  person to check a screen you can open yourself.
- **Received file previews:** `pnpm --filter @nessie/admin test:e2e:attachment-viewer`
  covers the shared chat/mail file pill, lazy safe text/code, touch PDF zoom and
  paging, exact downloads and errors at desktop, tablet and phone widths. See
  [received file viewers](attachment-viewer.md).
- **Project usability browser coverage:** run
  `DATABASE_URL=… pnpm --filter @nessie/admin test:e2e:project-usability`.
  This is a manual local suite using its fixed-port lifecycle harness.
- **Project overview and Docs screenshots.** With `NAV_E2E_ADMIN_PORT` set to the
  running Admin port, run `node admin/e2e/projects-docs/capture.mjs <external-output-dir> overview documents phoneDocuments`.
  The Spring menu launch Docs tab must show the same four items as Overview
  at 1280 and 390 px. Check one project space request, one summary list and
  no document body reads or unexpected requests. The isolated browser keeps
  its existing language and storage marker and receives no session token.
- **Project Docs creation:** run `pnpm --filter @nessie/admin test:e2e:project-docs`.
  The real shared provider, Finder, editor and nested navigation run over an
  isolated API fixture whose paginated spaces list omits the canonical folder.
  At 1280 and 390 px it checks creation with Columns, Tree and List selected,
  the exact canonical-space write, failed-read Retry and read-only permissions.
  Cancel closes a new document without creating a page. Reopening it in the
  same folder restores its title. An independent sample starts blank.
  Set `PROJECT_DOCS_CASES=status` to run the folder states and recovery at
  both widths. While the folder is pending, a busy list skeleton announces
  “Loading documents…”. The desktop footer also shows the message. A failed
  read offers Retry and keeps creation controls hidden until recovery.
  After recovery, New → Folder holds a pending request, refuses it once and
  checks the retained name, retry, corrected name and cancellation against
  actual writes. F2 and the row menu then open Rename. A rejected rename
  keeps the typed name, leaves the saved folder unchanged and waits for an
  explicit retry or cancellation. Check the folder ID and If-Match on both
  writes. Use `?state=error&folder=retry&rename=retry` for manual refusals.
  Desktop Columns shows the New hint. At 390 px all three preferences open
  the single-folder welcome with touch instructions and six enabled actions
  for writers. Readers see the access explanation and no creation actions. Saved
  rich text must expose a named document with the checklist and exact code
  intact before and after an edit. Only the editor offers a body textbox.
  The comment composer remains a separate editable control. Set
  `PROJECT_DOCS_SCREENSHOT_DIRECTORY` outside the worktree to preserve evidence.
  This checks the UI contract; existing API knowledge tests own server access
  and canonical provisioning.
- **Mailbox edit browser coverage:** run
  `pnpm --filter @nessie/admin test:e2e:mailbox-edit` manually. At 1280 and
  390 px, against a mocked API in the real admin, it opens **Edit** on a
  mailbox's account page and asserts the posted payload as well as the screen:
  a rename posts the name alone, an unchanged form posts nothing, moving a mail
  server asks for the password before any request, and a refused sign-in keeps
  the dialog open with the reason. It also walks Connect email with an address
  that is already connected and checks **Open existing** lands on that account.
  The mail servers are the fixture's verdict; proving a sign-in is the
  database-backed `test:private-mailboxes` gate in `@nessie/team-admin`.
  Screenshots go to `NESSIE_MAILBOX_EDIT_ARTIFACTS_DIR`, or
  `~/.cache/nessie-test-evidence/mailbox-edit` outside the checkout.
- **A Clients address taken as a private mailbox, in a live conversation:**
  `node admin/e2e/mailbox-edit/live-conversation.mjs` from the repo root is
  opt-in and never runs in CI, because a running model answers. It starts the
  real API with its embedded worker and the admin on a freshly migrated
  loopback database named `mail_conversation_*` (`DATABASE_URL`), with an
  OpenAI-compatible model on this machine (`MAIL_CONVERSATION_MODEL_URL`,
  default `http://127.0.0.1:18080/v1`; `MAIL_CONVERSATION_MODEL` names it).
  In the browser a person asks their Personal Assistant which email accounts
  it can work with, asks to have an address they connected for Clients as
  their private email, presses **Use as my private mailbox** on the Connect
  email dialog the assistant offers, and asks again. They then ask it to rename
  a Clients channel that has no mailbox, which only **Read Across Clients** and
  **Change Across Clients** can do, and press **Approve** on the card the
  change waits on. It checks the tool calls
  and rows the conversation leaves, not the model's wording, and writes
  `transcript.json` and screenshots to `MAIL_CONVERSATION_ARTIFACTS`. The
  mailbox is a fixture row under `example.test`: its password is never opened
  and no mail server is dialled, which taking a Clients-only address does not
  need. It requires the installed workspace, the generated Prisma client, the
  built worker and a Chromium (`CHROMIUM_PATH`).
- **Mailbox onboarding browser coverage:** run
  `pnpm --filter @nessie/admin test:e2e:mailbox-onboarding` manually. It covers
  Google OAuth from personal and team entry points at 1280 and 390 px: an empty
  address, Gmail, a detected Google Workspace address and a failed launch/retry.
  Provider consent is intercepted; this does not claim a real Google account grant.
  Append `--google` to run only those Google journeys, including launch retry
  with an unfinished address (the Google button never requires one).
  The discovery-to-screen unit gate is `pnpm exec turbo run test:mailbox-onboarding
  --filter=@nessie/admin` with `DATABASE_URL` exported; it makes no database calls.
  It uses
  the managed admin lifecycle. It walks the connect ladder — password, one mail server, the one
  leg still missing, then every field — and asserts the posted payload as well
  as the screen, because a form that posts an untyped port looks identical and
  silently disables the server-side sweep.
- Clients creation and spreadsheet-import verification follow
  [the client import evaluation](../testing/client-import-e2e.md), using this
  worktree's ports and a dedicated migrated database for API tests.
- **Platform skills browser coverage:** the [Skills journeys](platform-skills-ui.md)
  exercise the real Admin route over controlled API fixtures, including its
  superuser doorway, pagination, authoring, history and publication at desktop
  and phone sizes. Server authority is covered separately by the focused
  `test:platform-skills` gate with a dedicated migrated database.
- **Remembered list sizes:** [pagination proof](list-pagination.md) uses
  `test:e2e:pagination-preferences` to verify independent 100/50 display choices,
  reloads, fresh visits and account isolation at desktop and phone widths.
- **Clients SMS Admin review:** [journeys and acceptance cases](clients-sms-ui-evaluation.md)
  cover organisation businesses and numbers, team agent assignment and SMS in
  the existing Clients inbox. Start `pnpm --filter @nessie/admin dev:sms-review`
  on the worktree's fixed ports, then run
  `pnpm --filter @nessie/admin test:e2e:clients-sms` headlessly. The focused
  `test:e2e:clients-sms-providers` command checks the existing email and Meta
  reader/composer at desktop and phone sizes. `test:e2e:clients-sms-unconfigured`
  checks the server-without-SMS state against the actual API fixture. This serves the
  real Admin with an isolated HTTP mock, never a standalone product template.
  Activation, artifacts and documented Twilio boundaries are in the
  [provider contract](clients-sms-provider-contract.md#running-the-review).
- **Customer services and outreach:** run `pnpm --filter @nessie/admin test:e2e:clients-services`
  and `pnpm --filter @nessie/admin test:e2e:outreach` on this worktree's fixed ports.
  Both use headless Playwright over mocked API responses, at desktop and phone widths.
  Services covers channel and website configuration, validation, pause, Inbox
  request links and template insertion, including unresolved fields after reload.
  Outreach covers batch lifecycle pages, audience reading, stale Send recovery,
  approval reading/resolution, template reading/editing/translation and WhatsApp
  submission with and without a connected number. Phone row actions must fit
  without horizontal scrolling. These prove rendering and client/API contracts;
  the PostgreSQL gates in [focused gates](focused-gates.md) prove server behavior.
- **Website chat in Clients browser coverage:** run
  `pnpm --filter @nessie/admin test:e2e:website-chat` manually. It walks the
  Channels list with a website chat, the Add channel card and its form, and the
  widget's page in every state — first time, live, a refused origin, automatic
  replies paused, no folders, removed — with the real widget in its preview, the
  help rail and the phone's preview sheet, at 1280 and 390 px. The first-time
  flow checks the authored welcome save, its preview, and the Team AI translation
  settings doorway. `node packages/website-chat/e2e/shots.mjs` also renders the
  translated welcome with `fr-CA` as the browser's first language and English
  second, checking the real transport query and both viewport sizes. The design is
  [`docs/plans/2026-10-16-website-chat/admin.md`](../plans/2026-10-16-website-chat/admin.md).
  `node web/e2e/website-chat.mjs` pictures the bubble on the landing page in every state.
- **Sales agent screens:** run `pnpm --filter @nessie/admin test:e2e:sales-agent`
  manually. Over fixtures, at 1280 and 390 px, it photographs a hired Sales
  Director's Getting started list (manager, member and ready), an agent's
  Clients channels on its Access tab (rows, loading, error, empty), a Clients
  channel's Agents section with its instructions box (empty, saving, filled, at
  4,000 characters), the hire doorway and the return from a hire, a website
  chat's Who answers step and its no-agent status, the Outbox for a read-only
  reader beside one who can send, a conversation's customer-run records for a
  reader who can decide and one who cannot, and the bell's customer-run alerts;
  the Getting started list, the Agents section and the records again in Czech
  and German. The Agent Store's Provided by Nessie shelf is the Agent Store
  suite's `provided` step (`AGENT_STORE_STEPS=provided`). See
  [Clients records](../standards/clients-records.md) and
  [Nessie recruits](../standards/nessie-recruits.md).
- **Facebook and Instagram in Clients browser coverage:** run
  `pnpm --filter @nessie/admin test:e2e:comms-meta` manually. It walks Add
  channel, the connect page in every state, a Meta channel's page, the Inbox,
  the reader, the agent line and the composer at desktop, phone and 320 px and
  in German and Czech, and asserts the posted connect completion body — the
  ticked accounts exactly — as well as the screen. The rules are in
  [`docs/standards/clients-meta-channels.md`](../standards/clients-meta-channels.md).
- **Newsletter signup forms browser coverage:** run
  `NESSIE_NEWSLETTER_E2E_FIXTURE=1 pnpm --filter @nessie/admin test:e2e:newsletter-signup`
  on this worktree's own ports. It drives Clients › Newsletter › Signup
  forms over the newsletter fixture's mocked API at 1280 and 390 px: the
  forms tab in each state (first time, listed, failed), a form's Form,
  Add to your site and Signups tabs, the hosted page and its three landings,
  a record's consent in each state, every dialog, and the journeys — a first
  form into a new list, a field added with the preview following, the look
  changed, the embed code copied, the brief read, signups searched and one
  sent the confirmation again, a person marked as declined, and a list's
  own door arriving with the list chosen. Shots land under
  `e2e/screenshots/newsletter-signup/`; `NEWSLETTER_SHOTS_DIR` moves them.
  The design is in
  [`docs/plans/2026-10-16-newsletter-signup-forms.md`](../plans/2026-10-16-newsletter-signup-forms.md).
- **Batch job editing** uses `pnpm --filter @nessie/admin test:e2e:task-sets`.
  On desktop and phone, check that clearing the name, clearing instructions or
  leaving incomplete JSON never flushes an earlier edit. A held response and a
  failed save exercise cancellation of queued changes and retry. Check the
  corrected item sends both fields and that an untouched scalar stays intact.
- **Workflow classifier browser coverage:** run
  `pnpm --filter @nessie/admin test:e2e:workflow-classifier` manually. It drives
  the real workflow designer over a stubbed API — the three answer types, a
  drag from each outcome's connector, unique default names after removing and
  adding outcomes, removing the first score range and adding
  up to eight ranges with the last starting at 99, the posted graph and its branches, a test
  run's taken outcome, an agent-authored tree and the read-only preview — and
  writes its shots under `e2e/screenshots/workflow-classifier/`.
- **Accounts browser coverage:** run
  `DATABASE_URL=… pnpm --filter @nessie/admin test:e2e:accounts` on this
  worktree's own ports (`NAV_E2E_API_PORT` / `NAV_E2E_ADMIN_PORT`). It seeds
  one account in each store the accounts read model projects and walks, at
  1280 and 390 px, every Connected accounts tab, an account page of each kind
  (Agents with access with a mailbox's two decisions side by side, Check
  access naming the step that stops, Used in), both scopes of Company
  connections, a company account's page and every Integrations page. The
  rules are in [`docs/standards/accounts.md`](../standards/accounts.md).
- **Unified screen-bar browser coverage:** run
  `pnpm --filter @nessie/admin test:e2e:screen-bar` for the shared descriptor,
  web renderer and simulated iOS/Android dispatch. Run
  `DATABASE_URL=… pnpm --filter @nessie/admin test:e2e:ios-nav-bar` for real
  channel navigation and native split-layout publication. Both are local
  headless suites; device renderer proof is recorded separately.
- **Document-window browser coverage:** run
  `DATABASE_URL=… pnpm --filter @nessie/admin test:e2e:document-window`. Not in
  CI — it owns its servers through the navigation lifecycle, so give it ports
  of its own (`NAV_E2E_API_PORT` / `NAV_E2E_ADMIN_PORT`) beside a running dev
  pair. It pins the open gesture, which a settled screenshot cannot show: the
  web opens a document on the tap that selects it, the desktop shell takes two
  and the first one must open *nothing*. It also walks
  `/documents/<spaceId>/<pageId>` — the address the shell points a new window
  at — and asserts the admin shell is absent from it. The main reader’s
  breadcrumbs open folders. A standalone window shows the same path as text,
  including a nested document’s parent, so it keeps its own document open.
  The shell is simulated by
  publishing `__nessieDesktopPlatform`, the way the real init script does.
- **Member-management browser coverage:** run
  `pnpm --filter @nessie/admin test:e2e:member-management`. An explicitly flagged manual build includes
  its fixture in the preview build; details and cache rules are in
  [`docs/testing/member-management-e2e.md`](../testing/member-management-e2e.md).
- **Admin form validation:** run
  `pnpm --filter @nessie/admin test:e2e:form-validation-settings` manually. Its
  synthetic fixture renders the real Login, Bootstrap, automatic membership,
  secrets, telephone, push credential and status forms. It captures required
  and malformed field errors at 1280×800 and 390×844; `--surface=<name>` narrows
  the journey, and `--before` names baseline screenshots for matching revisions.
  Screenshots land in `e2e/screenshots/form-validation-settings/` or the
  directory named by `FORM_VALIDATION_SETTINGS_SCREENSHOTS`.
- **Private-conversation disclosure browser coverage:** run
  `DATABASE_URL=… pnpm --filter @nessie/admin test:e2e:disclosure` after
  building `@nessie/mock-llm`. Run it locally on fixed ports; details and limits are in
  [`docs/testing/private-conversation-disclosure.md`](../testing/private-conversation-disclosure.md).
- **Agent-conversations browser coverage:** run
  `DATABASE_URL=… pnpm --filter @nessie/admin test:e2e:agent-conversations`.
  Run it locally on fixed ports. It brings up its own scripted inference endpoint
  (`admin/e2e/agent-conversations/mock-server.mjs`) because the isolation proof
  reads that server's request log; it must also answer the worker's completion
  check (`[nessie.follow_up_review.v1]`), or every run it scripts fails, and it
  loads `agent_conversation_start` through `tool_catalog` before calling it,
  because a tool that was never loaded answers "Operation is not active." The
  reader starts on Classic, the default, which is what the empty-DM case
  judges; from the assistant case on they prefer Tree, and the runner
  switches the account to Classic through the real preferences route while the
  DM's own column is walked, and back. It covers an agent DM's sidebar sessions and
  session home, the DM's own
  conversations column at 1280 px and its first Conversations section below
  that width, inside a conversation too — searched on the server, paged 30 at
  a time, and absent until the DM holds a conversation — the same history as
  Tree, with no column or section and the archive behind Load more, two isolated
  conversations named by their first message, the one-empty-at-a-time rule
  behind both "New conversation" doorways (a DM's sidebar, and a room's
  column, which also says why nothing opened), the rename doorway, an ordinary
  room's own doorway and a two-agent room's agent strip, and a ticket's work
  threads folded under Tickets at every width with their wake rows, the row a
  cancelled reminder leaves, and the read-only line for a room member who
  cannot edit the board, and a document trigger's review threads folded under
  Documents the same way, and last a first message's eight-word interim title
  replaced live by the model's short one, an empty conversation leaving the
  list once its opener leaves, and the home's "Start with the latest
  conversation" switch steering the agent's sidebar entry; two assertions
  deliberately pin known gaps and say so in their own message. It starts its
  own API and admin, on `NAV_E2E_API_PORT` / `NAV_E2E_ADMIN_PORT` when set.
- **Navigation style coverage:** run
  `pnpm --filter @nessie/admin test:e2e:navigation-style`. A pure fixture suite
  over the sidebar-menus organisation, so it needs the admin server only; it
  takes the preference back through `PATCH /api/auth/me/preferences` as an
  account would. It pins Appearance's Navigation style card — first on the page,
  Classic for someone who never chose, saving the moment the dropdown changes
  and saying so, at 1280 and 390 px, a refused write putting the dropdown back
  and saying it could not save, and two writes inside one round trip ending on
  the last choice — Tree's CTO row opening to the last two
  days' six of twenty conversations with Load more showing ten more in place
  and reaching the second page only when it has to, and no conversations column
  or section on the DM's page, and closing the row forgetting what was
  revealed; Classic's plain row, with the column (a section on a phone) and the
  menu asking for none; a group DM of people and one agent keeping its column
  for a Tree reader, with no line pointing at the menu; and the Documents Finder's default
  view on the Documents section and a project's Docs tab (Tree opens Tree,
  Classic the classic view the device last used and never Tree, a reader who
  never chose keeps the cookie's) with the view strip writing the style back,
  opening the Finder choosing nothing for a reader who never chose while their
  first classic pick on the strip records Classic, and a document opened over a
  Classic browser having its own Back where one beside the tree has none.
  The rules are in [`docs/standards/reply-threads.md`](../standards/reply-threads.md)
  → "Navigation style".
- **Agent proposal card coverage:** run
  `pnpm --filter @nessie/admin test:e2e:agent-proposal-card`. A pure fixture
  suite — it drives the real card renderer over a stubbed presenter, so it
  needs no database. The manual project-usability lifecycle runs it after the
  app-connect-scope suite. It pins the Agent Designer's standard proposal
  card: name and role, the three-line description, where the agent lives, the
  model dropdown, the tool/app fold that arrives closed, and a ticket-driven
  agent's "Starts work when" and "Runs on" rows — its machines by name only
  on their owner's own card, otherwise "a machine its owner confirms" — and
  the historical proposal presentation. Current machine access is configured in Computers.
- **Custom app transport recovery:** run
  `pnpm --filter @nessie/admin test:e2e:app-transport-recovery` with this
  worktree's free browser port pair. The owner-facing Manage fixture switches a
  saved Sentry-shaped custom app from SSE to HTTP at its read-only URL, then
  reloads to prove the choice persists on the surface. The service's actual
  database persistence and owner denial run in
  `@nessie/mcp-manage`'s `app-transport-postgres.test.ts`; its catalog
  fixture/review/transport suites stay under the 500-line source cap.
- **Android shell bottom-edge coverage:** run
  `DATABASE_URL=… pnpm --filter @nessie/admin test:e2e:android-dock`. It drives
  the admin with the Android shell's own globals and its published dock
  clearance, at a tablet viewport, and pins the contract the tablet layout
  broke on: `main` keeps its full height so full-height columns reach the
  window floor, while the composer and a page body each clear the dock by
  exactly the published value and no more. The same screen without the shell
  globals is measured beside it, which is the acceptance test for "the web and
  the iPhone are untouched". Not in CI — it owns its servers through the
  navigation lifecycle, so give it ports of its own (`NAV_E2E_API_PORT` /
  `NAV_E2E_ADMIN_PORT`) beside a running dev pair. The rule it defends is in
  [`docs/navigation/native-shell.md`](../navigation/native-shell.md).
- **Browser UI suites are manual local checks, outside GitHub Actions.**
  Use the existing `pnpm --filter @nessie/admin test:e2e:<suite>` commands.
  No browser workflow is dispatched or required before merge. The admin's
  component-rendering unit tests are likewise local: `test` runs only the
  render-free files, `test:ui` the rest; see
  [testing](docs/standards/testing.md#how-tests-are-invoked).
- **CI delivery:** every CI run that builds the production images saves them
  (main for three days, a branch for one; the hourly purge deletes what Deploy can no longer use sooner) for gated promotion without
  rebuilding; [redeploying](../deployment/redeploying.md) defines the contract.
  CI splits the package suites into eight test legs on their own runners and
  databases through `scripts/ci-tests.mjs`, behind the required `Test` check.
  Branch runs skip test legs, smoke checks and image builds whose inputs did not
  change; main builds every image for Deploy;
  [testing](../standards/testing.md) defines the cross-platform local verification path and
  preserves ordinary shared-database test ordering and the runner’s bounded
  `TURBO_CONCURRENCY` prerequisite build limit. The Linux Desktop Bundle
  and Windows Native checks run in the separate Desktop CI workflow.
  Worker-only tests also build the real executor bridge fixture dependency.
  The Linux desktop workflow generates Prisma, builds `@nessie/executor` with
  its workspace dependencies, and prepares the packaged runtime before Tauri
  builds, matching Windows. Windows releases authenticate to Azure Artifact
  Signing through the approved release environment's immutable GitHub OIDC
  subject and pin the certificate profile's durable EKU, never a rotating leaf
  thumbprint. A merge to `main` that changes what the desktop or the executor
  is built from is signed in the `windows-signing` environment, with no
  approval, and republished to that component's rolling `desktop-edge` /
  `executor-edge` pre-release by `windows-edge.yml`; unchanged components are
  left alone. See [build and release](../standards/build-and-release.md).
- **Preview fixtures stay out of production bundles.** Register the fixture
  in `admin/vite.config.ts` behind its `NESSIE_<NAME>_E2E_FIXTURE` flag, set
  that flag for a manual preview build, and list it in `@nessie/admin#build`
  `env` in `turbo.json`. Verify with `NAV_E2E_ADMIN_MODE=preview` against
  that build. The executor flags are in [their browser guide](../testing/executor-attention.md).
- **Channel settings recovery.** In channel-decisions, refuse a Topic save, then
  change visibility. The room must still hold its previous topic and offer Retry.
  Retry sends only the edited topic. Correcting it instead retires the old retry.
  Repeat with Description and Read-only for members. Check that retrying the
  description leaves the saved posting permission alone.
  At desktop and phone widths, refresh the open room with another editor’s
  changes. Keep the refused Topic, show the new description and choices, and
  switch back to Public before retrying. Hold the first of two Read-only
  responses across a refresh. The second press and the newer room fields must survive.
  On iOS refresh the room while editing and edit again while Save is in flight.
  On Android the sheet fields stay disabled during Save. Both send only changed fields.
- **Channel People recovery.** The channel-decisions fixture accepts `?people=directory`
  (People) and `?people=project` (Add people). Each first read fails. Search, retry
  and check that the error clears and the search stays. People shows Channel reader
  with the “(you)” marker. Add people offers Sales guest only after project membership
  loads and excludes the reader and inactive people. An unmatched search clears
  the recovered row in both views. Also hold the channel roster
  read on native devices. The picker must wait for membership before offering anyone.
- **Channel agent-control coverage:** run
  `pnpm --filter @nessie/admin test:e2e:channel-agent-controls`. A pure fixture
  suite — it drives the real Details › People and Details › Agents over each
  answer to `ChannelRecord.viewerCanManageAgents`, so it needs no database. The
  manual harness runs it in the same lifecycle, after the proposal-card suite.
  It pins that placing an agent is owner-or-admin standing while adding a
  person is `canModifyChannel` — any member of the channel, or an organisation
  owner or admin — and that a control the reader lacks standing for stays on
  screen, disabled, with who can use it: a member adds a person and cannot
  place an agent, and an admin outside the room does both (the composer they
  lack is the visibility suite's).
- **Visibility affordance coverage:** run
  `pnpm --filter @nessie/admin test:e2e:visibility-affordances`. Also a pure
  fixture suite, in the same lifecycle after the agent-control one. It renders
  the lock — derived from `visibility === 'protected'`, because the wire
  carries no `locked` field — and all three composer states, including the one
  a unit test cannot show: an organisation admin who may change a protected
  room's Details, may not post in it, and is told why.
- **Ticket dialog coverage:** run
  `pnpm --filter @nessie/admin test:e2e:task-dialog`. A pure fixture suite
  (`NESSIE_TASK_DIALOG_E2E_FIXTURE`) that drives the real `TaskDialog` over a
  stubbed client. The manual harness runs it after the visibility-affordance one.
  It checks each gap from the Markdown description through Evals, Depends on,
  Planned and Documents on desktop and phone, followed by Attachments and Comments.
  Desktop keeps those sections beside the compact Labels field in the right column.
  Ticket fixtures supply settled sessions in memory. They must leave other
  storage and the browser's saved language alone and never request sign-in.
  The global creation scenario resets only the selected mock team's draft
  and destination unless opened with `keep=1`. Enter to create a label must
  leave the original input mounted and focused for the next search.
  In a restored draft, search before focus as well as with the keyboard. Choosing
  a label focuses Labels. Moving focus to Title or activating it without a
  pointer press closes the list, keeps the selection and leaves Create task
  clickable. After a board change, only the new board's label is sent.
  In the epic fixture, Add ticket waits for a held response. A lost or
  incomplete confirmation restores the editable draft. Close, check the
  epic and reopen the draft without a second creation request. The fixture
  resets only its own epic draft and preserves unrelated browser storage.
  Use `?scenario=lifecycle&state=failed`, `cancelled`, `archived`, `done` or
  `in_progress` to inspect the footer. The suite checks each status action and
  exact write on both widths, including the read-only mirror's lack of Cancel task.
  The same suite exercises the desktop Create menu at `/e2e/create-menu-preview/index.html`.
  Use `?scope=guest`, `?scope=no-destination`, `?scope=read-only`, `?scope=archived` or `?scope=restricted` to compare
  the available actions. The preview records selections locally.
  It also covers the label keyboard, the read-only mirror and
  viewer states, the phone stack, the board's own Labels tab, and removing an
  attachment with a reason: the confirm (shot 12) and the removed row that
  still shows its uploader, remover, reason and Download (shot 13), and the
  full-size viewer opened from the ticket's Attachments or a comment's file
  sitting on the blocking layer and owning Back, so Back closes it and leaves
  the ticket open (shots 14 and 15, phone). With `&work=` it shots an agent's
  work chip in each T1 state — working, with no thread link for a reader who
  may not open it, parked, parked after a move back that did not resume it,
  stopped at its wake limit, done — its work history opened, the move that
  started nothing, the card's avatar and state dot, and the chip on a phone
  (shots 16–18), and at 1280 and 390 px the agent's pending reminder with
  Cancel for a board editor, pressed and gone, a reader's without Cancel, and
  an open question (shots 19), and the chip's machine states — queued at its
  position, paused for an offline machine since it was last heard from,
  waiting for machine access, stopped at an hours or spend limit, a wake that
  ran without a machine in words, queued again for another machine after its
  own stayed away, back online, woken by its coding session's turn, and their
  history lines (shots 20 on; the rules are in
  [`docs/standards/ticket-work.md`](../standards/ticket-work.md) and
  [`docs/standards/ticket-work-machine-access.md`](../standards/ticket-work-machine-access.md)). The
  real-stack half — a label following a ticket to another board by name, a
  removal persisting and still downloading — is in the project-usability
  suite's `ticket-activity.mjs`. The rules are in
  [`docs/standards/ticket-activity.md`](../standards/ticket-activity.md).
  The `types` and `type-field` scenarios pin a board's ticket types at 1280
  and 390 px (shots 40–44): Board → Settings → Types with a new type's own mark
  and colour, a taken name refused on the form, a rename, a reorder, a
  recolour and a delete whose replacement must be chosen first; and the
  dialog's Type field offering only its board's types, *Manage types…* to that
  board's tab, a change posted with Save, and the Create menu's ticket reading
  its chosen board's types — starting over on a new board — or waiting for one.
  The `epic` and `child` scenarios (`epics-run.mjs` over their own page,
  `epics.html`; shots 45–49) pin an epic's *Tickets in this epic* between
  Documents and Attachments with its progress, 25 rows then *Show more
  tickets*, *Add existing…* narrowed by text, *Remove from epic* and *Add
  ticket* stepping to a new ticket with the epic preset and back; and a
  ticket's Epic field after Type with the board's epics open first, *Open epic*
  pushing the epic's dialog and Back popping to the ticket, and a refusal worded
  beside the field. With `&epics=1` the `types` scenario (shots 50–51) makes a
  new type an epic on the form and replaces an epic type whose epics hold
  tickets with epic types only. The rules are in
  [`docs/standards/ticket-types-and-epics.md`](../standards/ticket-types-and-epics.md).
- **Board List view coverage:** run
  `pnpm --filter @nessie/admin test:e2e:board-list`. A pure fixture suite
  (`NESSIE_BOARD_LIST_E2E_FIXTURE`) over the real `ProjectBoardTab` →
  `BoardListView`, at 1280 and 390 px, which the manual lifecycle runs after
  the task-dialog one: each epic's tickets under it in the board's column
  order, a ticket whose epic the read's cap left out under a muted context row,
  a fold remembered across a reload, *Collapse all*, a type filter opening every
  group with the epics that hold matches as context rows, archived rows last in
  their level, a scrum sprint's epics as context, the `+` on an epic opening
  the create dialog with that epic preset, 44 px targets under a finger and Tab
  walking chevron → row → `+`. The rules are in
  [`docs/standards/ticket-types-and-epics.md`](../standards/ticket-types-and-epics.md)
  → "The List view".
- **Epics real-stack coverage:** run
  `DATABASE_URL=… pnpm --filter @nessie/admin test:e2e:epics`
  (`admin/e2e/project-usability/epics.mjs`), on ports of its own
  (`NAV_E2E_API_PORT` / `NAV_E2E_ADMIN_PORT`); it starts the API and admin
  when none answer there and adopts them otherwise. An epic made through New
  task and two tickets made from its dialog, Configure → *List* drawing the
  tree, a fold surviving a reload, the type filter narrowing, an API move of a
  ticket to another board taking it out of its epic with its type carried by
  name, and removal's move keeping a tree whole. The manual lifecycle runs it
  after project-usability.
- **Tool screenshot coverage:** run
  `pnpm --filter @nessie/admin test:e2e:tool-screenshots`. A pure fixture suite
  (`NESSIE_TOOL_SCREENSHOTS_E2E_FIXTURE`) run manually: a
  local program's screenshots as thumbnails in the thought-process dialog and
  the agent page's tool execution log, the original in the attachment viewer
  (over the dialog in the blocking layer), at 1280 and 390 px. The rules are in
  [`docs/standards/executor-local-mcp.md`](../standards/executor-local-mcp.md).
- **Steering a working run:** run
  `pnpm --filter @nessie/admin test:e2e:thought-steering`. A pure fixture suite
  on the dev server: the real feed, thinking bubble, reply panel,
  thought-process dialog and composers over the real API client, with
  `admin/e2e/thought-steering/mock-api.mjs` answering `/api/**` and the runs
  driven as the thread stream drives them. At 1280 and 390 px it pins the
  composer shapes (the next step in a one-on-one room's main chat and in the
  viewer's own run's thread, the slim "answering in a thread · Open thread"
  row over a plain "Message", the plain room placeholder in a shared room,
  and the thought composer's "Message Maxis" with its one line); a thought
  steer's waiting row, then its row where the run read it and nothing in the
  feed; a chat steer's feed row, the line under it until 👀 lands, the bubble
  under it and its dialog row whose jump finds it; a steer the run ended
  before reading — "Maxis didn't read this" and nothing to press, the row
  still there after a reload, reopened from the pause notice the run left; an
  agent-authored context row with its own name and picture; a finished run
  reopened from its reply through the message's "View Maxis's thought
  process" — only what a run posted carries it — with the person's row where
  it was read, the steer it never read, no composer, and a jump back to the
  chat message; a record the viewer may not read saying so and nothing else;
  and every bubble carrying Pause and Stop only, with no sideways scroll.
  `NESSIE_THOUGHT_STEERING_SCREENS` moves its screenshots.
  It proves presentation; the worker and route suites prove consumption. The
  rule is in [`docs/standards/tech-and-run-budgets.md`](../standards/tech-and-run-budgets.md)
  → "A message reaches a working run".
- **Agent Store real-stack coverage:** run
  `pnpm --filter @nessie/admin test:e2e:agent-store-real` against its dedicated
  database; its focused server gate is `turbo run test:agent-store` with
  `DATABASE_URL` exported. See [the test guide](../testing/agent-store-real.md) and
  [Agent Store invariants](../standards/agent-store.md).
- **Agent Store coverage:** run
  `pnpm --filter @nessie/admin test:e2e:agent-store`. A pure fixture suite
  (`NESSIE_AGENT_STORE_E2E_FIXTURE`) over the real store, a listing, the add
  dialog, the two-step publish flow, the super-admin review pair and the agent
  page's store section, at 1280 and 390 px; it needs the admin server only.
  Its stub server runs the contract's own `evaluateAgentStoreGate`, so the
  publish screen is held to the rule the service enforces. It pins what a
  settled picture cannot show: shelves and counts that are the server's, the
  audience strip narrowing on the server, each viewer's one control on a
  listing and a kept finding leading to its item with a reader's wording, the
  add dialog's blank-name submit showing a linked, announced inline field
  error before the posted body is asserted field by field (the installer's own model, a tool
  and an app switched off), step 1's draft body with Public refused for a
  member, step 2's gate in words while a finding is edited away, kept only
  after its passage was opened, undone, an item left out and put back, a wider
  audience turning "kept" back into "fix", the open item staying put while it
  is fixed, a version sent, taken back, returned and failed, each review
  decision's posted body with Approve waiting for both instruction documents,
  every screen in German and Czech at 390 px with 44 px actions, and Tab order
  through a card, the add dialog and the publish panes. `AGENT_STORE_STEPS`
  runs a subset. `pnpm --filter @nessie/admin test:e2e:agent-store:apps`
  captures the App Store's All apps tier (`AGENT_STORE_APPS_LABEL=before`,
  then `after`) and compares the pair (`AGENT_STORE_APPS_COMPARE=before:after`)
  — identical markup, pictures within anti-aliasing noise — after any change
  to `components/shared/catalogue/`, which both stores render through. The
  rules are in
  [`docs/plans/2026-10-05-agent-store/`](../plans/2026-10-05-agent-store/overview.md).
- **Workflow designer coverage:** run
  `pnpm --filter @nessie/admin test:e2e:workflow-designer`. A pure fixture
  suite (`NESSIE_WORKFLOW_DESIGNER_E2E_FIXTURE`) over the real designer page
  and a stubbed API, at 1280, 768 and 390 px. Its signed-in session and English
  locale stay in memory. Only the empty scenario resets the mock team's new
  workflow draft. Add `&resume=1` to reopen it. A phone draws no designer, only
  the sentence saying it needs a larger screen, and no doorway points at it
  there: a saved workflow opening fitted with
  every step on screen, an agent-written sequence opening as a left-to-right
  chain with its trigger first, the wheel panning, Ctrl + wheel zooming around
  the pointer and stopping at 200% and 40%, two fingers pinching, the arrow
  and hand tools (`V`, `H`, Space held) deciding whether a drag pans, the keyboard's `-`, `0` and
  `1`, the zoom cluster and its 44 px targets under a finger, a step dragged
  at 51% moving the pointer's distance divided by the zoom and autosave
  writing that position, settings beside the canvas on a click or a tap, a
  step added from the left palette, from a right-click (landing
  at the pointer) and from a step's "+" (placed after it and connected), a
  step's own right-click menu, and Delete asking first then autosaving the
  shorter chain. The rules are in
  [`docs/standards/workflow-designer.md`](../standards/workflow-designer.md).
- **Model levels and where models run:** run
  `pnpm --filter @nessie/admin test:e2e:model-tiers`. A pure fixture suite
  (`NESSIE_MODEL_TIERS_E2E_FIXTURE`) over the real Super users › Models and
  levels screen, Admin › AI models, the agent model field and the model
  labels, at 1280 and 390 px: six levels per place with no Save (a model, an
  effort or a removal sends the whole plan, a number once it is left, a bad
  number is held unsent), a place's list holding only models hosted where it
  allows, a level whose model the list no longer has, where models run asked
  for before it changes and Cancel sending nothing, a team offered its
  organisation's place and the narrower ones or nothing when it is locked,
  an unoffered level and an untouched organisation said in words, and the
  picker listing a person's own plan and the levels by name with the model in
  small type. The rules are in
  [`docs/standards/inference-model-availability.md`](../standards/inference-model-availability.md).
- **AI models pictures:** run
  `pnpm --filter @nessie/admin test:e2e:models-home`. A design-approval suite
  over mock data: every state of Admin › AI models (organisation and team),
  Super users › Models and levels (each place, All models, a test's answer)
  and Model profiles at 1280 and 390 px, asserting that each screen
  rendered with its headline, that the help rail's button appears exactly
  when the rail is closed, and that the All models table folds its columns
  below its own width rather than the window's. Check Retry on the Models
  tab with `?residency=failed` and `?viewer=reader&levels=failed`. The
  model tiers journey checks the requests and permissions after recovery.
- **AI models phone scrolling:** run
  `pnpm --filter @nessie/admin test:e2e:models-scroll`. The same fixture
  mounts the installed site agent's shared help rail in a bounded 390 × 844
  viewport and verifies a touch swipe moves the All models list.
- **Agent setup coverage:** run
  `pnpm --filter @nessie/admin test:e2e:agent-setup`. A pure fixture suite
  (`NESSIE_AGENT_SETUP_E2E_FIXTURE`) over the real New agent and an agent's
  Settings tab, at 1280 and
  390 px in en-GB, reading what each screen posts off the fixture: New agent
  landing on Simple (Advanced for a person who last used it) and the
  preference written once per change and never for Assistant; the level
  cards cheapest first with what credits buy at today's prices, an unpriced
  level and no conversion; Create posting the chosen level and the web answer
  as tool policy; Suggest a setup's `quickSetup` request, the form it fills,
  Suggested, Stop and a credit refusal; the model field, or the "none
  available" sentence, without usable levels; Settings' Custom card for a
  private agent on its owner's subscription, the tier-only save that clears
  the previous model and account, the web switch's one ordinary write, mixed and refused, and no switch
  for a built-in agent or a reader. The levels themselves are covered by
  `test:e2e:model-tiers`.
  The contract is
  [`docs/plans/2026-10-05-agent-setup-modes.md`](../plans/2026-10-05-agent-setup-modes.md).
  Add `--settings-only` to run the settings cases at both widths without the creation journey.
  Add `--list-only` to verify the Admin directory at both widths: Mine, Shared
  and Built-in stay separate, rows open Settings, Back restores the list tab,
  Message is absent, empty Built-in stays selected, and Agent Store and
  Automations open from the header (the shared More menu on narrow screens).
- **DeepWater research coverage:** run
  `pnpm --filter @nessie/admin test:e2e:research-brief`. A pure fixture suite
  (`NESSIE_RESEARCH_BRIEF_E2E_FIXTURE`) over the real brief dialog, research
  card, Knowledge › Research and `/admin/apps/deep-water` hero; The manual harness runs it after the
  agent-triggers one. The runner plays the server through `window.__research`
  (the planner answering, a launch landing, a revision conflict, DeepWater's
  progress pushes as `integration.run.updated` frames) and pins the whole
  person brief, a running card streaming each push with no request between
  two, the dialog leaving "replying" as its turn lands or the brief is discarded
  (including a retained planner snapshot and reopening, at 1280 and 390 px), the artifact actions
  and their clipboard fallback, an
  older card's action, an agent's read-only brief and its discard (accepted,
  then settled by `cancelSettles`), member refusal and owner/admin management
  doorways (including the admin turning DeepWater on), and a verdict the
  admin cannot read, the owner's cancel of a research that blocks turning
  DeepWater off (requested, still refusing, then stopped; refused by DeepWater
  through `cancelRefused` and offered again; unseen by an owner who may not
  read it), Knowledge › Research with a research from before briefs, a second
  page walked back and an empty first page with more to come, and the admin's
  own addresses — a brief on a reply thread's and the Threads inbox's address,
  and a question handed from a screen with no brief host (`/elsewhere`) that
  Back and Forward never reopen. The server stub is `fixture-server.ts`. The
  rules are in
  [`docs/standards/deepwater.md`](../standards/deepwater.md) → "Research
  briefs — the admin".
- **DeepWater research real-stack coverage:** run
  `DATABASE_URL=… pnpm --filter @nessie/admin test:e2e:research-brief-real`.
  The same components against the real API, embedded worker and database:
  the composer's Research button in a channel, a reply thread, a person drawer
  and a Threads inbox card, a research card opening its brief through
  `?research=`, a person's own brief read from the brief API, a refused reply
  saying why, Ledger's launch reaching the open dialog and the room live, a
  signed DeepWater progress event posted to the real receiver moving the
  room's card live, and Knowledge › Research. Ledger cannot be doubled on the wire (the pinned egress
  refuses loopback, and brief readiness needs a UOA signer), so its answers are
  played through the watch's own projection and realtime announcer
  (`real-stack-ledger.mjs`), and opening a new brief from a composer stays the
  fixture suite's. It starts and stops its own API and admin and never adopts a
  running pair. Run it manually on this worktree's free ports.
- **DeepCRM agent tools coverage:** run
  `pnpm --filter @nessie/admin test:e2e:deepcrm-tools`. A pure fixture suite
  (`NESSIE_DEEPCRM_TOOLS_E2E_FIXTURE`) over the real Access tab, app page,
  Clients CRM settings and approval card, with DeepCRM's own 75 tools, at 1280
  and 390 px: the DeepCRM section per team and its groups' mixed switches, Save
  sending the batch grant before the agent PUT, the member, reader and
  Personal Assistant views, the doorway without DeepCRM, the app page in every
  state with About's groups, Refresh and Sync as me and the Agents tab's
  Choose tools, every approval card's viewer and decided state, and the open
  section redrawn live by one `integration.product.updated` frame. Details in
  [`docs/testing/deepcrm-agent-tools.md`](../testing/deepcrm-agent-tools.md);
  the rules in [`docs/standards/deepcrm.md`](../standards/deepcrm.md).
- **DeepCRM agent tools real-stack coverage:** run
  `DATABASE_URL=… pnpm --filter @nessie/admin test:e2e:deepcrm-tools-real` on a
  fresh database and ports of its own. The real API, embedded worker and admin:
  group grants saved as policy keys and fingerprinted grants with their audit
  row and matching the worker's own toolset, the app page over real enablement
  rows across two API boots (without, then with a DeepCRM app key and UOA
  signer), and an approval parked by the worker's own dispatch with DeepCRM
  answered at `DeepCrmRunOptions.callTool`, drawn as DeepCRM's card in the room
  and refused at the real resolve route (403) for a session without a UOA
  sign-in. DeepCRM and UOA cannot be doubled on the
  wire, so the projection is played by `projectDeepCrmTeamTools` and pressing
  Approve is the production proof's (T47 in the testing doc). It never adopts a
  running pair.
- **HubSpot ↔ DeepCRM sync coverage:** run the focused Turbo database/provider
  task and `pnpm --filter @nessie/admin test:e2e:hubspot-sync` as described in
  [HubSpot sync testing](../testing/hubspot-sync.md). The page's current-human
  authority, matching, historical-email and recovery contracts are in
  [HubSpot sync](../hubspot-sync.md); fixture passes do not prove a live import.
- **Finance agent cards coverage:** run
  `pnpm --filter @nessie/admin test:e2e:finance-cards`. A pure fixture suite
  (`NESSIE_FINANCE_CARDS_E2E_FIXTURE`) over the real `AgentCardMessage` and
  `TodoProgressCard`, at 1280 and 390 px and in German. It asserts the body a
  card posts as well as what it draws: a card whose only field is one single
  choice answered by one press through its submitting action, whose own button
  is not drawn; a person's own words posted in `ownAnswers`, never as an
  option's value; a multiple choice posting its option values in the card's
  order; a single choice in a form as a radio group whose own answer and
  options exclude each other; a refused press keeping the form; the settled
  states, *Answered in chat* and *Closed — answered in chat* among them; and
  the to-do card's counted steps with the unreached ones folded.
  The surfaces are specified in
  [`docs/plans/2026-10-05-finance-agent/ui.md`](../plans/2026-10-05-finance-agent/ui.md).
- **Overlay layer coverage:** run
  `pnpm --filter @nessie/admin test:e2e:overlay-layer`. A pure fixture suite
  over the real navigation stack, in the same lifecycle after the task-dialog
  suite. It pushes Board → Settings from inside an open ticket dialog without
  closing it, on `split` and `single`, and pins that the dialog then leaves
  paint, focus, the accessibility tree and Back — and is the same node, with
  what was typed, after Back. A nested stage's dialog is walked too, and a
  route pushed over an open stage owns Back rather than the stage beneath it.
  A conversation's Details is walked on both layouts: on `split` a sheet the
  route opens, whose section switches add no history, which a confirm inside
  owns Back over, and which a pushed screen covers and Back restores; on
  `single` the pushed screen itself, not a dialog. The rule is in
  [`docs/navigation/overlays.md`](../navigation/overlays.md).
- **Agent schedule coverage:** run
  `pnpm --filter @nessie/admin test:e2e:agent-schedule`. A pure fixture suite
  (`admin/e2e/agent-schedule/`) over a stubbed client that drives the real
  `AgentTriggerPanel` and `AgentScheduleTab`: live triggers on top, done
  one-off schedules one line each beneath them and paged on the server, no
  primary button, and the doorways to the agent's conversation, the form and
  the trigger's page. States, assertions and the capture-only mode are in
  [done schedules verification](done-schedules.md).
- **Agent triggers coverage:** run
  `pnpm --filter @nessie/admin test:e2e:agent-triggers`. A pure fixture suite
  (`NESSIE_AGENT_TRIGGERS_E2E_FIXTURE`) that drives the real
  `TriggerEditorDialog`, `TriggerTypePicker`, `KanbanBoard`, `TriggerDetail`
  and the documents Finder over a stubbed client; The manual harness runs it in the
  project-usability lifecycle after the overlay-layer suite. It pins the
  picker (the five released types plus Ticket change and Document change for
  an agent, and no agent-only type for a workflow), a ticket
  trigger's form (public project channels only and why, the board and
  columns picked, an end column that cannot start work), a second pickup on a
  column refused **on the pickup field** and the typed config the corrected
  create posts (assignment, ticket types and one written workflow), the board's
  badges and card marks, absence of column configuration menus, and the Project
  Manager doorway that opens its board-scoped conversation. Historical delivery
  states remain readable. The trigger page edits no machine-access policy.
  The suite also covers a document
  trigger's form
  (the project's Documents space chosen, a team-only space disabled), a
  refusal landing on the space field, the exact typed config its create
  posts, and its page with each delivery in words; and in a project's Docs
  tab the "Reviewed by CTO · v5" and "Sent to CTO for review · v2" row
  badges from one read per folder (a thread link only for its readers),
  "Open review thread", and "Tell an agent
  when this changes…" on a folder or document — never a spreadsheet, never
  for a viewer the Triggers routes refuse — opening the editor prefilled —
  at 1280 and 390 px (the phone paged to the columns that matter). The rules
  are in [`docs/standards/ticket-work.md`](../standards/ticket-work.md) and
  [`docs/standards/document-triggers.md`](../standards/document-triggers.md).
- **Browser Cloud usability coverage:** run
  `DATABASE_URL=… pnpm --filter @nessie/admin test:e2e:browser-cloud`.
  Run it manually through the managed lifecycle on this worktree's free ports.
- **Spreadsheets browser coverage:** run
  `DATABASE_URL=… pnpm --filter @nessie/admin test:e2e:spreadsheets` — two real
  browsers and two real accounts on one API, covering a live batch, the
  presence overlay and draft ghost, the structural rebase, the offline queue
  and phone touch selection. The optional aggregate runner is `node admin/e2e/spreadsheets/ci.mjs`. Both entries start and stop their own API and
  admin and **never adopt a server that is already listening** — a run that
  adopted one drove another worktree's API and seeded into the wrong database
  in silence — so free this worktree's pair before running it, or point the run
  at ports of its own with `NAV_E2E_API_PORT` / `NAV_E2E_ADMIN_PORT`. The invariants it
  defends are in
  [`docs/standards/spreadsheets.md`](../standards/spreadsheets.md).
- **Team switcher avatar coverage:** run
  `pnpm --filter @nessie/admin test:e2e:team-avatar-switcher`. A pure fixture
  suite over the sidebar-menus organisation with a UnlikeOtherAI sign-in, so it
  needs the admin server only. The old public image address answers with a
  generated pattern, while a fresh supported `v` answers with the uploaded logo.
  The restart check uses WebKit on macOS and Chromium elsewhere. With the image server unavailable, the saved picture must decode without a request. A new version must recover after a failed download.
  Both selected and inactive Hugo_org render yellow at 1280 and 390 px without
  CORS headers. A mutation observer checks that opening and reopening the menu
  neither swaps the trigger image nor removes it. A held team switch verifies that
  the loading card uses the selected row’s exact image URL. Pictures land in
  `e2e/screenshots/team-avatar-switcher`.
  The 2026-10-30 repair was checked headlessly at both widths with explicit
  permission to use the local Mac because Minis was unavailable. The Opus
  screenshot review confirmed the six expected avatar states; its blue rail
  edge finding is the existing open-menu accent ring, not another avatar
  source, so that intentional menu-state indicator was retained.
- **Organisation address coverage:** run
  `pnpm --filter @nessie/admin test:e2e:tenant-org-address`. A pure fixture
  suite — the real admin on `acme.localhost` over answered HTTP, the
  sidebar-menus organisation with a UnlikeOtherAI sign-in and the two host
  lookups laid over it — so it needs the admin server only. At 1280 and 390 px
  it pins what an organisation's own address shows: its mark and a way in for
  nobody signed in, the app right there for somebody with one team (a deep
  link included), the directory for somebody with several and a team picked
  from it opening at its own subdomain, and no app mounted while the switch
  onto the team is still in flight, with what that switch posts. The rules are in
  [`docs/standards/team-hosts.md`](../standards/team-hosts.md) →
  "An organisation's address". The edge half is
  `bash infrastructure/edge/tenant-hosts-probe.sh` (Docker), to run before the
  edge's Caddy moves.
- **Full-width tab bar geometry:** run
  `pnpm --filter @nessie/admin test:e2e:tabbar-full` after touching
  `.tabbar-shell*` or adding a `<TabBar fullWidth />` call site. It needs no
  API or database, and its fixture must gain the new call site's container —
  the rule it guards is in
  [`docs/standards/design-system.md`](../standards/design-system.md).
- **Sidebar menus, before and after:** run
  `SIDEBAR_MENUS_LABEL=before pnpm --filter @nessie/admin test:e2e:sidebar-menus`,
  change a menu, run it again as `after`, then
  `pnpm --filter @nessie/admin test:e2e:sidebar-menus:compare before after`.
  A pure fixture suite — the real admin over answered HTTP, so it needs the
  admin server only. It photographs and outlines Channels, Projects, Admin,
  Your settings, Clients and the Documents tree at 1280 px, at 390 px and in
  the phone shell. The comparison sets each pair side by side and fails when
  what a menu holds changed — rows, order, depth, state, controls — while
  spacing and type may move. The Channels collapse case also checks unread
  totals on closed categories and their removal when the categories reopen.
  The plan it serves is
  [`docs/plans/2026-09-28-sidebar-menu-component.md`](../plans/2026-09-28-sidebar-menu-component.md).
- **Sidebar menu component coverage:** run
  `pnpm --filter @nessie/admin test:e2e:sidebar-menu-component`. A pure fixture
  suite over the real `SidebarMenu`, on a desktop and in the phone shell. It
  measures row heights, where a label starts, the chevron's box and centre,
  that no control sits inside another, the order Tab walks a row's controls,
  one row menu open at a time, children that load later arriving, failing
  and being retried, and a list opening and closing by its height frame by frame
  and settling unclipped. It writes its drawing of all six menus as the `preview`
  capture, so `test:e2e:sidebar-menus:compare before preview --shared` sets
  each beside the real menu.
- **Ports:** API `5454`, admin `5455` by default. When they are busy — another
  worktree is almost always the reason — give this worktree its own pair with
  `NESSIE_API_PORT` / `NESSIE_ADMIN_PORT` (environment, or the repo root
  `.env`) rather than killing the holder or verifying against its server.
  `predev` names the holder and the variable to set. Within a worktree the pair
  stays put once the servers are up; the full rule is in
  [`AGENTS.md`](../../AGENTS.md) → "Ports".
- **Production promotion uses the exact-SHA gate:** Deploy promotes the newest
  `main` commit CI has verified — by its own successful trusted main CI run, or
  by a successful branch run on its identical tree — the tip when it is
  verified, otherwise the newest verified ancestor — on a push to `main`, a
  green main CI run and manual dispatch alike. A run that promotes nothing says so in its title and summary, and a
  stall fails the run. Read
  [`docs/deployment/redeploying.md`](../deployment/redeploying.md)
  before changing deployment automation.
- **Worktrees are mandatory** and the main checkout stays on `main`. **`main` is
  protected — every change lands through a pull request and only a green one can
  merge**, but no human approval is needed: merge as soon as CI passes. Full
  rule, including the required checks and the clean-up step, in
  [`AGENTS.md`](../../AGENTS.md) → "Workflow".
- **Voice** is a secondary control surface, not the primary interface — that is
  the admin web UI (`admin/`). Two independent things carry the name: calling
  the Personal Assistant (Gemini Live, browser + iPhone,
  [`docs/standards/voice-calling.md`](../standards/voice-calling.md)) and an
  older, architecturally separate OpenAI-Realtime companion in `macos/`.

- Executor terminal sessions are built in: the agent names the program, the computer's command rules decide whether it starts, and they use tmux on Mac/Linux and ConPTY on Windows; agent writes send exact text or a named key; read [the session guide](../executor-protocol/terminal-sessions.md) for the launch rules, sharing, agent tools and native verification.

Executor sharing is direct: people receive use or admin access, projects and the current team receive use access; read [executor sharing](../standards/executor-sharing.md) before changing it.

Existing Codex/Claude session discovery and experimental Queue/Push use the
existing executor authorization and one default-on local disable switch; see
[existing coding sessions](../plans/2026-09-26-existing-coding-sessions/overview.md).

Executor CLI packages, Homebrew app casks and WinGet manifests follow [package distribution](../releasing-executor-packages.md), including container checkout trust.

Screen bars share the `@nessie/screen-bar` descriptor across web and native
renderers; read [the native shell contract](../navigation/native-shell.md)
before changing their data, publishers, actions or layout.

Built-in agents keep requester-private checklist inventories in their exact home
conversations; shared blueprints never own personal working state. Automatic
recall and private checklist writes share the intrinsic owner/home source boundary.
The personal-todos fixture checks Run now on a shared checklist with an
unjoined public channel, a failed channel read and a pending start. The picker
stays inside the detail card at all four widths and closes once a run starts.
Tool catalog entries distinguish callable operations from instructional references and refresh
on dynamic discovery. See [personal checklist scope and catalog verification](../plans/2026-09-30-personal-todos-and-tool-discovery.md).

Personal AI-plan model discovery, owner-scoped refresh and run context pins follow
[personal model subscriptions](../standards/personal-model-subscriptions.md#account-model-discovery).

Board column emoji is optional in the existing column create/update tools and
travels through the shared column-name display; see [boards as built](../plans/2026-09-05-project-boards-external-sources-and-custom-fields/as-built.md).

The CFO and its selectable drafts or full bookkeeping workflow use the existing global-agent
homes, cards, browser grants and Xero connection. See
[the finance plan](../plans/2026-10-05-finance-agent/overview.md) and
[global agents](../standards/global-agents.md#cfo).

Finance core regression checks use `DATABASE_URL=… pnpm exec turbo run test:finance-core --concurrency=2`; see [finance verification](../plans/2026-10-05-finance-agent/waves-and-verification.md#integrated-core-regression-command).

Hosted agent email’s canonical human Send/Cancel and failed-preview refusal use
local headless `test:e2e:agent-email-review`; see
[agent email UI](agent-email-ui.md). Its screenshots stay outside the worktree.

Agent Documents naming uses local headless `test:e2e:agent-document-names` with
an exclusive migrated `DATABASE_URL` and `AGENT_DOCUMENT_NAMES_EVIDENCE_DIR`
outside the checkout. It renames a synthetic agent through Prisma, reads the
actual Knowledge provider, and drives the directory, home, Tree and document
journey at 1280 and 390 px. Canonical recovery, editor publication, source
attachment protection and channel summaries use the actual FileService,
Knowledge writer and Fastify route owners. The suite includes loading,
no-access and failed-read/Retry states, plus a committed PostgreSQL rename
notification delivered through the activity socket. Each run writes a revision
manifest beside its screenshots. `AGENT_DOCUMENT_NAMES_BASELINE=1` captures the
same harness against the base revision; it expects the historical stale
caption there. The fixture replaces only HTTP and never touches live data.

- **Chat virtualization:** `test:e2e:chat-virtualization` checks a 2,000-message
  transcript at 1280 and 390 px, including reading anchors, loaded offscreen
  jumps, keyboard movement, stream and viewport growth, reset and mail arrival.
  See [the transcript contract](../standards/chat-virtualization.md) for the
  complete surface map, evidence location and limits.
