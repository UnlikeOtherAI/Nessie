# Channels › Inbox & Native Email Client

Status: Stage 1 — deep email client study, product & UX design, native client architecture, protocol contracts, MCP design, and visual mockups on branch `t3/channels-email-inbox`. Nothing here is deployed yet.

## Table of Contents

- [Email Client Study](../../research/2026-12-07-email-client-study.md): reference analysis of Apple Mail (macOS/iOS/iPadOS), Mimestream, Superhuman, Fastmail, HEY/Spark, and Material 3 Android, plus the 12 Design Laws driving this specification.
- [UX and Visual Design](ux-and-visual-design.md): the `Channels › INBOX` sidebar tree, Apple-Mail-inspired 3-pane desktop workspace, message detail, bidirectional Documents & attachments, rich compose, and system interconnections.
- [Native Clients (Mac/Desktop, iOS/iPadOS, Android)](native-clients.md): zero-web SwiftUI (`PhoneStackHost` & `PadColumns`), Material 3 adaptive Android (`< 600dp` stack & `>= 600dp` dual-pane), `interface/screens` declarative catalogue updates, and Tauri desktop menu integration.
- [System Architecture and Protocols](system-and-protocols.md): API routes, unified `All Inboxes` aggregator, IMAP/Gmail/Microsoft 365 folder & mutation contracts, 25 MiB streaming attachments, rich Gmail MIME, universal 15-second Undo Send, and database schema additions.
- [Agents and External MCP](agents-and-mcp.md): in-house agent parity (`mailbox_*`, `gmail_*`, `m365_*`) with two-key grants and disclosure sinks, `HelpRail` mail context, and the upgraded 10-tool `Mail` MCP section for Claude, Claude Code, Codex, and ChatGPT.
- [Build Tranches and Verification](build-tranches.md): 4-wave, 18-tranche parallel implementation plan with non-overlapping worktree ownership, focused Builderella/Turbo gates, i18n checks, and native simulator/emulator checks.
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

This design promotes **Inbox** to a dedicated **subsection at the top of Channels** — never a separate top-level rail tab — uniting **all email inboxes a person has access to** with **unread Nessie internal messages grouped by Project and Direct**, wrapped in a 100% native Apple-Mail-grade interface across macOS/Desktop, iOS/iPadOS, and Android, interconnected with Documents, Projects/Tickets, Channels, Agents, Calendar, Finance, and CRM, and controllable by both in-house agents and external Claude/Codex MCP clients.

---

## Rule Zero Compliance

1. **One home and explicit doorways.**
   - **Home:** `Channels › INBOX` at the top of the `Channels` sidebar (`section: 'channels'`), routing under `/channels/inbox/*`.
   - **Doorways:** `Channels` sidebar (`INBOX` group), chat doorways (`MailSurfaceDoorway`, `mailbox_compose`, `gmail_draft`), `Your settings › Connected accounts` (`Open mail`), `Admin › Email addresses` (`Open mail`), and `Clients` (`Connected mailboxes` doorway).
   - **No second mail client:** Existing `/mail`, `/mail/:source/:accountId`, `/mail/:source/:accountId/threads/:threadId`, and `/mail/:source/:accountId/compose` routes redirect or resolve cleanly into `/channels/inbox/mail/*` so bookmarks, audit links, and existing `reviewUrlForMailPresentation` payloads never fork or break.
2. **Selected-team and `Only you` data boundary.**
   - **Personal mailboxes (`Only you`)** show a lock indicator, belong strictly to `ownerUserId = actor.userId`, and never leak unread counts, search hits, attachments, or drafts into shared team lists, shared `All Inboxes`, or another teammate's view.
   - **Shared team mailboxes** (`teamId = selectedTeamId`) respect live UOA selected-team membership (`isLiveCommsTeamMember`).
   - **Clients-enrolled customer queues stay in `Clients › Inbox` (`/comms/inbox`).** Customer-support channels use durable responder claims, SLAs, and intake rules (`docs/standards/connected-mailboxes.md`). Settings clearly mark enrolled accounts as customer queues (`Open in Clients › Inbox`) rather than letting personal inbox triage bypass customer workflow state.
3. **Every element drives a decision.**
   - Incoming Nessie communication rows under `INBOX` (**Projects** per-project rows, **Direct**, and standalone **Shared** channels) render **only when unread count > 0**. Zero-count project clutter is never displayed.
4. **Reuse every shared primitive.**
   - Evolves `SidebarMenu`, `TabBar`, `RecipientBar`, `EmailComposer`, `EmailHtmlFrame`, `AttachmentViewer`, `AttachmentSaveToDocs`, `IdentityTile`, `ScreenHeader`, `PhoneStackHost`, `PadColumns`, and `@nessie/screen-bar` in place.

---

## Key Architectural Decisions & Open Rulings

Three product rulings require Ondrej's sign-off before Wave 1 build tranches begin:

| # | Decision | Recommended Option (Built in Spec) | Alternative |
| --- | --- | --- | --- |
| **1** | **External MCP outbound capability (`Claude` / `Codex` / `ChatGPT`)** | **Ship `mail_read` + `mail_write` (triage + synced draft returning a 1-click Nessie `reviewUrl`) by default**, plus an optional third unticked **`mail_send`** permission in `Your settings › Security › Nessie MCP` with mandatory 15-second Undo Send hold and content-free audit trail. | Draft-only over external MCP (no `mail_send` scope); person always clicks Send inside Nessie. |
| **2** | **Top-of-Channels `Unread messages` link** | **Fold into `Channels › INBOX`:** replace the flat `Unread messages` row in `top` with structured `Projects` + `Direct` + `Shared` rows under `INBOX` (redirecting `/unread-messages` → `/channels/inbox/unread`), keeping `Threads` directly beneath `INBOX`. | Keep both the old flat `Unread messages` row and the new `INBOX` unread rows side by side. |
| **3** | **Microsoft 365 Graph Mail rollout order** | **Wave 1: Gmail + IMAP/SMTP** across web, iOS, Android, and MCP; **Wave 2: Microsoft 365 Graph Mail** (`Mail.ReadWrite`, `Mail.Send`) extending the existing `@nessie/comms-microsoft` OAuth connector. | Hold Wave 1 release until Microsoft 365 Graph Mail is complete alongside Gmail and IMAP. |
