# Drop-in site-agent SDK

The host's `<html lang>` is the interface-locale hint. The authenticated page
bridge sends bounded `language` metadata on connection and when that attribute
changes; malformed language tags are omitted as an empty hint. This message
does not retire the page epoch or reload the frame. The frame exposes
`getLanguage` and `subscribeLanguage` for presentation, and chat requests carry
an optional bounded BCP 47 `locale` as a reply default. A person's own language
or language request takes precedence, including languages outside the UI catalog.

The host includes one built script. No bundler or provider key is required. The basic unauthenticated-host setup is:

```html
<script async src="https://api.nessie.works/api/site-agent/script.js"
        data-installation="PUBLIC-INSTALLATION-UUID"></script>
```

The installation must already allow the host's exact origin. The script asks
its own API origin for public installation configuration without credentials.
A refused installation creates no iframe or working page connection. A
successful configuration creates the launcher and a protected Nessie iframe.
A compatible authenticated host hands off its already selected team; otherwise
the member explicitly signs in on Nessie’s origin. The host never receives
a bearer, refresh credential, profile or billing identity. Existing team billing and teaching
authority remain on the server.

Hosts with a Content Security Policy must permit the configured script,
public bootstrap connection and Nessie frame origins. The SDK cannot bypass
the host's policy. Production origins require HTTPS; loopback HTTP is accepted
only when the host itself runs on loopback for local verification.
An async tag may live in the document head: it captures its attributes
immediately and waits for the host body before mounting.
The distributable uses ASCII escapes for localized text, so its controls also
render correctly when the host document uses a legacy character encoding.

## Existing drawer

To mount into existing markup without the default launcher, supply an element
ID rather than a selector:

```html
<div id="nessie-chat" style="height: 100%"></div>
<script async src="https://api.nessie.works/api/site-agent/script.js"
        data-installation="PUBLIC-INSTALLATION-UUID"
        data-mount="nessie-chat" data-launcher="false"></script>
```

Nessie's own Help drawer imports `loadSiteAgentHost` from this same package.
It supplies its existing route classifier, current-page roots, Help/Chat
switch and Back action. The SDK owns the sole page-tool registry. A host
created with `open: false` keeps its iframe at `about:blank`, mounted drawer
included, until the first `open()`: only then does the protected document load
and ask for the host session handoff. Nessie opens it when its Chat tab first
becomes visible, so a page load where nobody opens Chat costs neither. Hiding
the drawer's Chat tab keeps the mounted frame alive. `close()` hides the widget,
cancels pending page actions and suspends further commands while preserving
the protected document, sign-in and in-memory conversation. `open()` resumes
that same frame. `dispose()` destroys the frame and channel and removes the
host shell, native tool registrations, history wrappers and observers.
The programmatic host options also accept a local `pageAddress` callback for a
navigation-owned content identity. Nessie excludes only its Help/Chat `assistant`
query key, preserving origin, path, hash and every content query parameter. The
callback reads the immediate browser location during history changes. It never
crosses the channel or becomes a persisted page identifier. Generic script-tag
hosts keep the default complete-URL boundary; no query key is implicitly exempt.
The protected frame calls `transport.dismiss()` for its Escape handler. This
fixed message closes the default widget and restores its launcher focus, or
notifies Nessie's existing rail owner through `onState('closed')`. It cannot
navigate the host; hidden, retired or stale-page dismissal requests have no effect.

The public handle is `window.NessieSiteAgent`, with `open`, `close`, `dispose`,
`notifyRoute`, `registerCapabilities`, the iframe element and a `ready` promise. Ready becomes true
only after the protected frame has accepted the page channel. Showing a
launcher or loading an iframe does not report a successful connection.

`registerCapabilities(rootElement, definitions)` is the drop-in script's door to
the explicit capability registry: a host that cannot import the SDK offers its
own functions with the same definition shape, root scoping, schema validation
and leases as `registerSiteAgentCapabilities`. It returns the unregister function;
`dispose()` unregisters everything the handle registered, and a disposed handle
registers nothing. It installs no `document.modelContext`, so browsers without
native WebMCP get host functions without a fake native API. The embed browser
check covers discovery, execution, schema refusal and unregistration on a page
without `modelContext`.

## Page boundary

The host can inspect only the active document and its foremost visible
business overlay, including native dialogs and popovers. Hidden, inert, private, credential and contenteditable
regions are excluded. Control names use the same filtered text traversal as
labels; wrapping a select in a label cannot leak its hidden/private options.
The SDK never reads the protected iframe's DOM, cookies or storage.
Native WebMCP executions combine the browser's per-execution cancellation
signal with the registration owner's lifetime. Cancelling one invocation
leaves sibling work registered; disposal cancels all remaining work, including
captured callbacks. This follows Chrome's [imperative execution contract](https://developer.chrome.com/docs/ai/webmcp/imperative-api#handle-tool-cancellation).

