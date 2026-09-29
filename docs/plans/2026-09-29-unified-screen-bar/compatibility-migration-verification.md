# Compatibility, migration, verification, docs

Chapter of [Unified screen bar](overview.md). How the two ends stay talking
while they update at different times, the tranches, how each is proved, and
which chapters are rewritten.

## Compatibility

The hosted admin updates first and every installed app later, at its own pace
— and only when a person installs a new build: the Android direct-download
path prompts and waits, and iOS distribution is pending an approved Apple
account, so no installed app updates itself. Three cases, each answered by one
function in `packages/screen-bar/src/v1.ts` and one flag in the shell's own
hello.

### The flag

`window.__nessieNativeShell` gains `screenBar: 2` in `nativeShellInfoScript`
(`mobile/src/lib/native-shell.ts:43-48`), beside `screenSections`, `voiceCall`
and `appIcon` — the precedent for "an installed shell says what it accepts"
(`docs/navigation/native-shell.md:538-559`). The admin reads it through
`NativeShellInfo` (`admin/src/lib/native-shell.ts:14-18`, which gains the
field) and `useNativeShellInfo` (`navigation/mobile-shell.ts:11-22`). Absent
means 1. There is no app-version field in the bridge today (the only version
rides the push registration event) and none is added: a capability number
names what the shell can draw, which is the question; a build number would
need a table.

### New admin, old shell (v1 only)

The old guard refuses a whole bar over one unknown `kind`
(`mobile/src/lib/native-shell-message.ts:213-238`) and drops it silently
(`native-shell-message-handler.ts:73-82`), so an old shell must never see a v2
body. The bridge decides per message:

- `screenBar >= 2` → the v2 envelope, on `nessie:screen-bar`.
- otherwise → `projectScreenBarV1(bar)`: the flat v1 body
  (`NativePhoneNavigationBridge.tsx:103-126`), with `hasDescriptor`, `back`
  from `leading.kind === 'back'`, and `actions` from `items` — the four v1
  kinds pass through, `account`/`focus`/`team` are **omitted** (the old shell
  draws those lanes itself from `nessie:account` and `nessie:team`, which the
  admin keeps posting), `subtitle`, `badge`, `accessibilityLabel` and menu
  separators and notes are dropped, `collapse: 'never'` maps to nothing (v1
  had no pin), `icon` is sent only when it is `columns` → `'panel-right'`.

The old shell keeps behaving exactly as it does today, including the root
lanes it derives from "no Back" (`native-shell-layout.ts:203-206`), because a
root's projected v1 bar has `back: null` and, with the shell items omitted,
`actions: []` — unless the root carries page items (the Docs root's New and
Sort), which today's `rootKeepsToolbar` rule kept out of the bar. The
projection keeps that behaviour for v1 shells: at a tab root it sends
`actions: []` and the web keeps drawing the root toolbar for them
(`ScreenHeader.tsx:140-157` survives inside the v1 branch until T6). The old
globals `__nessieScreenBarBack()` / `__nessieScreenBarAction(id, itemId?)`
stay registered with their current meaning (current layer) beside the new
layer-keyed ones.

`nessie:screen`, `nessie:screen-transition`, `nessie:account`, `nessie:team`,
`nessie:workspace` (the pre-rename alias, `TeamSwitcher.tsx:199-201`) and
`nessie:toolbar-state` are posted unchanged until T6.

### New shell, old admin (no `version`)

A new shell receives the flat body. `parseScreenBarMessage` treats a message
with no `version` as v1 and `upgradeScreenBarV1` turns it into the v2 model:
`leading` from `back`, `subtitle: null`, items from actions with
`collapse: 'auto'` and `badge: null`; at a layer with `hasDescriptor && back === null`
the upgrade adds the `team` leading and the `focus` and `account` items, which
is what the old shell drew for that case. **That "no Back means root lanes"
heuristic lives only inside this adapter**, is the one place in the v2 code
that infers a lane from anything but a declared `leading`, and is deleted
with the adapter in T6. So the new renderer never has a second code path: one
reducer, one bar component, and the v1 wire is one adapter at the door. The
shell keeps answering `nessie:toolbar-state` for the tablet row the same way
until the admin posts a shell descriptor.

