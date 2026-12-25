# The native shell contract

Chapter of [Navigation — how it is done](overview.md). §10: the messages the
web app exchanges with a native app around it.

## 10. Native shell contract

The iOS and Android apps in this repository have no web page. Their screens,
history and session are native: read [the native stack](native-stack.md) first.
This contract has three users left:

| Who | What they use |
| --- | --- |
| The desktop app (`desktop/`) | the whole admin in its window: dictation, Kelpie, colours, links and consent |
| Phones installed before the app core | the whole admin in a WebView, with every message below |
| Admin's controllers inside the current phone apps (`mobile/src/admin-host`) | file export, app icon, sign-in and consent, connected-app authorization, call links. `shell-messages.ts` answers these and reports any other |

`admin/` keeps its half until those older phones are retired, so it must not
send them anything they cannot read. Where this chapter says *the shell*, it
means the desktop app or such an older phone. Their own code is in the
release they were built from, not in `mobile/`.

### Local English dictation

The desktop app and older phones advertise `__nessieLocalDictation`. The hosted
composer and AI Models use the native-owned status/download/enable/transcribe
bridge. The current phone apps call the recognizer without a page. Their hosted Admin
screens advertise it too: AI Models › Audio reads the status, downloads, turns
on or off and removes the model, and opens the app's dictation screen
(`mobile/src/admin-host/dictation-messages.ts`). Desktop also
owns an opt-in loopback API; phones do not expose a listener. Model
verification, admission and the API contract are in [local dictation](../testing/local-dictation.md).

### File export

The shared attachment download action fetches authenticated bytes in the web
app, then uses `nessie:file-export` when the installed shell advertises
`__nessieNativeShell.fileExport`. Browser downloads keep their ordinary download
anchor. An older installed shell reports an actionable update/browser error;
it never claims that a blob anchor downloaded a file.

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
before writing the selected destination. A new document, or an Admin screen that
closes, retires an active export too. A save or share already handed to the OS belongs to the person's
explicit action. Private staging bytes are removed on completion, cancellation,
failure or idle expiry. An app killed mid-transfer may retain OS-managed cache
bytes until cache eviction. The current apps answer with
`mobile/src/lib/native-file-export.ts`.

The focused `test:file-download` Turbo gate covers both admin and mobile bridge
boundaries; the native app must also compile when its module dependencies change.

### Navigation and native chrome

