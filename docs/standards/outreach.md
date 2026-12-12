# Outreach

Clients › Outreach sends one short message to many people on one Clients
channel — SMS, email or WhatsApp — after one person approves it once. Each
recipient gets an ordinary Clients conversation message, so a reply lands in
the inbox like every other reply. WhatsApp outreach sends only from AWS End
User Messaging Social senders; a number connected through Meta's Cloud API for
two-way Clients conversations is never a template submitter or batch sender
([WhatsApp Business](clients-meta-channels.md#whatsapp-business)). This file is the standard for the tables,
the shared functions, the worker's delivery and the agent tools. The design and
its decisions are in
[the completed plan](../done/2026-11-03-outreach-batches-and-templates.md). The contract
types are `packages/schemas/src/outreach*.ts`; the shared functions are
`packages/team-admin/src/outreach/`; the tables are `MessageTemplate`,
`MessageTemplateVariant`, `OutreachBatch`, `OutreachRendering`,
`OutreachRecipient`, `OutreachSendAuthorityEpoch` and `OutreachSettings`.

## Words

- **Batch**: one message, one audience, one channel (`OutreachBatch`). Its
  wording is a template or its own subject and body, with `{{fields}}`.
- **Rendering**: the text one language is sent, merge fields still unmerged
  (`OutreachRendering`). It names the batch `revision` it was made from; one
  made from an older revision is not what a person approved.
- **Recipient**: one person one batch goes to. The delivery record, never a
  contact: the CRM owns the person and their consent.
- **Template**: a team's reusable message with named merge fields and one
  variant per channel × language. A WhatsApp variant also carries the
  provider's approval state.
- **Epoch**: the append-only record of whose Send or Resume a batch is going
  out under (`OutreachSendAuthorityEpoch`, the same shape as the newsletter's).

## Lifecycle

`draft` → `proposed` (an agent proposed it) → `approved` (Send pressed; the
audience is fixed) → `sending` ⇄ `paused` → `sent`. `cancelled` from any state
before `sent`; `rejected` when an agent's card is cancelled or expires. A
`scheduledFor` batch waits in `approved` until the sweep starts it with
`startScheduledOutreachBatch`, which pauses it as `authorization` when the
approver is no longer a member of the team. Every move happens with the batch
row locked (`lockOutreachBatch`); a recipient row is locked after its batch's,
never before.

- **Edits are drafts only.** `updateOutreachBatch` checks `expectedRevision`.
  Any change but the name drops the recipients, the renderings and the estimate
  and bumps `revision`, so the next review is of the batch as it stands.
- **Cancel.** Before sending, `cancelOutreachBatch` ends it at once. While
  sending, it sets `cancelRequestedAt`: claims stop at once, a claimed row
  that has no send key yet is refused its key, rows already handed to a
  sender finish and settle, and `finishOutreachBatchIfSettled` marks the batch
  `cancelled` with the rest `skipped: cancelled`. Nothing a provider took is
  recalled.

## The audience is read as a person

`beginOutreachAudience`, `nextOutreachAudienceStep` and
`commitOutreachAudienceStep` are the newsletter's audience pass made
channel-neutral. The caller reads the CRM as the person the audience is for,
one slice per request. A list's members and a batch's named records are read
that way; plain addresses need no read. Each step commits in its own
transaction with the batch held, so a cut-off request loses nothing and two
requests never count a person twice.

- **An audience belongs to whoever read it.** `audienceProgress.byUserId` names
  the reader, and `admitOutreachBatch` accepts only an audience its presser
  read, of a list that has not changed since (`outreachAudienceIsCurrent`).
  An agent run with no live person stores only the definition. Opening the
  approval card reviews it as the approver before Send becomes available.
- **Who is left out, and why**, counted in `audienceProgress.skipped`
  (`OutreachSkippedSchema`): no usable number or address, a duplicate, a
  record the reader cannot see (`restricted`), consent (below), a hard stop,
  a message from another batch in the last 24 hours (`tooRecent`), or a
  missing merge value (`missingField`). They are not rows.
- **Language** is a structural fact: the address's Clients contact
  `CommsContactLanguagePolicy` (preferred, else the first it lists), else the
  batch's `sourceLanguage`. A batch that does not translate sends its source
  language to everybody.
- **Size.** `OutreachSettings.maxRecipientsPerBatch` (default 500) bounds
  the rows a batch makes (`OUTREACH_AUDIENCE_TOO_LARGE`).

## Merge fields and translation

`{{key}}` is a field, with lowercase letters, digits and underscores
(`outreach-merge.ts`). The braces are doubled so a message can quote an email
signature's `{KEY}`. `first_name` and `name` come from the name the send
addresses the person by. CRM attributes and custom values come from the
audience pass, the batch's `fields` or a recipient's own. A malformed
`{{…}}` is refused when the batch is written (`OUTREACH_MERGE_FIELD_INVALID`).
A recipient missing a value is skipped (`missing_field`), never sent
"Dear ,".
The audience pass checks only the wording selected for that recipient's
language, using the same variant selection as rendering. Fields in another
language or an unapproved WhatsApp revision cannot exclude that recipient.
Native CRM field choices come from the selected team's live contact schema.
The audience reads selected native values through the same record provider as
Details, under the reviewing human and exact authority. It retains only the
merge keys required by that recipient's selected wording. Reads are bounded by
the existing audience slice; the native provider and schema live only for that
request, with no second CRM cache or durable record store.

Text, numbers, exact decimals, booleans, dates, contact addresses, choices and
personal names can fill wording, including their native multiple values.
Choices use their visible labels. Structured JSON, hours, money and record
references are not serialized into a message. Missing, redacted, malformed or
over-500-character values remain missing; native record refusals exclude the
recipient, and provider outages stop the pass for retry on the same batch.
Previously stored summary aliases (`company`, `display_name`, `email`,
`lifecycle`, `name`, `owner`, `phone`) remain readable; permitted native values
take precedence and native redaction never falls back to a summary value.

Template Fields uses the shared Select and field-error controls. It offers live
compatible native fields by label, reports unavailable metadata with Retry,
and explains reserved, duplicate or unusable generated names on submission.

Translation happens per language before approval. `prepareOutreachRenderings`
asks the team's translation, through the injected `OutreachTranslatePort`
(the API wraps `translateCommsText` under `sendableTranslationPolicy`), for
each language the waiting recipients need and that has no current rendering.
The translations run outside any lock. The renderings are written only if the
batch has not moved meanwhile. A translation that drops or invents a field is
refused and nothing is stored (`OUTREACH_TRANSLATION_FIELDS_CHANGED`).
WhatsApp never translates: a language without an approved variant has no
rendering, and admission settles its recipients `skipped:
no_approved_template`.

`outreachMessageFor` is the one merge: the worker sends what it returns and
the preview shows it. A marketing SMS ends with the team's opt-out line in
the recipient's language, appended once (`outreachOptOutLine`: the team's own
line from `OutreachSettings.smsOptOutLine`, else Nessie's, else English).

## One card

`outreachBatchPreview` builds the approver's view: channel, purpose,
recipients, who is left out and why, one sample per language (its first
recipient with every field filled), and the estimate
(`estimateOutreachBatch`). The estimate counts SMS segments over every merged
message (`smsOutboundSegments`). It prices them through the injected
`OutreachQuotePort` (the SMS quote path), counts the languages translated, and
treats email as free. `outreachBatchCardBlocks(preview, language)`
(`packages/schemas/src/outreach-card.ts`) turns the preview into the closed
card vocabulary ([agent cards](agent-cards.md)). The approval card and the
batch page's review dialog both render it. The card has two buttons, Send and
Cancel (`OUTREACH_CARD_ACTION_KEYS`). Its words are `OUTREACH_CARD_WORDS` in
every UI language, because the worker posts the card outside the admin's
catalogue. A customer's text is shown as written, never interpreted as
markdown.

The card's action is the `ApprovalAction` `clients.batch.send`, an
effect-bearing approval. Its effect calls `admitOutreachBatch` as the presser.

## Send

`admitOutreachBatch` admits a draft or a proposed batch once, in one
transaction:

1. the audience is `ready`, read by the presser and current
   (`OUTREACH_AUDIENCE_NOT_READY`);
2. every waiting language has a current rendering (`OUTREACH_RENDERING_STALE`),
   except WhatsApp languages, whose recipients are skipped;
3. somebody is left to send to (`OUTREACH_NOBODY_TO_SEND_TO`);
4. the presser may send from the channel (`outreachSenderUsable`: an active
   endpoint of the selected team on SMS, email or WhatsApp, on which they hold
   a responder or manager grant), and their sign-in captures an original
   authority (`OUTREACH_NOT_AUTHORIZED`). Both checks happen inside
   `createOutreachSendAuthority`, which appends the epoch;
5. the batch moves to `sending` and enqueues `outreach.send` under the
   idempotency key `outreach-send:<batch>`, or to `approved` when it is
   scheduled.

A person's own Send on the batch page takes the same path with the revision
they reviewed. `resumeOutreachBatch` appends a `resume` epoch as the person
pressing Resume. Epochs are immutable (a trigger refuses any update), and the
worker sends only under the batch's current one
(`currentOutreachSendAuthority`, which also checks the channel's
configuration binding).

## Delivery

The worker (`worker/src/control/outreach/`) sends through the channel's own
start-conversation sender and settles through the functions here. Every one
of them names its claim, so a worker that lost its rows writes nothing.

- **Claim.** `claimOutreachRecipients`: `FOR UPDATE SKIP LOCKED` over
  `pending` rows with no send key and no claim, only while the batch is
  `sending`, not being cancelled, and under the epoch the job carries.
- **Second look.** `outreachSecondLook` checks again what the audience pass
  checked: the hard stops (`outreachHardStops`: an SMS STOP on the channel's
  number, the team's email skip list, a message from another batch in the
  last 24 hours), and for marketing whether CRM consent the worker read again
  was withdrawn. A hit is settled `skipped`.
  The worker reads the claimed records afresh through the shared
  `@nessie/mcp-manage` human DeepCRM transport, under the re-admitted Send
  authority and exact team. It does not use the UI record cache. An unavailable
  CRM releases the claims and pauses for automatic recovery; a lost sender or
  CRM scope pauses for authorization. No message key is stamped in either case.
- **Send key.** `stampOutreachSendKey` writes a fresh UUID under the claim
  before the sender is called. Writing it is also the check that the claim
  still belongs to this worker. The key is the sender's idempotency key, so
  it becomes the `CommsMessage.clientRequestId`. A key with a message under
  it may have left.
- **Settle from the answer.** `outreachSettlementFor` is the settle table, and
  `settleOutreachRecipient` writes it and moves the batch's count in the same
  statement. A sent or unknown row links its `CommsMessage` back through
  `CommsMessage.outreachRecipientId`.

  | Answer | Row | Batch |
  | --- | --- | --- |
  | sent | `sent`, message and conversation | — |
  | `DELIVERY_UNKNOWN`, or a code the table does not know | `unknown`, never sent again | — |
  | `PROVIDER_REJECTED` with `TWILIO_21610` | `skipped: opted_out` (the sender wrote the stop) | — |
  | `PROVIDER_REJECTED` otherwise | `failed`, the provider's code | — |
  | `ADDRESS_INVALID` | `skipped: no_address` | — |
  | `BILLING_SMS_INSUFFICIENT_CREDITS` | back to `pending` | `paused: credits` until Resume |
  | `PREPAID_*`, `REPLY_UNAVAILABLE`, the mailbox's `NEEDS_REAUTHORIZATION`, `CAPABILITY_UNSUPPORTED`, `NOT_FOUND`, the worker's `SENDER_FAULT` | back to `pending` | `paused: senderUnavailable`, looked at in 10 minutes |
  | `FORBIDDEN` (the presser may no longer send) | back to `pending` | `paused: authorization` until Resume |
  | `CONVERSATION_CHANGED`, `REPLY_LIMIT_REACHED` | back to `pending` | — |

  A pre-dispatch code a new sender introduces goes into
  `OUTREACH_RELEASE_CODES`. Until it does, it settles as `unknown`, because
  nothing is ever sent twice on a guess.
- **Pause and revive.** `pauseOutreachBatch` pauses a batch sending under the
  given epoch. `reviveOutreachBatch` returns `providerLimit` and
  `senderUnavailable` waits to `sending` once `pausedUntil` passes. `credits`
  and `authorization` wait for a person's Resume.
- **Stale claims.** `settleStaleOutreachClaims` looks at claims older than
  four minutes (`OUTREACH_LIMITS.staleClaimMs`, inside the queue's five-minute
  lock). A claim whose key has a message under it becomes `unknown`; any other
  goes back to `pending` without its key.
- **Pacing.** `OUTREACH_PACING` is `{ sms: 20, email: 20, whatsapp: 60 }`
  messages per minute per batch. Email batches do not share the newsletter's
  minute budget.

## Delivery worker

`worker/src/control/outreach/` is the `outreach.send` subscription and the
outreach sweep. The newsletter's worker is the model; the two share
functions and no tables.

- **One job, one minute.** A job sends at most one minute's pace
  (`OUTREACH_PACING`) and queues the next with `enqueueOutreachSend`. The
  key is `outreach-send:<batch>:<epoch>:<minute>`, with the minute read from
  the database's clock. Replicas, retries and revivals that ask for the same
  minute land on one job. The epoch in the key means a job queued under an
  earlier Send or Resume never stands in for the current one. Admission and
  Resume queue the first job under their own keys (`outreach-send:<batch>`,
  `…:resume:<epoch>`).
- **Every job looks again.** It settles stale claims, ends a pause whose time
  is up (`reviveOutreachBatch`), and then checks three things. An endpoint
  that is not active pauses the batch `senderUnavailable` for ten minutes. A
  changed epoch or channel binding (`currentOutreachSendAuthority`) pauses it
  `authorization`. The presser's captured authority is re-admitted
  (`prepareSavedActorAuthority`): "unavailable" waits ten minutes, "denied"
  waits for a person.
- **Each message.** The worker claims a slice and runs the second look. Then,
  per row: merge (`outreachMessageFor`); in one transaction, check the
  presser still holds a responder or manager grant and consume their
  authority, then write the send key; send; settle. Nothing is begun more
  than 90 seconds after the claim, including the consent lookup, so a slow provider cannot carry a claim to
  the four-minute horizon. A drain stops between two messages, and the rows
  not begun go back.
- **The channel's own sender.** SMS goes through `startCommsSmsConversation`.
  When the number already has a conversation, the text goes into it through
  `sendCommsSmsReply`, if the author may write there as any reply's author
  could. Otherwise the row fails `CONVERSATION_HELD`, because that
  conversation belongs to someone else. A batch an agent proposed is sent as
  that agent, on its standing SMS grant (`smsAgentPrepaidAuthority`), with
  the agent reply limits. A person's own batch is sent as them and paid from
  the team's prepaid credits on their own standing:
  `personSmsPrepaidAuthority` (`@nessie/team-admin/uoa-billing`, the one UOA
  billing boundary the API's own texts use) signs the billing actor for the
  presser's re-admitted authority, so UOA rechecks the session epoch their
  Send captured ([customer billing](customer-billing.md)). Email is always the
  presser's own first email, through `startCommsEmailConversation`
  (`@nessie/team-admin`, lifted from the API's
  `startHumanEmailConversation`, which now calls it). A marketing email ends
  with the newsletter's plain-text footer (`newsletterFooterLines`) and
  carries `List-Unsubscribe` with `List-Unsubscribe-Post:
  List-Unsubscribe=One-Click`, both naming the recipient's own `o:` token
  (`outreachEmailCompliance`); a service email carries neither. A
  deployment without the public origins or the auth secret does not send
  marketing email at all. WhatsApp transport is a separate, future channel
  integration: this change prepares approved templates and batches but cannot
  deliver a WhatsApp message. Its sender returns `REPLY_UNAVAILABLE`; the
  batch pauses as `senderUnavailable` without offering a message to a provider.
  Admission and every slice recheck the exact reviewed variant ids for approved
  state and unchanged wording. A newer approved revision never replaces them.
- **Settle from the message the key left.** Both senders write the message
  under the send key in the claim that comes before any provider call. So
  `outreachSettlementForAnswer` reads that message to learn how far the send
  got:
  - no message: nothing was offered to anyone, and the settle table decides;
  - `failed`: nothing left; a release code puts the row back, and any other
    code is the provider's no, failed with its code (Twilio 21610 is a stop);
  - any other state: the message may have left, so the row is `unknown` and
    is never sent again.
- **Three in a row.** Three provider refusals in a row pause the batch
  `providerLimit`. The wait is twice the time since the batch's last
  accepted message, between five minutes and six hours (`newsletterPauseMs`).
  Every pause the worker ends itself also queues the job that ends it.
- **The sweep** runs on every worker each minute, under
  `withSweepLock('outreach-sweep')`. It:
  - starts scheduled batches that are due (`startScheduledOutreachBatch`;
    the approver must still be a live team member, and when UOA cannot say,
    the batch waits for the next pass);
  - revives `providerLimit` and `senderUnavailable` waits that are over;
  - gives a `sending` batch with no live job a revival job
    (`…:<epoch>:revive:<ten minutes>`);
  - settles the claims a dead worker left on a paused batch, so a cancel
    asked while it waited can end it.
- **STOP reaches the CRM.** A STOP on a team number writes the SMS stop.
  `queueSmsStopConsent` then follows the number to its Clients contact. If
  the contact has an active CRM record link, each email address the contact
  is known by is queued `declined` through the newsletter's consent write
  (source `unsubscribe`), so the CRM's one fact covers email too. A personal
  number's STOP does not. START never touches consent.

`pnpm exec turbo run test:outreach --filter=@nessie/worker` with
`DATABASE_URL` exported (an exclusive migrated database) covers pacing key
collapse, pause and revive, unknown never resent (including a dead worker's
claim), credit pause and Resume under a new epoch, three refusals, cancel
mid-batch and a presser losing the channel, and a Czech and a German
marketing email through the worker's own sender with their footers and
headers (`outreach-email.test.ts`). The settle-from-message table and the
person-paid text's seam run as unit tests. The STOP write, the `o:` token,
the footer, the unsubscribe round trip and the mailbox's header are
`packages/team-admin/test/outreach-{stop-consent,unsubscribe}-db.test.ts`,
in the team-admin `test:outreach`.

## Consent, opt-out, STOP

- `purpose` is the compliance switch. **Marketing** reaches only people whose
  CRM consent is `confirmed`: `declined` and `not_confirmed` are left out,
  and so is a plain address with no record (`outreachConsentSkip`).
  **Service** is held back only by the hard stops.
- **Leaving from an email.** A marketing email's footer link and its
  one-click header reach the newsletter's own unsubscribe page and
  `/api/newsletter/unsubscribe/:token` route; a token marked `o:`
  (`issueOutreachRecipientToken`) names an outreach recipient instead of a
  newsletter one. Leaving adds the address to `NewsletterSuppression` with
  scope `all`, which every later newsletter and outreach email reads, and
  queues the `declined` consent write; Subscribe again lifts it and writes
  `confirmed` (`unsubscribeOutreachRecipient`, `resubscribeOutreachRecipient`).
- A **STOP** blocks that number for every purpose: the SMS stop list
  (`SmsOptOut`) is read for every batch. START restores SMS only and never
  touches CRM consent.
- Suppression is read twice, at audience time and at claim, so a STOP or an
  unsubscribe between approval and the send is honoured.

## Templates

A template belongs to its team: every member reads it, and channel managers
and organisation owners and admins write it. `nameKey` (trimmed, lowercased)
keeps one template per name. Variants are rows per channel × language ×
`revision`. An edit after a WhatsApp submission is a new revision in `draft`,
and the newest `approved` revision keeps sending until its successor is
approved (`outreachTemplateVariants`). `parameterOrder` freezes the positional
order the provider was given. A WhatsApp batch must name a template (a CHECK
constraint and `OUTREACH_TEMPLATE_REQUIRED`).

## Agent tools

An agent on a Clients channel proposes a batch with `clients_batch_propose`
and finds wording with `clients_template_list`
(`packages/runtime/src/builtin-clients-outreach-tools.ts`, run by
`worker/src/run/pa-tools/clients-batch-tool.ts`). Both are Clients tools: an
agent added to no channel never holds them, and a customer's wake never does
either (`clientsReplyRunHolds`), because messaging other people is a person's
ask, never a customer's.

- **The tool sends nothing.** It writes the batch as `proposed`
  (`createOutreachBatch`, with the agent and run that proposed it) and opens
  one `clients.batch.send` approval through `createApprovalRequestOnce`. Its
  card is posted with `openApprovalCard`, in the run's thread and, for an
  approver who cannot read that room, in their Personal Assistant
  conversation. The card has no `toolName`: the press is the approval's
  effect, `admitOutreachBatch` as the presser, never a resumed tool call.
- **Who approves.** Somebody who manages the channel: the run's live requester
  when they hold the manager grant, else the channel's first live manager
  (`clientsBatchApprover`, `clientsReplyApprover` with `managersOnly`). A
  responder or the channel's monitor never approves a batch. Nobody live to
  ask means nothing is proposed. The approval is pinned to that person.
- **The gate owns the call.** `clients_batch_propose` declares
  `requiresApproval`; `clients-batch-gate.ts` claims it with `{ escalate:
  false }`, so no generic `tool.invoke` card is opened beside the batch's own
  and standing send-as-you consent never applies.
- **The audience is read as a person, or not at all.** On a live person's own
  turn, a batch to plain `recipients` is worked out as them, its renderings
  made and its estimate priced (segments only: the worker has no quote), so
  the card shows what will go out. A contact list or CRM records are the CRM's
  answer to a person and only the API reads it as one; a language that needs
  translating needs the API's translation. In those cases, and on any run
  nobody is live in, only the definition is stored. The approval card reads
  and renders it as the viewer before offering Send.
- **What the run read decides whether it may propose.** A batch has no
  disclosure basis: the team reads it and its customers receive it. So,
  as for the Outbox, everything the run read must be the team's to read, or
  the person whose live turn the run serves must be in the team and able to
  read every other source right now, private conversations included
  (`assertBatchSourcesShareable`,
  [requester authority](disclosure-boundaries/requester-authority.md)). A run
  nobody is asking in proposes only from the team's own material. A refusal
  names the kind of source, and nothing is proposed.
- **Translating needs the team's translation.** A proposal with `translate`
  on a team whose `CommsTranslationPolicy` is not enabled with a provider and
  model is refused before anything is written.
- **What the card carries.** `ApprovalRequest.context` holds `batchId` and
  `teamId` (`OutreachBatchApprovalContextSchema`), which the press admits
  (see "The approval effect" under API), `preview` (an `OutreachBatchPreview` at
  proposal time, null when the audience still needs review) for a renderer
  to draw with `outreachBatchCardBlocks`, and `headline` and `audience`,
  written in the approver's UI language from `OUTREACH_CARD_WORDS`, which the
  generic approval card shows. The message itself carries the title and the
  count, never a recipient's name or text.
- **A replayed call proposes nothing more.** The approval is keyed on the run
  and tool call; a second call answers with the batch already proposed. A
  proposal whose approval cannot be opened (the pending ceiling, a template
  with no wording for the channel, too many people, nobody in the audience
  who can be sent it) deletes its batch.
- `clients_template_list` reads `listMessageTemplates`, the one reader of a
  team's templates, filtered by channel and base language; a WhatsApp
  wording shows its approval state.
## WhatsApp approval

Meta approves every WhatsApp wording a business sends outside the 24 hours
after a customer last wrote. AWS End User Messaging Social is the one route,
behind the injected `WhatsAppTemplateClient`
(`api/src/services/comms/whatsapp-templates/`), so tests answer for the
provider and nothing in them reaches AWS. The deployment turns it on with
`NESSIE_WHATSAPP_AWS_REGION` and `NESSIE_WHATSAPP_SNS_TOPIC_ARN`, and
optionally an access key pair (`NESSIE_WHATSAPP_AWS_ACCESS_KEY_ID`,
`NESSIE_WHATSAPP_AWS_SECRET_ACCESS_KEY`; the AWS default chain otherwise).
Part of the set is logged by name and leaves it off. A WhatsApp channel's
`CommsEndpoint.externalAccountId` is its AWS phone number id; the business
account is read from it.

- **Submit for approval.** `POST /api/v1/comms/outreach/templates/:id/variants/:variantId/submit`
  with `{ category, endpointId? }` (`OutreachWhatsAppSubmitSchema`). Only a
  `draft` WhatsApp variant of a team template is submittable
  (`OUTREACH_VARIANT_NOT_SUBMITTABLE`). It goes through one of the team's
  active WhatsApp channels, named when there is more than one, and the
  submitter manages that channel or is an organisation owner or admin
  (`OUTREACH_NOT_AUTHORIZED`). Named fields become `{{1}}`, `{{2}}` in the
  order they first appear, each with its label as Meta's example, and that
  order is frozen in `parameterOrder`. The provider's name for it is
  `nessie_<variant id>`, one per revision. `providerTemplateId` is
  `<business account>/<Meta template id>`. A provider refusal leaves the
  draft a draft (`OUTREACH_WHATSAPP_SUBMIT_FAILED`). A deployment without
  WhatsApp answers `OUTREACH_WHATSAPP_UNAVAILABLE`. The row moves to
  `submitted` only if it is still the same draft revision.
- **The provider's word.** `POST /api/comms/outreach/whatsapp/events` takes
  the SNS deliveries of the configured topic. They pass the agent-mail SNS
  check (`verifySnsMessage`: Amazon's host-pinned certificate, the canonical
  string, the topic). A subscription confirmation is confirmed through the
  SDK, never by fetching its URL. Meta's `message_template_status_update`
  changes inside `whatsAppWebhookEntry` are read by `whatsAppTemplateEvents`.
  Other fields are left for the channel. A failure answers non-2xx so SNS
  delivers again.
- **The poll.** Every minute each API replica claims up to 25 `submitted` or
  `paused` variants nobody asked about for ten minutes. The claim stamps
  `updated_at` under `SKIP LOCKED`, so no two ask about the same one, and the
  reads run outside it (`pollWhatsAppTemplates`).
- **One state machine.** Both paths map Meta's word through
  `approvalStateForProvider` and move a variant through `nextApprovalState`,
  with an update that names the state it moves from. A replay or a webhook
  and a poll at once move it at most once. A draft and an SMS or email
  variant never move. Disabled is the end. A rejected variant can be approved
  on appeal and a paused one reinstated. `decidedAt` and `rejectionReason`
  are written with the decision.
- **An edit is a new revision.** The approved revision keeps sending
  (`outreachTemplateVariants` takes the newest approved one) until its
  successor is approved, and is untouched by the successor's rejection.

## Template screens

- **Home.** Clients › Outreach › Templates (`?tab=templates`, mounted by the
  Outreach home as `OutreachTemplatesTab`) lists the team's templates with
  their channels, languages and wording waiting on Meta. New template asks
  for a name, what it is for and the first language. Writing is offered to
  channel managers and organisation owners and admins
  (`useTemplateWriter`); the server decides.
- **One template** (`/comms/outreach/templates/:templateId`,
  `CommsOutreachTemplatePage`): its wording a channel at a time, a row per
  language (`variantGrid`: the newest revision, and the approved one still
  sending beside it). WhatsApp rows carry the approval chip, Meta's reason
  for a rejection and **Submit for approval** on a draft. The row in the
  template's own language offers **Translate…**, which asks the team's
  translation for a language the channel has no wording in (a WhatsApp
  translation is a draft to submit). The fields the wording may name are
  edited on the same page.
- **Doorways.** The reply composer's **Insert template**
  (`InsertTemplate`) offers the templates with wording for the conversation's
  channel. Each comes in the contact's language: exact, else the same base
  language, else the template's own (`variantForConversation`). The
  person's name fills `{{first_name}}` and `{{name}}`, and every other field
  stays for the person to fill before Send. Send remains disabled while any
  field inserted by a template is unresolved, including after the draft is
  restored on reload; an inline sentence names those fields. A WhatsApp channel's page in
  Admin › Channels says how many approved templates it has and how many wait
  for Meta (`WhatsAppTemplatesLine`).

## Who may do what

Every read and write is inside the selected team. `loadOutreachBatch` finds a
batch only by its id within the caller's team, so another team's batch
answers exactly as a missing one does
([team model](team-model.md#the-team-is-the-data-boundary)). Sending needs a
grant on the channel. Organisation owners and admins have no separate send
path.

## The admin: Clients › Outreach and its doorways

Outreach is a section of the Clients menu after Newsletter
(`COMMS_OUTREACH_ROWS` in `admin/src/layouts/admin-shell/comms-menu.ts`, which
are the home's own tabs, `OUTREACH_HOME_TABS`). Every screen reads through one
facade, `admin/src/facades/comms/outreach.ts`, under the
`customerCommsKeys.outreach` key root, so a send, a cancel or a resume
refreshes the list, the batch and every doorway together.

- **Home** (`/comms/outreach`, `OutreachHome`): the batches newest first, a
  first-time explanation with one button when the team has none, and **New
  batch** — a name, the channel (an active SMS, email or WhatsApp endpoint the
  reader may reply on), a contact list, the purpose and the message. It saves
  a draft; nothing is sent from the dialog. Its second tab, Templates
  (`?tab=templates`), holds the team's message templates.
- **Batch** (`/comms/outreach/batches/:id`, `BatchScreen`): a draft or a
  proposed batch is its setup rows, which save as they change through one
  autosave queue at the revision the last answer gave (`useBatchDraft`), so
  two quick edits never refuse each other. Values for this batch exposes the
  message's custom fields, whether it uses a template or its own wording;
  names and CRM-backed fields retain their per-person sources. Each value
  saves through the same queue and survives reload. **Review…** waits until the page
  holds what the server holds, then opens `BatchReviewDialog`, which asks
  `POST …/review` until it answers a preview and draws
  `outreachBatchCardBlocks(preview, ui language)` with `AgentCardBlocks` — the
  approval card's own renderer — and the one Send. A Send refused
  `OUTREACH_AUDIENCE_NOT_READY` reads the audience again instead of stopping.
  Overlapping reviews reuse renderings already frozen for the same revision
  under the batch lock, including when both prepared a translation concurrently.
  A scheduled batch is read-only with a line that says so; Cancel is in More.
  From Send on, the page is the delivery: `DeliveryProgress`, the pause notice
  with Resume for `credits` and `authorization`, the batch's own counts, and
  the recipients through `RecipientsTable`, each row opening the conversation
  its message started, else the person's contact.
- **Shared with the newsletter.** `components/features/comms/delivery/` holds
  `DeliveryProgress` (with `ProgressLine`) and the generic `RecipientsTable`;
  the newsletter's `SendingProgress` and `NewsletterRecipientsTable` render
  through them.
- **Doorways.** A contact list's page offers **Message this list…**
  (`/comms/outreach?new=1&list=<id>`, consumed once); a conversation's header
  shows "Sent in: <batch>" when a batch opened or carried a message in it
  (`OutreachConversationChip`, `GET …/batches?conversationId=`); a person's
  CRM record shows the batches that reached them in its *Marketing &
  messages* section (`NewsletterRecordBlock`, `GET …/batches?recordId=`).
  The list narrows to those through `outreachBatchDoorwayWhere`
  (`packages/team-admin/src/outreach/doorways.ts`), joined to the team scope.
- **Route shapes the admin calls** (`api/src/routes/comms/outreach.ts`):
  `GET|POST /api/v1/comms/outreach/batches`, `GET|PATCH …/batches/:id`,
  `POST …/batches/:id/{review,send,cancel,resume}`,
  `GET …/batches/:id/recipients`, `GET /api/v1/comms/outreach/templates?channel=`.
  A batch route answers the batch itself (`OutreachBatchSchema`); Review
  answers `OutreachBatchReviewResultSchema`, the batch with its audience
  progress and, once ready, the preview.

The fixture suite `pnpm --filter @nessie/admin test:e2e:outreach`
(local and headless, never in CI) pictures every state at 1280 and 390 px
over a mocked API and walks a new batch, a review and send, a send whose list
moved, and a resume. The journey also opens the mounted Templates home, reads SMS and email wording as a reader, edits wording, translates and submits WhatsApp wording, and resolves the approval card only after its review is ready. The admin's `test:outreach` (unit, in CI) pins the menu
section, the status sentences, the message checks over Czech, German, slang
and misspelled bodies, the draft's save shapes and the recipient doorways.

## API

The routes live under `/api/v1/comms/outreach` (`api/src/routes/comms/outreach*.ts`)
and answer the caller's selected team while they are a live member of it.
Every change comes from a permitted browser origin.

| Route | Who |
| --- | --- |
| `GET batches`, `GET batches/:id`, `GET batches/:id/recipients`, `GET templates`, `GET templates/:id`, `GET settings` | any member |
| `POST batches`, `PATCH batches/:id` | the channel's managers, organisation owners and admins |
| `POST batches/:id/review`, `POST batches/:id/cancel` | the above, or a responder on the channel |
| `POST batches/:id/send`, `POST batches/:id/resume` | whoever the core lets send: a responder or manager grant |
| `POST templates`, `PATCH templates/:id`, `PUT templates/:id/variants`, `POST templates/:id/variants/translate`, `PATCH settings` | a manager of any channel of the team, organisation owners and admins |

A member who may read but not write is answered `403 FORBIDDEN`. Every other
refusal is the core's `OutreachError` code with its status.

- **Review** (`OutreachBatchReviewResultSchema`) reads the audience as the
  caller, a bounded slice a call, through the reader the Contacts pages use.
  The admin asks again while `preview` is null. Once the audience is read, the
  call renders every language and prices the batch once per reading. Then it
  answers `outreachBatchPreview`, which the review dialog renders through
  `outreachBatchCardBlocks`, as the approval card does. A template's
  `crm:<attribute>` field is filled from the record as the Contacts pages show
  it: `company`, `lifecycle`, `owner`, `email`, `phone`, `name`. An attribute
  outside that set has no value, and its recipient is skipped `missing_field`.
- **Send** admits only what its presser reviewed, at the revision they saw. Starting an audience read advances that revision, including a re-read by the same person with the same batch definition. An in-flight audience step cannot write into a newer reading. Review returns the batch and its preview under one batch lock. SMS marketing renderings already contain the opt-out wording; later settings changes cannot alter a reviewed message.
- **Translation** is `translateCommsText` under the team's sendable policy,
  charged as the caller (`createOutreachTranslator`). A team with no policy
  has no port. A batch that translates is then refused
  `OUTREACH_TRANSLATION_UNAVAILABLE`, and so is Translate variant.
- **Price** comes from the provider, which names each number's country as it
  does before every text is reserved. UOA then rates one outbound segment per
  country as the caller (`createOutreachQuoter`). A price that cannot be had
  shows as "priced when sent".
- **The approval effect.** `clients.batch.send` carries
  `OutreachBatchApprovalContextSchema` (`{ batchId, teamId, reviewedRevision? }`).
  `OutreachApprovalCard` performs the same review as the batch dialog through
  `useOutreachReview` and draws `OutreachPreviewBlocks`, with the wording
  disclosures open; Send stays disabled
  while that review is incomplete or nobody can be sent the message.
  `POST /api/v1/workflows/approvals/:id/resolve` requires
  `outreachReview: { expectedRevision }` when approving a batch. The current
  channel manager must have read its audience. The resolution records the
  reviewed revision and the server's preview on the approval context.
  `runOutreachBatchSendEffect` admits exactly that revision as the presser;
  admission rechecks the manager grant under the batch lock. It never starts
  a new audience read or translation after approval.
  A resolved card names its approval result, retains the recorded wording and
  links to the batch for delivery. It never labels an approval as a sent message
  or continues to ask for Send after resolution.
  - A press made with another team selected admits nothing.
  - A missing review or a changed revision leaves the approval pending, with
    `OUTREACH_RENDERING_STALE` or `OUTREACH_REVISION_CONFLICT` respectively.
    A lost manager grant is `OUTREACH_NOT_AUTHORIZED`.
  - A revision, audience or authority change after resolution sends nothing
    and is recorded on the approval's note. The batch remains available for
    a new review on its own page.
  - Only a person answers the card. A paired program is refused
    `APPROVER_REQUIRED`.
  - Cancel on the card, or expiry, rejects a proposed batch
    (`rejectOutreachBatchForApproval`).
  - A process without outreach services leaves its effect for another process
    to retry with the same reviewed revision. A retry never reviews new text.

## Internal management tools

`clients_outreach_manage` discovers selected-team channels/contact lists,
prepares drafts and reads batch, recipient and settings
state; `clients_template_manage` creates/updates saved wording, saves/translates
variants and submits WhatsApp wording. Both use the same API-owned application
services as Clients and public MCP. Their canonical schemas are separate so each
operation fits the catalogue activation budget.
It contains no Send or Resume action: those retain the person's existing
Clients/approval-card decision. WhatsApp submission requests provider approval
and sends no customer message. The live schema, policy, revision and manager
checks remain canonical.

The worker sends a typed management operation through the existing internal
Clients transport. It cannot supply a different human/team or a native MCP
tool name. The API re-reads the running invocation, exact human trigger,
enabled registry row and current principal. The Personal Assistant can act
only in that person's exact home in the selected team. A shared agent needs
an explicit tool grant and a bound, permitted project conversation. Schedules,
customer wakes, another home and an unavailable identity authority refuse.
Team-shared wording/settings writes keep the source-disclosure guard: what the
run read must be the team's to read, or released by the live person asking,
who must be able to read every source right now
([requester authority](disclosure-boundaries/requester-authority.md), the same
rule as [CRM writes](clients-crm-records.md#agent-and-public-mcp-adapters)).
No CRM configuration is required for templates or settings.
Channel/list discovery uses the public tools' canonical selected-team services.
Large wording keeps the canonical contract. There is no general share flag,
customer-send permission or new approval route here.

The management definitions derive their catalogue JSON schemas from the
canonical Zod inputs in the worker. The pinned conversion dependency belongs
to the worker; it adds no native runtime dependency. Other builtin descriptors
keep their existing serialization.

Internal typed CRM records, schema and advanced profile operations use the same
transport admission; see [CRM records](clients-crm-records.md#agent-and-public-mcp-adapters).

### Reading batches without a person

`clients_outreach_read` (`builtin-clients-read-tools.ts`, run by
`worker/src/run/pa-tools/clients-outreach-read.ts`) is an agent's read of
Outreach on the Clients channels it was added to, in any role, and of the
batches it proposed (`outreachAgentBatchWhere`): `batch_list`, `batch_get`,
`recipients_list` and `settings_get`, through the same team-admin reads as
Clients and public MCP (`listOutreachBatches` with a readable predicate,
`loadOutreachBatch`, `listOutreachBatchRecipients`, `readOutreachSettings`). A
batch outside them answers as a missing one. It is `safe`, needs no live
person and no grant, is held in scheduled runs, and is withheld from a
customer's wake, an untrusted event's wake and an agent with no channel
([reading and writing](clients-meta-channels.md#agents)). It
stamps the team. `clients_outreach_manage` keeps its read actions for a live
person; preparing, approving and sending are unchanged.

## Paired MCP programs

Nessie's `/mcp` exposes batch list/get/create/update/review/send/cancel/resume,
recipient reports and settings as `nessie_clients_outreach_*`. Template
list/get/create/update, variant save/translation and WhatsApp submission are
`nessie_clients_template_*`. These call the API screen's own services and carry
the credential's human, selected team and audit attribution. Reading needs
`clients_read`; preparation and Review need `clients_write`; Send and Resume
need the separately granted `clients_send`. A stale review refuses exactly as
it does from the screen. MCP cannot approve a human-only approval card.

## Verification

The worker gate also runs `test/db/outreach-multi.test.ts`: two separate OS
sender processes overlap on the same batch in Postgres while the first is held
at the provider boundary. Every recipient produces exactly one message. The
same scenario runs in `test:smoke:multi`; only UOA admission and the external
channel provider are fixtures, while claims, send keys and settlements are real.

`pnpm exec turbo run test:outreach --filter=@nessie/schemas --filter=@nessie/team-admin`
with `DATABASE_URL` exported (a migrated database). It covers the claim under
concurrency, the second look, the settle table, the stale horizon, cancel,
pause and revive, audience skip reasons, the audience reader, admission, the
epoch's immutability, and renderings for Czech, German, slang and misspelled
bodies.

The agent tools: `pnpm exec turbo run test:outreach --filter=@nessie/worker`
with `DATABASE_URL` exported. It covers a live manager's proposal in Czech,
German, slang and misspelled wording, a run nobody is live in storing the
definition only, a responder's batch approved by the manager in the
manager's language, the translation refusal, a replayed call, the template
list, and the gate.

`pnpm exec turbo run test:outreach --filter=@nessie/api`, with `DATABASE_URL`
exported, covers the API. It checks the routes' access and refusal codes, the
audience read as the caller, that the review's preview is the card's blocks,
the Send, Cancel and recipients, templates and their WhatsApp revisions,
Translate variant, and the approval effect as the presser, with its retry,
cancel and expiry.
WhatsApp approval and the template screens:
`pnpm exec turbo run test:outreach --filter=@nessie/api --filter=@nessie/admin`
with `DATABASE_URL` exported. It covers the state machine, event parsing,
positional fields in several languages, submission and who may submit,
signed and foreign events, the poll's ten-minute claim, an edit keeping the
approved wording sending, and Insert template's choice of wording. The
admin's part is unit-only; the template page's pictures are taken headless,
by the local headless outreach journey, outside CI.
