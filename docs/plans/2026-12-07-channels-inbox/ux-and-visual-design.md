# UX and Visual Design: `Channels › Inbox` & Apple-Mail-Inspired Client

Chapter of [Channels › Inbox](overview.md), grounded in [the email client study](../../research/2026-12-07-email-client-study.md) and [`docs/standards/design-system.md`](../../standards/design-system.md).

---

## 1. Where Inbox Lives in `Channels`

`Inbox` is a collapsible **`INBOX`** group at the top of the `Channels` sidebar (`admin/src/layouts/admin-shell/channels-menu/` and `interface/screens/channels.json`), **not** a top-level rail item. The rail remains unchanged (`Channels`, `Projects`, `Knowledge`, `Clients`, `Finance`, `Computers`, `Admin`).

```text
interface/screens/channels.json slots:
  ["inbox", "starred", "projects", "channels", "dms"]
```

### 1.1 `INBOX` Sidebar Structure

The `top` slot is retired completely across Web, Desktop, iOS/iPadOS, and Android. The `INBOX` group starts expanded (`startsExpanded: true`, persisted via `useChannelsMenuExpansion`), carries an `+` quick menu (`New email`, `Connect mailbox`), and collapses its combined unread badge into the group header via `SidebarMenuCollapse`:

```text
INBOX                                                  [+]
  ✉  All Inboxes                                        17
  ▸  G  ondrej@unlikeotherai.com                🔒       9   ⋯
     ├─ Inbox                                            9
     ├─ Flagged                                          3
     ├─ Drafts                                           1
     ├─ Sent
     ├─ Archive
     └─ Trash
  ▸  M  ops@unlikeotherai.com                            3   ⋯
  ▸  @  hello@nessie.works                               5   ⋯
  ── NESSIE ACTIVITY ─────────────────────────────────────
  🧵  Threads                                            2
  ▾  🚀  Nessie 2.0                                      4
     ├─ #ios-native                                      3
     └─ #design                                          1
  ▾  💬  Direct                                          3
     ├─ 🤖 Personal Assistant                            1
     └─ 👤 Jakub                                         2
  ────────────────────────────────────────────────────────
  ★ STARRED
  PROJECTS
  SHARED CHANNELS
  DIRECT MESSAGES
```

### 1.2 Exact Visibility & Interaction Rules for Sidebar Rows

| Group | Row | Shown when | Tap action | Chevron / Context action |
| --- | --- | --- | --- | --- |
| **Email** | `All Inboxes` | `readableMailboxes.length >= 2` | Opens `/channels/inbox/mail` (merged chronological `All Inboxes`) | Context: `Refresh all` |
| **Email** | Mailbox row (`gmail` / `microsoft` / `mailbox`) | Connected & visible to viewer (owner for personal; team member for shared) | Opens `/channels/inbox/mail/:source/:accountId` (defaults to `Inbox` folder) | `▸` expands folders/labels (`Inbox`, `Flagged`, `Drafts`, `Sent`, `Archive`, `Trash`, custom folders); `⋯` opens `Mailbox settings`, `Sync now`; drag-reorderable via `SidebarMenu`'s `reorder` prop; personal shows `🔒` (`Only you`); `needs_reauthorization` shows warning icon opening Settings fix |
| **Email** | `Connect email` | `accounts.length === 0` | Opens `Channels › Inbox` first-time `SetupDoorway` / `ConnectMailboxDialog` | — |
| **Nessie Activity** | `Threads` (`inbox:threads`) | Always shown inside `INBOX` (badged when `unread > 0`, still clickable at `0` so followed discussions stay reachable) | Opens `/channels/inbox/threads` (replaces legacy `/threads`, which redirects cleanly) | Context: `Mark all threads as read` |
| **Nessie Unread** | Project row (`inbox:project:<id>`) | **Only when unread count in that project > 0** | Opens `/channels/inbox/projects/:projectId` (split unread triage view for that project) | `▸` expands unread channels/threads under that project (tapping a child jumps directly to `/channels/:channelId?messageId=<firstUnread>`); context: `Mark project as read` |
| **Nessie Unread** | `Direct` (`inbox:direct`) | **Only when unread DM count > 0** | Opens `/channels/inbox/direct` (all unread DMs in one triage list) | `▸` expands unread people DMs, group DMs, Personal Assistant, and agent DMs; context: `Mark direct messages as read` |
| **Nessie Unread** | `Shared` (`inbox:shared`) | **Only when unread standalone shared-channel count > 0** | Opens `/channels/inbox/shared` | `▸` expands unread standalone shared channels; context: `Mark shared as read` |

