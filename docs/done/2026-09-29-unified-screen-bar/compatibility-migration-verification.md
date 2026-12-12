# Compatibility, tranches, verification, docs

Chapter of [Unified screen bar](overview.md). What the one contract does and
does not keep, the four build tranches with their files and deletions, how
each is proved, and which chapters are rewritten.

## Compatibility

There is none to keep. The app is unreleased: the hosted admin and the native
shell are one contract in one repository, changed together in one PR. The wire
carries the descriptor and nothing else — no older body, no `version` field,
no capability flag in `__nessieNativeShell`, no adapter at either door — and
the web hides its header by the shell's platform and layout alone
(`useNativeScreenBar()`). Every path the descriptor replaces is deleted in the
tranche that replaces it, and each tranche below names its deletions. The
`LEGACY_NATIVE_SHELL` aliases the team lane still carries — the `nessie:workspace`
post and the `__nessieToggleWorkspaceMenu` global (`TeamSwitcher.tsx:176-179, 199-201`)
and their acceptance in the shell (`native-shell-presentation.ts:134, 215`;
`native-shell-message.ts:90`) — go the same way, each on its own side. What an
installed build older than this PR does against the new admin is not a case
the plan answers.

## Tranches

The work lands as **one PR from an integration branch**; the tranches are
build-order units for agents, not releases. A comes first. B1 and B2 start
from A's tree and run in parallel — B1 owns `admin/`, B2 owns `mobile/`, and
neither edits the other's files. C starts once both have landed. Each tranche
leaves the integration branch coherent on the side it touches — `typecheck`
and the unit tests green — while the native app may be out of step with the
web between A and B2: from A the admin posts the descriptor and hides its
header on every native phone shell, and until B2 the app's old guard refuses
that body, so an iPhone draws a bare band and an Android phone its old band
over a headerless page. That window closes inside the PR and never reaches a
person.

Files are named so an agent can start without rediscovering the map; "new"
marks a file that does not exist.

### A — The package, the store, `ScreenHeader role`, the six panels, the bridge

Web foundation. The web's render is unchanged in this tranche — `ScreenHeader`
still hands `ResponsivePageHeader` its `actions` — and only the wire and the
publishers change.

- `packages/screen-bar/` (new): `package.json`, `tsconfig.json`,
  `src/{index,types,icons,parse,schema,fixtures}.ts`,
  `scripts/generate-artifacts.mjs`, `schema/screen-bar.json`,
  `fixtures/*.json`, `tests/*.test.ts` (ajv drift test, parser table).
  `pnpm-workspace.yaml` needs nothing (`packages/*`).
- `admin/package.json` (dependency), `admin/src/navigation/screen-bar.ts`
  (types from the package; `Entry` gains `onBack` and `handlers`;
  `screenBarFor` returns the entry; `sameScreenBar` compares the new shape),
  `useScreenBar.ts` (`useScreenBarPublisher` renamed `useScreenBar`, with the
  `layerKey` option), `ScreenBarLayer.tsx` (unchanged), `NestedStage.tsx:153-161`
  (the fallback as a bar with `leading: back`).
- `admin/src/components/shared/ScreenHeader.tsx` (`role`, `subtitleContent`,
  `toPublishedBar`, `leading: team` and the shell items at a root,
  `useNativeScreenBar()` for the hidden decision), `screen-bar-actions.ts` →
  `toPublishedBar` (the wire `icon` from `barIcon` until B1: `'panel-right'` →
  `columns`), `page-header-action-types.ts` (`pinned` → `collapse`).
- `admin/src/layouts/admin-shell/NativePhoneNavigationBridge.tsx` (posts the
  envelope for the current layer on `useNativeScreenBar()`; registers the
  layer-keyed globals; the store subscription that also carries `shell` in C),
  `PhoneContextualRoot.tsx` (renders the root `ScreenHeader` where
  `useNativeScreenBar()` is true — on the phone browser `MobileWebHomeHeader`
  still stands until B1), `admin/src/layouts/AdminShellLayout.tsx`
  (`shellItems` on `ShellState`), `ShellStateContext.tsx` (`shellItems`),
  `shell-items.ts` (new: `shellItemsForRoot`), `TeamSwitcher.tsx`.
