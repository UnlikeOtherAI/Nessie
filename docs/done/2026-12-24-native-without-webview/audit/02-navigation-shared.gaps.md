# 02-navigation-shared: capabilities that stop working when the WebView goes

Paths are relative to the repo root. iOS = `mobile/modules/nessie-chat/ios`, Android = `mobile/modules/nessie-chat/android/src/main/java/works/nessie/chat`.
"Page" means the React app in the hidden WebView. Every claim below was read in the code; where I could not tell I say UNSURE.

### Native Admin screens (about 90 `/admin/*` addresses)
- Web: `admin/src/layouts/admin-shell/NativePhoneChat.tsx:398` (`admin?.connect(adminScreen => post({ owner, adminScreen }))`), the 221 modules in `admin/src/pages/admin/native-admin/` compute every screen; reached from the Admin menu, account menu, deep links.
- iOS: `ios/NativeAdminPage.swift:4` only draws `api.adminScreen` and sends taps back as `action("admin", key)` (:23-36); `ios/ChatAPI.swift:6` holds the snapshot. Android: `admin/NativeAdminPage.kt:24-26` reads `session.route.adminScreen`; `PageRoute.kt`. File picks are checked against the page's address (`ios/AdminFilePicker.swift:62-90`). `docs/done/2026-12-21-native-admin.md` itself says "The hosted client still supplies the controller".
- Kind: page-fed
- API: none called by native; each screen's reads and writes live in the page modules (agents, people, billing, security, tools, store, phone numbers, skills, telemetry...).
- Size: L. Native needs its own data, validation and writes for every screen. This is the largest single item.

### Admin menu and Your settings list (the lists themselves)
- Web: `admin/src/components/shared/interface/menu-column.ts`, `useNativeCatalogue.ts:76` read the rendered `SidebarMenu` from the DOM and post `nessie:menu-column`; rows come from `admin/src/layouts/admin-shell/admin-menu/buildAdminMenuModel.ts`, `admin-nav-items.tsx` (entitlements), `settings-nav-items.tsx`.
- iOS: `ios/MenuColumnView.swift` and `ios/PhoneStackRoutes.swift:100-160` (`MenuScreenController`) draw whatever was published; Android: `home/ShellColumns.kt:16`. `mobile/App.tsx:582` receives it. Starring, collapse, drag-to-reorder and row menus return as commands to the page (`ios/MenuColumnView.swift:437`, `home/ShellColumns.kt:87`).
- Kind: page-fed
- API: the Admin visibility rules use the person's memberships/roles from `/api/auth/me` and per-section feature flags (`SectionFeatureGate.tsx`); native has no copy of the rule set.
- Size: M (static model of destinations + role filter per platform; the destinations are the Admin screens above).

### Your settings (`/settings` and 17 sub-addresses): hands back
- Web: `admin/src/navigation/settings-surfaces.ts`, `admin/src/layouts/admin-shell/UserMenuPopover.tsx:169` ("Your settings"), `StatusSection.tsx:25` (Set up / Edit statuses).
- iOS: `ios/ChatAccountMenu.swift:134,173` open `/settings/status` and `/settings`; `ios/ChannelsHomeView.swift:347`, `ios/ClientsMailPage.swift:74,138,139,165`, `ios/ClientsAccountsMail.swift:84,127,129`, `ios/ClientsAccountsDetail.swift:88,117`, `ios/ChatAlertRoute.swift:18,20`, `ios/ChatBrowserSheet.swift:118`, `ios/NativeConnectCards.swift:81` all open `/settings/...` too. Android: `home/AccountPage.kt:78,98-103`. `nativeAdminPage()` returns nothing for any `/settings/*` path (`packages/screen-bar/src/admin.ts:104` requires `/admin/`), so the page shows.
- Equivalents claimed natively (page-published) only at `/admin/personal/{profile,notifications,appearance,status,status/:id,accounts,accounts/:id,google,google/:id,computers,security/programs/:id}`. No native address at all for Saved keys (`/settings/keys`, `/admin/personal/keys`, `/admin/keys`), Your usage (`/settings/usage`, `/admin/personal/usage`) and Security devices/programs (`/settings/security`, `/admin/personal/security`).
- Kind: hands-back
- API: `/api/v1/identity/statuses` (native already reads and activates it), the rest as the Admin screens.
- Size: M if `/settings/*` is simply mapped to the `/admin/personal/*` presenters (S) plus new presenters for keys, usage, security (M).

