# Registry, Back, layout and nested stages

Chapter of [Navigation — how it is done](overview.md). §4–§6: the surface
registry and the one controller that pushes, the single Back resolver behind
every doorway, the `single | split` layout decision, and nested stages.

An automated page action can ask the same Back controller to omit its own
assistant rail owner. Other active owners keep their precedence, so a page
dialog closes before the route changes.

Conversation Details retain the originating thread in their route when opened
from a conversation: `/channels/:channelId/threads/:threadId/info`, with the
same People and Add people suffixes. Their cold Back returns to that exact
thread; channel General Details keeps its existing channel route.

## 4. Registry, controller and Back — **built** (steps 3–4)

### 4.1 The surface registry — `admin/src/navigation/surfaces.ts`

One declarative table classifies every route; the vocabulary a row is written
in — the page types of §1 and the row shape — is `navigation/page-types.ts`
beside it. A row is: `pattern`, `type`
(§1, plus `redirect`), `section`, `depth`, `root`, `identityOf` / `keyScope`
(which screens are the *same* screen, so a sibling swap swaps content in
place), `parentOf(match)` → `{ label, pathname }` (what Back returns to, and
what it announces), `intent` (the params the route reads beyond its path —
§8), and optionally `parent: 'origin'`, `contextualList`,
`flowPresentation` or `fillsViewport` (a full-height surface that owns its own
inner scroller — see `page-types-and-motion.md` §2). Everything else derives from it: the lookups live in
`navigation/surface-lookup.ts` (`surfaceScreen` / `surfaceSeedChain` /
`surfaceParent` / `surfaceRootPath`, over `matchSurface`), and
`phone-navigation.ts` is a thin adapter over them, so the stack, the ledger,
`resolveBack()`, the Back doorway and the native bridge all read one table.

On a phone, a `contextualList` root shows its section menu as the root page and
has no duplicate drawer. A root whose outlet is the work page, such as Search,
keeps the shared menu drawer mounted for its header doorway. The drawer also
remains available on detail screens; arriving at an outlet root must not make
its menu button inert.

A section with a menu makes that menu its root rather than hiding it behind the
drawer, because the iPhone shell draws its own bar and no web header, so the
drawer's doorway never exists there. Clients is the case that taught this: its
root was the Inbox, and the iPhone app's Clients tab opened a page with no way
to reach the menu. `/comms` is now a list root like `/admin` — the Clients menu
on a phone, forwarding to the Clients Dashboard at `/comms/dashboard` on a wider
layout — and a conversation is a `splitInline` nested screen under the Inbox, so
the wide Inbox still draws it beside the list without a push. The conversation
row is also `parent: 'origin'`: it is opened from the Inbox and from the
Dashboard's Inbox card, and Back returns to whichever did, with that screen's
URL state. A menu that becomes a root page
also takes the shared sidebar shell (`touch-sidebar` in the app, and its
scroller as `.admin-sidebar-scroll` with `data-phone-root-scroll`), which is
what the native tab bar and compose button clear and what pull-to-refresh reads.

- **It is total.** There is no catch-all row and no fallback classification.
  `admin/test/navigation-surfaces-total.test.ts` and
  `scripts/lint-navigation-surfaces.mjs` (in the root `lint` chain) both read
  `router.tsx`, join nested child paths to their parents, and assert every
  path resolves to a row — or is one of the four the registry itself lists as
  outside the stack (`OUTSIDE_STACK_PATHS`: login, the external-auth
  completion, bootstrap, not-found). **Adding a route means adding its row**;
  the lint is what makes that unmissable. The old `admin:detail` catch-all is
  deleted, and because classification can no longer fail, the shell mounts the
  phone viewport unconditionally.
