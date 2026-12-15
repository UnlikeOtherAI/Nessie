# Deep links, cold starts and screen headers

Chapter of [Navigation — how it is done](overview.md). §8–§9: how a URL opened
from nothing seeds its parent chain, and the one `ScreenHeader` every screen
renders.

## 8. Deep links and cold starts — **built** (step 13)

Agents can format the canonical product destinations through `nessie_link`,
using names and IDs already obtained from lookup tools. Shared resource paths
and their inverse (`parseEntityPath`, for pasted links) live in
`packages/schemas/src/entity-ref.ts` as the exhaustive `KINDS` record; message
links reuse `buildChannelMessagePath`. This creates links only: the existing
navigation framework handles arrival, and destination readers enforce access
as usual.

A cold start — a push notification, an auth return, a pasted link — lands on
a screen with no stack beneath it. **The stack seeds the registry's parent
chain** (`surfaceSeedChain`: `parentOf` up to the section root; a
`parent: 'origin'` row follows its declared fallback parent when present,
otherwise its section root, since its real predecessor is unknowable) as render-only layers beneath the landed route, so Back and the
edge swipe reveal exactly the screens a real navigation would have. On
`split` only strictly shallower screens are seeded, because a root shares
the floor with its details there.

- Seeded entries **never enter the ledger**: no browser history exists
  behind a cold start, so Back from a seeded stage is always `replace`, and
  the route's own commit refreshes the seeded layer with the real page the
  moment the person arrives on it.