- The six publishers: `AgentScreenPanel.tsx`, `AgentConversationsPanel.tsx`,
  `DashboardWorkspacePanel.tsx`, `ThreadReplyPanel.tsx` (with `t()` for its
  titles), `KnowledgePane.tsx`, `ColumnBrowserColumn.tsx` → `ScreenHeader role="panel"`.
- `admin/src/navigation/mobile-shell.ts` (`useNativeScreenBar`).
- Translations: `common.json` gains the thread panel's titles and the root
  section titles where missing, in all seven catalogues.
- **Deletes:** `navigation/useNativeBarHeader.ts`; the admin's own descriptor
  types (`screen-bar.ts:37-82` — `ScreenBarIconName`, `ScreenBarAction`,
  `ScreenBarMenuItem`, `ScreenBarBack`, `ScreenBar`) and `toScreenBarActions`;
  the `rootKeepsToolbar` and `nativeRootToolbar` branches
  (`ScreenHeader.tsx:140-157, 243`) and `PhoneContextualRoot`'s `ROOT_BAR`
  (:8); the flat body with `hasDescriptor` and the `nativeIOSPhone` gate
  (`NativePhoneNavigationBridge.tsx:47, 98-128`); the unkeyed
  `__nessieScreenBarBack()` / `__nessieScreenBarAction(id, itemId?)`
  (:148-162); the `nessie:workspace` post and the `__nessieToggleWorkspaceMenu`
  global with their `LEGACY_NATIVE_SHELL` comments (`TeamSwitcher.tsx:171-179, 195-201`)
  and the assertion that pinned the post (`native-touch-navigation.test.ts:243`).