- **Depths** (plan §4.1): `/threads` and `/unread-messages` are Channels
  details at depth 1, `/channels/new` a Channels Flow at depth 1. Admin's root
  is `/admin`, a `contextualList` root: on `single` the Admin list is the page,
  and on a wider layout the route opens its first page, Agents. Every Admin
  page is depth 1 — `/admin/agents`, `/admin/apps`, `/admin/computers`,
  `/admin/automations`, `/admin/overview`, `/admin/people`, `/admin/teams`, the Organisation
  pages (`/admin/organisation`, `/admin/models`, `/admin/connections`,
  `/admin/keys`, `/admin/usage`, `/admin/billing`, `/admin/security`) and the
  Advanced pages (`/admin/advanced/tools`, `access-rules`, `pricing`,
  `telemetry`, `health`, `push`, `debug`). One thing each page lists is
  depth 2: `/admin/agents/:id`, `/admin/apps/:slug`,
  `/admin/apps/integrations/:slug`, `/admin/computers/:id`,
  `/admin/computers/sessions`, `/admin/automations/triggers/:id`,
  `/admin/automations/batch-jobs/:id`, `/admin/teams/:teamId`,
  `/admin/connections/:accountId`, `/admin/security/programs/:id`,
  `/admin/security/audit/:entryId` and
  `/admin/advanced/tools/:toolId`; New agent (`/admin/agents/new`, which
  returns to wherever it was opened), the workflow designer and a new batch
  job are Flows at 2 returning to the list they edit; an agent's mailbox and a
  computer's session are 3. Your settings is a root of
  its own, `/settings`, under the same `admin` section id (the section ids are
  a wire contract with the native shells), and a `contextualList` root too
  (its first page is Profile); its personal pages, including Google (`/settings/google`), are depth 1 and
  `parent: 'origin'`, with `/settings/status/:id`, `/settings/accounts/:accountId`
  (an account of any kind, addressed `<kind>:<id>`),
  `/settings/google/:accountId` (Google as its cold-link parent) and
  `/settings/security/programs/:id` at 2. Channels Inbox is `/channels/inbox` at 1
  (parent `/channels`, unifying connected email and unread channels), with
  `/channels/inbox/all`, `/channels/inbox/unread`, `/channels/inbox/direct`,
  `/channels/inbox/shared`, `/channels/inbox/projects/:projectId`,
  `/channels/inbox/threads`, `/channels/inbox/mail/:source/:accountId`, and
  `/channels/inbox/mail/compose` at depth 2,
  `/channels/inbox/mail/:source/:accountId/threads/:threadId` at 3 (a nested screen
  on `single`, `splitInline` on `split`), and
  `/channels/inbox/mail/:source/:accountId/compose` as an origin-parented Flow at 3;
  legacy `/mail/...`, `/threads`, and `/unread-messages` addresses redirect into
  `/channels/inbox/...`. A project's
  seven section routes are one `tabHost` identity, so switching sections never
  animates.
- **`parent: 'origin'`** (`/alerts`, `/feedback` and the Your settings
  pages): reached from the bell, the avatar menu and push notifications, from
  any section, so Back pops to the reader's real predecessor when the ledger
  has one and falls back to its root — Admin for `/alerts` and `/feedback`,
  the Your settings list for a Your settings page — only on a cold deep link. A Your
  settings page opened under `/settings` lights no rail item and is never the Admin tab's remembered
  place. Admin also includes a Personal section between Agents and Organisation.
  Its `/admin/personal/*` routes render the same personal page components,
  settings navigation catalog and entitlement gates. They keep the Admin sidebar
  and rail selection; their depth-1 pages return to Admin, and nested records
  return to their personal list within Admin. Links within those pages use
  `usePersonalSettingsPath` so records and Back preserve the chosen context.
  The avatar menu continues to open `/settings`, which shows only Your settings.
  External OAuth callbacks retain their canonical `/settings` landing URLs.
- **A board's own settings** (`/projects/:id/boards/:boardId/settings`, depth
  2) is `parent: 'origin'` too: Settings › Boards, the board and a board just
  created all open it, so Back returns to whichever did, and a cold link
  falls back to the project's Settings. A parent cannot carry a query, so that
  fallback lands on Settings' first section rather than on Boards.
- **A conversation's Details** is two rows. `/channels/:id/info` and
  `/info/members` are one identity at depth 2 — the sections and People are
  one screen, so switching between them never slides — and
  `/info/members/add` is depth 3, returning to People.
- A page that auto-selects its first row must not do so on a phone once its
  detail is a real pushed screen: the redirect would slide a detail in on
  arrival and re-slide it on every Back. `ChannelsPage` and `StatusesPage`
  both gate that on `usePhoneLayout()`.

### 4.2 The controller

