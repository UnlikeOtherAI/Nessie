# Manual live WebMCP button census

`node scripts/site-agent-live/buttons.mjs` is a manual-only, read-only live
verification of the current-page action inventory. It uses installed Chrome
with the experimental WebMCP testing flags, calls the actual document
`modelContext.getTools()` and `executeTool()` registrations, and fails when that
native API or any required Nessie page tool is absent. It never installs a
synthetic `modelContext`.

The driver follows the normal LoginPage Session debug code flow through the
single-use local grant intake. It prints only the local intake URL; paste a
normal one-off code in that page. It verifies the selected `UnlikeOtherAI`
team through the rendered team switcher before census work. Do not pass a code,
token, storage file, or credential through an environment variable or command
line.

When the admin and API use separate origins, set
`SITE_AGENT_LIVE_API_ORIGIN` to the exact HTTPS API origin. The default maps
`https://app.nessie.works` to the production `https://api.nessie.works`; other
admin origins default to same-origin API requests. The request guard only
allows writes from the admin or this one resolved API origin, and blocks
third-party writes.

Set `SITE_AGENT_LIVE_BUTTONS_EVIDENCE_DIR` to a directory outside the checkout
and all worktrees. Optionally set `SITE_AGENT_LIVE_ADMIN_ORIGIN`,
`SITE_AGENT_LIVE_TEAM`, or `CHROMIUM_PATH`. For example in PowerShell:

```powershell
$env:SITE_AGENT_LIVE_BUTTONS_EVIDENCE_DIR = 'C:\Users\ondre\Projects\Nessie-artifacts\site-agent-app-audit-20261021\buttons'
node scripts/site-agent-live/buttons.mjs
```

The census starts from every declared authenticated route template that is
eligible for read-only navigation, and follows visible same-origin links only
when their path matches the declared template set. It visits ordinary channel,
conversation, feedback and mail reader routes. It excludes the public root,
security controls and credential/compose flows, including shared Comms account
screens owned by the Clients tranche. Receipt fields report the eligible,
excluded and unvisited template sets separately; any unvisited eligible route
keeps the run partial. Dynamic detail templates need a visible link to a
test-owned record to gain runtime evidence. Concrete paths, visible labels and
URLs stay in memory; `buttons.json` contains only route templates, counts, safe
failure codes, coarse blocked-request endpoint categories, a finite failure
stage, source SHA, browser version and the selected-team boolean. No
screenshot, trace, HAR, storage export, route identifier, page text, or
credential is written.

For each observed page state, a separate browser DOM inventory compares visible
enabled buttons (including buttons with checkbox, radio or switch roles), links,
tabs, menu items and other actionable ARIA roles with native `page_inspect`
refs and their click operations. The independent inventory follows the
observer's visible text-node naming boundaries, including visible
`aria-labelledby` and native input labels; it does not use `innerText` or
`title` as fallback names. A browser fixture runs the serialized inventory
callback against accessible labels, hidden text, icon-only controls and custom
roles. It independently identifies the foreground overlay with browser
`elementsFromPoint` hit testing, including both native modal open orders and
nested stacking contexts. An unresolved or ambiguous root remains partial. A
before/after DOM inventory must remain stable around native inspection;
a second attempt is made after a brief wait, then an
unstable observation remains partial. Unnamed controls, missing or duplicate
refs, missing operations, covered-page controls advertised through an overlay,
and truncated scans fail or leave the census partial. Page and scrollable
control containers are traversed. The driver walks each distinct menu trigger
in the current page inventory, including duplicate accessible names, using a
stable in-memory DOM structural identity and one-to-one advertised-ref
matching in the observer's onscreen-first order. Refs are used only after a
complete, non-truncated inspection passes the independent parity check. A menu
failure also downgrades that route's receipt to partial. The walk has a
40-trigger per-route bound; an unnamed or unstable
trigger, an offscreen trigger, a failed or unverified menu, or any trigger left
beyond the bound is recorded as a partial failure. These identities and refs
are never persisted. Native initialization failures may include only booleans
for WebMCP host availability, presence of a Site Agent tool prefix, and
required-tool presence; no
tool names, page labels, URLs, identifiers, auth state, or page contents are
saved. The driver closes inspected menus with Escape and never activates menu
items. It does not open arbitrary business dialogs or activate business
controls. `page_inspect` requests the advertised maximum of 200 controls;
native truncation remains partial.

The request guard allows reads, same-origin auth refresh/redemption, presence
and push heartbeats, and the exact selected installation's page-sync POST. It
intercepts every request and blocks every other write, including third-party
writes. Chat, procedure publication, settings, membership, billing, email/SMS,
key, credential, send, delete and publish writes are not allowed. Rejected
writes are counted by a coarse fixed endpoint family; no path, query,
identifier or request body is saved. Failures retain a finite census stage and
safe error class to distinguish timeouts and rejected page-tool calls from
browser initialization errors. A blocked write or partial route set fails the
overall run. The driver establishes that the visible action is advertised with
a live ref and supported click operation; it does not prove that every
business action succeeded or persisted. Use focused synthetic journeys for
mutating outcomes and safe cancel flows for dialogs.

The parser, route-safety, request-guard, strict inventory comparison and
duplicate-menu mapping have a focused gate. It launches installed Chrome for
the serialized DOM inventory fixtures, so it catches browser-context closure,
accessible-name differences and structural identity drift:

```powershell
node --test scripts/site-agent-live/button-census.test.mjs
```

This gate does not establish production route coverage, WebMCP conformance,
browser support outside the tested build, or business persistence.
