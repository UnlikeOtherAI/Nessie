# Clients › Outbox

**Scope:** Individual email/SMS drafts for human review (distinct from direct Send `clients_text`/`clients_reply` and Outreach `clients_batch_propose`). Contracts: `packages/schemas/src/outbox.ts`, `outbox-tools.ts`, `outbox-words.ts`; rules: `packages/team-admin/src/outbox/`; worker: `worker/src/control/outbox/`; routes: `api/src/routes/comms/outbox.ts`; media: [email-media.md](email-media.md).
**Gate:** `DATABASE_URL=… pnpm exec turbo run test:outbox --filter=@nessie/schemas --filter=@nessie/team-admin --filter=@nessie/worker --filter=@nessie/api --filter=@nessie/admin`; `test:clients-channel-access` (API). Local headless: `test:e2e:outbox`, `test:ui:outbox`, `test:e2e:outbox-real` (`--prepare-only`).

## Invariants

- **Tables & checks:** `OutboxRequest` (agent, team, `threadId`, `requestedByUserId`, `cardMessageId`), `OutboxItem` (`agentSubject`/`agentBody`, `subject`/`body`, `revision`, `contentVersion`, `sendKey`, `emailAddressingClaimKey`, `emailMediaClaimKey`, `sentBackMessageId`, `scheduleId`, `scheduleAuthority`, `failureCode`, `failedAt`), `outbox_item_seens` (`itemId`, `userId`, `seenContentVersion`). Status, channel (`OUTBOX_CHANNELS`: email/SMS, no WhatsApp), failure codes = SQL `CHECK` constraints.
- **Evidence:** Reference only (kind, title, detail, Nessie path or `https` `href`); no source copies.
- **Lifecycle & locks:** `to_review` → `sending` → `sent`, or `to_review` → `scheduled` → `sending` → `sent`; `to_review` ⇄ `with_agent`; `to_review` ⇄ `skipped` (**Don’t send** / Review again); `scheduled` → `to_review` (Cancel schedule). Failed unsent returns to `to_review` (`failureCode`/`failedAt`). `lockOutboxItem` + `expectedRevision` (stale → `OUTBOX_REVISION_CONFLICT`). Views (`outboxViewOfStatus`): To review, Scheduled, With the agent, Sent (`sent`+`sending`), Won’t send (`?view=skipped`).
- **Team boundary & permissions:** Live team members read all items (`outboxReadableWhere`, `listOutboxItems`, `loadOutboxItem`; foreign → 404; [team-model.md](team-model.md#the-team-is-the-data-boundary)). No approval gate ([approval-gating-spec.md](../approval-gating-spec.md#2-core-rules)). Send/Schedule = `maySendFromCommsEndpoint`. Edit/skip/restore/unschedule/send-back = responder/manager OR request owner (`outboxAnswerableWhere`, else `OUTBOX_NOT_AUTHORIZED`). UI uses server `canSend`/`canChange`. Send back also needs `findThreadForUser` write access (`OUTBOX_NOT_ANSWERABLE`, `reason: conversation`).
- **Private email senders:** `/api/v1/comms/outbox/email-senders` lists team + reviewer's active private SMTP/Gmail senders. Private From keeps draft in review (owner sends/schedules; no unrelated mail exposed). Stream stays in `Outbox → Sent` (`awaitingFirstReply: true`) until reply.
- **Private reply sync:** `syncPrivateOutboxEndpointReplies` backfills `outbound:` stream IDs and imports replies only for `outbox-private:` streams. First reply clears `awaitingFirstReply` and enters Inbox (`canReply` + attachments remain owner-only). PA `clients_outreach_manage` `outbox_set_sender` saves From + optional Markdown signature on ≤50 drafts (stale rev rolls back all).
- **Sending (`deliver.ts`):** (1) Claim (`claimOutboxItemForSend`/`claimScheduledOutboxSend`): write `sendKey`, `emailAddressingClaimKey` (+ `emailMediaClaimKey` for rich email) → `sending`. (2) Send (`sendOutboxClaim`, `sendKey` as `CommsMessage.clientRequestId`): email `startCommsEmailConversation` (reviewed To/Cc), SMS `sendCommsFirstSms` (held → `held`). (3) Settle (`settleOutboxSend`): non-failed message → `sent`; missing/failed → `to_review` with failure code. Never resends on guess. SMS billing: `humanSmsPrepaid` (API) / `personSmsPrepaidAuthority` (worker). Refused Send now → `OUTBOX_SEND_FAILED` (`details.failure`).
- **Email media:** Review uses `POST /api/v1/comms/email-media/check`; Send now/Schedule prepare media & can share docs (MCP Send needs existing links). Scheduled send finding missing picture/doc returns to `to_review` (`media`). Unsubscribe/hard bounce checks run on the reviewed To/Cc after media validation and before any picture or link is published. Schedule validates its time window and the person's authority there too, and repeats the checks in its transaction; Send repeats the recipient checks at claim and transport. A later change cannot retract a published link.
- **Tracking:** Draft toggle (default on) + team Admin → Clients → Email tracking (off retires tokens & deletes loads). Needs HTTPS public API origin; plain-text gets HTML alternative only when tracked. First GET within 90d recorded; bounce reports survive tracking off. `Sent → Email outcome` filters pre-pagination (invalid address, mailbox full, mail policy, retries ended, other); contact **Conversations** tab shows matching bounces.
- **Scheduling & sweep:** ≤90d ahead (`OutboxScheduleDialog`, default `sendAt` or 09:00 tomorrow). `scheduleOutboxItem` captures `captureSavedActorAuthority` → `scheduleAuthority`, new `scheduleId`, `enqueueOutboxSend` (`outbox.send`). Worker (`send-scheduled.ts`) re-admits via `prepareSavedActorAuthority`; denied → `to_review` (`authorization`); transient (`PREPAID_UNAVAILABLE`, `SENDER_FAULT`, `CONVERSATION_CHANGED`, unreadable) holds ≤1h. `withSweepLock('outbox-sweep')` (1m): settles claims >4m (`settleStaleOutboxClaims`), queues 5m slots for items >1m overdue.
- **Paced Send All & seen:** `POST /api/v1/comms/outbox/send-all` (`send-all.ts`, `pacing.ts`) skips `with_agent`, stale follow-ups, unsendable, blank subject/body. Mailboxes (Gmail/Workspace/M365/unknown SMTP): 45–95s first 19 / 90–160s after. Transactional relays (SES, SendGrid, Postmark, Mailgun, Resend, Brevo, SparkPost, SMTP2GO, Mandrill, Mailjet, ElasticEmail, SocketLabs, ZeptoMail): batches of 10, 400–900ms intra, 4–8s inter. SMS/Apple Messages: 1.5–3.5s. `POST …/items/:id/seen` sets `seenContentVersion` (agent rewrite bumps `contentVersion` only).
- **Sending back:** `sendBackOutboxItems` marks `with_agent` + stores `OutboxItem.sentBackMessageId` (server-only). `outbox-send-back.ts` posts note (`outboxSendBackContent`, `metadata.outboxSendBack`), wakes only preparing agent (`buildCardOrchestrationPayload`, `enqueueOrchestrateDecide`, `resolveOutboxSendBackDecisions`). `outbox-conversation-note.ts` adds batch context (`requestId`, `itemIds`, live counts) so agent saves reusable lessons via `memory_save` (`kind: "procedure"`) and rechecks sibling drafts.
- **UI & realtime:** Phones use full-screen task route (`isFullScreenTaskRoute`: `ClientsOutreachReader`, `OutboxReader`; autosave retries once after 2s with same idempotency key). Web: `/comms/outbox`, `/comms/outbox/:itemId` (`outbox-menu-group.ts`, `useOutboxSummary`, `CommsSidebarNav`, `OutboxMessageEditor`, `OutboxReasoning`, folds `nessie.comms.outboxFoldsClosed`, `useOutboxDrafts`, `OutboxConversationChip`). First send stays out of Inbox until reply ([clients-conversations.md](clients-conversations.md#what-the-inbox-lists)). Realtime: content-free `comms.outbox.updated` (`outbox-realtime.ts`). Names via `personDisplays`.

## Queue filter checks

With an empty Outbox, only **To review** shows the introduction. Switch to
**Scheduled**, **With the agent**, **Sent** and **Won’t send** on web, iOS
and Android. Each empty list describes its own status. Return to **To review**
to see the introduction again. An empty **Sent** list says nothing about older
messages that a delivery filter can still find.

On web, iOS and Android, open **Not sent yet** (`/comms/outbox?unsent=true`), select **Scheduled** and remove **Not sent yet**. **Scheduled** stays selected and the **Sent** and **Won’t send** tabs return. Repeat from **All** with a request and **Mine** active. Only **Not sent yet** disappears and **To review** becomes the default tab. Removing the request leaves **Mine** in place. **Clear filters** inside the filter sheet instead keeps the current queue. The web journey in `admin/e2e/outbox/run.mjs` covers the status and request cases at both widths.

## Send all confirmation

Web, iOS and Android capture the first 500 eligible loaded rows when opening the dialog. The title counts those rows. All three exclude pending, failed and conflicting edits from swipe actions and bulk sending. A queue refresh cannot add recipients to an open confirmation.

In the web `state=unsaved` fixture, edit the subject of The Crown & Anchor and wait for the save to fail. **Undo my edits** restores the agent's words. If all fields match the saved revision, the warning goes away and **Send all** counts five drafts again, up from four. Cancel each confirmation. An unsaved address, sender or tracking change still holds the draft back. If a write is in flight, wait for the result and save the restored words if that write succeeded.

`POST /send-all` requires `confirmed`, an array of 1–500 distinct `{ id, expectedRevision }` pairs. Older clients sending filters alone get HTTP 400 and must update before using **Send all**. The server intersects the IDs with the live queue and its access rules, checks revisions before media admission and checks them again under the scheduling lock. Missing, changed or ineligible items count as skipped. The server never fills their places from another page.

For the web check, open `/e2e/outbox/index.html?state=paged`. Cancel **Send 1 message?**, load another row, then confirm **Send 2 messages?**. The Red Lion stays in review. The API regression in `api/test/outbox-routes-db.test.ts` also covers an edit during confirmation and replay of the same batch.

## Sender Failure Mapping

| Sender Answer | `failureCode` |
| --- | --- |
| `BILLING_SMS_INSUFFICIENT_CREDITS` | `credits` |
| `ADDRESS_INVALID` | `address` |
| Held by someone else | `held` |
| `FORBIDDEN`, `NOT_FOUND`, prepaid/saved authority denial | `authorization` |
| `PROVIDER_REJECTED`, `PROVIDER_FAILED`, `MESSAGE_TOO_LONG` | `rejected` |
| `EMAIL_MEDIA_REFUSED` | `media` |
| Stopped process stale claim | `interrupted` |
| Other | `sender` |

## Agent tools & source admission

- Files: `packages/runtime/src/builtin-clients-outbox-tools.ts`, `worker/src/run/pa-tools/clients-outbox-tool.ts`, `clients-outbox-read.ts`. `sharedAgentOnly` (no PA/global/customer wakes); writes refuse `read` role ([clients-meta-channels.md](clients-meta-channels.md#agents)).
- **Source admission (`assertOutboxSourcesShareable`, [requester-authority.md](disclosure-boundaries/requester-authority.md)):** Team-readable (`teamAudienceBeyondTeamReadable`: `type: standard` channel without `systemChannelType`/`dashboardId`, public project, `buildTeamReadableAgentWhere`) OR live requester reads every source right now. Assigned specialist (not returning lead) qualifies if approved job revision names destination `clients_outbox` with `destination.audience: team` + `clients_message_prepare`/`clients_message_revise` in `allowedActions`. Audits `disclosure.write_release`.
- **`clients_message_prepare`:** ≤25/call, ≤1,000/request; email needs subject, SMS ≤1,600 chars; optional `sendAt`, `inReplyToMessageId`, `planningToken`, `requestId`, `idempotencyKey`, `intentId`, `replacesItemId` + `expectedRevision`. `firstContactOnly`: tx-locked normalized primary address check across team channel (incl. skipped/sent). Unsubscribe/hard bounce checks cover To/Cc (legacy `failed_address` = primary only). First call posts `metadata.outboxRequestRef` (`OutboxRequestCard`, `GET /api/v1/comms/outbox/requests/:id`).
- **`clients_message_revise`:** Own requests in team, `with_agent` or versioned `to_review` draft, write role. `OutboxRevisionSchema`: `itemId` (or `replacesItemId`) + `expectedRevision`. Retry splits `replayed` vs `revised`.
- **`clients_outbox_read`:** `safe`, scheduled ok, withheld on customer/untrusted wakes (`outboxAgentReadableWhere`). Params: `view` (default `with_agent`), `requestId`, `conversationId`, `lifecycle`, `since`, `until`, `cursor` (`outboxPagePosition`), `limit` (1–100, default 25). `nextCursor` precedes the items in short previews; its time, ID and labelled checksum survive secret filtering. Each read rechecks access and refuses a cursor for another organisation, team, agent, list or filter set; history via `itemId`, `history: true`, `beforeVersion`, `version`. Returns `delivery`, `repliedAfter`, and (on `with_agent`) `requests` counts.

## API & MCP

Prefix `/api/v1/comms/outbox` (`requireMailMutationRequest`, `expectedRevision`, `OutboxError` / `OUTBOX_ERROR_CODES`):

| Route | Does |
| --- | --- |
| `GET summary` | Menu counts + waiting requests. |
| `GET items?view=&request=&conversationId=` | ≤500 oldest-first (`truncated` beyond). |
| `GET items/:id`, `GET requests/:id` | Single item; request card data. |
| `PATCH items/:id` | Save draft words while waiting. |
| `POST items/:id/{send,schedule}` | Send now or later (`sendAt`). |
| `POST items/:id/{unschedule,skip,restore}` | State transitions sending nothing. |
| `POST items/:id/send-back` | Note + `everyWaiting`. |
| `POST items/:id/seen` | Mark `contentVersion` seen. |
| `POST send-all` | Paced scheduling of the [confirmed versions](#send-all-confirmation) in `to_review` or `scheduled`. |

| Scope | Paired MCP Tools |
| --- | --- |
| `clients_read` | `nessie_clients_sales_stages_get`, `nessie_clients_conversation_sales_stage_get`, `nessie_clients_outbox_list`, `nessie_clients_outbox_email_senders_list`, `nessie_clients_outbox_tracking_get`, `nessie_clients_outbox_item_get`, `nessie_clients_outbox_summary`, `nessie_clients_outbox_request_get`, `nessie_clients_outbox_versions_list`, `nessie_clients_outbox_version_get` |
| `clients_write` | `nessie_clients_sales_stages_update`, `nessie_clients_conversation_sales_stage_update`, `nessie_clients_outbox_email_update`, `nessie_clients_outbox_tracking_set`, `nessie_clients_outbox_message_tracking_set`, `nessie_clients_outbox_update`, `nessie_clients_outbox_send_back`, `nessie_clients_outbox_skip`, `nessie_clients_outbox_restore`, `nessie_clients_outbox_unschedule`, `nessie_clients_outbox_followup_prepare` |
| `clients_send` | `nessie_clients_outbox_email_send`, `nessie_clients_outbox_sms_send` (rev, optional `sendAt`, mailbox grant for email) |