The controller is `PhoneNavigationProvider` (one instance around the
authenticated shell; the name follows in a later rename). It owns:

- **One ledger** (`phone-navigation-ledger.ts`): every PUSH / REPLACE / POP the
  router commits. `navigation/history.ts` derives `canGoBack`, `canGoForward`
  and the last path per section from it. The desktop top bar, the iPad
  toolbar and the rail read those; none keeps a counter of its own.
- **One Back decision**: `navigation/back.ts` `resolveBack()` — the topmost
  registered owner (the local-back registry: an open overlay, the deepest
  nested stage), else the route's parent (pop when the ledger's previous
  entry is it, else replace), else nothing at a root. `performBack()`,
  `PhoneNavigationButton`, the edge swipe, `nessie:back-state` and Android
  hardware Back all go through it. An owner may register `swipeable: false`.
  A `parent: 'origin'` screen (`/alerts`, `/feedback`, a Your settings page)
  pops to the reader's real predecessor and its control says only "Back"; on
  a cold link it replaces to the declared fallback and names it.
- **`performRouteBack()`** is the same decision with no owners asked: the
  route's own Back. A surface that is itself a Back owner closes through it —
  a conversation's Details, a `Sheet` on `split` whose `open` is its route —
  because asking the one resolver would answer with that surface itself.
- **History controls are not Back.** The top bar and the iPad toolbar walk
  the ledger across sections, which Back never does; they consult the
  registry first so they never pop a route under an open owner. A contextual
  menu selection uses `openFromMenu()` to put its menu root immediately behind
  the destination in browser history and carries `returnToMenu` in router state.
  The menu root carries `holdMenuRoot` when seeded under a selection so the
  wide Channels default-room redirect does not replace it.
  For that entry these controls and route Back use the menu root; the phone stack
  seeds that root beneath the selection, so a swipe reveals the same destination. A route
  opened from its room without this state retains the registry parent.
- **`back({ returnTo, returnToState, fallback })`** is the shared smart Back:
  an explicit return address wins, else a real previous entry pops, else the
  fallback replaces. New agent and the workflow designer use it; nobody reads
  `history.state.idx` any more.
- **`redirect(to, { state })`** (`navigation/redirect.ts`, also
  `useRedirect()` for components outside the provider) is what every
  effect-driven navigation calls: it replaces, forwards state, waits for the
  stack to settle (`transition-state.ts`), and is dropped if the location
  moved on. The first-channel and first-status auto-selects, the session
  redirects, the call, message-highlight and DeepWater intent consumers and
  the landscape rotation redirect all use it. Legacy trigger selection forwards
  the incoming state through this path. Dashboard tile-animation cleanup replaces
  the same pathname, query and fragment, removing only the spent `expandFrom`
  rectangle so other route context survives. On phone the stack owns the motion;
  the unused rectangle is consumed after settlement without a tile expansion.
- **`useStackSettled()`** tells a screen when its slide has landed.

- **`RedirectRoute`** (`navigation/RedirectRoute.tsx`) is the only
  route-level redirect: it replaces and forwards `location.state`, so a
  notification deep link or a return address that lands on the landing route
  (`/`) or on `/admin` or `/settings` at a desktop width, which open their
  first page, arrives intact. A retired address is deleted, never forwarded:
  `/agents`, `/apps`, `/tokens`, `/audit`, `/policy`, `/ops` and the old
  `/settings/*` pages match no row and render not-found. `router.tsx` never
  renders a bare `<Navigate>` (`admin/test/navigation-redirect-route.test.ts`).
- **The revealed layer is dimmed.** Every screen carries one
  `[data-phone-navigation-dim]` child, a `--scrim`-coloured overlay that is
  fully present while another screen rests over it and gone once that screen
  is away. `stackPoses().dim` gives its opacity, `runStackTransition` animates
  it on the bottom layer beside the transform, and the edge swipe drives it
  inline with the finger — the same three callers, the same numbers, so a
  push, a pop and a released swipe dim identically.

- **A committed swipe gives one `light` haptic** (`lib/haptics.ts`, §10) at
  the moment the settle lands and the route is about to change. A cancelled
  swipe and a tapped Back give none.

The single Back glyph in every header on every layout is `ScreenHeader`'s
leading lane (§9), which renders `PhoneNavigationButton` — the one resolver's
answer — wherever a Back paints.

