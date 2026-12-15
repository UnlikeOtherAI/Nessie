# Batch send and message templates — design

Status: approved 2026-11-03; being built. Code names are from `main` at `ed097f87de`.

## 1. The problem

An agent reaches customers one message at a time. `clients_text` sends one SMS
and every first text is its own approval card (`clients-text-gate.ts`, capped by
`CLIENTS_AGENT_REPLY_CAPS` 8/hour, 30/day per conversation); `clients_reply`,
`email_send` and `mailbox_send` each need a person's Send
(`clients-send-gate.ts`, `email-send-gate.ts`). "Text these 40 pubs this offer"
or "tell everyone booked Saturday the room is closed, in their own language" is
forty cards, forty presses, no record that they were one thing, and no reusable
wording. Newsletter already sends one email to a whole list exactly once per
recipient, but it is an email design (Puck document) to a list, not a short
message to people on an SMS, email or WhatsApp *channel*, and its send is not a
Clients conversation, so a reply does not thread.

WhatsApp is coming (AWS End User Messaging Social). Business-initiated WhatsApp
outside the 24-hour window needs a Meta-approved template, so template approval
state has to exist before the channel does.

## 2. Recommended design in one paragraph

An **outreach batch** is one message, to one audience, on one Clients channel,
approved **once** by a person, delivered as **one ordinary Clients conversation
message per recipient** through the channel's existing start-conversation sender
(`startCommsSmsConversation` today; the email and WhatsApp equivalents), so a
reply lands where every other reply lands. The batch borrows the newsletter's
delivery discipline — recipient rows, `SKIP LOCKED` claims, minute-keyed jobs,
stale-claim horizon, unknown-outcome fencing, pause/revive, consent and
suppression read twice — by **sharing its functions, not its tables**: a
newsletter is a document to a list; a batch is a conversation opener to people.
A **message template** is a team-owned short message with named merge fields and
per-channel, per-language variants; a WhatsApp variant additionally carries the
provider's approval state and is the only thing a WhatsApp batch may send
outside the window.

## 3. Data model (Prisma, `api/prisma/schema.prisma`)

