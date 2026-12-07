# Channels › Inbox & Native Email Client

Status: Stage 1 (**Rulings Locked 7 Dec 2026**) — deep email client study, product & UX design, native client architecture, protocol contracts, full-access MCP design, and visual mockups on branch `t3/channels-email-inbox`. Nothing here is deployed yet.

## Table of Contents

- [Email Client Study](../../research/2026-12-07-email-client-study.md): reference analysis of Apple Mail (macOS/iOS/iPadOS), Mimestream, Superhuman, Fastmail, HEY/Spark, and Material 3 Android, plus the 12 Design Laws driving this specification.
- [UX and Visual Design](ux-and-visual-design.md): the `Channels › INBOX` sidebar tree, Apple-Mail-inspired 3-pane desktop workspace, message detail, bidirectional Documents & attachments, rich compose, and system interconnections.
- [Native Clients (Mac/Desktop, iOS/iPadOS, Android)](native-clients.md): zero-web SwiftUI (`PhoneStackHost` & `PadColumns`), Material 3 adaptive Android (`< 600dp` stack & `>= 600dp` dual-pane), `interface/screens` declarative catalogue updates, and Tauri desktop menu integration.
- [System Architecture and Protocols](system-and-protocols.md): API routes, unified `All Inboxes` aggregator, IMAP/Gmail/Microsoft 365 folder & mutation contracts, 25 MiB streaming attachments, rich Gmail MIME, universal 15-second Undo Send, and database schema additions.
- [Agents and External MCP](agents-and-mcp.md): in-house agent parity (`mailbox_*`, `gmail_*`, `m365_*`) with two-key grants and disclosure sinks, `HelpRail` mail context, and full personal-access MCP parity (`Mail` 15-tool section + `Channels · Inbox` 6-tool section) for Claude, Claude Code, Codex, and ChatGPT.
- [Build Tranches and Verification](build-tranches.md): 4-wave, 20-tranche parallel implementation plan with non-overlapping worktree ownership, focused Builderella/Turbo gates, i18n checks, and native simulator/emulator checks across Gmail, Microsoft 365, and IMAP/SMTP.
- **Visual Mockups (`mockups/`)**:
  - [a-desktop-mail-inbox.html](mockups/a-desktop-mail-inbox.html) — Mac/Desktop 3-pane `Channels › Inbox` & Apple-Mail-inspired thread reader
  - [b-compose-and-documents.html](mockups/b-compose-and-documents.html) — Rich compose & `Attach from Nessie Documents` picker
  - [c-native-mobile-ios-android.html](mockups/c-native-mobile-ios-android.html) — Native iOS 26 SwiftUI & Android Material 3 side-by-side screens
  - [d-incoming-nessie-triage.html](mockups/d-incoming-nessie-triage.html) — Incoming Project & Direct unread triage workspace

---

## Executive Summary

Nessie already connects personal and team Gmail and SMTP/IMAP mailboxes (`ConnectedMailPage` at `/mail`, `packages/team-admin/src/connected-mail.ts`, and `api/src/routes/connected-mail.ts`), renders live sanitized email conversations (`ConnectedMailConversationView`, `EmailHtmlFrame`), edits and sends emails (`ConnectedMailCompose`, `EmailComposer`), and exposes read-only mail search over external MCP (`api/src/mcp/tools/mail.ts`). Today, however, that client is fragmented and incomplete:

- It lives under **Clients › Mailboxes** (`/mail`), away from where people actually work in **Channels**.
- It opens one account at a time with no `All Inboxes`, no folder/label sidebar tree, no flagging/archiving/moving/trash triage, no multi-select batch actions, no Android/iOS native email UI (falling back to the WebView), no Gmail rich HTML formatting, and no **Save to Documents** or **Attach from Documents** file flow.
- Incoming Nessie unread messages sit in a flat `/unread-messages` list instead of surfacing cleanly by **Projects** and **Direct** right beside email inside **Channels**.

This design promotes **Inbox** to a dedicated **subsection at the top of Channels** — never a separate top-level rail tab — retiring the legacy `top` sidebar slot and uniting **all email inboxes a person has access to (Gmail, Microsoft 365, IMAP/SMTP)** with **Nessie internal communication (`Threads`, plus unread messages grouped by `Projects`, `Direct`, and standalone `Shared` channels)** inside one unified `INBOX`, wrapped in a **100% Web-to-Native parity** Apple-Mail-grade interface across macOS/Desktop, iOS/iPadOS, and Android, interconnected with Documents, Projects/Tickets, Channels, Agents, Calendar, Finance, and CRM, and controllable via full personal-access MCP from both in-house agents and external Claude/Codex clients.

---

## Rule Zero Compliance

