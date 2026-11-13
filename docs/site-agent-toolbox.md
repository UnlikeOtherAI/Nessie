# Site Agent Toolbox integration map

Status: current-page browser integration, 21 October 2026. One standalone script
connects a registered website to a protected Nessie conversation frame. The
Nessie Help drawer uses that same browser SDK. Signed consumer-team inference
and reviewed product procedures are available; commercial subscription
activation and trials remain unavailable. A saved installation creates no
billable subscription and does not consume a trial.

## Product boundary

The owning surface is Admin → Site agents in the selected team. It lists
installations, creates a draft with its own agent, edits its product-specific
setup notes and exact HTTPS origin, and removes the draft and agent together.
The public `/employees` page sells the product as a digital employee inside existing software; the public `/site-agents` page explains the setup and links to that surface. Both are declared in `web/src/pages/registry.ts`.
The ordinary Agents list, detail, update and delete routes do not expose or
manage installation-owned agents. Direct ordinary channel binding also refuses
a guessed installation agent ID. General worker agents receive no site tools;
only the protected current-page conversation may request the closed browser tools.

Each installation is one product, one site agent and one future UOA billable
unit. The selected team is the data boundary. The team administrator may
manage registrations. Consumers use their own authenticated team in the connected
conversation. Source-team administrators teach generic procedures there. Private
setup notes are retained for administrators and are never read by
current-page inference; a separate team specialist remains future scope.

## Reuse points found in the repository

| Concern | Existing owner | Site agent integration |
| --- | --- | --- |
| Human identity and team | UOA SSO and live entitlements | Keep the stable subject and selected team; no parallel user table or role source |
| Agent record and removal | `@nessie/team-admin` `createAgentRecord` / `deleteAgent` | Draft creation and removal use these shared paths |
| Ordinary agent reach | `@nessie/db` visibility and `@nessie/runtime` access | Exclude installation-owned rows from generic reads and writes |
| Current-page inference | Signed `InferenceService`, UOA admission and Ledger | One shared interactive service; no worker knowledge or general tool context |
| Browser execution | `@nessie/site-agent-browser` WebMCP and restricted DOM driver | One SDK for the standalone script and Nessie; document and page fences |
| Inference billing | UOA credits and Ledger | Exact consumer-team provenance; UOA selects the responsible billing account |
| Future subscription | UOA recurring add-ons | UOA must own per-resource subscription, trial, invoice and proration authority |
| Public product site | `web/` page registry | `/site-agents` in the existing public site |

The private `@nessie/site-agent-browser` package includes the standalone loader,
restricted page driver and MessageChannel bridge. The legacy WebSocket prototype
is not the standalone transport. The host script has no model client, Nessie
credential or general JavaScript evaluation. Its outcomes say observed or
dispatched, never that a business effect committed.

## Standalone script

Create an installation in Admin → Site agents with the exact HTTPS website
origin, then copy its snippet. No customer backend is needed.
Local development explicitly permits exact HTTP loopback origins; hosted and
self-hosted registrations remain HTTPS-only.

```html
<script src="https://api.nessie.works/api/site-agent/script.js"
        data-installation="INSTALLATION_PUBLIC_ID" defer></script>
```

The public id identifies a product registration; it grants no identity, team
access or inference authority. The loader fetches
`/api/site-agent/installations/:publicId/bootstrap?origin=...` from its own API
origin, without credentials. Both the registered origin and the browser's Origin
must match exactly. CORS permits that one origin and never credentials. The
answer contains only the registration's public id, host origin and canonical
Nessie frame origin/path.

