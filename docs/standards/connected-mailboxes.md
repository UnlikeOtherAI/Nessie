# Connected Mailboxes

**Scope:** SMTP/IMAP connected mailboxes (Model A external store; hosted companion: [agent-email.md](agent-email.md)), Gmail/Microsoft mail, Clients enrollment, unattended mail outcomes, customer questions, sender-grouped inbox, Activity review. Private PA sender-scoped auto-replies: [email-trigger-replies.md](email-trigger-replies.md).
**Gate:** `DATABASE_URL=… pnpm exec turbo run test:mail-product` (schemas, runtime, agent-mail, team-admin, worker, api); `test:clients-email`. Local headless (`@nessie/admin`): `test:e2e:clients-activity` (`COMMS_SHOTS_DIR` default `~/.nessie/testing/clients-activity/screenshots`), `test:e2e:comms`, `admin/e2e/mailbox-onboarding/`, `test:e2e:email-addresses`, `node e2e/connected-mail/layout.mjs`, `test:e2e:mail-reader`, `test:e2e:mail-sync-settings`, `test:e2e:connected-mail` (`--review-only`), `test:e2e:clients-email-review`; `clients-email-approval-review.test.tsx` (`test:ui`). Env: `NESSIE_MAILBOX_TIMEOUT_MS` (20s).

## Invariants

