# Site agent first-party pilot

The manual `test:e2e:site-agent-message-actions` journey renders actual
`ChannelMessageRow`, `CommentThread` and `ReactionPills` owners at 1280/390 px.
It uses SDK observations and explicit context gestures to reveal their existing
controls, then ordinary SDK clicks/fill to reach actions and the comment edit
composer. Inspection/context must leave reactions unchanged. Keyboard/touch
parity, private markers, covered-page refs and revoked write permission are
included. Screenshots and bounded failure diagnostics use the same external
evidence directory; the combined frame journey includes this case. It is
manual-only and never runs in CI.

The manual `test:e2e:site-agent-newsletter` command verifies the actual Puck
editor, renderer-published block visibility, privacy markers, safe markup,
selection/order, readonly and revision autosave conflicts at desktop and phone
widths. It uses the same source-fixture compiler and outside-checkout evidence
directory as the frame/workbook journeys; ordinary bundles and CI omit it.

The doorway is labelled **Assistant** (**Pomocník** in Czech); the assistant-only
panel is titled **Page assistant** (**Pomocník stránky**). Written Help remains
separate from the Assistant tab. The existing `assistant` URL parameter and mode
values do not change with these presentation labels.
The docked panel uses the shared column-edge resize control, including its hover,
touch reveal and keyboard paths, and remembers the chosen width. Phone drawers
keep their viewport sizing. The composer and teaching rules span the panel;
their content has a single compact gutter. An empty first-party conversation
starts with the helper's greeting bubble. Admission and protected-frame bootstrap
share a centred, indeterminate connection indicator on the chat background.
The greeting is “Is there anything I can help you with?”, translated into all
seven interface locales. The protected frame owns an isolated translation
instance so the frame account's saved preference cannot override the app's
selected locale. The SDK sends bounded language metadata at connection and
observes the host document's language changes without retiring the page epoch,
reloading the frame or losing drafts. Chat turns carry that locale as a default;
the model follows any language the person uses or requests, including languages
outside the interface translation list. No content-based language detection runs
in deterministic code.
Connection errors use the same Assistant name and leave the retry instruction
to the existing button. The frame fixture explicitly controls the Documents
activity WebSocket alongside its synthetic HTTP services; it never depends on
a live local API or disables browser network protections.

Pilot and protected-frame admission pass the app-owned assurance resolver to the
live UOA membership check. A stored assurance reference cannot be resolved without
that instance's custody service; omitting it made current sign-ins return 503
before a frame could connect. Missing or revoked proof still refuses admission.

Admission success is separate from the frame's session handoff. The handoff
preserves the issuing family's exact UOA config URL inside its encrypted
envelope; dropping its organisation parameter caused successful issuance to be
followed by HTTP 401 on redemption. The debug-login focused gate covers scoped
and default configurations, exact relay through the frame route and rejection
of foreign configuration before transport. Production diagnosis must distinguish
pilot admission, handoff issuance, redemption and frame configuration; a green
pilot response or a browser fixture with mocked redemption does not establish
a working signed-in production frame.

The shared screen header owns one trailing assistant doorway, including Inbox
and connected mail on desktop. It moves into the existing More menu when
space is tight. Pages with written guidance use the shared Help/Chat `TabBar`;
switching retains the conversation. Pages without guidance offer Chat directly,
with no Help option, empty-help notice or segmented control. Every admitted page
keeps this doorway, including while `/api/site-agent/pilot` is loading or has
failed. Chat shows the connection status and Retry in the same drawer. Only a
successful pilot admission starts the protected frame; Retry repeats admission.
Closing the rail clears the host's open state even while admission is pending,
disabled or failed, before any protected frame exists. It does not depend on an
SDK close notification. The frame journey checks close/reopen, Retry and closed
state after reload on pages with and without guidance at both viewport widths.

The deployment-selected helper follows the canonical admin origin and the
configured organisation/team host policy. Its stored installation may still
name an earlier admin hostname: that registration continues to identify the
agent and fence observations, but does not override deployment browser addresses.
Bootstrap, frame policy, frame configuration, session handoff and chat resolve
the same exact parent origin. The frame stays on the canonical admin origin;
Nginx forwards its `hostOrigin` to the policy endpoint and admits only that parent.
Other installations remain restricted to their exact persisted website origin.

Help/Chat uses the shared compact `TabBar` variant. Its selected mode remains
in the existing `assistant` URL parameter, so a full document reload retains it.
The shared Help-rail preference hook retains the open/closed bit under each
existing static help-page key. Pages without written help use the same hook
with the approved route template, never a concrete record URL or identity.
Only presentation preferences survive reload; chat, snapshots, teaching
candidates and inference history remain ephemeral.