An older iPhone build that advertises `nativeStack: 1` draws every phone screen,
web pages included, in one system navigation controller with one bar; its
messages are in [the native stack](native-stack.md#older-phones). The rest of
this chapter describes every other shell.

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

On a phone, haptics follow the swipe commit (`light`), a committed sheet swipe
(`light`), a tab change (`selection`, never on a re-tap of the selected tab) and
the incoming-call ring (`warning`); nothing else buzzes.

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
- **Both phone shells draw the screen bar natively** on `single`. The band has a
  constant height past the auth gate, so navigation cannot resize the page. On
  `split`, the web keeps each column's `ScreenHeader` and the native top row
  draws the reserved `shell` descriptor. The desktop app keeps the web header.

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
  the shell's own points, because the page has the full window width.

  **A full-bleed layer retires it too.** Native chrome cannot see a web
  overlay, and a modal covers the column without unmounting it — so a bridge
  that kept reporting geometry left the iPad's `+` floating over the
  full-screen browser, a control for a list that was no longer on screen.
  `useOverlay` holds a count for every open `kind: 'modal'` or `kind: 'blocking'`
  (`admin/src/navigation/full-bleed-layers.ts`) and the bridge posts the
  retired message while that count is above zero. A count, not a flag, because
  overlays nest: a dialog opened from inside a full-screen layer must not
  un-suspend the chrome when it closes.

- **The creation control** (`mobile/src/components/NativeCreationMenu.tsx`) is
  the compose button over the Channels list that opens into Message. Above it,
  from the top: Project, Channel, Agent, Ticket. In the current apps `CoreShell`
  shows it on an iPhone's Channels list, the iPad and Android have it in their
  own lists, and `mobile/src/core/navigation/chrome.ts` decides what it offers.

  An older phone calls `__nessieCreateFromPhoneMenu` (`NativeCreationBridge`)
  with the chosen kind, which opens the web dialog with its own permissions.
  The page posts `nessie:creation-options { ticket, suspended }`: Ticket is
  offered only while the person has a project from
  `GET /api/v1/tasks/projects`, and `suspended` hides the control while a web
  `kind: 'modal'` or `kind: 'blocking'` overlay is open. `admin/src/styles.css`
  keeps the last row of the list reachable through
  `--nessie-native-creation-clearance` on phones and
  `--nessie-native-list-column-clearance` on an iPad.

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
- **Predictive Back is off** in `mobile/app.json`. On an Android 14 emulator with
  SDK 55 and React Native 0.83 the enabled flag sent Back from a detail screen to
  the launcher without firing `BackHandler`. Turn it on only after a device check.
- **Android runs full screen.** `modules/nessie-immersive` hides the system bars
  and shows them for a moment on an edge swipe. Android forgets that request on a
  configuration change and on the way back from the background, so
  `use-native-shell-display.ts` asks again on both. Nessie Family does not ask:
  it keeps the clock and the navigation bar.
- **One number says what the older Android dock covers.** Those phones publish
  `--nessie-native-bottom-overlay`: the dock, its gaps and the safe-area inset,
  or zero while the dock is hidden or the keyboard is up. `admin/src/styles.css`
  spends it under `.admin-frame.has-native-android-shell`. Two rules there are
  load-bearing:

  - **`main` keeps its full height** (`padding-bottom: 0`). The clearance goes to
    the channel composer and `PageBody`'s scroller, so a column beside them still
    reaches the floor.
  - **`env(safe-area-inset-bottom)` is absent from those rules**, because the
    published value already carries it. Spending both left the tool rail short.

  Browser coverage is `pnpm --filter @nessie/admin test:e2e:android-dock`.
- **Only a keyboard covering the window's full bottom edge moves the native
  frame.** `mobile/src/lib/keyboard-overlap.ts` checks the complete
  window-relative rectangle, including its width and bottom edge, so a floating
  or undocked iPad keyboard changes nothing, also in Split View and Stage
  Manager. The cases are in `mobile/src/lib/keyboard-overlap.test.ts`.
- **On an older iPad the page reaches the window floor.** The shell marks the
  frame `has-native-ipad-shell`, which zeroes the home-indicator padding of
  `.admin-shell > main`. The channel composer and `PageBody` clear the indicator
  themselves through `--nessie-native-home-clearance`.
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
  300ms curve. `admin/src/styles.css` lists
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

  An older phone shows `bg` around its WebView: an iPhone gets the chrome's
  `--main`, an iPad always its `--rail`, because the iPad's backdrop is its top
  bar. `readNativeBackdrop` decides and `admin/test/native-chrome-theme.test.ts`
  pins both.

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

  The page sets `window.__nessieChromeThemePublisher`, which stops the script an
  older phone injects from posting the same messages. Builds without that check
  still post from the root for 600ms after each change and keep the last message,
  so the bridge posts again after `REPOST_AFTER_LEGACY_SETTLE_MS` (700ms). When
  the shell unmounts (sign-out) the bridge posts the document's own palette once,
  without `chromeSource`, so the sign-in screen does not keep the chrome's
  colours; a bridge that has remounted meanwhile skips it.
  `admin/test/native-chrome-theme-bridge.test.ts` mounts the real bridge.

  The current phone apps have no page to read. `mobile/src/core/theme/service.ts`
  applies the same choice rules (`theme-resolution.ts`) with colours that
  `node scripts/native-theme-palettes.mjs` copies out of `admin/src/styles.css`.
  `pnpm lint:native-palettes` fails when the copy is out of date.
- **`nessie:haptic { haptic }`.** `admin/src/lib/haptics.ts` posts it (`kind` one
  of `light | medium | heavy | selection | success | warning | error`) inside an
  older phone, and falls back to the browser's Vibration API for
  `warning`/`error` everywhere else. The current apps' screens use the
  system's feedback directly.
- **`nessie:app-icon { icon }` bridge message.** Your settings → Appearance shows
  an *App icon* panel (`admin/src/pages/settings/appearance/AppIconPanel.tsx`)
  only when `window.__nessieNativeShell.appIcon` is `true` — an iOS build that
  carries `mobile/modules/nessie-app-icon`. Picking *Dark* (the primary icon)
  or *Light* posts the message; `mobile/src/admin-host/shell-messages.ts` changes
  the icon and answers `nessie:native-app-icon` with the one in effect, also kept
  on `window.__nessieNativeAppIcon`. The panel shows that answer, not the tap.
  The light set is compiled into the asset catalog as `AppIconLight` by
  `mobile/plugins/with-light-app-icon.js`. Every icon and favicon is generated
  from one geometry by `assets/logo/generate.py`.
- **The selected tab and Back come from `nessie:screen`**, never from matching a
  path. `nessie:back-state { hasBackDepth }` stays for phones older than it, and
  no longer overrides Back once a `nessie:screen` has arrived.
- **Hosted authorization URL acknowledgement.** The admin can post
  `nessie:connector-authorization { authorizationUrl, requestId? }`. The
  native shell still validates the credential-free HTTPS URL and awaits
  `Linking.openURL`; when a request id is present it returns the result as the
  `nessie:native-connector-authorization-result` event with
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

`nessie:screen` names the same closed lists: the work sections, Finance,
Computers and the nine family ids, as far as the phone advertised them in
`screenSections`. Phones older than that list discard family sections.

Older phones also advertise the family addresses they draw themselves in
`nativeFamily` (`admin/src/navigation/native-family-routes.ts`). The current apps
draw every family address. `packages/screen-bar/src/family.ts` is the one list,
and `FamilyRoute.swift` and `FamilyRoute.kt` name the same sections.

Nessie Family has its own tab bar and side column, drawn natively in the family
design (`FamilyChrome.swift`, `FamilyChrome.kt`). The app core says what stands
in them (`mobile/src/core/navigation/family-chrome.ts`), places the view and
hides the bar (`mobile/src/components/FamilyShellChrome.tsx`). A phone shows the
person's own tabs and More, which is a section with an address of its own
(`/family/more`); from 700 points wide every section stands in a column, with
icons alone below 1,000. Each section has its own stack. The bar stays on a
section's first screen, also one reached through More, and anything opened from
there covers it. The sections keep the order the family design gives them: they
cannot be moved. Help opens the website in the phone's browser. Checks:
[the native family screens](../testing/focused-gates/family-native.md).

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
behind Custom Tabs) joins the first one. The current apps sign in on their own
screens with the same callbacks (`mobile/src/core/sign-in/flow.ts`).