## 5. Layout — **built** (step 5)

`navigation/layout.ts` `deriveNavigationLayout()` is the one composition of
shell probes × viewport bands into `'single' | 'split'`, read through
`useNavigationLayout()` (`navigation/mobile-shell.ts`):

- `single`: phones, narrow web, an iPad in a narrow Split View — one stack
  over the whole content region, Roots included.
- `split`: tablet, desktop, large-phone landscape — the pinned list column
  beside detail stacks.

The native shell decides by its named form factor, never by width alone, so
a phone cannot become multi-column by rotating. The shell frame carries
`data-navigation` with the value. `usePhoneLayout()` survives only as
`navigation === 'single'`; no page reads a breakpoint to decide its
container. Pinned by `admin/test/navigation-layout.test.ts`.

The shell's `split` decision does not require every page to fit two content
columns beside its pinned section menu. `useOptionalColumnFit` measures the
actual allocation left for a page's optional list and reader, then keeps the
list beside the reader only when both remain readable. An agent DM uses it for
its conversations column; Clients Inbox uses it for its queue. On a narrower
portrait tablet, the Inbox route fills the allocation with the queue and a
conversation route fills it with the reader. The reader's visible Back control
calls the same route-back decision as the rest of navigation, retaining URL
filters and conversation drafts. This changes content composition, never the
native form-factor layout or the shell's section menu.
The customer context joins the columns only when that same measured allocation
fits queue, reader and context together; otherwise the nested context takes
the full content width. Beside a reader, the queue and the context are
drag-resizable columns (the shared pill, `ColumnEdgeResizer`) that remember
their widths. A chosen width narrows to keep the reader at its minimum, and
the thresholds above still use each column's minimum width
(`components/features/comms/inbox-columns.ts`). The page keeps
measuring while that nested route is open, so rotating the tablet restores the
appropriate composition. On a cold Clients conversation or customer-context
link, route Back carries only the parent surface's declared linkable Inbox
filters; when a real predecessor exists — the Inbox or, because the row is
`parent: 'origin'`, the Clients Dashboard that opened it — the shared ledger
pops to it exactly.

In the native iPad shell (`PadColumns` and `PadSecondaryContainer`), Channels
Inbox uses an adaptive 3-column composition (`primary sidebar | mail thread list |
mail reader`) whenever the secondary region measures at least 620pt wide. The
12pt hit splitter between supplementary list and detail reader clamps width to
`280pt...min(460pt, secondaryWidth - 320pt)` and persists it in
`UserDefaults` (`nessie.pad.mailListWidth`); rotating across the 620pt
threshold re-reconciles the active Inbox route between 3-column split and single
stacked detail without losing selection.

For an explicitly identified native iPad, the tablet lane uses the available
width (at least 600px), never the current height. The iOS wrapper shortens its
WebView when a keyboard opens or moves; that must not switch navigation trees,
recreate the composer and dismiss the keyboard. `useTabletShell` and
`useNavigationLayout` share this predicate. Narrow Split View still selects
`single`; other native devices keep the two-dimensional tablet gate and the
explicit large-phone-landscape exception. The headless `test:e2e:overlay-layer`
suite drives the real New message screen through repeated keyboard-frame
resizes, checking editor identity, focus and typed content on iPad and iPhone.
It models the wrapper's viewport changes, not the OS keyboard itself.

On `split` the shell's detail column (`main`) mounts the same stack
(`PhoneNavigationViewport layout="split"`), and the registry reads
differently there (`surfaceScreen(pathname, layout)`):

- The pinned list column *is* the section's root, so a root and its details
  share the stack floor (depth 1): root → detail swaps in place with nothing
  retained beneath; detail → nested (`/admin/agents` → `/admin/agents/:id`,
  `/admin/apps` → `/admin/apps/:slug`, `/dashboards` → `/dashboards/:id`, a
  designer) pushes inside the column with the detail retained beneath,
  exactly as on a phone.
- A nested row whose parent page renders it itself on split declares
  `splitInline: true` (a conversation's Details and its reply thread, a
  Docs agent home) and classifies as its parent's screen there, so it neither
  pushes nor animates. Declared per row, never inferred.
- No edge swipe arms on split: the column has no edge of its own, and on
  iPad the native swipe stays on until step 9.

