# Admin feature lifetimes and clickable controls

HTML Documents pins the mounted editor to its page/version until Save or Cancel.
Its original source, prepared assets and restore map share that lifetime; token
rotation can authenticate new reads without replacing the edited DOM. Team
retirement releases assets and blanks both frames. Saving still uses the pinned
version and the existing failure display, without a conflict-resolution UI.

Outreach acknowledges a batch's content and revision together. Clean drafts
adopt refetched content; dirty, debounced and in-flight drafts retain their base.
An unsuccessful retry keeps its refused revision, so retry cannot silently write
old wording over a newer acknowledgement. The existing autosave queue serializes writes.

Canvas presentation is keyed by session, token, visibility, mode and reconnect.
Retirement clears pixels, URL, viewport, tabs and connection; a denied socket
also hides HTTP fallback. Screenshot queries never use another session's placeholder.
Input still goes only through the live socket. Browser Keyboard exposes all 15
currently supported keys using the same submit path; F keys are not supported by
the existing protocol, so this change does not add them.

Outbox list, detail and summary failures each use QueryState with the failing
query's refetch. First-time emptiness requires successful summary data. A failed
detail leaves a healthy list accessible, including Back on narrow layouts.

TelephoneProfileSchema, TelephoneProfileReadSchema and TelephoneProfileChallengeSchema
live in the existing schemas voice domain. The UOA-only delivery object stays
server-side. facades/voice/telephone-profile owns queries, commands, keys and
save/read/challenge orchestration; input and display state stay on the page.
Routes pass their instance uoaAssuranceResolver through profile, verification SMS
payment and transfer billing, always with the original admitted actor.

## Shortcut inventory

Reviewed admin key handlers and shortcut registrations. F2 rename has the row
menu; Shift+F10/ContextMenu has row menus, context menus or visible action bars.
Workflow tools have Select/Hand controls and node removal menus; spreadsheet
Find and full screen have existing controls. Search, dictation, thread opening,
submission and modal dismissal have buttons. Standard caret movement, focus
navigation remain ordinary text-input behavior. Organisation Profile and the
ticket dialog also expose Save through their existing autosave writers. The
profile journey and `node admin/e2e/task-dialog/delegated-run.mjs` check clickable
saving; neither captures images unless `--capture` is explicitly supplied.
Link apply/cancel and inline rename/new-folder cancellation were keyboard-only;
they now have buttons. Browser special keys use the expandable Browser keyboard control. Both full-screen
and floating browser address forms now have Go buttons for the existing submit
action; leaving the whole form still cancels address editing.

## Focused verification

On Maxis, install dependencies and run scoped lint, typecheck and build for
admin, API and schemas and the website. Use the repository Turbo path and an
exported isolated DATABASE_URL for package tests. No native inputs changed.

- Admin local UI runner: node scripts/run-tests.mjs ui test/feature-lifetimes.test.tsx
  (from admin). Covers acknowledged drafts, in-flight refresh, debounced bases,
  session replacement, denial, inactive canvases and every clickable remote key.
- Existing admin journeys: test:e2e:knowledge-html, test:e2e:outreach,
  test:e2e:outbox, test:e2e:browser-cloud, test:e2e:telephone-profile.
  HTML, Outreach, Outbox and telephone journeys capture no images by default.
  Their `--capture` option is for separately budgeted evidence; full Outreach
  and Outbox runs exceed this PR's 20-image limit, so keep it off for verification.
  The HTML journey uses the shared isolated API/admin launcher and configured
  Chromium path. It refuses occupied ports and needs no checkout `.env` file.
  HTML, navigation and spreadsheet fixtures share local-owner sign-in: a fresh
  isolated database uses the one-time bootstrap; subsequent runs use dev-login.
  Telephone navigation allows the SMS fixture's existing 90-second cold-start
  budget; individual control checks retain their 20-second deadline.
- API telephone lifecycle and UOA telephone suites; schema public-contract tests.
- Use the real Documents, Outreach, Browser, Outbox and Settings doorways manually.
  Verify delayed HTML assets, token rotation and concurrent save conflict; two-client
  Outreach refetch during save; canvas visibility and denied reconnect; Outbox
  list offline/500, detail 403/404/500 and summary failure with independent Retry;
  telephone save with/without sender, send failure, resend, expired/rejected code,
  visibility and removal. Use test providers only, never live accounts.

These checks are pending for the candidate from Minis. No runtime or rendered
verification is claimed by the source checks. Before screenshots, coordinate the
global PR budget: compare actual base/final revisions under identical failed
requests for Outbox. Changed states also include link popover, rename row,
new-folder row and expanded browser Keyboard at desktop and phone widths.
