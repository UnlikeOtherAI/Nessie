# 13-dev-computers-apps: gaps when the WebView goes

Paths below are repo-relative. iOS = `mobile/modules/nessie-chat/ios/`, Android = `mobile/modules/nessie-chat/android/src/main/java/works/nessie/chat/`.

### Cloud browser live view and sign-in handoff
- Web: `admin/src/components/features/browser-cloud/useBrowserCanvas.ts` (wss `/api/v1/executors/browser-sessions/:id/canvas?token=`, JPEG frames, `?watch=1`), `AgentScreenViewer.tsx`, `BrowserHandoffBar.tsx`, `DirectBrowserSession.tsx`, `pip/*`. Reached from an agent's sign-in card "Open computer", `/channels/:id/tools/browser?handoff=<cardId>`, `?session=personal|team`.
- iOS: card opens `/channels/:id/tools/browser`, which the native chat table does not list (only files/search/tools/conversations), so the web page shows (`NativeAgentCard.swift:137,146`, `ChannelInfoView.swift:612`). Nothing native touches `browser-sessions`.
- Android: same (`cards/CardAgent.kt:162,171`).
- Kind: missing and hands-back
- API: `/api/v1/executors/browser-sessions/:id/canvas` (websocket), browser-session start/control/stop under `/api/v1/executors/browser-sessions` (`useBrowserCanvas.ts`, `facades/browser-cloud/hooks.ts`)
- Size: L (websocket frame renderer, input forwarding, take-over bar, countdown, billing recovery, both platforms). Needs a transport and renderer decision: image frames in an Image/Canvas view, or a real web engine.

### Chrome cookie import
- Web: `components/features/browser-cloud/ChromeCookieImportDialog.tsx`, `chrome-cookie-import-doorway.ts`.
- iOS/Android: presenter `native-admin/AgentBrowser.tsx:40` only opens the private home channel; no native dialog on either platform.
- Kind: missing
- API: see dialog (browser-cloud cookie import endpoints under `/api/v1/executors/browser-cloud`)
- Size: M

### Page-fed admin screens (apps, computers, pairing, paired agents, local inference, cloud browser settings, Kelpie settings)
- Web: `admin/src/pages/admin/native-admin/{Apps,AppDetail,AppConnect,AppAccess,AppAccounts,AppAudience,AppEdit,AppManage,AppSetup,Integration,Computers,Computer,ComputerPairing,ComputerAccess,ComputerPermissions,ComputerReviews,ComputerImport,ComputerSessions,ComputerSync,CloudBrowsers,PersonalBrowsers,BrowserHome,AgentBrowser,LocalModels,PersonalPlans,Program,SecurityPrograms,SecurityConsent}.tsx`, published by `NativeAdmin.tsx` via `AdminPresentation.publish`.
- iOS: `NativeAdminPage.swift:254` draws a JSON screen the hidden page publishes and sends taps back (`action("admin", "<rev>:<cmd>")`, `ChatWire.swift:96`). Nothing independent for any of these.
- Android: `admin/NativeAdminPage.kt:138`, same through `session.emit("admin", ...)`.
- Kind: page-fed
- API: apps `/api/v1/integrations/*` (`facades/apps/fetchers.ts`); computers `/api/v1/executors/*` (pairing code, access, reviews, retained import, execution issuer, local MCP, folder sync); security programs and consent; local inference hosts.
- Size: L per area. Rough order: apps (L), computers incl. pairing and access (L), paired agents and consent (M), local inference (M), cloud browser and Kelpie settings (M).

### Kelpie embedded browser: trigger, grant and presentation depend on the page
- Web: `PersonalBrowsers.tsx` "Open browser" calls `requestOpenNativeKelpie` (`lib/native-kelpie.ts`); `facades/kelpie/useNativeKelpiePresentation.ts` polls `/api/v1/integrations/kelpie/presentations` and opens or authorizes.
- iOS: module `mobile/modules/nessie-kelpie/ios/NessieKelpieModule.swift:5` (`prepare`/`receive`/`retire`/`onHostRequest`) is driven by `window.__nessieNativeKelpie*` injected into the WebView by `mobile/src/lib/use-native-kelpie.ts`. Engine is the KelpieBrowser SDK with WKWebView (`native/kelpie/apple/NessieKelpieIOSPresentation.swift:8`).
- Android: `.../nessiekelpie/NessieKelpieModule.kt:19`; a separate `:kelpie` process runs `KelpieBrowserService.kt` with a `WebView` (`KelpieWebViewProvider.kt:12`, OkHttp `KelpieSession.kt:34`, API 28+, 64-bit).
- It IS a browser, so it needs a web engine after the hosted WebView is deleted (WKWebView / Android WebView stay). Only the hosted page, which decides when to start it, goes.
- Native chat has `nativeBrowserClientId` in the grant (`ChatAPI.swift:60,132`, `ChatComposerModel.swift:180`) but the value is set by the page (`mobile/src/lib/native-chat-origin.ts:34`); without the page an agent cannot present the phone's Kelpie.
- Kind: page-fed
- API: `/api/v1/integrations/kelpie/presentations`, `/devices`, `/jobs`
- Size: M (native owner of grant, presentation polling and an Open-browser entry)

