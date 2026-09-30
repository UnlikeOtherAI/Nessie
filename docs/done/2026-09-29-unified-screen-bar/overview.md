# Unified screen bar — one descriptor for every top bar

Status: **implemented**, 2026-09-29. The design and original inventory below
record the approved scope; the [verification record](verification.md) records
the delivered behavior and its validation. It succeeds
[`2026-09-05-ios-native-navigation-bar.md`](../2026-09-05-ios-native-navigation-bar.md),
whose iOS-only bar is the seed this generalises, and it changes the native
shell contract in [`docs/navigation/native-shell.md`](../../navigation/native-shell.md) §10.

## Table of Contents

- [The descriptor and the action model](descriptor.md) — the schema and its
  JSON Schema, icons, i18n, priority and collapse; how a tap travels back, what
  a host may do locally, stale ids.
- [Publishers and renderers](publishers-and-renderers.md) — the one hook every
  screen declares through, how layers, stages, overlays and transitions keep
  working, how the team switcher, account and Focus become items; what each of
  the web, iPhone, iPad, Android phone, Android tablet and the desktop shell
  draws.
- [Compatibility, tranches, verification, docs](compatibility-migration-verification.md)
  — the one contract and what it does not keep, the four build tranches with
  their files and deletions, the tests and device checks, the chapters that
  are rewritten.

## What Ondrej asked for

> On the iPhone app we currently have the same header — the team selector, the
> user menu and Focus — on every single top-level screen. I want to unify the
> interface and make it more flexible. On the web we actually have different
> components and different things in different panels up top, and I want to
> start following the same standard. I want to be able to have a title and a
> subtitle. I want different buttons and tools in the top right, and to have
> this native bar fully flexible. To keep it always consistent — the same for
> Android — I need some kind of JSON that defines what is in the bar and an
> action for what happens when it is tapped. With this JSON we can drive the
> options on the web, on Android, in the native apps and everywhere.

> This is a greenfield project. We're not going to be holding on to any old
> ways of doing things. The app hasn't been released, so just start making
> changes and remove the old ones.

> The Focus will be on the phone as it is right now, but it'll be only in the
> Channels on the menu page.

## Outcome

One declarative descriptor per stack layer says what the top bar holds — a
title and a subtitle, a leading control (Back, the team switcher, or nothing),
and trailing items, each with an icon name, state and an `id` the host
dispatches back. The account menu, Alerts and Recent channels are ordinary
items a root declares; Focus is an item the Channels root alone declares. None
of them is chrome the shell hard-wires. The web renders its header from it;
the iPhone and Android phones draw their native bar from it; the iPad and
Android tablets draw their native top row from the same shape; the desktop
shell has no native header and is served by the web renderer. The descriptor
lives in one shared package both `admin/` and `mobile/` import, with a JSON
Schema generated from it. The wire carries that descriptor and nothing else:
the app is unreleased, so there is no older format to speak and no flag to
negotiate, and every path the descriptor replaces is deleted in the tranche
that replaces it.

## The principles this plan is decided by

Ondrej's own test for design questions: super useful and efficient for the
person, close to invisible, and architecturally to the point — one mechanism
per concept, one owner, no patches upon patches, no parallel paths left behind.
Every question below is settled from those.

## What is there today

