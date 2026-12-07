# Native Clients: Mac/Desktop, iOS/iPadOS, and Android

Chapter of [Channels › Inbox](overview.md). Aligns strictly with [the native shell contract](../../navigation/native-shell.md), [the native stack](../../navigation/native-stack.md), and [the interface catalogue](../../../interface/README.md).

---

## 1. Declarative Catalogue First (`interface/screens/` & `interface/compile.mjs`)

To keep desktop web, SwiftUI (iOS/iPadOS), and Android React Native / Kotlin aligned without duplicating business rules or localization keys:

1. **Extend `interface/screens/channels.json` (retire `top` completely):**
   ```json
   {
     "component": "SectionList",
     "slots": ["inbox", "starred", "projects", "channels", "dms"]
   }
   ```
   Running `node interface/compile.mjs` updates `admin/src/lib/interface/catalogue.generated.ts`, `mobile/modules/nessie-chat/ios/Catalogue.generated.swift`, and `mobile/modules/nessie-chat/catalogue.generated.ts`.
2. **Add shared email & inbox triage interface descriptors in `interface/screens/`:**
   - `mail-folder.json` — normalized folder/label entry (`id`, `role`, `title`, `unreadCount`, `accountId`, `source`).
   - `mail-thread-row.json` — scannable row fields (`senderName`, `senderEmail`, `subject`, `snippet`, `receivedAt`, `messageCount`, `unread`, `flagged`, `replied`, `forwarded`, `hasAttachments`, `accountLabel`, `accountScope`) + actions (`openThread`, `toggleRead`, `toggleFlag`, `archive`, `trash`, `move`).
   - `mail-message-card.json` — expanded message envelope, body mode, remote-content gate, `.ics` invite summary, bounce `deliveryReport`, and attachment list.
   - `mail-attachment-pill.json` — `filename`, `mimeType`, `sizeBytes`, actions (`quickLook`, `download`, `saveToDocs`).
   - `inbox-triage.json` — grouped internal `Threads`, unread `Projects`, `Direct`, and standalone `Shared` channel triage descriptors so desktop, iOS, and Android share one declarative contract.
3. **Translations (`NativeChat.xcstrings` → `strings.generated.ts`):** Add every mail, swipe, attachment, Save-to-Documents, and Undo label to `mobile/modules/nessie-chat/ios/NativeChat.xcstrings` in all **8** mobile locales (`cs`, `de`, `en`, `en-GB`, `en-US`, `es`, `fr`, `it`), compiled cleanly via `node interface/compile.mjs`.

---

## 2. iOS & iPadOS (`mobile/modules/nessie-chat/ios/`) — 100% Native SwiftUI & UIKit

Mail and Inbox run **natively inside `PhoneStackHost` (`PhoneStack.swift`) and `PadColumns` (`PadColumns.swift`)**, never falling back to the admin WebView once the user taps an inbox row.

### 2.1 `ChannelsHome.swift` & `ChannelsHomeView.swift`

- `ChannelsHomeData.read(_ api: ChatAPI)` adds two parallel reads:
  - `GET /api/mail/accounts` + `GET /api/mail/accounts/summary` across Gmail, Microsoft 365, and IMAP/SMTP (optional/graceful on offline)
  - `GET /api/channels/inbox/unread` (grouped unread `projects`, `direct`, `shared`, plus `threadsUnreadTotal`)
- `ChannelsHomeStore.refreshing` adds `"mail.account.updated"` and `"mail.send.settled"` to the SSE listener (`listen()`).
- `ChannelsHomeData.menu(collapsed:now:)` retires the legacy `top` slot completely and emits one unified **`INBOX`** section (`header("inbox", L("Inbox"), ...)`):
  - `All Inboxes` (when >= 2 readable accounts) → destination `.mail(accountID: nil, source: nil, folder: "INBOX")`
  - Reorderable account rows (`gmail`, `microsoft`, `mailbox`) with `lock` icon on `Only you` personal mailboxes and `▸` folder disclosure (`Inbox`, `Flagged`, `Drafts`, `Sent`, `Archive`, `Trash`, custom folders/labels)
  - `Threads` (`inbox:threads`, always visible inside `INBOX` with unread badge when > 0, clickable at `0` unread)
  - Dynamic unread `Project` rows (`inbox:project:<id>`) and `Direct` / `Shared` rows (shown **only** when unread > 0) with long-press `Mark all as read`.

### 2.2 Stack & Split Navigation (`PhoneStack.swift`, `PadColumns.swift`, `ChatPath.swift`)