`page_screenshot` is available to the current-page chat and protected in-page
tool bridge, but is omitted from native WebMCP registrations. Native tool
callbacks cannot show the ephemeral preview without exposing its image bytes
through the tool result. It
produces a bounded DOM-rendered JPEG of the active visible root, excluding
private controls and the assistant overlay. Ordinary visible form values remain
visible in the screenshot; ordinary visible editor content is also kept in the
browser-local preview. Password, one-time-code, payment-card, username, passkey
and explicitly private editor content are excluded. Static decorative SVG marks remain visible as
painted pixels when marked `aria-hidden`; other aria-hidden content stays
excluded. The browser refuses unsupported pseudo-content
and cross-origin visual resources instead of silently omitting them. The browser bridge carries the
ephemeral image to the chat preview; the server receives capture dimensions
only, so the assistant must not claim to have visually inspected it. The
capture copies origin-clean canvas pixels without redrawing them and refuses
tainted canvases, video, object or iframe elements. It fails closed if the
browser cannot render or encode the result. The embed journey
checks pixels beneath the overlapping drawer, ordinary form-value retention,
private-field omission, bounds, cancellation and unsupported content at 1280
and 390 px. It saves the exact returned JPEGs as `captured-page-1280.jpg` and
`captured-page-390.jpg` in the configured external evidence directory.
Visible open shadow roots fail closed rather than being omitted; closed roots
are inaccessible to page JavaScript and their pixels may be absent. A stalled
image load or decode is bounded and abortable, and cancellation restores the
drawer before returning.

Concrete URLs never cross the bridge. Generic installations use the fixed
route identity `/`; first-party integrations may supply declared route
templates. Every content URL or active-overlay change replaces the opaque page
epoch and invalidates previous references and pending commands. Each browser
document has a separate opaque instance identifier. Results say observed or
dispatched, never that a business write succeeded.

The prototype's unconnected WebSocket ticket runtime has been removed. The
working SDK uses a MessageChannel and the shared restricted page driver.

## MessageChannel

The protected frame validates its signed installation configuration before
calling `connectSiteAgentFrame`. Its initial ready message and the host's
transferred port require exact origin, `event.source` and installation
matching. Neither accepts `*`, opaque origins or authentication material.

Every port message has the fixed `nessie.embed.v1` protocol, channel and
document identifiers, current page epoch and a monotonically increasing
sequence. Unknown keys, malformed frames, unknown protocols, oversized frames
and replayed sequences are rejected. Commands use only the seven existing
page tools and their closed argument grammar. There is no JavaScript, CSS
selector, arbitrary URL, server API or credential operation. Only bounded
current-page evidence and operation outcomes travel to the frame.

Closing aborts queued work and notifies the protected frame to stop its loop;
the transport refuses commands while hidden. Disposal closes the port.
Cancellation never waits behind a queued mutation. Late results cannot
authorize actions on a different epoch or become a successful business receipt.

The grammar unit tests run in the package's ordinary Turbo test gate. The
local headless two-origin fixture additionally exercises the built script,
real iframe and transferred MessagePort; it is never a CI UI test. Bridge
fixtures use synthetic authentication sentinels, not live sessions, and do
not stand in for the server's live UOA/billing evaluation.

After the package's normal build, run
`pnpm --filter @nessie/site-agent-browser test:e2e:embed` with `CHROMIUM_PATH`
and `SITE_AGENT_EMBED_EVIDENCE_DIR` set; the evidence directory must be outside
the worktree. It uses two temporary loopback HTTP origins and writes desktop
and phone screenshots. It tests the actual one-tag IIFE, waiting for frame
sign-in, wrong-source/origin handshakes, hidden/private controls and labels,
offscreen actions, covered click/select refusal, URL redaction, stale epochs,
wrong protocols, replayed actions, hidden-frame refusal, close/reopen continuity, rejected installation and
complete disposal. No fixture sends its protected authentication sentinel
through either window messages or the port.
It also verifies a head tag before a delayed body, keyboard entry through the
closed-shadow focus owner, native dialog/popover page isolation, and the
continued protected session and conversation after Escape dismissal and
keyboard reopening. Hidden/retired transport dismissal and stale-epoch
dismissal are refused without affecting the current widget.

## Inheriting the host's selected team

A signed-in client site supplies `data-session-endpoint="/integrations/nessie/session"`
on the same script tag. That same-origin backend POST returns `{token}`: the
opaque, 60-second Nessie site-session envelope. The endpoint must authenticate
its own current human and selected team; it must not accept a visitor-provided
team ID as authority. It obtains the envelope through the authenticated Nessie
`POST /api/auth/debug-login/issue` with `siteAgent: {installationId, hostOrigin}`
and the matching human refresh-cookie slot. A site without that compatible
UOA/Nessie relying-party integration cannot silently inherit an identity or team.
It may retain the explicit service-origin sign-in flow instead.

