# Native Clients: Mac/Desktop, iOS/iPadOS, and Android

Chapter of [Channels › Inbox](overview.md). Aligns strictly with [the native shell contract](../../navigation/native-shell.md), [the native stack](../../navigation/native-stack.md), and [the interface catalogue](../../../interface/README.md).

---

## 1. Declarative Catalogue First (`interface/screens/` & `interface/compile.mjs`)

To keep desktop web, SwiftUI (iOS/iPadOS), and Android React Native / Kotlin aligned without duplicating business rules or localization keys:

1. **Extend `interface/screens/channels.json`:**
   ```json
   {
     "component": "SectionList",
     "slots": ["inbox", "top", "starred", "projects", "channels", "dms"]
   }
   ```
   Running `node interface/compile.mjs` updates `admin/src/lib/interface/catalogue.generated.ts`, `mobile/modules/nessie-chat/ios/Catalogue.generated.swift`, and `mobile/modules/nessie-chat/catalogue.generated.ts`.
2. **Add shared email interface descriptors in `interface/screens/`:**
   - `mail-folder.json` — normalized folder/label entry (`id`, `role`, `title`, `unreadCount`, `accountId`, `source`).
   - `mail-thread-row.json` — scannable row fields (`senderName`, `senderEmail`, `subject`, `snippet`, `receivedAt`, `messageCount`, `unread`, `flagged`, `replied`, `forwarded`, `hasAttachments`, `accountLabel`, `accountScope`) + actions (`openThread`, `toggleRead`, `toggleFlag`, `archive`, `trash`, `move`).
   - `mail-message-card.json` — expanded message envelope, body mode, remote-content gate, `.ics` invite summary, bounce `deliveryReport`, and attachment list.
   - `mail-attachment-pill.json` — `filename`, `mimeType`, `sizeBytes`, actions (`quickLook`, `download`, `saveToDocs`).
3. **Translations (`NativeChat.xcstrings` → `strings.generated.ts`):** Add every mail, swipe, attachment, Save-to-Documents, and Undo label to `mobile/modules/nessie-chat/ios/NativeChat.xcstrings` in all **8** mobile locales (`cs`, `de`, `en`, `en-GB`, `en-US`, `es`, `fr`, `it`), compiled cleanly via `node interface/compile.mjs`.

---

## 2. iOS & iPadOS (`mobile/modules/nessie-chat/ios/`) — 100% Native SwiftUI & UIKit

Mail and Inbox run **natively inside `PhoneStackHost` (`PhoneStack.swift`) and `PadColumns` (`PadColumns.swift`)**, never falling back to the admin WebView once the user taps an inbox row.

### 2.1 `ChannelsHome.swift` & `ChannelsHomeView.swift`

- `ChannelsHomeData.read(_ api: ChatAPI)` adds two parallel reads:
  - `GET /api/mail/accounts` + `GET /api/mail/accounts/summary` (optional/graceful on offline)
  - `GET /api/channels/inbox/unread` (grouped unread `projects`, `direct`, `shared`)
- `ChannelsHomeStore.refreshing` adds `"mail.account.updated"` and `"mail.send.settled"` to the SSE listener (`listen()`).
- `ChannelsHomeData.menu(collapsed:now:)` emits the `INBOX` section (`header("inbox", L("Inbox"), ...)`) ahead of `Threads`:
  - `All Inboxes` (when >= 2 readable accounts) → destination `.mail(accountID: nil, source: nil, folder: "INBOX")`
  - Reorderable account rows with `lock` icon on `Only you` personal mailboxes and `▸` folder disclosure (`Inbox`, `Flagged`, `Drafts`, `Sent`, `Archive`, `Trash`)
  - Dynamic unread `Project` rows and `Direct` / `Shared` rows (shown **only** when unread > 0) with long-press `Mark all as read`.

### 2.2 Stack & Split Navigation (`PhoneStack.swift`, `PadColumns.swift`, `ChatPath.swift`)

