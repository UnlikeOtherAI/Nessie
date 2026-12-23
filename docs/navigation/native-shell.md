# The native shell contract

Chapter of [Navigation — how it is done](overview.md). §10: the messages the
web app and the native shells (`mobile/`, `desktop/`) exchange — screens,
attention, haptics, the back gesture — and who owns each decision.

## 10. Native shell contract — **built** (step 9 and the bridge pieces)

### Local English dictation

Native builds advertise `__nessieLocalDictation`. The hosted composer and AI
Models use the native-owned status/download/enable/transcribe bridge. Desktop
also owns an opt-in loopback API; phones do not expose a listener. Model
verification, admission and the API contract are in [local dictation](../testing/local-dictation.md).

### File export

The shared attachment download action fetches authenticated bytes in the web
app, then uses `nessie:file-export` when the installed shell advertises
`__nessieNativeShell.fileExport`. Browser downloads keep their ordinary download
anchor. An older installed shell reports an actionable update/browser error;
it never claims a blob anchor downloaded a file inside Android WebView.

The bridge carries an opaque request id, filename, MIME type and byte count,
followed by sequential base64 chunks of at most 256 KiB encoded and a finish
message. Each step waits for `nessie:native-file-export-result` with the same id
and step. There is one active transfer, capped at 64 MiB decoded, with a
60-second idle expiry. Invalid filenames, MIME types, sizes, sequence numbers
and chunks fail without opening an OS surface. No attachment URL or bearer
token crosses this bridge: fetch still follows signed storage redirects and
removes authorization on cross-origin hops.

The native exporter writes a private cache file. Android asks for a destination
through the system document-provider folder picker and streams those bytes to
a newly created file there, preserving the filename and MIME type without
broad storage permission. iOS opens the system share sheet, including Save to
Files. Completion and errors return to the original download action. Cancelling
the Android folder picker is a failed export. The iOS share API reports that
the sheet returned, not whether its recipient saved the file; no saved-file
claim is made from that callback.

Team retirement/sign-out aborts the web transfer and sends cancel. Native checks
the request is still current after the Android destination picker returns,
before writing the selected destination. WebView document changes retire active
exports too. A save or share already handed to the OS belongs to the person's
explicit action. Private staging bytes are removed on completion, cancellation,
failure or idle expiry. An app killed mid-transfer may retain OS-managed cache
bytes until cache eviction. This bridge requires a rebuilt native app with the
SDK 55 FileSystem/Sharing modules; the hosted attachment viewer does not.

The focused `test:file-download` Turbo gate covers both admin and mobile bridge
boundaries; the native app must also compile when its module dependencies change.

### Navigation and native chrome

An iPhone build that advertises `nativeStack: 1` draws every phone screen, web
pages included, in one system navigation controller with one bar. It replaces
the React Native screen bar and the page's own stack motion on that build; read
[the native stack](native-stack.md) for its messages and its Back rules. The
rest of this chapter describes every other shell.