On live Finance pages, the assistant receives the localized Finance title,
the navigator's route template, and the section links from the Finance sidebar
and home. Record headings, financial details and commands stay on the person's
screen. The frame fixture opens the existing Help and Assistant tabs from a
prepared invoice and checks the metadata and controls sent to inference.
The Finance demo uses the ordinary page observer.
The shared screen-header doorway reopens the selected mode where Help exists,
and opens Chat elsewhere. Page bodies and tab rows never add another Help
button. The agent's explicit `help_show` command can still choose Help or Chat
where those modes are available.
That navigation-owned `assistant` query parameter changes only the rail's
presentation. Nessie's local observation address excludes exactly that key,
so `help_show` retains its admitted page epoch and its dispatched result reaches
the following model round. The SDK reads this address directly from the current
browser location during its synchronous history wrapper; it does not wait for a
React commit. Origin, path, hash and every other query parameter still fence page
evidence. Business-overlay and selected-team retirement retain their existing
owners. This local address is never sent over the bridge or stored durably.

The facade owns one `siteAgentKeys` query-key family. Installation list/detail,
pilot admission and protected-frame configuration nest beneath that root;
installation changes invalidate active reads under that root within the same
admitted QueryClient. A protected iframe retains its separate cache and server
admission checks. The ordinary admin unit suite holds
the full navigation catalogs, isolated-window route list and lazy route bindings
alongside the shared query-key invariants.