- Extend `ChatPath` (`ChatPath.swift`) to recognize `/channels/inbox/mail/*`, `/channels/inbox/projects/:id`, `/channels/inbox/direct`, `/channels/inbox/shared`, and legacy `/mail/*` deep links (notifications, universal links, chat doorways) as native `'mail'` / `'inboxTriage'` stack destinations.
- **iPhone (`PhoneStackHost`):**
  1. `ChannelsHomeView` (Root — `INBOX`, `Threads`, `Starred`, `Projects`, `Shared channels`, `Direct messages`)
  2. Pushes `NativeMailInboxView` (folder/inbox thread list with system `.searchable` & `All · Unread · Flagged · Files` bar)
  3. Pushes `NativeMailThreadView` (full thread reader + bottom Apple-Mail toolbar + attachment Quick Look)
  - Top bar preserves iOS 26 Liquid Glass `palette.rail` backdrop (`PhoneStackScreens.swift`); pages use `.ignoresSafeArea(edges: .bottom)`.
- **iPad (`PadColumns.swift` `UISplitViewController`):**
  - **Column 1 (Leading):** `ChannelsHomeView` (`INBOX` mailbox/folder tree & unread Projects/Direct).
  - **Column 2 (Supplementary / Content):** `NativeMailInboxView` (selectable thread list, `320–380pt`).
  - **Column 3 (Detail):** `NativeMailThreadView` (live paper conversation reader, never replacing Column 2 on row tap).
  - When a phone/iPad screen needs a web-owned settings page (e.g. Google OAuth consent or `Mailbox settings`), it pushes the existing web presenter cleanly on the same `UINavigationController`.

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
  - **Bottom Toolbar:** `Archive / Trash` | `Move / Folder` | `Flag` | `Reply / Reply All / Forward` | `More` (`Create Ticket`, `Share in Channel`, `Ask Agent`, `Save to Finance`).
- **`NativeMailComposeSheet.swift`:**
  - Uses `.presentationDetents([.medium, .large])` and `.presentationBackgroundInteraction(.enabled(upThrough: .medium))` so the writer can drag the draft down to read the email behind it while composing.
  - Tokenized contact chip field querying `/api/users`, CRM contacts, and Google Contacts.
  - Formatted body editor + live signature preview + `ChatDictationBridge` voice dictation mic.
  - **Attach Sheet:** `Choose Photo` (`PhotosPicker`), `Choose File` (`UIDocumentPickerViewController`), and **`Attach from Nessie Documents`** (`NessieDocumentPickerSheet.swift`, offering *Attach file copy* or *Insert live Document link*).
  - **15-second Undo Send toast** overlaid neatly above the toolbar with countdown and instant `Undo` callback.

---

## 3. Android & Android Tablets (`mobile/modules/nessie-chat/android-ui/` + Kotlin) — 100% Native

Android follows [the native shell contract](../../navigation/native-shell.md) §10 and Android Material 3 adaptive mail conventions with **zero WebView fallback for inbox, folder, thread, attachment, or compose flows**:

### 3.1 Channels `INBOX` Menu (`Menu.tsx`)

- `AndroidMenuColumn` already renders `MenuColumn` snapshots with Material ripple, `Unread` accent badges, `longPress` context menus (`Mark all as read`, `Mailbox settings`), and `ReorderControl` drag handles.
- Tapping any `INBOX` row (`All Inboxes`, mailbox, folder, unread Project, or `Direct`) dispatches a native `'mail'` or `'inboxTriage'` destination into `AndroidChatScreen` (`Screen.tsx`).

### 3.2 Adaptive Layout (`< 600dp` Phone vs `>= 600dp` Tablet / Foldable)

Implemented in `mobile/modules/nessie-chat/android-ui/mail/AndroidMailWorkspace.tsx`:

- **Phones (`widthDp < 600`):**
  - Pushes `AndroidMailListScreen` and `AndroidMailThreadScreen` onto `react-native-screens` `ScreenStack` (`Screen.tsx`) with native Android slide transitions and **full Hardware Back support** (`BackHandler` pops open search → multi-select mode → thread detail → list → Channels root; never kills the app from a detail screen).
  - Thumb-reachable bottom bar in `AndroidMailThreadScreen`: `Reply` · `Reply All` · `Forward` · `More`, plus floating `New email` FAB positioned cleanly above `palette.clearance`.
- **Android Tablets & Foldables (`widthDp >= 600`):**
  - Side-by-side **List (`340dp`) + Detail (`flex: 1`)** dual-pane inside the `ScreenStack` leaf, obeying `--nessie-native-bottom-overlay` / `androidDockGeometry(landscape)` (`70dp` portrait dock / `50dp` landscape dock, hiding automatically to `0` when the soft keyboard opens so there is never an empty gap above the keyboard).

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
