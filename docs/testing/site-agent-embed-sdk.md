# Drop-in site-agent SDK

The host includes one built script. No bundler, host authentication callback,
provider key or backend endpoint is required in that product:

```html
<script async src="https://api.nessie.works/api/site-agent/script.js"
        data-installation="PUBLIC-INSTALLATION-UUID"></script>
```

The installation must already allow the host's exact origin. The script asks
its own API origin for public installation configuration without credentials.
A refused installation creates no iframe or working page connection. A
successful configuration creates the launcher and a protected Nessie iframe.
The member signs in and selects their own authorized team inside that frame;
the host never receives a token, authentication code, session identifier,
model credential or billing identity. Existing team billing and teaching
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
switch and Back action. The SDK owns the sole page-tool registry. Hiding the
drawer's Chat tab keeps the mounted frame alive. `close()` hides the widget,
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
`notifyRoute`, the iframe element and a `ready` promise. Ready becomes true
only after the protected frame has accepted the page channel. Showing a
launcher or loading an iframe does not report a successful connection.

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
