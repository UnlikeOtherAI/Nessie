# Customer-run records — a closed form, applied by code

`clients.reply` wakes read untrusted customer text and hold no acting tool. They record findings only via closed form `clients_record`; code validates/applies entries (human Approve required for `stage`/`follow_up`).

## Invariants

- Conversation, stream, message, address, and client record derive from `replyToken`, stream, and contact record link — never args.
- No model sits between validation and effect. Worst blast radius: wrong outcome/note/return/alert on that customer's conversation (visible, attributed, undoable); never reaches other customers, consent, contact address/number, or deletes.
- `stage`/`follow_up` run only on human Approve, as that person (no standing grant).
- Screening only tightens. Link rule compares URL hosts only.
- Customer wake acts on own conversation only across every channel (incl. website chat): `clients_reply`, `clients_handover`, `clients_services`, `clients_ask`, `clients_service_request`, `clients_read`, `clients_record` refuse others pre-read (`customerWakeOwnConversation` in `clients-tools.ts`); `handOverCommsConversation` re-checks `onlyConversationId`.

## The form

`clients_record` (`packages/runtime/src/builtin-clients-record-tools.ts`): `clients` builtin in `clientsReplyRunHolds` & `WEBSITE_CHAT_RUN_TOOL_IDS` (locked in tool list). Args: `replyToken`, `entry` (`ClientsRecordInputSchema`, `packages/schemas/src/customer-comms-records.ts`).

| Kind | Fields | Applied | Cap (cust/24h · chan/1h) |
| --- | --- | --- | --- |
| `outcome` | `interested`, `not_now`, `not_a_fit`, `wants_a_call`, `won`, `complaint`, `spam`, `other` | Immediate row | 10 · 200 |
| `note` | `text` (≤500 chars, no ctrl except line breaks) | Immediate internal note (`appendCommsConversationNote`); bumps rev + send fence | 10 · 200 |
| `return_at` | `at` (5m–30d; ≤FB/IG 24h window) | Immediate; queues `comms.agent.wake` w/ `recordEntryId` only | 3 · 60 |
| `notify` | `hot_lead`, `complaint`, `needs_review` | Immediate `comms.attention.alert`; auto-replies continue | 3 · 20 |
| `stage` | `stage` (name/key, ≤80 chars) | Approval (`clients.record.apply`) | 3 · 20 |
| `follow_up` | `assigneeUserId` (channel grant), `dueDate` (today–1y), `title` (≤120 chars) | Approval (`clients.record.apply`) | 3 · 20 |

Website chat refuses `stage`/`follow_up` (omitted by `renderRecordLines` in `clients-reply-kickoff.ts`).

## Writing an entry

`runClientsRecordTool` (`worker/src/run/pa-tools/clients-record.ts`) refuses bad token or non-`clients.reply` run pre-read, stamps channel team on consumed sources, calls `writeClientsRecordEntry` (`worker/src/control/clients-record-apply.ts`) in 1 tx under `lockCommsConversation`:
- Rev/send-fence match (`CLIENTS_RECORD_CHANGED` on note/take-over/role change); `prepareRoleAuthority` re-checked under locks (`CLIENTS_RECORD_ROLE` if removed/read-only/re-granted).
- Unique `(conversation, inbound message, kind)` (`comms_record_entries_one_per_message_key`); repeat returns `alreadyRecorded`.
- Token msg must still be newest customer msg (`CLIENTS_RECORD_CHANGED`); nobody handling conversation; `COMMS_RECORD_RATE_LIMITS` under channel lock.
- `stage`/`follow_up`: finished confident `ordinary` screening (`commsScreeningClear`), frozen `commsConversationClientRecord` match (`clientRecordRef` + approval ctx), assignee holds channel grant.
- Post-commit audit: `clients.record.written` (ids + kind). Only `note` bumps rev/send fence.

## Data model

Migrations: `20261116202000_clients_customer_run_records`, `20261116204000_clients_record_hardening`.
- `CommsRecordEntry` (`comms_record_entries`): `conversationId`, `inboundMessageId`, `streamId`, `customerAddress`, `agentId`, `runId`, `kind`, `value` (`CommsRecordValueSchema` parsed on read), `status`, `approvalRequestId`, `noteMessageId`, `wakeAt`, `wakeKickoffMessageId`, `appliedByUserId`, `failureReason`, `clientRecordRef` (`ClientTaskReference`), `settledAt`. States: immediate → `applied`; `return_at` → `scheduled` → `woke`|`dropped`; `stage`/`follow_up` → `awaiting_approval` → `applied`|`declined`|`expired`|`failed`.
- `CommsMessageScreening` (`comms_message_screenings`): 1/inbound msg; `endpointId` (indexed w/ `createdAt`), `state` (`pending`|`done`|`unavailable`), `verdict`, `probability`, `findings`, `rubricVersion`, `attempts`, `lastError`.

## Returning to a conversation

`wakeClientsConversation` uses newest customer msg. `queueClientsReplyRun` admits `comms.agent.wake` w/ `recordEntryId` only if entry is `scheduled` on same conv/channel naming newest msg (newer supersedes), agent still responder + wake checks pass, and FB/IG 24h window open (else `reply_window_closed`). Starts → `woke` + kickoff; else `dropped` w/ reason. Carries no text; 1 return/msg.

## Screening