### Team switching, team picker, create team, invitations
- Web: `admin/src/layouts/admin-shell/TeamSwitcher.tsx`, `TeamMenu.tsx`, `useTeamSelect.ts`, `CreateTeamDialog.tsx` (org/family/team address, `TeamAddressField.tsx` availability), `team-switch-recovery.ts`, entry stage (`EntryStageSurface.tsx`, `TeamOpening*`).
- iOS: `ios/TeamPickerView.swift:35` draws a `TeamPicker` model from `nessie:team-picker` (`mobile/App.tsx:578`); row, accept, decline, add and close are sent back (`:47,69,76,90,117`). Android: `mobile/src/components/AndroidTeamPicker.tsx:15` (React Native, same message). Accepting an invitation from an alert is native (`ios/ChatAlertsView.swift:69-78`, `InboxPages.kt:64-68`, `POST /api/v1/identity/team/invitations/:id/accept`), declining is not.
- Kind: page-fed
- API: `/api/auth/me` (memberships), invitation accept above; switch needs tenant-host entry and proof renewal (auth area).
- Size: L (switch itself belongs to area 01); create-team dialog alone is M.

### Tab bar, More sheet, section visibility and order
- Web: `admin/src/navigation/nav-items.tsx`, `useMainNavigation.ts`, `section-order.ts`, `facades/users/menu-navigation.ts`, `SectionFeatureGate.tsx`, `TabNavigationMenu.tsx`.
- iOS: `ios/MoreSheet.swift:16` takes `sections` and `barCount` from the request; the drag order is sent back. RN `mobile/App.tsx:280` `recallNativeTabs` restores the last tabs the page published.
- Kind: page-fed
- API: person's navigation preference (read through `useUserNavigation`); team feature flags.
- Size: M.

### Native chrome data: theme, account name/photo, presence, focus, team picture, screen bar
- Web: `facades/organization/themes.ts`, `lib/organization-theme-style.ts`, `navigation/useScreenBar.ts`, `navigation/screen.ts`, `components/shared/screen-bar-actions.ts`, `FocusModeButton.tsx`.
- Native: `mobile/src/components/native-chat-palette.ts:7-31` builds every native colour, `teamName`, `userName`, `userPhoto`, `teamPhoto`, `presence`, `focus` from the page's shell presentation; web screens' bars come from `nessie:screen-bar` (`mobile/App.tsx:597`, `ios/PhoneStackBar.swift:93`). Focus state is stored by the page.
- Kind: page-fed
- API: organisation theme, `/api/auth/me`, presence; focus preference (`nativeAccount.focusModeEnabled`).
- Size: M (theme and focus), S (account/team identity).

### Billing access hold, reminder and Alerts entry
- Web: `admin/src/components/shared/BillingAccessNotice.tsx:60-127` (`BillingAccessHold` replaces every page except billing; banner; dismiss), mounted at `admin/src/layouts/AdminShellLayout.tsx:431,449`, `AlertsBell.tsx`, `pages/AlertsPage.tsx`.
- iOS/Android: nothing. No native file calls `/api/v1/billing-platform/billing/access`. Native Alerts do show server-made `billing_attention` alerts (`AlertContent.kt:52,97`) but the held-access screen, deadline text, "Open billing", member "ask an admin / retry" and App Store wording (`lib/app-store-app.ts`) do not exist.
- Kind: missing
- API: `GET /api/v1/billing-platform/billing/access` (`admin/src/facades/billing/access.ts:13`).
- Size: M.

### Required app connections popup
- Web: `layouts/admin-shell/MandatoryActionsDoorway.tsx`, mounted at `layouts/AdminShellEntry.tsx:84`; dialog `components/features/apps/MandatoryActionsDialog`.
- iOS/Android: no call to the endpoint anywhere in native code.
- Kind: missing
- API: `GET /api/v1/integrations/mandatory-actions` (`facades/apps/mandatory-actions.ts:14`), per app `/api/v1/integrations/apps/:id/mandatory-actions`.
- Size: M.