### Retirement (T6)

The default trigger, pending Ondrej's answer to question 1: T6 lands in the
first change after **ninety days from the later of two dates — the tagged iOS
build and the tagged Android build that first advertise `screenBar: 2`
(`mobile/package.json` → `build:device:ios`, `build:device:android`)** — and
only once Ondrej has confirmed that no device he still carries runs an older
build. A calendar ends the window, not an assumption that installed apps have
moved on, because they do not move on their own. When it lands: delete
`projectScreenBarV1` and `upgradeScreenBarV1`, the unkeyed globals, the
`rootKeepsToolbar` branch, `nessie:toolbar-state` and `NativeIPadToolbarBridge`,
`ToolbarAction`/`ToolbarState`, the `nessie:workspace` post and
`__nessieToggleWorkspaceMenu` alias (`TeamSwitcher.tsx:27-28, 176, 199-201`),
and the old guards in `native-shell-message.ts`. The hosted admin is one
deployment, so the shell's v1 adapter has nothing older than T1 to meet from
the day T1 ships; it goes in the same change for symmetry.

## Tranches

Each tranche is one agent's worth of work, independently shippable, and ends
with something a person can reach. Files are named so the agent can start
without rediscovering the map; "new" marks a file that does not exist. The
order is fixed by one dependency: pages must author icon names (T2) before a
native renderer promises to draw them (T3), or the first v2 bar would carry
`icon: null` on every item but one.

### T1 — The package, the v2 store, `ScreenHeader role`; v1 on the wire

Reachable: every panel header is `ScreenHeader role="panel"` at 1280 and
390px; the phone browser's root header and every native app look exactly as
they did.

- `packages/screen-bar/` (new): `package.json`, `tsconfig.json`,
  `src/{index,types,version,icons,parse,v1,schema,fixtures}.ts`,
  `scripts/generate-artifacts.mjs`, `schema/screen-bar-v2.json`,
  `fixtures/*.json`, `tests/*.test.ts` (ajv drift test, parser table, v1
  round-trip). `pnpm-workspace.yaml` needs nothing (`packages/*`).
- `admin/package.json` (dependency), `admin/src/navigation/screen-bar.ts`
  (types from the package; `Entry` gains `handlers`; `screenBarFor` returns
  the entry), `useScreenBar.ts` (rename of `useScreenBarPublisher`, with the
  `layerKey` option; delete `useNativeBarHeader.ts` and its stale "seven"
  comment with it), `ScreenBarLayer.tsx` (unchanged), `NestedStage.tsx:153-161`
  (v2 fallback).
- `admin/src/components/shared/ScreenHeader.tsx` (`role`, `subtitleContent`,
  `toPublishedBar`, `leading: team` at a root, `useNativeScreenBar()` in place
  of the iOS-only gate for the *hidden* decision while the bridge still posts
  v1 to iOS), `screen-bar-actions.ts` → `toPublishedBar` (the wire `icon` is
  `barIcon` mapped into the package vocabulary: `'panel-right'` → `columns`),
  `page-header-action-types.ts` (`pinned` → `collapse`; `barIcon` stays until
  T2).
