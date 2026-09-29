# Publishers and renderers

Chapter of [Unified screen bar](overview.md). Who declares a bar, how the
stack's rules keep holding, and what each host draws from the descriptor.

## The web inventory

This is the migration surface. Every component below draws screen-level top
chrome today; the "after" column is where it lands.

| component | today | slots a plain descriptor cannot carry | after |
| --- | --- | --- | --- |
| `components/shared/ScreenHeader.tsx` | the one screen header (`h1`, doorway, `document.title`, bar publish :145-152; native branch :176-230) | `eyebrow`, `leading` node, rich `subtitle`, `tabs`, `titleInput`, `custom` actions (:183-227) | the one renderer, with `role` |
| `components/shared/ResponsivePageHeader.tsx` | the measured lane behind it; also the Knowledge floating `actionBar` (:257-328) and section bars via `titleTone="section"` | `titleAside` (:349, 439), `below`, `heading` | draws `BarItem[]`; keeps `actionBar` and the section tone |
| `layouts/admin-shell/TopBar.tsx` | desktop global bar: history, recents, search, bell, account on mobile layout (:39-101) | drag regions for Tauri (:55-61, 87-95) | unchanged — shell chrome, not a screen bar |
| `layouts/admin-shell/MobileWebHomeHeader.tsx` | phone-browser root header: team, recents, bell, account (:14-29) | — | deleted in B1; the root's `ScreenHeader` draws the same items |
| `ShellStateContext.tsx` `HeaderAccountMenu` | account trigger injected into every phone-browser header (:41-47; `ResponsivePageHeader.tsx:148, 434`) | — | deleted in B1; the shell's `account` item is in the root descriptor only |
| `browser-cloud/AgentScreenPanel.tsx` | two hand-rolled `<header>`s (:178-197, :226-251); publishes title, Back, a fullscreen toggle (:147-164) | — | `ScreenHeader role="panel"` |
| `agents/conversations/AgentConversationsPanel.tsx` | `<header>` with an avatar and `h2` (:124-143); publishes title and Back (:107-111); loses the avatar when hidden | avatar → `leading` | `ScreenHeader role="panel" leading={…}` |
| `dashboards/DashboardWorkspacePanel.tsx` | `<header>` with `h2`, revision subtitle, Edit/Done (:131-173); publishes :93-112 | — (the revision line is a string) | `ScreenHeader role="panel" subtitle={…}` |
| `channels/thread-panel/ThreadReplyPanel.tsx` | `<header>` with `h2` and a channel-label line (:258-289); publishes hard-coded English (:239-243) | — | `ScreenHeader role="panel" subtitle={…}` with `t()` |
| `knowledge/KnowledgePane.tsx` | `ResponsivePageHeader` with `titleAside`, `below`, stage Back (:69-76); publishes only when it is a stage (:49-54); bottom `actionBar` (:78-80) | `titleAside`, `below` | `ScreenHeader role="panel"` with `active={isStage}`; `actionBar` unchanged |
| `shared/column-browser/ColumnBrowserColumn.tsx` | three shapes: `ScreenHeader` for a `screen` column, a section `ResponsivePageHeader`, an `h3` bar (:254-294). A stage column publishes `actions: []` (:245-250), so nothing of it reaches the native bar; the row it keeps under that bar (:256-262) renders `ColumnHeaderActions`, which draws button-kind actions only (`isButtonAction`, :147-167), so a menu or toggle on a pushed stage column has no home on the iPhone | `leading` | `ScreenHeader role="screen"` for column 0, `role="panel"` for a stage column, actions published in full |
| `channels/details/ConversationDetails.tsx` | `ScreenHeader` with `eyebrow`, `tabs`, an add-people primary (:135-156) | eyebrow, tabs stay with the page | unchanged |
| `channels/ChannelHeader.tsx` | `ScreenHeader` (:229-244) with compact icon actions, `pressed`, a `link` call, a `barIcon` tool doorway (`chat-tools.ts:186`) | — | icons become names (B1) |
| `agents/page/AgentPageHeader.tsx` | `ScreenHeader` with an avatar editor as `leading` and `AgentIdentityBlock` as `subtitle` (:95-112) | both stay with the page | `subtitleContent` |
| `projects/ProjectPageHeader.tsx`, `pages/project/ProjectView.tsx` | `ScreenHeader`; board actions with `custom` + `pinned` (`ProjectView.tsx:280-298`), menus with `note`, `separator`, `checkbox`, `detail`, `menuStyle: 'sidebar'` (`board-type-filter-action.ts:63-68`) | `custom` stays with the page | menus travel whole (entries carry separators and notes) |
| `workflow-designer/WorkflowDesignerHeader.tsx` | `ScreenHeader` with `titleInput`, a status `eyebrow`, `flowOwnsBack` (:105-122) | `titleInput`, eyebrow stay | unchanged |
| `workflow-designer/WorkflowToolbar.tsx` | `ResponsivePageHeader titleTone="section"` (:47) — an `h2` section label inside the page | — | unchanged; out of scope, as the 2026-09-05 plan ruled |
| `knowledge/finder/DocumentsFinder.tsx`, `finder-toolbar-actions.ts` | `ScreenHeader` on `split` (:509-518), the toolbar riding the root column on `single` (:361-370, :416-440); menus with `menuStyle: 'sidebar'`, a `toggle` (:234-243), a compact settings action | — | the Docs root's New/Sort become root items; the `rootKeepsToolbar` exception is deleted in A |
| `shared/SettingsPanel.tsx` | `ScreenHeader` with `eyebrow`, `subtitle`, `tabs`, a footer (:72-80) | eyebrow, tabs stay | unchanged |
| `pages/ConnectedMailPage.tsx` | four `ScreenHeader`s; a string `subtitle` (:280-289) | — | the subtitle travels |
| `pages/SearchPage.tsx`, `pages/AppDetailPage.tsx`, `pages/comms/CommsDashboardPage.tsx`, `pages/settings/ConnectionsPage.tsx` | `ScreenHeader`; `custom` actions holding a `<select>` and a form (`CommsDashboardPage.tsx:106-136`, `ConnectionsPage.tsx:121-136`) | `custom` stays with the page | unchanged |
| `layouts/admin-shell/NativeSearchOverlay.tsx`, `TopBarSearch.tsx`, `topbar-navigation.tsx`, `AlertsBell.tsx` | the iPad search overlay, the search field, the recents control, the bell | — | the bell and recents become items a root and the shell row declare; the search field stays a shell control |
| `layouts/admin-shell/SidebarRail.tsx` | the desktop rail: team switcher (:75), Focus as an inline SVG moon (:112-132, the path at :127-130), account (:150) | — | unchanged in place; its moon becomes the shared `FocusModeButton` over `<Icon name="moon">` in B1 |