### Incoming call ring (Accept / Decline / Join / Missed) and call banner
- Web: `components/shared/IncomingCallDialog.tsx`, `CallBanner.tsx`, `providers/IncomingCallProvider.tsx` (mounted in `layouts/RootLayout.tsx:43`).
- iOS: only Start/Join inside a conversation (`ios/ConversationContext.swift`). Android: `conversation/ConversationCalls.kt:14-60`. The ring push opens `/channels/:id?incomingCall=<callId>` (`worker/src/control/call-ring-dispatch.ts:123`), which the native route table refuses (`packages/screen-bar/src/chat-location.ts:56-95`), so the page is shown. `?acceptCall=` is also page-only.
- Kind: hands-back
- API: `POST /api/v1/messaging/calls/:callId/accept` and decline (`api/src/routes/calls.ts:160`).
- Size: M.

### Push-surface presence heartbeat
- Web: `admin/src/bridges/PushSurfacePresenceHeartbeat.tsx:111` posts every 25 s while the app is in the foreground so the server withholds pushes.
- iOS/Android: no native sender (grep `push-surfaces` in `mobile/` finds only the page-side client id).
- Kind: missing
- API: `/api/v1/identity/push-surfaces/heartbeat`.
- Size: S.

### Platform announcement strip
- Web: `AnnouncementStrip` mounted at `layouts/AdminShellLayout.tsx:421`; read `GET /api/v1/billing-platform/announcements/banner` (`facades/announcements/hooks.ts:52`). Authoring is the native-admin page `/admin/advanced/announcements`.
- iOS/Android: no reader of the banner in native code.
- Kind: missing
- Size: S.

### Language choice
- Web: `components/shared/LanguageSelect.tsx` in `UserMenuPopover.tsx:112`.
- iOS `ios/ChatAccountMenu.swift:155` and Android `home/AccountPage.kt:98` show the language read-only.
- Kind: missing. Size: S.

### Creation control launcher, new message, new agent
- Web: `NativeCreationBridge.tsx`, `SidebarDialogs.tsx:50-80`.
- iOS/Android: the floating control runs `window.__nessieCreateFromPhoneMenu` in the page (`mobile/src/components/NativeChatPreview.tsx:356`, `mobile/src/lib/native-webview-actions.ts:16`); the channel, project and ticket sheets are native (`ios/ChatWorkspace.swift:210`, `ChatTicketCreateView.swift:3`, `home/CreationPage.kt:57`, new message `CreationPage.kt:95-140`) but are only opened when the page asks. "New agent" opens the page-published `/admin/agents/new`.
- Kind: page-fed
- API: `POST /api/v1/messaging/channels`, `/api/v1/tasks/projects`, `/api/v1/messaging/channels/conversations` (already used, `CreationPage.kt:65,114`).
- Size: S.

### File export from page screens
- Web: `lib/uploads.ts` download helpers use `nessie:file-export` chunks (`docs/navigation/native-shell.md`, `mobile/src/lib/native-file-export.ts`).
- Native: only the page can start it. Page-published admin screens that export (team ZIP, invoices, documents) lose it; Finance has its own (`ios/Finance/FinanceOriginalPreview.swift`).
- Kind: page-fed. Size: S per platform once screens are native.

### Deep-link instructions the native table refuses
- Web: `navigation/intent.ts`, `navigation/surfaces.ts` `consume:` lists (`messageId`, `incomingCall`, `acceptCall`, calendar `schedule` + `guest`, security `authorize` + `code`, app `connect`, `proposal`...).
- Native: `packages/screen-bar/src/chat-location.ts:56` and `calendar` in `clients.ts` accept a fixed list, anything else shows the page.
- Kind: hands-back. Size: S each.

### Team diagram (Mermaid) in messages and agent pages
- Web: `components/shared/MessageMarkdown.tsx:22-25` renders a mermaid fence as `ProposedTeamDiagram`; `TeamDiagram.tsx`, `TeamDiagramList.tsx`, `lib/team-diagram.ts`, `lib/render-team-diagram.ts`.
- iOS/Android: no mermaid or team-diagram renderer (grep finds only the workflow-canvas `Diagram` in `ios/ChatWire.swift:118`).
- Kind: missing. Size: M.

