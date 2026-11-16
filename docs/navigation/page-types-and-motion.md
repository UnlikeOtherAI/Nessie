# Page types, containers and motion

Chapter of [Navigation — how it is done](overview.md). §1–§3: the closed set of
page types every screen belongs to, why a stack container never scrolls, and
the one motion spec every push and pop runs.

## 1. Page types

Every screen is exactly one of six types, and the type is the vocabulary the
shell and the native bridge read from — the classification `navigation/screen.ts`
publishes, and the eligibility `PhoneNavigationLayer.tsx` checks for
pull-to-refresh (§13). It is **declared**, not inferred: every route names its
own in the surface registry (§4). Direction (push vs. pop) is decided from
`depth` alone, and a sibling swap (channel A → B) from `identityOf`/`keyScope`
rather than from the type — see the table below for what each type actually
changes. **Built** (step 3) for the five route types; Overlay, and the
state-driven stages that register as Nested details, arrive with steps 6 and 8.

| type | what it is | motion | Back |
| --- | --- | --- | --- |
| Root | a section's home (Channels, Projects, Knowledge, Admin, Search) | none | none; shows the menu |
| Detail | a screen with one parent | push / pop | to its parent |
| Nested detail | a push from a Detail (info → members → add; folder → document) | push / pop | to the previous stage |
| Tab host | a Detail whose sections swap in place | none (pill only) | leaves the host |
| Flow | a full-screen form or wizard; a screen on phones, a panel on split layouts | push / pop or open / close | closes the flow |
| Overlay | modal, sheet, popover, card | open / close | closes the overlay only |

A sibling swap (channel A → B) is a Detail whose identity key is unchanged and
never animates. A tab is never a history entry. A route that only forwards to
another one is not a screen at all: it carries `type: 'redirect'`, so it is
listed (the totality gate needs it, and the tab bar stays lit for the frame it
exists) but never classifies, never animates and never owns a Back.

### Tab hosts — **built** (step 7)

Fifteen in-page strips used three state models: component state, a URL search
param, and the project's seven route entries. They are now one model —
`admin/src/navigation/useTabParam.ts`:

```ts
const [tab, selectTab] = useTabParam('tab', CHANNEL_TABS, 'messages')
```

A conversation's Details keeps its section in `section`, beside the
conversation's own `tab`, so choosing How agents respond preserves the
channel's current `tab` and survives closing Details, reopening it or
reloading. People is the one section that is a route (`/info/members`),
because Add people is a screen over it; switching to or from it replaces the
entry exactly as a tab change does.

It reads the param, validates it against the strip's own values (an unknown or
absent value reads as the fallback, so an old bookmark degrades to the tab the
host opens on rather than a blank panel), and writes with
`setSearchParams(…, { replace: true })`. So a tab is **linkable and
refresh-safe but never a history entry**, and Back leaves the host. Every
other search param and the entry's `state` are carried over, so two strips on
one page cannot overwrite each other. Selecting the fallback deletes the param
rather than spelling out the default. No page keeps a tab in `useState` any
more, and nothing new may.

`fallback` is also the seam for a remembered preference: a host that stores its
last choice passes the stored value as the fallback and writes its store beside
`selectTab`, so the URL wins when it names a tab and the preference decides when
it does not. Three hosts do that — the knowledge view-mode cookie, the apps
filter (`localStorage`) and the agents scope (the session ledger). Each reads
its store **once per mount**: a fallback that moved after every write would
chase the param-deletion rule.

A data-driven strip passes its own values as the fallback and gets the same
degradation for free: the agent's-screen viewer hands `useTabParam` the ids of
the tabs its cloud browser currently has open, so when the agent closes the tab
being watched the param no longer validates and the viewer snaps back to the
first one instead of pointing at a dead frame.

Degrading is wrong in one place: a strip whose value is the **target of a
write**. People's scope switch (`useAdminScope`,
`?scope=organisation|team:<id>`) must not show the organisation's roster under a team the address
names but the viewer may not open, so `useTabParam` also returns what the
address itself names — its third element, `null` when it names nothing — and
the switch treats a value it does not offer as an error on screen. Where the
organisation is not the viewer's, the team they land on is written into the
address with a replacing redirect before anything is shown under it. A page
may hand over its choices before all of them have loaded (`complete: false`):
People's organisation choice needs only the organisation summary, so its roster
does not wait for the team list; only a usable choice the address names
resolves early, and a landing or an unknown team waits for the full list. The
rules are in [`docs/standards/scoped-settings.md`](../standards/scoped-settings.md).

