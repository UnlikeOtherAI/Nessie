# Build Tranches, Ownership Boundaries, and Verification Gates

Chapter of [Channels › Inbox](overview.md). Defines the 4-wave, 20-tranche parallel execution schedule reflecting Ondrej's locked Rulings 1–3 (matching the global 20-subagent default target).

---

## 1. Execution Rules

1. **Dedicated worktree per tranche:** Every tranche runs on its own branch under `.worktrees/` created from the integration branch. Two agents never share a worktree.
2. **Non-overlapping file ownership:** Shared schema & interface definitions land in Wave 1 before API, Web, Native, and MCP tranches fan out in Waves 2–4.
3. **Builderella & exact verification scope:** Every build/test verification submits through Builderella (`bella submit -C <worktree> --lan-only ...`, or locally when the controller is offline), runs only scoped gates, and proves UI/native journeys hands-on before marking ready.
4. **Full localization:** Every user-visible string ships in all **7** admin locales (`admin/src/i18n/locales/`) + `pnpm lint:translations`, and all **8** mobile locales (`mobile/modules/nessie-chat/ios/NativeChat.xcstrings` → `node interface/compile.mjs`).
5. **User documentation:** Same final integration ships updated `nessie.works/docs` guides (`web/src/`) covering `Channels › Inbox`, Documents attachments, and external MCP Mail access.

---

## 2. Wave & Tranche Plan

### Wave 1 — Foundation Contracts, Navigation Registry, All 3 Mail Providers & Prisma Core (4 Parallel Tranches)

| Tranche | Ownership & Files | Primary Verification Gate |
| --- | --- | --- |
| **T1: Schemas, Prisma Enums & Interface Catalogue** | `packages/schemas/src/connected-mail.ts`, `mail-surface-path.ts`, `api/prisma/schema.prisma` (`AgentAccessScope`, `AgentMailboxSource`, `MailboxSendAction.sendAfter`), `interface/screens/channels.json` (retire `top`), `mail-*.json`, `inbox-triage.json`, `catalogue.generated.*` | `pnpm --filter @nessie/schemas test`, `node interface/compile.mjs`, `pnpm lint:navigation-surfaces` |
| **T2: IMAP & Gmail Core Extensions** | `packages/agent-mail/` (`mailbox-organise.ts`, flag/UID metadata in `mailbox-client.ts`, streaming pass-through), `packages/comms-google/` (rich HTML MIME `mime-build.ts`, `organise.ts`) | `pnpm --filter @nessie/agent-mail test`, `pnpm --filter @nessie/comms-google test` |
| **T3: Microsoft 365 Graph Mail (Wave 1 Core)** | `packages/comms-microsoft/src/mail.ts` (`listMicrosoftFolders`, `listMicrosoftThreads`, `readMicrosoftConversation`, `readMicrosoftAttachment`, `organiseMicrosoftThreads`, rich compose & send), `packages/schemas/src/microsoft-capability-ids.ts` (`mail.write`, `mail.send`) | `pnpm --filter @nessie/comms-microsoft test`, mock Graph folder/read/send contract tests |
| **T4: Team-Admin Services & Universal 15s Undo Hold** | `packages/team-admin/src/connected-mail.ts`, `connected-mail-attachments.ts`, `mailbox-send-actions.ts`, universal held send & undo worker (`worker/src/control/mailbox-send-sweep.ts`) across Gmail, Microsoft 365, and IMAP/SMTP | `DATABASE_URL=… pnpm exec turbo run test:mail-product --filter=@nessie/team-admin` |

### Wave 2 — API Routes, Unified Inbox Aggregator, Bridges & Documents Flow (4 Parallel Tranches)