A fuller inventory with citations is in
[publishers-and-renderers.md → "The web inventory"](publishers-and-renderers.md#the-web-inventory).
The shape of it:

- **A per-layer bar store exists, for the iPhone only.**
  `admin/src/navigation/screen-bar.ts` keys descriptors by the stack's
  `layerKey` and stacks publishers within a layer (`publishScreenBar`, :111-133;
  `screenBarFor`, :147-152; `setLayerFallback`, :169-180). The descriptor is
  `{ title, back: { label, onBack } | null, actions }` (:78-82) and an action
  carries a `perform` closure beside its data (:54). `useScreenBarPublisher`
  publishes after every render and removes only on unmount
  (`navigation/useScreenBar.ts:23-36`). The bridge posts it as
  `nessie:screen-bar` only when `useNativeIOSPhoneApp() && phoneLayout`
  (`layouts/admin-shell/NativePhoneNavigationBridge.tsx:47, 97-128`) and
  answers taps through `__nessieScreenBarBack` / `__nessieScreenBarAction`
  (:148-162), ignoring a disabled or unknown id (:155).
- **Two publishers, one hidden switch.** `ScreenHeader` publishes
  (`components/shared/ScreenHeader.tsx:145-152`) and paints no bar on the iOS
  phone shell (:176-230, the `h1` kept `sr-only` at :192). Six components draw
  their own header and publish through `useNativeBarHeader`
  (`navigation/useNativeBarHeader.ts:25-34`): `AgentScreenPanel`,
  `AgentConversationsPanel`, `KnowledgePane`, `DashboardWorkspacePanel`,
  `ColumnBrowserColumn`, `ThreadReplyPanel`. The hook's own comment still names
  seven, including a `ConversationInfoFlow` that no longer exists (:9-12;
  `test/conversation-details.test.ts:92-100` asserts the file is gone —
  `ConversationDetails.tsx:135-156` renders `ScreenHeader` now), and
  `docs/navigation/native-shell.md:129-132` and
  `docs/navigation/deep-links-and-headers.md:198-205` say seven too. A tab root
  publishes an empty bar (`layouts/admin-shell/PhoneContextualRoot.tsx:8, 11`)
  so the band shows the team and account lanes; a root with actions keeps its
  web toolbar instead (`ScreenHeader.tsx:140-157`).
- **The web has one header component and a spread of header-like bars.**
  `ScreenHeader` composes `ResponsivePageHeader`
  (`components/shared/ResponsivePageHeader.tsx`), whose measured overflow into
  More (`useResponsivePageHeaderOverflow.ts:82-138`) and role classes
  (`ResponsivePageHeader.tsx:95-115`) are the web's action lane. Its actions
  carry web icons as `IconDefinition`/`LucideIcon` values
  (`page-header-action-types.ts:71-72`) and one separate native glyph name,
  `barIcon` (:65), whose whole vocabulary is `'panel-right'`
  (`navigation/screen-bar.ts:37`; produced once, in
  `components/features/channels/tool-rail/chat-tools.ts:186`). Beside it: a
  desktop `TopBar` with history, search, the bell and — on the mobile layout —
  the account menu (`layouts/admin-shell/TopBar.tsx:52-101`); a phone
  browser's `MobileWebHomeHeader` at tab roots with the team switcher, recents,
  bell and account (`layouts/admin-shell/MobileWebHomeHeader.tsx:14-29`); an
  account menu injected into every `ResponsivePageHeader` on a phone browser
  (`ResponsivePageHeader.tsx:148, 434`; `ShellStateContext.tsx:41-47`); and
  four panels with hand-rolled `<header>` rows.
- **Native shells disagree.** The iPhone band is one constant height past the
  auth gate (`mobile/src/lib/native-shell-layout.ts:159-172`) and either draws
  the root lanes — team, Focus, account, and no title
  (`mobile/src/components/NativePhoneHeader.tsx:152-225`) — or the screen's
  Back, title and actions from `NativePhoneNavBar`, decided by whether the
  published descriptor has a Back (:187-207; `mobile/App.tsx:755-801`).
  Android draws the root lanes **on every screen with a dock**, phones and
  tablets alike (`native-shell-layout.ts:191`; `App.tsx:222` reports every
  non-iPad device as `formFactor: 'phone'`), and never receives a descriptor:
  its title, Back and actions stay in the WebView under a 64pt band that
  repeats the same three controls. The iPad draws a top row of its own — team
  switcher, history and help toolbar, section strip, overflow, Focus and
  account (`mobile/src/components/IpadNativeChrome.tsx:101-155`) fed by
  `nessie:toolbar-state` (`NativeIPadToolbarBridge.tsx:22-39`) — and no screen
  title or actions. The iPhone's overflow is `ActionSheetIOS`
  (`NativePhoneNavBar.tsx:150-166`), which does not exist on Android; the
  sheet's trailing "Cancel" is hard-coded English
  (`mobile/src/lib/native-screen-bar.ts:51`).
- **The wire guard is brittle.** The native guard requires every action's
  `kind` to be one of four and refuses the **whole bar** otherwise
  (`mobile/src/lib/native-shell-message.ts:213-238`); a refused message is
  silently dropped and the bar keeps its previous contents
  (`native-shell-message-handler.ts:73-82`). The two sides hold separate
  copies of the descriptor types and guards, so nothing stops them drifting.
- **The desktop shell draws no header.** macOS uses an overlay title bar with
  the title hidden (`desktop/src-tauri/tauri.macos.conf.json:17-19`), Windows
  and Linux draw their own window controls (`admin/src/layouts/DesktopWindowFrame.tsx:32-33, 77-87`),
  and the only chrome command is the window colour (`desktop/src-tauri/src/shell.rs:134`,
  called from `admin/src/lib/desktop-chrome.ts:26-32`). The web `TopBar` is the
  desktop's bar, with drag regions (`TopBar.tsx:55-61, 87-95`).
- **`mobile/` shares no code with the admin.** It is a pnpm workspace member
  with no `@nessie/*` dependency (`mobile/package.json`), a bare
  `getDefaultConfig` Metro config, and its own copies of the descriptor types
  (`native-shell-layout.ts:66-119`) and guards.

## The design, in ten decisions

Each is argued in its chapter; this is the list to hold in one hand.

1. **One package, source of truth: `packages/screen-bar` (`@nessie/screen-bar`, new).**
   Plain TypeScript with no runtime dependency, exporting its source the way
   `@nessie/sign-in-surface` does (`packages/sign-in-surface/package.json:6-10`),
   so Vite, `tsx` and Metro all read it without a build step. It holds the
   types, the reserved layer key, the icon vocabulary, a hand-written parser,
   and the JSON Schema as a TypeScript constant from which
   `schema/screen-bar.json` and the fixtures are generated and checked in
   `build` — the `packages/billing-statement-protocol` shape
   (`scripts/generate-artifacts.mjs --check`). Not zod: the descriptor never
   crosses the API, `mobile/` has no zod, and a parser that runs on every bar
   message should be a few comparisons. Not generated types: two artefacts and
   a generator where one imported file does.
2. **One shape on the wire, and no version.** `nessie:screen-bar` carries the
   descriptor per layer and nothing else. There is no older body to project
   onto, no capability flag in `__nessieNativeShell` to negotiate, and no
   `version` field in the descriptor or its schema: nothing would ever branch
   on it — the wire has one shape, both ends live in one repository and change
   in one PR, and the schema document is named by its `$id`, which is where a
   future shape change is declared. Each tranche deletes the path it replaces.
3. **The descriptor is data; handlers stay where they were made.** Items carry
   an `id`; the web store keeps the `perform` closures beside the published
   data, keyed by layer. A tap is `(layerKey, id, itemId?)`, and the web is the
   only place an action's meaning lives — exactly today's rule, now with the
   layer named so a tap that lands mid-transition reaches the bar it was on.
4. **Kinds: `button`, `link`, `menu`, `toggle`, `account`, `focus`; leading:
   `back`, `team`, or none.** The three shell items are markers whose look the
   host already knows from `nessie:account` and `nessie:team`; their tap is a
   web handler like any other, and their controls are the dedicated ones each
   host already draws — the presence avatar, the moon — never a generic item
   with a registry mark. Alerts and Recent channels are a `button` with a
   `badge` and a `menu` — no kinds of their own, and the native bell the shell
   contract says "is not built yet" (`native-shell.md:217-228`) exists the day a
   root declares it. `custom` React actions are not a kind: they stay in the
   page, as they do today (`ScreenHeader.tsx:183-189`). **A `team` leading owns
   the title lane:** the team's name is what the bar shows there, `title` and
   `subtitle` are not drawn at such a layer on any host, and the `h1` keeps the
   title for the settle and the tab (`sr-only`) — which is today's root band,
   declared rather than derived.
5. **Icons are names from the admin's own registry.** The vocabulary is a
   closed subset of `IconName` (`admin/src/components/primitives/icons/registry.ts:143-261`,
   119 lucide-drawn names, ratcheted by `admin/test/icon-library.test.ts`), and
   the package holds one table `name → Material glyph`. The web draws the
   registry mark, iPhone and Android draw the Material glyph through the
   `@expo/vector-icons` the bar already uses (`NativePhoneNavBar.tsx:12`); a
   name a build does not know draws the label, never nothing. No SF Symbols:
   that is a third glyph family and a new dependency for no reader-visible
   gain, and the one already rejected in the 2026-09-05 plan (§7). Pages
   author icon names in B1 and the native renderer lands in B2; the two run in
   parallel and both are in the one PR, so the first bar a phone draws
   carries them.
6. **Every screen declares through `ScreenHeader`, and `ScreenHeader` grows a
   `role`.** `role: 'screen'` is today's header (the `h1`, `document.title`, the
   bar); `role: 'panel'` is an `h2` that publishes its bar over its layer and
   names no document. The six direct publishers become `ScreenHeader role="panel"`
   and `useNativeBarHeader` is deleted. Roots declare their bar through the same
   component; the shell's items reach it from `ShellState` — Recents, Alerts
   and account at every tab root, Focus at the Channels root alone, decided by
   one pure function — so no page knows about them and no shell hard-wires
   them.
