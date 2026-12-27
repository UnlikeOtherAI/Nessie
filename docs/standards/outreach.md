# Outreach

**Scope:** Clients › Outreach sends one short message to many recipients on SMS, email, or WhatsApp (AWS End User Messaging Social senders only; Cloud API numbers in [clients-meta-channels.md](clients-meta-channels.md#whatsapp-business) never submit templates or send batches). Contracts: `packages/schemas/src/outreach*.ts`; logic: `packages/team-admin/src/outreach/`; worker: `worker/src/control/outreach/`; routes: `api/src/routes/comms/outreach*.ts`; facade: `admin/src/facades/comms/outreach.ts` (`customerCommsKeys.outreach`, `COMMS_OUTREACH_ROWS`/`OUTREACH_HOME_TABS` in `comms-menu.ts`).
**Gate:** `DATABASE_URL=… pnpm exec turbo run test:outreach --filter=@nessie/schemas --filter=@nessie/team-admin --filter=@nessie/worker --filter=@nessie/api --filter=@nessie/admin` (`outreach-email.test.ts`, `test/db/outreach-multi.test.ts`, `packages/team-admin/test/outreach-{stop-consent,unsubscribe}-db.test.ts`), `test:smoke:multi`. Local headless: `pnpm --filter @nessie/admin test:e2e:outreach`.

## Invariants

- **Tables:** `MessageTemplate`, `MessageTemplateVariant`, `OutreachBatch`, `OutreachRendering` (unmerged per-language text pinned to batch `revision`), `OutreachRecipient` (delivery record, never contact), `OutreachSendAuthorityEpoch` (append-only, immutable via trigger), `OutreachSettings`.
- **Team & locks:** Selected team boundary; `loadOutreachBatch` treats foreign-team batch as missing ([team-model.md](team-model.md#the-team-is-the-data-boundary)). Sending requires endpoint grant (org owners/admins have no bypass). Lock order: `lockOutreachBatch` first, recipient row after.
- **Lifecycle:** `draft` → `proposed` → `approved` (fixed audience; `scheduledFor` waits for `startScheduledOutreachBatch`) → `sending` ⇄ `paused` → `sent`. `cancelled` before `sent`; `rejected` on card cancel/expiry. Draft-only `updateOutreachBatch` (`expectedRevision`; any change except name drops recipients/renderings/estimate and bumps `revision`). Cancel while `sending` sets `cancelRequestedAt` (stops claims, refuses unstamped keys, lets in-flight finish; `finishOutreachBatchIfSettled` marks `cancelled` + rest `skipped: cancelled`).
- **Audience pass:** `beginOutreachAudience` / `nextOutreachAudienceStep` / `commitOutreachAudienceStep` read CRM in slices committed under batch lock. `audienceProgress.byUserId` binds reader (`admitOutreachBatch` requires presser read it and `outreachAudienceIsCurrent`); unattended runs store definition only. Skip counts (`OutreachSkippedSchema`): no usable address, duplicate, `restricted`, consent, hard stop, `tooRecent` (24h), `missingField`. Language: `CommsContactLanguagePolicy` else `sourceLanguage`. Cap: `OutreachSettings.maxRecipientsPerBatch` (500, `OUTREACH_AUDIENCE_TOO_LARGE`).
- **Merge fields:** `{{key}}` (`[a-z0-9_]`, `outreach-merge.ts`; bad → `OUTREACH_MERGE_FIELD_INVALID`). Reads live contact schema keys needed for recipient's selected wording (text, numbers, decimals, bools, dates, addresses, choice labels, names; multi-values ok; JSON/hours/money/refs excluded; missing/redacted/malformed/>500 chars → `missing_field`; native redaction never falls back to legacy summary aliases `company`/`display_name`/`email`/`lifecycle`/`name`/`owner`/`phone`). Outage pauses pass for retry.
- **Translation & merge:** `prepareOutreachRenderings` calls `OutreachTranslatePort` (`translateCommsText` under `sendableTranslationPolicy`, charged as caller, outside locks; writes only if unmoved; changed fields → `OUTREACH_TRANSLATION_FIELDS_CHANGED`; missing policy → `OUTREACH_TRANSLATION_UNAVAILABLE`). WhatsApp never translates (`skipped: no_approved_template`). `outreachMessageFor` is single merge. Marketing SMS appends `outreachOptOutLine` once (`OutreachSettings.smsOptOutLine`, else Nessie, else English).
- **Card & Send (`admitOutreachBatch`):** `outreachBatchPreview` + `estimateOutreachBatch` (`smsOutboundSegments` + `OutreachQuotePort`; email free; unratable = "priced when sent") → `outreachBatchCardBlocks` (`packages/schemas/src/outreach-card.ts`, `OUTREACH_CARD_ACTION_KEYS`, `OUTREACH_CARD_WORDS`; raw text, [agent-cards.md](agent-cards.md)).
- **Admission checks:** Atomically verifies (1) audience ready/current by presser (`OUTREACH_AUDIENCE_NOT_READY`); (2) current renderings (`OUTREACH_RENDERING_STALE`, except WhatsApp); (3) ≥1 sendable (`OUTREACH_NOBODY_TO_SEND_TO`); (4) `outreachSenderUsable` + `createOutreachSendAuthority` (`OUTREACH_NOT_AUTHORIZED`, appends epoch); (5) `sending` (`outreach-send:<batch>`) or `approved` (scheduled). `resumeOutreachBatch` appends `resume` epoch (`…:resume:<epoch>`). Worker validates `currentOutreachSendAuthority`.
- **Consent & STOP:** `marketing` requires CRM consent `confirmed` (`outreachConsentSkip`); `service` checks hard stops only. Marketing email adds `newsletterFooterLines` + `List-Unsubscribe` + `List-Unsubscribe-Post: List-Unsubscribe=One-Click` with `o:` token (`issueOutreachRecipientToken`, `outreachEmailCompliance`; missing origins/secret blocks marketing email). Unsubscribe `/api/newsletter/unsubscribe/:token` adds `NewsletterSuppression` (scope `all`) + queues `declined` consent (`unsubscribeOutreachRecipient`/`resubscribeOutreachRecipient`).
- **SMS opt-out:** `SmsOptOut` blocks all purposes; team-number STOP calls `queueSmsStopConsent` (queues `declined` email consent for linked CRM contact; personal excluded); START restores SMS only. Checked at audience AND claim.
- **Templates:** Team-owned, unique `nameKey`, variants per channel × language × `revision`. Post-submit edit creates `draft` revision (`outreachTemplateVariants` keeps newest `approved` sending). `parameterOrder` freezes positional order. WhatsApp batch requires template (CHECK + `OUTREACH_TEMPLATE_REQUIRED`).
- **Delivery jobs (`worker/src/control/outreach/`):** One `outreach.send` job/min (`outreach-send:<batch>:<epoch>:<minute>`, DB clock), ≤`OUTREACH_PACING` (`{ sms: 20, email: 20, whatsapp: 60 }` /min/batch; separate from newsletter). Checks stale claims, `reviveOutreachBatch`, active endpoint (`senderUnavailable` 10m), `currentOutreachSendAuthority` (`authorization`), `prepareSavedActorAuthority` (`unavailable` 10m / `denied` manual).
- **Row loop & bounds:** `claimOutreachRecipients` (`FOR UPDATE SKIP LOCKED`) → `outreachSecondLook` (fresh DeepCRM transport, no UI cache; outage releases + pauses, lost scope pauses `authorization`) → per-row tx (grant + authority + `stampOutreachSendKey` UUID → `CommsMessage.clientRequestId`) → send → `settleOutreachRecipient` (`CommsMessage.outreachRecipientId`). Stop starting rows **90 s** post-claim; `OUTREACH_LIMITS.staleClaimMs` = **4 min** (inside 5 min lock). `settleStaleOutreachClaims`: key with message → `unknown`, else `pending`.
- **Channel senders & sweep:** SMS uses `startCommsSmsConversation` / `sendCommsSmsReply` (held → `CONVERSATION_HELD`; agent uses `smsAgentPrepaidAuthority`, person uses `personSmsPrepaidAuthority`, [customer-billing.md](customer-billing.md)); email uses `startCommsEmailConversation` (presser's first email); WhatsApp returns `REPLY_UNAVAILABLE` (`senderUnavailable`; checks exact variant IDs). `outreachSettlementForAnswer` reads message under key (none → table; `failed` → release or failed, `TWILIO_21610` = stop; else `unknown`). 3 consecutive refusals → `providerLimit` (`newsletterPauseMs`, 5m–6h). `withSweepLock('outreach-sweep')` (1m) starts scheduled, revives waits, revives jobless sending (`…:<epoch>:revive:<ten minutes>`), settles paused stale claims.
- **Admin UI & doorways:** `/comms/outreach` (`OutreachHome`, `?tab=templates`), `/comms/outreach/batches/:id` (`BatchScreen`, `useBatchDraft`, `BatchReviewDialog` using `AgentCardBlocks`, `DeliveryProgress` + `RecipientsTable`), `/comms/outreach/templates/:templateId` (`CommsOutreachTemplatePage`, `variantGrid`, `Translate…`, `useTemplateWriter`). Doorways: `/comms/outreach?new=1&list=<id>`, `OutreachConversationChip` (`GET …/batches?conversationId=`), `NewsletterRecordBlock` (`GET …/batches?recordId=`) via `outreachBatchDoorwayWhere` (`doorways.ts`), `InsertTemplate` (`variantForConversation`, blocks Send while fields unresolved), `WhatsAppTemplatesLine`.

**New batches go out by SMS or email.** WhatsApp batches are not delivered yet (`channel-send.ts`), so
`createOutreachBatch` refuses a new one (`OUTREACH_CHANNEL_UNSUPPORTED`) for people and programs alike; batches
already stored on a WhatsApp channel are left as they are. No app offers a WhatsApp
channel for a new batch. **Submit for approval** shows only where `GET /api/v1/comms/endpoints` marks a channel
`canSubmitWhatsAppTemplate`: approval is configured, the channel is an active team template sender (which no app
flow creates), and the person manages it or is an organisation owner or admin. Web, iOS and Android read that field
alone.

## Settlement Table (`outreachSettlementFor`)

| Sender Answer | Recipient Row | Batch |
| --- | --- | --- |
| sent | `sent` + message/conversation | — |
| `DELIVERY_UNKNOWN` or unknown code | `unknown` (never resent) | — |
| `PROVIDER_REJECTED` + `TWILIO_21610` | `skipped: opted_out` | — |
| `PROVIDER_REJECTED` (other) | `failed` (provider code) | — |
| `ADDRESS_INVALID` | `skipped: no_address` | — |
| `BILLING_SMS_INSUFFICIENT_CREDITS` | `pending` | `paused: credits` (manual Resume) |
| `PREPAID_*`, `REPLY_UNAVAILABLE`, `NEEDS_REAUTHORIZATION`, `CAPABILITY_UNSUPPORTED`, `NOT_FOUND`, `SENDER_FAULT` | `pending` | `paused: senderUnavailable` (10m) |
| `FORBIDDEN` | `pending` | `paused: authorization` (manual Resume) |
| `CONVERSATION_CHANGED`, `REPLY_LIMIT_REACHED` | `pending` | — |

New pre-dispatch codes belong in `OUTREACH_RELEASE_CODES` (else settle `unknown`). Auto-revive: `providerLimit`, `senderUnavailable`. Manual Resume: `credits`, `authorization`.

## Agent tools

- `clients_batch_propose` & `clients_template_list` (`packages/runtime/src/builtin-clients-outreach-tools.ts`, `worker/src/run/pa-tools/clients-batch-tool.ts`): withheld from channel-less agents & customer wakes (`clientsReplyRunHolds`).
- **Propose sends nothing:** Creates `proposed` batch (`createOutreachBatch`) + `clients.batch.send` approval (`createApprovalRequestOnce` keyed on run/tool call; `openApprovalCard`, no `toolName`, approver = live requester if manager else first live manager via `clientsBatchApprover` / `clientsReplyApprover` `managersOnly`). Replay returns existing; failed approval deletes batch.
- **Gate & context:** `clients-batch-gate.ts` claims `{ escalate: false }` (no duplicate `tool.invoke` card, no standing send-as-you). `OutreachBatchApprovalContextSchema`: `{ batchId, teamId, reviewedRevision? }`, `preview` (null if unreviewed), `headline`/`audience` (`OUTREACH_CARD_WORDS`; message holds title + count only).
- **Audience & sources:** Live plain `recipients` evaluated/rendered/priced (segments only); list/CRM/translate or unattended stores definition only. `assertBatchSourcesShareable` ([requester-authority.md](disclosure-boundaries/requester-authority.md)): team-readable or readable by live requester now (unattended: team-only). `translate: true` requires enabled `CommsTranslationPolicy`. `clients_template_list` calls `listMessageTemplates`.
- **Management & read tools:** `clients_outreach_manage` / `clients_template_manage` (separate Zod schemas; no Send/Resume; internal Clients transport; PA home DM or shared agent with grant + bound project conv; refuses schedules/customer wakes; keeps requester-authority guard for shared writes). `clients_outreach_read` (`builtin-clients-read-tools.ts` / `clients-outreach-read.ts`): `safe`, scheduled ok, withheld on customer/untrusted wakes; `batch_list`, `batch_get`, `recipients_list`, `settings_get` via `outreachAgentBatchWhere`.

## WhatsApp approval

- AWS End User Messaging Social only (`WhatsAppTemplateClient`, `api/src/services/comms/whatsapp-templates/`). Env: `NESSIE_WHATSAPP_AWS_REGION`, `NESSIE_WHATSAPP_SNS_TOPIC_ARN`, optional `NESSIE_WHATSAPP_AWS_ACCESS_KEY_ID` + `NESSIE_WHATSAPP_AWS_SECRET_ACCESS_KEY` (partial disables). `CommsEndpoint.externalAccountId` = AWS phone number id.
- **Submit:** `POST /api/v1/comms/outreach/templates/:id/variants/:variantId/submit` (`{ category, endpointId? }`, `OutreachWhatsAppSubmitSchema`). Draft WhatsApp only (`OUTREACH_VARIANT_NOT_SUBMITTABLE`); managed active channel (`OUTREACH_NOT_AUTHORIZED`). Fields → `{{1}}`, `{{2}}` (frozen `parameterOrder`, label as example). Name `nessie_<variant id>`; `providerTemplateId` `<business account>/<Meta template id>`. Errors: `OUTREACH_WHATSAPP_SUBMIT_FAILED` (keeps draft), `OUTREACH_WHATSAPP_UNAVAILABLE`.
- **Events & poll:** `POST /api/comms/outreach/whatsapp/events` verifies SNS (`verifySnsMessage`: host-pinned cert, canonical string, topic; SDK confirm only); parses `message_template_status_update` in `whatsAppWebhookEntry` (`whatsAppTemplateEvents`); non-2xx retries. Poll every 1m claims ≤25 `submitted`/`paused` variants untouched >10m (`SKIP LOCKED`, `pollWhatsAppTemplates`).
- **State machine:** `approvalStateForProvider` → `nextApprovalState` (conditional from prior state; race moves ≤once). Draft/SMS/email never move; `disabled` terminal; rejected appealable; paused reinstatable. Sets `decidedAt`, `rejectionReason`.

## API & Paired MCP

Prefix `/api/v1/comms/outreach` (live selected-team member, permitted origin for writes; unauthorized → `403 FORBIDDEN`, else `OutreachError`):

| Route | Who |
| --- | --- |
| `GET batches`, `GET batches/:id`, `GET batches/:id/recipients`, `GET templates`, `GET templates/:id`, `GET settings` | Any member |
| `POST batches`, `PATCH batches/:id` | Channel manager, org owner/admin |
| `POST batches/:id/review`, `POST batches/:id/cancel` | Above or channel responder |
| `POST batches/:id/send`, `POST batches/:id/resume` | Responder or manager grant |
| `POST templates`, `PATCH templates/:id`, `PUT templates/:id/variants`, `POST templates/:id/variants/translate`, `PATCH settings` | Any-channel manager, org owner/admin |

- Web batch setup displays the last confirmed batch plus unsaved edits. A revision conflict refreshes that batch before offering Retry. Retrying the refused fields leaves other fields on the refreshed version. Each response clears only the edits it covered.
- New batch keeps the linked list ID and first sender through refreshes. Each failed read has its own retry. Show channel setup only after a successful empty read. Template choices are channel-specific, so previous results cannot stand in during a channel change. A draft needs its list and any selected template read before Review. A batch for named records or addresses does not depend on the lists query.
- **Review & Send:** `POST …/review` returns `OutreachBatchReviewResultSchema` under batch lock (`crm:<attr>` fills `company`/`lifecycle`/`owner`/`email`/`phone`/`name`, else `missing_field`). Starting audience read bumps revision; SMS marketing renderings bake in opt-out text.
- **Approval effect (`clients.batch.send`):** `OutreachApprovalCard` (`useOutreachReview`, `OutreachPreviewBlocks`). `POST /api/v1/workflows/approvals/:id/resolve` requires `outreachReview: { expectedRevision }`. `runOutreachBatchSendEffect` admits exact revision under batch lock (no post-approval read/translate). Errors: `OUTREACH_RENDERING_STALE`, `OUTREACH_REVISION_CONFLICT`, `OUTREACH_NOT_AUTHORIZED`, `APPROVER_REQUIRED` (paired program). Cancel/expiry calls `rejectOutreachBatchForApproval`.
- **Paired MCP (`/mcp`):** `nessie_clients_outreach_*` (batch list/get/create/update/review/send/cancel/resume, recipients, settings) & `nessie_clients_template_*` (list/get/create/update, variant save/translate, WhatsApp submit). Scopes: `clients_read`, `clients_write` (prep/review), `clients_send` (send/resume). Cannot approve human-only cards.