- **Two decisions, external store:** Ordinary reads are live/no-store. Exception: Clients-enrolled team or owner-shared personal mailbox holds bounded team-entitled operational history (unshared personal mail never does).
- **Access & effective user:** Requires per-`(connection, agent)` row (`Agent.toolPolicy` cannot scope resources) + effective user for personal mailboxes (shared = access row only). Ambiguity is refused, never guessed.
- **Sends & disclosure:** Every send is approved and pinned to personal owner or shared mailbox installer, live-checked, naming unreachable sources; no standing send grants. Reads feed disclosure sink in same call (`user` personal, `team` shared).
- **Wire security:** TLS mandatory (missing STARTTLS = downgrade refusal). Every dial re-vets via `resolveVettedAddresses`, connects to literal IP with SNI/cert pinned to configured hostname; caller values are counted IMAP literals.
- **Seams:** Hand-written clients in `@nessie/agent-mail` (`dial`, `wire`, `smtp`, `imap`, `mailbox-client`; `buildOutboundMime` shared with SES). Chokepoint: `@nessie/team-admin` (`mailbox-connection*.ts`, `comms-connection-management.ts`). Routes: `/api/v1/comms/mailbox-connections*`.
- **Sub-contracts:** Private accounts, owner PA, edit-in-place (password sent only to proved hosts): [private-accounts.md](connected-mailboxes/private-accounts.md). Also [MCP](connected-mailboxes/mcp.md), [delivery, Sent copy and bounces](connected-mailboxes/delivery.md), [external reads](connected-mailboxes/external-reads.md), [incoming-mail](connected-mailboxes/incoming-mail.md) (`#structured-email-results-in-chat`, `#direct-private-mailbox-transfer`, `#arrival-events-and-recovery-cadence`, `#human-read-state-and-compose-cancellation`, `#folder-action-policy`).
- **Disjoint tool families:** `mailbox_search`/`mailbox_read`/`mailbox_send` (SMTP/IMAP), `gmail_*` (Google API), `email_*` (hosted, no handle).
- **Connected attachment reads:** `mailbox_read` names only (no `mailbox_attachment_save`: `MailboxMessage.attachments` lacks part ref; `ImapSession.fetchBodySection` reads `<0.n>` only under `MAX_COMMAND_RESPONSE_BYTES` 2,000,000 / `MAX_CONNECTED_IMAP_LITERAL_BYTES` 1,000,000; decoder private to `mailbox-client.ts`; saving needs part ref, `<offset.length>`, exported decoder, [file-storage.md](file-storage.md)).
- **Outbound attachments:** `mailbox_send`, `gmail_draft_create`, `gmail_draft_update` accept `attachmentIds` (≤10 files, 25 MiB combined, live ACL check pre-call; Gmail edits retain provider files + append distinct ones; approval/dispatch bind SHA-256 digests). Uploads persist across reload; Gmail drafts store refs + fingerprints; controls lock during send; Undo restores selection without dupes; agent sends keep source holder ([email-attachments.md](../testing/email-attachments.md)).
- **Accounts list & guided Add address:** `GET /api/v1/identity/accounts` ([accounts.md](accounts.md)). Personal: `/settings/accounts` (Mail and calendar); shared: `/admin/email-addresses` (owners/admins, beside Phone numbers) & `/admin/connections`. Guided flow `/admin/email-addresses/new`: connect → `AllowAgents` → optional `POST /api/v1/comms/endpoints` (closing later step keeps mailbox).
- **One account page:** `/settings/accounts/mailbox:<id>`, `/admin/email-addresses/mailbox:<id>`, `/admin/connections/mailbox:<id>` (`MailboxAccountControls`: Open mail, Test, Disconnect; `AllowAgents` → `setMailboxAgentAccess` under `loadManageableMailboxConnection`, never writes `toolPolicy`; Check access; Used in). Only `auth`-kind errors set `needs_reauthorization`. Personal connect is address-first (OAuth or IMAP/SMTP; iCloud uses app-specific password, no OAuth); shared is Model A-only.
- **Review surface (`/mail`):** Live, private, no-store. `mail_present` emits content-free pointers (account, thread, compose, or ≤10-thread selection; viewer re-authorized). `mailbox_compose` AgentCard form: `Send` (human authority, no wake/2nd approval), `Edit` (claims non-secret fields without send validation, opaque ref opens `/mail`), `Cancel` (closes card, no wake). Gmail draft doorway shows live preview + `Send`/`Edit`.
- **Gmail reads & replay safety:** Agent reads have no cumulative HTTP/body-byte or MIME count/depth cap (iterative MIME traversal; metadata concurrency cap; bounded human cards). Draft create & SMTP send use durable user/run/tool-call IDs; changed content cannot reuse create action; ambiguous outcome is terminal (no auto-retry). Audit logs structural IDs + `held`/`undone`/`sent`/`delivery-unknown` only. Direct Gmail send retains provider draft.
- **Compose recovery & exact approval:** Syntax + MIME checked pre-mutation (server authoritative). Owner-only content-free Gmail status route: Undo only on future held send; `dispatching`, expired `sending`, `updating`, `update_unknown`, unknown delivery offer no resend. Live SMTP replay reports `dispatching` (no dial); stale sweep marks unknown. Non-plain MIME Gmail drafts stay provider-owned.
- **After Gmail Undo:** An accepted cancellation ends the hold even if the following draft read fails. The web composer drops its cached version and old upload selection. For new mail and replies, it stores only the draft and request IDs under the original compose key. Retry reads the draft from the same mailbox without another Undo or send. Keep the editor closed until the matching draft returns.
- **Approval preview:** Pending `gmail_draft_send`/`mailbox_send` approval fetches frozen full preview for pinned approver only (dropped at resolution; Gmail verifies draft fingerprint + consumed decision at dispatch). Google standing grants = Calendar only. Direct undo holds carry server content fingerprint (legacy returns to unsent draft).
- **IMAP scan caps:** Search walks ≤20 UID windows (newest 2,000 UIDs), never mailbox-wide `SEARCH` (discloses older matches possible). Verification reads scalar `EXISTS`. Conversation reader matches `Message-ID`/`In-Reply-To`/`References` via header `PEEK`s (≤2,000 headers, batches of 20, ≤500 candidate UIDs; no provider search/`THREAD`; signed seed/root check; never marks read).
- **Unified search:** `GET /api/v1/messaging/search` kind `mail_thread` (`createConnectedMailSearchGenerator`, `connected-mail-unified.ts`) queries `listConnectedMailAccounts` once/account (drops drafts/spam/deleted). Status: `searched`, `timed_out` (3.5s share in 4s deadline, I/O cancelled), `unavailable`, `not_connected`. Paired credentials excluded.
- **Discovery (no creds):** Registry (exact-domain, network-free), MX, mail/JMAP/Exchange-Online SRV, HTTPS autoconfig (`safeFetch`, IP-pinned, same-origin redirects, 64 KiB, 3s, refuses XML declarations/entities; same-origin doc naming domain may delegate; literal XML username must match address/local part). MX/uncorroborated SRV never yield `trustedImapSmtp`. Snapshot (`mailbox-ispdb.ts`) is candidate. Priority: autoconfig 90 > SRV 85 > snapshot 75.
- **Probe & resolution:** `mailbox-probe.ts` (2s, ports 143/993/25/465/587, no cred param): `confirmed` → trust 1, `insecure` → withhold (manual), unreachable/skipped → unchanged. `mailbox-resolve.ts` (separate file) sweeps IMAP 993/143, SMTP 587/465/25 across `imap.`/`smtp.`, `mail.`, bare domain; untyped host must probe `confirmed` before login; rejected cred stops sweep immediately; typed host authoritative.
- **Optional wire fields & diagnosis:** `CreateMailboxConnectionBodySchema` (`server`, `imap*`, `smtp*`, `username` optional; omit = resolve; UI defaults blank/"Automatic"). Refusal returns `MailboxConnectionDiagnosis` (`ok`, `failure`, `host`, `port` per leg) in `details`. `nextStepAfterConnectFailure` climbs once: password → hostname → missing leg (partner pinned) → all fields; rejected cred never climbs. Both legs `unreachable`/`no_candidate` → `mailboxConnectFailureMessage`.
- **Reader & Reply all:** `MailboxWorkspace`, `ColumnEdgeResizer` (`localStorage` `nessie.mail.listWidth`), `EmailMessageBody` + `EmailHtmlFrame` (borderless script-disabled iframe, inert stored CSS, `ResizeObserver`, PostCSS grammar, CSP blocks scripts/forms/loads, per-message remote images). Reply all removes sending account + case-insensitive dupes, never Bcc, never guesses malformed headers.
- **Structural remedies:** `presentMailboxConnection` derives fixed remedy from `status`; provider error text is never stored, shown, or logged.