- `admin/src/layouts/admin-shell/NativePhoneNavigationBridge.tsx` (post v2 or
  the v1 projection by `screenBar`; layer-keyed globals beside the old; the
  store subscription that will also carry `shell` in T5),
  `PhoneContextualRoot.tsx` (renders the root `ScreenHeader`, hidden while
  `MobileWebHomeHeader` still draws the browser's root header),
  `AdminShellLayout.tsx` (`rootBarItems` on `ShellState`, appended at roots on
  `hideTopBar && single`; nothing removed yet).
- The six publishers: `AgentScreenPanel.tsx`, `AgentConversationsPanel.tsx`,
  `DashboardWorkspacePanel.tsx`, `ThreadReplyPanel.tsx` (with `t()` for its
  titles), `KnowledgePane.tsx`, `ColumnBrowserColumn.tsx` → `ScreenHeader role="panel"`.
- `admin/src/navigation/mobile-shell.ts` (`useNativeScreenBar`),
  `admin/src/lib/native-shell.ts` (`screenBar?: number`).
- Tests: `admin/test/screen-bar.test.ts` (handlers per layer, v1 projection,
  layer-keyed dispatch), `screen-header.test.ts` (the `role` shapes, the
  shrunken `HAND_ROLLED_HEADER_ALLOWLIST` — the four panels leave it —, the
  publisher gate as "`useScreenBar(` in `ScreenHeader`, `NestedStage`,
  `AdminShellLayout` only"), `conversation-details.test.ts` untouched.
- Translations: `common.json` gains the thread panel's titles and the root
  section titles where missing, in all seven catalogues.

### T2 — Icons by name; `ResponsivePageHeader` over items; the root header

Reachable: every web header draws its marks from the registry at 1280 and
390px; a phone browser's root header is the root's `ScreenHeader` — team
switcher, Recents, Alerts with its count, account, and Focus if question 2
says so; the theme sheet from `test:e2e:page-header` is re-shot.

- `admin/src/components/shared/ResponsivePageHeader.tsx` (`items` + handlers;
  `account`, `focus`, `team` renderers; `<Icon>`), `PageHeaderMenu.tsx`
  (entries), `page-header-action-types.ts` (`icon: ScreenBarIcon`; delete
  `outlineIcon`, `barIcon`), `useResponsivePageHeaderOverflow.ts:22-26`
  (drop `ACCOUNT_MENU_WIDTH`).
- `admin/src/components/primitives/icons/registry.ts` (`moon`),
  `layouts/admin-shell/FocusModeButton.tsx` (new; the rail's moon and the
  header's `focus` item), `SidebarRail.tsx:112-132` (uses it; the inline path
  at :127-130 goes), `admin/test/icon-library.test.ts:21, 32` (`ENFORCED_ROOTS`
  gains `components/shared/`; the rail's allowlist reason narrows or goes).
- `MobileWebHomeHeader.tsx` (deleted), `AdminShellLayout.tsx:182, 199, 426`
  (`showMobileWebHomeHeader`, `showHeaderAccountMenu` and the mount go),
  `ShellStateContext.tsx:36-47` (`useHeaderAccountMenuVisible`,
  `HeaderAccountMenu` deleted), `PhoneContextualRoot.tsx` (the root header is
  now visible on the phone browser).
- Producers: the twenty-two annotated page files, `ChannelHeader.tsx`,
  `chat-tools.ts:186`, `rename-conversation.ts`, `finder-toolbar-actions.ts`,
  `board-type-filter-action.ts`, `WorkflowDesignerHeader.tsx`,
  `ProjectPageHeader.tsx`, `SettingsPanel.tsx` — each `icon: faX` /
  `outlineIcon: Lucide` becomes a name; a mark the registry lacks is
  registered first (`registry.ts`).
- Tests: `page-header-actions.test.ts`, `screen-bar-icons.test.ts` (new),
  `native-touch-navigation.test.ts:137, 361` (the root header cases move to
  `ScreenHeader`), `screen-header.test.ts` (the root render on a phone
  browser: team leading, no visible title, the shell items).

### T3 — iPhone renderer v2

Reachable: an iPhone build shows a subtitle under a detail's title, Alerts with
its count in the root bar, More holding Recent channels, an icon item beside a
primary (the names T2 put on the wire), and a localized Cancel.

- `mobile/package.json` (dependency), `mobile/src/lib/native-shell.ts:43-48`
  (`screenBar: 2`); one `npx expo export --platform ios` first, and
  `mobile/metro.config.js` only if that bundle proves Metro cannot see the
  package ([descriptor.md → "Metro"](descriptor.md#1-where-the-definition-lives)).
- `mobile/src/lib/native-shell-layout.ts` (delete :66-119 types, :187-207
  `shouldShowNativePhoneRootLanes`), `native-shell-message.ts` (delete
  :204-238; parse through the package), `native-shell-message-handler.ts:64-82`,
  `native-screen-bar.ts` (the width rule replaces `partitionNativeScreenBarActions`;
  `nativeScreenBarSheetLabels` takes the Cancel label), `native-screen-bar-state.ts`
  (`bar: null`; `shell` never becomes current).
- `mobile/src/components/NativeScreenBar.tsx` (rename of `NativePhoneNavBar.tsx`;
  leading `team`, subtitle, slots, `account`/`focus` draws),
  `NativeBarOverflow.tsx` (new; the iOS half is today's code),
  `NativePhoneHeader.tsx` (deleted), `NativePhoneConversationMenuChrome.tsx`
  (creation lane only), `mobile/App.tsx:755-801` (one mount).
- `mobile/src/i18n/locales/*/native.json` (nothing new; `toolbar.cancel` now
  used by both sheets).
- Tests: `native-screen-bar.test.ts` (the budget per width class and leading
  kind, More guaranteed, pinned ids, disabled kept), `native-shell-message.test.ts`
  (v2 parse, v1 upgrade, refusal table), `native-shell-layout.test.ts:186-205, 240-265`
  (Android unchanged in this tranche), `screen-bar-icons.test.ts` (new).

### T4 — Android phone

Reachable: an Android phone build shows a native title, Back and actions, one
band of one height on every screen, and no web header beneath it.

- `mobile/src/lib/native-shell-layout.ts:170-171` (Android takes
  `pastAuthGate`), `mobile/App.tsx:727-801` (the bar mounts on Android),
  `NativeBarOverflow.tsx` (the Android sheet), `webview-inject.ts:83-88`
  (delete the top-bar padding reset).
- Admin: nothing — `useNativeScreenBar()` already hides the header for any
  phone shell advertising `screenBar: 2`; the bridge already posts v2 to it.
  Confirm `admin/src/styles.css:1435-1502` (`has-native-android-shell`) needs
  no new rule: the frame inset is the shell's.
- Tests: `native-shell-layout.test.ts` (the constant band on Android; the
  `/channels/new` case), `android-dock.test.ts` untouched,
  `test:e2e:android-dock` re-run (the frame contract it defends is unchanged
  by a band that no longer changes height).

### T5 — The tablet shell row

Reachable: an iPad and an Android tablet draw their top row from the shell
descriptor: team, history, recents, search, help, Alerts with a badge, Focus,
account; the iPad's `icons` mode has its toolbar back.

- Admin: `AdminShellLayout.tsx` publishes the shell descriptor through
  `useScreenBar(…, { layerKey: 'shell' })` on `split` in a native shell;
  `NativePhoneNavigationBridge.tsx` posts `screenBarFor('shell')` on change
  beside the current layer's bar; `NativeIPadToolbarBridge.tsx` keeps posting
  `nessie:toolbar-state` until T6 and its `__nessieToolbarAction` becomes the
  shell items' handlers.
- Mobile: `IpadNativeChrome.tsx:101-155` renders `bars.shell` through the same
  item components as the phone bar, with `getIpadTopChromeLayout`
  (`ipad-native-chrome.ts:142-238`) as the budget; `IpadNativeToolbar.tsx`
  and `IpadNativeOverflowMenu.tsx` are deleted; `AndroidTabletTabBar.tsx` is
  unchanged and the Android `split` band is the same `NativeScreenBar` fed
  `bars.shell`. `native-shell-presentation.ts:200-211` (`toolbar-state`) stays
  until T6.
- Tests: `ipad-native-chrome.test.ts`, a new `shell-bar.test.ts` in the admin
  (the shell descriptor's items, their `disabled` from the ledger, published
  on `split` only, retired on `single`), `screen-header.test.ts` (the gate's
  third file passes `layerKey`).

### T6 — Retire v1

Reachable: nothing new to see; the deletions in "Retirement" above, on the
default trigger there unless Ondrej sets another, with the docs'
`LEGACY_NATIVE_SHELL` markers removed.

## Verification

### Unit

- `packages/screen-bar/tests`: every fixture validates against the schema;
  the parser agrees with ajv on the fixtures and on a table of malformed
  inputs (a duplicate id, an unknown kind, a `badge` that is not an integer,
  a `menu` without `entries`, a `version` of 1 with v2 fields); the v1
  projection and upgrade round-trip a v2 root and detail to what today's wire
  carries (the shape at `NativePhoneNavigationBridge.tsx:103-126` pinned as a
  literal).
- `admin/test/screen-bar.test.ts` keeps its seven cases (:22-98) and gains:
  handlers are per layer and a tap names its layer; the v1 projection omits the
  shell items and maps `columns`; a root's descriptor carries the shell items
  only where `hideTopBar && single`; the `shell` key is published on `split`
  only.
- `admin/test/screen-header.test.ts`: the `role="panel"` render (an `h2`, no
  `document.title`, a bar over the layer), the root render on a phone browser
  (team leading, no visible title, recents, alerts, account, and focus per
  question 2), the gates above.
- `mobile/src/lib/*.test.ts`: the width rule per class and leading kind; the
  reducer with `bar: null` and with `shell`; the parse/upgrade path; the
  constant band on both platforms; the icon table.

### Browser suites

- **`test:e2e:screen-bar`** (new, pure fixture, `NESSIE_SCREEN_BAR_E2E_FIXTURE`,
  registered in `admin/vite.config.ts` beside the others (:37-63, :100-130) and
  in `turbo.json`'s `@nessie/admin#build` env (:19-41), run manually): renders
  `ScreenHeader` from the package's fixtures over a stubbed shell at 1280 and
  390px — a screen with title and subtitle, a panel, a root with the shell
  items and no visible title, every item kind, a menu with separators and
  notes, a badge, a disabled and a selected item, a danger tone, a `submit`
  button — and asserts the posted v2 message equals the fixture and the v1
  projection equals the literal, with the iOS shell globals injected the way
  `e2e/ios-nav-bar/run.mjs:49-62` does. Screenshots into
  `e2e/screenshots/screen-bar/`. Added in T1; the icon marks it photographs
  arrive in T2.
- **`test:e2e:ios-nav-bar`** (`admin/e2e/ios-nav-bar/run.mjs`): its
  assertions hold through T2 and grow in T3: the shell advertising
  `screenBar: 2` receives v2 with `layerKey` (:216-225 already pins the key
  shape) and item icons by name, the root's items include `account` and
  `focus`, the Docs root's New and Sort are items with no web toolbar left
  (:307-311 inverts), a tap through `__nessieScreenBarAction(layerKey, id)`
  runs the right layer's handler mid-transition, and a shell without the flag
  receives byte-identical v1.
- **`test:e2e:page-header`**: re-shot after T2.
- **`test:e2e:navigation`**, **`test:e2e:overlay-layer`**,
  **`test:e2e:android-dock`**: stay green; they pin the stack and the frame,
  which this does not alter.
- **`test:e2e:sidebar-menus`** as `before` / `after` and the compare: the
  phone-shell captures include the root header, so the expected structural
  change (T2: the same controls, one component, a bell) is recorded there.
- Screenshots at 1280 and 390px for every tranche, headless, on this
  worktree's admin port, per `AGENTS.md` → "Verification".

### Native

- **iOS** on the Mac host (`dictator@dictator.local`): `cd mobile && npx expo
  run:ios --port 8082` against a LAN-reachable admin
  (`docs/running-the-apps/mobile.md:319-321, 333`). Screenshots of a tab root
  (team, Alerts badge, More, Focus, avatar, no centre title), a conversation
  (Back, title, subtitle, primary, More), a Knowledge document stage, an open
  More sheet and a menu sub-sheet, the compose Flow, a cold start by push deep
  link (bare band, never root lanes), the band height measured equal on all of
  them, and the root at 375pt and 414pt widths (the four slots and the
  truncating team name). VoiceOver: the title reads as a header, the chevron
  speaks the published label, `account` and `focus` speak their labels and
  state, the team lane speaks its full name when truncated.
- **Android** on the Ubuntu host (`umac@umac.local`, SDK at `/home/umac/Android/Sdk`):
  `adb reverse tcp:8082 tcp:8082 && npx expo run:android --port 8082`
  (`mobile.md:322-323`) on an emulator and, for T4's acceptance, the signed
  APK on a device (`mobile.md:670-692`). The same screens as iOS, plus the
  Android sheet, hardware Back from a stage and from a detail, rotation on a
  tablet (the shell row in both orientations), and the keyboard up (the dock
  clearance rule, `native-shell.md:333-345`, unchanged). TalkBack for the
  same roles.
- Report which hosts actually passed, per the LAN rule in the global
  instructions; a simulator screenshot is not a device screenshot.

## Docs

Rewritten in the same turn as the code that changes them; superseded sections
are replaced, never patched.

- `docs/navigation/native-shell.md` §10: the `nessie:screen-bar` bullet
  (:74-109) becomes the v2 envelope, the reserved `shell` key and the pointer
  to the package's schema; the iOS-band bullet (:49-65) loses "screen-header
  replacement remains iOS-phone-only" and the Android sentence, and gains the
  `single`/`split` rule; the account-button bullet (:66-72) becomes "the
  `account` item"; the "web draws no header there" bullet (:125-143) loses the
  tab-root exception and its "seven components" sentence (:129-132) becomes
  "every panel is `ScreenHeader role="panel"`"; the Alerts/toolbar bullet
  (:217-228) records the bell as an item and, after T5, retires
  `nessie:toolbar-state`; the compatibility bullet (:538-559) gains
  `screenBar`.
- `docs/navigation/deep-links-and-headers.md` §9: "On the iOS phone shell the
  header is native" (:185-208) becomes "On a native phone the bar is native",
  with `role`, the descriptor and the one hook, and its list of screens that
  "draw their own header" (:198-205) goes; the `ScreenHeader` contract
  (:126-152) gains `subtitle` as a string, `subtitleContent`, and the rule
  that a `team` leading owns the title lane.
- `docs/navigation/stacks-and-layout.md` §6 (:283-287): the stage Back bullet
  stops naming iOS and Android separately.
- `docs/standards/design-system.md`: the page-header action rules (:191-246)
  say icons are registry names and the account menu's one home per layout; the
  icon-library bullet (:148-163) lists `components/shared/` as enforced after
  T2 and names `moon` as the Focus mark.
- `docs/plans/2026-09-05-ios-native-navigation-bar.md`: a status line at the
  top pointing here; §15's "Android keeps today's behaviour" and the
  "chevron reads Back" deferral are answered by this plan.
- `CLAUDE.md` → "Notes specific to Claude Code": one entry for
  `test:e2e:screen-bar`; the `ios-nav-bar` sentence in the 2026-09-05 plan's
  §15 moves into the same list if it is not already there.
- `docs/running-the-apps/mobile.md`: a sentence under "Simulators & emulators"
  only if T3's bundle check ends up needing a Metro change.