**Clients-enrolled channels vs Inbox mail:** If a team mailbox is enrolled as a `Clients` customer queue (which uses responder claims and SLAs), it does **not** bypass Clients into `Channels › INBOX` as an arbitrary folder tree; clicking **Open in Clients** in settings routes to `/comms/inbox?endpoint=<id>`. Unenrolled personal and team-shared mailboxes open natively inside `Channels › Inbox`.

---

## 2. Desktop / Mac 3-Pane Email Workspace

The workspace reuses and upgrades `MailboxWorkspace` (`admin/src/components/features/mailbox/MailboxWorkspace.tsx`) inside the `Channels` shell:

1. **Pane 1 — Channels Sidebar (`ResizableSidebar`):** `INBOX` tree (Mailboxes + folders + unread Projects & Direct) plus normal Channels tree below.
2. **Pane 2 — Message List (`280–520px`, default `340px` via `ColumnEdgeResizer`):** Fixed-height self-scrolling list (`role="listbox"` with roving `tabIndex` and `J`/`K`/`ArrowUp`/`ArrowDown` navigation).
3. **Pane 3 — Conversation Reader (`minmax(0, 1fr)`):** High-contrast `--panel` work surface (`--sb` dark/navy menus beside light reading paper under default `nessie` theme).

### 2.1 `ScreenHeader` & Filter Strip (Design-System Compliant)

Per `skills/ui-design/SKILL.md` §4, `ScreenHeader` holds **strictly four things**: Back (on single-column mobile), mailbox/inbox icon, title (`All Inboxes`, mailbox label, or folder name), and header actions (`New email` primary, `Refresh` secondary, `AI apps / MCP` in overflow or secondary, plus right-edge `Help/Chat`).

Directly **below** the header rule, inside the list pane header (`MailboxListHeader`):
- **Search field** supporting instant text search plus tokenized query chips (`from:`, `to:`, `has:file`, `is:unread`, `since:YYYY-MM-DD`) and live `Esc` / clear reset.
- **`TabBar` filter strip (`useTabParam`):** `All` · `Unread` · `Flagged` · `Files` (replacing the old 2-option `All / Unread` toggle).
- **Selection bar (when checkboxes / multi-select active):** Shows `N selected` + `Mark Read` / `Flag` / `Archive` / `Move…` / `Trash` + `Clear`.

### 2.2 Thread Row Anatomy (Apple-Mail Grammar)

Every row in `MailboxThreadList` follows a strict alignment grid so eyes scan down the column without jitter:

- **16px Leading Status Gutter:**
  - Unread: solid `8px` `--accent` dot.
  - Flagged: subtle amber flag indicator (`--warning`).
  - Replied / Forwarded: quiet `↩` / `↪` glyph.
- **Optional 28px Sender `IdentityTile`:** Initials or verified sender image (respecting zero third-party pixel leakage — derived locally or from existing Nessie contacts/Google Contacts, never unsolicited remote gravatar requests).
- **Line 1:** Sender display name (`font-semibold` when unread, `font-medium` when read) + thread message count pill `(4)` + right-aligned tabular date (`10:42`, `Yesterday`, `Tue`, `14 Nov`).
- **Line 2:** Subject (`13px`, truncated 1 line) + trailing attachment paperclip `📎` + (when in `All Inboxes`) compact mailbox badge (`Personal` / `hello@`) so multi-account context is never ambiguous.
- **Line 3:** Clean 1–2 line plain-text snippet (`--tx3`) stripped of quote markers (`>`) and raw MIME boilerplate.
- **Hover Quick Actions (desktop pointer only):** Subtly reveals `Archive`, `Trash`, `Read/Unread`, and `Flag` icons on the trailing edge without shifting text layout.

### 2.3 Message Detail & Reader Pane