- **Tests:** `admin/test/screen-bar.test.ts` keeps its seven cases and gains
  handlers per layer and a tap that names its layer; a root's descriptor
  carrying `recents`, `alerts` and `account` only where `hideTopBar && single`,
  and `focus` at `/channels` alone; `screen-header.test.ts` (the `role`
  shapes, the shrunken `HAND_ROLLED_HEADER_ALLOWLIST` — the four panels leave
  it —, the publisher gate as "`useScreenBar(` in `ScreenHeader`, `NestedStage`,
  `AdminShellLayout` only"); `conversation-details.test.ts` untouched;
  `test:e2e:screen-bar` (new, below) with its wire assertions;
  `test:e2e:ios-nav-bar` rewritten to the envelope.
- **Done when:** `pnpm typecheck` and the admin and package unit tests are
  green; every panel header is `ScreenHeader role="panel"` at 1280 and 390px;
  the phone browser looks exactly as it did; the iOS nav-bar suite receives
  `{ layerKey, bar }` with the shell items at a root and a tap through
  `__nessieScreenBarAction(layerKey, id)` reaching the right layer.

### B1 — Icons by name, `ResponsivePageHeader` over items, the root header, the moon

Web, in parallel with B2. Owns `admin/` only.

- `admin/src/components/shared/ResponsivePageHeader.tsx` (`items` + handlers;
  `account`, `focus`, `team` renderers; `<Icon>`), `PageHeaderMenu.tsx`
  (entries), `page-header-action-types.ts` (`icon: ScreenBarIcon`),
  `useResponsivePageHeaderOverflow.ts:22-26`, `screen-bar-actions.ts`
  (`toPublishedBar` reads `icon` directly).
- `admin/src/components/primitives/icons/registry.ts` (`moon`),
  `layouts/admin-shell/FocusModeButton.tsx` (new; the rail's moon and the
  header's `focus` item), `SidebarRail.tsx:112-132` (uses it),
  `admin/test/icon-library.test.ts:21, 32` (`ENFORCED_ROOTS` gains
  `components/shared/`; the rail's allowlist reason narrows or goes).
- `PhoneContextualRoot.tsx` (the root header renders on every `single` layout;
  the web renderer draws it on the phone browser), `AdminShellLayout.tsx:182, 199, 426`,
  `ShellStateContext.tsx:32-47`.
- Producers: the twenty-two annotated page files, `ChannelHeader.tsx`,
  `chat-tools.ts:186`, `rename-conversation.ts`, `finder-toolbar-actions.ts`,
  `board-type-filter-action.ts`, `WorkflowDesignerHeader.tsx`,
  `ProjectPageHeader.tsx`, `SettingsPanel.tsx` — each `icon: faX` /
  `outlineIcon: Lucide` becomes a name; a mark the registry lacks is
  registered first (`registry.ts`).
- **Deletes:** `MobileWebHomeHeader.tsx` and its mount (`AdminShellLayout.tsx:426`),
  `showMobileWebHomeHeader` and `showHeaderAccountMenu` (:182, 199),
  `useHeaderAccountMenuVisible` and `HeaderAccountMenu`
  (`ShellStateContext.tsx:32-47`) with their injection
  (`ResponsivePageHeader.tsx:148, 434`) and `ACCOUNT_MENU_WIDTH`
  (`useResponsivePageHeaderOverflow.ts:23`); `outlineIcon` and `barIcon`
  (`page-header-action-types.ts:65, 71-72`) and the `'panel-right'` → `columns`
  mapping in `toPublishedBar`; the rail's inline moon path
  (`SidebarRail.tsx:127-130`); every FontAwesome and lucide value a header
  producer imported for an action.
- **Tests:** `page-header-actions.test.ts`, `screen-bar-icons.test.ts` (new),
  `native-touch-navigation.test.ts:137, 361` (the root header cases move to
  `ScreenHeader`), `screen-header.test.ts` (the root render on a phone
  browser: team leading, no visible title, Recents, Alerts, account; the moon
  at `/channels` and at no other root); `test:e2e:page-header` and
  `test:e2e:screen-bar` re-shot; `test:e2e:sidebar-menus` as `after`.
- **Done when:** the admin typechecks and its unit tests are green; every web
  header draws its marks from the registry at 1280 and 390px; a phone
  browser's root header is the root's `ScreenHeader` — team switcher, Recents,
  Alerts with its count, account, and the moon on Channels alone; no
  `IconDefinition` or `LucideIcon` reaches a header; the moon exists once.

### B2 — The iPhone and Android `NativeScreenBar`

Native phones, in parallel with B1. Owns `mobile/` only.

- `mobile/package.json` (dependency); one `npx expo export --platform ios`
  first, and `mobile/metro.config.js` only if that bundle proves Metro cannot
  see the package ([descriptor.md → "Metro"](descriptor.md#1-where-the-definition-lives)).
- `mobile/src/lib/native-shell-layout.ts` (`shouldShowNativePhoneNavBar`
  returns `pastAuthGate` on both platforms, :170-171), `native-shell-message.ts`
  (parse through the package), `native-shell-message-handler.ts:64-82`,
  `native-screen-bar.ts` (the width rule replaces `partitionNativeScreenBarActions`,
  :23-32; `nativeScreenBarSheetLabels` takes the Cancel label from
  `toolbar.cancel`), `native-screen-bar-state.ts` (`bar: null`; `shell` never
  becomes current; `layerKey: null` clears the current layer),
  `native-shell-presentation.ts`.
- `mobile/src/components/NativeScreenBar.tsx` (rename of `NativePhoneNavBar.tsx`;
  leading `team`, subtitle, slots, `account` and `focus` draws — `focus` only
  where the descriptor carries it), `NativeBarOverflow.tsx` (new; the iOS half
  is today's `NativePhoneNavBar.tsx:132-166`, the Android half a bottom sheet
  on `NativeCreationMenu`'s `Modal` + `BlurView` pattern),
  `NativePhoneConversationMenuChrome.tsx` (creation lane only),
  `mobile/App.tsx:727-801` (one mount on both platforms; the iOS landscape
  lane and an Android `split` window draw the same component fed `bars.shell`,
  bare until C).
- `mobile/src/i18n/locales/*/native.json` (nothing new; `toolbar.cancel` now
  used by both sheets).
- **Deletes:** `NativePhoneHeader.tsx` (with `NativePhoneToolbarControls`);
  `shouldShowNativePhoneRootLanes` (`native-shell-layout.ts:187-207`) and the
  `NativeScreenBar*` type copies (:66-119); the guards `isScreenBarAction` and
  `isScreenBarMessage` with `SCREEN_BAR_ACTION_KINDS` (`native-shell-message.ts:204-238`);
  `partitionNativeScreenBarActions` and the hard-coded `'Cancel'`
  (`native-screen-bar.ts:23-32, 51`); the `nessie:workspace` acceptance and
  its `LEGACY_NATIVE_SHELL` comments (`native-shell-presentation.ts:134, 215`;
  `native-shell-message.ts:90`; `native-shell-presentation.test.ts:44`); the
  injected Android rule that reset the web top bar's padding
  (`webview-inject.ts:87`).
- **Tests:** `native-screen-bar.test.ts` (the budget per width class and
  leading kind, More guaranteed, pinned ids, disabled kept, the Focus slot only
  when the item is present), `native-shell-message.test.ts` (the parse and
  refusal table), `native-screen-bar-state.test.ts` (`bar: null`, `shell`,
  `layerKey: null`), `native-shell-layout.test.ts:186-205, 240-265` (rewritten:
  the constant band on both platforms and the `/channels/new` case; the
  Android root-lane cases go), `screen-bar-icons.test.ts` (new),
  `android-dock.test.ts` untouched, `test:e2e:android-dock` re-run (the frame
  contract it defends is unchanged by a band that no longer changes height).
- **Done when:** `mobile` typechecks and its unit tests are green; an iPhone
  build draws every layer from the descriptor — the Channels root as
  team · 🕘 · 🔔 · ☾ · avatar, every other root without the moon, a detail's
  subtitle under its title, More holding the rest, a localized Cancel; an
  Android build draws the same bar with a bottom sheet, one band of one height
  on every screen and no web header beneath it.

### C — The tablet shell row

Admin, iPad and Android tablet, after B1 and B2.

- Admin: `AdminShellLayout.tsx` publishes the shell descriptor through
  `useScreenBar(shellBar, { active: split && nativeShell, layerKey: 'shell' })`
  with the items' handlers (history back and forward, recents, search, help,
  alerts — today's `__nessieToolbarAction` cases, `NativeIPadToolbarBridge.tsx:14, 40-`);
  `NativePhoneNavigationBridge.tsx` posts `screenBarFor('shell')` on change,
  on any native shell, beside the current layer's bar.
- Mobile: `IpadNativeChrome.tsx:101-155` renders `bars.shell` through the same
  item components as the phone bar, with `getIpadTopChromeLayout`
  (`ipad-native-chrome.ts:142-238`) as the budget; `App.tsx` feeds the Android
  `split` band and the iOS landscape lane the same `bars.shell`;
  `AndroidTabletTabBar.tsx` is unchanged.
- **Deletes:** `NativeIPadToolbarBridge.tsx` and its mount
  (`AdminShellLayout.tsx:458`); `nessie:toolbar-state` and `__nessieToolbarAction`;
  `mobile/src/components/native-toolbar-state.ts` (`ToolbarAction`,
  `ToolbarState`, `DEFAULT_TOOLBAR_STATE`); the `toolbar-state` reducer branch
  (`native-shell-presentation.ts:200-211`) and its message fields
  (`native-shell-message.ts:76`); `IpadNativeToolbar.tsx` and
  `IpadNativeOverflowMenu.tsx`.
- **Tests:** `ipad-native-chrome.test.ts`, `shell-bar.test.ts` (new, admin:
  the shell descriptor's items, their `disabled` from the ledger, published on
  `split` only, retired on `single`), `screen-header.test.ts` (the gate's third
  file passes `layerKey`), `native-shell-presentation.test.ts` (the
  `toolbar-state` cases go), `screen-bar.test.ts` (`shell` on `split` only).
- **Done when:** the workspace typechecks and every unit test is green; an
  iPad and an Android tablet draw their top row from the shell descriptor —
  team, history, recents, search, help, Alerts with a badge, Focus, account —
  the iPad's `icons` mode has its toolbar back, the iOS landscape lane draws
  the same row, and nothing posts or parses `nessie:toolbar-state`.

## Verification

### Unit

- `packages/screen-bar/tests`: every fixture validates against the schema;
  the parser agrees with ajv on structural fields in fixtures and malformed
  inputs (an unknown kind, a `badge` that is not an integer,
  a `menu` without `entries`, an envelope with a field the schema does not
  name, a `focus` item with an `icon`). Separate parser tests reject duplicate IDs
  with different content, which standard JSON Schema cannot express.
- `admin/test/screen-bar.test.ts` keeps its seven cases (:22-98) and gains:
  handlers are per layer and a tap names its layer; a root's descriptor
  carries `recents`, `alerts` and `account` only where `hideTopBar && single`
  and `focus` at `/channels` alone; the `shell` key is published on `split`
  only.
- `admin/test/screen-header.test.ts`: the `role="panel"` render (an `h2`, no
  `document.title`, a bar over the layer), the root render on a phone browser
  (team leading, no visible title, Recents, Alerts, account; the moon at the
  Channels root and at no other), the gates above.
- `mobile/src/lib/*.test.ts`: the width rule per class and leading kind; the
  reducer with `bar: null`, `layerKey: null` and `shell`; the parse path; the
  constant band on both platforms; the icon table.

### Browser suites

- **`test:e2e:screen-bar`** (new, pure fixture, `NESSIE_SCREEN_BAR_E2E_FIXTURE`,
  registered in `admin/vite.config.ts` beside the others (:37-63, :100-130) and
  in `turbo.json`'s `@nessie/admin#build` env (:19-41), run manually): a
  fixture page builds `ScreenHeader` props for each of the package's fixtures
  over a stubbed shell at 1280 and 390px — a screen with title and subtitle, a
  panel, the Channels root with the shell items and the moon and no visible
  title, another root without the moon, every item kind, a menu with
  separators and notes, a badge, a disabled and a selected item, a danger
  tone, a `submit` button — and asserts the posted message equals the fixture,
  with the shell globals injected the way `e2e/ios-nav-bar/run.mjs:49-62` does.
  A screenshots remain in `e2e/screenshots/screen-bar/`; B1 state and menu
  screenshots are in `e2e/screenshots/screen-bar-b1/`. The fixture accepts
  `?fixture=channels-root` and `?fixture=other-root` for exact native root bars,
  and forwards route/team/account state through the existing injected bridge.
- **`test:e2e:ios-nav-bar`** (`admin/e2e/ios-nav-bar/run.mjs`): rewritten in
  A to the envelope: the shell receives `{ layerKey, bar }` (:216-225 already
  pins the key shape), the Channels root's items include `account` and
  `focus`, the Docs root's New and Sort are items with no web toolbar left
  (:307-311 inverts), and a tap through `__nessieScreenBarAction(layerKey, id)`
  runs the right layer's handler mid-transition. B1 adds the icon names on the
  wire. The same run with `platform: 'android'` in the injected shell info
  (:52) asserts the identical envelope, because the predicate that hides the
  header and posts the bar reads the form factor and the layout, not the
  platform.
- **`test:e2e:page-header`**: re-shot after B1.
- **`test:e2e:navigation`**, **`test:e2e:overlay-layer`**,
  **`test:e2e:android-dock`**: stay green; they pin the stack and the frame,
  which this does not alter.
- **`test:e2e:sidebar-menus`** as `before` / `after` and the compare: the
  phone-shell captures include the root header, so the expected structural
  change (B1: the same controls, one component, a bell, and the moon on
  Channels) is recorded there.
- Screenshots at 1280 and 390px for every tranche, headless, on this
  worktree's admin port, per `AGENTS.md` → "Verification".

### Native

- **iOS** on the Mac host (`dictator@dictator.local`): `cd mobile && npx expo
  run:ios --port 8082` against a LAN-reachable admin
  (`docs/running-the-apps/mobile.md:319-321, 333`). Screenshots of the Channels
  root (team, Recents, Alerts badge, Focus, avatar, no centre title), the
  Projects root (the same without Focus), a conversation (Back, title,
  subtitle, primary, More), a Knowledge document stage, an open More sheet and
  a menu sub-sheet, the compose Flow, a cold start by push deep link (bare
  band, never root lanes), the band height measured equal on all of them, and
  the Channels root at 375pt and 414pt widths (the four slots and the
  truncating team name). VoiceOver: the title reads as a header, the chevron
  speaks the published label, `account` and `focus` speak their labels and
  state, the team lane speaks its full name when truncated.
- **Android** on the Ubuntu host (`umac@umac.local`, SDK at `/home/umac/Android/Sdk`):
  `adb reverse tcp:8082 tcp:8082 && npx expo run:android --port 8082`
  (`mobile.md:322-323`) on an emulator and, for B2's acceptance, the signed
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
  (:74-109) becomes the envelope, the reserved `shell` key and the pointer
  to the package's schema; the iOS-band bullet (:49-65) loses "screen-header
  replacement remains iOS-phone-only", the Android sentence and
  `shouldShowNativePhoneRootLanes`, and gains the `single`/`split` rule; the
  account-button bullet (:66-72) becomes "the `account` item"; the "web draws
  no header there" bullet (:125-143) loses the tab-root exception and its
  "seven components" sentence (:129-132) becomes "every panel is
  `ScreenHeader role="panel"`"; the Alerts/toolbar bullet (:217-228) records
  the bell as an item, the phone browser's root header as the root's
  `ScreenHeader` (B1), and the removal of `nessie:toolbar-state` (C).
- `docs/navigation/deep-links-and-headers.md` §9: "On the iOS phone shell the
  header is native" (:185-208) becomes "On a native phone the bar is native",
  with `role`, the descriptor, the one hook and `useNativeScreenBar()` as the
  switch, and its list of screens that "draw their own header" (:198-205)
  goes; the `ScreenHeader` contract (:126-152) gains `subtitle` as a string,
  `subtitleContent`, and the rule that a `team` leading owns the title lane.
- `docs/navigation/stacks-and-layout.md` §6 (:283-287): the stage Back bullet
  stops naming iOS and Android separately.
- `docs/standards/design-system.md`: the page-header action rules (:191-246)
  say icons are registry names and the account menu's one home per layout; the
  icon-library bullet (:148-163) lists `components/shared/` as enforced after
  B1 and names `moon` as the Focus mark.
- `docs/plans/2026-09-05-ios-native-navigation-bar.md`: a status line at the
  top pointing here; §15's "Android keeps today's behaviour" and the
  "chevron reads Back" deferral are answered by this plan.
- `AGENTS.md` → "Notes specific to Claude Code": one entry for
  `test:e2e:screen-bar`; the `ios-nav-bar` sentence in the 2026-09-05 plan's
  §15 moves into the same list if it is not already there.
- `docs/running-the-apps/mobile.md`: a sentence under "Simulators & emulators"
  only if B2's bundle check ends up needing a Metro change.