Programmatic hosts supply `sessionHandoff: () => Promise<string>` to the same
`loadSiteAgentHost` SDK. Nessie's own drawer uses this callback and its live
session's cookie slot, rather than whichever slot another tab last stored.
The protected frame reads the public registration before requesting a handoff.
The SDK accepts requests only from its exact frame window and configured origin;
the frame accepts the response only from its actual parent at the registered
origin and the current attempt nonce. The host receives only an encrypted,
purpose-specific grant, never a bearer, refresh credential or profile. No grant
is placed in a URL. The API verifies registration and envelope expiry, redeems
the UOA one-use code, then checks its exact subject, organisation and team before
creating a frame session. UOA rechecks live membership, epoch and source-family
revocation. The encrypted envelope retains the issuing family's verified config
URL, including organisation scope; redemption and renewal never substitute the
default config for that scope. UOA also
prevents replay. The resulting bearer and rotating opaque refresh handle stay in frame memory;
no refresh cookie or account-menu slot is created, so they cannot overwrite
another tab’s selected team. A reload
requests a fresh handoff. Host team retirement disposes the frame and cancels
pending commands before a replacement can be admitted.

Chat has no team picker or routine billing notice. A failed host handoff stays
on a reconnect control; it never falls back to an independently selected team.
A host without a handoff may explicitly sign in on Nessie's origin. Bridge and
sign-in errors have separate copy and recovery; neither asks a normally signed-in
person to retry in a new window.

Only `402 CREDITS_EXHAUSTED`, originating from Ledger's authoritative refusal,
opens credit recovery above the composer. The shared billing notice reads UOA's
billing capability: managers can use the existing credit-offer dialog, members
receive the existing funding-request action. Checkout opens outside the iframe
while the original conversation and selected team remain available. An upstream
billing-capability 502 is an unavailable billing service, never evidence that
the balance is empty. Other model/provider failures remain separate recoverable
chat errors. Failed messages are restored to the composer for explicit resend.

The host's `allowNavigation` callback can narrow same-origin link destinations;
foreign-origin links are refused. An explicit host `back` callback is required
for Back; the generic widget never calls unbounded browser history. SPA changes
retire page references and continue the current goal with fresh observations.
Full document navigation starts a fresh widget and conversation; cross-document
resume is not implemented. Registered site callbacks remain trusted application
code and must enforce their own navigation and authorization policy.

Frame renewal uses the existing UOA refresh coordinator through
`POST /api/auth/site-agent/refresh`, with a rotating opaque handle kept only
in frame memory. The independent local family expires after at most 30 minutes
without renewal. Handoff replacement and document disposal call the exact-family
`/api/auth/site-agent/end`; this retires its local session and upstream UOA family,
without touching the host family. No frame refresh cookie or account-menu slot
is created. If document disposal cannot reach the server, the bounded local
expiry still prevents an abandoned usable session from remaining indefinitely.
Normal renewal retains the same admitted content and conversation. Only a real
page or entitlement change retires model history; retrying a failed page sync
preserves follow-up context. Relative link checks resolve against `document.baseURI`
and are repeated after focus handlers, immediately before dispatch.

## Named agents and formatted chat

Site Agents → Edit → **Available in Nessie** opts the installation's existing
agent into normal team agent access, conversations, tools and schedules. **Open
agent** links to that agent's ordinary settings. Disabling the option restores
website-only visibility. Existing installations default to disabled. There is
one agent id for both surfaces; normal binding, ownership and selected-team rules
still apply. The website receives only its configured name, never its private
Nessie instructions, conversations, documents or memories. Editing public setup
notes after opt-in cannot overwrite private agent instructions.

An offline agent can instead use the host's direct business MCP endpoint with
its browser permission disabled. KiloMayo's `/v1/agents/mcp` and the WebMCP
business catalog use the same backend tool server, so inventory reads,
statistics and the proposal workflow require no local or hosted browser. Keep
that connection separate from the optional hosted page-control adapter in
Nessie's inbound MCP server: it is not a prerequisite for direct business tools.

Website chat uses the shared Markdown renderer for headings, emphasis, lists,
tables, links and fenced code. Embedded chat does not load remote or private
attachment images and renders diagram fences as code rather than interactive
team-editing controls. Rich resource cards remain separate from Markdown.

`page-mcp.test.ts` and `mcp-site-pages.test.ts` cover catalog parity, scope refusal,
fixed origin-bound dispatch and browser-authority changes while waiting for the
control lock. `site-agent-installations-db.test.ts` and the runtime's
`site-agent-visibility-db.test.ts` prove opt-in, unchanged agent id, ordinary access,
and wrong-team refusal against PostgreSQL. The admin Markdown render tests cover
GFM plus inert HTML, images and diagram fences. Run these through the repository's
Turbo dependency/test gate with a dedicated migrated database; hosted-provider and
signed-in website journeys remain separate evidence.

The focused chat gate is `test:ui:your-guy` on `@nessie/admin` through Turbo.
For matching desktop/phone before-and-after render evidence, set
`YOUR_GUY_EVIDENCE_DIR` outside the worktree and run the admin's
`test:e2e:your-guy` command (`--before` on the actual base with the identical
fixture). It covers Markdown, inert images and HTML, wide output, expanded
tables, setup opt-in and its agent doorway, plus the optional website MCP scope.

## Attended website learning

Hosts can use the local `learning({ classify, signal })` facade for guarded
inspection and primary navigation, and pass cancellation to `mcp.call`. The
[learning contract](site-agent-learning.md) defines target ownership, dispatch
fences and coverage limits. This grants no remote browser permission.