The exception is a strip that is a **form field** rather than a section of a
screen. Six today: the app-connect and app-secret scope choosers, and the
in-thread approval gate's Approve/Reject, whose answer is submitted and thrown
away (a feed renders one approval gate per pending approval, so a single param
has nowhere to put N independent answers and would outlive the thing it
decided) — plus the create-team dialog, the member-invitation dialog, and the
organisation appearance form's Light/Dark choice, three more of the same
shape. Each keeps `useState` with its own comment saying so where it stands.
`admin/test/tab-param.test.ts` holds the list of record — which only ever
shrinks.

| host | param | values |
| --- | --- | --- |
| a conversation (`useChannelTab`) | `tab` | `messages` · `files` · `agent` · `to-dos` · `triggers` · `automations` · `agents` (as the conversation offers) |
| Agent Store (`AgentStorePage`) | `view` | `browse` · `yours` |
| an agent listing (`AgentListingPage`) | `tab` | `about` · `inside` · `checks` · `versions` · `manage` (as authority allows) |
| an app (`AppDetailPage`) | `tab` | `about` · `connect` · `accounts` · `agents` · `manage` (as the app offers: Accounts once an account is connected, Manage for an organisation's administrators) |
| a computer (`ComputerPage`) | `tab` | `overview` · `agents` · `people` · `sessions` · `activity` |
| the Computers home (`ComputersHome`; Admin › Computers, Your computers) | `tab` | `install` · `cli` (while a terminal install is published) · `computers`; its terminal's own strip (`InstallTerminal`) writes `system`: `homebrew` · `apt` · `dnf` |
| Automations (`AutomationsPage`) | `tab` | `triggers` · `batch-jobs` · `workflows`; a change clears the list's own search, filters, selection and page |
| Security (`SecurityPage`, at `/admin/security` and `/settings/security`) | `tab` | `keys` (default) · `programs` · `devices`, and in Admin `sso` · `audit` for the organisation's administrators; a change drops the audit log's filters and page and Access keys' `status` |
| Security's audit log (`AuditLogPage`) | `outcome` | `all` · `success` · `denied` · `error`; a change drops the list's page. Its other filters (`actor`, `action`, `from`, `to`, `team`, `project`) are plain state params beside it |
| Admin › Organisation (`OrganizationPage`) | `tab` | `profile` · `appearance` |
| a team (`TeamPage`) | `tab` | `general` · `overrides` |
| People (`useAdminScope`) | `scope` | `organisation` · `team:<id>` as the page's API gates allow the viewer, the rest listed disabled with the reason; it offers every team to the organisation's administrators and the teams they are in to anybody else (`GET /api/people?team=` reads any of them, not only the working team), and a change clears its roster's `tab` and page. AI models, Company connections and Keys have no such param: each is one page for the organisation and the working team |
| Keys and Saved keys (`SecretsPanel`) | `status` | `active` · `revoked` |
| Connected accounts (`ConnectionsPage`) | `tab` | `mail` · `chat` · `tickets` · `browsers` · `ai` · `apps`; an OAuth return selects its provider's tab once its notice has been consumed |
| an agent (`AgentPage`) | `tab` | `about` · `instructions` · `access` · `schedule` · `activity` · `settings`; a built-in agent offers `about` · `instructions` · `access` · `settings` |
| New agent (`NewAgentFlow`) | `mode` | `create` · `configure` |
| Apps (`AppsPage`) | `tier` | `integrations` · `all`; a change clears `filter` |
| All apps (`AppsCatalogue`) | `filter` | `all` · `installed` (default: this device's last view) |
| the agents list (`AgentsList`) | `scope` | `mine` · `shared` · `built-in` (default: the session ledger) |
| the tool registry (`ToolsPage`) | `source` | `all` · `builtin` · `custom` · `mcp-remote` · `interactive-session` |
| Usage and limits (`LocalUsageSection`) | `by`, `period` | `team` · `agent` · `person`; `week` · `month` · `year` (default: `team`, `month`) |
| Advanced › Telemetry (`TelemetrySections`) | `by`, `connectorBy` | `model` · `provider` · `channel` · `run`; `type` · `agent` · `channel` · `connector` · `operation` |
| the trigger list (`useTriggersPageState`) | `status` | `all` · `active` · `paused` · `error` |
| full-page search (`SearchPage`) | `mode` | `text` · `semantic` (default: this device's last mode) |
| a knowledge space (`KnowledgeWorkspace`) | `view` | `full` · `column` · `tree` (default: the `knowledgeViewMode` cookie) |
| an agent's screen (`AgentScreenViewer`) | `browserTab` | one per tab the agent's cloud browser has open |
| a project board (`ProjectView`) | `board` | one per board of the project (default: the project's default board) |
| project settings (`ProjectSettingsPage`) | `section` | `general` · `people` · `boards` · `fields` · `computers`; connected sources live in board settings (`tab=sources`, `source` selects the connection) |
| a conversation's Details (`useDetailsSection`) | `section` | `general` · `agents` · `notifications` · `responses` · `automations` (as the conversation offers); People is the `/info/members` route, not a value |
| the members roster (`MembersRosterPanel`) | `tab` | `active` · `pending` · `deactivated` · `automatic` (as the org offers; on a team's roster only for the working team, whose rules its routes read) |
| the local roster (`LocalPeopleRoster`, an install with no sign-in provider) | `tab` | `active` · `deactivated` |
| connected mail (`ConnectedMailPage`) | `filter` | `all` · `unread` |

A conversation offers a different half of that list depending on what it is.
Messaging one agent is a conversation with a subject, so it carries that
agent's own sections — **To-dos** and **Triggers** — each built from the very
components `/admin/agents/:id` renders (its To-dos tab, its Triggers tab's
list, whose address there stays `?tab=schedule`). Who the agent is, what it may use and how it is set
up are on that page alone, and the conversation's header opens it: one icon
action, **Open agent page** (`agentPageHeaderActions`), in the bar where it
fits and under More where it does not. A channel carries the room's sections instead —
**Automations**, and an **Agents** roster whose rows open `/admin/agents/:id`. The
two sets are deliberately exclusive: an agent-shaped section on a channel has
no single subject, and a roster of one on a DM is the shared-tab mistake that
put a "create an agent" card in a private conversation. `useChannelTab`
decides both from one `resolveConversationAgent`, and holds `?tab=` unchanged
until the channel, agent and Personal-Assistant reads have landed — otherwise
a deep link to a conversation's To-dos is rewritten to Messages before the
facts that justify it arrive. The agent reads are two: `GET /api/agents` omits
every system-managed row, so a global agent (the Agent Designer, the Dashboard
Designer) arrives only with the `scope=all` read, and
`useChannelPlaceableAgents` reports that one as `systemAgentsPending`. Leaving
it out reset a Designer DM's `?tab=` to Messages on every reload.

The conversation had an **Agent** section (`?tab=agent`) until 2026-11-10. It
repeated the agent's page: identity, instructions and tools. An old link to it
names no section now, so `useTabParam` reads it as the section the
conversation opens on, without a redirect (`RETIRED_CHANNEL_TABS`). What the
section said on a built-in agent's own home DM — the conversation is the
reader's alone, and the agent works there with their permissions — is one
sentence in the note on that agent's About tab (`BuiltInAgentNote`). A
person's own assistant is added to a direct conversation with one agent from
Details › People, since such a conversation has no Agents section.

A named param is used wherever `tab` would collide: `status` on Keys and Saved
keys because it narrows the list rather than switching a section, beside a
host that may own `tab` or `scope` for its own strip. An agent's page uses
plain `tab`: the quick-view sheet over a conversation that owns `?tab=` is a
summary with "Open agent page", not a second copy of the strip, so the
`agentTab` param that kept the two apart is gone. A strip that narrows a
list (`role="radiogroup"`) uses the same hook — `filter`, `scope`, `source`,
`status` are filters, not panel switches. A host whose tabs each carry their
own list state passes `useTabParam` the params that belong to a tab
(`{ clears: [...] }`), and a change drops them in the same replace, so one
tab's `?search=` never narrows the next tab's list.

**Projects keep seven routes.** `/projects/:id` and its `/board`, `/backlog`,
`/insights`, `/docs`, `/dashboards`, `/settings` siblings stay real routes so
each is linkable. A project's computers are a section of Settings, not a route
of their own. `/projects/:id` is the project's one Overview: the Channels
sidebar opens it too, so a push from a conversation pops back to that
conversation by §8's origin rule, while a cold link falls back to the
Projects list, the row's declared parent. The sections are chosen in one place — the Projects sidebar
draws them as the project's subpages, from the single list in
`navigation/project-sections.ts`; the project header carries no section
dropdown. A section link inside the project already on screen navigates with
`replace`, so Back leaves the project instead of walking the sections a reader
passed through; arriving from another project is a real push. The registry
folds all seven into one `tabHost` identity and they render the same element,
so React reconciles one `ProjectView` across them: the switch swaps the section
without remounting the page or animating a layer.

The one section that holds a list is Board. A project's boards are tabs of that
one screen — the choice rides in `?board=` written with `replace`, and the
default board drops the param — so the sidebar draws them as rows *under*
Board rather than as routes, and Board itself softens to the parent while one
of them is selected. Every open/closed state of that tree is remembered:
the two section headers, which projects have their sections open, and which
projects have their boards open.

**Board administration lives in Settings.** A project's boards are listed in
Settings › Boards (`/projects/:id/settings?section=boards`), which the working
board's Configure menu opens: Board settings… falls back to it when no board
is selected, and New board… adds `&create=board`, a one-shot intent that opens
the create dialog over the list and leaves the address.
`/projects/:id/boards/:boardId/settings` is one board's settings, with
`?tab=general|columns|watchers|labels|types` selected through `useTabParam`. It is
reached from the list, from the board and from a board just created, so its
row is `parent: 'origin'`: Back returns to whichever opened it, and a cold link
falls back to the project's Settings. There is no board directory route and no
redirect from the old addresses.

**Transient radio strips are not tab hosts.** A compact form choice may render
the shared `TabBar` in `radiogroup` mode so it gets the same sliding selection
pill and keyboard behaviour without becoming a URL-backed page section.
`ChoiceGroup` is that form wrapper; its card variant remains a native radio
field. The scope choice in `AppConnectDialog` and the key scope in
`AppSecretDialog` are answered once and submitted, so a URL param would
outlive the dialog and collide with the tab of the page it was opened over.
The top-bar search overlay's mode likewise stays a device preference because
the overlay floats over whatever route the reader is on.

Pinned by `admin/test/tab-param.test.ts`: the hook's three promises under a
`MemoryRouter`, the project switch's `replace` and single mount, the host/param
table above, and a source gate over `git ls-files` that fails when any file
rendering a `<TabBar` keeps its value in `useState` (allowlist: the two dialog
form fields, and it only ever shrinks).

## 2. Stack containers never scroll — **built** (step 1)

The navigation stack's containers are `overflow: clip`, never `hidden`:
`.phone-navigation-viewport`, `.phone-navigation-screen`, the shell's `main`,
and the column-browser wrapper. A hidden-overflow box is still a scroll
container, so any `scrollIntoView()` or `focus()` inside a screen that is
parked off to the right during a push scrolls it sideways; the transform
animation then runs on the compositor with that stale offset and the screen
lands short of its resting place until the next layout clamps it. That was
the bounce. The page scroller itself stays `overflow-x: hidden; overflow-y:
auto` (a `clip` axis computes to `hidden` beside a scrolling axis).

A **full-height surface** — a screen with a fixed header and bottom-anchored
composer or pagination row and a scrolling region between them, including
`SettingsPanel` and `PageBody` list pages, the chat conversation, or a project board with its horizontal viewport and vertically scrolling columns —
is the exception: it owns its own inner scroller, so the page scroller must be a
non-scrolling flex column it can fill rather than a block scroller its
`flex-1`/`h-full` column collapses inside (which floats the composer up under
the last message with a gap below). A row declares this with
`fillsViewport: true`; `RoutedScreen` then adds `.phone-navigation-page--fill`
(`display: flex; flex-direction: column; overflow: hidden`, with the surface
host's `min-height` zeroed so the inner feed scrolls rather than growing the
column). It is only meaningful on `single` — `split` already bounds the detail
column — and is never inferred from a breakpoint. Every route that renders
a full-height page declares this flag, including its cold-link and settings
mirror routes. Pull-to-refresh checks the inner scroll owners between the
touch target and route shell, so pulling inside a scrolled list cannot refresh
the page.

A contextual tab root is another page with an inner scroll owner: its sidebar
list. `phoneTabRootHasContextualList` gives its page
`.phone-navigation-page--contextual`, which clips the outer page so an edge
swipe cannot scroll its work-surface background behind the sidebar. The list
itself remains scrollable. The iPhone shell omits its page-level tab-bar end
spacer on these roots and gives the list its own bottom clearance. Each root
list declares `data-phone-root-scroll`; pull-to-refresh listens there, so a
gesture in a list that is partway down does not refresh the whole page.

Consequences for page code:

- `TabBar` scrolls its own track (`track.scrollLeft`) and never calls
  `scrollIntoView`. Nothing else in a screen may call `scrollIntoView` from a
  layout effect either.
- A focus call that runs on mount uses `focus({ preventScroll: true })`.
- Pinned by `admin/test/phone-navigation-transition.test.ts` ("stack
  containers clip rather than hide"). Reproduction of the defect:
  `done/2026-09-01-navigation-motion-system/repro.mjs`.

## 3. Motion — **built** (step 2)

Edge Back uses Ionic Core's public `createGesture` API on iOS and Android.
Recognition and pointer lifetimes are Ionic's; eligibility, release thresholds,
Back and screen poses remain this framework's. Finger tracking writes the two
visible layer transforms and scrim once per frame without React state updates.
The resting current layer keeps an identity transform so fixed descendants
retain their containing block when motion starts or stops. A swipe's animation
holds its final pose until React has committed the route or stage Back.
The single layout disables horizontal browser overscroll navigation on the
document, so browser history cannot race the stack's interactive Back.
See the [framework and license review](mobile-navigation-review.md).

One spec, `admin/src/navigation/motion.ts`:

- `NAV_MOTION`: 300 ms, `cubic-bezier(0.22, 1, 0.36, 1)` (control points
  inside [0, 1], so it cannot overshoot), parallax 0.28, a 120 ms floor for a
  settle. `OVERLAY_MOTION`: modal 150, popover 120, drawer 250, card 200 ms
  (declared; the overlay primitives adopt them in step 8).
- `runStackTransition({ top, bottom, direction, progress, reducedMotion })`
  is the **only** thing that moves a navigation layer. It animates the two
  layers on the Web Animations API from exactly their current transform to
  the end poses, scaled to the travel that remains, and resolves `finished`
  when the top layer arrives. A route push, a route pop and a released edge
  swipe all call it; nothing else may animate a `.phone-navigation-screen`.
- Reduced motion is 0 ms through the same path: the transition still runs,
  settles and commits.
- `ZOOM_MOTION` + `runExpandTransition({ element, from, reducedMotion })` is
  the third kind: a screen that **grows out of the thing that opened it** — a
  dashboard tile on a project's Overview becoming that dashboard full screen.
  It does not move a navigation layer and is not a second way to push one: the
  route change is the ordinary one, with its own registry row, its own Back
  and its own ledger entry. It only says how the arriving screen *appears*, so
  it runs on `split`, where nothing animated before; on `single` the stack
  already slides the push and a second animation over it would be exactly the
  second mover this rulebook forbids.
  The origin rectangle travels in `location.state`, and the arriving screen
  **spends it** — replacing the entry once the growth lands — because Chrome
  restores a history entry's state on reload and a replay would zoom out of a
  tile that is not on screen. Spending it immediately instead cancels the run
  through the effect's own cleanup, one frame after starting it.
  Scale comes from width alone: a tile and a page rarely share an aspect
  ratio, and scaling the two axes differently stretches the type inside for
  the length of the animation. Reduced motion is 0 ms through the same path.
  A browser case (`desktop-project-dashboard-tile`) polls for the run from the
  moment of the click rather than sampling after it — 260 ms later the run has
  finished and left `getAnimations()`, so a single late read proves nothing.
- `styles.css` declares only the **static poses** (`--forward-ready`,
  `--underlay`, `--current`, …) and mirrors the numbers as `--nav-duration`,
  `--nav-easing`, `--nav-parallax`, `--nav-shadow`. There are no
  `@keyframes phone-navigation-*`; `admin/test/navigation-motion.test.ts`
  pins the tokens equal to `NAV_MOTION` and
  `admin/test/phone-navigation-transition.test.ts` pins the keyframe count at
  zero.
- Tests: the JSDOM harness (`admin/test/support/phone-navigation-viewport-harness.ts`)
  supplies a fake `Element.prototype.animate` timeline on real timers, so a
  transition is driven to completion by the animation's finish, not by the
  viewport's fallback timer.
- The blanket `prefers-reduced-motion` CSS rule stays as the baseline for
  non-navigation CSS motion; navigation reads the query in JS.