### Android audio and video attachments
- Web: `StreamingMediaPreview.tsx`, `AttachmentViewer.tsx`.
- iOS opens everything in QuickLook (`ios/ChatMedia.swift:8-24`). Android `AttachmentPreview.kt:36,161` handles image, PDF, text; no audio/video branch in `AttachmentPreview.kt` or `conversation/ConversationMedia.kt`.
- Kind: missing (Android). Size: S.

### Ticket label colours, rename and delete
- Web: `ColorSwatchPicker.tsx` (12-colour palette), board settings Labels tab.
- iOS `ios/Projects/ProjectBoardSettingsPage.swift:91-108` and Android `projects/ProjectBoardSettings.kt:28`: list names, add by name only.
- Kind: missing. Size: S.

### Document sharing (person picker, permission)
- Web: `PersonPicker.tsx` used by the finder `ShareDialog`.
- iOS `ios/Projects/KnowledgeBasePages.swift:17` lists Shared with me only; no share dialog on either platform (grep of both Knowledge/Docs files finds no sharing writes). Belongs with the knowledge area.
- Kind: missing. Size: M.

### Picture crop before upload
- Web: `CircleImageCropper.tsx`, `AvatarUploadPanel.tsx`.
- Native: `ios/AdminFilePicker.swift:62` / `admin/AdminFilePicker.kt:96` pick PNG/JPEG/WebP (5 MB, team 1 MB) and upload as picked; no crop or zoom, and only via page-published admin screens.
- Kind: missing. Size: S.

### Tool screenshots in the thought process / tool log
- Web: `ToolScreenshots.tsx`. iOS `ios/ChatThoughtLog.swift` and Android conversation files have no image handling. Kind: missing. Size: S.

### Help rail, guide links, page assistant
- Web: `HelpRail.tsx`, `GuideLink.tsx`, `PageAssistantSurface.tsx`, `layouts/admin-shell/HelpPageTools.tsx`.
- Native: no equivalent. UNSURE whether page-published admin screens carry guide links as items.
- Kind: missing. Size: M.

### Channel panels and tools opened from a conversation
- Web: `NativeChannelPanel.tsx` publishes `nessie:channel-panel`; addresses `/channels/:id/tools/:toolId`, `/channels/:id/threads/:tid/dashboards/:dashboardId`, `?tab=triggers|tickets` (`HOSTED_THREAD_TAB_RE`).
- iOS `ios/ChannelPanelView.swift:11`, `PhoneStackWeb.swift:150`; the panel content comes from the page. The two addresses are not claimed by any native table.
- Kind: page-fed + hands-back. Size: M (owned by the channels area).

### Dashboard designer
- Web: `/projects/:projectId/dashboards/:id/designer`, `/designer/replies/:rootMessageId`, `/designer/tools/:toolId` (`router.tsx:252-262`).
- Native claims only `/projects/:p/dashboards` and `/dashboards/:id` (`packages/screen-bar/src/projects.ts:50-51`). Kind: hands-back. Size: L.

### Page drafts
- `hooks/useDraft.ts` keeps unsent work; native keeps chat and mail drafts (`ios/ChatDraftStore.swift:5`, `ClientDraftStore.kt:18`, `ios/ClientsMailDraftStore.swift`) but forms inside page-published admin screens lose theirs. Kind: page-fed. Size: S once screens are native.

### Not verified (UNSURE)
- In-app new-message / news / Dev-session toasts (`MessageNotificationBridge`, `NewsNotificationBridge`, `DevSessionNotificationBridge`, `AdminShellLayout.tsx:403-405`): I did not find a native foreground banner; `bridges/` is outside my list.
- Search-term highlight (`lib/highlight-passage.ts`), Classic/Tree choice (`lib/navigation-style.ts`), calendar attendee entry, outbox scheduling, related panels on documents/CRM.

