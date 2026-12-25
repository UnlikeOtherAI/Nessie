# 12-admin-controllers gaps

Scope note: all 221 files are PAGE_FED. The React controllers run in the hidden WebView (NativePhoneChat.tsx, AdminContent.tsx:8-11) and publish JSON; Swift/Kotlin only draw it and send `"<revision>:<command>[:<payload>]"` back (NativePhoneChat.tsx:241-243, 398-400). Deleting the WebView stops every one of them (see first entry). Entries below cover what ALSO has no native presenter today.

### Admin screen host itself (all 221 controllers)
- Web: admin/src/pages/admin/native-admin/AdminContent.tsx:8-11 publishes; admin/src/lib/native-admin-presentation.ts builds snapshot+commands; reached by every native Admin route in NATIVE_ADMIN_PAGES (packages/screen-bar/src/admin.ts).
- iOS: today mobile/modules/nessie-chat/ios/NativeAdminPage.swift:254 draws only (reads `api.adminScreen`). Android: today .../android/.../admin/NativeAdminPage.kt:24,138 draws only.
- Kind: page-fed
- API: every endpoint the controllers call through the web ApiClient (packages/client-core/src/api-client.ts:219-224, cookies `credentials:'include'`, team-content context lib/team-content-context.ts); native has no client for them.
- Size: L (each controller's data, mutations, validation and navigation would be re-done natively, or the controllers hosted in JS; see port.md)

### Repository setup from a trigger (`?repositorySetup=`)
- Web: components/features/triggers/TriggerDetail.tsx, TriggerEditorFooter.tsx, channels/workspace/useChannelMessageSurface.ts; reached from native-admin/TriggerDetail.tsx:111 (repair) and TriggerSheet.tsx:29.
- iOS: today none (no Swift reads `repositorySetup`). Android: today none.
- Kind: hands-back (chat-location allow-list for rooms refuses the query: packages/screen-bar/src/chat-location.ts)
- API: not traced (UNSURE: needs the channel repository-setup endpoints)
- Size: M

### Machine-access section of a trigger (`#machine-access`)
- Web: Overview.tsx:32 opens row.href from components/features/overview/overview-rows.ts:58 (`/admin/automations/triggers/<id>#machine-access`).
- iOS/Android: today none; `nativeAdminPage` rejects `#` (packages/screen-bar/src/admin.ts) and canPresentNativeChatLocation returns false with a hash (admin/src/layouts/admin-shell/native-chat-location.ts:73-75).
- Kind: hands-back
- API: trigger detail endpoints (native TriggerDetail controller is itself page-fed)
- Size: S

### Security keys / programs (`/settings/security?tab=programs`)
- Web: ComputerSessions.tsx:188; PROGRAMS_PATH in components/features/paired-agents/MailAiAppsDoorway.tsx:8; route admin/src/router.tsx:437.
- iOS/Android: today none (personalSettingsPath only maps to /admin/personal/* when already under it: navigation/personal-settings-path.ts).
- Kind: hands-back. Related, UNSURE: web routes /admin/personal/keys, /usage, /security (router.tsx:412-417) are not in NATIVE_ADMIN_PAGES; `/settings/accounts/<mailbox:id>` (email-trigger-form.ts:54; TriggerEmail.tsx:57, TriggerPermissions.tsx:74).
- API: paired-agent program list/revoke (not traced)
- Size: S-M

### Dynamic hrefs that may leave the native allow-list (UNSURE)
- Web: AgentInstructions.ts:61 (`?versionId=&draftRevision=`), PhoneNumber.tsx:83, AgentMemories.tsx:160,168, AccountAccess.tsx:48, CompanyConnections.tsx:98, LocalUsage.tsx:64, Team.tsx:89 (TeamOverridesPage doorways), Apps/AppSetup link.href.
- iOS/Android: allow-lists per page in packages/screen-bar/src/admin.ts reject unknown query keys; whether each runtime href matches needs enumerating server hrefs.
- Kind: hands-back (possible)
- Size: S each once identified

### Native Admin only works with page-published state (uploads, secrets)
- Web: native-uploaded kinds templateUpload, pushUpload, browserSetup, newsImage, signatureImage, keyReveal, webhookSecret gate on `api.adminScreen?.screen.sheet` still containing the item (AdminTemplateUpload.swift:39, AdminPushUpload.swift:90, AdminBrowserSetup.swift:55, AdminKeyReveal.swift:136-253; .kt equivalents). smsEvidence, teamAvatar, profileAvatar, themeArchive, workflowFile are only read natively (AdminFilePicker.swift:112-125) and the page uploads.
- Kind: page-fed
- Size: M

### Features that rely on WebView bridges (not item kinds)
- open external URL `nessie:open-external` (admin/src/lib/open-external-url.ts:92; 23 controllers), connector/external auth (connections/authorization.ts:58), file export `nessie:file-export` (lib/native-file-download.ts:58: Agents, AgentAdvanced, Billing*, Workflows.tsx:147, AppearanceColours.tsx:147), dictation (facades/voice/local-dictation.ts:34; DeviceAudio.tsx), app icon (facades/native-app-icon.ts:36; Appearance.tsx), Kelpie (PersonalBrowsers.tsx).
- Kind: page-fed. Size: M each (native equivalents may exist elsewhere; not verified here).

## Checked and complete
- Local/codex/claude/terminal session viewers: Android ComputerSessionViewer (NativeAdminPage.kt:33-39), iOS DevPage.swift:15 — native-only drawing, independent of the page for the viewer itself (the catalog row that opens them is page-fed).
- Item-kind parity: all 37 kinds are decoded on iOS (ChatWire.swift AdminSnapshot.Kind) and drawn on both; Android restricts the private/upload kinds to sheets (NativeAdminPage.kt:78-91) and every controller emits them in sheets.
