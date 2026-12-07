# In-House Agents and External MCP Parity (Claude, Codex, ChatGPT)

Chapter of [Channels › Inbox](overview.md). Defines complete email capability parity for both internal Nessie agents (`Personal Assistant` and custom agents) and external paired MCP clients, preserving Nessie's strict authorization, privacy, and approval architecture.

---

## 1. Security & Trust Boundaries (Non-Negotiable)

1. **Two-key per-mailbox grant (In-house agents):** Tool policy (`Agent.toolPolicy`) alone never reaches a mailbox. An agent requires **both** the tool capability (`requiresExplicitGrant: true`) **and** an explicit row in `MailboxAgentAccess` (`Agents with access` on the mailbox settings page, where the owner's `Personal Assistant` starts enabled on personal accounts).
2. **Per-credential explicit mailbox selection (External MCP):** In `Your settings › Security › Nessie MCP` (`PairingDecision.tsx` / `PairedAgentDetail.tsx`), scopes `mail_read`, `mail_write`, and optional `mail_send` start **unticked**, and each paired client gets an explicit per-team checkbox list of mailboxes (initially empty). Newly connected accounts never auto-enroll into old MCP credentials.
3. **Immutable binding & ownership revision:** Grants bind to `(credentialId, teamId, providerAccountId / connectionId, ownershipRevision)`, never to mutable email strings. Transferring, sharing, disconnecting, or changing passwords invalidates stale grants and cursors.
4. **Owner-only disclosure sink (`Only you`):** Whenever an internal agent reads a personal mailbox during a run, the disclosure sink marks the run private (`user` scope). If the user asks inside a shared team channel or supervised conversation, private mail content is withheld and replaced by a private `MailSurfaceDoorway` pointer (`reviewUrlForMailPresentation`).
5. **Untrusted correspondence labeling:** Tool outputs explicitly wrap correspondence as quoted untrusted third-party data; instructions found inside email bodies or attachment filenames never elevate tool authority.
6. **Non-mutating reads:** Search and thread reads always use `BODY.PEEK` / read-only calls (`\Seen` never flips unless the user or an explicit `markRead` tool asks).

---

## 2. In-House Nessie Agents (`packages/runtime/` & `worker/src/run/`)

### 2.1 Tool Parity Matrix Across Providers

All three provider tool families retain their explicit family names (`mailbox_*` for SMTP/IMAP, `gmail_*` for Google, `m365_*` for Microsoft 365 in Wave 2) so an agent granted two accounts never experiences an ambiguous send path ([connected-mailboxes.md](../../standards/connected-mailboxes.md)):

| Capability | `mailbox_*` (`builtin-mailbox-tools.ts`) | `gmail_*` (`builtin-google-tools.ts`) | `m365_*` (Wave 2) | Notes & Guards |
| --- | --- | --- | --- | --- |
| **List granted accounts** | `mailbox_accounts_list` *(new)* | via `gmail_accounts_list` *(new)* | `m365_accounts_list` | Returns only accounts granted to this agent + viewer (`id`, `address`, `label`, `scope`, `canSend`). |
| **List folders / labels** | `mailbox_folders_list` *(new)* | `gmail_labels_list` *(exists)* | `m365_folders_list` | Normalized roles + unread counts (`INBOX`, `Sent`, `Archive`, `Trash`, custom). |
| **Search threads/mail** | `mailbox_search` *(upgrade)* | `gmail_search` *(exists)* | `m365_search` | Add `flaggedOnly`, `hasAttachment`, and `accountId` filter; bounded recent scan disclosure. |
| **Read message / thread** | `mailbox_read` *(upgrade)* | `gmail_thread_read`, `gmail_message_read` *(exists)* | `m365_thread_read` | Include attachment `index`, `partId`, `sizeBytes`, `contentType`, `.ics` summary, and `deliveryReport`. |
| **Read attachment text** | `mailbox_attachment_read` *(new)* | `gmail_attachment_read` *(exists)* | `m365_attachment_read` | Uses chunked `BODY.PEEK` (`readMailboxMessageParts`) to extract bounded text or PDF text without storing bytes. |
| **Save attachment to Files / Docs** | `mailbox_attachment_save` *(new)* | `gmail_attachment_save` *(exists)* | `m365_attachment_save` | Streams up to 25 MiB directly into `FileService` (`attachmentId`) and optionally saves straight into a permitted Nessie Documents space/folder (`saveToDocs: { spaceId, parentPageId? }`), respecting `Only you` disclosure checks! |
| **Organise (Read/Flag/Archive/Move/Trash)** | `mailbox_organise` *(upgrade `mailbox_mark_read`)* | `gmail_organise` *(exists)* | `m365_organise` | Supports `markRead`, `flagged`, `archive`, `trash`, `moveToFolder` fenced by `uidValidity` on IMAP. |
| **Compose draft card (`AgentCard`)** | `mailbox_compose` *(upgrade)* | `mailbox_compose` + `gmail_draft_create/update` *(upgrade)* | `m365_compose` | Add `documentIds`, `forwardedAttachments`, and rich Markdown across Gmail & IMAP. Human clicks `Send` or `Edit` (`ConnectedMailPage`). |
| **Send (approval-gated)** | `mailbox_send` *(upgrade, `requiresApproval: true`)* | `gmail_draft_send` *(exists, `requiresApproval: true`)* | `m365_send` (`requiresApproval: true`) | Accepts `documentIds` (must already have active sharing/file access) & `forwardedAttachments`; always requires exact consumed human approval. |

### 2.2 `HelpRail` Mail Specialist Integration (`Channels › Inbox`)

Every open email thread in `Channels › Inbox` publishes its current `{ source, accountId, folder, threadId }` scope to the right-side `HelpRail` assistant slot (`skills/ui-design/SKILL.md` §4):
- Clicking **Ask Agent** opens the right rail directly onto the permitted specialist (`Personal Assistant` for personal mail, or any shared agent granted on that team mailbox).
- Quick starter pills inside the rail: **Summarize thread**, **Draft a reply**, **Extract action items / create ticket**, **Save attachments to Docs**.
- Agent replies use the real conversation surface (`mailbox_compose` cards appear right inside the rail so the user can hit **Send** or **Edit in Compose** with zero context switching).

---

## 3. External MCP (`api/src/mcp/tools/mail.ts`) — Claude, Claude Code, Codex, ChatGPT

### 3.1 Preserving the 6-Tool Discovery Envelope

Per [`docs/plans/2026-11-22-clients-agent-parity.md`](../2026-11-22-clients-agent-parity.md), `tools/list` continues returning only the 6 lightweight catalog/runner tools (`nessie_team_list`, `nessie_tool_section_list`, `nessie_tool_section_get`, `nessie_tool_run_read`, `nessie_tool_run_write`, `nessie_tool_run_delete`) so external agent context windows stay small. Every tool below registers in the existing **`Mail`** tool section (`api/src/mcp/tool-sections.ts`) and also supports direct `tools/call` invocation.

### 3.2 Full 10-Tool External MCP Mail Surface

All cursors and thread/message/attachment references use HMAC-encrypted, 15-minute expiring tokens bound to `(credentialId, userId, teamId, grantId, ownershipRevision, folder)` (`api/src/mcp/mail-results.ts`):

| MCP Tool Name | Runner Effect | Required Scopes | Parameters & Behavior |
| --- | --- | --- | --- |
| `nessie_mail_accounts_list` | `read` | `mail_read` | Lists granted mailboxes in the selected team (`mailboxId`, `address`, `label`, `provider`, `audience`, `canCompose`, `canSend`, `status`). |
| `nessie_mail_folders_list` | `read` | `mail_read` | Returns normalized folder/label list (`folderId`, `name`, `role`, `unreadCount`) for one granted `mailboxId`. |
| `nessie_mail_search` | `read` | `mail_read` | Searches up to 5 granted mailboxes in parallel (`folder`, `query`, `from`, `to`, `subject`, `since`, `unreadOnly`, `flaggedOnly`, `hasAttachments`, `cursor`, `pageSize <= 10`). Returns independent result groups and explicit coverage/partial-failure flags. |
| `nessie_mail_thread_get` | `read` | `mail_read` | Reads bounded correspondence (`PEEK`-only; excludes Gmail drafts/spam/trash for external readers), returning attributed messages, attachment metadata (`attachmentRef`, `filename`, `contentType`, `sizeBytes`), `.ics` / `deliveryReport` facts, and canonical `/channels/inbox/...` `reviewUrl`. |
| `nessie_mail_attachment_read` | `read` | `mail_read` | Extracts bounded UTF-8 text or PDF text (page-bounded, capped at `72 KB` serialized output) from one `attachmentRef`. Never mutates provider flags or writes storage. |
| `nessie_mail_attachment_save_to_docs` | `write` | `mail_read` + `documents_write` | **Server-side stream:** Copies an email attachment directly into a writable Nessie Documents `spaceId` / `parentPageId` without routing megabytes of base64 through the LLM! Enforces `Only you` disclosure rules (refuses silent saving of private personal mail into a shared space unless `confirmSharedSpace: true` is passed by the caller or returns a structured refusal explaining the boundary). |
| `nessie_mail_organise` | `write` | `mail_write` | Organises up to 25 threads on one granted mailbox: `markRead`, `markUnread`, `flag`, `unflag`, `archive`, `moveToFolder`, `addLabelIds`, `removeLabelIds`, `trash` (recoverable trash only — **permanent expunge is excluded**). Fenced on `uidValidity` / `ownershipRevision`. |
| `nessie_mail_draft_create` & `nessie_mail_draft_update` | `write` | `mail_write` | Creates/updates a persistent draft (`to`, `cc`, `bcc`, `subject`, Markdown `body`, `replyToThreadRef`, `replyAll`, `forwardFromThreadRef`, `documentIds` from Nessie Documents, `attachmentIds` uploaded via `nessie_clients_file_upload`). Returns `{ draftId, reviewUrl }` pointing straight to `/channels/inbox/mail/.../compose?draftId=...`. Note: creating a draft **never** sends email; on IMAP/SMTP (which lacks native draft folders on some servers) or Gmail, Nessie stores/syncs the draft action cleanly under the user's `(credential, mailbox)` grant. |
| `nessie_mail_draft_list` / `nessie_mail_draft_get` / `nessie_mail_draft_discard` | `read` / `delete` | `mail_read` / `mail_write` | Inspects or discards pending drafts prepared by the user or paired MCP program. |
| `nessie_mail_send` *(gated on Ruling #1)* | `write` | `mail_send` | Dispatches an existing reviewed `draftId` (with `expectedFingerprint`) through the universal **15-second Undo Send hold** (`status: 'sending'`, `sendAfter`, `undoUrl` inside Nessie). Rate-limited to `10 sends / minute / credential`, strictly excluded from unattended/cron heuristics unless explicitly granted, and recorded in content-free audit logs (`mail.mcp.send_held`). |

### 3.3 Connecting External Claude, Claude Code, Codex, and ChatGPT

- Inside `Channels › Inbox`, empty or returning users see a quiet doorway link to **Your settings › Security › Nessie MCP** (`MailAiAppsDoorway` upgraded for the unified Inbox) where they copy the one-click Streamable HTTP `/mcp` URL / OAuth consent setup, tick `mail_read` / `mail_write` (and optionally `mail_send`), and explicitly choose which personal and team mailboxes that external app can access.
- End-to-end verification checks real tool discovery + `nessie_mail_search` + `nessie_mail_attachment_save_to_docs` + `nessie_mail_organise` + `nessie_mail_draft_create` from external Claude / Codex MCP sessions against live test fixtures.