The browser registry in `@nessie/site-agent-browser` owns ten operations. Nine
are also published through native WebMCP:
`page_inspect`, `page_click`, `page_fill`, `page_blur`, `page_select`, `page_scroll`,
`help_show`, `page_back` and `page_tool_execute`. The browser-local
`page_screenshot` preview is the tenth operation; its pixels stay out of native
tool results. Native registration is optional;
unsupported browsers use the registry directly without a fake native API.
Registration uses an AbortSignal and is removed on team retirement.
The WebMCP API follows the [October 2026 draft](https://webmachinelearning.github.io/webmcp/).

Inspection traverses bounded rendered DOM. It excludes hidden/inert retained
screens, private/ignored nodes, passwords, payment/authentication fields,
contenteditable surfaces and the assistant's conversation. It reads only the
top visible product overlay when one is open. It does not read application
stores, query caches, other routes, frames or background APIs. Selects disclose
their bounded, filtered option window during explicit inspection. When another
window is available, `optionsPage.nextOffset` supplies its offset. Call
`page_inspect` with the latest observed `selectRef` and that `optionOffset` to
continue. The response is a fresh complete page observation with a new select
reference; use that new reference for further paging and `page_select`.
Omitted choices are never inferred, and disabled options remain unavailable.
Clicks use observed references and the existing control handlers. `page_fill`
sets one field, dispatches one native input event and leaves it focused; registered
editors use their existing edit callback. Inspect again before another field or
blur. `page_blur` is advertised only for a visible supported field/editor that
currently owns focus, and never transfers focus. `page_select` dispatches its
native input and change events and leaves the select focused. Navigation therefore uses each control's
existing framework path rather than accepting arbitrary destinations.

Nessie's `SiteAgentHostProvider` loads the same drop-in SDK as an independent
website. The common shell owns one persistent Help/Chat rail; existing page
rails contribute their help and remembered open state through a bounded
in-memory registry. The frame stays in one DOM home across route changes,
Help/Chat selection, dismissal and viewport changes. It does not depend on
state-preserving browser DOM moves. The persistent panel uses the existing
`useOverlay` and `OverlayPortal` owners for narrow-screen focus, Back and
dismissal, and reserves its docked width on a wide screen.

The frame's `SiteAgentProvider` is inside the selected-team remount boundary. Route and
product-overlay changes invalidate control references and teaching observations.
The server receives only a declared route template, never resource identifiers
in that field. `SITE_AGENT_ROUTE_TEMPLATES` is a wire allowlist generated from
the existing authenticated route declarations, with a totality regression test.
A declared route left out of it is a deliberate exclusion, named with its reason
in `admin/test/site-agent-pilot.test.ts`: the family routes (the family frame has
no rail) and the supervision readers, `/admin/advanced/safeguarding`, its
`/:caseId` and `/admin/people/:userId/conversations`, which show a supervised
member's words. On an excluded route `siteAgentOffersRoute` is false: the host
offers no doorway and no rail and gives the frame no page roots, while the
frame and the person's rail choice stay as they were for the next page. The
unit test checks each has no template and is not offered; the local UI test
`test/site-agent-excluded-routes.test.tsx` (in `test:ui:site-agents`) renders
the real host and screen header and finds the doorway on `/projects` and on
none of them.

Each user turn runs at most 24 stateless rounds through the installation-bound
`/api/site-agent/embed/:publicId/chat` endpoint. The local adapter fixture also
exercises `/api/site-agent/chat`.
The browser checks the response page epoch before dispatch. A stopped or retired
turn cannot perform another action. A route reached by the agent gets a fresh
snapshot before another round; the old page snapshot/result is discarded.
After an explicit successful `page_inspect`, the following model round uses that
same observation for its current-page inventory and last tool result. A second
automatic inspection would mint new refs and invalidate the refs the model just
received. This reuse is local to that turn and epoch; other tool outcomes trigger
a fresh inspection. DOM mutations still retire refs through the existing observer,
and execution still checks the live target, page epoch, visibility and team.
Conversation text stays in memory for the selected team and is never written
to browser storage or a shared knowledge store.
The readable transcript stays in the drawer across navigation. The model's
separate history drops page-derived assistant replies and results at each page
epoch. Human details of an active task survive navigation. A final answer
explicitly says whether the task needs another human detail or is complete;
the latter and an explicit Stop clear model context before a new request. The
visible transcript remains independent. This conversation state never proves a
business write or grants authority to act.

An eligible teacher sees an agent-proposed procedure and **Save procedure** in
the Chat tab. The save carries the exact observed page snapshot and server
observation receipt. The server owns eligibility, current-page fencing, Jev
review, optional anonymization and durable publication. The drawer reports only
saved/refused, and never treats a candidate as saved before the server answers.

The server's model-turn contract preserves actual conversation roles and names
the latest human goal structurally, including during a tool continuation. A
successful fill means the driver dispatched native events and checked the local
value; it ends a fill-only task without repeating the edit to prove a business
save. Nested failures and unknown outcomes remain distinct. Current values stay
excluded from inspections. The teacher JSON example includes `reply` and a
separate `procedureCandidate`, so a requested generic proposal reaches the Save
card rather than appearing only as conversational text. Insufficient visible
evidence for a wholly generic procedure requires a reply explaining the limitation
and no candidate; invented steps and copied private facts are forbidden. Final
live authority still removes the candidate after demotion or for another consumer team.
The API focused gate covers role/goal and nested-result preservation, strict
proposal schemas, actual HTTP candidate delivery and final-demotion refusal.
These are contract regressions with synthetic model answers; real model
completion, useful guidance and privacy review need the separate live evaluation.

The self-contained SDK creates the same authenticated frame on an independently
registered website. It transfers bounded observations and closed page operations
over a source/origin/instance/epoch-bound MessageChannel. It receives no session
credential or model response. The retired websocket prototype is not part of
this integration. Commercial subscription and trial activation remain separate
gates in [the integration map](../site-agent-toolbox.md).

The frame offers a user-gesture sign-in popup. The popup uses normal UOA SSO,
lets the person choose the paying team, and sends an existing UOA-issued one-use
login grant only to its exact service-origin iframe opener, with a per-attempt
nonce. Redemption uses the ordinary auth-session owner. A denied browser store
keeps only the current session token in document memory; a reload needs another
sign-in. No login token, grant or popup nonce goes over the host MessageChannel.
Token writes are read back; a silent storage failure keeps a document-scoped
session, and failed removal cannot resurrect an old bearer. Top-level PKCE
writes must read back successfully before an OAuth redirect can begin.

For Nessie's same-origin pilot, the host mount carries its existing admitted
`TeamContentContext.key`; the frame requires equality with its own admitted
key before connecting. That presentation fence never grants server authority
and never crosses the generic host port or URL. Host retirement disposes the
SDK synchronously on the existing context abort signal, before replacement
team DOM is published. An external site's frame instead owns its independent,
explicitly selected payer. Suspending an external widget stops the active loop
while retaining the frame transcript; disposal ends its channel and session UI.

Run `test:site-agents` through Turbo for the admin and browser package unit tests
with the same exported test database as the server gate. The local-only
`@nessie/admin test:e2e:site-agent-pilot` journey runs at 1280 and 390 px and
uses controlled HTTP/model answers. Set `SITE_AGENT_PILOT_EVIDENCE_DIR` outside
the worktree. It checks the real shared Help rail, native WebMCP registration
boundary, native-absent in-page operation, password/payment/retained-page
exclusion, current-dialog scope, stale references, click/fill/select from the
phone drawer, reviewed-save receipt, multi-page goal continuity without old-page
facts, fallback help and selected-team/unsupported-route retirement.
Its native invocation fixture supplies Chrome's execution-context AbortSignal;
the shared SDK's native cancellation regression verifies that signal separately.
After explicitly opening Chat, the direct fixture settles its tab/router render
over two animation frames before inspecting. A traced failure showed React's
unchanged controlled-input attribute rewrites between inspection and dispatch;
the SDK correctly refused those retired refs. The test never retries an action
against an old reference or relaxes mutation retirement.
The separate `test:e2e:site-agent-frame` journey exercises the production SDK,
protected frame and global rail with controlled upstream auth and model HTTP.
It checks popup grant redemption with denied iframe storage, focus across the
protected frame, retained DOM identity without `moveBefore`, and a late answer
from a retired team. Evidence paths and viewport sizes are the same.
Run `pnpm --filter @nessie/admin test:e2e:site-agent-frame --finance-only` to
build the same global and protected frame entries and check the private Finance
Help conversation at 1280 and 390 px. The standard command also runs that case.
The Help action regression holds the final model response while Help is visible,
requires the same page epoch plus `help_show/dispatched`, and waits for an attached
Send button and detached Stop button inside the hidden iframe before returning
to Chat. Hidden frame geometry is not turn completion: switching tabs before the
turn finishes can race a later model action and waiting for a visible composer
while Help is selected can time out after a successful final reply. A separate
same-path queue-query navigation must retire its previous result and refuse its
old inspected ref. Full reload mode/open-state checks remain unchanged.
Its model fixture explicitly asks for `page_inspect`, derives the next fill ref
from `lastToolResult.value.controls`, and requires a dispatched fill and normal
final reply in three rounds. The host's React-controlled field and its rendered
state must both update. Separate turns mutate that field after inspection or use
an unobserved ref; both must refuse without changing the field. Navigation via a
ref from the explicit inspection must discard the previous result on the next
page. The independent one-tag/protected-frame case repeats the three-round
inspection-to-fill check at both widths. Unit coverage in `site-agent-pilot.test.ts`
also verifies that inspection reuse cannot retain a result after its caller retires
the epoch. These controlled model responses establish tool continuity, not live
provider reasoning or payment availability.
The host fixture uses the actual `BrowserRouter` URL. It reloads Help and Chat
while open and closed on a page with help, verifies chat-only fallback pages,
and measures the compact strip where it exists at both widths. Full reloads intentionally create a fresh
frame and chat, while ordinary navigation still retains their DOM identity.
The same command also loads the built one-tag `dist/site-agent.js` on a distinct
localhost origin and joins it to the actual protected `SiteAgentEmbedPage`.
That case uses the default launcher, signed-out popup, visible form and route
actions, hidden-URL exclusion and close/reopen retention at both widths. Public
bootstrap, model and upstream sign-in HTTP remain fixture responses; it does
not establish production SSO or payment-provider availability.
An authenticated `/login` continuation in that fixture must return to the
popup's team-choice screen, preserving the exact allowed route and attempt.
Protected URL fixtures reuse the actual Vite production transform of `frame.html`
and its compiled module assets. Each command builds only its explicit
source-fixture HTML entries into a unique directory under the external evidence
path, then starts Vite preview on the worktree's resolved ports. Ordinary admin
production bundles omit these entries. The compiler heap is bounded at 5 GiB.
Readiness checks require HTTP 200 and the expected compiled assets. The preview
server closes in `finally`; the external output remains available with evidence.
Production transforms handle Router's dynamic-import helpers without Vite's
development client. Setting only `hmr:false` still loads that client's WebSocket
through those helpers. Normal development HMR remains enabled; no browser
security policy or arbitrary console error is suppressed.
Errors and failure screenshots cover every opened fixture page and child frame,
including the initial continuation and sign-in popup. The same-origin fixture
asserts that its shadow host belongs to the parent DOM realm; scope inspection
therefore must not compare it against the iframe's DOM constructors.
The existing installation doorway journey also checks the ordinary destructive
confirmation dialog's Tab/Shift+Tab containment, Escape and focus restoration.
Escape inside the protected frame sends a closed, page-fenced dismiss message.
The host closes its widget; Nessie's host delegates to the existing rail owner.
User dismissal stops active inference/actions while retaining the transcript,
and the existing doorway resumes the same frame. The automatic narrow-rail
uncovering before an agent action remains a presentation change so that action
can finish through the existing visible control.

The direct-controller fixture publishes a stable drawer-only context, so chat
updates cannot re-render the host page between inspection and dispatch. Its
strict mutation/reference retirement stays enabled. Responsive frame checks
also cover the existing overlay owner's motion gate: becoming a desktop rail
must not leave the shared panel translated offscreen by a mobile exit animation.

`test:e2e:site-agent-workbook` runs only the actual workbook component journey
at 1280 and 390 px, using the same `workbook.html` source entry and compiled
fixture server as the frame suite. It preserves the strict script/connect CSP;
the binary workbook fixture is an explicit same-origin asset rather than an
inlined data URL. Failures write a bounded `workbook-diagnostics-<width>.json`
beside the screenshot, including browser errors and failed asset paths without
asset contents. This is a manual-only browser command and never a CI task.