- Extend `ChatPath` (`ChatPath.swift`) to recognize `/channels/inbox/mail/*`, `/channels/inbox/threads`, `/channels/inbox/unread`, `/channels/inbox/projects/:id`, `/channels/inbox/direct`, `/channels/inbox/shared`, and legacy `/mail/*` / `/threads` / `/unread-messages` deep links (notifications, universal links, chat doorways) as native `'mail'`, `'threads'`, or `'inboxTriage'` stack destinations.
- **iPhone (`PhoneStackHost`):**
  1. `ChannelsHomeView` (Root — unified `INBOX` including Email + `Threads` + unread `Projects`/`Direct`/`Shared`, followed by `Starred`, `Projects`, `Shared channels`, `Direct messages`)
  2. Pushes `NativeMailInboxView` (folder/inbox thread list with system `.searchable` & `All · Unread · Flagged · Files` bar), `NativeThreadsInboxView` (native followed threads stream), or `NativeUnreadTriageView` (split/list unread Project/Direct/Shared queue)
  3. Pushes `NativeMailThreadView` (full thread reader + bottom Apple-Mail toolbar + attachment Quick Look + native bridges) or native channel/thread conversation view
  - Top bar preserves iOS 26 Liquid Glass `palette.rail` backdrop (`PhoneStackScreens.swift`); pages use `.ignoresSafeArea(edges: .bottom)`.
- **iPad (`PadColumns.swift` `UISplitViewController`):**
  - **Column 1 (Leading):** `ChannelsHomeView` (`INBOX` mailbox/folder tree, `Threads`, and unread Projects/Direct).
  - **Column 2 (Supplementary / Content):** `NativeMailInboxView`, `NativeThreadsInboxView`, or `NativeUnreadTriageView` (`320–380pt`).
  - **Column 3 (Detail):** `NativeMailThreadView` or native conversation stream (never replacing Column 2 on row tap).
  - Only browser-mandated OAuth consent screens (`accounts.google.com` / `login.microsoftonline.com`) open a secure web auth session; 100% of reading, triaging, composing, saving, and bridging runs in native SwiftUI/UIKit.

### 2.3 Native iPhone / iPad Screens

- **`NativeMailInboxView.swift`:**
  - Native SwiftUI `List` with `.searchable(text:placement:.navigationBarDrawer)` and filter chips (`All`, `Unread`, `Flagged`, `Files`).
  - `.refreshable` pull-to-refresh triggering live IMAP/Gmail sync + `UIImpactFeedbackGenerator(.light)` haptic.
  - **Apple-Mail Swipes:**
    - `.swipeActions(edge: .leading, allowsFullSwipe: true)`: **Unread / Read** (blue, light haptic).
    - `.swipeActions(edge: .trailing, allowsFullSwipe: true)`: **Trash / Archive** (destructive/indigo), **Flag** (amber), **Move…** (opens native folder sheet).
  - **Multi-select Edit mode (`EditButton`):** Checkboxes on leading edge + bottom bar (`Mark`, `Move`, `Archive / Trash`).
  - Bottom-right **New Email** capsule matching Apple Mail & Channels floating button (`NativeCreationMenu`).
- **`NativeMailThreadView.swift`:**
  - Collapsible message cards (earlier read cards collapsed; unread/latest expanded).
  - Message bodies render inside an auto-sized non-scrolling `WKWebView` using `WKContentRuleListStore` to **block all remote HTTP(S) image/font/frame loads** until the user taps **Load remote images** (`blockedRemoteContent`). Plain-text emails render in native SwiftUI `Text` with interactive data detectors (dates, tracking numbers, links, addresses).
  - **Quick Look (`QLPreviewController`):** Tapping any attachment downloads authenticated bytes over `ChatAPI` into a temporary file-provider cache (purged on dismiss/sign-out) and presents iOS's full-screen `QLPreviewController` with native pinch/zoom, markup/share, and AirDrop.
  - **Native `SaveToDocumentsSheet.swift`:** Calls `POST .../attachments/:index/save-to-docs` directly after choosing a Nessie Documents space/folder (showing `Only you` warning when crossing from a personal mailbox to a shared team space).
  - **Bottom Toolbar:** `Archive / Trash` | `Move / Folder` | `Flag` | `Reply / Reply All / Forward` | `More` (`Create Ticket`, `Share in Channel`, `Ask Agent`, `Send to Finance`, `.ics Calendar RSVP`).
  - **Native Bridges (`NativeBridgeSheets.swift`):** First-class native sheets for creating a Project Task/Ticket from an email, posting a doorway/excerpt to a Channel, querying `HelpRail` Agent with mailbox scope, sending an invoice attachment to Finance intake, and RSVPing to `.ics` Calendar invites with live conflict checks.
- **`NativeThreadsInboxView.swift` & `NativeUnreadTriageView.swift`:**
  - Native SwiftUI/UIKit lists and push-to-thread conversation views giving `Threads`, unread `Projects`, `Direct`, and `Shared` triage the exact same speed, unread badges, and `Mark all read` controls as Web.
