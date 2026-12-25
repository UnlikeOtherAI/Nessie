# 01-auth-shell: gaps when the WebView is deleted

Short version: the native screens never log in. Every Swift/Kotlin screen runs on a bearer token that the hidden page
mints, renews and hands over. The page also owns sign-in, sign-out, accounts, teams, push registration, theme, locale,
tab list, badges and deep links. Deleting the WebView with no replacement leaves the apps unable to sign in, and
signed-in apps lose their token at the first expiry.

Paths: `IOS` = mobile/modules/nessie-chat/ios, `AND` = mobile/modules/nessie-chat/android/src/main/java/works/nessie/chat,
`RN` = mobile (App.tsx, src/). The React Native pieces (expo-web-browser, expo-notifications, the app-icon and voice
modules) survive deleting the WebView, so only the page halves are listed as gaps.

## How native gets its identity today (the root cause)

1. The page holds the access token (`useAuthSession().token`, admin/src/providers/AuthSessionProvider.tsx) and posts it
   to the shell in a "grant": `post({ owner, path, token, userId, organizationId, teamId, teams, messageLinkEntry, ... })`
   at admin/src/layouts/admin-shell/NativePhoneChat.tsx:373-395. RN passes it to `admit`
   (IOS/NessieChatModule.swift:49, AND/NessieChatModule.kt:63). `ChatAPI.init?` rejects a grant with no token
   (IOS/ChatAPI.swift:41), and `request()` sends `Authorization: Bearer` (IOS/ChatAPI.swift:184). The iOS URLSession is
   ephemeral with `httpShouldSetCookies = false`, so iOS native code never holds a cookie.
2. Renewal is a request, not a capability. A 401 calls `authorizationFailed`, which sends the page a `renew` action
   (IOS/ChatAPI.swift:217, IOS/PhoneStackInbox.swift:239, AND/PageRoute.kt:150). The page runs `refreshAccessToken`
   (NativePhoneChat.tsx:348) and posts a new grant. The 401 path waits at most 5 s for that
   (IOS/ChatAPI.swift:240). With no page, no replacement ever arrives.
3. The refresh cookie `nessie_refresh[_slot]` is HttpOnly. The page's `fetch('/api/auth/refresh', credentials:'include')`
   sets and rotates it (packages/client-core/src/auth-session-api.ts:327). It lives in the WebView cookie store:
   `WKWebsiteDataStore.default()` on iOS, `CookieManager` on Android. Android can rotate it on a cold start without
   the page (AND/AndroidSessionStart.kt:36-77), but only for a slot a page session saved with `remember`
   (AndroidSessionStart.kt:19) and only through the WebView's cookie jar. iOS has no such path:
   IOS/NativeSession.swift only moves an old Keychain credential into the WebKit store once.
4. Docs and code disagree nowhere I could find on this point: docs/navigation/native-shell.md describes the page as
   the session owner and the code matches.

## Gaps, most important first

