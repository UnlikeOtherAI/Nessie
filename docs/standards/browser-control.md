# Shared browser control

`browser_control` is the browser capability's primary control operation in the
agent's `tool_catalog`. Open the product session with `browser_open`, then pass
`{request:{version:1,method,tabId?,params:{...}}}`. The optional `session` wrapper
chooses among the run's personal, team and private sessions. The request and
response protocol, documentation and schema come from
`@unlikeotherai/kelpie-shared/browser-control`, also used by Kelpie and other
consumers. `capabilities` names this backend's actual supported methods.
Kelpie sends this same request through its account-owned connection and negotiates it
with `browser.control.v1`; legacy `browser.control` never implies the common protocol.
Its durable tab pins remain transport metadata, and the native gateway owns all tab
references.

The capability is deliberately machine-only: its home is the agent browser
catalogue and its doorway is the existing chat's capability discovery. Computers
owns executor admission, while the same chat discovers
`executor_browser_control` under Local computers. No second human browser
console is introduced.

Cloud control supports owned tabs (`tabs.list/new/select/close`), bounded page
snapshots and viewport PNG screenshots, observed-element clicks and appended typing, navigation, the native
closed key list and vertical scrolling. Select the requested tab before its
page operations: an action never silently selects a different tab from the one
the approval hook judged. Handles always come from Nessie's ownership record,
never from raw CDP target ids. Snapshots omit input, textarea and contenteditable values (including Chromium AX
text descendants and names derived from editable contents) and issue new
tab-scoped refs; another snapshot or mutation invalidates the old refs. Refs expire after five minutes. Restarting
the worker requires a new snapshot before an element action.

The isolated executor advertises only operations whose original signed binding
and tool grant are available. Its tab id names the admitted session's implicit
page. It does not expose multi-tab selection. `tabs.new` requires the approved
HTTPS URL and opens the session once per run; `tabs.list` and `tab.snapshot`
each perform one native observation. Common snapshots require the private
`snapshotVersion:1` observation guarantee. Cloud and guest producers compute
editable ancestry and AX name-source exclusions against the full tree before
node/text bounds. Derived labels referencing wrappers with editable descendants
retain only public StaticText; the cloud scrubs these projected labels before
byte bounds too, while preserving raw names/values for rich legacy observations.
Projection metadata is validated across the guest transport and never appears in
the common response. Older guest bundles remain usable for legacy operations and
tab metadata, but common snapshots return `GUEST_UPGRADE_REQUIRED` rather than
exposing unclassified values. Rebuild the guest init from current source (`GOOS=linux GOARCH=arm64
CGO_ENABLED=0 go build -trimpath -ldflags='-s -w' -o init .` in `executor/guest`,
or the architecture selected by the existing packaged build). Update the
configured guest bundle through the existing executor browser-sandbox configuration
(`executor/vm/scripts/build-guest-initrd.sh` documents the Mac initrd path), and
reconnect/review the executor capability through Computers. This does not expand
its existing browser grant. Ship the updated executor decoder and
rebuilt guest init together: older strict decoders reject the new projection
fields. Updating only the worker cannot add this producer guarantee. The existing
signed observation operation and request version remain unchanged. `tab.screenshot` performs one signed
observation with a viewport WebP screenshot; options requesting a different
format or full page are refused before dispatch. Every action maps to one existing signed
`browser.act` command, with the provider call id, durable ToolCall row, expiry
and unknown-outcome fence preserved. `executor_sandbox_stop` closes it. Connected
Chrome remains disabled pending its own private-run gate. Kelpie's local MCP
surface is discovered through the existing reviewed program catalogue.

Unsupported selectors, scripts, cookies, pixel actions, horizontal scrolling,
keys and native bounds are refused. Capabilities describe availability, never
authority. The Browser switch still uses `browser_open` as its one explicit
grant, re-read on every call. Personal/session ownership, selected-team access,
human control, secure-entry scrubbing, private-conversation disclosure, the
cross-origin approval and standing-ticket confinement apply to the new tool.
The private-source write preflight chooses its browser target with the admitted
tool actor's UOA identity, matching the browser tool's own session choice. A
bound team's personal session cannot be inferred from a stored identity when
that current actor identity names another team. Unknown gestures still throw
the product's fatal error; the proxy never retries
them or tells the model that they failed safely.

Session open/close, sign-in handoff, secure-entry cards and downloads remain
separate Nessie operations. Secure entry and downloads address the current
snapshot’s `ref` and optional selected `tab`; they resolve it under the session
lock and retain their field, fill-token, document and download gates. Screenshots
enter the accounted FileService and return one model image reference, with no
base64 bytes in model text or checkpoints. Cloud screenshots refuse the document
that received a secure entry until navigation, since pixels cannot be scrubbed. The older act/observe/tab dispatchers are retained
for existing internal callers, but omitted from the model catalogue when the
common operation is available. The shared schema is filtered to backend methods
and uses the compact catalogue projection, so unsupported Playwright locator grammar
does not enter Nessie's model schema.

Focused verification is `DATABASE_URL=… pnpm exec turbo run test:browser-control
--filter=@nessie/worker --filter=@nessie/runtime --filter=@nessie/browser-cloud
--filter=@nessie/executor --concurrency=1`. It builds the dependency closure and
tests grammar/output conformance, private-source writes, revoked access, owned
tabs, origin approval, fatal unknown outcomes and catalogue loading. The same
gate covers catalogue activation and malformed relayed local-model arguments
at the shared tool-admission boundary. These
checks prove the translation and Nessie fences; they do not establish a live
Browserbase account, a real paired machine or live-model task completion.