```prisma
model MessageTemplate {
  id, organizationId, teamId
  name            String          // unique per team, case-insensitive
  purpose         String          // marketing | service  (CHECK)
  /// [{ key, label, source: 'crm:<attribute>' | 'contact:first_name' | 'custom' }]
  mergeFields     Json
  defaultLanguage String          // BCP 47
  createdByUserId String?
  archivedAt      DateTime?
  variants        MessageTemplateVariant[]
  @@unique([teamId, name])
}

model MessageTemplateVariant {
  id, templateId
  channel          String  // sms | email | whatsapp  (CommsEndpointProvider subset)
  language         String
  subject          String? // email only
  body             String  // "{{first_name}}, …"; sms ≤ 1,600 chars
  revision         Int
  /// WhatsApp only: not_required | draft | submitted | approved | rejected | paused | disabled
  approvalState    String  @default("not_required")
  providerTemplateId String?   // Meta/AWS template name+id
  providerCategory   String?   // utility | marketing | authentication
  /// Named field → positional {{n}} order Meta was given; fixed at submission.
  parameterOrder   String[]
  submittedAt, decidedAt DateTime?
  rejectionReason  String?
  @@unique([templateId, channel, language])
}

model OutreachBatch {
  id, organizationId, teamId
  name             String
  endpointId       String   // the CommsEndpoint it goes out from
  channel          String   // denormalised provider, CHECK
  purpose          String   // marketing | service
  templateId       String?  // null = ad-hoc body below
  templateRevision Int?
  sourceLanguage   String
  subject          String?
  body             String   // what the agent/person wrote, with {{fields}}
  translate        Boolean  // per-recipient language, via the team translation policy
  /// { kind: 'list', listId } | { kind: 'records', refs: [{authorityId, providerRecordId}] } | { kind: 'addresses', items: [{to, fields}] }
  audience         Json
  audienceState    String   // none | resolving | ready   (as NewsletterCampaign)
  audienceProgress Json?    // byUserId, skipped: { optedOut, declined, notConfirmed, noAddress, duplicate, restricted, tooRecent, noApprovedTemplate }
  status           String   // draft | proposed | approved | sending | paused | sent | cancelled | rejected
  scheduledFor     DateTime?
  proposedByAgentId String?
  proposedInRunId   String?
  approvalId        String? // ApprovalRequest that admitted it
  currentAuthorityId String? → OutreachSendAuthorityEpoch   // same shape as NewsletterSendAuthorityEpoch
  pausedUntil      DateTime?; pauseReason String?   // providerLimit | senderUnavailable | credits | authorization
  cancelRequestedAt DateTime?
  estimate         Json?    // { recipients, segments, credits, currency, translations, byCountry[] }
  recipientCount, sentCount, failedCount, unknownCount, skippedCount, repliedCount Int
  sentAt, completedAt
  renderings       OutreachRendering[]; recipients OutreachRecipient[]
  @@index([organizationId, teamId, status, createdAt]); @@index([status, scheduledFor])
}

/// One rendered message per (batch, language): the text the approver saw.
model OutreachRendering {
  batchId, language
  subject String?; body String   // merge fields still unmerged
  translatedFromRevision Int
  @@id([batchId, language])
}

/// One person one batch goes to — the delivery record, not a contact.
model OutreachRecipient {
  id, batchId, organizationId, teamId
  authorityId String?; providerRecordId String?   // CRM reference (null for 'addresses')
  contactId   String?                             // CommsContact, when one exists
  address     String                              // E.164 or lowercased email, as sent on the day
  name        String
  language    String                              // resolved; names the rendering used
  fields      Json                                // merged values, for the audit and the preview
  state       String   // pending | sending | sent | unknown | failed | skipped
  skipReason  String?
  claimedAt   DateTime?
  /// = CommsMessage.clientRequestId; written under the claim before the send. Presence = "may have left".
  sendKey     String?  @unique
  messageId   String?  @unique → CommsMessage; conversationId String?
  failure     String?
  sentAt      DateTime?
  @@unique([batchId, address]); @@index([batchId, state, id])
}

model OutreachSettings { teamId @id; smsOptOutLine Json /* per language */; maxRecipientsPerBatch Int }
```

As built (PR 1), where the sketch above moved: variants are unique per
`(template, channel, language, revision)` so an approved WhatsApp revision
keeps sending while its successor is reviewed; a template's name is unique
through `nameKey`; the batch carries `revision`, `fields`, `createdByUserId`
and `approvedByUserId` and drops `templateRevision` (a rendering names its
`variantId`); `sendKey` is a fresh UUID per claim, because
`CommsMessage.clientRequestId` is a UUID and a released row needs a new key.
[The standard](../standards/outreach.md) is the model as it is.

`CommsMessage` gains `outreachRecipientId String? @unique` so a conversation
knows which batch opened it, and `SmsOptOut` stays the SMS stop list (keyed by
number). Nothing here stores a person: the CRM owns identity and consent
(`NEWSLETTER_CONSENT_DEEPCRM_ATTRIBUTES` are the one marketing-consent fact).

## 4. Lifecycle

`draft` → `proposed` (agent, or a person pressing Review) → `approved` (card
pressed; audience fixed) → `sending` ⇄ `paused` → `sent`; `cancelled` from any
pre-terminal state; `rejected` when the card is cancelled or expires. A
`scheduledFor` batch waits in `approved` and is started by the sweep with a
conditional update, as `returnScheduledNewsletterToDraft`'s counterpart does for
newsletters, requiring the approver still to be a member.

## 5. How an agent proposes and a person approves

**Tool** `clients_batch_propose` in `packages/runtime/src/builtin-clients-tools.ts`
(`category: 'clients'`, `sharedAgentOnly`, `requiresLiveRequester: false`,
`safe: false`, `requiresApproval: true`). Schema:

```ts
{ endpointId?: string, purpose: 'marketing'|'service', name: string,
  templateId?: string, subject?: string, body?: string,   // one of template|body
  sourceLanguage?: string, translate?: boolean,
  audience: { listId } | { recordIds: string[] } | { recipients: [{ to, name?, fields? }] },
  fields?: Record<string,string>,                          // batch-wide merge values
  scheduledFor?: string }
```