- **`NativeMailComposeSheet.swift`:**
  - Uses `.presentationDetents([.medium, .large])` and `.presentationBackgroundInteraction(.enabled(upThrough: .medium))` so the writer can drag the draft down to read the email behind it while composing.
  - Tokenized contact chip field querying `/api/users`, CRM contacts, and Google/Microsoft Contacts.
  - Rich formatted body editor + live signature preview + `ChatDictationBridge` voice dictation mic across Gmail, Microsoft 365, and IMAP/SMTP.
  - **Attach Sheet:** `Choose Photo` (`PhotosPicker`), `Choose File` (`UIDocumentPickerViewController`), and **`Attach from Nessie Documents`** (`NessieDocumentPickerSheet.swift`, offering *Attach file copy* or *Insert live Document link*).
  - **15-second Undo Send toast** overlaid neatly above the toolbar with countdown and instant `Undo` callback across all 3 providers.

---

## 3. Android & Android Tablets (`mobile/modules/nessie-chat/android-ui/` + Kotlin) — 100% Native

Android follows [the native shell contract](../../navigation/native-shell.md) §10 and Android Material 3 adaptive mail conventions with **zero WebView fallback for inbox, folder, thread, attachment, or compose flows**:

### 3.1 Channels `INBOX` Menu (`Menu.tsx`)

- `AndroidMenuColumn` already renders `MenuColumn` snapshots with Material ripple, `Unread` accent badges, `longPress` context menus (`Mark all as read`, `Mailbox settings`), and `ReorderControl` drag handles.
- **Tapping any `INBOX` row (`All Inboxes`, mailbox, folder, `Threads`, unread Project, `Direct`, or `Shared`)** dispatches a native `'mail'`, `'threads'`, or `'inboxTriage'` destination into `AndroidChatScreen` (`Screen.tsx`) with zero WebView fallback.

### 3.2 Adaptive Layout (`< 600dp` Phone vs `>= 600dp` Tablet / Foldable)

Implemented in `mobile/modules/nessie-chat/android-ui/mail/AndroidMailWorkspace.tsx`, `AndroidThreadsInboxScreen.tsx`, and `AndroidUnreadTriageScreen.tsx`:

- **Phones (`widthDp < 600`):**
  - Pushes `AndroidMailListScreen`, `AndroidMailThreadScreen`, `AndroidThreadsInboxScreen`, or `AndroidUnreadTriageScreen` onto `react-native-screens` `ScreenStack` (`Screen.tsx`) with native Android slide transitions and **full Hardware Back support** (`BackHandler` pops open search → multi-select mode → bridge sheet → thread detail → list → Channels root; never kills the app from a detail screen).
  - Thumb-reachable bottom bar in `AndroidMailThreadScreen`: `Reply` · `Reply All` · `Forward` · `More` (`Create Ticket`, `Share in Channel`, `Ask Agent`, `Send to Finance`, `.ics Calendar RSVP`), plus floating `New email` FAB positioned cleanly above `palette.clearance`.
- **Android Tablets & Foldables (`widthDp >= 600`):**
  - Side-by-side **List (`340dp`) + Detail (`flex: 1`)** dual-pane inside the `ScreenStack` leaf (both for Mail and for `Threads` / unread `Projects` / `Direct` triage), obeying `--nessie-native-bottom-overlay` / `androidDockGeometry(landscape)` (`70dp` portrait dock / `50dp` landscape dock, hiding automatically to `0` when the soft keyboard opens so there is never an empty gap above the keyboard).

### 3.3 Android Native Interactions & File Handling (`NessieMailAttachmentModule.kt`)

- **Directional Swipes + Material Snackbar Undo:** `AndroidMailRow.tsx` implements native gesture handler swipe right (`Mark Read/Unread` with haptic `selection` tick) and swipe left (`Archive` or `Trash` with haptic `light` tick and bottom Snackbar `Undo` above the dock).
- **Long-Press Multi-Select Mode:** Long-pressing any row selects it and swaps the top bar to a Material 3 contextual selection bar (`Select all`, `Mark Read`, `Flag`, `Move`, `Archive/Trash`).
- **Native Attachments & DocumentProvider (`mobile/modules/nessie-chat/android/src/main/java/works/nessie/chat/NessieMailAttachmentModule.kt`):**
  - **Open / Preview:** Downloads authenticated bytes to app-private `cacheDir/mail-attachments/` and launches `Intent.ACTION_VIEW` via a scoped `FileProvider` URI so PDFs, images, spreadsheets, and docs open natively in Android's system viewer (and cleans up staging bytes on expiry/sign-out).
  - **Download / Save to Device:** Uses Storage Access Framework `Intent.ACTION_CREATE_DOCUMENT` (via existing `nessie:file-export` rules — no broad storage permissions needed).
  - **Save to Nessie Documents:** Opens native `AndroidSaveToDocsSheet.tsx` calling the server-side `save-to-docs` endpoint directly.
  - **Attach on Compose:** Offers `Attach File` (`Intent.ACTION_OPEN_DOCUMENT`), `Take Photo / Gallery`, and `Attach from Nessie Documents` (`AndroidDocumentPickerSheet.tsx`), plus native `nessie-dictation` mic inside `AndroidMailComposeSheet.tsx`.