- **Moving mail:** Choose a destination for each move within the source mailbox. Web binds the dialog to its original mailbox, folder, list and conversation. Submit only a selectable folder from a successful, settled read. Retry reads the folders again without moving anything. Cancel discards the choice. See the intercepted failure and recovery in `admin/e2e/connected-mail/move-mail.mjs`.

## Shared mailbox enrollment in Clients

- **Enrollment & roles:** Org owner/admin enrolls team-owned `MailboxConnection` (member: own Clients-only) as read-only `null`-audience `CommsEndpoint`; member may share personal mailbox as `team` endpoint (all live members reply; [clients-mailbox-enrollment.md](clients-mailbox-enrollment.md)). Stores bounded `CommsConversation`, `CommsStream`, `CommsMessage`.
- **Authority & sender activation:** Null-audience response/claim/note/state = responder/manager; assignment = manager + assignee holding responder access on all conv endpoints. Live UOA roster decides when bound; `team` endpoint also managed by org owners/admins. Activation requires recent sync, untruncated history, active connection, eligible monitor, handover.
- **Intake & wake rules:** Whole-mailbox `No action` = no generic reader wake; activated Clients channel keeps explicit Draft intake (incl. absent settings/legacy root `Inherit`). Dedicated incoming reader suppresses duplicate Clients wake; Sent/excluded folders never auto intake. Inbox offers `New email` even empty ([clients-first-messages.md](../testing/clients-first-messages.md)).
- **Agents & Draft-only:** **Clients → Channels → channel details → Agents** sets `On request` or `Draft` (legacy `auto` displays as Draft, no standing send; max 1 responder). Live save checks original UOA assurance. Ordinary email requires human Send (except Share-answer). Agent acts as itself; delegation checks granting manager + monitor. Enrolled connection blocks `mailbox_send` and `/mail` composer.
- **Role DTO & refusals:** Agent-list DTO always carries `questionChannelId`, `questionChannels` (email only; unavailable keeps ID), `questionToolPolicy` (Meta: `null`, `[]`, `"default"`). Missing authorizable shared mailbox → `404 NOT_FOUND`; disconnected managed Meta channel → `409 AGENT_ACCESS_UNAVAILABLE`.
- **Incoming reader helper:** Needs `clients_list`, `clients_read`, `clients_reply`. Generic wake is not customer wake (`clients_reply` needs human + disclosure approval). For Clients intake, Inbox must resolve to `No action` (Inbox `No action`, or `Same as whole mailbox` + root `No action`). `clients_read` emits versioned reply receipt (separated public UUIDs + fences, preserved by scanner, survives wait/crash).
- **Eligibility & dedupe:** Eligible inbound + responder wake commit atomically. Clock = IMAP `INTERNALDATE` (never RFC `Date`), after enrollment + activation + grant. History imports, duplicates, own mail, auto/bulk/DSN never wake. Auto-replies carry `Auto-Submitted: auto-replied`. RFC 3464 DSN (`deliveryReport`) settles newsletter bounces atomically ([newsletter.md](newsletter.md#what-a-send-leaves-behind)).
- **Forward suppression & baseline:** Forwarded copy whose To/Cc names another enrolled channel of same responder in same team (omitting this channel) suppresses reply (Bcc/alias eligible). Missing trusted arrival/RFC ref blocks auto send. Completed live scan marks baseline complete even if empty/short.
- **Activity room & history:** Excluded from ordinary Channels list; inherits live selected-team audience via `resolveCommsActivityRoomAccess` (responders/managers steer; team reads). **Open agent activity**: `/comms/accounts/:id/activity/threads/:threadId` (older `?thread=` resolves), server-paged newest-created + id tie-break; omits kickoff-only rows (still linkable).
- **Send claim & locks:** Human/agent replies share `sendCommsMailboxReply` + durable stream claim + SMTP admission (remote entitlement first, then one tx locking endpoint, grant, conversation, stream; grant/disposition/takeover bump send fence; append-only `CommsActivity` same tx). Ambiguous SMTP retains RFC `Message-ID` + send-action ID (never auto-retried).
- **Settlement & stale recovery:** Durable claim binds each unanswered inbound (later arrivals stay due even if timestamp ties/precedes); terminal failure releases claims unmarked. Stale reply with no send action fails after 2 min under endpoint/stream locks. Waiting on customer requires matching captured send fence (owner handoff bumps fence without resolving; Snoozed/Resolved/inactivity-closed survive); terminal settlement bumps revision. Echo/refresh never rederives workflow state.
- **Receive sweep:** Bounded job every 60s names monitor; rechecks grant + local membership or UOA account-link epoch + live UOA reach before provider calls (directory outage → temp health; lost monitor → reauth remedy). One durable endpoint claim prevents overlap (renewed/checked per read, import, checkpoint).
- **Sync cursors & remedies:** Manual refresh uses caller's live reader authority (never clears monitor warning). Reads newest page + 1 continuation page from live cursor (`catching_up` until cycle ends; `lastSyncedAt` = last completed cycle; stale UID-validity restarts head without clearing history cursor). Sync attention shown to managers only.

## Unattended mail outcomes and read disposition

- **Disposition:** Private routed mail events & Clients email responders use post-run structured model judgement `notify` | `silent` (never keywords; malformed/unavailable → `notify`). Ignored/completed routine → `silent`; draft/decision/finding/failed tool/approval/access notice → `notify`.
- **Silent & continuations:** Atomic completion + follow-up + audit (no message/notification/reaction/status row). Continuations resolve initial delivery via bounded same-agent/thread/org/unchanged-principal ancestry (no 2nd slot); recheck admission, folder policy & native placement (override beats inherited Spam exclusion).
- **Deferred cards & compose:** Text withheld until disposition. `mail_present` defers `{ delivery: "deferred", reviewUrl }` (Gmail drafts too). `mailbox_compose` posts card directly (Send/Edit/Cancel; unattended card = delivered answer; failed tool still notifies). Crash recovery restores facts from run records. Correctable errors record failed `ToolCall` + exact-call `TaskEvent` receipt atomically (revoked append-only on later real failure).
- **Gmail arrival runs:** Propose replies via `mailbox_compose`; dispatcher refuses `gmail_draft_create`/`gmail_draft_update` before cred/provider access.
- **IMAP reply refs & mark read:** Compose/send keep `{ folder, uidValidity, inReplyToUid }` (`uidValidity` required even for INBOX; PEEK verifies epoch). Only server compose writes immutable `AgentCard.mailCompose` (`card_post` cannot; no content/cred). `mailbox_read` stays `BODY.PEEK`. `mailbox_mark_read` holds connection row lock across live recheck + single `UID STORE <exact-list> +FLAGS.SILENT (\Seen)` (1–50 distinct u32 UIDs).
- **Folder actions:** Canonical account detail page. Private IMAP = owner-private home; Gmail = PA delegation only. Shared IMAP uses Check access grants, wakes in configuring manager's private conversation (no auto send; suppresses Clients wake; overrides owner-private PA `comms.email.received` exact-connection watches; Sent/Spam/Trash excluded).
- **Baselines & transfers:** Saving non-Inbox IMAP actions creates missing `STATUS` baseline first (owner rev/config checked per read & under lock; cursors kept). Private transfer clears folder settings/baselines & disables former owner's triggers atomically. Pre-shared-routing records lacking `routingTriggerIds` must be re-saved.
- **MS Graph & draft approvals:** v1 child-folder identities + well-known Junk/Deleted (no beta `wellKnownName`); cap 2,000 folders / 20 pages per parent; retains delta cursors, drops deleted folders, sets pre-discovery cutoff on new folders. Incomplete response fails read. Native ownership = non-null personal owner; IMAP = team/person + rev. Clients draft replies share frozen mail card + quiet Cancel (also hosted, Gmail, connected mail).

## Customer questions in a project channel

- **Home:** **Clients → Channels → email account → Agents → Ask colleagues in** (Off default; 1 standard project channel manager reads & responder belongs to). Mirror: `email_account_clients_access` (`questionChannels`, `questionChannelId: string | null`; exclusive with legacy `allowed`).
- **Share answer (human-only):** Responder needs `clients_ask` (default enabled; readback reports verdict + Access → Tools link). `clients.reply` wake posts server-authored card with answer + **Share answer** (human, permitted origin, fresh team authority; paired/delegated refused even with user actor; no MCP verb).
- **Binding & continuation:** Binds endpoint, stream, recipient/inbound msg, conv/send fence, role config rev. Grantor, monitor & answerer UOA proofs fetched before locks (canonical UOA issuer ref) & revalidated under Clients locks. Open question blocks premature replies & bumps fence. Share atomically claims card, writes internal note, queues `comms.agent.wake` bound to answer kickoff (first fresh `clients.reply` run only; new `clients_read` receipt; no checkpoint/project history; extra private reads need disclosure approval).
- **Delivery & recovery:** Confirms **answer shared / agent resuming**; staff card tracks delivery separately. Clients maintenance recovers pre-inference missing-issuer-ref failures using fresh proofs under conversation/question/slot locks, binding one empty-context run in `CommsQuestion.answerRecoveryRunId` (zero inference/tool/checkpoint/transport effects; retains failed run/event/note; outage retries; denied revisited).

## Clients draft review, Sender inbox & Activity review

- **Inbox Review:** Opens frozen `MailDraftForm` (dialog owns heading; no activity room membership needed) for current waiting run's matching approval. Reread failure hides fields, attachments & source subjects/counts; Send disabled; Cancel stays active without model call.
- **Attachments in proposals:** Bounded `attachmentIds` in arg hash; preview checks selected-team ACL + immutable bytes (name/type/size + download path); missing/cross-team file makes proposal unavailable.
- **Sender inbox & Activity review:** One row per email sender, Ask agent composer, explicit source-email selection, exact reply receipts ([sender-inbox.md](../testing/sender-inbox.md)). Activity review renders frozen form once (Send/Cancel), no repeated preamble/notice; classifies by approval + endpoint provider; Open conversation opens Clients reader.

## Tools & API Contract

| Tool / Route | Scope / Caller | Contract |
| --- | --- | --- |
| `email_account_list` | PA only | Administerable Google/MS + SMTP/IMAP IDs/kinds (not merely visible). |
| `email_account_connect` | PA only | Doorway to address-first form; no password, server, or OAuth code. |
| `email_account_check` | PA only | Provider resync or live 2-leg mailbox test. |
| `email_account_disconnect` | PA only | Approval-gated disconnect service. |
| `email_account_agent_access` | PA only | Per-`(connection, agent)` row only; never writes `toolPolicy`. |
| `email_account_clients_access` | PA & Designer (live) | Read/set `mode: "on_request" \| "draft" \| null` (`RESPONDER_EXISTS` refuses 2nd primary), `questionChannelId`, or helper-only `allowed` (exclusive). Never rewrites routing. |
| `email_account_actions_read` | PA & Designer (live) | `{ accountId, accountKind: "provider" \| "mailbox" }` → policy, folders, eligible agents, authority, URL, Clients doorway. |
| `email_account_actions_set` | PA & Designer (live) | Replaces `{ defaultAction, folderActions }` (`none` \| UUID; folders also `inherit`; rejects root `inherit`, unknown folders, revoked grants, foreign team). Home DM only. |
| `mailbox_mark_read` | Independent grant | `{ connectionId?, folder?, uidValidity, uids }` (1–50 distinct u32 UIDs; `UID STORE +FLAGS.SILENT (\Seen)`). |
| `GET`/`PUT /api/v1/identity/accounts/:accountId/mail-automation` | Team account manager | Same service as `email_account_actions_read`/`set`. |
| `PUT /api/v1/identity/accounts/mailbox:<id>/agents/:agentId` | Account manager | `setMailboxAgentAccess` under `loadManageableMailboxConnection`. |
| `GET /api/v1/comms/mail/accounts/:source/:accountId/threads/:threadId/messages/:messageId/attachments/:attachmentIndex` | Live account reader | Rechecks entitlement, membership, `UIDVALIDITY`; ≤25 MiB, private no-store, attachment disposition. |
| `GET /api/v1/messaging/search` (`mail_thread`) | Signed-in user (no paired) | 3.5s/account in 4s deadline; `searched` / `timed_out` / `unavailable` / `not_connected`. |

### File uploads from paired programs

This is a machine-only input to the same send pipeline as the Mail composer. A program with
`mail_write` calls `nessie_mail_file_upload` in the sending team with `filename`, `sizeBytes`,
`contentType` and optionally the file's hex SHA-256 as `sha256`. For example, for a PDF pass
`{"filename":"report.pdf","contentType":"application/pdf","sizeBytes":2300000}`.

PUT the raw bytes to the returned `uploadUrl` with both returned headers and the exact
Content-Length. Keep the Authorization header private and do not follow redirects.
The ticket expires after five minutes and admits one body. Request another ticket after
a failed transfer. This avoids an outbound URL fetch and keeps file bytes out of tool
arguments. The API checks live access again and stores the upload through FileService.
Small files can still use `text` or `contentBase64` instead of `sizeBytes`.

Use the PUT response's `attachmentId` in `nessie_mail_send.attachmentIds` with `mail_send`.
For Documents use `documentIds` with `documents_read`. Only readable versions in this
team qualify, even if the person belongs to both teams. A document ID from another team
cannot be used. If authorised to share a separate local copy, upload it in the sending team.
Across all sources Nessie accepts 10 files and 25 MiB combined. Provider or recipient
message limits may be lower, especially after MIME encoding. Gmail and Microsoft 365
support drafts. Add attachments before sending a draft. For IMAP/SMTP use direct compose
with recipients, subject, body and files. Uploading a file never sends mail.

### Clients channels and Documents

For an enrolled shared IMAP mailbox, `nessie_mail_send` uses the Clients first-message
dispatch claim. This requires both `mail_send` and `clients_send`, an active, healthy
channel in the same team and a current responder or manager grant. Clients queues one
durable send action and dispatches it immediately, without the Mail undo hold. Pass
the same UUID as `idempotencyKey` on retries. When omitted for a staged attachment,
the channel and upload IDs identify the send. A changed message needs a new upload
and key. Check `status` and `messageId` before retrying uncertain delivery.

Use To, optional Cc, plain text or Markdown and staged `attachmentIds`. For a reply use
`nessie_clients_reply_send` with the current conversation revisions. Direct Documents
IDs, forwarded references, Bcc and rich HTML are unavailable through this channel.

Check `nessie_clients_channel_list` for the intended endpoint. For
`monitor_needs_reauthorization`, an authorised manager must confirm a current manager
monitor with `nessie_clients_channel_access_set` (`monitor_set`) and run a successful
`nessie_clients_channel_update` sync. A read-only mailbox also needs complete history,
a sync within 24 hours and `nessie_clients_channel_email_activate` with the actual
prior sender stop time and handover reference. Verify healthy status and `canReply`.

Both tools below use the same five-minute PUT protocol with `filename`, `mime`, `sizeBytes`
and optional `sha256`, up to 10 MiB. For small files use `contentBase64` instead of
`sizeBytes` and `sha256`. The ticket binds the destination and the caller to the selected team.

- With `clients_write`, call `nessie_clients_file_upload`. Use the PUT response's
  `attachmentId` in `attachmentIds` for `nessie_clients_message_start` with `channel: "email"`,
  the intended `endpointId` and `clients_send`. The upload grants no sending rights.
- With `documents_write`, call `nessie_doc_file_create` with the destination `spaceId`
  and optional `parentPageId`. The PUT rechecks write access, creates the page and returns
  its `pageId`. Use that ID for Mail's `documentIds` in the same team. Archive modes match
  inline uploads, including the 8 MiB wireframe limit. If extraction returns `persisted: true`,
  use the saved page rather than creating a duplicate.
