# 15 native seams (read from the Swift/Kotlin side)

Coverage: found by grep sweep over mobile/modules/nessie-chat/ios (all subfolders), .../android/src/main and .../android-ui for the patterns in the brief, then targeted reads of the hits. Not every file was read line by line. Line numbers are from those reads.

## A. Seams that need the hosted app

### A1. Grant, token and renewal (every native screen)
- iOS ChatAPI.swift:41-76 init from page grant; 104-117 renew; `waitForReplacement` ~236-262 (5 s wait for a replacement token from the page). NessieChatModule.swift:174,296 `authorizationFailed` -> `action("renew")`. PhoneStackInbox.swift:36-39,239.
- Android NessieChatModule.kt:194-224 `admit`; PageRoute.kt:150 renew on HTTP 401; PageRoute.kt:130-136 `PageSession.emit/open`.
- Person: opens any native screen, or leaves it open past token expiry.
- Needs: `nessie:chat-preview` carrying {token, path, owner, teamId, organizationId, generation, teams, sections, adminOrigin, ...}, and a new token on `renew`.

### A2. Stack messages published by the page (RN `NessieChat.stackMessage`)
- iOS PhoneStack.swift:301-415 handles reset, cachedHome, destination, retireScope, admit, home, retire, menu, column, panel, regionGone, bar, change, painted, state, overlay, tab, list, sections.
- Person: any navigation, tab switch, menu/column/panel, screen bar, iPad rail.
- Needs: `nessie:stack-change/painted/state/list`, `nessie:screen-bar`, `nessie:navigation-tabs`, `nessie:list-column`, `nessie:channel-panel`, `nessie:attention`, `nessie:team`, `nessie:team-picker`, `nessie:route`, `nessie:locale`, `nessie:creation-options`, `nessie:project-shortcuts`, theme.
- Android equivalents: PageLayout.kt:76-114 router, home/ShellDock.kt:31,41, NessieChatModule.kt `accounts`/`adminScreen`.

### A3. Native -> page calls (runScript / evaluateJavaScript / ChatAction)
- iOS WebViewKeeper.run -> `evaluateJavaScript` PhoneStackWeb.swift:108; `call` 104-117. Callers PhoneStackMotion.swift:225,227,273,275,277,281,294; PhoneStackLayers.swift:18. Functions: `__nessieNavigate`, `__nessieNativeBack`, `__nessieScreenBarAction`, `__nessieScreenBarBack`, `__nessieStackCommit`, `__nessieToggleTabMenu`, `__nessieToggleTeamMenu`, `__nessieToggleAccountMenu`, `__nessieOpenWebAccountMenu`, `__nessieCreateFromPhoneMenu`, `__nessieCreateChannelForProject`, `__nessieScreenBarMenu`.
- ChatAction ids (iOS `action("...")`, Android `session.emit(...)`): navigate, back, present-web, wake-web, confirm, admin, renew, close, channel-section, browser-thread, team-picker, switch-account, status-ink, present-message, present-account-web, logout, focus, defer-push, creation-available, create, accounts, account, ready, membership-changed, directory-mounted, unavailable. RN forwards them to the page as CustomEvent `nessie:native-chat-navigation` (NativeChatPreview.tsx:41) and `nessie:menu-command`, `nessie:panel-command`, `nessie:team-picker-command`, `nessie:open/close-search-overlay`.

### A4. WebScreenController / WebViewKeeper (iOS only)
- PhoneStackWeb.swift:34-185 adopts the RN WebView (accessibilityIdentifier `nessie-admin-webview`), shows it inside web screens, snapshots it with `picture()`.
- Used at PhoneStack.swift:73,100,285,476,485; PhoneStackInbox.swift:25,26,77,79; PhoneStackRoutes.swift:137,247,252,289,304,305; PhoneStackMotion.swift:91,122,145,150,164,168,178,206,251,252,279,280,289,299,309; PhoneStackLayers.swift:14,30,31,68,91,116,129,130,155,159,190,215,238,239,249,257,276; PhoneStackClientsColumn.swift:34.
- Person: any screen that has no native presenter, plus swipe-back transitions over web screens. Route history ("change"/"painted", ledgerKey/layerKey) is owned by the page.
- Android: no keeper in Kotlin; the WebView is react-native-webview in mobile/src/components/MobileAdminWebView.tsx, shown on `present-web`.

