# Outreach

Clients › Outreach sends one short message to many people on one Clients
channel — SMS, email or WhatsApp — after one person approves it once. Each
recipient gets an ordinary Clients conversation message, so a reply lands in
the inbox like every other reply. This file is the standard for the tables,
the shared functions, the worker's delivery and the agent tools. The design and
its decisions are in
[the plan](../plans/2026-11-03-outreach-batches-and-templates.md). The contract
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
  An agent run with no live person stores only the definition. The approver's
  press reads it as them.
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
  than 90 seconds after the claim, so a slow provider cannot carry a claim to
  the four-minute horizon. A drain stops between two messages, and the rows
  not begun go back.
- **The channel's own sender.** SMS goes through `startCommsSmsConversation`.
  When the number already has a conversation, the text goes into it through
  `sendCommsSmsReply`, if the author may write there as any reply's author
  could. Otherwise the row fails `CONVERSATION_HELD`, because that
  conversation belongs to someone else. A batch an agent proposed is sent as
  that agent, on its standing SMS grant (`smsAgentPrepaidAuthority`), with
  the agent reply limits. A person's own batch is sent as them, through the
  injected `personSmsPrepaid` port. The worker has no person billing session
  today, so such a batch waits `senderUnavailable`. Email is always the
  presser's own first email, through `startCommsEmailConversation`
  (`@nessie/team-admin`, lifted from the API's
  `startHumanEmailConversation`, which now calls it). WhatsApp has no sender
  yet, and its rows wait.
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
mid-batch and a presser losing the channel. The settle-from-message table
runs as a unit test. The STOP write is
`packages/team-admin/test/outreach-stop-consent-db.test.ts`, in the
team-admin `test:outreach`.

## Consent, opt-out, STOP

- `purpose` is the compliance switch. **Marketing** reaches only people whose
  CRM consent is `confirmed`: `declined` and `not_confirmed` are left out,
  and so is a plain address with no record (`outreachConsentSkip`).
  **Service** is held back only by the hard stops.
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

- **Submit for approval.** `POST /api/comms/outreach/templates/:id/variants/:variantId/submit`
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
  stays for the person to fill before Send. A WhatsApp channel's page in
  Admin › Channels says how many approved templates it has and how many wait
  for Meta (`WhatsAppTemplatesLine`).

## Who may do what

Every read and write is inside the selected team. `loadOutreachBatch` finds a
batch only by its id within the caller's team, so another team's batch
answers exactly as a missing one does
([team model](team-model.md#the-team-is-the-data-boundary)). Sending needs a
grant on the channel. Organisation owners and admins have no separate send
path.

## Verification

`pnpm exec turbo run test:outreach --filter=@nessie/schemas --filter=@nessie/team-admin`
with `DATABASE_URL` exported (a migrated database). It covers the claim under
concurrency, the second look, the settle table, the stale horizon, cancel,
pause and revive, audience skip reasons, the audience reader, admission, the
epoch's immutability, and renderings for Czech, German, slang and misspelled
bodies.

WhatsApp approval and the template screens:
`pnpm exec turbo run test:outreach --filter=@nessie/api --filter=@nessie/admin`
with `DATABASE_URL` exported. It covers the state machine, event parsing,
positional fields in several languages, submission and who may submit,
signed and foreign events, the poll's ten-minute claim, an edit keeping the
approved wording sending, and Insert template's choice of wording. The
admin's part is unit-only; the template page's pictures are taken headless,
by hand, outside CI.