1. **One home and explicit doorways.**
   - **Home:** `Channels › INBOX` at the top of the `Channels` sidebar (`section: 'channels'`), routing under `/channels/inbox/*`, absorbing both all connected email inboxes and incoming Nessie activity (`Threads`, unread `Projects`, `Direct`, and standalone `Shared` channels) while retiring the legacy `top` sidebar slot.
   - **Doorways:** `Channels` sidebar (`INBOX` group), chat doorways (`MailSurfaceDoorway`, `mailbox_compose`, `gmail_draft`, `m365_draft`), `Your settings › Connected accounts` (`Open mail`), `Admin › Email addresses` (`Open mail`), and `Clients` (`Connected mailboxes` doorway).
   - **No second mail client & clean redirects:** Existing `/mail`, `/mail/:source/:accountId`, `/mail/:source/:accountId/threads/:threadId`, `/mail/:source/:accountId/compose`, `/threads`, and `/unread-messages` routes resolve cleanly into `/channels/inbox/mail/*`, `/channels/inbox/threads`, and `/channels/inbox/unread` so bookmarks, audit links, and existing `reviewUrlForMailPresentation` payloads never fork or break.
2. **Selected-team and `Only you` data boundary.**
   - **Personal mailboxes (`Only you`)** show a lock indicator, belong strictly to `ownerUserId = actor.userId`, and never leak unread counts, search hits, attachments, or drafts into shared team lists, shared `All Inboxes`, or another teammate's view.
   - **Shared team mailboxes** (`teamId = selectedTeamId`) respect live UOA selected-team membership (`isLiveCommsTeamMember`).
   - **Clients-enrolled customer queues stay in `Clients › Inbox` (`/comms/inbox`).** Customer-support channels use durable responder claims, SLAs, and intake rules (`docs/standards/connected-mailboxes.md`). Settings clearly mark enrolled accounts as customer queues (`Open in Clients › Inbox`) rather than letting personal inbox triage bypass customer workflow state.
3. **Every element drives a decision.**
   - `Threads` sits permanently inside `INBOX` (badged when unread > 0, clickable even at 0 unread so followed discussions remain reachable); incoming Nessie triage rows under `INBOX` (**Projects** per-project rows, **Direct**, and standalone **Shared** channels) render **only when unread count > 0**. Zero-count project clutter is never displayed.
4. **Reuse every shared primitive.**
   - Evolves `SidebarMenu`, `TabBar`, `RecipientBar`, `EmailComposer`, `EmailHtmlFrame`, `AttachmentViewer`, `AttachmentSaveToDocs`, `IdentityTile`, `ScreenHeader`, `PhoneStackHost`, `PadColumns`, and `@nessie/screen-bar` in place.

---

## Locked Product Rulings (7 December 2026)

All three open architectural questions were resolved by Ondrej on 7 December 2026 and are locked into every chapter and mockup below:

| # | Decision | Locked Contract |
| --- | --- | --- |
| **1** | **Full Personal-Access MCP Parity** | **Whatever a person personally has access to in `Channels › Inbox`, they can inspect and act on via Nessie MCP** (from both internal Nessie agents and external Claude, Claude Code, Codex, and ChatGPT). `Your settings › Security › Nessie MCP` exposes `mail_read`, `mail_write`, `mail_send` (15s Undo Send hold + `nessie_mail_send_undo`), `channels_read`, and `channels_write` across every personal/team mailbox and internal `Threads` / `Projects` / `Direct` / `Shared` view the user is entitled to access — bounded strictly by `Only you` vs team membership and explicit credential selection. Only irreducible browser actions (OAuth consent screens, raw IMAP passwords, and anonymous public links) return a direct human URL. |
| **2** | **Retire `top` Slot (`Unread messages` + `Threads` Inside `INBOX`)** | **Retire the legacy `top` sidebar slot completely** (`interface/screens/channels.json` → `["inbox", "starred", "projects", "channels", "dms"]`). Both **`Threads`** (always visible inside `INBOX` under `── NESSIE ACTIVITY ──`, badged when unread > 0) and **dynamic unread rows** (`Projects`, `Direct`, standalone `Shared` when unread > 0) live directly inside `Channels › INBOX`. Legacy `/threads` → `/channels/inbox/threads`, `/unread-messages` → `/channels/inbox/unread`, and `/mail/*` → `/channels/inbox/mail/*` resolve via clean redirects. |
| **3** | **100% Web-to-Native Parity & Unified Provider Wave** | **Everything shipped on Web ships 100% natively on iOS/iPadOS (`SwiftUI`/`UIKit`) and Android (`android-ui`/Kotlin)** — zero web-only email/inbox features and zero WebView fallbacks, including native `Threads`, Project/Direct/Shared unread triage, Ticket/Finance/Calendar `.ics` bridges, Undo Send, and Documents attach/save. **Microsoft 365 Graph Mail** (`@nessie/comms-microsoft`, `mail.read`/`mail.write`/`mail.send`, `m365_*`) promotes into **Wave 1** alongside Gmail and IMAP/SMTP across every platform and MCP. |