## Person-reachable addresses no native table claims (computed)
Method: every `path` in `admin/src/router.tsx`, `router-*-routes.tsx`, `admin/src/family/*/routes.tsx` was filled with sample ids and tested against `nativeAdminPage`, `nativeFinanceSection`, `nativeClientsSectionOf`, `isComposePage`, `isAndroidPage`, projects/dev/family tables from `packages/screen-bar/src` (script run on a copy in the scratchpad). Of about 290 patterns, 63 returned nothing; after removing sample-id mistakes the real list is:
- Your settings: `/settings`, `/settings/{profile,notifications,appearance,status,status/:id,google,google/:id,accounts,accounts/:id,computers,keys,usage,security,security/programs/:credentialId,hubspot}`.
- Admin: `/admin` (a menu, page-published), `/admin/keys`, `/admin/personal/keys`, `/admin/personal/usage`, `/admin/personal/security` and `/admin/personal/hubspot` (redirects). `/admin/finance` is claimed only for `?section=` values listed in `finance.ts`; other values fall to the page.
- Clients root `/comms` (a redirect to `/comms/dashboard`, claimed).
- Projects: `/projects/:id/dashboards/:id/designer`, `/designer/replies/:id`, `/designer/tools/:id`.
- Channels: `/channels/:id/tools/:toolId` (only `tools/conversations` is claimed), `/channels/:id/threads/:tid/dashboards/:dashboardId`.
- Knowledge: `/knowledge-base/pages/:pageId` (a redirect resolved by the page).
- Dev: `/dev/deeptest/example`, `/dev/deeptest/example/findings/:findingId`.
- Family: everything except `/family/chat`, `/family/lists`, `/family/lists/:id`, `/family/calendar`: `/family`, `/family/chat/:channelId...`, `/family/notes(/:pageId)`, `/family/helpers(/memories)`, `/family/safe`, `/family/parents(/people|/plan|/children/:id)`, `/family/me`, `/family/help`, `/family/setup(/:step)` (family area).
- Auth and public pages that are web by nature: `/`, `/login`, `/bootstrap`, `/team-archived`, `/shared/:token`, `/documents/:spaceId/:pageId`, `/browser-window/:sessionId`, `/site-agent/embed/:id`, `/site-agent/sign-in/:id`, `/newsletter/subscribe/:formId(/:outcome)`, `/newsletter/unsubscribe/:token`, `/contact/:formId(/:outcome)`. A person opens `/shared/:token`, `/team-archived` and the newsletter/contact links from outside the app; none has a native presenter.
- Claimed but with query limits that fall back to the page: see `hasAllowedNativeQuery` (`chat-location.ts:56`) and the per-page checks in `admin.ts` (e.g. unknown `?tab=` values).

## Checked and complete
- Account menu actions: add/switch account, availability, active status list/set/clear, sign out, Alerts/Clients/News/Feedback/Debug rows (`ios/ChatAccountMenu.swift:3-210`, `home/AccountPage.kt:39-115`), except language and status editing.
- Starred channels/projects/people and recents (`ios/ChannelsHomeStore.swift:296`, `ChannelsHome.swift:431`, `home/ChannelsPage.kt:207`, `RecentChannels.kt:13`).
- Create channel, project, ticket, new message sheets (`ios/ChatWorkspace.swift:210`, `home/CreationPage.kt:57`) once opened.
- Accept a team invitation from an alert (`ios/ChatAlertsView.swift:69`, `InboxPages.kt:64`).
- Release notes of the installed app and post-update prompt (`ios/ReleaseNotes.swift:39`, `ReleaseNotes.kt:14`).
- Mentions with suggestions, oversize paste handling, composer file preview (`ios/ChatMentions.swift`, `conversation/ConversationMentions.kt`, `ChatComposerModel+Actions.swift:103`, `ConversationComposer.kt:103`).
- PDF/image/text previews (iOS QuickLook, Android `AttachmentPreview.kt`, `DocumentTextPreview.kt`).
- Weekly working hours and time zone for the calendar (`ios/ClientsCalendarAvailability.swift:6`, `calendar/CalendarAvailability.kt:15`).
- Server-sent events read natively (`ios/ChatAPI.swift:373`, `NessieChatModule.kt:343`).
- Cloud browser sheet from a conversation (`ios/ChatBrowserSheet.swift:8`, `conversation/ConversationBrowser.kt`).
- Shared-team avatars on boards (`ios/Projects/ProjectSharedTeams.swift:51`, `projects/ProjectSharedTeams.kt:101`).