Verified in the browser at 1280×800 and 768×1024: `/admin/agents` →
`/admin/agents/new` slides inside the detail column over the dimmed, retained
list and pops back; a conversation → its info and a status list → a status
stay one layer. The page-owned detail columns (Knowledge, the column
browsers, Dashboards) join the stack as nested stages in step 6; the thread
panel becomes a nested stage on `single` and a `Sheet` on `split` in step 8.

## 6. Nested stages — **built** (step 6)

A nested stage is a state-driven screen a page pushes over its own route: a
column browser's next column, a Knowledge folder → document → history →
editor, a dashboard's add-widget panel. It is **one component**,
`navigation/NestedStage.tsx`:

```tsx
<NestedStage id="document" label="Back to folder" active={open} onBack={close} priority={12}>
  …
</NestedStage>
```

- **On a single-column layout it is a layer in the stack**, keyed
  `stage:<id>` one depth above whatever it was pushed over
  (`phone-navigation-stack.ts` `pushPhoneNavigationStage` /
  `popPhoneNavigationStage`). It slides in with the same `runStackTransition`
  as a route, is retained inert under whatever is pushed over it (a route
  pushed over an open stage returns to that stage on Back, not to the list
  beneath), unwinds with Back through the one resolver (it registers with
  the local-back registry as `stage:<id>`), and the edge swipe drives it
  when it is the top layer and `swipeable` (the default). A same-route
  re-render refreshes the route beneath it (`refreshPhoneNavigationRoute`)
  and never touches the stages.
- **Its Back doorway belongs to that visible layer.** A staged Knowledge pane
  receives the action from `ScreenBarLayer`: the iOS phone publishes it into
  the native bar on either phone platform, while web and split layouts render it in the pane header. The
  retained route header underneath the stage is deliberately off-screen and
  is never the person's way out.
- **The page keeps rendering it.** The content goes through a portal into
  the layer's container, so context, state and providers never leave the
  page; only the DOM moves. Keep the stage mounted and toggle `active` — an
  unmount leaves without motion.
- **Where no stack hosts stages** — a split layout's detail column, a test
  without a viewport — the stage renders inline where it stands and the page
  composes it (the column browser's multi-column track, Knowledge's
  columns). Nothing reads a breakpoint to decide this; the host's presence
  does.
- **Ownership is per instance.** A push over an open stage mounts the page
  again for the new route, so two instances render the same stage id; only
  the instance that pushed the entry may pop it, or the second one's unmount
  would close the first one's open document.
- Pinned by `admin/test/nested-stage-viewport.test.ts` (push, Back, swipe,
  retention under a route) and `admin/test/phone-navigation-stack.test.ts`.