When one thread is selected (or multiple threads are selected, showing Apple Mail's clean `"4 Conversations Selected"` batch summary with batch `Mark Read`, `Flag`, `Archive`, `Move`, `Trash`):

- **Top Action Bar:** `Reply`, `Reply All`, `Forward` | `Archive`, `Trash`, `Flag` | `Mark Unread`, `Move to…` | `More` (`Save to Project / Ticket`, `Share to Channel`, `Ask Agent`, `View Raw Headers / Print`).
- **Thread Subject Header:** Large `20px` crisp title (`--tx`) + active folder/label chips (removable `+ Label` on Gmail) + `Only you` badge when inside a personal mailbox.
- **Collapsible Conversation Cards:**
  - Earlier read messages render as compact single-row cards (`Sender · snippet · timestamp`, click anywhere to expand).
  - Unread messages and the latest message render expanded on the crisp `--panel` canvas.
  - **Expandable Envelope Details:** `From: Name <exact@address.tld>`, `To`, `Cc`, `Date`, `Signed/TLS status`. If a sender's display name resembles a teammate while the domain is external, show a quiet amber **External sender** tag with the full email address so impersonation is immediately obvious.
  - **Remote Content Shield (`blockedRemoteContent`):** Blocks external tracking pixels/images by default behind a single banner: *"Remote images were blocked to protect your privacy — [Load images]"*.
  - **Quote Collapsing (`•••`):** Hides quoted previous replies inside a message behind an inline `•••` pill (`Show quoted text`).
  - **Dark-Mode Email Contrast Rescue:** When viewing a theme with dark `--panel` (e.g. Midnight), each HTML email card shows a small Sun/Moon contrast toggle so poorly authored dark-text HTML remains legible without altering the user's app theme.
  - **Structured Domain Banners:**
    - **Delivery Failure (RFC 3464):** Uses `deliveryReport` (`finalRecipient`, `status`, `diagnostic`) in a clean `--danger-soft` alert card with `Edit & Resend` action.
    - **Calendar Invitation (`.ics`):** Renders event title, time, location, organizer, conflict check against Nessie Calendar, and inline `Accept · Maybe · Decline` buttons.
- **Attachment Shelf & Bidirectional Documents Flow:**
  - Rendered prominently right below the message body (not buried at the bottom of 200 lines of legal footer) using `EmailMessageAttachments`.
  - Each pill shows file icon, stem-preserving `FilenameLabel`, exact size, and direct actions:
    - **Click / `Space`:** Opens full-size `AttachmentViewer` (PDF, images, text, audio/video) without downloading to disk.
    - **Download:** Authenticated streaming fetch (or native OS export via `nessie:file-export`).
    - **Save to Documents:** Opens `KnowledgeFolderPicker` (space + folder in the selected team; warns before saving from an `Only you` mailbox into a shared team space) and copies server-side directly into Nessie Documents (`AttachmentSaveToDocs` pattern — zero client re-upload!).
  - **Multiple attachments (> 1):** Header action `Download All (.zip)` and `Save All to Documents…`.

---

## 3. Rich Compose & Attach from Nessie Documents

Composing (`New email`, `Reply`, `Reply All`, `Forward`) uses the single shared `EmailComposer` (`admin/src/components/shared/email-composer/EmailComposer.tsx`):

- **Inline Reply vs Detached Sheet:** Clicking `Reply` / `Reply All` / `Forward` expands an inline composer anchored at the active message (keeping full scroll context of what you are answering) with an optional `Pop out` button to move into the modal compose sheet. `New email` opens a spacious sheet (`Dialog`) that remembers unsent local drafts per account/thread via `useDraft`.
- **Fields & `From` Lock:**
  - `From`: Dropdown listing only send-authorized accounts (`canSend: true`). Replies lock `From` to the receiving mailbox by default.
  - `To` / `Cc` / `Bcc` (collapsible `Cc/Bcc` toggle): Upgraded tokenized email chip bar integrating `RecipientBar` UX — live autocomplete across **Org/Team Members**, **Google Contacts** (`CONTACTS_SEARCH`), **Clients CRM contacts**, and **recent correspondents**, with instant invalid-address highlight (`EmailRecipientSchema`).
- **Rich Markdown + Media Toolbar Across Every Provider:**
  - Previously Gmail compose forced `format: 'plain'`. Upgrading `@nessie/comms-google/src/gmail/mime-build.ts` enables `format: 'rich'` (Markdown editor, inline pictures, bold/lists/links, and `ComposerSignature` HTML) on **Gmail, IMAP/SMTP, and Microsoft 365** alike.
  - Built-in **Dictation** mic button (`NativeDictationControls`) right in the compose bar.
- **Unified Attachment Bar (`This computer` + `Nessie Documents`):**
  - Drag-and-drop, clipboard paste, computer file picker (`ComposerAttachButton`), AND **Attach from Nessie Documents** (`Knowledge` file/page browser).
  - Picking a Nessie Document offers two clear modes:
    1. **Attach as File** (default when sending to external people): server reads the Document's stored attachment or exports a Markdown/Table document cleanly as PDF/CSV/Markdown MIME attachment up to the 25 MiB send cap.
    2. **Insert Live Document Card:** inserts `[title](/documents/<spaceId>/<pageId>)` using `email-media` (`useEmailMediaCheck`), disclosing public link sharing clearly before send.
  - **Forwarding Existing Attachments:** Automatically carries original email attachments forward (`forwardedAttachments` token) server-side without downloading and re-uploading on the client; individual pills can be removed with one `×` tap.
- **15-Second Universal Undo Send:** Gmail drafts, Microsoft 365 Graph drafts, and IMAP/SMTP `MailboxSendAction` all support a 15-second held dispatch toast (`Sending in 12s… [Undo]`). Clicking **Undo** cancels dispatch cleanly and restores the editable draft in place.

---

## 4. Incoming Nessie Communication (`Threads`, `Projects`, `Direct`, `Shared`)

When a user opens `Threads` or an unread **Project** row (`Nessie 2.0`), **`Direct`**, or **`Shared`** row inside `Channels › INBOX`:
- **Unified Threads Surface (`/channels/inbox/threads`):** Preserves the full thread-following workflow from `/threads` cleanly inside the `INBOX` surface so followed discussions stay one tap away without cluttering a separate `top` slot.
- **Split Inbox Triage View (`/channels/inbox/projects/:projectId`, `/channels/inbox/direct`, `/channels/inbox/shared`):** Left pane lists every unread conversation/thread in that Project (or all unread DMs in `Direct`) sorted newest-first with sender avatar, channel/DM name, unread message count, and preview snippet.
- **Right Pane:** Renders the live `ChannelMessageFeed` positioned straight at the **first unread message divider** with the shared `ChannelComposer` ready at the bottom.
- **One-Tap Completion:** Reading marks messages read (or explicit `Mark all read` advances cleanly to the next unread project/DM in the triage queue).

---

## 5. Deep Interconnections with the Rest of Nessie

| From an open email | What happens | Privacy / Team Guard |
| --- | --- | --- |
| **Create Ticket** | Opens `TaskCreateDialog` prefilled with Subject → Title, clean summary + link (`reviewUrlForMailPresentation`), and selected attachments copied to task files. | If source mailbox is `Only you`, shows explicit consent warning before copying private email text/files into a team project board. |
| **Share in Channel** | Opens channel/DM picker and posts a clean quoted card or disclosure-checked `MailSurfaceDoorway` (`mail_present`). | Personal mail only shares the content-free doorway unless the owner explicitly confirms quoting an excerpt. |
| **Ask Agent (`HelpRail`)** | Opens right `HelpRail` Agent tab bound to `{ source, accountId, folder, threadId }` with quick chips: *Summarize thread*, *Draft reply*, *Extract action items*, *Save attachments to Docs*. | Only agents granted on **that exact mailbox** (`Agents with access`) appear in the selector; replies from personal mail keep owner-only disclosure scope. |
| **Send to Finance** | One click on an attachment (`PDF` invoice/receipt) opens `Finance` document intake (`finance-document-mail` / payable proposal flow). | Requires Finance access in selected team; confirms personal-to-team boundary if from `Only you`. |
| **Open in Clients CRM** | Shows matching sender contact record (`CommsContact`) or offers *Add to CRM* / *Log communication* when CRM is enabled. | Respects Clients permissions; personal mail never auto-populates shared CRM without human action. |
| **Calendar RSVP (`.ics`)** | Checks Nessie team/personal calendar availability right inside the invite card and sends `Accept / Tentative / Decline` through connected Calendar/Mail. | Uses viewer's active calendar grant. |

---

## 6. Keyboard Shortcuts (Desktop & Mac / iPad External Keyboard)

| Shortcut | Action | Shortcut | Action |
| --- | --- | --- | --- |
| `J` / `↓` | Next thread | `R` / `Cmd+R` | Reply |
| `K` / `↑` | Previous thread | `A` / `Cmd+Shift+R` | Reply All |
| `E` | Archive (advance next) | `F` | Forward |
| `S` / `L` | Toggle Flag / Star | `C` / `Cmd+N` | Compose New Email |
| `U` | Toggle Read / Unread | `Cmd+Enter` | Send Email (starts 15s Undo window) |
| `#` / `Backspace` | Move to Trash (advance next) | `/` or `Cmd+F` | Focus Inbox Search |
| `V` | Move to Folder… | `Space` | Quick Look selected attachment |
| `Cmd+K` | Command / Triage Palette | `Esc` | Clear selection / collapse sheet |
