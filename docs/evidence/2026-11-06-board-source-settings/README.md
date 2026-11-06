# Board connected sources

Verified on Windows 11 Maxis with headless Chromium and the worktree Vite server
on port 6455. Desktop viewport 1280×800; phone 390×844, English, Nessie theme.
Before captures use base 1e12fa4cd09c246e6e065592a366c4dc6849b263.
After captures use this change’s implementation and the same HTTP fixtures.

The project’s Connected sources section moves into the selected board’s settings.
The board is implicit when connecting; Apps offers board choices grouped by project.
The dialog creates a personal connection without leaving the board, then lists its
repositories. The GitHub adapter also accepts tokens on deployments with no OAuth app.

The headless journey exercises Apps → board → dialog, project settings without
the sources tab, first-time GitHub setup, a rejected token and retry, credential
clearance, repository selection, attachment to the starting board and existing
source-health alert resolution to board settings. Both widths pass. Provider
credentials are simulated; no live GitHub login or repository sync is claimed.

The 30 GitHub adapter tests and five provider-registration tests pass through
Turbo, including token identity, blank/rejected tokens, transient throttling and
optional OAuth. The full admin suite passes 3,007 unit tests and two bundle/archive tests
through Turbo. The focused navigation/settings run also passes 41 unit tests.
Admin type checking, scoped ESLint, translations and navigation gates pass.

The older connected-board-sources journey fails on the base revision before
its first screenshot: it expects the mapping selector to be 44px high, while
the shared control CSS renders it at 36px. Its mapping/watcher journey is not
claimed as passing. This change does not modify those controls.

Visual review fixes include explicit token instructions, primary first-time
connection actions, a styled board picker, left-aligned board choices, and an
outlined action for connecting another account. Inline errors claim their
mutation failure so a second toast does not appear behind the dialog. The
shared popover keeps its normal viewport-aware placement; it can cover adjacent
sections when it flips upward. Existing header geometry remains outside this change.

Project settings screenshots show the removed desktop tab. The collapsed phone
General selector is visibly unchanged, so its screenshot is omitted. Repository
selection has no equivalent capture in the old flow; before captures show its
initial destination picker.