- The shell supplies what a seeded screen shows (`seed` on the viewport): a
  root's page on a phone is the section's list; anything else is rendered
  from the route table for the seeded pathname (`navigation/SeededRoute.tsx`,
  `useRoutes` over the shell route's children) under a location of its own,
  so the page reads the route it stands for. It renders inert until reached.
- **A push that crosses sections seeds its origin.** A channel opened from
  a project, a result opened from Search: the screen the person came from is
  seeded beneath the route instead of the registry's chain, and Back pops to
  it (the control says only "Back"), so the swipe reveals exactly what Back
  lands on. Within a section, an origin-owned screen also retains its actual predecessor,
  including a same-depth reader opening a compose screen. Returning to that
  retained predecessor preserves the outgoing layer for the reverse transition.
- Pinned by `admin/test/cold-start-seeding.test.ts`,
  `admin/test/phone-navigation-stack.test.ts` and
  `admin/test/navigation-layout.test.ts`.

- **The desktop shell has a pending path** like the native one: the Tauri
  init script retains a clicked notification's route on the window before
  it dispatches the open event, and the root redirect replays it once
  (`consumeDesktopPendingPath`), so a click that launched a quit app is no
  longer lost between the dispatch and the subscriber.

**Intent params are declared, not improvised.** A link can carry an
instruction as well as an address — open this document, highlight that
message, accept this call, review this change, announce this checkout. Each
registry row lists what its route reads beyond the path under `intent`
(`page-types.ts` `SurfaceIntent`):

Unauthenticated entry screens retain their outside-stack classification and
declare consumed parameters in `OUTSIDE_STACK_INTENTS`. Login's organisation
`sso_intent` and existing `launch` hint use the same capture/strip owner as
in-app screens. Organisation intents then enter the existing PKCE flow;
[enterprise sign-in](../testing/enterprise-sso-ui.md) owns that contract.

Clients Contacts declares `importId` as retained route state. It references a
person-owned import without carrying any source data. A cold link or reload
opens Add contacts onto it, reads it back under fresh authority and requires
an explicit Resume before another row is written. Account or organization
switching clears the active reference and dialog. `list` is retained state
too, naming the team's list on screen, and `add` is consumed once: it is how
the Clients menu asks the page for its Add contacts dialog.

- **`consume`** — a one-shot instruction in the search string (`messageId`,
  `incomingCall`, `acceptCall`, `spaceId`, `pageId`, `connect`, `create`,
  `scopeProjectId`, `uoa_billing`, the pairing link's `code`, Connected
  accounts' OAuth return `connected`, `error` and `provider`, and Customer
  records' `provider`, which opens it with HubSpot chosen) and **`hash`** — the same in the fragment
  (`#trigger-<id>`, `#confirmationToken=`). A screen reads these only through
  `navigation/intent.ts`: `useConsumedIntent(name)` / `useConsumedIntents(names)`
  / `useConsumedHashIntent(name, parse)` capture the value into component state
  and strip it with **one** replacing redirect (§4's `useRedirect`, so it waits
  for a running slide) — Back and a refresh land on the address, never on the
  instruction. Two hooks on one screen register into one strip, because two
  independent redirects raced: the loser's param survived at a new key and it
  captured the same link twice. Every capture carries a `serial`, so an effect
  keyed on it acts once per link even when the same value arrives twice (two
  pushes for one message). A consumer mounted above the screen that owns the
  intent (the call provider) passes `enabled` and consumes only while the
  screen is the one it belongs to. This replaced six hand-rolled effects — the
  knowledge deep link, the app connect flag, the executors create flag and its
  `hashchange` listener, the trigger anchor, the call and message-highlight
  strips — and the executors page's four `window.history.replaceState` writes,
  which had been changing the address behind the router. A confirmation token
  the page mints itself now lives in state only, so it never enters history or
  a shared address. An instruction that also decides a tab — Connected
  accounts' OAuth return, whose notice belongs on its provider's tab
  (`pages/settings/connections/useConnectionLanding.ts`) — selects that tab
  through `useTabParam` only once the strip has left the address, never in the
  same commit: each write starts from the search string the router held when
  it was issued, so the second would put back what the first removed.
- **`state`** — linkable params that describe what the screen shows (`tab`,
  `view`, `filter`, `scope`, `status`, `search`, `query`, `mode`, `tier`,
  Automations' `agent` and `project` filters, `parentId`,
  `executorId`, `accessChange`, `promotion`, `research`, …). They stay in the
  URL and read through `useTabParam` (§1) or `useSearchParams`, written with
  `replace`. `?research=<runId>` is the DeepWater brief a conversation, a
  reply thread, the Threads inbox or a Knowledge view shows over itself
  (`ResearchBriefHost`); the question a new
  brief starts from travels in router state instead, never in the address.
  A project ticket uses `?task=` this way: the project host re-reads the
  entitled ticket, chooses its current board and opens the board's existing
  detail dialog. Closing leaves that board context in place; an old chat card
  never supplies authority for which board is current.
- **A name is one or the other on a row, never both.** `?view=` had been
  both: the Knowledge view-mode strip *and* the former Integrations page's product
  deep link, so selecting the list view fired the product-view effect, which
  cleared the page path and wiped the tab. The product view is its own route
  (`/knowledge-base/views/:productView`) and the link now uses it.
- **Presence reads the route, never an intent.** `resolvePushSurface` used
  to identify a knowledge space from `?spaceId=`, which the deep link strips
  the moment it opens the page; it reads `/knowledge-base/spaces/:id` now.
  The one query value it reads is `?tab=`, a state param: `/admin/automations`
  bare or on `?tab=triggers` is Schedules and triggers, the `triggers` surface a
  trigger-health push opens, and its other tabs are no surface.
- **Task documents keep their owning surface.** A task with a project opens
  its document through `/projects/:projectId/docs?spaceId=&pageId=`, so the
  shared Project Docs team receives the same document intent and browser Back
  restores the task's board route. A task with no project uses Knowledge's
  global route because it has no project Docs surface to enter.
- Gate: `admin/test/navigation-intent.test.ts` — every consumed name is
  declared on a row and read nowhere but the hooks; every hook call names a
  declared intent; no `history.replaceState`/`pushState` and no
  `setSearchParams({})` (the whole-set wipe) anywhere in `admin/src`. The same
  file pins the capture, the strip-with-replace, the forwarded state and the
  per-arrival serial against a memory router.

## 9. Screen headers — **built** (step 9)

One header, `admin/src/components/shared/ScreenHeader.tsx`, on every screen.
Local T3 sessions use it for the session title, Back, and the Terminal,
Branches and workspace controls. The actions use the shared native screen bar
when the shell draws the header.
It replaced `AdminPageHeader`, `MobileSectionHeader` and the hand-rolled hero
and 58 px bars the pages had grown: nine shapes at three heights and seven
title sizes, disagreeing on the doorway, the heading level and whether a
header rendered at all. Five states returned *before* any header — the
`OwnerGate` refusals, the agent-designer loading branch, the dashboard's
loading and not-found branches — so a phone standing on one had no Back.
- **`ScreenHeader` composes `ResponsivePageHeader`, never forks it.** The
  measured leading/actions partition, the overflow-into-More and the popover
  menus stay exactly where they were; `ScreenHeader` adds the leading lane,
  the heading contract, the two slots and the publication.
  `ResponsivePageHeader` gained a `below` slot (the subtitle and tabs live
  inside the one bordered block), a `heading` prop and a `titleId`. It stays
  the lane engine under `ScreenHeader` for screens and panels. Knowledge panes,
  which are their own stack layers on `single` and inline panes on `split`,
  declare `role="panel"`; the workflow toolbar does the same. A panel owns an
  `h2` unless it explicitly owns the route's screen heading.
- **The leading lane.** On the `single` layout it is the shared Back doorway,
  `PhoneNavigationButton`, which renders the one Back resolver's answer: an
  open owner, the route's parent, or the menu at a root (§4). On a wide layout
  the shell keeps its pinned sidebar, so a Back paints only where the page
  supplies an `onBack` **and** the registry says the screen has a parent — the
  page-owned "Agents" and "Apps" controls the detail pages already had, moved
  into the lane. A Flow that returns to an address the registry cannot know
  (wherever New agent was opened, the compose flow's `returnTo`) declares
  `flowOwnsBack` and owns the control on both layouts; it is still one
  control, never a second doorway beside the shared one. A standalone document
  window may keep the screen-role header while hiding section and route
  navigation because that window has no parent screen; its nested editor stage
  still publishes its own Back action.
- **Every screen has exactly one `h1`, and it is the header's title.** The
  settle focuses it and the live region announces it (§12), so a screen with
  no `h1` — or with two, as the Agents root had on a phone — silently loses
  both. `title` is required for that reason. Hero content (an avatar, a status
  line, a description) is the `leading` and `subtitleContent` slots, and a Tab host's
  strip is the `tabs` slot, which takes the existing `TabBar` element
  unchanged.
- **The header is always rendered.** Loading, empty, not-found and refused
  states render *inside* the screen body under the same header: `OwnerGate`
  now wraps the body, not the page (Audit Log, Access rules, Usage and limits), and
  the agent, app and dashboard details render their header on every branch.
- **The header names the screen everywhere.** The registry classifies a route
  but cannot name it, so the rendered title is published to
  `navigation/screen.ts`, keyed by the pathname of the layer that rendered it
  — retained and seeded layers stay mounted under their own location, so
  several headers publish at once and the shell reads the one for the live
  route. `applyScreen` then does the two things outside the document together,
  so the browser tab and the native chrome can never disagree:
  `document.title` becomes `<screen title> · Nessie` (an unpublished screen
  keeps `Nessie` alone rather than a leading separator), and the native shell
  receives `nessie:screen` (§10).
- **The header is this framework's; the body below it is the content kit's.**
  A page is one `ScreenHeader` over the content system's own components —
  `PageBody`/`Section`, `RowList`, `QueryState`, `PaginationFooter`,
  `DataTable`, the `FormField`/`FormControls`/`FormActions` family
  ([plans/2026-09-01-content-design-system/overview.md](../plans/2026-09-01-content-design-system/overview.md)).
  Neither owns the other: a body component never paints a *page* header or a
  second `h1` (a card's own `<header>` heading row is sectioning content, not
  a screen header), and the header never lays out content. Where a screen's
  loading state is a skeleton frame rather than a sentence (§14), it keeps
  that markup and `QueryState` is left with the error and empty lines it
  exists for.
- Pinned by `admin/test/screen-header.test.ts`: the SSR shape (one `h1`, the
  doorway at a screen with a parent and the menu at a root, the optional
  slots), `document.title`, the posted message's six fields, and the source
  gates — `AdminPageHeader` and `MobileSectionHeader` do not exist, nothing
  imports or renders them, and no file under `admin/src/pages/**` paints a
  `<header>` of its own.

### One descriptor on web and native phones — **built**

`ScreenHeader` declares the bar through `useScreenBar`. Its default screen role
owns one `h1`, screen-title publication and document naming. `role="panel"`
uses `h2`, publishes over its layer and leaves the document title to the screen.
The six former direct native-header publishers use that same component.
Stage-only panels publish in their stage; an owning column may declare
`ownsScreen` for a route whose only header lives in that column.

On native iPhone and Android `single` layouts, `useNativeScreenBar()` hides the
web bar. The heading stays `sr-only` for settle focus and announcement. A plain
subtitle travels in the descriptor; rich `subtitleContent`, tabs, title inputs
and custom React controls stay in the page. On `split` the column headers
remain web controls; the native top row renders the reserved shell descriptor.
Phone browsers and desktop use the web renderer over that same data.

A root's team leading replaces the visible title lane. Its descriptor declares
Recents, Alerts and account; Focus appears only on the Channels menu. The web
renderer draws named icons from the registry, and the native renderer uses the
package's Material mapping. `ScreenHeader` separates callbacks from the wire
once, and both renderers dispatch through the resulting handler map.

The contract and constant-height invariant are in
[the native shell contract](native-shell.md) §10. The standalone contract is
[`packages/screen-bar/schema/screen-bar.json`](../../packages/screen-bar/schema/screen-bar.json).

### Help and chat

`ScreenHeader` owns the one trailing assistant action on every screen. Page
rails contribute `onOpen` through `HelpRailLayout`; they do not draw body or
tab-row Help buttons. An enabled site agent supplies Chat on screens without
written guidance, and Help and chat on screens with guidance. The shared
measured overflow moves the action into More when the title bar is narrow.
The same descriptor carries its callback to native screen bars. Inbox and
connected mail keep their shared header on desktop as well as phones; their
list/reader headings are subordinate to that owning title.

### Ordinary visible Back controls

`ScreenHeader` preserves each page's existing visible Back affordance. Its
ordinary wide and phone controls dispatch the same resolved Back as native
hardware and swipe: browser predecessor when valid, then the registry fallback.
The label describes that resolved destination. Explicit local flow and panel
owners retain their supplied action and label; outside the shell a supplied
action remains usable when no resolver exists.

Connected mail compose declares an origin parent with an account fallback.
Replying from a phone thread returns to that thread, then its chat origin; a
cold compose link returns to the account while preserving account filter and
page-size state. The phone account owns the message list; reading owns its
separate thread route. Split layouts retain the list and reader together.

Generated document receipts use `/knowledge-base/spaces/<spaceId>?pageId=<pageId>`.
Existing `/knowledge-base/pages/<pageId>` bookmarks replace their route with
Knowledge's shared `?pageId=` intent. The ordinary authorized lookup resolves
the current home, so a saved chat link also survives moving the document.
Like the landing redirect, this resolves outside the shell: a redirect has no
screen for the navigation stack to retain.
The root directory clears the prior selection on entry; it preserves the
authorized page-only intent's subsequent document selection.

### Documents and folder paths

Docs records its drill path at `/knowledge-base/spaces/:spaceId/items/:ancestorId/.../:pageId`.
Each folder and the selected document is part of the URL. Project Docs retains
`/projects/:projectId/docs/spaces/:spaceId/items/...`; agent homes retain
`/knowledge-base/agents/:agentId/items/...`. Stable IDs survive title changes.
The shared Finder restores the leaf and resolves its current ancestors from the
entitled space listing, replacing stale ancestry after a move. Reload and browser
Back/Forward restore the same folder or reader. These paths keep the owning
screen's identity: the existing nested stages still own phone motion and Back.
Old `?pageId=&spaceId=` and `?folder=` links upgrade to the durable path.
An in-pane exit to an ancestor replaces the current detail entry, because these
Finder panes share one registered screen and a cold link has no known folder
predecessor to pop. Browser Back after closing never reopens the closed document.
On phones, item-path changes inside the same space, agent home or project space
retain the Finder's stage order. The routed selection opens and closes those
stages; changing the owning space or agent releases them as a sibling route.
Legacy page intents resolve the entitled ancestor chain before opening the
reader, so a phone's folder stages are beneath the document from its first render.
Seeded Knowledge directory pages retain their browser; only the addressed Docs
owner activates its document stage from the shared selection.

Document query intents wait for the shared deferred strip to commit before
replacing the directory address with its canonical item path. The intent hook
exposes `pending` for this ordering; a canonical upgrade cannot race the strip's
old pathname. If an item is missing from a still-fresh visited directory, the
shared document restoration re-reads that entitled list once per arrival. A
refused read keeps the document closed and uses the existing query error state.


### Mention alert arrivals

The bell and Alerts page use the same alert link: the conversation's canonical
reply-root address plus `?messageId=` for the exact mentioning message. The
owning feed consumes that intent, loads older pages until the message is
available, expands its date group, releases the bottom pin and scrolls it into
view. A five-second accent background and leading rule identify the message,
including with reduced motion enabled. A repeated click starts a new arrival;
the channel feed never highlights behind an open reply panel. Reopening the same
root cancels any pending close animation so it cannot override the arrival.
Both alert surfaces commit their router navigation synchronously: React must
observe the new arrival before an outgoing close timer can run.

Agent-card alerts record the posting agent. Existing alerts with a missing actor
resolve it from their linked message at read time; names are never copied into
alert metadata. Human alert names use the shared organization-person lookup:
UOA's bounded live directory in SSO organizations, local names only in unbound
installs. This repairs the alert read path without adding an identity store or
requiring an alert-data migration. Deleted or inaccessible roots retain the
conversation panel's unavailable state.

Missing or deleted target messages show a translated unavailable notice; a
failed older-page read asks the person to open the alert again. The local
headless `pnpm --filter @nessie/admin test:e2e:conversation-ui --mentions-only`
journey checks named alerts, failed-page retry, paginated replies, collapsed dates, repeated
arrivals, duplicate roots in two panes and desktop/phone screenshots.