Android WebView sends a load-start event when the admin calls `pushState` or
`replaceState`. The pinned WebView patch marks those history notifications.
The shell retires native menu owners and chat grants when a document loads or
reloads. An in-document route change keeps the document and lets the navigation
ledger push or pop the corresponding Android Fragment. Expo SDK 55 pins
`react-native-screens` 4.23.0. Its Android patch backports the upstream
[screen-removal listener fix](https://github.com/software-mansion/react-native-screens/pull/4413)
for a crash during startup or React context teardown.


Finance is reached from the native Clients menu on
installed wrappers with fixed tabs. Its screen message uses their accepted
Clients section while retaining the Finance path, title and Back action;
wrappers advertising Finance receive its actual section. Browser and desktop
navigation place Finance after Clients in the default order. Every work team
member can open Finance and Dev. On fixed-tab wrappers, native overflow excludes
the four fixed tabs and the Clients-owned Finance doorway by identity. Browser
overflow uses the person's ordered tab list.
An unsupported Finance list column retires the previous section's native
creation controls. For the native Finance handoff, see [the stack contract](native-stack.md#native-finance-addresses).
While More is open on a phone, the hosted menu suspends the floating creation
control through the existing native creation bridge. Closing More releases
that suspension. The shared phone menu uses rows at least 44 CSS pixels high.

Tablet shells advertise `navigation: sidebar` before the hosted UI loads. They
render no native navigation tabs or floating creation controls. Builds with
`tabletToolbar: true` retain the native tablet toolbar for team, history, search,
alerts, Focus and the account menu, on every tablet route. The hosted admin owns
the existing SidebarRail and its creation menu; it hides its duplicate team,
Focus and bottom-left account triggers and the web top bar. The account menu
continues through the canonical hidden web anchor at the top right.
A shell advertising `teamPicker: 1` presents the team directory in a SwiftUI sheet on iOS
or a system modal sheet on Android. Android Back and a downward drag on the
sheet handle dismiss it when no team switch is running.
The installed shell issues a document epoch and accepts updates from the admin origin.
The open switcher resolves a row against its current directory and retires the sheet when its team context ends.
Other shells open the Teams popover below the toolbar at the native button’s left edge.
Sidebar builds without `tabletToolbar` keep their web toolbar until updated.
The native frame reserves the toolbar and safe area around the persistent WebView. Android reports `formFactor: tablet`
when the physical display short edge is at least 600 dp; iPad keeps `ipad`.
Window resizing and the keyboard do not remove the sidebar. Below 600 px the
section content uses its existing single-stack layout beside the rail. Phone
builds advertise `navigation: tabs` and retain all existing chrome. Older
installed builds without the navigation capability keep their existing layout.

The iPad keeps its floating native chrome without the former destination tab
strip. Android tablets retain their native screen-bar band and its shell
descriptor at every width. iPhone Duo uses a native side rail on both
displays. It shows every destination published by the selected team and
uses the same tab callbacks and selection state as the phone bar. The
native frame keeps the WebView and its controls clear of the rail, camera
and status indicators. The side rail only leaves room for the real
bottom safe area, and the app keeps its WebView through a posture change.

The `mobile/` ↔ admin bridge facts the plan (§4.7, §4.15, §4.16, §7) calls
out are **built**: Android hardware Back on every form factor, the haptic
bridge, `nessie:screen` and `nessie:attention`, and pull-to-refresh handed to
the web. The haptic call sites are the swipe commit (`light`), a committed
sheet swipe (`light`), a tab change (`selection`, never on a re-tap of the
selected tab) and the incoming-call ring (`warning`); nothing else buzzes.

- **The native back/forward swipe is off on every form factor** (plan §7,
  thrown only once `ScreenHeader` put a Back in every screen's leading
  lane). It is a WebView-wide switch that cannot be scoped to a column, and
  two owners of one edge gesture is the failure phones already fixed. Phones
  keep the admin's edge swipe; iPad and large-phone landscape use the header
  Back and the toolbar's history controls on the one ledger
  (`mobile/src/lib/webview-back-gesture.ts`).

- **`nessie:screen` — what screen the person is on.** Posted by
  `NativePhoneNavigationBridge` beside the unchanged `nessie:route` and
  `nessie:back-state`, so the shell stops re-deriving the tab from a
  hand-copied prefix list and can name the screen in its own chrome:

  ```
  nessie:screen {
    type: 'nessie:screen',
    path: string,
    title: string,
    section: 'channels' | 'comms' | 'projects' | 'knowledge' | 'admin' | 'search',
    screenType: 'root' | 'detail' | 'nested' | 'tabHost' | 'flow',
    depth: number,
    hasBack: boolean,
  }
  ```

  `section`, `screenType` and `depth` are read straight off the surface
  registry (§4.1) — the page type is `screenType`, not `type`, because `type`
  is the bridge's own message discriminant and one key cannot be both.
  `hasBack` is the one Back resolver's answer (§4) and `title` is the header's
  rendered title (§9). It is posted on every settled change of any field and
  on no re-render that changes none. The shell keeps a **last-known section**
  from the latest message, so its tab index is right before the first message
  on a cold start and after the search overlay closes.
- **Both phone shells draw the screen bar natively.** iPhone and Android on
  `single` use `NativeScreenBar`. The band has a constant height past the auth
  gate, including full-screen compose, so navigation cannot resize the WebView.
  A cold start or unpublished layer draws a bare band. On `split`, the web
  keeps each column's `ScreenHeader` and the native top row draws the reserved
  `shell` descriptor. The desktop shell keeps the web header.

- **One screen-bar contract, owned by `@nessie/screen-bar`.** The source
  package exports the data types, icon names and Material glyph table, strict
  parsers, fixtures and generated JSON Schema at
  `packages/screen-bar/schema/screen-bar.json`. Both admin and mobile import
  it. There is one unversioned shape and no legacy projection or adapter.

  ```ts
  { type: 'nessie:screen-bar', layerKey: string | null, bar: ScreenBar | null }
  // ScreenBar: { title, subtitle, leading: back | team | null, items }
  // Items: button | link | menu | toggle | account | focus
  ```

  Stack keys are `section:depth:key`, not pathnames: a nested stage can change
  without changing the URL. Publishers stack within a layer, so an overlay
  restores the page's bar on close. The reserved `shell` key never becomes the
  current screen. `{ layerKey: null, bar: null }` retires the current screen;
  `{ layerKey: 'shell', bar: null }` retires the tablet row on rotation.

  The descriptor is data only. The web stores handlers beside it, and native
  taps call `__nessieScreenBarAction(layerKey, id, itemId?)` or
  `__nessieScreenBarBack(layerKey)`. Unknown, removed or disabled items do
  nothing, including menu entries. Back is the header's own action; gestures
  and hardware Back still use the shared resolver. A native button opens a web
  popover, but only the web submits forms, navigates, changes Focus or opens the
  canonical account and team menus.

  A team leading owns the title lane: its name replaces the visible title and
  subtitle, while the web keeps the screen's accessible heading. Root items
  carry Recents and Alerts; account and Focus appear on the Channels menu alone.
  Tablet shell rows also carry history, search and help. Phones allocate
  trailing slots from width and leading kind, reserve More whenever items
  overflow, and pin account/Focus when present. Primary, collapse and priority
  select which page actions fit; retained actions and More entries keep their
  descriptor declaration order. Account/Focus retain their fixed trailing
  placement. A text primary still consumes two slots and may overflow in the
  smallest detail row. Native buttons open the shared
  React page-header menu below the native band,
  aligned to the WebView right edge on phones and tablets. There are no native
  action sheets for header menus or the iPhone More tab. More carries only the
  ids overflowed by the native partition; the web resolves live entries and
  handlers, toggles a repeated tap closed, and rejects retired/replaced sources.
  Menus share the transient lane with account/team menus and close on navigation,
  rotation or another header action. Android hardware Back dismisses an open
  web menu before navigating, including at a root and on tablets.

- **Account and team items dispatch to the shell’s menu controller.** Their
  avatars and presence come from `nessie:account` and `nessie:team`, not a
  second copy in the descriptor. The iOS team sheet uses the same directory and invitation actions as the web menu.
  Web popovers use the fixed anchor supplied by the native item.
  A selected custom theme may supply a bounded canonical PNG data URI for the
  team avatar. UOA uploaded/provider overrides use the same provider-versioned public URL as the picker (the supported `v` parameter) and
  revision-driven revalidation. The web Teams menu shares the theme's fixed
  organisation wordmark; neither image creates a second identity store.
  Authenticated account and team pictures travel as PNG thumbnails, including images
  generated by UOA. Public team images retain their provider URL. The native
  renderer decodes generated SVGs as images and keeps uploaded colours intact. Document-local blob URLs never cross
  the bridge, and a new picture cannot reuse the previous picture's conversion.

- **`nessie:screen-transition { from, to, direction, durationMs }`** — the
  stack is moving, so the bar moves with it. Posted from
  `PhoneNavigationViewport`'s `startTransition` (a layout effect, so ahead of
  the bridge's passive effect) on `single` only. The incoming layer has not
  mounted when it fires, so its descriptor arrives a render later and fills
  that lane **in place, without restarting the animation**. `startTransition`
  never fires for a swipe-committed pop — the viewport suppresses the animation
  the gesture already ran — so the gesture announces its own settle, with the
  duration of the travel that remains.

  A cancelled swipe posts no transition: the native header remained on the
  current screen during the drag, so announcing a parent-to-detail transition
  would flash a header for a screen the person never returned to.

- **One publisher and one web renderer.** `ScreenHeader` owns both screen
  and panel bars. Native phones on `single` hide its visible row but keep the
  accessible heading. Plain subtitle data travels; rich `subtitleContent`,
  custom controls and tabs stay in the page. Phone browsers render the root's
  team and items through the same component, and native `split` layouts keep
  each column's web header. The source gates in `screen-header.test.ts` prevent
  another direct publisher or hand-rolled screen header.

- **`nessie:list-column { left, right, section }` — where the pinned list
  column stands.** Posted by `ResizableSidebar` (through
  `useNativeListColumnBridge`, `admin/src/layouts/admin-shell/native-list-column.ts`)
  on mount, on every `ResizeObserver` change, and on a window resize; a
  `section` of `null` retires it, which is what an unmount posts. The column
  is resizable and its width is a **per-section preference**, so the shell
  cannot derive any of it — only the document knows where the column ended
  up. `left`/`right` are viewport coordinates, which inside the WebView are
  the shell's own points, because the native frame gives the WebView the full
  window width. `isListColumnMessage` guards it and
  `native-shell-presentation.ts` keeps it as `listColumn`; a malformed message
  is refused rather than retiring the column on screen.

  **A full-bleed layer retires it too.** Native chrome cannot see a web
  overlay, and a modal covers the column without unmounting it — so a bridge
  that kept reporting geometry left the iPad's `+` floating over the
  full-screen browser, a control for a list that was no longer on screen.
  `useOverlay` holds a count for every open `kind: 'modal'` or `kind: 'blocking'`
  (`admin/src/navigation/full-bleed-layers.ts`) and the bridge posts the
  retired message while that count is above zero. A count, not a flag, because
  overlays nest: a dialog opened from inside a full-screen layer must not
  un-suspend the chrome when it closes.

- **The creation control is one component in two lanes.**
  `mobile/src/components/NativeCreationMenu.tsx` is the compose button that
  morphs into the sheet's Message row, and it is laid out inside whichever
  **lane** it is handed (`nativeCreationMenuMetrics`,
  `mobile/src/lib/native-creation-menu.ts`). The phone's lane is the screen,
  inset from both edges and standing on its tab bar; the iPad's is the pinned
  channels column from `nessie:list-column`, so the control lands against that
  column's own trailing edge rather than the window's. Both reach the admin
  through the same `__nessieCreateFromPhoneMenu` handler
  (`NativeCreationBridge`) — the wire name predates the iPad and installed
  builds still speak it — so create permissions and dialogs are identical on
  every shell. Which section the column belongs to is the **column's** answer,
  not the screen's: on an iPad the reader stands in a conversation while the
  channels list is still the column beside it. The shell publishes
  `--nessie-native-list-column-clearance` while the control is showing and
  `admin/src/styles.css` consumes it, so the column's last row stays reachable
  above a button that never moves.
  On a phone's Channels root, the sidebar list is the only scroll owner. Its
  bottom padding adds `--nessie-native-creation-clearance` (the same height as
  `NATIVE_CREATION_LANE_CLEARANCE`) to the iPhone tab-bar or Android dock
  clearance, so the final row can pass above the floating button. Other
  contextual lists clear the bottom tab bar or dock without that extra space.
  The native iPhone Channels home reports when its menu is ready and its
  navigation stack is at the root. The shell shows the same creation control
  there and gives the native list the same extra scroll clearance. Native and
  web sheets hide the control until the user returns to the menu.
  The hosted admin stylesheet also supplies this value and suppresses the
  iPhone page-level spacer on contextual roots for already-installed app
  versions; a native update is not required for this scroll fix to reach them.
  The expanded sheet keeps Message against that bottom edge while the
  creation rows extend upward with touch-sized spacing: Project, Channel,
  Agent, then **Ticket directly above Message** — Ticket follows Message in the
  web menu too. Ticket is offered only when the admin posts
  `{ type: 'nessie:creation-options', ticket: true }` (`NativeCreationBridge`,
  sent while the person has a project `GET /api/v1/tasks/projects` returns, and `false`
  on sign-out); a shell that never hears it — an admin predating Ticket — draws
  no row, because that admin's handler would ignore it. The same message
  carries `suspended`, true while any web `kind: 'modal'` or `kind: 'blocking'` overlay is open (the
  `full-bleed-layers.ts` count that also retires the iPad's list column): the
  phone hides the floating control then, because over a dialog it covered the
  dialog's own fields and acted on a list nobody could see. Choosing it calls
  `__nessieCreateFromPhoneMenu('ticket')`, which opens the same ticket dialog
  as the web menu (project, then board, remembered on the device). Every badge
  draws the web menu's own Font Awesome 6 solid glyph at one size (16 pt in a
  38 pt badge), so no icon reads larger than its neighbours. The panel is glass
  over the channels list, so it is tinted with **the list's own colour and
  text colours** (`listSurface`/`listText`/`listTextMuted` on `theme`, below)
  rather than the chrome `--panel`, which under the Nessie theme is a navy the
  violet list does not share; it uses the WebView's native blur target on iOS
  and Android, and Android versions below 12 use a stronger tint where live
  blur is unavailable.

- **Alerts is reachable on every shell.** The desktop top bar and every
  phone root descriptor include the bell and unread badge; native tablet
  shell rows include the same item. An overflowing bell remains in More.
  The canonical account menu also keeps its Alerts row. In Focus mode the
  badge becomes quieter. All doorways navigate to `/alerts` through the web's
  existing handler and authorization.
- **`nessie:attention { badges }`** carries one unread count per section, keyed
  by the same registry section names (`{ channels, knowledge, projects }`
  today; a section the admin does not count is absent and reads as 0). It
  replaced the old `{ assignedWork, channels, knowledge, total }` shape, whose
  keys were a vocabulary of their own; `total` stays local to the admin, where
  the desktop and browser app badges read it.
- **Android hardware Back installs on every Android form factor.**
  `shouldInstallNativeBackHandler` (`mobile/src/lib/native-phone-navigation.ts`)
  is just `isAndroid` now — it used to also require the iOS-only
  `allowsBackForwardNavigationGestures` WebView prop to read `false`, and that
  prop happens to read `true` past the tablet breakpoint on Android too (where
  it has no effect), so an Android tablet had no in-app Back at all: the key
  backgrounded the app from any depth. Consumption is unchanged
  (`shouldConsumeNativeBack(hasBackDepth)` off the latest back-state — see
  `nessie:screen` below for what now feeds it). Predictive Back is disabled in
  `mobile/app.json`: on an Android 14 emulator with the SDK 55 / React Native
  0.83 debug build targeting SDK 36, the enabled flag sent a detail-screen
  hardware Back to the launcher without firing `BackHandler`, even after the
  shell accepted `nessie:screen.hasBack=true`. The ordinary Back event keeps
  the admin's shared Back resolver in control until the upstream behavior is
  verified fixed on device.
- **The six-tab Android dock preserves full-size labels only when they fit.**
  When the capped dock width is under 600dp after font scaling (700dp in
  landscape, where labels sit beside icons), it shows six icon-only targets
  with their full localized accessibility labels and the same selected
  indicator. This keeps all destinations reachable at 320dp
  without clipping longer locale labels or reducing text to unreadable type.
- **Android runs full screen, and one published number owns its bottom edge.**
  Expo enforces edge-to-edge, which only moves the system bars *over* the app:
  on a tablet that still left the status bar across the top, the system
  taskbar — a strip of other apps — across the bottom, and both of them inset
  from the window. `modules/nessie-immersive` hides the bars outright
  (`WindowInsetsControllerCompat.hide(systemBars())`) and asks for
  transient-by-swipe behaviour, so an edge swipe shows them floating for a
  moment and they hide themselves again without ever insetting the window.
  Android forgets that request across a configuration change and on the way
  back from the background, which is why `App.tsx` re-applies it on both
  rather than calling it once at start-up. An installed build that predates
  the module degrades to the ordinary edge-to-edge window
  (`requireOptionalNativeModule`), never a crash.

  With the bars gone, the frame runs to the bottom of the window —
  `getNativeWebviewFrameInsets` returns `bottom: 0` on every platform now — and
  the floating dock (`AndroidTabletTabBar`) overlays the page rather than
  standing in a band below it. That is the whole point: a frame that ended at
  the safe-area inset left the page a taskbar's height short, with the dock
  floating in the gap, every full-height column — the chat's tool rail, the
  navy list column — stopping above it, and the composer held up off a floor
  that was not there. The page is told what the dock covers, and nothing else:
  `androidDockContentClearance` (`mobile/src/lib/android-tablet-dock.ts`)
  publishes the dock, its gaps and the safe-area inset as
  `--nessie-native-bottom-overlay`, zero on a route that draws no dock, and
  `admin/src/styles.css` owns every selector that spends it under
  `.admin-frame.has-native-android-shell`. Two rules there are load-bearing:

  - **`main` keeps its full height** (`padding-bottom: 0`). The clearance goes
    to the two things that own a page's floor — the channel composer and
    `PageBody`'s scroller — so a column beside them still reaches the screen.
    The iPhone's end spacer on `.phone-navigation-page` is deliberately *not*
    mirrored: that page is the whole content region on a phone but only the
    detail half of a tablet's two columns, where a spacer shortens the surface
    exactly as `main`'s padding did.
  - **`env(safe-area-inset-bottom)` is absent from those rules**, because the
    published value already carries it. The Android WebView reports the system
    bars' inset to CSS whether or not the native frame has accounted for it,
    and spending both is what left the tool rail a taskbar's height short of
    the floor.

  **The dock has two shapes, and orientation is the only thing that chooses
  between them.** `androidDockGeometry(landscape)` is the single answer —
  portrait is a 70dp pill lifted 8dp off the safe-area floor with each label
  stacked under its icon; landscape is a 50dp pill lifted 2dp with the label
  beside its icon. Sideways there is little height to spend, and the portrait
  pill and its gap took about a tenth of a 10-inch tablet's screen. Everything
  with a bottom measurement reads that one function — where the pill is drawn
  (`App.tsx`), how tall it draws itself (`AndroidTabletTabBar`), what the page
  reserves (`androidDockContentClearance`) and where the floating creation
  control sits (`getNativePhoneBottomChromeClearance`) — because a rotation
  that left any one of them holding the other orientation's number is the same
  defect as reserving a dock that is not drawn.

  The orientation is the **window's**, asked with `isLandscape` on
  `useWindowDimensions`, so a split-screen or freeform host is answered
  honestly rather than by the physical screen. It is deliberately not
  `largePhoneLandscape`: that flag gates the admitted iOS two-column lane and
  is false on every Android device by construction. Only physical displays
  with a shorter edge of at least 600 logical points can rotate; a phone or
  foldable cover display remains portrait. Nothing about the compact landscape
  header follows from the Android dock shape — that remains an iOS-only lane.

  Only the published number changes with orientation, never the stylesheet:
  `admin/src/styles.css` spends whatever `--nessie-native-bottom-overlay`
  carries, so the web and the iPhone are untouched and the rules above hold
  unchanged in both orientations.

  **The dock is glass over the live page.** The WebView sits in one
  `expo-blur` `BlurTargetView`, sampled by the dock's `BlurView` on Android 12
  and newer. A translucent theme-surface wash, fine highlighted rim and soft
  shadow keep labels readable over moving content. Older Android versions use
  a stronger surface tint instead of the costly legacy blur. The clipped glass
  sits inside the shadow host; neither changes the dock's geometry, interaction
  clearance, tab actions or badge counts. iOS keeps its system tab controller.

  **The soft keyboard takes the dock away, so the page stops reserving it.**
  `androidDockShowing` is false while the keyboard is up, which publishes a
  clearance of zero. The dock does not move for the keyboard — it stays at the
  window's floor, behind it — so on a device whose page shortens itself to the
  keyboard's top edge the reserved band becomes a hole between the composer and
  the keyboard. Measured on a Lenovo TB336FU: 86dp of it, which is the reported
  gap one taskbar smaller.

  The stylesheet's own `max(0px, overlay - (100lvh - 100dvh))` stays beside it
  and is deliberately belt-and-braces. It is the answer for a WebView that
  keeps its page at full height while the keyboard covers the bottom of it —
  there `dvh` shrinks and `lvh` does not. On the tablet above both units shrink
  together, so that subtraction is a no-op and the native signal is what
  closes the gap. Either way the two compose to zero rather than fighting.

  Browser coverage is `pnpm --filter @nessie/admin test:e2e:android-dock`; the
  immersive call, the frame geometry and the keyboard rule are unit-covered and
  were confirmed on the device by screenshot — a headless browser cannot show
  a system taskbar or a soft keyboard.
- **iOS: the WebView's own scroll view is off, and the keyboard has no
  accessory bar.** The document never scrolls — `body` is `overflow: hidden`
  at the live height and every scroller is an element inside it — so
  `MobileAdminWebView` sets `scrollEnabled` false on iOS. WKWebView gives its
  scroll view room as the keyboard rises, measured against the frame from
  before the shell ends it at the keyboard's top edge (`keyboard-overlap.ts`),
  so with scrolling on the whole page could be dragged up off the screen by
  its composer, and a reply thread was panned there on focus. With scrolling
  off, react-native-webview also resets any offset the keyboard forces.
  `hideKeyboardAccessoryView` removes WebKit's up/down/done bar on the iPhone
  and the iPad. Android keeps its scroll view: its page resizes instead.
  **Only a keyboard covering the window's full bottom edge shortens the
  frame.** `keyboard-overlap.ts` checks the complete window-relative rectangle
  supplied by React Native, including its width and bottom edge. A floating
  or undocked keyboard leaves the frame full-height even when iPadOS reports
  its actual on-screen coordinates on the first focus after launch/refresh.
  Reading only its top edge cropped the whole WebView at that floating
  keyboard's height and exposed a large band of the native blue background.
  Window-relative coordinates also preserve the correct overlap in Split
  View and Stage Manager. The geometry and repeated dock/float/hide sequence
  are pinned in `mobile/src/lib/keyboard-overlap.test.ts`.
- **iPad: the page reaches the window floor.** The shell marks the frame
  `has-native-ipad-shell`, which zeroes `.admin-shell > main`'s home-indicator
  padding. That padding left a band under every surface, and a detached
  thread panel — `position: fixed`, but inside `.phone-navigation-screen`,
  which clips — lost its composer's last 20pt to it. The floor's two owners
  clear the indicator themselves through `--nessie-native-home-clearance`
  (`env(safe-area-inset-bottom)` on that frame, unset elsewhere): the channel
  composer takes `max(14px, clearance)`, `PageBody` adds it to its padding. A
  docked keyboard ends the frame above the indicator, so both read 0 while it
  is up. The web, the iPhone and Android are unchanged.
- The phone section menu owns the team picker. A pushed page uses its own
  leading Back control and title. Opening or dismissing the picker on a menu
  preserves the selected section. Selecting another team starts the new team's navigation.
- The authenticated activity socket announces saved appearance changes.
  Personal theme and Focus changes reach the user's sessions. Team and
  organisation theme changes refresh the catalogue for the affected scope.
  Clients read the saved settings again on reconnect and foreground.
- **`theme` and `bg` — the page publishes the chrome palette.**
  `NativeChromeThemeBridge` (`admin/src/bridges/`) renders two empty,
  non-transitioning probes (`.native-chrome-palette` and `.native-content-palette`)
  as direct children of `.admin-frame` and posts `theme` (with `chromeSource: 'page'`
  and `background` carried atomically alongside the chrome, list, and chat colours)
  plus `bg` for legacy shells: on mount (`useLayoutEffect`), on a `data-theme`
  or `data-device-appearance` change, on a navigation layout change, on an
  organisation-palette change and on a focus toggle.
  `admin/src/styles.css` lists those probes in every chrome and focus work-surface
  rule (outside the 300ms transition block), so a theme or focus toggle delivers
  the complete final target palette in one message and the native shell animates
  header, status bar, list, tab bar, chat palette, and backdrop together on one
  300ms curve. While `boot-theme.js` still holds `data-appearance="pending"`, the
  injected script (`mobile/src/lib/webview-inject.ts`) suppresses `theme`/`bg` and
  the shell keeps its synchronously cached pure-colour startup snapshot
  (`ChannelsHomeCache.readStartupTheme` / `readStartupPalette`, cleared on sign-out)
  so cold launch never flashes unstyled white chrome. `admin/src/styles.css` lists
  that element in every rule that gives the chrome its own palette — a theme's
  chrome scope (Nessie's navy) and focus mode — so a theme whose chrome differs
  from its work surface reaches the native header, the iPad chrome and the status
  bar **by CSS alone, with no native release**.
  `admin/test/native-chrome-theme.test.ts` fails a chrome or focus rule that forgets
  either probe.

  `theme` also carries `listSurface`, `listText` and `listTextMuted`: the
  background, `--tx` and `--tx2` of the navigation list the creation control
  floats over (`.admin-sidebar-nav`), read off **the list itself** rather than
  the probe. The list is not always painted from the chrome palette — on a
  phone in focus mode it is the paper work surface while the chrome stays
  charcoal — and the creation sheet must match what is under it. The fields
  ride only while that list is mounted; the shell keeps the last values
  otherwise, and a list that mounts later dispatches `nessie:native-list-surface`
  so the bridge reads it again. A shell whose admin never sends them tints the
  sheet with the chrome palette, as before.

  The iPad section strip uses the published `--accent` as a filled selected
  pill and the published `--on-accent` as its selected label/icon colour.
  Those two tokens are one contrast contract: tinting the pill and then
  reusing the accent for its text made the default Nessie theme render blue on
  blue. Inactive sections continue to use the chrome's muted foreground.

  Android uses the same filled selection, with a theme-matched dock and
  creation sheet. The dock and accent-filled controls use the published ink
  when it meets the custom-theme contrast floor. The team picker uses the
  hosted surface, selected-row, control and scrim colors and keeps the team's
  picture.

  `bg` is the colour *around* the WebView, and what that means depends on the
  form factor. An iPhone gets the chrome's `--main`, because `NativeScreenBar`
  paints the whole top strip itself and the backdrop only shows through as
  overscroll; focus mode there hands over the work surface, so the frame keeps
  matching the page. **An iPad is the exception: its backdrop *is* its top bar.**
  `IpadNativeChrome`'s layer has no background of its own — the shell insets the
  page and floats translucent pills over whatever `bg` is — so an iPad always
  gets the chrome's `--rail`, focus mode included. Handing it focus mode's white
  work surface left dark pills on a white band with a charcoal sidebar beside
  them. `readNativeBackdrop` takes `ipad` for exactly this, and
  `admin/test/native-chrome-theme.test.ts` pins both halves.

  **The Tauri desktop window takes the same palette**, through
  `publishDesktopChrome` (`admin/src/lib/desktop-chrome.ts`) and the
  `desktop_set_chrome` command (`desktop/src-tauri/src/shell.rs`), which is why
  the bridge mounts for the desktop app as well as the native shell. Two things
  there are the window's to paint and not the page's: the flat colour a reload
  shows while there is no document — fixed in the bundle at `#2e1132`, the rail
  of the palette that was default before the Nessie theme, so every Cmd/Ctrl+R
  flashed purple — and the window's `NSAppearance`, which is what macOS draws
  the traffic lights and the screen-sharing control beside them in. Following
  the system rather than the page, that control rendered as a white block on the
  dark bar. The configured `backgroundColor` is now the default theme's chrome
  (`#0b172a`) for the window that exists before the page has published anything.

  The page sets `window.__nessieChromeThemePublisher`; the injected script
  (`mobile/src/lib/webview-inject.ts`) then posts neither message, and
  `applyNativeFocusChrome` shows a page-sourced palette as sent, keeping
  `NATIVE_FOCUS_CHROME` only as the fallback for an admin that predates the
  bridge. Installed builds without that check still post from the root for
  600ms after each change and the shell keeps the last message, so the bridge
  posts again after `REPOST_AFTER_LEGACY_SETTLE_MS` (700ms) until those builds
  are gone. When the shell unmounts (sign-out) the bridge posts the document's
  own palette once, without `chromeSource`, so the sign-in screen does not
  keep the chrome's or focus mode's colours: the injected script cannot take
  over by itself, because nothing it observes changes and its dedupe still
  holds the palette from before the bridge mounted. That hand-back is deferred
  a tick and skipped when a bridge has remounted in the meantime.
  `admin/test/native-chrome-theme-bridge.test.ts` mounts the real bridge.
- **`nessie:haptic { haptic }` bridge message.** `admin/src/lib/haptics.ts`
  posts it (`haptic(kind)`, `kind` one of `light | medium | heavy | selection
  | success | warning | error`) when running inside the native shell, and
  falls back to the browser's own Vibration API for `warning`/`error` only
  everywhere else. `mobile/src/lib/haptics.ts` guards the message
  (`isHapticMessage`) and maps each kind onto one of expo-haptics'
  `impactAsync` / `selectionAsync` / `notificationAsync` families
  (`triggerHaptic`), wired through `native-shell-message-handler.ts` and
  `App.tsx`. Its callers today are the swipe commit (`light`, §4) and
  `IncomingCallProvider`'s ring (`warning` on native — a one-shot
  notification, not a repeating buzz — the browser path keeps its own
  repeating `navigator.vibrate` pattern via the same helper's fallback); the
  sheet-snap and tab-change triggers §4.15 describes arrive with steps 7–8.
- **`nessie:app-icon { icon }` bridge message.** Your settings → Appearance shows
  an *App icon* panel (`admin/src/pages/settings/appearance/AppIconPanel.tsx`)
  only when `window.__nessieNativeShell.appIcon` is `true` — an iOS build that
  carries `mobile/modules/nessie-app-icon`. Picking *Dark* (the primary icon)
  or *Light* posts the message; `mobile/src/lib/native-app-icon.ts` guards it
  and `App.tsx` calls `setAlternateIconName`, then publishes the icon actually
  in effect back as `nessie:native-app-icon` (retained on
  `window.__nessieNativeAppIcon`, which the shell-info script also sets on
  every load). The panel shows that answer, not the tap.
  The light set is compiled into the asset catalog as `AppIconLight` by
  `mobile/plugins/with-light-app-icon.js`. Every icon and favicon is generated
  from one geometry by `assets/logo/generate.py`.
- **The shell stops re-deriving from the pathname what the admin already
  knows (step 9).** It used to match the WebView's reported `nessie:route`
  path against a hand-copied prefix table (`tabIndexForPath`, each
  `TABS[].matches` predicate, `isNativePhoneTabRootRoute`) to guess which tab
  a screen belonged to and whether it was a tab root — all now **deleted**.
  The admin posts, everywhere it posts `nessie:route`, a `nessie:screen`
  message read straight off the surface registry:

  ```
  {
    type: 'nessie:screen',   // the bridge message discriminant
    path: string,
    title: string,
    section: 'channels' | 'comms' | 'projects' | 'knowledge' | 'admin' | 'search',
    screenType: 'root' | 'detail' | 'nested' | 'tabHost' | 'flow',
    depth: number,
    hasBack: boolean,
  }
  ```

  (`screenType` carries the screen's own node type on the wire — a second
  field, distinct from the message's own `type` discriminant, which is always
  the fixed string `'nessie:screen'`.) `mobile/src/lib/native-shell-message.ts`
  `isScreenMessage` guards it; `native-shell-message-handler.ts` keeps a
  **last-known screen** `{ section, title, type, depth, hasBack }` in state
  (`mobile/src/lib/native-shell-layout.ts` `LastKnownScreen`,
  `DEFAULT_LAST_KNOWN_SCREEN` — the Channels tab, root, before the first
  message of a cold start arrives and after the search overlay closes). The
  selected tab index is `tabIndexForSection(lastKnownScreen.section)`
  (`tabs.ts`); the `TABS` table itself stays for titles, paths, and icons.
  Whether the current screen is a tab root — used for the native phone
  header/creation-actions affordance and, via `noteBackState`, hardware Back
  consumption — comes from `screenType === 'root'` / `hasBack`, never from
  matching a path. `nessie:back-state { hasBackDepth }` keeps working during
  the admin's transition to `nessie:screen`; once a `nessie:screen` message
  has arrived it is authoritative and a `nessie:back-state` arriving after it
  no longer overrides Back consumption.
- **`nessie:attention { badges: Record<section, number> }`** carries a badge
  count per tab section (`section` the same six-value union as above,
  replacing the earlier three-field `{ assignedWork, channels, knowledge,
  total }` shape). `isAttentionMessage` guards it;
  `native-shell-presentation.ts` `attentionBadges`/`nativeAttentionTotal`
  read `message.badges`, defaulting every section the admin has not reported
  — including one this build does not know about — to 0, and summing across
  `TABS` for the OS-level app badge rather than trusting a separate `total`
  field. The iPhone (`react-native-bottom-tabs`), iPad
  (`IpadNativeTabBar`/`IpadNativeChrome`), and Android tablet
  (`AndroidTabletTabBar`) tab bars all already had a badge slot; they now read
  `badgeCounts[tab.key]` directly instead of a three-way `channels
  | assignedWork | knowledge` mapping, so every section — including Admin and
  Search — can carry a badge once the admin posts one.
- **Hosted authorization URL acknowledgement.** The admin can post
  `nessie:connector-authorization { authorizationUrl, requestId? }`. The
  native shell still validates the credential-free HTTPS URL and awaits
  `Linking.openURL`; when a request id is present it returns the result through
  `runScript` as the `nessie:native-connector-authorization-result` event with
  `{ requestId, outcome: 'opened' | 'failed' }`. `opened` means the operating
  system accepted the URL, not that a payment completed. The shell advertises
  `connectorAuthorizationAcknowledgement: true` in
  `window.__nessieNativeShell`; billing waits for a matching result and fails
  visibly on opener failure, timeout, or an older shell without that field.
  Existing connector callers omit `requestId` and keep their established
  fire-and-forget behavior.
- **The iOS app sells nothing.** `platform: 'ios'` in
  `window.__nessieNativeShell` makes `isAppStoreApp()` true, and the admin
  hides every purchase control; Android keeps them. See
  [customer billing](../standards/customer-billing.md#app-store-apps-sell-nothing).
- **A tab tap selects a section.** The shell hands the tapped tab's `path`
  from `TABS` to `window.__nessieSelectTab`, which selects through the shared
  ledger after `nativeTabRoot` (`admin/src/navigation/native-tab-roots.ts`)
  maps a retired tab address to its section's root. Builds from before the
  admin overhaul (2026-09-26) still send `/settings` for the Admin tab — the
  admin area's old address, now Your settings alone — so a tab tap on it opens
  `/admin`. `/settings` itself is untouched as an address; only the tap is
  mapped, because a tab names a section and installed apps cannot be updated
  from here.
- **Clients across native shell versions.** The current native shell has a Clients
  tab backed by `/comms` and advertises its accepted tab sections in
  `window.__nessieNativeShell.screenSections`. The hosted admin still exposes
  Clients from the account menu on older installed shells. Those shells accept
  only their five original tab section names in `nessie:screen`; an unknown
  `comms` section would be discarded and leave native title and Back chrome
  stale. The shared bridge projects the internal `comms` section onto the last
  recognized tab section only when the shell does not advertise its support.
  It still sends the real Clients path, screen type, depth, title and Back
  state, so the highlighted tab stays where the person entered while the
  chrome tracks the screen. New
  shells accept `comms` directly and select the Clients tab. The native badge
  stays zero until the admin publishes an authorized Clients count.
  [Personal project shortcuts](../testing/project-shortcuts.md) extend the shared
  navigation with bounded project paths and inline pictures on current phone shells.
  In a work team's default order, current iPhone shells show Channels, Clients,
  Finance and Projects directly. **More** opens Dev, Docs, Admin and Search.
  A saved section order determines which four appear first. Older installed
  shells have fixed tabs and reach Finance from Clients and Dev from **More**.
  More shows the selected indicator when an overflow section is active.
  The iPad keeps its native top-row presentation of all destinations.
  Phone browsers show all eight default destinations when the translated labels
  fit. `MobileTabBar` measures the widest label against the available width.
  When the bar collapses, it shows the first four items and **More**.
  Both hosts use `TabNavigationMenu` and the shared tab ledger. Dismissing the
  menu preserves the current section. Navigation and resizing close the menu.
  The headless `test:e2e:mobile-tabs` evaluation covers narrow/wide bars,
  translated fit, section switching, reselect, dismissal and the native bridge.
- **`nessie:account.language` selects native wrapper copy.** The account
  message carries the selected supported locale (`en-GB`, `en-US`, `cs`, `de`,
  `fr`, `it`, or `es`) alongside identity and presence. Mobile validates it,
  persists it in AsyncStorage for cold starts, and applies the matching native
  catalogue to tab labels, toolbar/accessibility labels, creation actions and
  the Android direct-update prompt. Before the first account message, native
  chrome uses `en-GB`; unsupported values are ignored. Tauri commands that
  show native confirmations or create a document window receive the same
  selected locale from the admin's `nessie.language` preference, with an
  `en-GB` fallback. Mobile catalogues live in
  `mobile/src/i18n/locales/<locale>/native.json`; desktop catalogues live in
  `desktop/src-tauri/locales/<locale>/native.json`. CI checks each set for
  matching keys.

## Native shell localization

### Personal section order

Shells advertising `navigationTabs: true` accept `nessie:navigation-tabs` with
the authorized ordered list of `{ id, path, title }`. Mobile accepts two closed
lists: the existing work destinations and project UUID shortcuts, requiring
`channels`, or the family destinations, requiring `family-home`. Family ids
are `family-home`, `family-chat`, `family-lists`, `family-calendar`,
`family-notes`, `family-helpers`, `family-safe`, `family-parents` and `family-me`.
Home maps to `/family`; each other id maps to `/family/<suffix>`. Safe and
Parents may be absent for members who are not parents. Mixed lists, duplicate
or unknown ids, and paths that do not belong to their id are rejected. Icons
come from the native library; titles come from the message in the reader's
language. The tab-index resolver falls back to `family-home` in a family list or
`channels` in a work list. The selected key survives reordering, and project
detail paths select their shortcut when present. Native sign-out clears the list.
The first four entries appear on iPhone with More for the rest. Android adds More
after four direct entries when the list exceeds six. Tablets use the same web
rail as desktop. This supersedes the fixed-order presentation above only on
updated shells; older installations keep their accepted fixed tabs. See
[Appearance navigation](../testing/appearance-navigation.md) for persistence and checks.

`nessie:screen` accepts the same closed lists: `SCREEN_SECTIONS` in
`mobile/src/lib/navigation-tabs.ts` is the work sections, Finance, Computers and
the nine family ids, and it is both what `isScreenMessage` accepts and what the
shell advertises as `screenSections`. A family screen therefore updates the
native title and Back and selects its family tab. Shells older than this list
discard family sections, as before.

The Nessie Family app is native throughout on iPhone, iPad and Android. The
family variant mounts one native root (`FamilyRootController.swift`,
`FamilyApp.kt`) and no web view; `FamilyRoute.swift` and `FamilyRoute.kt` name
the same addresses, and `FamilyMenu` on each platform decides which sections a
person is offered. Signing in is the only step on the web: the system's
sign-in sheet on iOS and a browser tab on Android, handed back at
`nessie-family://auth/callback`. The app keeps the renewal credential itself
(Keychain, or a file sealed by an Android Keystore key), names itself to the
API with `x-nessie-session-client: native-ios` or `native-android`, and renews
before access runs out and when it returns to the front. A phone shows a tab
bar, a tablet a side column, and every section has its own stack. The bar
stays on a section's first screen, also one reached through More, and anything
opened from there covers it. Help opens the website in the phone's browser.

Builds 27 and older draw four addresses natively inside the web shell
(`/family/chat`, `/family/lists`, `/family/lists/<id>` and `/family/calendar`,
listed in `packages/screen-bar/src/family.ts`); the page still hands those
over to a build that advertises `nativeFamily`
(`admin/src/navigation/native-family-routes.ts`). Checks:
[the native family apps](../testing/focused-gates/family-native.md).

### Native sign-in callback

Each app owns only its own URL scheme, so each signs in through its own
callback: `nessie://auth/callback` for Nessie, `nessie-family://auth/callback`
for Nessie Family. `AUTH_CALLBACK_URL` (`mobile/src/app-variant.ts`, from the
variant's `scheme`) is published as `window.__nessieNativeShell.authCallbackUrl`.
The admin's `nativeAuthRedirectUri()` asks the provider for that value (a shell
that publishes none is the Nessie app) and sends it as `callbackUrl` with
`nessie:external-auth`; the shell's auth session waits for exactly that
callback, and a message without one is from a page older than per-app sign-in,
which asked for `nessie://auth/callback`. The API registers the family app's
callback beside the family address (`familyNativeSignInRedirectUrl`, from
`INTERFACE_NATIVE_APP_SCHEMES` in `@nessie/schemas`). A callback the operating
system opens the app with outside the auth session (Android restarting the app
behind Custom Tabs) is queued the same way; the admin's callback hub drops one
it has already completed. The shell's recovery reload stays under the entry
address's folder (`/app` for the family app).

The shell also publishes which app it is, `window.__nessieNativeShell.app`
(`APP_VARIANT.id`: `nessie` or `family`). The page skips the host lookup on the
shell's own origin, so `useTenantHost` takes the family interface app from
`nativeInterfaceApp()` instead: the router's basename is `/app`, the family
manifest applies and `useSignInBrand` shows the family sign-in screen, as a
browser on the family address gets them. A shell that names no app is Nessie.
The iOS cached admin release is used only when the admin owns its entry
address's origin (`adminOwnsOrigin`); the family app loads
`https://family.nessie.works/app` directly, because that host's root is the
family website and the cache keeps its pointer and worker at the root.

### Native links and account consent

iOS, Android and the macOS wrapper associate work app paths at
`app.nessie.works` and team paths at `<organisation>.nessie.works`. Nessie
Family on iOS and Android associates its own pages under
`family.nessie.works/app`. The corresponding association files are served
directly by the admin and website images at `/.well-known/`; the apex hosts
the wildcard association. The [hosted link parser](../../packages/schemas/src/native-hosted-link.ts)
keeps the WebView on its configured origin and strips the app or team prefix.
Before a team link opens, `/api/hosts/team` checks membership with the
current session. For a link to another team, Nessie first uses the current
sign-in to open that team. If UOA asks the person to sign in again, the app
retains the link and opens its destination after sign-in.

Gmail, Microsoft and Slack consent always finish at the API first. An updated
iOS app receives `nessie://consent/callback` (or the family equivalent) in
its authentication session. Android and the desktop wrappers can also use
the browser's **Open Nessie** action when it requires a click. The callback
carries an outcome and an expiring, one-use correlation value. It has no
provider credential or route. The app opens the route held in its own
team-scoped storage and re-reads the connection.

Before publishing a native build, verify the signed Apple entitlement and
that the Android distribution certificate is in the appropriate
`assetlinks.json`. Use the app-signing certificate for Play installs. After
deployment verify the website files return JSON without a redirect, then
test links from another app with Nessie running, closed and signed out.

Native chrome strings use the seven matching catalogs at
`mobile/src/i18n/locales/<language>/native.json` and
`desktop/src-tauri/locales/<language>/native.json`. The mobile bridge publishes
`language` from the selected admin locale, and the native wrapper persists it
for startup UI. iOS permission prompt copy is supplied to Expo through
`mobile/app.json` → `expo.locales`, with one metadata JSON file per language at
`mobile/locales/<language>.json`; prebuild generates the platform
`InfoPlist.strings`. Desktop microphone permission strings are in
`desktop/src-tauri/infoplist/<language>.lproj/InfoPlist.strings`; Tauri bundles
these into the macOS app's Resources directory for both Developer ID and App
Store builds.

### Root identity controls

The full team name appears only on the Channels menu page (`/channels`). Other
root pages show the team icon and chevron, retaining the team switch action
and accessible name. This applies on iPhone, Android and tablets. The account
button also belongs only to the Channels menu page; other roots retain their
own page actions and Recents/Alerts. An empty history leaves a direct Alerts button.
A positive unread count appears on Alerts and on the overflow button when Alerts is inside it.
At zero both badges disappear. The team trigger shows the full name when it fits, or at least
five characters with an ellipsis. Narrower layouts show the logo and chevron, then just the logo. The floating Channels creation control
keeps its existing expanding design.

Client configuration pages retain their `/comms/accounts`,
`/comms/saved-replies` and `/comms/crm-settings` URLs but publish the `admin`
section, as their navigation registry rows now belong to Admin → Clients.
Native tab selection follows that descriptor rather than guessing from URLs.

### Failed mobile documents

`useNativeBootRecovery` owns connection recovery before the admin is available.
Its native **Retry** doorway is centered in the failed WebView's owning frame;
`NativeShellFrame` hides navigation chrome until the document reports its route.
The existing full-refresh path preserves the acknowledged destination and
notification queue. Recovery is a transport state of that frame, not a route
or navigation stack of its own. See [mobile connection recovery](../running-the-apps/mobile.md#connection-recovery)
for the lifecycle and local headless verification.

Web action presentation may carry a button ref for an anchored popover. This stays
in the web renderer and never enters the published screen-bar descriptor; floating
spreadsheet controls use it for Find and Filter.

### Document link sharing

The shared document header offers **Share link** for existing files, documents
and spreadsheets. It shares a stable, selected-team document address with the
current title; it grants no access and sends no token or file bytes. Recipients
must sign in and already have access. Browser hosts use Web Share when available,
otherwise copy the link with an explicit confirmation.

Mobile advertises `linkShare: true`. `nessie:share-link { id, title, url }` opens
React Native's system Share sheet after validating the source origin and a
bounded, credential-free same-origin document URL. Its matching
`nessie:native-link-share-result` reports `opened`, `dismissed` or `failed`;
`opened` does not claim delivery to a recipient. Only one sheet opens at a time.
A new WebView document retires old acknowledgements. Older installed builds
receive an update/browser instruction from the hosted UI rather than a success
claim. This capability needs an updated mobile build; the folder upload fix is
hosted UI and uses the existing system file input.

Focused bridge and local browser checks are in
[mobile document actions](../testing/mobile-document-actions.md).

### Links that leave Nessie

`mobile/src/lib/webview-link-navigation.ts` is the one place the shell decides
where a WebView navigation goes, for a top-level tap and for a new-window
request (`target="_blank"`, `window.open`) alike — the WebView's `onOpenWindow`
routes through it, because without that handler iOS reloaded the link into the
admin WebView (where the guard dropped it) and Android loaded it into an
invisible window, so a chat link did nothing.
`webViewNavigationDisposition` in `call-external-url.ts` decides:

- the admin origin stays in the shell (a new window loads in place);
- Google Meet, Teams and the configured Jitsi origin go to the OS, so the
  meeting app takes them;
- any other `http:`/`https:` address opens in the in-app browser
  (`expo-web-browser`: SFSafariViewController on iOS, Custom Tabs on Android),
  over the shell and with none of its cookies;
- every other scheme, and page-created `blob:`/`data:`/`filesystem:` documents,
  is blocked. Sub-frames are left alone.

This needs an updated mobile build; the unit checks are
`call-external-url.test.ts` and `webview-link-navigation.test.ts`.

### Embedded Kelpie browser

The complete browser belongs to the pinned Kelpie SDK. The hosted admin's
Browsers home and conversation picker share OpenNativeKelpie. NativeKelpieBridge
requests the existing person's scoped grant at POST /api/v1/integrations/kelpie/session; it handles
provider renewal and returns sign-in/sign-out to the existing Nessie account flow.
The host does not construct another toolbar, tabs or identity store.

Protocol1 is defined by packages/schemas/src/kelpie-host.ts. A capable shell
publishes __nessieNativeKelpie with a document nonce. Messages carry the protocol,
nonce, request UUID and explicit open/session/retire/reject action. Only an open
or session action carries the ephemeral grant. Native host requests contain only
renewal/sign-in/sign-out intent and the current session fence. No refresh token
or original assurance reference crosses this bridge.

The desktop Tauri command is desktop_kelpie. Only the main WebView on its configured
admin origin can call it with the current nonce. Navigation retires authority;
completion publishes a new nonce and shell-info event after the native adapter
is ready. Native callbacks target that document only. Window, origin and nonce
are checked again after dispatch to the main thread. The published capability
also checks the top frame, because Windows initialization scripts can execute in
subframes ([Tauri contract](https://docs.rs/tauri/latest/tauri/webview/struct.WebviewWindowBuilder.html#method.initialization_script)).
SDK browser pages have neither Tauri IPC nor these globals.

The native providers verify the bearer owner with UOA before selecting the SDK's
per-person profile and creating
a browser runtime. Different people receive distinct cookies, partitions, files,
history and preferences. Proof/team changes for the same person preserve browser
data. Retirement closes the provider and runtime; late responses cannot enter
its replacement. Presentation acknowledgement follows the actual native window.
Mac and Windows registration and packaging are implemented; installed-app verification
and iOS presentation are still in progress. Android uses the same document nonce
and acknowledgement contract through its Expo module and private same-UID Binder
service. Its browser Activity runs in :kelpie, and retirement closes that process
before another person opens the SDK. Browser files, preferences and WebView data
are separate from Nessie and from other UOA subjects. The module requires Android
28, a 64-bit process and WebView MULTI_PROFILE; it advertises no capability on
older devices. The Android containing app keeps its existing minimum OS version.

Desktop bridge origin selection follows Tauri’s resolved App URL: an explicit
window URL, the dev server in dev mode, the hosted frontend in production, or
the platform’s custom protocol for packaged assets. An App("index.html") value
alone does not mean the document uses the custom protocol. The nonce and current
window URL must still match at dispatch.

### Returning from the embedded Browser

The Apple host Close action and Android Back return to the existing Nessie
surface while retaining the browser runtime and tabs. Hidden browsing pauses
remote commands. Android uses a private task excluded from Recents so returning
to Nessie preserves its Activity and conversation without leaving Browser under
the app's own Back stack. Identity replacement, sign-out and trusted-document
retirement terminate the browser rather than hiding it. Windows Close hides its retained native window and pauses agent work; terminal
retirement remains a separate host operation.

The nonce-matched `__nessieNativeKelpieLocalBrowser` descriptor admits `openLocal` with the cached
UOA subject reference and a document-local session fence. `authorize` carries a
separately verified short-lived UOA grant; `deauthorize` removes remote authority
while retaining local tabs. Native adapters advertise the capability only after
they implement these actions. Older shells keep the existing grant-before-open
protocol. The subject reference comes from `/me.auth.uoaSubject`, not Nessie's
product user id, and never authorizes a gateway connection.

The nonce-matched `__nessieNativeKelpiePresentation` descriptor additionally
advertises assistant presentation. After a successful native open, a
`nessie:kelpie-host-request` event with action `connection` carries the
profile-scoped installation UUID and existing local session fence. This
reference selects the already authenticated gateway inventory and grants no
authority by itself. Browser website documents receive no host bridge.