### A5. Hands-back (native row or link opens an address with no native presenter)
- iOS: ChannelsHomeView.swift:167,347,356,359; ChatPage.swift:175,388,394,417; ConversationChrome.swift:106 (tickets/triggers tab); PhoneStackLayers.swift:317,329,361; PhoneStackInbox.swift:235; ChatAccountMenu.swift:71 (`/login?intent=add-account`),157,204,209; ClientsMailPage.swift:138,139,165; ClientsOutreachSignature.swift:180,239; ClientsSettings.swift:58,59; ConversationRoomPanels.swift:113,151,179; ChannelInfoView.swift:607,612,623; ChatResearchSheet.swift:119; ChatBrowserSheet.swift:118; NativeConnectCards.swift:81; ClientsAccountsAccess.swift:97,135; ClientsWorkSetup.swift:46,63,72,73; DevMachinesPage.swift:129; ClientsNewsletterSettings.swift:90. Addresses: `/admin/*`, `/settings/*`, `/comms/email-tracking|sales-lifecycle|translation-settings|saved-replies`, `/channels/:id/tools/*|files`, `/knowledge-base/*`, `/dev/*`, `/family/chat/*`.
- Android `session.open(...)` / `present-web`: settings/ClientSettingsPage.kt:42,45; home/AccountPage.kt:64,87,108; calendar/CalendarPage.kt:226,317; mail/MailPage.kt:271,272; work/ClientWorkPage.kt:37,104,125; accounts/AccountsAccess.kt:90,116; newsletter/NewsletterPeople.kt:25, NewsletterPage.kt:188; conversation/ConversationWorkSheets.kt:90, ConversationBrowser.kt:79, ConversationTriggers.kt:90,137, ConversationAgents.kt:76,83; outreach/OutboxMore.kt:34, OutreachSignature.kt:90; finance/* (`/admin/finance?...`); records/RecordsPage.kt:60; contacts/ContactImport.kt:35; cards/CardApproval.kt:142,181, ApprovalTicket.kt:102; projects/ProjectsPage.kt:157; PageLayout.kt:114 (unknown address -> `present-web`), PageLayout.kt:283 (Open in web buttons).
- Android RN android-ui: Workspace.tsx:141,144,204,228,229,242,249; WorkspaceLists.tsx:100,110,113,161,192; Conversation.tsx: `action('navigate'|'present-web'|'back')` via session.ts to `NessieAndroidChat`.
- Family: FamilyRoute.swift / FamilyRoute.kt send everything except chats/lists/list/calendar to the page.

### A6. Page-fed admin screens
- iOS NativeAdminPage.swift draws `api.adminScreen` (AdminSnapshot, ChatWire.swift:96) and sends `action("admin", "<rev>:<cmd>[:payload]")` (lines 25,29,41,186,296); helpers AdminFilePicker, AdminKeyReveal, AdminMailBody, AdminNewsImage, AdminBrowserSetup, AdminPushUpload, AdminTemplateUpload, AdminWorkflowCanvas; DevPage.swift:39.
- Android NativeAdminPage (PageLayout.kt:78), PageRoute.kt:29-33 `usesAdminScreen/waitingForAdmin`, NessieChatModule.kt:111-117.
- Needs: page-published `adminScreen`; table packages/screen-bar/src/admin.ts.

### A7. Session and cookies
- iOS NativeSession.swift:3,31 reads `WKWebsiteDataStore.default()` once to import a legacy Keychain session.
- Android AndroidSessionStart.kt:4 (`android.webkit.CookieManager`) restores a launch session from the refresh cookie in the WebView jar (`restore` ~28-95); NessieChatModule.kt ~144-182 `renewLaunch`; only `teamInterface == "work"`, remembered only for `/channels` (NessieChatModule.kt:63-65).

### A8. Tab list, More, family presentation
- iOS PhoneStackMotion.swift:317 `tab(...)`; ChannelsHomeCache.swift:352,356 startup tab cache; PadColumns.swift:196; MoreSheet.swift:34. No `family` key in PhoneStackTabs.swift tabKeyForRoot/routeMatchesTab.
- Android home/ShellDock.kt:31,41.
- Needs `nessie:navigation-tabs`, `sections`, `window.__nessieToggleTabMenu`.

## B. Seams that use a web engine for the app's own content (no hosted app needed, but WebView must stay or be replaced)
- iOS ChatAvatarImages.swift:3,24,44-50,128: non-persistent WKWebView rasterizes SVG avatars.
- iOS NativeApprovalMail.swift:2,77-100: `NativeMailHTMLView` WKWebView, JavaScript off, CSP, no network, navigation cancelled; used at line 34.
- iOS packages/mobile-ui NessieHTMLPreview.swift: WKWebView, gallery only.
- Android NessieHTMLPreview.kt (packages/mobile-ui/android/nessie-ui, android.webkit.WebView) used by DocumentTextPreview.kt:58 (Office preview HTML from OfficeRenderer.kt), forms/FormPublication.kt:59, mail/FrozenMail.kt:36.
- Android RN android-ui/mail/AndroidMailMessageWebView.tsx:5,119-127: react-native-webview with NessieHTMLPreview for sandboxed email HTML.
- Not web engines: iOS ClientsNewsletterRenderer.swift (JavaScriptCore) + ClientsNativeHTMLView; Android `android.text.Html.fromHtml` (MailMessageNotices.kt:108, MailConversation.kt:217, NativeEmailBody.kt:22, NewsletterContent.kt:338).