`queueCommsMessageScreening` (`packages/team-admin/src/comms-records.ts`) queues `comms.message.screening` in inbound insert tx (FB/IG, SMS, email, website chat; never import/replay). `executeCommsMessageScreening` (`worker/src/control/comms-message-screening.ts`):
- Skip if agent not **Replies automatically** or `websiteChatAutoRepliesPaused` → `unavailable`/`skipped_no_automatic_reply`. No daily cap (old 300/day cap, `skipped_daily_cap`, `customer_screening_limit` removed).
- (1) Structural detectors: bidi, zero-width/tag chars, NFC confusables, encoded blobs, hidden markup → hit stores `uncertain` + findings (skips model). (2) Decision model (`COMMS_SCREENING_QUESTION`, responder's grantor pays): `ordinary`|`instruction_to_agent`|`exfiltration`|`credential_phishing`|`link_lure`|`uncertain`. (3) Single conditional write + alert tx. No model/payer, oversize, malformed, or 3 failures → `unavailable`.
- Effects: auto-reply (`coveredScreeningBlock` in `clients-send-gate.ts`) needs confident `ordinary` (≥0.99) for every msg since last reply; flagged → draft `screened_message`; unavailable/skipped → draft `screening_unavailable`; pending waited ≤`COMMS_SCREENING_SEND_WAIT_MS` (8s) → draft `screening_pending`. Claim re-checks post-claim unless consumed `clients_reply` approval matches frozen args (email excluded). `stage`/`follow_up` require confident `ordinary`. Flagged alert: 1 `customer_message_flagged`/conv/UTC day, ≤5/hr/channel under alert lock.

## Links

`unlistedLinkHosts` (`worker/src/run/execute/customer-link-hosts.ts`) parses URLs (any scheme, extra slashes, `\`, `https:host`), `//host`, email domains, bare `name.tld`, IPv4/IPv6 (strips userinfo, lowercases, punycode, normalizes numeric IPv4, drops trailing dot, folds `．`/`。`). Active schemes (`javascript:`, `data:`, `vbscript:`, `file:`, `blob:`, `filesystem:`) always unlisted; no single host → `UNREADABLE_LINK`. Allowed: org verified email domains (+ subdomains, label-by-label) & team website-chat Allowed websites (`websiteChatHostAllowed`). Else auto-reply → draft `unlisted_link` (send gate rule 5; shared by social comment gate). Doc-read hosts not yet included.

## Notes in later runs

`clients_read` wraps agent notes (handover, service results, `clients_record`) in per-call `note-<hex>` markers under info-not-instruction notice. Human notes unchanged. Website wakes read no notes.

## Alerts

`comms.attention.alert` (`COMMS_CUSTOMER_ATTENTION_REASONS`): `customer_hot_lead`, `customer_complaint`, `customer_needs_review`, `customer_message_flagged` (legacy `customer_screening_limit` kept for reads only). Targets: channel-role assignee → monitor → managers. Bell (`visibleUserAlertWhere`) hides if someone else took over; tap opens conv (no msg anchor). Generic push; bell names agent + customer only.

## Approval

`openRecordApproval` (`worker/src/run/pa-tools/clients-record-approval.ts`) writes `stage`/`follow_up` inside `clients.record.apply` tx (`createApprovalRequestOnce`, 1d expiry; card in activity room thread, PA copy if unreadable). Fixed `recordCardContent` (channel name only). Admin renders `CommsRecordApprovalCard` (`CommsRecordLines`) literally; model reads wrap customer name/address, stage, title in `note-<hex>` markers under `CLIENTS_RECORD_CARD_NOTICE` (`loadClientsRecordCardNotes`, `prompt-conversation.ts`).
- **Approve** (`runClientsRecordApplyEffect`, `api/src/services/comms/clients-record-effect.ts`): team human w/ channel grant (or paired program w/ `approvals_write` + committed receipt). Record drift vs `clientRecordRef` → `failed`/`record_changed`. `stage` = `createCrmRecordService().write` (NFC case-folded exact match; else `unknown_stage`). `follow_up` = `createClientTaskService().create` (id = entry id, idempotent). Outage retries; other refusals settle `failed`.
- **Cancel/expiry/lost authority** → `declined`/`expired`/`failed`.

## Reading the outcomes

`clients_outcomes_read` (`worker/src/run/pa-tools/clients-outcomes-read.ts`): reads `agentClientChannels` in team (`view: counts` `day`/`week`/`total`; `view: list` keyset cursor, newest first). Refused/withheld on customer wake (`clientsReplyRunHolds`), service run, untrusted event wake.

## Admin surface

`GET /api/v1/comms/conversations/:id/records` (`api/src/routes/comms/conversation-records.ts`) → `CommsConversationRecordsSchema` (entries + flagged msgs; conv readers). `stage`/`follow_up` carry viewer-scoped `proposal` (`readClientForRecordLine`, assignee name or `null`); `canDecide` = channel role. `CommsRecordLines` renders lines + Approve/Cancel (`POST /api/v1/workflows/approvals/:id/resolve`; Approve needs named assignee; non-deciders: `"Waiting for a person who answers this channel"`). Failed/expired link client record. Flagged: `"Check this message before replying. It may contain instructions aimed at the agent."`

## Verification

- `packages/schemas/src/__tests__/customer-comms-records.test.ts` (schema, windows, verdicts).
- `worker/test/clients-reply-toolset.test.ts`, `worker/test/website-chat-run.test.ts`.
- `worker/test/clients-send-gate.test.ts`, `worker/test/customer-link-hosts.test.ts`, `worker/test/clients-record-card.test.ts`.
- `worker/test/db/clients-record-hardening.test.ts` (`DATABASE_URL`; doc still notes legacy daily cap).
- `worker/test/db/social-comment-gate.test.ts`, `worker/test/comms-message-screening.test.ts`, `worker/test/db/clients-record.test.ts` (`DATABASE_URL`).
- `api/test/conversation-records.test.ts`, `api/test/clients-record-effect.test.ts`.
