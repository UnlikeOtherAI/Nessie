# Build Tranches, Ownership Boundaries, and Verification Gates

Chapter of [Channels › Inbox](overview.md). Defines the 4-wave, 18-tranche parallel execution schedule once Stage 1 design and open rulings are approved.

---

## 1. Execution Rules

1. **Dedicated worktree per tranche:** Every tranche runs on its own branch under `.worktrees/` created from the integration branch. Two agents never share a worktree.
2. **Non-overlapping file ownership:** Shared schema & interface definitions land in Wave 1 before API, Web, Native, and MCP tranches fan out in Waves 2–4.
3. **Builderella & exact verification scope:** Every build/test verification submits through Builderella (`bella submit -C <worktree> --lan-only ...`, or locally when the controller is offline), runs only scoped gates, and proves UI/native journeys hands-on before marking ready.
4. **Full localization:** Every user-visible string ships in all **7** admin locales (`admin/src/i18n/locales/`) + `pnpm lint:translations`, and all **8** mobile locales (`mobile/modules/nessie-chat/ios/NativeChat.xcstrings` → `node interface/compile.mjs`).
5. **User documentation:** Same final integration ships updated `nessie.works/docs` guides (`web/src/`) covering `Channels › Inbox`, Documents attachments, and external MCP Mail access.

---

## 2. Wave & Tranche Plan

### Wave 1 — Foundation Contracts, Navigation Registry & Database/Protocol Core (3 Parallel Tranches)

| Tranche | Ownership & Files | Primary Verification Gate |
| --- | --- | --- |
| **T1: Schemas & Interface Catalogue** | `packages/schemas/src/connected-mail.ts`, `mail-surface-path.ts`, `interface/screens/channels.json`, new `interface/screens/mail-*.json`, generated `catalogue.generated.*` | `pnpm --filter @nessie/schemas test`, `node interface/compile.mjs`, `pnpm lint:navigation-surfaces` |
| **T2: IMAP/Gmail Core Extensions** | `packages/agent-mail/` (`mailbox-organise.ts`, flag/UID metadata in `mailbox-client.ts`, streaming pass-through), `packages/comms-google/` (rich HTML MIME `mime-build.ts`, `organise.ts`) | `pnpm --filter @nessie/agent-mail test`, `pnpm --filter @nessie/comms-google test` |
| **T3: Team-Admin Services & Universal Undo Hold** | `packages/team-admin/src/connected-mail.ts`, `connected-mail-attachments.ts`, `mailbox-send-actions.ts`, Prisma migration for `MailboxSendAction.sendAfter` + `worker/src/control/mailbox-send-sweep.ts` | `DATABASE_URL=… pnpm exec turbo run test:mail-product --filter=@nessie/team-admin` |

### Wave 2 — API Routes, Unified Inbox Aggregator, and Documents Bridge (4 Parallel Tranches)