---

## 4. macOS & Windows Desktop (`desktop/src-tauri/` + `admin/`)

Nessie's shipped cross-platform desktop app is `desktop/` (Tauri; `macos/Nessie/` is a legacy voice-companion target):

- **Window & Palette Integration:** Existing `publishDesktopChrome` (`desktop_set_chrome`) keeps the dark `#0b172a` rail/sidebar and crisp white reader surface synchronized with `NSAppearance` (no white flashes on reload).
- **Native Menu Accelerators (`desktop/src-tauri/src/app_menu.rs`):** Adds a `Mail` submenu (shown when Channels/Inbox is active) exposing `New Email (Cmd/Ctrl+N)`, `Reply (Cmd/Ctrl+R)`, `Reply All (Cmd/Ctrl+Shift+R)`, `Archive`, and `Sync All Mailboxes`, dispatching straight to the mounted workspace command handler.
- **Desktop Drag-and-Drop & OS Attachment Opening:** Dragging files out of the reader attachment shelf or into `EmailComposer` uses native file handles; clicking `mailto:` links inside the OS can optionally target Nessie (`nessie://compose?to=...` registered as an opt-in handler).

---

## 5. 100% Web ↔ iOS/iPadOS ↔ Android Parity Matrix

Per Ondrej's Ruling #3 (*zero web-only capabilities*), every feature ships across all three native surfaces simultaneously:

| Capability | Web & Desktop (`admin/` + `desktop/`) | iOS & iPadOS (`SwiftUI` / `UIKit`) | Android (`android-ui` + Kotlin) |
| --- | --- | --- | --- |
| **`Channels › INBOX` tree (`top` retired)** | `SidebarMenu` (`All Inboxes`, Gmail/M365/IMAP + folders, `Threads`, unread `Projects`/`Direct`/`Shared`) | `ChannelsHomeView` (`INBOX` section + `▸` folder disclosure + long-press mark read) | `AndroidMenuColumn` (`Menu.tsx` + Material ripple + long-press mark read) |
| **`All Inboxes` + per-folder/label triage** | 3-pane `MailboxWorkspace` + `TabBar` (`All/Unread/Flagged/Files`) + tokenized search | `NativeMailInboxView` (iPhone stack / iPad 3-col split + `.searchable` + leading/trailing swipes) | `AndroidMailWorkspace` (`< 600dp` stack / `>= 600dp` split + swipe undo Snackbar + Hardware Back) |
| **`Threads` & unread `Project`/`Direct`/`Shared` triage** | `/channels/inbox/threads`, `/projects/:id`, `/direct`, `/shared` split triage | `NativeThreadsInboxView` & `NativeUnreadTriageView` | `AndroidThreadsInboxScreen` & `AndroidUnreadTriageScreen` |
| **Message detail, remote-image shield, `.ics`, bounces** | `ConnectedMailConversationView` + `EmailHtmlFrame` + `.ics` RSVP + bounce card | `NativeMailThreadView` + `WKContentRuleListStore` + native `.ics`/bounce cards | `AndroidMailThreadScreen` + privacy-fenced reader + native `.ics`/bounce cards |
| **Attachments (`Quick Look`, ZIP, `Save to Docs`)** | `AttachmentViewer` + streaming `.zip` + `AttachmentSaveToDocs` | `QLPreviewController` + ZIP export via `nessie:file-export` + `SaveToDocumentsSheet` | `FileProvider` `ACTION_VIEW` + Kotlin SAF `ACTION_CREATE_DOCUMENT` + `AndroidSaveToDocsSheet` |
| **Rich compose + Dictation + `Attach from Docs` + 15s Undo** | `EmailComposer` + `RecipientBar` + `Knowledge` picker + Undo toast | `NativeMailComposeSheet` (detent peek) + `ChatDictationBridge` + `NessieDocumentPickerSheet` + Undo | `AndroidMailComposeSheet` + `nessie-dictation` + `AndroidDocumentPickerSheet` + Undo |
| **Nessie Bridges (`Ticket`, `Channel`, `Agent`, `Finance`, `CRM`)** | Inline toolbar + `HelpRail` Agent tab | `NativeBridgeSheets` + native `HelpRail` sheet | `AndroidBridgeSheets` + native Agent drawer |
| **All 3 Providers (`Gmail`, `Microsoft 365`, `IMAP/SMTP`)** | Unified in Wave 1 | Unified in Wave 1 | Unified in Wave 1 |