A companion `clients_template_list` (safe, read-only) lets the agent pick a
template; it mirrors `GET /api/comms/outreach/templates`.

The tool **creates** the batch as `proposed` through `createOutreachBatch`
(`packages/team-admin/src/outreach/batch.ts`): parses the body, renders one
`OutreachRendering` per language the audience needs (translation through
`translateCommsText`, `api/src/services/comms/translation.ts`, under the team's
`sendableTranslationPolicy`; a batch that asks to translate on a team without a
policy is refused `TRANSLATION_DISABLED`), estimates cost, and resolves the
audience **as a person**: the run's live requester when there is one
(`beginOutreachAudience`, a channel-neutral copy of `beginNewsletterAudience`
that reads the list or the records in bounded slices and also looks up the
`CommsContact` for each address to take its `CommsContactLanguagePolicy`). A
run with no live person stores the definition only; the approver's press
resolves it as them, exactly as a colleague pressing a newsletter's Send does.

**One card.** The tool call is gated structurally by a new
`clients-batch-gate.ts` beside `clients-text-gate.ts`: approver = the channel's
manager via `clientsReplyApprover`, placed by `postApprovalCards`
(`packages/team-admin/src/approval-card.ts`) in the origin thread and that
approver's Personal Assistant conversation. Its action is a new
`ApprovalAction` `clients.batch.send` in `packages/schemas/src/approval-records.ts`,
an *effect-bearing* approval whose effect (`approval-effects.ts`) calls
`admitOutreachBatch` as the presser. The card body is the closed block
vocabulary from `outreachBatchCardBlocks(preview)`
(`packages/schemas/src/outreach-card.ts`), the same function the admin's review
dialog renders from:

- `fields`: channel and number, purpose, **N recipients**, excluded — opted
  out / declined marketing / consent not confirmed / no number / duplicates /
  not readable by you / messaged in the last 24 h / no approved WhatsApp
  template — each with a count, schedule;
- one `details` block per language: "Czech (12)" with the sample rendered for
  its first recipient, merge fields filled;
- `fields`: cost estimate — segments × per-country quote (the SMS quote path
  the Clients SMS screens already use), translations charged to the team's
  Ledger credits, email free;