The protected frame is `/site-agent/embed/:publicId` on Nessie's admin origin.
Nginx asks `/api/site-agent/frame-policy/:publicId` on every document load and
sets `frame-ancestors` to the current registered website origin. Ordinary admin
pages retain `frame-ancestors 'none'` and `X-Frame-Options: DENY`. The frame uses
the shared authenticated host handoff to inherit its selected team, without
a second team picker. Hosts without compatible session integration use explicit
UOA sign-in outside the frame when needed. The expiring, one-use, origin-bound
contract is in [the SDK guide](testing/site-agent-embed-sdk.md#inheriting-the-hosts-selected-team). Access and refresh credentials stay on Nessie’s origin. Only the encrypted,
one-use context envelope crosses the verified host/frame window handoff;
it never enters the page-tool MessageChannel.

The frame reads its signed `/api/site-agent/embed/:publicId/config`, then accepts
a bridge only from its actual parent window at that registration's exact origin.
Each channel binds registration, document instance, page epoch and correlated
requests. Navigation retires observed refs. Its `{page,chat,procedures}` routes
carry the verified parent origin in `X-Nessie-Site-Origin` and compare it with
the current registration on every call; changing the origin also retires an
already loaded frame's authority. Those routes reuse the first-party authority,
model and reviewed publication paths. The
external snapshot uses the fixed generic route template `/`, never a private
pathname, query string or record URL. Product procedures rely on reviewed visible
page evidence. A site's own CSP must permit the script and Nessie frame origin;
the integration cannot bypass the site's policy.

The in-page chat tool registry also exposes `page_screenshot`; it is deliberately
not registered as a native WebMCP tool. Native tool callbacks cannot deliver the
ephemeral preview while keeping its image bytes out of model/tool results. The
chat tool renders a
bounded JPEG of the current viewport from the active page root, removes the
assistant and its scrim from the captured clone, and excludes hidden, private
and credential controls. Ordinary visible form values remain in the image, while
password, one-time-code, payment-card, username and passkey controls are omitted.
Visible contenteditable work is included in the browser-local preview, with
explicitly private editors still omitted; neither editor text nor pixels enter
inference context.
Static painted SVG decorations remain visible as pixels when marked
`aria-hidden`; other aria-hidden content is excluded.
Origin-clean canvas pixels are copied from their existing rendered bitmap;
tainted canvases fail closed. Video, object and iframe content is refused
because this browser-only capture cannot faithfully render it. The image bytes
cross only the ephemeral browser bridge and appear as a preview in the chat.
Inference, observation digests and reviewed-procedure context receive only the
format and dimensions, with an explicit marker that the assistant cannot inspect
the pixels. The preview is cleared on a new request, navigation, cancellation or
team retirement; it is never saved in a procedure or durable memory. Unsupported
pseudo-content or cross-origin visual resources fail closed rather than producing
a misleading partial image.
Visible hosts with an open shadow root also fail closed because the renderer
cannot reproduce that subtree. Closed shadow roots are not discoverable from
page JavaScript, so their rendered pixels may be absent from an otherwise
successful image. Incomplete images must load and decode within a bounded wait;
cancellation aborts that wait and restores the chat drawer.

## Nessie's first-party current-page pilot

Every screen header owns one trailing Help/chat action, with the existing More
menu handling narrow bars. Page rails contribute their guidance and opening
callback; page bodies never add a second Help button. The shared right-hand
rail shows the Help/Chat switch only when written guidance exists, otherwise
it opens Chat alone. Its
protected conversation uses left/right speech bubbles and a growing composer.
Enter sends; Shift+Enter inserts a line break. New messages follow the latest
reply unless the person is reading older messages, when **Latest messages**
returns to the end. The same component renders the external product's frame.
The compact Help/Chat choice and the drawer's open state survive a page reload.
Within the same admitted team, an open Chat stays open through navigation with
its visible messages. On a phone it moves aside for a page action and returns
when the action finishes. A team change retires the frame and conversation.
The authenticated standalone document window keeps that same doorway and
current-page support while remaining outside the full admin shell and sidebar.

The deployment chooses one existing installation through
`NESSIE_SITE_AGENT_PILOT_INSTALLATION_ID`. This configured helper accepts the
canonical admin origin (`NESSIE_ADMIN_ORIGIN`, otherwise `NESSIE_ADMIN_PUBLIC_URL`
or `ADMIN_ORIGIN`; local mode may use its resolved worktree origin) and tenant
origins admitted by `NESSIE_TEAM_HOST_BASE_DOMAIN`. Its stored `frontendOrigin`
does not need rewriting when the deployment moves. The stored registration
continues to fence the installation's authority and observations. Request input
cannot select another helper or add an origin to the deployment policy.
External installations still require their exact persisted website origin.
Production Compose already forwards its host-only `.env` through the API's
`env_file`; setting that variable there and restarting the API enables the
pilot after migrations. Leaving it unset disables inference; the shared drawer
remains reachable and shows connection status with Retry.

The installation's team owns its actual agent and published generic procedures.
Its private instructions, agent knowledge, memories, conversations and connected
tools are never read by this surface. The source installation can remain a draft:
the browser integration does not activate a commercial subscription or trial.

Each consumer uses their ordinary Nessie session. The selected local team must
bind exactly to the captured UOA organisation and team, including the team's own
organisation binding. A fresh UOA role/team read, active local session and signed
`ai.invoke` delegation admit each turn; sharing an SSO issuer alone grants
neither membership nor financial authority. Chat, Jev and anonymization carry
that consumer's exact organisation/team/person provenance through the existing
Ledger client. UOA remains the only payer, credit and tariff authority. A missing
signer, direct provider, unbound team, revoked session or unavailable authority
fails closed. No payer id, local billing balance or copied identity store exists.
An ordinary team member keeps their own caller identity; UOA resolves the team's
responsible billing account under its current billing responsibility rules.
The installation owner's account is never substituted for the consumer team.
Initial Jev review, any anonymization and the final Jev review are separate paid
inference calls, including when the procedure is ultimately refused.

`GET /api/site-agent/pilot` returns availability and teaching permission.
`POST /api/site-agent/page` retires the previous page observation on navigation.
`POST /api/site-agent/chat` accepts one bounded current-page snapshot, current-page
conversation and tool result; it returns one JSON answer and at most one closed
page action. The server validates registered route templates and allowed action
arguments. The browser executes only currently registered WebMCP tools with the
matching page epoch. There is no general server API, document, search, JavaScript
or worker tool catalogue. Sixty turns/reviews per session and installation share
a ten-minute server quota. Successful dispatch is never reported as proof that
a business change committed.

The model selects exactly one native function: a listed page gesture, an invocation-local
`native_N` capability selector, or `finish_turn`. Capability input schemas are sent once
as function parameters. The server binds native selectors to the submitted current
capability reference and fingerprint; the model never supplies that metadata. Unknown,
multiple, truncated, mixed-text or malformed decisions fail before a browser claim.
`finish_turn` accepts only a reply, completion/input state and an optional teacher
procedure. It cannot smuggle an action. The normal inference transport, fresh UOA
signing and durable usage sink apply; the output limit stays 2,000 tokens. There is
no JSON repair or second inference retry after an invalid decision.

The model receives conversation messages with their actual human/assistant roles,
plus an explicit latest human goal and the current page/tool outcome. Earlier
human messages from a task awaiting input can resolve a follow-up or supply a
requested detail; a completed or stopped task does not become context for a new
request. Assistant plans do not authorize work. Actionless model answers state
whether they need another human detail or complete the task. That state controls
conversation context only; it is not evidence of a saved business change. The
assistant follows the Unslop writing rules: lead with the answer or next useful
action, match the person's language and detail, ask a direct question only for a
missing detail or real choice, and omit filler and unsupported success claims.
Intermediate tool actions normally have no conversational reply. `page_fill` accepts one
observed field at a time. Native fields receive one input event, retain focus,
and get a local value check; registered editors use their existing edit callback.
The model inspects again between fields. If a blur handler should commit the
draft, the model reinspects and calls `page_blur` only when the currently focused
field or registered editor advertises that operation. Blur never moves focus to
another control. A fill-only request can finish after a dispatched fill without
another action. Neither fill nor blur proves persistence, and failed or unknown
outcomes do not prove completion.
When an entitled teacher requests reusable current-page guidance, `finish_turn`
places generic steps in `procedureCandidate` and conversational explanation in
`reply`. Browser actions are separate function decisions. Proposals do not
publish themselves; **Save procedure** remains the explicit reviewed write.

Each session may hold sixteen active document instances; expired own-session
page leases are pruned before admitting another. Tabs have independent page
fences while retaining that shared paid-work quota.

Only the installation team's currently entitled UOA organisation owner/admin
can publish teaching from Chat. A model may propose a generic procedure; the
person deliberately saves it. `POST /api/site-agent/procedures` requires the
original snapshot and observation id. The server verifies its digest, exact
person/team/session/token epoch and expiry, checks the operational budget, then
asks Jev to review the complete candidate and bounded ephemeral page evidence.
The explicit publication target contains only the procedure text and route
template. Full private page evidence and lease metadata are grounding context:
they reveal copied facts or private custom labels in the target, but are not
themselves being proposed for sharing. The reviewer and anonymizer receive this
same separation without omitting evidence.
Private or uncertain output needs a separate anonymization call and a fresh Jev
review. Refusal, outage or ambiguity saves nothing. Session/role and page fences
are checked again before an atomic publication and content-free audit event.

Only approved generic text, its approved static route template and a capability
fingerprint reach
`SiteAgentProcedure`. That explicit publication makes the procedure readable by
other consumers of this configured product; it grants no access to its owner's
team data. The page fence stores a digest, route template, tool names, opaque
scope references and quota only. No raw page, candidate, tool result or transcript
is persisted by the pilot. On navigation, the browser drops page-derived
assistant prose from inference context and refuses responses and save attempts
from an earlier epoch. Human messages remain for follow-up details in the same
admitted team; old tool results and control references do not. An active request
keeps the human conversation and at most 24 structural action receipts: generic
route templates, tool name and outcome only. It never supplies previous-page
assistant prose, page-derived field values, results or control references to
the next page. One request runs for at most 24 model rounds; session quotas
still apply. Navigation uses observed controls and the existing Back resolver.
On a narrow screen, page actions temporarily hide the Chat sheet so fields and
controls remain usable. The sheet returns when the assistant's turn finishes;
filling a field keeps focus until a later explicit blur or user action.
For `page_back`, the resolver omits the assistant's own rail owner while retaining
the current page's dialog and nested-stage owners. This lets the assistant leave
an editor or close a business dialog without dismissing its own conversation.

Live verification additionally requires the existing Ledger base URL/app bearer,
UOA config signing key id/private key, UOA client secret/domain/config URL and
an active linked human session in the source team. Jev uses Ledger's existing
`vercel/evaluate` route. The focused synthetic gate proves contract and database
behavior; it is not evidence of a real UOA charge or Jev classification.

## Current WebMCP index and reviewed guidance

Coding-session page tools reuse this registry and the existing native-session
view/action transport. Their [coverage and qualification record](testing/session-webmcp.md)
distinguishes authored native operations from the still-unbound T3 catalog,
history, secret-reference and resource operations; no full session parity is claimed.

Every inspection rebuilds a bounded current-page capability index. It combines
the SDK's closed page tools, root-scoped UI owner registrations, and same-document
native WebMCP definitions when the browser implements discovery. The first-party
UI registrations work without an experimental browser API and are also exposed
through native WebMCP when available. A host that loads only the drop-in script
registers its own through `window.NessieSiteAgent.registerCapabilities`
([embed SDK](testing/site-agent-embed-sdk.md)). Native child-frame and other-origin tools are
excluded. The SDK never installs a fake browser `modelContext` or evaluates
JavaScript from a tool schema. Native calls use `page_tool_execute` with a live
observed capability reference and its exact SHA-256 fingerprint, and validate
arguments against the indexed schema before dispatch.
Execution deadlines and cancellation release the host queue even when a page
callback ignores its signal. The result remains unknown after dispatch; a
timeout cannot prove that the callback stopped or that a change was saved.

Registration, removal, schema changes and page retirement invalidate references.
Native execution also reconciles the registry immediately before dispatch, so
a missed change event cannot authorize an old definition. The index contains
at most 64 definitions and 32,000 bytes of metadata; unavailable or truncated
discovery is explicit and cannot publish supposedly complete guidance.
Metadata and results stay ephemeral. Only the fingerprint accompanies an
observation or approved procedure in the database; tool definitions, record
labels and page text do not become an unreviewed shared store.

Shared rich-text editors opt into `page_fill` through their existing edit
callbacks. Current draft values and editor descendants remain absent from page
snapshots. `page_blur` is advertised only for a visible supported field/editor
that owns focus; private, credential, file and unrelated controls never advertise
it. Workflow graph gestures, dashboard layout changes, Kanban movement
and workbook canvas operations have scoped capability owners; they reuse the
same graph validation, layout commit, board drop and workbook journal paths as
the rendered UI. A tool cannot widen a read-only view or operate an underlying
page while a business dialog covers it. These functions are read from the
current page and never become a general server API catalogue.
The open document also registers original-file read, staging and version-save
operations for every uploaded format, and wireframe previews register their
structured file operations. These use the existing upload and package owners;
their external MCP counterparts and bounds follow
[document agent editing](standards/document-agent-editing.md).
The same owner registration covers newsletter blocks, the sanitized mail reader,
crop previews, mailbox ordering and resize separators. Declared context gestures
reveal existing message actions and reaction details. The DOM inventory includes
current checked/selected/pressed/expanded states and owner-declared double/context
activation and selection modifiers. Those states and record values do not enter
the capability fingerprint.

Reviewed publication binds the exact current model messages and last tool result
to the observation digest alongside its page. Jev and anonymization receive that
complete private grounding; only the digest, capability version and approved
generic procedure reach durable storage. This includes evidence produced by
semantic readers rather than DOM text. Navigation discards prior-page context.

Guidance is retrieved only for the exact route and complete current capability
fingerprint. A changed definition excludes the previous version immediately;
relearning requires a fresh observation, proposal and explicit reviewed save.
Existing procedures without a version are preserved for provenance and excluded
from inference. Jev's 0.99 safe-probability threshold and separate rewrite plus
fresh review remain unchanged. See [capability verification](testing/site-agent-capabilities.md)
for the supported surfaces, local journeys and verification limits.

## Billing contract needed before commercial subscription activation

The current UOA recurring-add-on V1 contract identifies an offer and a
subscription; it cannot identify an individual site installation or enforce a
site trial. UOA needs an authoritative resource identity and team/site trial
ledger that survives cancellation and deletion, a one-use activation flow,
resource-specific cancellation and entitlement, and a quote for the prorated
first paid interval to the existing team invoice date. The proposed trial would
cover the agent fee only; current inference already uses normal signed team
billing. No trial is active. See the detailed
[pricing plan](plans/2026-10-17-site-agent-toolbox-pricing.md).

The site key cannot be a disposable installation or agent UUID. It must come
from an ownership-verified canonical site identity and account for alias
origins. Creating a draft does not reserve a new trial. At activation UOA must
atomically decide eligibility and record consumption; deleting and recreating
the draft must return the already-used answer. A future subscription-gated launch
must check the live UOA resource entitlement at dispatch, never a local `active`
flag. The current browser integration uses the existing signed `ai.invoke`
admission and does not claim that commercial resource entitlement.

## Separate capabilities not delivered by the current-page integration

- Unattended or customer-backend work and a durable remote WebSocket gateway.
- General partner API discovery and persistent browser business-effect journals.
- Conformance claims across third-party frameworks and measured load results.
- Versioned instruction refinement and a separate team specialist.
- UOA resource/trial/invoice producer contract and live Stripe catalog
  authority. The current Stripe catalog rows are inactive and test-mode.

## Verification and its limits

The manual [live driver](testing/site-agent-live.md) accepts a normal one-off
login grant over a one-use loopback form, then drives the actual installation,
current-page action and explicit teaching save. It records finite receipts and
masked screenshots outside the worktree; live billing and sanitized-row readback
remain the operator's separate checks.

`test:site-agents` through Turbo covers real PostgreSQL publication transactions,
source ownership, consumer-team provenance, session/role revocation, independent
document fences, page-digest integrity, quotas and public bootstrap CORS. UOA,
Ledger, Jev and anonymizer answers in those tests are synthetic. The companion
fresh-role test exercises the existing signed UOA HTTP owner and its in-flight
cache boundary. These tests establish contracts and failure behavior, not a real
charge or a real privacy-model judgment.

`node scripts/check-site-agent-frame-policy.mjs` runs the real admin Nginx config
against a synthetic registration API. On 20 October 2026 it passed actual HTTP
checks for approved, refused, missing-header and changed origins, and ordinary
admin DENY behavior. It does not sign a person in or run a customer workflow.

Headless app/browser evaluations establish rendered interaction and bridge
behavior at their tested boundaries. Record live UOA/Ledger usage and a real Jev
classification separately before describing a controlled installation as fully
verified. Framework-wide conformance and load measurements require their own
evidence.

The isolated Admin draft fixture at `admin/e2e/site-agents/` covers empty,
returning, create, detail, denied and no-team presentations at desktop and
phone widths. Its API is stubbed and it does not prove a live billing or
customer-site connection. Run `node admin/e2e/site-agents/capture.mjs` with
`SITE_AGENTS_SCREENSHOTS` pointing outside the worktree and the worktree's
resolved dev ports available.
The focused `test:site-agents` Turbo gate also retains real database draft
ownership, team scope, retries, synchronized setup and removal, plus ordinary
channel-binding refusal. Export `DATABASE_URL` for a dedicated migrated test
database so database cases do not skip.
The public page render check is `node web/e2e/site-agents/capture.mjs`, with
`SITE_AGENTS_WEB_SCREENSHOTS` outside the worktree and the web dev server
running at `SITE_AGENTS_WEB_URL` (default `http://127.0.0.1:5173/site-agents`).

On 17 October 2026, the isolated Maxis test database applied all 627 migrations,
and the focused `test:site-agents` Turbo gate passed its real database lifecycle
case and channel-binding refusal. Headless Chrome captured and visually checked
the public page at 1280 px and 390 px with explicit trial-inference copy. The
Admin screenshots and create/edit/delete fixture were also checked at those
widths earlier in this worktree. These are fixture results, not a live customer
installation or UOA billing proof.

Do not represent the commercial subscription/trial as activated or claim
unattended execution. Current-page inference consumes the selected consumer
team's credits through its existing signed UOA/Ledger authority.

### Board card operations

`kanban_inspect` returns temporary visible card and column references. `kanban_open`
opens a card through the normal details owner; inspect the dialog again to use its
fields, assignment, comments, checklist and attachments. `kanban_scroll` scrolls
one inspected visible column; its `canScrollUp`/`canScrollDown` flags guide further
inspection. Use the board's ordinary paging controls for other columns. Read-only
boards expose opening and scrolling but never advertise moves.

The first-party host and drop-in loader publish the same document-owned
`window.NessieSiteAgent.mcp` bridge. `describe()` and `call()` use the current
page dispatcher, including scope, privacy, stale-reference and disposal checks.
This bridge works without a browser-native `document.modelContext`; it does not
install a substitute browser API. Native WebMCP and hosted-page MCP share the
same dispatcher and current capability index.

A truncated generic page observation does not disable a complete registered
application capability with its own visible scope and bounded inspection.
Unscoped native tools still need a complete page observation, and incomplete
capability registries remain unavailable for execution. The snapshot continues
to report truncation; local execution preserves its original fingerprint.
