# The iOS and Android apps without a web page

Status: started 2026-12-24 on branch `t3/native-mobile-web-parity`.

## Table of Contents

- [Goal](#goal)
- [Where it stands](#where-it-stands)
- [Decisions](#decisions)
- [Streams](#streams)
- [Rules for every stream](#rules-for-every-stream)
- [Done means](#done-means)
- [What the core answers, and what still asks for a page](native-actions.md)
- [Dashboard charts the native design system cannot draw yet](dashboard-charts.md)
- [Document kinds with no native screen yet](docs-specialist.md)
- [Every web address and the native screen that opens it](addresses.md)
- [Taking the web engine out: what goes and what stays](removal.md)
- [Components the native screens still need](components.md)

## Goal

Every screen a person can reach in the Nessie and Nessie Family apps works with no web page behind it. After that, the
hidden WebView and everything that exists only for it are deleted from both apps, and a check fails if one returns.

## Where it stands

Fifteen auditors classified all 4,494 production files of the web app against the Swift, Kotlin and React Native code.
Tests, translations, JSON, Markdown and images were left out. The result by file:

| Verdict | Files | Meaning |
| --- | --- | --- |
| Page-fed | 1,355 | Drawn natively, but the hidden page supplies the data or performs the action |
| Independent | 1,146 | Native code does it alone, once it has a session |
| Not needed | 1,011 | Web layout, build or public-site code with nothing to port |
| Missing | 604 | No native equivalent |
| Partial | 378 | Native covers part of it |

The verdicts are one reader's judgement each, and many files were judged from their header, exports and API calls. Before
the WebView is deleted, a second pass reads every "independent" and "not needed" file in full and tries to refute the
verdict. The per-area findings are in [audit/](audit/).

That second pass is done: 22 auditors read 2,157 files again. About three in four verdicts held; the rest named something the
apps lacked, and those gaps are being closed area by area. What can be deleted afterwards is in [removal.md](removal.md).

Three facts shaped the work when it began:

1. No native screen has a session of its own. The page signs in, keeps the refresh cookie, mints the bearer and hands it over.
2. The page is the navigation authority. Swift and Kotlin draw what it says is open.
3. All 89 Admin screens draw a model computed by 221 React controllers that run in the page.

## Decisions

Each is the default taken so work can proceed. The developer can overturn any of them.

1. **The session lives in native code.** `mobile/modules/nessie-session` keeps the refresh credential in the Keychain or the
   Android Keystore, makes every call that carries it, and renews a bearer on a 401 without JavaScript. The credential never
   crosses the bridge. The cookie of the old page is not imported, so people sign in once after the update.
2. **An app core replaces the page.** `mobile/src/core` (TypeScript on Hermes) owns the address history of each tab, the tab list,
   menus, theme, language, badges, push, presence and links. It sends the existing `StackMessage` and Android route protocols, so
   the Swift and Kotlin stacks keep working while their sender changes.
3. **Admin keeps one set of controllers.** The 221 controllers render nothing themselves. They run in Hermes inside the app, with
   the browser APIs they reach replaced by native ones, and Swift and Compose keep drawing their models. The alternative is to
   write about 23,600 lines twice, in Swift and Kotlin. No web engine is involved, but the logic remains shared TypeScript, not
   Swift and Kotlin.
4. **Kelpie stays until the developer says otherwise.** It is a browser that agents drive, so it cannot exist without a web engine.
   It is a separate feature and never shows Nessie's own screens. The check that guards the removal names it as the one exception.
5. **Pages meant for people outside Nessie stay web pages.** Public forms, newsletter subscribe and unsubscribe, `/shared/:token`
   and the embeddable site agent open in the system browser.
6. **An address with no native screen is a defect.** It shows a native "can't open this here" state and is reported. It never
   falls back to a page.
7. **Installed older apps keep working.** The web side of the bridge stays in `admin/` until those versions are retired. This
   work removes the app's half only.

## Streams

One integration branch, one pull request. Each stream works in its own worktree and branch, commits only its own files and
pushes. The orchestrator merges, builds, tests and drives the apps.

| Stream | Scope | Owns |
| --- | --- | --- |
| S1 Session | Credential store, sign-in calls, renewal, accounts, teams | `mobile/modules/nessie-session/**`; renewal in `ChatAPI.swift`, `PageRoute.kt`, `AndroidSessionStart.kt`, `NativeSession.swift` |
| S2 Navigation | Session state, address history, tabs, menus, links, and starting the native stacks without a page | `mobile/src/core/{session,navigation,links}/**`, `mobile/App.tsx`, `mobile/src/components/NativeChat*`, `mobile/src/lib/{native-stack,native-shell*,use-android-start,tabs,navigation-tabs}*`, `PhoneStack*.swift`, `PadColumns*.swift`, `NessieChatModule.*`, `PageLayout.kt` |
| S10 Shell services | Sign-in and add-account screens, invitations, team picker, theme, language, badges, push, presence, focus, time zone, announcements | `mobile/src/core/{sign-in,services,theme}/**`, `ChatAccountMenu.swift`, `TeamPickerView.swift`, `home/AccountPage.kt` |
| S3 Admin | Controllers in Hermes, `/settings/*`, Admin and settings menus | `mobile/src/admin-host/**`, `mobile/metro*.js`, `admin/src/pages/admin/native-admin/**`, `packages/screen-bar/src/admin.ts` |
| S4 Docs | Documents, files, folders, versions, comments, sharing, spreadsheets, wireframes | `KnowledgeBasePages.*`, `ProjectDocs*.*`, new `docs/` folders on both platforms |
| S5 Tables | Tables, dashboards, dashboard designer, charts | `ProjectTables*.*`, `ProjectDashboards*.*`, new `tables/` and `dashboards/` folders |
| S6 Projects | Tickets, boards, settings, sources, DeepTest, stars | The rest of `ios/Projects/**` and `android/.../projects/**`, `DevDeepTest.*` |
| S7 Family | Home, conversation, Me, Notes, Safe, Parents, Setup, Help | `ios/Family/**`, `android/.../family/**`, `packages/screen-bar/src/family.ts` |
| S8 Channels | Calls, cloud browser, announcement confirmation, disclosure, dashboards in chat, research | `Conversation*.*`, `Chat*.*`, `cards/**`, `voice/**` |
| S9 Clients and Dev | Clients menu, account connections, billing hold, required apps, Dev gaps | `Clients*.swift`, `android/.../{accounts,work,inbox,mail,calendar,contacts,records,newsletter,outreach,forms,settings,dev}/**` |

Shared files that several streams must extend: `packages/screen-bar/src/{projects,chat-location,android-pages}.ts`,
`ProjectsRoute.swift`, `ProjectsPage.*`, `ChatPath.swift`, `Projects.xcstrings`. Add only your own cases there, in one small commit.
New strings go into a catalogue of your own, `ios/<Area>.xcstrings`. The Android build packages the same catalogues, so Kotlin
reads the key as `<Area>:<key>`. Android-only wording goes in `android/page-strings/<area>.json`.

Waves, at most six streams at once: S1 to S6, then S7 to S10 as places free up, then removal.

## Rules for every stream

- The contract is [`mobile/src/core/contract.ts`](../../../mobile/src/core/contract.ts). Change it only by asking the orchestrator.
- Load `.agents/skills/nessie-mobile-ui/SKILL.md` before any screen. Use components from `packages/mobile-ui`. If nothing fits,
  stop that screen and report what is missing. The developer has since approved the parts in [components.md](components.md).
- A native screen reads and writes the API itself. Nothing new may post to, wait for or open the page: no `present-web`,
  `openInWeb`, `runScript` or `adminScreen`.
- iOS and Android change together, with the same states, wording and refusals. Read the web file for behaviour, permissions,
  empty states and error text. Match it, and keep the existing native layout.
- Follow the API's schemas in `packages/schemas`. Several of the bugs found were guessed field names.
- Every string exists in en, en-GB, en-US, cs, de, es, fr and it. Reuse the web wording from `admin/src/i18n/locales` where it exists.
- Swift and Kotlin files stay under 500 lines and 120 columns. No force unwraps, no swallowed errors.
- No builds, type checks, tests, servers, simulators or emulators in a stream. The orchestrator runs them.
- Commit and push small steps to your own branch. Do not open a pull request, merge or edit generated files.

## Done means

1. The second audit pass finds no reachable feature that needs a page.
2. Lint, types, unit tests, the native harnesses and both app builds pass.
3. Sign-in, renewal after expiry, account and team switching, sign-out, push, links and one full flow per area have been
   exercised on an iPhone, an iPad and an Android device or simulator, with the WebView removed.
4. `react-native-webview`, `MobileAdminWebView`, `WebViewKeeper`, the injected scripts, the document cache and every `WKWebView` and
   `android.webkit` use outside Kelpie are gone, and a lint rule fails if one returns.
5. Navigation docs, user docs, translations, the component catalogue and release notes match what ships.