7. **On `single` the shell draws the screen bar natively; on `split` the web
   does, and the shell draws one shell row.** A phone — iPhone or Android — has
   one bar and it is native, fed per layer. A tablet — iPad or Android — has
   columns, each with a header of its own, so the screen bar is the web's, and
   the native top row renders a *shell descriptor* of the same shape under the
   reserved key `shell`, published by `AdminShellLayout` through the same hook
   and carried on the same message: team, history, search, Alerts, Focus,
   account. C deletes `nessie:toolbar-state`, `NativeIPadToolbarBridge` and the
   iPad's hard-wired toolbar and overflow, and closes the gap where the iPad's
   `icons` layout mode draws no toolbar at all (`mobile/src/components/IpadNativeChrome.tsx:105, 119, 122`).
8. **Android joins the iPhone's contract, and one predicate hides the web
   header.** One constant-height band past the auth gate, the screen's Back,
   title, subtitle and actions drawn natively, the web header hidden. The
   predicate is `useNativeScreenBar()`: a native phone shell
   (`useNativePhoneApp()`, `navigation/mobile-shell.ts:42-46`) on `single`.
   The shell's platform and layout decide; no capability flag, because the
   app in the same repository draws what the admin hides. The overflow is one
   `NativeBarOverflow` component: `ActionSheetIOS` on iOS, a bottom sheet on
   Android. Android hardware Back keeps calling the resolver.