Thirty-nine files under `admin/src/pages` pass `actions=` to a header and
twenty-two annotate `PageHeaderAction[]`; none of them changes shape in A. Pages
keep authoring `PageHeaderAction[]`; `ScreenHeader` converts once. Their
`icon` values become registry names in B1, in one pass.

## Who publishes

### One hook

`useScreenBar(bar: PublishedBar, options: { active?: boolean; layerKey?: string })`
in `admin/src/navigation/useScreenBar.ts` — today's `useScreenBarPublisher`
(:23-36) under the name every screen will read, with `useNativeBarHeader`
(`navigation/useNativeBarHeader.ts`) deleted in A. It keeps both halves of the
existing contract, because both were paid for: publish after **every** render
so handlers point at this render's closures, remove **only on unmount** so a
re-rendering page header never climbs over the overlay above it
(`screen-bar.ts:100-133`). `PublishedBar` is `{ bar: ScreenBar; onBack; handlers }`,
built by `toPublishedBar(props, shell)` in `components/shared/screen-bar-actions.ts`
(today's `toScreenBarActions`, :98-118, widened to the whole header).
`layerKey` defaults to the layer from context (`ScreenBarLayer.tsx:54-56`);
the one caller that passes it is the shell row, which stands outside any
stack layer and names the reserved `shell`.

Exactly three files call the hook: `ScreenHeader` (every screen and panel),
`NestedStage` (a stage's fallback, `NestedStage.tsx:153-161`) and
`AdminShellLayout` (the shell row). That is the source gate's job:
`admin/test/screen-header.test.ts` replaces its `PUBLISHERS` list (:345-352)
with the rule that `useScreenBar(` appears in exactly those three files, and
that only `AdminShellLayout` passes `layerKey`.

### `ScreenHeader` declares every bar

`ScreenHeader` gains one prop, `role: 'screen' | 'panel'` (default `screen`),
and its native branch stops being iOS-only.

- `role: 'screen'` is today's header: the `h1` (the settle focuses it,
  `navigation/settle.ts`), `publishScreenTitle` for `document.title` and
  `nessie:screen` (`ScreenHeader.tsx:111-114`), and the bar. The leading
  control is decided as now — `flowOwnsBack && onBack` wins, else the
  resolver's answer (:121-125) — but declared as `leading: { kind: 'back' }`
  rather than derived natively from "is there a Back". At a tab root
  (`isPhoneTabRoot(pathname)`, `navigation/phone-navigation.ts:36-37`) the
  leading control is `{ kind: 'team', label }` and the trailing items are the
  page's own followed by the **shell items**.
- **A `team` leading owns the title lane, on every host.** The root's
  `ScreenHeader title={sectionName}` still names the screen — the `h1`, the
  browser tab, `nessie:screen` — but no renderer draws that title or a
  subtitle beside a team lane: the web root header draws the team switcher
  where the title would stand and keeps the `h1` `sr-only`, exactly as the
  native root band does today (`NativePhoneHeader.tsx:152-177`) and as
  `MobileWebHomeHeader` does (no heading at all, :14-29). The section's name
  is one tap away on the tab bar; drawing it twice was never the ask.
- `role: 'panel'` is an `h2` inside a screen — the four full-screen panels, a
  Knowledge pane, a column-browser stage column. It never touches
  `document.title`, never renders the doorway, and publishes over its layer so
  the within-layer stack (`screen-bar.ts:17-21`) puts it above the page's own
  header while it is up and hands the bar back when it closes. The three
  full-screen overlays are why that stack exists (2026-09-05 plan §5.1); the
  mechanism is unchanged, only the publisher is now the shared component.
- **Shell items** come from `ShellState` (`layouts/admin-shell/ShellStateContext.tsx:11-15`),
  which gains `shellItems`: the four items with their handlers, built once in
  `AdminShellLayout` beside today's `showHeaderAccountMenu` (`AdminShellLayout.tsx:199`)
  — `recents` (a `menu` whose entries are the recent channels, icon
  `history`), `alerts` (a `button`, icon `notifications`, `badge` from
  `useAttentionSummary`), `focus` (`checked` from `useFocusMode`) and
  `account`. **Which root carries which is one pure function,**
  `shellItemsForRoot(rootPath)` in `layouts/admin-shell/shell-items.ts` (new):
  `recents`, `alerts`, `account` at every tab root, and `focus` at `/channels`
  alone — Ondrej's rule that Focus stays on the phone as it is today and
  lives only on the Channels page. `ScreenHeader` reads it with
  `getPhoneTabRootPath(pathname)` (`phone-navigation.ts:47-48`) and appends
  the named items after the page's own, so no page knows about them and no
  renderer hard-wires them; because one descriptor drives every host, the
  phone browser's Channels root shows the moon for the same reason the
  iPhone's does. They are appended at a root **only where the shell has no
  global row of its own** — the layouts where `hideTopBar` is true and the
  layout is `single` (:187) — because on the desktop the rail holds them
  (`SidebarRail.tsx:75, 112-132, 150`) and on a tablet the shell row does;
  on those `split` layouts the rail's moon and the shell row's `focus` stay
  where they are today. `showHeaderAccountMenu` and `HeaderAccountMenu` are
  deleted with `MobileWebHomeHeader` in B1, when the item renderer exists to
  draw them: the phone browser's root header is then the root's
  `ScreenHeader`, drawn by the web renderer from the same descriptor the
  iPhone receives. One control, one home.
- **The contextual-list roots** (`/channels`, `/comms`, `/admin`, `/settings`,
  the Knowledge root; `phoneTabRootHasContextualList`, `phone-navigation.ts:42-43`)
  render `ScreenHeader role="screen" title={sectionName}` from
  `PhoneContextualRoot` (`layouts/admin-shell/PhoneContextualRoot.tsx`), which
  today publishes an empty bar (:8, 11). In A that header publishes
  `leading: team` with the page's items and the shell items, and stays hidden
  on the phone browser until B1's item renderer draws it there — the
  `MobileWebHomeHeader` it replaces is deleted in the same tranche. The Docs
  root's New and Sort join the root's items; the `rootKeepsToolbar` branch
  (`ScreenHeader.tsx:140-157`) and the `nativeRootToolbar` leading rule
  (:157, 243) are deleted in A.
- **Where the web hides its bar** is one predicate, `useNativeScreenBar()`, in
  `navigation/mobile-shell.ts` beside `useNativePhoneApp` (:42-46):
  `useNativePhoneApp() && layout === 'single'` — a native phone shell, iPhone
  or Android, whose content region is one stack. The shell's platform and
  layout decide; there is no capability flag to read, because the app and the
  admin are one contract and the shell draws what the admin hides. An iPad
  narrowed to one stack (`layout.ts:30-33`) is not a phone shell and keeps the
  web header under its top row. The same predicate gates the bridge's layer
  posts. It replaces `useNativeIOSPhoneApp() && single` at
  `ScreenHeader.tsx:101` and `useNativeBarHeader.ts:28`, both deleted in A.
  `ScreenHeader`'s hidden branch keeps the `sr-only` `h1`, the page row
  (`eyebrow`, `leading`, `subtitleContent`, `tabs`, `titleInput`, `custom`)
  and nothing else (:176-230).

### Layers, stages, overlays, transitions

Nothing in the stack changes; the descriptor rides the mechanisms §10 already
has, and this section names each so an implementer can check them off.

- **Keyed by `layerKey`.** `PhoneNavigationLayer` provides the route layer's
  key (`layouts/admin-shell/PhoneNavigationLayer.tsx:195-197`) and
  `NestedStage` provides its own, with `back` and `isStage`
  (`navigation/NestedStage.tsx:174-186`; `ScreenBarLayer.tsx:12-27`). The key
  stays `section:depth:key` (`phone-navigation-stack.ts:48-49`), never the
  route key and never a pathname, for the reasons `screen-bar.ts:1-23` gives.
  `shell` is the one key no layer provides.
- **Within a layer, a stack.** Unchanged (`screen-bar.ts:100-133`); the
  `role="panel"` publishers are exactly the entries that stack over a page.
- **A stage that draws no header** keeps `NestedStage`'s `title` fallback
  (`NestedStage.tsx:72, 153-161`), now a bar with `leading: { kind: 'back' }`.
  A stage's instance-ownership gate (:116-135) is unchanged; `active` on the
  hook is what a retained, non-owning instance passes as `false`.
- **Overlays.** A `kind: 'modal'` overlay retires the iPad list column and
  suspends the creation control through `full-bleed-layers.ts`; it does not
  touch the bar, because the bar belongs to the layer beneath and the overlay
  owns Back through the resolver (`docs/navigation/overlays.md` §7). Unchanged.
- **Transitions.** `nessie:screen-transition` is posted from the viewport's
  layout effect on `single` (`PhoneNavigationViewport.tsx:169-176`) and from
  the swipe's settle (:446-457); the bridge posts a layer's bar when it changes
  and the native reducer fills a late lane without restarting the animation
  (`native-screen-bar-state.ts:85-89`). `publishCurrentLayerKey` stays the
  bridge's only source of "which layer" (:403-407).
- **Cold start and reload.** A layer that has published nothing posts
  `bar: null`; the host draws a bare band (never the root lanes); the shell's
  `document-start` reset stays (`App.tsx:708`; `native-screen-bar-state.ts:65`).

### The default

A screen that declares nothing has no bar: the source gate already requires
`ScreenHeader` on every page, so this arises only for a stage without a
`title` (bare band, Back by swipe and hardware key — the state
`NestedStage.tsx:157-161`'s comment calls out) and for the frame before a
header mounts. There is deliberately no default title and no default leading
control: a wrong Back is worse than none.

## Renderers

One table, then each host.

| host | layout | screen bar drawn by | shell row drawn by | what the WebView keeps |
| --- | --- | --- | --- | --- |
| desktop web, Tauri | `split` | web `ScreenHeader` | web `TopBar` + rail | everything |
| phone browser | `single` | web `ScreenHeader` (root items included; the moon at the Channels root) | — | everything |
| iPhone | `single` | native `NativeScreenBar` per layer | — (tab bar below) | the `sr-only` `h1`, subtitle content, tabs, custom actions |
| Android phone | `single` | native `NativeScreenBar` per layer | — (dock below) | same as iPhone |
| iPad | `split` | web `ScreenHeader`, per column | native top row from the shell descriptor | headers and everything else |
| Android tablet | `split` | web `ScreenHeader`, per column | native band from the shell descriptor | headers and everything else |
| large-phone landscape (iOS) | `split` | web, per column | native band from the shell descriptor | as iPad |

The rule under the table: **a bar belongs to a single stack.** Where the
content region is one stack the host may own the bar; where it is columns each
column's header is the column's own and no native bar could stand for two of
them. That is `layout` (`navigation/layout.ts:23-36`), and it is also why the
bridge only ever posts screen bars on `single` (`PhoneNavigationViewport.tsx:403-407`).
The shell side of the same rule is one line: **a host draws the current
layer's bar while the admin names one, and its shell row otherwise** — the
iPad's top row, the iOS landscape lane and the Android tablet band are all
that "otherwise", and `layerKey: null` on the wire is how the admin stops
naming one ([descriptor.md → "The schema"](descriptor.md#2-the-schema)).

### The web

`ScreenHeader` is the renderer and `ResponsivePageHeader` its lane engine, as
now (`docs/navigation/deep-links-and-headers.md` §9). Two changes, both in B1:

- `ResponsivePageHeader` renders `items: ScreenBarItem[]` with a handler map
  instead of `PageHeaderAction[]`. `renderAction` (:171-253) draws an `icon`
  through `<Icon name={item.icon} size={14} />`; `account` renders
  `UserMenuTrigger placement="topbar"`; `focus` renders `FocusModeButton`
  (new, `layouts/admin-shell/`), the one moon the rail also uses from then on
  (`SidebarRail.tsx:112-132` loses its inline path, and its entry in
  `admin/test/icon-library.test.ts:32` shrinks accordingly); `team` in the
  leading lane renders `TeamSwitcher variant="mobile-header"`
  (`TeamSwitcher.tsx:258-280`), which is what `MobileWebHomeHeader` draws. The
  role classes, the measured overflow, the popover menus and the `actionBar`
  branch are untouched. `custom` actions keep their `render` and their pinned
  place in the row; they are the one thing that never goes on the wire.
- `PageHeaderAction`'s `icon: IconDefinition` and `outlineIcon: LucideIcon`
  (`page-header-action-types.ts:71-72`) become `icon: ScreenBarIcon`, and
  `barIcon` (:65) is deleted. That is one mechanical pass over the header
  producers (twenty-two annotated files plus `ChannelHeader`, `chat-tools.ts`,
  `finder-toolbar-actions.ts`, `rename-conversation.ts`,
  `WorkflowDesignerHeader.tsx`), and the icon ratchet's `ENFORCED_ROOTS`
  (`admin/test/icon-library.test.ts:21`) gains `components/shared/` when it
  lands.

The desktop shell draws no header of its own (overview → "What is there
today"), so the Tauri app is served by this renderer with no change; the
`TopBar` drag regions are outside the screen bar and stay.

### iPhone

`NativePhoneNavBar` becomes `NativeScreenBar` and draws every layer, roots
included, from the descriptor, inside the same 64pt band
(`NATIVE_PHONE_MENU_HEADER_HEIGHT`, `native-shell-layout.ts:7`; the band's
constant height is untouched — §4 of the 2026-09-05 plan). Three lanes:

- **Leading.** `back` is the chevron with its accessible label
  (`NativePhoneNavBar.tsx:176-207`). `team` is the avatar, name and chevron
  `NativePhoneHeader.tsx:152-177` draws today, now `flex: 1` with the 46pt
  floor and the one-line truncating name the budget rule in
  [descriptor.md → "Priority and collapse"](descriptor.md#priority-and-collapse)
  specifies. Empty when `leading` is null.
- **Centre.** Title over subtitle, two single lines, on a `back` or empty
  leading. **Not drawn on a `team` layer**: the team lane is the title there,
  and the centre lane does not exist — which is why the root keeps today's
  look and why a 375pt phone has room for four trailing slots.
- **Trailing.** The slots the width rule allows, filled in the order it
  states: `account` as the presence avatar (`NativePhoneHeader.tsx:195-225`),
  `focus` as `NativeFocusModeButton` — drawn only where the descriptor
  carries the item, which is the Channels root, so every other root reads
  team · … · avatar — an item with a known icon as a 44pt glyph button, a
  `primary` without one as a text button, More as the `more-horiz` circle
  opening `NativeBarOverflow`. The slot count comes from
  `useWindowDimensions` and the leading kind, recomputed on rotation and
  never from a label's width.

B2 deletes `NativePhoneHeader` (with its landscape `NativePhoneToolbarControls`),
`NativePhoneConversationMenuChrome`'s header half and
`shouldShowNativePhoneRootLanes` (`native-shell-layout.ts:187-207`); the
creation control keeps its rule and its lane
(`NativePhoneConversationMenuChrome.tsx:95-114`) and mounts beside the bar
rather than inside a root-only wrapper. The two-lane transition
(`NativePhoneNavBar.tsx:276-406`) and the reducer are unchanged, except that a
`shell` post never moves `currentLayerKey`.

### Android phone

The same `NativeScreenBar`, with three Android answers:

- `shouldShowNativePhoneNavBar` returns `pastAuthGate` for Android too
  (`native-shell-layout.ts:170-171` — one branch, as the 2026-09-05 plan's §15
  said it would be), so the compose Flow no longer resizes the WebView on
  Android either. The frame inset (:252-253) needs no change.
- `NativeBarOverflow` is one component with `Platform.select`: `ActionSheetIOS`
  on iOS (today's code, `NativePhoneNavBar.tsx:132-166`), a bottom sheet on
  Android built on the same `Modal` + `BlurView` pattern `NativeCreationMenu`
  already uses, with a `separator` drawn as a rule and a `note` as a footer.
  Both take the same `{ title, entries, onSelect }`.
- Hardware Back is unchanged (`use-native-phone-back.ts`; the resolver's
  answer through `nessie:screen.hasBack`).

The web hides its header on Android from A, because `useNativeScreenBar()` is
true for any native phone shell on `single`; B2 is what draws the bar in its
place, and it deletes the injected Android CSS that reset the web top bar's
padding (`mobile/src/lib/webview-inject.ts:87`) with the band that needed it.

### iPad and Android tablet — the shell row

On `split` the web keeps every screen header. The native top row renders a
**shell descriptor** — a `ScreenBar` under the reserved key `shell` — instead
of the hard-wired toolbar and overflow (`IpadNativeChrome.tsx:101-155`,
`IpadNativeToolbar.tsx:54-93`, `IpadNativeOverflowMenu.tsx:53-116`) and instead
of the Android band that repeats the root lanes on every screen. Its items:
`back` and `forward` (buttons, `disabled` from the ledger, icon `history`
family), `recents` (menu), `search` (button, opens the overlay event the shell
already listens for, `native-webview-actions.ts:11, 19`), `help`, `alerts`
(badge), `focus`, `account`; leading `team`. The section strip stays the
shell's own (it is the tab bar, not a bar item). C deletes `nessie:toolbar-state`
and `NativeIPadToolbarBridge` (`NativeIPadToolbarBridge.tsx:22-39`),
`ToolbarAction` and `ToolbarState` (`mobile/src/components/native-toolbar-state.ts:5-13`),
and the shell's `toolbar-state` reducer branch (`native-shell-presentation.ts:200-211`).
The iPad's three layout modes (`ipad-native-chrome.ts:142-238`) are the budget
the filling rule reads, which is what puts a toolbar back into the `icons`
mode that has none today.

**Who publishes it, and how it reaches the shell.** `AdminShellLayout` calls
`useScreenBar(shellBar, { active: navigationLayout === 'split' && nativeShell, layerKey: 'shell' })`
— the third and last caller of the hook — with the items above built from the
same hooks the desktop `TopBar` already reads (`usePhoneNavigation().history`,
`useAttentionSummary`, `useFocusMode`, the recents control). The bridge
(`NativePhoneNavigationBridge.tsx`, which already mounts on the iPad and every
phone shell, `AdminShellLayout.tsx:458` mounts its toolbar sibling the same
way) subscribes to the store once and posts two things independently: the
current stack layer's bar whenever `currentLayerKey` is non-null — which the
viewport publishes only on `single` (`PhoneNavigationViewport.tsx:403-407`) —
and `screenBarFor('shell')` whenever it changes, whatever the layout. Because
the shell publisher is `active` only on `split`, a layout flip does the right
thing by construction: rotating a large phone into landscape unpublishes the
current layer (`publishCurrentLayerKey(null)`, :406), which the bridge posts as
`{ layerKey: null, bar: null }`, and publishes the shell bar; rotating back
unpublishes the shell bar — the bridge posts `{ layerKey: 'shell', bar: null }`
once — and the viewport republishes the current layer, whose bar the bridge
posts again. On the shell, the reducer keeps `bars.shell` beside the layer
bars and never lets it become `currentLayerKey`; `IpadNativeChrome`, the
Android `split` band and the iOS landscape lane read `bars.shell`, the phone
bar reads the current layer, and neither reads the other's key.

An Android tablet reaches the admin as `formFactor: 'phone'` (`App.tsx:222`),
so the admin already mounts the native bridges for it and hides its `TopBar`
(`AdminShellLayout.tsx:187, 457-465`); the layout is `split` by width
(`layout.ts:31-34`). Nothing in the admin needs to learn a tablet form factor
for this plan: on `split` it publishes the shell descriptor, on `single` the
screen bars, and the shell draws whichever it is sent.

### What the desktop shell does

Nothing. It has no native header to consume a descriptor (`tauri.macos.conf.json:17-19`
hides the title; `DesktopWindowFrame.tsx` draws only window controls on
Windows and Linux; `shell.rs:134` sets colours). The web renderer is the
desktop's renderer, and the descriptor's web rendering is therefore the desktop
rendering. Stated so nobody builds a Tauri bar.
