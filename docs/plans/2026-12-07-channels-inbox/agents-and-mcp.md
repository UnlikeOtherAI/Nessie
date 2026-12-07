# In-House Agents and External MCP Parity (Claude, Codex, ChatGPT)

Chapter of [Channels › Inbox](overview.md). Defines complete email **and** internal `Channels › Inbox` parity for both internal Nessie agents (`Personal Assistant` and custom agents) and external paired MCP clients, honoring Ondrej's Ruling #1: **if a person personally has access to something in `Channels › Inbox`, they can perform it through MCP too**.

---

## 1. Personal-Access Parity & Trust Boundaries (Non-Negotiable)

1. **Full personal-access parity rule:** Every capability reachable by the signed-in user in Web/Native `Channels › Inbox` — across Gmail, Microsoft 365, IMAP/SMTP, `Threads`, and internal `Projects`/`Direct`/`Shared` unreads — is exposed over external Nessie MCP whenever that credential holds the matching granted scopes (`mail_read`, `mail_write`, `mail_send`, `channels_read`, `channels_write`) and mailbox selections.
2. **Two-key per-mailbox grant (In-house agents):** Tool policy (`Agent.toolPolicy`) alone never reaches a mailbox. An agent requires **both** the tool capability (`requiresExplicitGrant: true`) **and** an explicit row in `MailboxAgentAccess` (`Agents with access` on the mailbox settings page, where the owner's `Personal Assistant` starts enabled on personal accounts).
3. **Per-credential explicit selection (External MCP):** In `Your settings › Security › Nessie MCP` (`PairingDecision.tsx` / `PairedAgentDetail.tsx`), scopes `mail_read`, `mail_write`, `mail_send`, `channels_read`, and `channels_write` govern external access cleanly; each paired credential explicitly selects its authorized personal/team mailboxes (initially unticked on fresh connections so nothing auto-enrolls behind the user's back).
4. **Irreducible human/browser boundaries:** Only steps that inherently require the user's own browser session — Google/Microsoft OAuth consent clicks, raw IMAP password entry, and anonymous public share link creation — return a direct signed-in `reviewUrl` / settings URL instead of executing via MCP.
5. **Immutable binding & ownership revision:** Grants bind to `(credentialId, teamId, providerAccountId / connectionId, ownershipRevision)`, never to mutable email strings. Transferring, sharing, disconnecting, or changing passwords invalidates stale grants and cursors.
6. **Owner-only disclosure sink (`Only you`):** Whenever an internal agent reads a personal mailbox during a run, the disclosure sink marks the run private (`user` scope). If the user asks inside a shared team channel or supervised conversation, private mail content is withheld and replaced by a private `MailSurfaceDoorway` pointer (`reviewUrlForMailPresentation`).
7. **Untrusted correspondence labeling & non-mutating reads:** Tool outputs wrap correspondence as quoted untrusted third-party data (never elevating tool authority), and search/thread reads always use `BODY.PEEK` / read-only calls (`\Seen` never flips unintentionally).

---

## 2. In-House Nessie Agents (`packages/runtime/` & `worker/src/run/`)

### 2.1 Tool Parity Matrix Across Providers & `Channels › Inbox`

All three provider tool families ship in **Wave 1** (`mailbox_*` for SMTP/IMAP, `gmail_*` for Google, `m365_*` for Microsoft 365) alongside internal Channels triage tools (`channels_inbox_*`) so an agent granted multiple accounts never experiences an ambiguous send path ([connected-mailboxes.md](../../standards/connected-mailboxes.md)):

| Capability | `mailbox_*` (`builtin-mailbox-tools.ts`) | `gmail_*` (`builtin-google-tools.ts`) | `m365_*` (`builtin-microsoft-tools.ts`) | Notes & Guards |
| --- | --- | --- | --- | --- |
| **List granted accounts** | `mailbox_accounts_list` *(new)* | `gmail_accounts_list` *(new)* | `m365_accounts_list` *(Wave 1)* | Returns only accounts granted to this agent + viewer (`id`, `address`, `label`, `scope`, `canSend`). |
| **List folders / labels** | `mailbox_folders_list` *(new)* | `gmail_labels_list` *(exists)* | `m365_folders_list` *(Wave 1)* | Normalized roles + unread counts (`INBOX`, `Sent`, `Archive`, `Trash`, custom). |
| **Search threads/mail** | `mailbox_search` *(upgrade)* | `gmail_search` *(exists)* | `m365_search` *(Wave 1)* | Add `flaggedOnly`, `hasAttachment`, and `accountId` filter; bounded recent scan disclosure. |
| **Read message / thread** | `mailbox_read` *(upgrade)* | `gmail_thread_read`, `gmail_message_read` *(exists)* | `m365_thread_read` *(Wave 1)* | Include attachment `index`, `partId`, `sizeBytes`, `contentType`, `.ics` summary, and `deliveryReport`. |
| **Read attachment text** | `mailbox_attachment_read` *(new)* | `gmail_attachment_read` *(exists)* | `m365_attachment_read` *(Wave 1)* | Uses chunked `BODY.PEEK` / Graph / Gmail read to extract bounded text or PDF text without storing bytes. |
| **Save attachment to Files / Docs** | `mailbox_attachment_save` *(new)* | `gmail_attachment_save` *(exists)* | `m365_attachment_save` *(Wave 1)* | Streams up to 25 MiB directly into `FileService` (`attachmentId`) and optionally saves straight into a permitted Nessie Documents space/folder (`saveToDocs: { spaceId, parentPageId? }`), respecting `Only you` disclosure checks! |
| **Organise (Read/Flag/Archive/Move/Trash)** | `mailbox_organise` *(upgrade `mailbox_mark_read`)* | `gmail_organise` *(exists)* | `m365_organise` *(Wave 1)* | Supports `markRead`, `flagged`, `archive`, `trash`, `moveToFolder` fenced by `uidValidity` on IMAP. |
| **Compose draft card (`AgentCard`)** | `mailbox_compose` *(upgrade)* | `mailbox_compose` + `gmail_draft_create/update` *(upgrade)* | `m365_compose` *(Wave 1)* | Add `documentIds`, `forwardedAttachments`, and rich Markdown across Gmail, Microsoft 365 & IMAP. Human clicks `Send` or `Edit` (`/channels/inbox/mail/...`). |
| **Send (approval-gated)** | `mailbox_send` *(upgrade, `requiresApproval: true`)* | `gmail_draft_send` *(exists, `requiresApproval: true`)* | `m365_send` *(Wave 1, `requiresApproval: true`)* | Accepts `documentIds` & `forwardedAttachments`; always requires consumed human approval unless triggered via the person's explicit `mail_send` MCP grant. |
| **Bridges & `INBOX` activity** | `mail_create_ticket`, `mail_send_to_finance`, `mail_calendar_rsvp`, `channels_inbox_unread`, `channels_threads_list`, `channels_mark_read` | (unified) | (unified) | Connects open mail threads to Projects, Finance, Calendar RSVPs, and `Channels › INBOX` activity triage inside the selected team. |

### 2.2 `HelpRail` Mail Specialist Integration (`Channels › Inbox`)

Every open email thread in `Channels › Inbox` publishes its current `{ source, accountId, folder, threadId }` scope to the right-side `HelpRail` assistant slot (`skills/ui-design/SKILL.md` §4):
- Clicking **Ask Agent** opens the right rail directly onto the permitted specialist (`Personal Assistant` for personal mail, or any shared agent granted on that team mailbox).
- Quick starter pills inside the rail: **Summarize thread**, **Draft a reply**, **Extract action items / create ticket**, **Save attachments to Docs**.
- Agent replies use the real conversation surface (`mailbox_compose` cards appear right inside the rail so the user can hit **Send** or **Edit in Compose** with zero context switching).

---

## 3. External MCP (`api/src/mcp/tools/mail.ts`) — Claude, Claude Code, Codex, ChatGPT

### 3.1 Preserving the 6-Tool Discovery Envelope

Per [`docs/plans/2026-11-22-clients-agent-parity.md`](../2026-11-22-clients-agent-parity.md), `tools/list` continues returning only the 6 lightweight catalog/runner tools (`nessie_team_list`, `nessie_tool_section_list`, `nessie_tool_section_get`, `nessie_tool_run_read`, `nessie_tool_run_write`, `nessie_tool_run_delete`) so external agent context windows stay small. Every tool below registers in two catalog sections in `api/src/mcp/tool-sections.ts` (`Mail` and the new `Channels · Inbox` section) and also supports direct `tools/call` invocation.

### 3.2 Full 15-Tool External MCP `Mail` Section (`api/src/mcp/tools/mail.ts`)

All cursors and thread/message/attachment references use HMAC-encrypted, 15-minute expiring tokens bound to `(credentialId, userId, teamId, grantId, ownershipRevision, folder)` (`api/src/mcp/mail-results.ts`):

| MCP Tool Name | Runner Effect | Required Scopes | Parameters & Behavior |
| --- | --- | --- | --- |
| `nessie_mail_accounts_list` | `read` | `mail_read` | Lists granted mailboxes (`gmail`, `microsoft`, `mailbox`) in the selected team (`mailboxId`, `address`, `label`, `provider`, `audience`, `canCompose`, `canSend`, `status`). |
| `nessie_mail_folders_list` | `read` | `mail_read` | Returns normalized folder/label list (`folderId`, `name`, `role`, `unreadCount`) for one granted `mailboxId`. |
| `nessie_mail_search` | `read` | `mail_read` | Searches up to 5 granted mailboxes in parallel or `All Inboxes` (`folder`, `query`, `from`, `to`, `subject`, `since`, `unreadOnly`, `flaggedOnly`, `hasAttachments`, `cursor`, `pageSize <= 10`). |
| `nessie_mail_thread_get` | `read` | `mail_read` | Reads bounded correspondence (`PEEK`-only; excludes Gmail drafts/spam/trash for external readers), returning attributed messages, attachment metadata (`attachmentRef`, `filename`, `contentType`, `sizeBytes`), `.ics` / `deliveryReport` facts, and canonical `/channels/inbox/...` `reviewUrl`. |
| `nessie_mail_attachment_read` | `read` | `mail_read` | Extracts bounded UTF-8 text or PDF text (page-bounded, capped at `72 KB` serialized output) from one `attachmentRef`. Never mutates provider flags or writes storage. |
| `nessie_mail_attachment_save_to_docs` | `write` | `mail_read` + `documents_write` | **Server-side stream:** Copies an email attachment directly into a writable Nessie Documents `spaceId` / `parentPageId` without routing megabytes of base64 through the LLM! Enforces `Only you` disclosure confirmation before writing personal mail into a shared space. |
| `nessie_mail_file_upload` | `write` | `mail_write` | Uploads or stages an outbound file (`attachmentId`) or registers a Nessie Document attachment under the 25 MiB cap for attachment on a draft. |
| `nessie_mail_organise` | `write` | `mail_write` | Organises up to 25 threads on one granted mailbox: `markRead`, `markUnread`, `flag`, `unflag`, `archive`, `moveToFolder`, `addLabelIds`, `removeLabelIds`, `trash` (recoverable trash only — permanent expunge excluded). Fenced on `uidValidity` / `ownershipRevision`. |
| `nessie_mail_draft_create` & `nessie_mail_draft_update` | `write` | `mail_write` | Creates/updates a persistent rich Markdown draft (`to`, `cc`, `bcc`, `subject`, `body`, `replyToThreadRef`, `replyAll`, `forwardFromThreadRef`, `forwardedAttachments`, `documentIds`, `attachmentIds`) returning `{ draftId, reviewUrl }` pointing to `/channels/inbox/mail/.../compose?draftId=...`. |
| `nessie_mail_draft_list` & `nessie_mail_draft_get` | `read` | `mail_read` | Lists or inspects pending drafts prepared by the user or paired MCP program. |
| `nessie_mail_draft_discard` | `delete` | `mail_write` | Deletes a pending un-sent draft cleanly. |
| `nessie_mail_send` | `write` | `mail_send` | **Locked Ruling #1:** Sends either a prepared `draftId` (`expectedFingerprint`) or direct compose payload through the universal **15-second Undo Send hold** across Gmail, Microsoft 365, and IMAP/SMTP (`status: 'held'`, `sendAfter`, `undoUrl`, `actionId`). Content-free audit log (`mail.mcp.send_held`). |
| `nessie_mail_send_undo` | `write` | `mail_send` | Cancels a held send (`actionId`) inside the 15-second Undo Send window before dispatch leaves Nessie, restoring the editable draft cleanly. |
| `nessie_mail_create_ticket` | `write` | `mail_read` + project task write | Creates a Nessie Project task/ticket prefilled from an email thread (subject, clean summary, `reviewUrl`, optional attachments; blocks silent `Only you` → shared copy unless explicitly confirmed). |
| `nessie_mail_send_to_finance` | `write` | `mail_read` + finance write | Submits an email invoice/receipt attachment directly into Nessie Finance payable intake (gated by selected-team Finance permission + personal privacy confirmation). |
| `nessie_mail_calendar_rsvp` | `write` | `mail_read` | Sends `accept`, `tentative`, or `decline` for a parsed `.ics` calendar invitation inside an email thread with conflict preview. |

### 3.3 New `Channels · Inbox` MCP Section (`api/src/mcp/tools/channels-inbox.ts`)

Expose every internal `Channels › INBOX` activity view that the signed-in user sees in Nessie:

| MCP Tool Name | Runner Effect | Required Scopes | Parameters & Behavior |
| --- | --- | --- | --- |
| `nessie_channels_inbox_unread` | `read` | `channels_read` | Returns the grouped `Channels › INBOX` summary (`projects[]` with unread counts > 0, `direct[]`, `shared[]`, `threadsUnreadTotal`) matching the UI tree verbatim. |
| `nessie_channels_threads_list` | `read` | `channels_read` | Lists followed discussion threads (`Threads` inside `INBOX`) with unread badge state and latest reply preview. |
| `nessie_channels_list` | `read` | `channels_read` | Lists entitled projects, channels, and DMs in `selectedTeamId` (`starred`, `projects`, `shared`, `dms`). |
| `nessie_channels_messages_read` | `read` | `channels_read` | Reads bounded messages/thread replies from one entitled channel, thread, or DM (cursor-paginated, non-mutating). |
| `nessie_channels_mark_read` | `write` | `channels_write` | Marks an entitled channel, project unread bucket, direct conversation, or thread read (`lastReadMessageId`). |
| `nessie_channels_message_send` | `write` | `channels_write` | Sends a reply into an entitled channel, thread, DM, or shares a `MailSurfaceDoorway` (`mail_present` pointer or explicitly confirmed excerpt). |

### 3.4 Connecting External Claude, Claude Code, Codex, and ChatGPT

- Inside `Channels › Inbox`, empty or returning users see a quiet doorway link to **Your settings › Security › Nessie MCP** (`MailAiAppsDoorway` upgraded for the unified Inbox) where they copy the one-click Streamable HTTP `/mcp` URL / OAuth consent setup, tick `mail_read`, `mail_write`, `mail_send`, `channels_read`, and `channels_write`, and explicitly choose which personal and team mailboxes that external app can access.
- End-to-end verification checks real tool discovery + `nessie_mail_search` + `nessie_mail_attachment_save_to_docs` + `nessie_mail_organise` + `nessie_mail_draft_create` + `nessie_mail_send` + `nessie_mail_send_undo` + `nessie_channels_inbox_unread` + `nessie_channels_message_send` from live Claude / Codex MCP sessions.