| Tranche | Ownership & Files | Primary Verification Gate |
| --- | --- | --- |
| **T4: Channels Internal Unread Endpoint** | `api/src/routes/unread-direct-messages.ts` (`GET /api/channels/inbox/unread`), `api/src/services/unread-direct-messages.ts` | API unit & DB-backed inbox grouping tests (project boundary + 0-unread omission) |
| **T5: Unified `All Inboxes`, Folders & Organise Routes** | `api/src/routes/connected-mail.ts`, `api/src/services/mail-summary-cache.ts`, `api/src/routes/events-stream.ts` (`mail.account.updated`) | `DATABASE_URL=… pnpm exec turbo run test:mail-product --filter=@nessie/api` |
| **T6: Bidirectional Documents, Forwarding & ZIP** | `api/src/routes/connected-mail.ts` (`save-to-docs`, `attachments.zip`), `api/src/services/mail-send-files.ts`, `api/src/services/knowledge-attachment-save.ts` | Attachment streaming, 25 MiB bound, and `Only you` → shared Knowledge guard tests |
| **T7: Wave-2 Microsoft 365 Graph Mail** *(pending Ruling #3)* | `packages/comms-microsoft/src/mail.ts`, `packages/schemas/src/microsoft-capability-ids.ts`, `connected-mail.ts` `microsoft` branch | `pnpm --filter @nessie/comms-microsoft test`, mock Graph folder/read/send contract tests |

### Wave 3 — Desktop/Web `Channels › Inbox`, Internal Agents, and External MCP (5 Parallel Tranches)

| Tranche | Ownership & Files | Primary Verification Gate |
| --- | --- | --- |
| **T8: Channels Sidebar `INBOX` & Routes** | `admin/src/layouts/admin-shell/channels-menu/`, `admin/src/navigation/`, `admin/src/router.tsx` (`/channels/inbox/*` + `/mail/*` redirects), `admin/src/pages/ChannelsInboxTriagePage.tsx` | `pnpm lint:navigation-surfaces`, `test:e2e:sidebar-menus` (desktop + 390px) |
| **T9: Apple-Mail 3-Pane Reader & Triage UI** | `admin/src/components/features/mailbox/`, `admin/src/components/features/connected-mail/`, `admin/src/pages/ConnectedMailPage.tsx`, `admin/src/facades/mail/` | `test:e2e:connected-mail` at 1280px & 390px, keyboard shortcuts & dark-mode toggle checks |
| **T10: Rich Composer, `RecipientBar`, Docs Picker & Interconnections** | `admin/src/components/shared/email-composer/`, `ConnectedMailCompose.tsx`, `HelpRail` Mail context, Ticket/Channel/Finance bridges, 7-locale `admin/src/i18n/` updates | `test:email-composer`, `pnpm lint:translations`, `test:e2e:rich-email` |
| **T11: In-House Agent Tool Parity** | `packages/runtime/src/builtin-mailbox-tools.ts`, `builtin-google-tools.ts`, `worker/src/run/mail-tool-dispatch.ts`, Personal Assistant instructions | `worker` mail tool dispatch tests + real conversation verification (`HelpRail` + DM) |
| **T12: External MCP 10-Tool Mail Section & Consent UI** | `api/src/mcp/tools/mail.ts`, `api/src/mcp/mail-runtime.ts`, `PairingDecision.tsx`, `PairedAgentDetail.tsx`, `scopes.ts` (`mail_write`, optional `mail_send`) | `test:mcp-endpoint` + live Claude/Codex MCP session verification |

### Wave 4 — 100% Native iOS, iPadOS, Android, Tauri Desktop, and Product Docs (6 Parallel Tranches)

| Tranche | Ownership & Files | Primary Verification Gate |
| --- | --- | --- |
| **T13: iOS/iPadOS `ChannelsHome` `INBOX` & Navigation** | `mobile/modules/nessie-chat/ios/ChannelsHome.swift`, `ChannelsHomeView.swift`, `ChatPath.swift`, `PhoneStack.swift`, `PadColumns.swift` | `pnpm --filter @nessie/mobile test:ios-chat`, Xcode simulator build + `device_open` verification |
| **T14: iOS/iPadOS Native Mail List, Reader, Quick Look & Compose** | New SwiftUI files in `mobile/modules/nessie-chat/ios/mail/` (`NativeMailInboxView.swift`, `NativeMailThreadView.swift`, `NativeMailComposeSheet.swift`, `SaveToDocumentsSheet.swift`, `NessieDocumentPickerSheet.swift`), `NativeChat.xcstrings` | `xcodebuild` Simulator UI & Quick Look verification on iPhone & iPad simulators via T3 Device panel |
| **T15: Android Native `INBOX`, Adaptive Split Pane & Compose** | `mobile/modules/nessie-chat/android-ui/mail/` (`AndroidMailWorkspace.tsx`, `AndroidMailThreadScreen.tsx`, `AndroidMailComposeSheet.tsx`, `AndroidSaveToDocsSheet.tsx`), `Screen.tsx`, `Menu.tsx` | `pnpm --filter @nessie/mobile test`, Android phone (`< 600dp`) + tablet (`>= 600dp`) emulator checks via T3 Device panel |
| **T16: Android Native Attachment Module (Kotlin SAF & FileProvider)** | `mobile/modules/nessie-chat/android/src/main/java/works/nessie/chat/NessieMailAttachmentModule.kt`, Android manifest FileProvider config | Gradle unit & instrumentation build + native file open/save verification on Android Emulator |
| **T17: Desktop (Tauri) Mail Menu & Shortcuts** | `desktop/src-tauri/src/app_menu.rs`, `desktop/src-tauri/src/native_i18n.rs`, `admin/src/lib/desktop-chrome.ts` | `cargo check` / `cargo test` in `desktop/src-tauri` + macOS window manual smoke |
| **T18: Product Docs, Solutions & Release Notes** | `web/src/` docs & localized pages, `admin/release-notes/`, final screenshot evidence set (<= 20 Before/After pairs) | `pnpm --filter @nessie/web build`, `pnpm lint`, `pnpm lint:translations`, Forgejo integration PR |

---

## 3. Acceptance Checklist Before Final Delivery

1. All 18 tranches cleanly integrated onto `main`-targeted integration branch; zero duplicate forks of `/mail` vs `/channels/inbox`.
2. Hands-on verification completed as a real user across:
   - Desktop browser (Kelpie) at `1280px` and `390px`: connecting Gmail + IMAP, reading `All Inboxes` + folders + unread Project/Direct rows, Quick Look, `Save to Documents`, `Attach from Documents`, `Undo Send`, `Create Ticket`, `HelpRail` Agent summary.
   - iOS Simulator (iPhone & iPad via T3 Device tools): native `Channels › INBOX`, swipe-to-read/archive, `QLPreviewController` attachment preview, interactive compose detent peek.
   - Android Emulator (phone & tablet via T3 Device tools): native swipe + Snackbar Undo, adaptive split-pane on tablet with floating glass dock clearance, hardware Back stack traversal, native SAF attachment viewer/saver.
   - External MCP client (Claude / Codex): discovering `Mail` section, searching, saving attachment straight to Nessie Documents, organising read/flag/archive, and creating a rich draft returning `reviewUrl`.