- buttons **Send** / **Cancel** (the spec's two, no third).

Pressing Send runs `admitOutreachBatch` in one transaction: audience `ready`
and read by the presser (else `OUTREACH_AUDIENCE_NOT_READY`, re-read as them),
sender usable by the presser (`listNewsletterSenders`'s rule generalised to
`outreachSenderUsable`: active endpoint of the selected team, presser granted on
it, sending switched on), WhatsApp variants `approved` for every language or
those recipients skipped, appends an `OutreachSendAuthorityEpoch` holding the
presser's captured `actorContext`, sets `sending`, enqueues `outreach-send:<id>`.
A person-made batch takes the same path from the batch page's Send dialog.

## 6. Delivery worker (`worker/src/control/outreach/`)

Mirrors `worker/src/control/newsletter/{register,send-batch,pacing,sweep}.ts`
and shares what is channel-neutral by moving it into `@nessie/team-admin`
`outreach/claims.ts` (the newsletter keeps calling its own until a follow-up
refactor; the newsletter's 654/657/663 migrations are not touched).

- **Claim.** `claimOutreachRecipients(batchId, limit, epochId)`: `FOR UPDATE
  SKIP LOCKED` over `pending` rows with `send_key IS NULL AND claimed_at IS
  NULL`, only while the batch is `sending`, not paused, `cancel_requested_at IS
  NULL` and the epoch is current. Rows → `sending`.
- **Second look.** Each claimed row is re-checked against `SmsOptOut` (SMS),
  `newsletterSkippedEmails` (email), CRM `declined` for marketing, and the
  per-address 24-hour outreach guard; a hit is settled `skipped`, never sent.
- **Send = the channel's own sender.** Write `sendKey = outreach:<recipientId>`
  under the claim (the write is the "still mine?" question, as the newsletter's
  Message-ID write is), then call `startCommsSmsConversation` with
  `idempotencyKey: sendKey`, `author: { kind: 'agent' | 'user' }` from the
  epoch, the merged body, and the batch epoch's prepaid authority
  (`smsAgentPrepaidAuthority` / the presser's standing, `reserve` per message
  — the money is taken where every text's is). Email calls
  `startCommsEmailConversation` (lifted from `api/src/services/comms/email-start.ts`
  `startHumanEmailConversation` into team-admin so the worker can call it);
  WhatsApp calls the future `startCommsWhatsAppConversation` with
  `providerTemplateId` + positional parameters from `parameterOrder`.
- **Settle from the answer.** Sent → `sent`, `messageId`, `conversationId`;
  `DELIVERY_UNKNOWN` → `unknown` and **never again**; `PROVIDER_REJECTED` →
  `failed` with code; Twilio 21610 → `skipped: opted_out` (the sender already
  upserts `SmsOptOut`); `BILLING_SMS_INSUFFICIENT_CREDITS` → row back to
  `pending`, batch `paused: credits` (resumed by a person topping up and
  pressing Resume); `PREPAID_AUTHORIZATION_REQUIRED`, inactive endpoint,
  mailbox refusing sign-in → `paused: senderUnavailable`, looked at every ten
  minutes. Three consecutive provider refusals pause as `providerLimit` with the
  newsletter's growing wait. Later Twilio status callbacks keep settling
  `CommsMessage.deliveryState` through `settleSmsProviderStatus`; the report
  reads delivered/failed from the message, never a second copy.
- **Stale claims.** A row claimed past the horizon (4 min, inside the queue's
  5-min lock): with a `sendKey` and a `CommsMessage` under it → `unknown`;
  without → back to `pending`.
- **Pacing.** `OUTREACH_PACING = { sms: 20, email: 20, whatsapp: 60 }` per
  minute per batch; jobs named `outreach-send:<batch>:<minute>` so replicas,
  retries and sweeps collapse to one job; a revival job
  `outreach-send:<batch>:revive:<10 min>` for a `sending` batch with no live
  job, found by its jobs, under `withSweepLock`.
- **Cancel mid-batch.** `POST …/batches/:id/cancel` sets `cancelRequestedAt`;
  claims stop at once, in-flight rows finish and settle, the next job marks
  `cancelled` with counts. Nothing already handed to a provider is recalled.
- Every enqueue carries an idempotency key, no module state, each job
  resumable (horizontal-scaling invariants 2–4).

## 7. Merge fields and per-recipient translation

Merge syntax is `{{key}}`, the same brace style as `EmailSignatureTemplate`'s
`{KEY}` but doubled so a template can quote a signature field verbatim. Sources:
`contact:first_name|name`, `crm:<attribute>` (read in the audience pass as the
person), `custom` (batch `fields` or `recipients[].fields`). A missing value
fails the recipient as `skipped: missing_field` rather than sending "Dear ,".

Translation is **per language, before approval**: the batch body is translated
once per needed language with merge fields preserved (the prompt in
`translation.ts` already keeps identifiers and whitespace), stored as
`OutreachRendering`, shown on the card, and merged per recipient at send. Forty
recipients in three languages cost three translations, and the approver has
seen every text that will go out. Language resolution: contact
`preferredLanguage` → first of `languages` → the batch's `sourceLanguage`.
WhatsApp never translates at send: each language is its own approved variant.

## 8. Consent, opt-out, STOP

- `purpose` is the compliance switch. **Marketing** (PECR/GDPR): excludes CRM
  `declined` and `not_confirmed`; every SMS carries the team's one opt-out line
  (`OutreachSettings.smsOptOutLine`, "Reply STOP to opt out" in the recipient's
  language) appended once; every email carries `List-Unsubscribe` and the
  newsletter's unsubscribe footer with a token (`newsletter-tokens.ts`, prefix
  `o:`), landing on `NewsletterSuppression` scope `all` and the `declined`
  consent write (`enqueueNewsletterConsentWrite`). **Service** messages exclude
  only hard stops.
- **STOP is a hard stop on that number for every purpose.** Twilio's
  Advanced Opt-Out already upserts `SmsOptOut` in
  `packages/team-admin/src/sms-receipt-processing.ts`; this design adds one
  line there: when the number resolves to a CRM record, queue the `declined`
  consent write with source `sms_stop`, so the CRM's one fact covers email too.
  START reverses the SMS stop and does not touch consent.
- Suppression is checked at audience time and again at claim, as the
  newsletter does, so a STOP between approval and the send is honoured.

## 9. Costs

The estimate on the card is `smsSegmentCount(rendered)` (GSM-7/UCS-2, the
provider contract's segment rule) × the per-country customer price from the
existing SMS quote path, plus `translations × Ledger rate`. The charge is real
per message through the prepaid `reserve` the sender already does; insufficient
credit pauses the batch rather than failing recipients. The report shows
estimate against charged.

## 10. Replies

Each sent recipient is a `CommsMessage` in a `CommsConversation` on the channel
(new, or the existing one for that number, as `startCommsSmsConversation`
decides). Replies therefore arrive in Clients Inbox as any reply does and wake
whatever agent the channel grants, under the existing `clients-send-gate.ts`
rules. The message's `outreachRecipientId` lets the conversation header show a
chip "Sent in: Saturday closure" linking to the batch report, and lets the
report count `repliedCount` from inbound messages after `sentAt`.

## 11. Templates

Team-owned (`teamId`, every member reads, channel managers and org owners/admins
write — `canModifyProject`'s equal-rights rule, not ownership). One template,
many variants: channel × language. Email variants have a subject; SMS variants
are checked for length; WhatsApp variants carry `approvalState`, set by **Submit
for approval** (`POST …/templates/:id/variants/:vid/submit` → AWS End User
Messaging Social `CreateWhatsAppMessageTemplate`, stores `providerTemplateId`,
freezes `parameterOrder`) and advanced by the provider's status webhook or a
ten-minute poll (`approved`, `rejected` with reason, `paused`/`disabled` from
Meta quality signals). A variant edit after submission makes a new revision in
`draft`; the approved one keeps sending until the new one is approved. A batch
or a single WhatsApp send outside the 24-hour window may only use an `approved`
variant; inside it any text goes. Templates are usable one at a time too:
**Insert template** in `CommsConversationComposer` fills the composer with the
variant for the conversation's channel and the contact's language.
`NewsletterTemplate` stays what it is (a saved email design); it is not merged.

## 12. UI — home and doorways

**Home:** Clients › **Outreach** (`/comms/outreach`), a `CommsMenuSection`
beside Newsletter in `admin/src/layouts/admin-shell/comms-menu.ts`, rows
*Batches* and *Templates* (`?tab=templates`). Routes in
`admin/src/router-clients-routes.tsx` and `navigation/clients-surfaces.ts`:

- `/comms/outreach` — `CommsOutreachHomePage`: `BatchesTable` (reuse
  `CampaignsTable`'s columns pattern via the shared `DataTable`), *New batch*.
- `/comms/outreach/batches/:id` — `CommsOutreachBatchPage`: setup
  (`SetupRows`-style: channel, purpose, template or body, audience, translate,
  schedule), **Review** → `BatchReviewDialog` rendering
  `outreachBatchCardBlocks(preview)` with `AgentCardBlocks`, the same renderer
  the approval card uses; while sending, `DeliveryProgress` — `SendingProgress.tsx`
  generalised to take `{ sent, failed, unknown, skipped, pending, pause }` so
  the newsletter and the batch share it; after, `RecipientsTable` generalised
  the same way, each row linking to its conversation and CRM record.
- `/comms/outreach/templates/:id` — `CommsOutreachTemplatePage`: variants grid
  channel × language, approval chip, Submit for approval, Translate variant.

**Doorways:** Contacts › a list's page: **Message this list…**; a conversation
header chip → batch report; the composer's **Insert template**; the approval
card's **Open batch** link; the CRM person page's `NewsletterRecordBlock`
renamed *Marketing & messages*: consent, stops and recent batches; Clients ›
Channels › a WhatsApp channel: "3 approved templates, 1 awaiting review".
Every string goes through `t()` in all seven locales (`pnpm lint:translations`).

## 13. Tests and focused gates

- `test:outreach` Turbo task on `@nessie/team-admin` (claims, second look,
  settle table, stale horizon, cancel, consent/skip reasons; Prisma-fake plus a
  migrated `DATABASE_URL`), `@nessie/worker` (pacing key collapse, pause/revive,
  unknown never resent, STOP→consent), `@nessie/api` (routes, preview equality
  with card blocks, approval effect as presser, refusal codes).
- Multilingual fixtures: Czech, German, slang and misspelled bodies through
  the rendering path (AGENTS.md intent rule).
- `test:e2e:outreach` (local headless): scripted model proposes → card in PA →
  Send → progress → report → a STOP reply excludes the number from the next
  batch; template page submits a WhatsApp variant against a mocked provider.
- Added to `docs/testing/focused-gates.md` under Mail and Clients; the
  multi-instance smoke gains "two workers, one batch, every recipient once".

## 14. Phased PRs (independently mergeable, file ownership)

| PR | Delivers | Owns |
| --- | --- | --- |
| 1 Core | migrations + models, `packages/schemas/src/outreach*.ts`, `packages/team-admin/src/outreach/{batch,audience,render,claims,settle,admission,authority}.ts`, `docs/standards/outreach.md` | schema, schemas, team-admin/outreach |
| 2 API | `api/src/routes/comms/outreach{,-templates}.ts`, `api/src/services/comms/outreach/*`, `clients.batch.send` action + effect | api routes/services, `approval-records.ts`, `approval-effects.ts` |
| 3 Worker | `worker/src/control/outreach/*`, STOP→consent line in `sms-receipt-processing.ts`, `startCommsEmailConversation` lift | worker/control/outreach, that one team-admin file |
| 4 Agent | `clients_batch_propose`, `clients_template_list`, `worker/src/run/pa-tools/clients-batch-tool.ts`, `clients-batch-gate.ts`, card blocks presenter | builtin-clients-tools.ts, pa-tools, execute gate |
| 5 UI batches | pages, `DeliveryProgress`/`RecipientsTable` generalisation, nav, translations | admin comms/outreach, comms-menu, clients-surfaces, locales |
| 6 UI templates + WhatsApp | template page, approval webhook/poll, composer picker | admin templates components, `api/src/routes/comms/outreach-templates.ts` webhook, `CommsConversationComposer.tsx` |
| 7 Journey | `test:e2e:outreach`, multi-instance smoke scenario, focused-gates entry | admin test/e2e, scripts, docs/testing |

1 first; 2, 3, 4 in parallel on it; 5 and 6 on 2; 7 last. Each PR updates the
standard it touches in the same change.

## Decisions (Ondrej, 3 November 2026)

Approved as written, with the proposed defaults:

1. **Soft opt-in:** marketing batches exclude `not_confirmed` contacts. There
   is no soft-opt-in flag in this release.
2. **Who approves:** the channel's manager. The live requester whose agent
   proposed the batch may approve it when they manage the channel.
3. **Pacing and ceilings:** 20 per minute per batch for SMS and email, 60 for
   WhatsApp; `OutreachSettings.maxRecipientsPerBatch` defaults to 500. No
   second credit confirmation; insufficient credit pauses the batch. Email
   batches do not share the newsletter's minute budget.
4. **Conversation state:** a batch message into a `resolved` conversation
   leaves it resolved until the customer answers.
5. **STOP:** blocks every purpose on that number; START restores SMS only and
   never touches CRM consent.
6. **Templates:** team-owned only. AWS End User Messaging Social is the one
   WhatsApp route, so template approval has one webhook shape.
7. **Person-made batches:** the person's own Send is enough.

Status: delivered. The implemented contract and verification gates are in
[outreach](../standards/outreach.md). WhatsApp template approval is delivered;
the future WhatsApp channel transport described in section 6 remains separate.