9. **Capacity on native is a rule of the window's width, never of text.** The
   web keeps its measured overflow. A native phone bar computes its trailing
   slot count from the window width and the leading lane's kind, fills them
   with the `primary` item, then `collapse: 'never'` items, then the rest by
   priority, and always keeps one slot for More whenever anything is left
   over; `account` and `focus` are pinned by id and the team lane is the
   elastic one, truncating its name down to the avatar before any slot is
   given up. The Channels root therefore reads team · 🕘 · 🔔 · ☾ · avatar on a
   375pt phone — today's Focus beside today's avatar — and every other root
   reads team · … · avatar with its own items in the slots the moon leaves.
10. **The web renders from the same descriptor.** `ResponsivePageHeader` takes
    `BarItem[]` plus a handler map and draws icons through `<Icon name>`; the
    page-side `PageHeaderAction` shape stays as the authoring API and is
    converted once, in `ScreenHeader`. Its `icon` becomes a registry name in
    B1, in one pass over the producers, and `barIcon` and `outlineIcon` leave
    with it — the same area-by-area move the design system already runs.

## Order of work

The work lands as **one PR from an integration branch**. The tranches are
build-order units for agents, not releases: each is one agent's worth of
work, and each leaves the integration branch coherent on the side it touches
— typecheck and unit tests green — while the native app may be out of step
with the web between A and B2. B1 and B2 start from A and run in parallel; C
starts once both have landed. The files each touches, what each deletes and
what "done" means are in
[compatibility-migration-verification.md → "Tranches"](compatibility-migration-verification.md#tranches).

| # | tranche | side | what it leaves |
| --- | --- | --- | --- |
| A | The package, the store with per-layer handlers and layer-keyed globals, `ScreenHeader role`, the six panels, the bridge posting the descriptor on every native phone shell | web | every panel header is `ScreenHeader`; the phone browser looks as it did; the native apps draw a bare band against this admin until B2 |
| B1 | Icons by name, `ResponsivePageHeader` over items, the phone-browser root header, the `moon` icon and one `FocusModeButton` | web, parallel with B2 | headers draw the registry marks; a phone browser's root header is the root's `ScreenHeader` — team, Recents, Alerts, account, and the moon at Channels alone; `barIcon`, `outlineIcon` and `MobileWebHomeHeader` gone |
| B2 | The iPhone and Android `NativeScreenBar`, `NativeBarOverflow`, the constant band on both, the phone-side deletions | native phones, parallel with B1 | native title, subtitle, Back and actions on both phones; no more double header on Android; localized Cancel; `NativePhoneHeader` and the root-lane rules gone |
| C | The tablet shell row from a shell descriptor | admin + iPad + Android tablet, after B1 and B2 | iPad and Android tablet top rows from one descriptor; `nessie:toolbar-state` and `NativeIPadToolbarBridge` gone |