| Tranche | Ownership & Files | Primary Verification Gate |
| --- | --- | --- |
| **T5: Channels Internal Unread & Threads Endpoints** | `api/src/routes/unread-direct-messages.ts` (`GET /api/channels/inbox/unread`, `GET /api/channels/inbox/threads`, mark-read endpoints), `api/src/services/unread-direct-messages.ts` | API unit & DB-backed inbox grouping tests (project boundary + 0-unread omission + `Threads` projection) |
| **T6: Unified `All Inboxes`, Folders & Organise Routes** | `api/src/routes/connected-mail.ts`, `api/src/services/mail-summary-cache.ts`, `api/src/routes/events-stream.ts` (`mail.account.updated`, `mail.send.settled`), universal Undo route | `DATABASE_URL=… pnpm exec turbo run test:mail-product --filter=@nessie/api` |
| **T7: Bidirectional Documents, Forwarding & ZIP** | `api/src/routes/connected-mail.ts` (`save-to-docs`, `attachments.zip`), `api/src/services/mail-send-files.ts`, `api/src/services/knowledge-attachment-save.ts` | Attachment streaming, 25 MiB bound, and `Only you` → shared Knowledge guard tests |
| **T8: System Bridges HTTP Layer** | `api/src/routes/connected-mail-bridges.ts` (`create-ticket`, `send-to-finance`, `calendar-rsvp`, `share-channel`) + `.ics` parser/conflict check service | Bridge contract tests + `Only you` consent guard tests across all 3 providers |

### Wave 3 — Desktop/Web `Channels › Inbox`, In-House Agents, and Full-Access External MCP (6 Parallel Tranches)

| Tranche | Ownership & Files | Primary Verification Gate |
| --- | --- | --- |
| **T9: Channels Sidebar `INBOX` (`top` Retired) & Routes** | `admin/src/layouts/admin-shell/channels-menu/`, `admin/src/navigation/`, `admin/src/router.tsx` (`/channels/inbox/*` + `/mail/*`, `/threads`, `/unread-messages` redirects), `admin/src/pages/ChannelsInboxTriagePage.tsx` | `pnpm lint:navigation-surfaces`, `test:e2e:sidebar-menus` (desktop + 390px) |
| **T10: Apple-Mail 3-Pane Reader & Triage UI** | `admin/src/components/features/mailbox/`, `admin/src/components/features/connected-mail/`, `admin/src/pages/ConnectedMailPage.tsx`, `admin/src/facades/mail/` | `test:e2e:connected-mail` at 1280px & 390px, keyboard shortcuts & dark-mode toggle checks |
| **T11: Rich Composer, `RecipientBar`, Docs Picker & Bridges** | `admin/src/components/shared/email-composer/`, `ConnectedMailCompose.tsx`, `HelpRail` Mail context, Ticket/Channel/Finance/`.ics` UI bridges, 7-locale `admin/src/i18n/` updates | `test:email-composer`, `pnpm lint:translations`, `test:e2e:rich-email` |
| **T12: In-House Agent Tool Parity (`mailbox_*`, `gmail_*`, `m365_*`)** | `packages/runtime/src/builtin-mailbox-tools.ts`, `builtin-google-tools.ts`, `builtin-microsoft-tools.ts`, `worker/src/run/mail-tool-dispatch.ts`, Personal Assistant instructions | `worker` mail tool dispatch tests + real conversation verification (`HelpRail` + DM) |
| **T13: External MCP 15-Tool `Mail` Section & Consent UI** | `api/src/mcp/tools/mail.ts` (15 tools incl. `nessie_mail_send`, `_undo`, `_create_ticket`, `_send_to_finance`, `_calendar_rsvp`), `api/src/mcp/mail-runtime.ts`, `PairingDecision.tsx`, `PairedAgentDetail.tsx`, `scopes.ts` | `test:mcp-endpoint` + live Claude/Codex MCP session verification |
| **T14: External MCP 6-Tool `Channels · Inbox` Section** | `api/src/mcp/tools/channels-inbox.ts` (`nessie_channels_inbox_unread`, `_threads_list`, `_list`, `_messages_read`, `_mark_read`, `_message_send`), `api/src/mcp/tool-sections.ts` | `test:mcp-endpoint` + live Claude/Codex channel & thread triage verification |

### Wave 4 — 100% Native iOS, iPadOS, Android, Tauri Desktop, and Product Docs (6 Parallel Tranches)

