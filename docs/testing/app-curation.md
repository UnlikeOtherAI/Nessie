# App catalogue editing and content checks

The home is the existing `/admin/apps/:slug` page. Platform superusers open
**Edit** in its screen header; ordinary members, organisation admins and owners
have no editing doorway. The dialog uses the shared navigation overlay and
preserves saved candidates across closing, refresh and reopening.

Run `test:app-curation` through Turbo for `@nessie/mcp-client`, `@nessie/mcp-manage` and `@nessie/api`
with an exported, exclusive migrated `DATABASE_URL`. The package gate covers
exact snapshot evidence, nested schema invalidation, credential omission,
curated ownership, registry refresh and blocked moderation. The API gate covers
live platform authority, foreign private rows, forged checked assertions,
immutable drafts, revision conflicts and incomplete evidence refusal. An
existing complete advertisement followed by a failed same-configuration
discovery must leave the new saved candidate incomplete and unable to apply,
even if its review state is forged clean. Successful public discovery supplies
fresh complete metadata. Its clean
review fixture represents a completed trusted scanner result, not an LLM call.
The client gate exercises all-page metadata discovery, repeated cursors,
duplicate identifiers, inconsistent counts, missing templates and bounded
page/entry/byte/deadline failures. Normal account discovery keeps its existing
single-page semantics; the complete metadata path is explicit and privileged.
Advertised discovery and persisted health are separate test suites sharing an
observable transport fixture; the focused gate includes both. Registry tests
use a transactional catalogue fixture with explicit curated-field ownership.
An existing reviewed resource-template collection also receives a bounded,
metadata-only refresh. A same-count template instruction change revokes old
evidence; account metadata is compared transiently and never copied globally.

Run `pnpm --filter @nessie/admin test:e2e:app-curation` locally and headless.
Use this worktree's `NESSIE_API_PORT` and `NESSIE_ADMIN_PORT`; the harness starts
its own Vite source server and asserts `@vite/client` health. Set
`CHROMIUM_PATH` when the local browser executable is not Playwright's default.
`APP_CURATION_SCREENSHOT_DIRECTORY` selects screenshot output. No UI test runs
in CI.

The journey uses the real router, authenticated shell and app page with an
isolated API transport. It runs at desktop 1280px and phone 390px, checking the
Edit doorway, initial focus, classification selection, pending check, unchanged
live content, durable reopening, clean-check Apply, conflict recovery with an
unsaved copy, permission denial and ordinary-user absence. Screenshots capture
the detail, editor, pending, checked, blocked, incomplete, unavailable,
authenticated, conflict and denied states. Failed checks expose affected paths
and translated fixed repair reasons in the shared check-details disclosure.
Unknown criterion strings never render as model prose. Missing public metadata
and authentication explain what the publisher/operator can resolve while saved
changes remain available. Backend tests
separately verify the corresponding server boundaries and durable database rows.
All seven UI locales also open the phone editor, select the checked option and
expand More details; their footer must stay reachable without horizontal overflow.

Captured catalogue text and public advertised schemas are the evidence boundary.
An unauthenticated public HTTP/SSE server can be explicitly discovered by a
platform superuser. Authenticated account metadata stays private and can only
invalidate old global evidence. Missing prompt templates, failed discovery or
unavailable advertised listings leave coverage incomplete; clean evidence can
never be applied for that incomplete snapshot.