### Sign-in (provider flow, PKCE, invitations, add account)
- Web: admin/src/pages/LoginPage.tsx, LoginRoute.tsx, pages/login/*; flow in admin/src/lib/external-auth.ts:129
  (posts `nessie:external-auth`), completion in lib/external-auth-completion.ts:61 and providers/ExternalAuthProvider.tsx.
  A person reaches it on first launch, after sign-out, and from the account menu "Add account".
- iOS: none. The shell opens the system browser (RN/App.tsx:553 `runExternalAuth`, RN/src/lib/external-auth-session.ts:15)
  and returns the callback URL to the page. Swift has no sign-in screen. "Add account" opens `/login?intent=add-account`
  (IOS/ChatAccountMenu.swift:71). Android: same, AND/home/AccountPage.kt:64.
- Kind: missing (native), hands-back (Add account).
- API: `GET /api/auth/providers`, `POST /api/auth/session` (code exchange, packages/client-core/src/auth-session-api.ts:293),
  `POST /api/auth/refresh`, `GET /api/auth/me`. UOA authorize URL comes from the providers response; the return URL is
  `AUTH_CALLBACK_URL` (RN/App.tsx:420).
- Size: L (both platforms, including invitation arrival and the Family variant).

### Access token, refresh cookie and bearer hand-off
- Web: AuthSessionProvider.tsx:238, providers/useAccessTokenRenewal.ts, providers/useSessionRestoration.ts,
  providers/session-startup.ts, NativePhoneChat.tsx:373 (grant), :348 (renew).
- iOS: page-fed (IOS/ChatAPI.swift:41, :217, :240). Android: page-fed, with a partial native cold start
  (AND/AndroidSessionStart.kt:36-77) that reads the WebView cookie jar.
- Kind: page-fed.
- API: `POST /api/auth/refresh` (cookie `nessie_refresh[_slot]`, header `x-nessie-account-slot`, header
  `x-nessie-session-client: native-ios|native-android`; AndroidSessionStart.kt:45-52 already builds this request).
  Native needs its own secure store for the refresh credential (Keychain / Keystore) because the cookie jar goes with
  the WebView.
- Size: L (store, rotation, 429 backoff, multi-slot, and a "session ended" screen).

### Sign-out
- Web: providers/useSessionLogout.ts:102-161, packages/client-core/src/auth-session-api.ts:296 (`DELETE /api/auth/session`),
  push device removal in bridges/NativeShellBridge.tsx (`DELETE /api/v1/messaging/devices/:token`).
- iOS: native confirm then `action("logout")` (IOS/ChatAccountMenu.swift:209); the page does the work. Android:
  AND/home/AccountPage.kt:114. The shell clears native caches afterwards (RN/App.tsx:739-747, IOS/ChatSessions.swift:25).
- Kind: page-fed.
- API: `DELETE /api/auth/session`, `DELETE /api/v1/messaging/devices/:token`.
- Size: S once sign-in exists.

### Account switching and the account list
- Web: providers/useAccountSessions.ts, lib/account-slots.ts, lib/signed-in-accounts.ts; handler NativePhoneChat.tsx:326.
- iOS: rows exist (IOS/ChatAccountMenu.swift:71-84) but the list is only what the page posts
  (`accounts` -> IOS/NessieChatModule.swift:64) and the switch is a `switch-account` action to the page. Android lists
  slots itself (AND/AndroidSessionStart.kt:90) and also emits `switch-account` (AND/home/AccountPage.kt:71).
- Kind: page-fed.
- API: `GET /api/auth/accounts`, `POST /api/auth/refresh` with the target slot.
- Size: M.

### Team switching, team reauthorisation and team deep links
- Web: layouts/admin-shell/useTeamSelect.ts:87-89, providers/useTeamSessionRecovery.ts, layouts/admin-shell/NativeTeamPicker.tsx,
  NativeTeamEntry.tsx, providers/useNativeHostedLink.ts. Handler NativePhoneChat.tsx:341 (`switch-team`).
- iOS/Android: the picker (RN/src/components/NativeTeamPicker.tsx, AndroidTeamPicker.tsx) draws a list the page posts
  and sends the choice back. No Swift/Kotlin call switches team. A team that needs a provider round trip (reauthorise)
  runs the page's PKCE flow.
- Kind: page-fed.
- API: `POST /api/auth/switch-context`, `POST /api/auth/uoa/team` (auth-session-api.ts:359-360),
  `GET /api/auth/me` (memberships), `GET /api/hosts/team` for links.
- Size: M.

### First run, bootstrap, onboarding
- Web: pages/BootstrapPage.tsx (`POST /api/auth/bootstrap`), pages/login/FamilyEntrySteps.tsx,
  pages/login/InvitationTeamEntry.tsx, providers/EntryStageProvider.tsx. Reached on first launch of a fresh
  deployment, on invitation links, and when a new Family is created.
- iOS/Android: nothing native. Hands back to the page.
- Kind: missing.
- Size: M (bootstrap and invitations); L if Family creation is included. UNSURE: whether Family creation also needs
  the billing-region prompt that `successPath` mentions (lib/external-auth.ts options).

### Push token registration and removal
- Web: bridges/NativeShellBridge.tsx:136 (asks the shell), lib/native-push-ownership.ts:81
  (`POST /api/v1/messaging/devices`); unregister on logout.
- iOS/Android: the shell obtains the token (RN/src/lib/push-notifications.ts:94) and dispatches it into the page
  (RN/App.tsx:436). No Swift/Kotlin registers it. After the page goes, push stops arriving for new installs, new teams
  and new accounts.
- Kind: page-fed.
- API: `POST /api/v1/messaging/devices` {platform, token, appVersion, apnsEnvironment}, `DELETE /api/v1/messaging/devices/:token`.
- Size: S.

### Push taps and deep links
- Web: bridges/NativeShellBridge.tsx:25 (`nessie:native-push-path`, `window.__nessieNavigate`), providers/useNativeHostedLink.ts,
  packages/schemas/src/native-hosted-link.ts.
- iOS/Android: the shell receives the tap or URL (RN/src/lib/native-push-navigation.ts, RN/App.tsx:540-551), then waits for
  the page to report that route (`nessie:route`) before clearing it (native-shell-message-handler.ts:206-218). Android has
  a native launch path for a push to a Compose page (RN/src/lib/use-android-start.ts, AND/AndroidSessionStart.kt `permits`
  :124), but a link to another team or a section it does not permit still goes through the page.
- Kind: page-fed.
- API: `GET /api/hosts/team?host=&team=` to resolve a tenant link, then the team switch calls above.
- Size: M.

### Tab list, order, section visibility
- Web: bridges/NativeNavigationTabsBridge.tsx:21 (`nessie:navigation-tabs`), providers/useSectionFeatures.ts
  (allowedSections + per-team order).
- iOS: More sheet writes the order itself (IOS/NessieChatModule.swift:112 PATCH `/api/auth/me/navigation-sections`) but the
  visible set comes from the page. Android: reorder is local only (RN/App.tsx:779); nothing PATCHes the server.
  Android launch reads `allowedSections` from `/api/auth/me` itself (AND/AndroidSessionStart.kt:68). Fallback list:
  RN/src/lib/tabs.ts (static).
- Kind: page-fed (iOS tab set), missing (Android order persistence).
- API: `GET /api/auth/me` (`context.allowedSections`, `user.preferences.navigationSections`),
  `PATCH /api/auth/me/navigation-sections`.
- Size: S.

### Unread and attention badges (tab bar and app icon)
- Web: bridges/AttentionDisplayManager.tsx:63 (`nessie:attention`).
- iOS/Android: tab badges and the OS badge are set only from that message (RN/src/components/native-shell-presentation.ts:151,
  RN/src/lib/push-notifications.ts:147). Native screens read their own unread counts, but none feeds the tab bar.
- Kind: page-fed.
- API: `GET /api/v1/messaging/alerts/summary` (already used by IOS/ChatAlertsView.swift:33) plus channel unread counts
  from `GET /api/v1/messaging/channels`.
- Size: S.

### Theme and appearance
- Web: bridges/NativeChromeThemeBridge.tsx, lib/native-chrome-theme.ts, providers/ThemeProvider.tsx, providers/theme-resolution.ts.
  Palette is read from computed CSS of the page.
- iOS/Android: every colour in the chrome and in native lists arrives as palette props from the page
  (RN/src/components/native-shell-presentation.ts:238). Organisation themes, custom themes and the person's choice have
  no native source. Signed out there is no palette at all.
- Kind: page-fed.
- API: `GET /api/v1/identity/themes` (admin/src/facades/organization/themes.ts) + `me.user.preferences.theme` +
  organisation theme settings; the colour tokens would have to be computed in Swift/Kotlin, which the page does with CSS today.
- Size: L.

### Locale
- Web: providers/LocalizationProvider.tsx, lib/native-shell.ts:134 (`nessie:locale`).
- iOS/Android: RN persists the last language the page sent (RN/src/i18n/use-native-locale.ts:17). Native never reads the
  preference itself, so a language change made on another device is not picked up.
- Kind: page-fed.
- API: `me.user.preferences.language` from `GET /api/auth/me`; `PATCH /api/auth/me/preferences`.
- Size: S.

### Incoming call ring, accept, decline
- Web: providers/IncomingCallProvider.tsx:186 (SSE `call.incoming`), :193 (`GET /api/v1/messaging/channels/:id/call`),
  :236/:249 (`POST /api/v1/messaging/calls/:id/accept|decline`).
- iOS: can start and end calls (IOS/ConversationController.swift:306-330) and reacts to `call.updated`
  (IOS/ChatConversationActivity.swift:138) but has no incoming-call prompt. Android: start/end only
  (AND/conversation/ConversationCalls.kt:40-70).
- Kind: missing.
- Size: M. Push call cards are handled in RN (subscribeToCallPushCancellation) but accepting from the card needs the page.

### Page-built Admin screens (all of NATIVE_ADMIN_PAGES)
- Web: admin/src/lib/native-admin-presentation.ts and admin/src/pages/admin/native-admin/*; files in this area that feed
  it: components/features/accounts/*, pages/settings/AccountPage.tsx, pages/settings/connections/*,
  pages/ExecutorSession*Page.tsx, pages/admin/SessionDebugPage.tsx, lib/session-debug-export.ts, lib/session-device.ts.
- iOS: `AdminSnapshot.receive` (IOS/NessieChatModule.swift:61). Android: `adminScreen` (AND/NessieChatModule.kt:111).
  Both draw JSON the page publishes and return taps as the `admin` action (NativePhoneChat.tsx:238).
- Kind: page-fed. This is a different area's file set (12/14) but it is the largest single dependency.
- Size: L per page family.

### File export from web screens
- Web: lib/native-file-download.ts:58 (`nessie:file-export`, 192 KB base64 chunks, 64 MB cap).
- iOS/Android: RN writes the temp file and opens the share/save sheet (RN/src/lib/native-file-export.ts, App.tsx:292).
  Native mail exports its own attachments (IOS/ClientsMailThread.swift, AND/mail/MailFiles.kt). There is no generic exporter
  for documents, tables, finance and audit exports.
- Kind: page-fed.
- API: file endpoints the pages call; native download exists as `ChatAPI.download` (IOS/ChatAPI.swift:290).
- Size: M.

### Link sharing
- Web: lib/share-document-link.ts:34 (`nessie:share-link`, outside this file list).
- iOS/Android: RN `Share.share` (RN/App.tsx:298). Native message links are built in Swift (IOS/ChatAPI.swift messageLink) but no
  generic share for documents.
- Kind: page-fed. Size: S.

### Time zone follows device, focus mode, text size, product usage
- Time zone: bridges/DeviceTimeZoneBridge.tsx -> facades/person-settings/time-zone.ts:40. No native write. Kind: missing. S.
- Focus mode: providers/FocusModeProvider.tsx; native switch emits `focus` (IOS/ChannelsHomeView.swift:268, AND/home/AccountPage.kt:101),
  page PATCHes. Kind: page-fed. API `PATCH /api/auth/me/preferences`. S.
- Text size: providers/FontScaleProvider.tsx (`me.user.preferences.fontScale`). I found no native read. UNSURE: confirm
  Swift/Kotlin ignore it. Kind: missing. S.
- Product usage counts: providers/ProductUsageProvider.tsx. No native counter. Kind: missing. S.

### Account menu rows that open web pages
- IOS/ChatAccountMenu.swift:173 `/settings`, :134 `/settings/status`, :175 `/feedback`, :177 `/admin/advanced/debug`;
  AND/home/AccountPage.kt:103-109 the same links. `/news` is native (IOS/ReleaseNotes.swift, AND/ReleaseNotes.kt).
  `/admin/advanced/debug` is page-built. UNSURE for `/settings`, `/settings/status` and `/feedback`: I found no native presenter
  in packages/screen-bar/src/*.ts or android-pages.ts, so I expect these to show the web page. Confirm with area 02/12.
- Kind: hands-back. Size: M each (settings is a large menu).

### Follow-the-agent page open, presence heartbeat, app icon, Kelpie local browser
- `page.open` events (bridges/PageOpenBridge.tsx) have no native listener. Kind: missing. S.
- Presence heartbeat is `POST /api/v1/identity/presence/heartbeat` from the page (providers/PresenceProvider.tsx:183, not in
  my list). I found no native sender in mobile/modules, so people would show offline. Kind: missing. S. Worth a check by area 04.
- App icon: page posts `nessie:app-icon` (facades/native-app-icon.ts:36); RN applies it (App.tsx:323). The only control is
  the page-built Appearance screen. Kind: page-fed. S.
- Kelpie local browser: bridges/NativeKelpieBridge.tsx grants (`POST /api/v1/integrations/kelpie/session`) and relays
  `nessie:kelpie`. Native lists devices/jobs itself (IOS/ChatBrowserSheet.swift:84, AND/conversation/ConversationBrowser.kt:47). Kind: page-fed.
  M.
- Consent callbacks for connected accounts and connector authorisation: lib/native-consent-return.ts,
  facades/connections/authorization.ts, lib/open-external-url.ts:151. Shell half: RN/App.tsx:553-560, :697. Page completes. Kind: page-fed. M.

## What the shell still gets from the page

| Need | What supplies it today (path:line) | What native would call instead |
| --- | --- | --- |
| Sign-in | `nessie:external-auth` posted at admin/src/lib/external-auth.ts:129; shell session RN/App.tsx:553 -> RN/src/lib/external-auth-session.ts:15; callback pushed back into the page by `flushNativeExternalAuthDelivery` (App.tsx:332); code exchanged by lib/external-auth-completion.ts:61 | `GET /api/auth/providers`, `POST /api/auth/session` |
| Sign-up | UOA hosted page behind the same provider flow; no Nessie-side sign-up screen was found | same; sign-up stays in the provider's browser page |
| First run / onboarding | pages/BootstrapPage.tsx, pages/login/InvitationTeamEntry.tsx, pages/login/FamilyEntrySteps.tsx | `POST /api/auth/bootstrap`; invitation acceptance via `/api/auth/session` + `useTeamSelect` calls |
| Bootstrap (cold start) | providers/session-startup.ts + useSessionRestoration.ts; iOS waits for the page; Android `restoreLaunch` (AND/NessieChatModule.kt:67, AndroidSessionStart.kt:36) after a page session saved a slot | `POST /api/auth/refresh`, `GET /api/auth/me` |
| SSO and consent callbacks | App.tsx:540-568 (Linking + `runExternalAuth`), delivery queue RN/src/lib/external-auth-delivery.ts, acknowledged by `nessie:external-auth-delivered` (native-shell-message-handler.ts:165) | native completion of `POST /api/auth/session`; consent finish via the account endpoints in facades/connections |
| Access token | grant posted at NativePhoneChat.tsx:373-395, admitted at IOS/NessieChatModule.swift:49 / AND/NessieChatModule.kt:63 | `POST /api/auth/refresh` result `data.token` |
| Refresh | page, `fetch('/api/auth/refresh')` auth-session-api.ts:327; cookie in WKWebsiteDataStore / CookieManager; Android may rotate it (AndroidSessionStart.kt:36); native asks via `renew` (ChatAPI.swift:217) | same endpoint with a native credential store |
| Who holds the refresh cookie | HttpOnly cookie inside the WebView store; iOS native code cannot read it (HttpOnly, ephemeral URLSession); Android reads it through CookieManager | Keychain / Keystore |
| Account switching | NativePhoneChat.tsx:326, useAccountSessions.ts:135 | `GET /api/auth/accounts`, `POST /api/auth/refresh` per slot |
| Team switching | NativePhoneChat.tsx:341 -> useTeamSelect.ts:87-89 | `POST /api/auth/switch-context`, `POST /api/auth/uoa/team` |
| Sign-out | NativePhoneChat.tsx:347 -> useSessionLogout.ts:102 | `DELETE /api/auth/session`, `DELETE /api/v1/messaging/devices/:token` |
| Tab list and order | `nessie:navigation-tabs` NativeNavigationTabsBridge.tsx:21; fallback RN/src/lib/tabs.ts | `GET /api/auth/me`; `PATCH /api/auth/me/navigation-sections` |
| Theme | `nessie:theme`/`bg` from NativeChromeThemeBridge.tsx | `GET /api/v1/identity/themes`, `me.user.preferences.theme` |
| Locale | `nessie:locale` lib/native-shell.ts:134 -> RN/src/i18n/use-native-locale.ts:17 | `me.user.preferences.language` |
| Unread badges | `nessie:attention` AttentionDisplayManager.tsx:63 | `GET /api/v1/messaging/alerts/summary`, `/api/v1/messaging/channels` |
| Push token registration | token dispatched into page RN/App.tsx:436; page POSTs lib/native-push-ownership.ts:81 | `POST /api/v1/messaging/devices` |
| Deep links and push taps | RN/App.tsx:540, RN/src/lib/native-push-navigation.ts; page `__nessieNavigate` NativeShellBridge.tsx:25 and `useNativeHostedLink` | `GET /api/hosts/team`, then native route |
| App updates | Hosted bundle: lib/native-admin-cache.ts (goes away with the WebView). Android direct build: RN/src/lib/use-direct-android-update.ts (independent, fetches the release manifest). iOS: store | nothing to add |
| Voice call provisioning | Page flow `nessie:voice-call-start` (facades/voice/native-voice-call.ts:86) to RN/App.tsx:713. Native screens provision themselves: IOS/ChatVoiceProvisioner.swift:25 (`POST /api/v1/messaging/voice/device-token`), AND/voice/VoiceApi.kt (not opened) | same endpoints |
| File export | `nessie:file-export` lib/native-file-download.ts:58 -> RN/src/lib/native-file-export.ts | file endpoints; `ChatAPI.download` |
| Link sharing | `nessie:share-link` -> RN/App.tsx:298 | native share sheet |

## Checked and complete (independent on both platforms)
- Dev session log (`GET /api/v1/executors/dev/sessions/:id/log`): IOS/DevSessionLogPage.swift:21, AND/dev/DevPage.kt:187.
- Dev coding-session detail (`/api/v1/executors/:machine/coding-sessions/:id/detail|view`): IOS/DevComputerSession.swift:16,
  AND/dev/DevComputerSession.kt:17.
- Start and end a channel call: IOS/ConversationController.swift:306-330, AND/conversation/ConversationCalls.kt:40-70.
- Agent voice call provisioning from native conversation: IOS/ChatVoiceProvisioner.swift:25. Android: AND/voice/VoiceApi.kt exists; I did not open it.
- Android direct-build update check: RN/src/lib/use-direct-android-update.ts (independent of the WebView).
- Clearing signed-in state on sign-out: IOS/ChatSessions.swift:25, AND/NessieChatModule.kt:128 (but the trigger is the page).
- Release notes ("News"): IOS/ReleaseNotes.swift, AND/ReleaseNotes.kt.

## Not read / uncertain
- Android `voice/*` files, Android `conversation/*` beyond calls, Android `family/*`, the Kotlin events-stream subscriber
  for directory updates. Android android-ui (RN) sources were only grepped.
- I read the page side of most listed files by header, exports and API calls rather than line by line; the big
  provider/auth files (AuthSessionProvider, useTeamSessionRecovery, useSessionRestoration, ThemeProvider, router.tsx,
  LoginPage) were checked for their bridge and API calls, not every branch.