| Tranche | Ownership & Files | Primary Verification Gate |
| --- | --- | --- |
| **T15: iOS/iPadOS `ChannelsHome` `INBOX`, `Threads` & Unread Triage** | `mobile/modules/nessie-chat/ios/ChannelsHome.swift`, `ChannelsHomeView.swift`, `ChatPath.swift`, `PhoneStack.swift`, `PadColumns.swift`, `NativeThreadsInboxView.swift`, `NativeUnreadTriageView.swift` | `pnpm --filter @nessie/mobile test:ios-chat`, Xcode simulator build + `device_open` verification |
| **T16: iOS/iPadOS Native Mail List, Reader, Quick Look, Compose & Bridges** | `mobile/modules/nessie-chat/ios/mail/` (`NativeMailInboxView.swift`, `NativeMailThreadView.swift`, `NativeMailComposeSheet.swift`, `SaveToDocumentsSheet.swift`, `NessieDocumentPickerSheet.swift`, `NativeBridgeSheets.swift`), `NativeChat.xcstrings` | `xcodebuild` Simulator UI & Quick Look verification on iPhone & iPad simulators via T3 Device panel |
| **T17: Android Native `INBOX`, `Threads`, Unread Triage, Adaptive Split & Compose** | `mobile/modules/nessie-chat/android-ui/mail/` (`AndroidMailWorkspace.tsx`, `AndroidMailThreadScreen.tsx`, `AndroidMailComposeSheet.tsx`, `AndroidSaveToDocsSheet.tsx`, `AndroidThreadsInboxScreen.tsx`, `AndroidUnreadTriageScreen.tsx`, `AndroidBridgeSheets.tsx`), `Screen.tsx`, `Menu.tsx` | `pnpm --filter @nessie/mobile test`, Android phone (`< 600dp`) + tablet (`>= 600dp`) emulator checks via T3 Device panel |
| **T18: Android Native Attachment Module (Kotlin SAF & FileProvider)** | `mobile/modules/nessie-chat/android/src/main/java/works/nessie/chat/NessieMailAttachmentModule.kt`, Android manifest FileProvider config | Gradle unit & instrumentation build + native file open/save verification on Android Emulator |
| **T19: Desktop (Tauri) Mail Menu & Shortcuts** | `desktop/src-tauri/src/app_menu.rs`, `desktop/src-tauri/src/native_i18n.rs`, `admin/src/lib/desktop-chrome.ts` | `cargo check` / `cargo test` in `desktop/src-tauri` + macOS window manual smoke |
| **T20: Product Docs, Solutions & Release Notes** | `web/src/` docs & localized pages, `admin/release-notes/`, final screenshot evidence set (<= 20 Before/After pairs) | `pnpm --filter @nessie/web build`, `pnpm lint`, `pnpm lint:translations`, Forgejo integration PR |

---

## 3. Acceptance Checklist Before Final Delivery

1. All 20 tranches cleanly integrated onto `main`-targeted integration branch; zero duplicate forks of `/mail` vs `/channels/inbox` and zero web-only email/inbox features missing from native iOS or Android.
2. Hands-on verification completed as a real user across:
   - Desktop browser (Kelpie) at `1280px` and `390px`: connecting Gmail + Microsoft 365 + IMAP, reading `All Inboxes` + folders + `Threads` + unread Project/Direct rows, Quick Look, `Save to Documents`, `Attach from Documents`, `Undo Send`, `Create Ticket`, `Send to Finance`, `.ics Calendar RSVP`, `HelpRail` Agent summary.
   - iOS Simulator (iPhone & iPad via T3 Device tools): native `Channels › INBOX` (incl. `Threads` & Project/Direct triage), swipe-to-read/archive, `QLPreviewController` attachment preview, interactive compose detent peek, native bridges.
   - Android Emulator (phone & tablet via T3 Device tools): native swipe + Snackbar Undo, adaptive split-pane for Mail + `Threads` + Project/Direct triage with floating glass dock clearance, hardware Back stack traversal, native SAF attachment viewer/saver.
   - External MCP client (Claude / Codex): discovering `Mail` & `Channels · Inbox` sections, searching across all 3 providers, saving attachments straight to Nessie Documents, organising read/flag/archive, creating rich drafts, sending + undoing inside 15s (`nessie_mail_send` / `nessie_mail_send_undo`), and triaging internal `Threads` / unread `Projects` / `Direct`.