Adopters, all **built**: `ColumnBrowserViewport` — on
`single` column 0 renders inline (it *is* the page) and every column beyond it
is a `stage:column:<k>` layer at `columnBackPriority(k)`, with a `stageScope`
prefixing the ids where one page could mount two browsers; only a column knows
its own title and unwind action, so it reports `{ label, onBack }` up through
the column context in a layout effect and the viewport owns the single
registration (the stage's, or its own local-back owner for a Back-owning column
0, as Workflows' failed-runs column is) — `ColumnBrowserColumn` no longer calls
`useLocalBack` and `PhoneNavigationButton` no longer reads the column context,
because a retained column is no longer rendered at all; on `split` it keeps its
multi-column track, now moved with `var(--nav-duration)`/`var(--nav-easing)`
rather than a `transition-transform duration-300` utility.
`DashboardDetailPage`'s `AddWidgetPanel` / `DashboardVersionsPanel`
(`dashboard:add-widget`, `dashboard:versions`) are `NestedStage`s — a phone
full screen, today's fixed-width side panel unchanged on `split`.

**Knowledge is built.** `KnowledgeWorkspace` registers no Back of its own;
on `single`, `/knowledge-base` renders only the Finder's root picker while its
addressable destination routes render the selected space or virtual listing as
column 0. The pathname owns that split even while the selection state updates,
so the root instance never pushes the destination as a hidden stage underneath
the real route. Wider layouts still compose the root and detail columns side by
side.
its inner stages are `knowledge:document` (12, the open document or file) and
`knowledge:editor` (14, `swipeable={false}` for as long as it is open, because
`PageEditor` holds its draft in its own state and publishes no dirty signal).
Version history is a `Dialog` over the document, matching the file-version
upload modal and using the overlay's Back registration. `knowledge:folder` is
retired because the Finder's columns own their stages. The remaining stages
keep their labels, one-level unwind and `LOCAL_BACK_PRIORITY` values.
`animate-kb-view-slide` and its keyframes are deleted:
the stack owns the motion, and `phone-navigation-transition.test.ts` pins the
name out of `admin/src` entirely. Which stages are open is derived from the
provider's own state, and the composition follows the host rather than a
breakpoint (`useNestedStageHosted`): a stack shows every open stage as its own
layer, with the space's root listing kept in the route layer beneath an open
folder — the screen it was pushed over — while an inline host renders only the
deepest pane, exactly the desktop columns, full-width document and editor of
before. Pinned by `knowledge-local-back.test.ts`; the generic three-layer
unwind case in `nested-stage-viewport.test.ts` still covers stage behavior.

When a document's immediate parent is a folder, its Back removes only the
document from the drill path and restores that folder browser (including its
columns context); a document whose immediate parent is another page still
returns to that parent page's detail.

The Knowledge root has one **Agents** directory row. It opens
`/knowledge-base/agents`, whose next column lists readable agent homes; an
agent opens `/knowledge-base/agents/:agentId` and only then the shared space
browser. The route ancestry is therefore Knowledge → Agents → agent → page,
not a flat root crowded with one synthetic row per agent. Cold links, prewarm,
Tree and column views all preserve that same ancestry.
On `single`, each route owns its base Finder column and only a folder or
document opened beneath that route becomes a nested stage; retained route
instances must suspend their local Back owners while covered by a newer route.
On `split` the agent home row is `splitInline`: the one Finder composes the
agent beside its tree or columns, so opening an agent selects it in place
instead of sliding a second Finder over the first. Every Docs route is then
one floor of the split stack (`desktop-knowledge-agent-tree`).

**`AgentDetailPage` is built.** It registers no local Back: `/admin/agents/:id` is a
real depth-2 route whose parent is Agents, so the shared route Back returns
there. Its old `columnBase` registration outranked every Knowledge stage
inside the agent's documents (now Documents, opened from the page's Advanced tab), so
Back left the agent instead of unwinding the open document. Wider layouts keep
the page's own Back button beside the title.

The installed Admin presenter keeps in-page actions for Back to space and Back to Advanced.
Android asks the shared resolver to handle system Back while the page is still visible.
UIKit reports a completed pop after removing the controller. For that event the Admin
bridge calls `performRouteBack` so the visible parent receives its commands again.
While Android waits for the first native Admin frame, the shell holds the detail placeholder
outside the web viewport. This keeps a deep link from loading its parent pages underneath it.
If the handoff fails, the watchdog restores the web stack with its parents.

**Editor-owned conversations use `WorkspaceDrawer`.** The first adopter is
`/projects/:projectId/dashboards/:dashboardId/designer`, reached from the
dashboard header or **Ask the designer** in the project's Dashboards tab.
Its route is a full screen on `single`, a resizable right column when the
allocated workspace can retain 480px for its content and 320px for the drawer,
and the shared right `Sheet` otherwise. Nested Browser and reply routes unwind
to the conversation, then to the dashboard, through the existing route Back.
The drawer owns no second history stack. Its conversation reuses
`ChannelWorkspace`, including the thread's persisted composer draft; switching
tabs restores the editor even when its owning draft hook remains mounted.

### Same-depth origin screens

An origin-owned route can open from a screen at the same semantic depth. The
phone stack retains that predecessor rather than replacing it as a sibling.
On return it selects the retained route and keeps the outgoing screen available
for the reverse transition. Mail thread-to-compose is covered by the stack
regression and the actual connected-mail Back/Forward browser journey.

Arriving at an origin-owned route whose layer the stack still retains beneath
the current screen is a return, not a new opening: Back from a Clients
conversation's Customer details selects the retained conversation layer, so
its component state — the reply being written — is the one on screen, and no
two layers ever share a React key. The stack regression and the phone step of
the Clients browser suite (`test:e2e:comms`) cover it.