### Required-apps popup
- Web: `components/features/apps/MandatoryActionsDialog.tsx`, shell `MandatoryActionsDoorway.tsx`, `facades/apps/mandatory-actions.ts`.
- iOS/Android: no native consumer; `AppConnectById.tsx` the same.
- Kind: missing
- API: `GET /api/v1/integrations/mandatory-actions`
- Size: M

### Dev "Connect T3" hands back
- Web: `components/features/dev/machines/DevEnvironmentsSection.tsx`, `T3ConnectField.tsx`.
- iOS: `DevMachinesPage.swift:129` navigates `/admin/apps?app=t3-code`; the `apps` table allows only `tier`/`filter`, so web shows.
- Android: `dev/DevMachines.kt:138`, same.
- Kind: hands-back
- API: connect flow in `facades/apps/connect-*.ts`
- Size: M (needs native app connect, see page-fed apps)

### `/dev/deeptest?access=identity` hands back
- iOS `DevDeepTest.swift:89`, Android `dev/DevDeepTest.kt:73` open it; `nativeDevQueryAllowed` requires an empty query for deeptest. UNSURE whether the web page reads `access`.
- Kind: hands-back
- Size: S

### iOS Dev phone root menu is page-fed
- Web: `components/features/dev/buildDevMenuModel.tsx`, `useT3SidebarGroup.tsx`, `SessionCatalogSidebar.tsx`.
- iOS: `PhoneStackScreens.swift:173` / `MenuColumnView.swift` draws the menu React publishes.
- Android: independent (`home/ReturningMenu.kt:9`, `DevResumeRows`, `DevCatalog(inMenu)`).
- Kind: page-fed (iOS only)
- Size: M

### Terminal viewer renders raw ANSI, view-only
- Web: `ExecutorTerminalScreen.tsx` (xterm.js, cols/rows, no input).
- iOS `DevComputerSession.swift:4`, Android `dev/DevComputerSession.kt:95`: HTTP poll of `/view?conversation=1` every 5 s, draws `screen.ansi` as monospace `Text`. No colour or cursor handling. T3 "terminal" drawer is a label plus an "open computer" link.
- Kind: missing (rendering fidelity)
- API: `/api/v1/executors/.../sessions/:sid/view`
- Size: M (ANSI parser)

### Executor lease indicator
- Web: `ExecutorLeaseIndicator.tsx`, `facades/executors/leases.ts`.
- iOS/Android: none.
- Kind: missing
- Size: S

### Model preferences gaps
- Web: `components/features/dev/model-preferences/*` (409 conflict merge, undo, reorder, work-type picker, prompt preview, vendor logos).
- iOS `DevPreferences.swift:106,197`, Android `dev/DevPreferences.kt:75`: basic list, move-up only, free-text work type, no conflict merge, no undo, no prompt preview.
- Kind: missing (parts)
- Size: M

### Live session-changed toast and push
- Web: `facades/executors/session-notices.ts`, `DevSessionNotifier.tsx`, WebSocket `executor.session.changed` (`live-updates.ts`, `realtime.ts`).
- iOS/Android: no socket; HTTP polling only (T3 detail 3 s running/8 s idle, computer session 5 s, transcript 100 ms while more pages else 5 s, lists 10 s, builds 5 s, DeepTest 30 s). Only server alerts kind `executor_session` (`ChatAlertRoute.swift:24`, `AlertContent.kt:30,161`).
- Kind: missing (toast), latency only for lists
- Size: S–M

### Checked and complete
- Dev work list, ticket page, session log, start new session: `DevPage.swift:101`, `DevTicketPage.swift:6`, `DevSessionLogPage.swift:6`, `DevStart.swift:4` / `dev/DevPage.kt:116`, `dev/DevTicket.kt:8`, `dev/DevStart.kt:12`.
- Dev machines, availability hours, pause, settings, environments list, monitor, builds, fleets, DeepTest base page, CI repo selection (device-local like web).
- T3 session detail with composer, interrupt, organise, history paging, approvals and user-input (`DevT3Prompt`), branches/workspace inspect.
- Non-T3 coding session: transcript, `DevAnswer` (decisions, secret, questions), interrupt, composer, viewers and owner Close.
- Chat Kelpie device/job picker and stop (`ChatBrowserSheet.swift:12`, `conversation/ConversationBrowser.kt:38`).
- Chat computer run launcher (`ChatComputerRunSheet.swift`, `conversation/ConversationComputer.kt:54`).
- Chat app-setup card (`NativeAppSetupCard.swift:15`, `cards/CardActions.kt:157`).
- Phone-as-keyboard RN module (`mobile/modules/nessie-phone-keyboard`, `mobile/src/components/PhoneKeyboard.tsx`); opened by a DeviceEventEmitter and native chat dictation, not the WebView (web entry points outside my list).
- Cloud browser connection POST (`AdminBrowserSetup.swift:50`, `admin/AdminBrowserSetup.kt:53`) is native, but its entry sheet is page-fed.