Executor MCP SDK compatibility is verified separately through
`DATABASE_URL=… pnpm exec turbo run test:mcp --filter=@nessie/executor
--concurrency=1`. This exercises the published SDK's schema peer resolution,
server discovery, command dispatch and image presentation with fixture servers.


## Catalogue measurement

The historical browser-control comparison with integration base
`363e38fd3a6f3f6cd4c9363bb76582d3b5b9d6cf` measured the shared browser model
descriptors: 9 operations / 8,977 UTF-8 bytes before and 7 operations / 8,042
bytes after, including the product extras present in that comparison. It
excludes the four Kelpie account tools added later, so these figures describe
the browser-control catalogue only, not the full current browser-adjacent tool
inventory. In that same browser-control scope, `ToolCatalog` loading used 9,423
schema bytes and 2,263 estimated tokens, including the catalogue tool, within
its 24,000-byte / 6,000-token default budget. These are schema/context
measurements, not live-provider token or cost measurements. The focused test
asserts budget admission and the runtime test verifies the provider mapping
preserves the compact schema. Measurements were repeated on Maxis with
published shared 0.1.7 and its frozen registry lockfile. The separate
capability-index summary meets the 80-character limit and does not change these
loaded browser-control descriptors.

The combined current catalogue snapshot, including all four account-connected
Kelpie tools, measures 13 compatibility operations / 13,531 bytes, 11 common
operations / 12,595 bytes, and 4 account-tool descriptors / 4,554 bytes. The
loaded combined catalogue is 13,976 schema bytes, estimated at 3,357 tokens.
This is a local schema-size estimate, not a live-provider token or cost claim.

## Editable-value regression

`node scripts/browser-control-ax-fixture.mjs` uses a disposable headless Chromium
page after building `@nessie/browser-cloud`. It reproduces raw AX text leakage
from input/textarea/contenteditable descendants, then proves the common privacy
projection retains public labels and omits those values. The captured Chromium
fixture is shared by TypeScript and guest Go regression tests; the worker verifies
filtered reference-to-node mapping, private metadata omission, and older-guest
refusal. This fixture uses no Browserbase session or user browser profile.

## Cloud and private browser transport invariants

Agents drive a real Chromium in the cloud (Browserbase) as well as the one the executor runs on a person's machine (phase 1 shipped 2026-09-02). The browser verbs are the executor's own closed grammar reused verbatim under their own `requiresExplicitGrant` key; connection scope follows the surface that accepted the key; and because browser-hours are money, release is fused to `updateRunStatus` while a reaper stops strays by calling Browserbase. Those invariants, their rationale and the as-built deltas (§5a) live in [docs/plans/2026-09-02-browserbase-cloud-browsers.md](../plans/2026-09-02-browserbase-cloud-browsers.md) — read it before touching this.

Private browser access, human control, selected-site Chrome import, and their
explicit grants are a separate contract: read
[docs/plans/2026-09-07-private-browser-access-and-import.md](../plans/2026-09-07-private-browser-access-and-import.md)
before touching those surfaces.

Every login store belongs to one team; a team's agents share its one team
session, a person's personal session opens only in their private
conversation with their personal agents or the global agents, every agent
and person keeps its own tabs, and a store of another team or person answers
as a missing one. One grant covers every browser verb. A person drives the
browser themselves only from their conversation with themselves, and a team
sign-in needs their "shared with the whole team" confirmation. Read
[docs/plans/2026-10-01-personal-browser-grants-and-shared-profile.md](../plans/2026-10-01-personal-browser-grants-and-shared-profile.md)
before touching login stores, saved tabs or the Browser column's resting face.

## API session authority

Browser session selection, direct-session reads and control claims carry the
admitted human's UOA identity and exact selected team into the shared browser
predicates. A bound request without that identity fails closed; organization
administration does not admit another team's browser. Native installs use the
same predicate's genuine local membership branch. Stable principal references
on login records do not confer membership or preserve a human profile.

The canvas authenticates before preparing a canonical UOA entitlement receipt
and acquiring the browser control lock. The transaction consumes that receipt
and rechecks the private home, agent grant and live control lease before CDP
dispatch. It never authenticates over the network while holding the row lock,
extends the receipt's freshness deadline, or retries an ambiguous gesture.
The API `test:finance-browser` family includes bound HTTP and receipt checks;
provider acceptance remains a separate opt-in gate.

A cookie-import daemon first proves its signed executor call to read the pending
offer. After releasing that lock it resolves the offer's stable authorizer and
recorded team, prepares a canonical UOA receipt, then repeats executor admission
and compares the offer's actor, team, agent and thread before consuming it.
Active-team metadata never selects the destination. A changed binding, expired
receipt or revoked private home prevents the import; cookies and current human
profiles are not copied into an authority cache.

Control hand-back is resolved in the requesting team before the lease is
released. Live viewport changes consume the prepared authority under the same
session lock as gestures; durable viewport changes recheck team authority in
their write transaction. An expired receipt is a retryable authority failure,
not permission to refresh authority while holding the lock.