The shell also publishes which app it is, `window.__nessieNativeShell.app`
(`APP_VARIANT.id`: `nessie` or `family`). The page skips the host lookup on the
shell's own origin, so `useTenantHost` takes the family interface app from
`nativeInterfaceApp()` instead: the router's basename is `/app`, the family
manifest applies and `useSignInBrand` shows the family sign-in screen, as a
browser on the family address gets them. A shell that names no app is Nessie.
### Native links and account consent

iOS, Android and the macOS wrapper associate work app paths at
`app.nessie.works` and team paths at `<organisation>.nessie.works`. Nessie
Family on iOS and Android associates its own pages under
`family.nessie.works/app`. The corresponding association files are served
directly by the admin and website images at `/.well-known/`; the apex hosts
the wildcard association. The [hosted link parser](../../packages/schemas/src/native-hosted-link.ts)
turns such a link into an address inside the app. A new section is added to that
parser, to `mobile/variants/hosted-links.js` and to the `app` and `root`
association files; `mobile/src/core/app-links.test.ts` fails when they differ.
The macOS wrapper does not claim `/browser-window`, which it opens in a window
of its own.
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

A web action may carry a button ref for an anchored popover, such as Find and
Filter over a spreadsheet. It stays in the web renderer and never enters the
published descriptor.

### Document link sharing

The shared document header offers **Share link** for existing files, documents
and spreadsheets. It shares a stable, selected-team document address with the
current title; it grants no access and sends no token or file bytes. Recipients
must sign in and already have access. Browser hosts use Web Share when available,
otherwise copy the link with an explicit confirmation.

The current apps share from their own document screens. An older phone advertises
`linkShare: true`, takes `nessie:share-link { id, title, url }` for a bounded,
credential-free address of its own origin, and answers
`nessie:native-link-share-result` with `opened`, `dismissed` or `failed`;
`opened` does not claim delivery to a recipient. Phones without the capability
get an instruction to update or use a browser.

Focused bridge and local browser checks are in
[mobile document actions](../testing/mobile-document-actions.md).

### Links that leave Nessie

The current phone apps never load a web address themselves. An address of the
app opens its native screen (`mobile/src/core/links/classify.ts`). A meeting link
goes to the operating system only when its origin is Google Meet, Teams or the
configured Jitsi host (`mobile/src/lib/call-external-url.ts`). Every other
`http:`/`https:` link opens in the system browser or in its view over the app,
with none of the app's session. Other schemes are refused.

### Embedded Kelpie browser

The complete browser belongs to the pinned Kelpie SDK. The hosted admin's
Browsers home and conversation picker share OpenNativeKelpie. NativeKelpieBridge
requests the existing person's scoped grant at POST /api/v1/integrations/kelpie/session; it handles
provider renewal and returns sign-in/sign-out to the existing Nessie account flow.
The host does not construct another toolbar, tabs or identity store. In the
current phone apps `mobile/src/core/services/kelpie.ts` speaks the same protocol
to the Kelpie module, without a page between them.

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
