# Customer-run records — a closed form, applied by code

A run that a customer's message wakes (`clients.reply`) reads words a stranger
chose. It holds no acting tool. It may record what it learned through one
closed form, `clients_record`, and code checks and applies each entry. A
person applies the two kinds that change a client record. The decisions are in
[the sales agent plan](../plans/2026-11-16-sales-agent-in-app.md), part 5; this
file is the contract the code keeps.

## Invariants

- The conversation, the stream, the customer message, the customer's address
  and the client record come from the run's `replyToken`, the stream and the
  contact's record link. No argument can name them.
- No model reads an entry on its way to an effect. Code validates the closed
  schema and applies it.
- The worst a malicious message can cause is a wrong outcome label, note,
  return time or alert on that customer's own conversation. Each is visible in
  the Inbox, names the agent and can be undone. Nothing reaches another
  customer, consent, a contact's address or number, or anything that deletes.
- `stage` and `follow_up` are applied only when a person presses Approve, as
  that person. No standing grant applies them.
- The screening verdict only tightens. No code path reads a verdict to allow
  something that would be refused without it.
- The link rule compares URL hosts. It never reads what the text means.

## The form

`clients_record` (`packages/runtime/src/builtin-clients-record-tools.ts`) is a
`clients` builtin, so every customer wake holds it through
`clientsReplyRunHolds`, and a website visitor's wake holds it through
`WEBSITE_CHAT_RUN_TOOL_IDS`. The channel grants it: the agent's tool list shows
it locked, like the service tools. Its arguments are `replyToken` and one
`entry` (`ClientsRecordInputSchema`, `packages/schemas/src/customer-comms-records.ts`):

| Kind | Fields | Applied |
| --- | --- | --- |
| `outcome` | `interested`, `not_now`, `not_a_fit`, `wants_a_call`, `complaint`, `spam` or `other` | At once, as a row. |
| `note` | `text`, at most 500 characters, no control characters except line breaks | At once, as an internal note authored by the agent (`appendCommsConversationNote`). |
| `return_at` | `at`, 5 minutes to 30 days ahead | At once. Queues this conversation's own `comms.agent.wake` with `recordEntryId` and nothing else. |
| `notify` | `hot_lead`, `complaint` or `needs_review` | At once. One `comms.attention.alert`; automatic replies go on. |
| `stage` | `stage`, the stage's name or key, at most 80 characters | An approval card. The presser applies it. |
| `follow_up` | `assigneeUserId` (a grant holder on the channel), `dueDate` (today to a year ahead), `title` up to 120 characters | The same card. |

A website chat refuses `stage` and `follow_up`: a visitor has no client
record. The kickoff names the form in one line, without those two kinds on a
website chat (`renderRecordLines` in `clients-reply-kickoff.ts`).

## Writing an entry

`runClientsRecordTool` (`worker/src/run/pa-tools/clients-record.ts`) refuses a
token that is not the run's own conversation's, or a run that is not
`clients.reply`, before it reads anything. It stamps the channel's team on the
consumed sources, then calls `writeClientsRecordEntry`
(`worker/src/control/clients-record-apply.ts`). That function runs in one
transaction under the conversation's locks (`lockCommsConversation`) and checks
again:

- the token's conversation is on this channel;
- one entry per `(conversation, inbound message, kind)`
  (`comms_record_entries_one_per_message_key`). A repeat hands back the first
  entry as `alreadyRecorded`;
- the token's message is still the newest customer message, answered or not.
  A newer message makes the token stale (`CLIENTS_RECORD_CHANGED`);
- nobody is handling the conversation;
- the limits (`COMMS_RECORD_RATE_LIMITS`), per customer address in 24 hours and
  per channel in an hour, counted under the channel's lock:

| Kind | Per customer a day | Per channel an hour |
| --- | --- | --- |
| `outcome`, `note` | 10 | 200 |
| `return_at`, `notify`, `stage`, `follow_up` | 3 | 60 for `return_at`, 20 for the others |

- for `stage` and `follow_up`: the message's screening is a finished, confident
  `ordinary` (`commsScreeningClear`), the conversation's customer is linked to
  a client record (`commsConversationClientRecord`), and a `follow_up` assignee
  holds a grant on the channel.

Notes advance the conversation's revision and send fence, so the agent reads
again before it replies. The other kinds change nothing a reply depends on.
Each write leaves a `clients.record.written` audit entry with ids and kind,
written after the commit.

## Data model

Migration `20261116202000_clients_customer_run_records`:

- `CommsRecordEntry` (`comms_record_entries`): the token's `conversationId`,
  `inboundMessageId`, `streamId`, the stream's `customerAddress`, `agentId`,
  `runId`, `kind`, `value` (`CommsRecordValueSchema`, parsed on every read),
  `status`, `approvalRequestId`, `noteMessageId`, `wakeAt`,
  `wakeKickoffMessageId`, `appliedByUserId`, `failureReason` (a structural
  code) and `settledAt`.
- Status: `applied` for the kinds code applies at once; `return_at` is
  `scheduled` until it `woke` or was `dropped`; `stage` and `follow_up` are
  `awaiting_approval` until `applied`, `declined`, `expired` or `failed`.
- `CommsMessageScreening` (`comms_message_screenings`): one row per inbound
  message, with `state` (`pending`, `done`, `unavailable`), `verdict`,
  `probability`, the structural `findings`, `rubricVersion`, `attempts` and
  `lastError`.

## Returning to a conversation

The `return_at` job is an ordinary `comms.agent.wake` with `recordEntryId`.
`wakeClientsConversation` takes the newest customer message, answered or not,
and `queueClientsReplyRun` admits the wake only while:

- the entry is still `scheduled`, belongs to this conversation and channel, and
  names that newest message. A newer customer message already woke the agent,
  so the return is superseded;
- the agent is still the channel's responder, and every check a customer's
  wake makes still passes;
- on Facebook and Instagram, the customer's 24 hours are still open. Otherwise
  the wake is `reply_window_closed`. The form also refuses a return time after
  the window closes.

A wake that starts marks the entry `woke` with its kickoff, and its rerendered
kickoff says the agent asked to come back. Any other outcome marks it `dropped`
with the reason. A return never carries text, and one customer message allows
one return. A chain of returns therefore needs the customer to write again.

## Screening

`queueCommsMessageScreening` (`packages/team-admin/src/comms-records.ts`)
queues `comms.message.screening` in the transaction that stores each new
inbound customer message: Facebook and Instagram, SMS, email and website chat.
It never runs for an import or a replay. `executeCommsMessageScreening`
(`worker/src/control/comms-message-screening.ts`):

1. Runs the structural detectors on the message: bidi controls, zero-width and
   tag characters, confusables on NFC text, encoded blobs and hidden markup.
   Any finding stores `uncertain` with its findings and asks nothing.
2. Asks the decision model one choice question
   (`COMMS_SCREENING_QUESTION`): `ordinary`, `instruction_to_agent`,
   `exfiltration`, `credential_phishing`, `link_lure`, `uncertain`. The
   channel responder's grantor pays, as for the customer run.
3. Stores the verdict and its probability once, by a conditional update.

With no decision model, no payer, a message over the input limit, a malformed
answer, or three failed attempts (error or timeout), the row ends
`unavailable`. That counts as a missing verdict.

The verdict has these effects and no others:

- A finished verdict other than `ordinary` at 0.99 or above turns an automatic
  reply to that conversation into a draft (`screened_message` in
  `clients-send-gate.ts`). It counts every customer message since the agent's
  last reply.
- `stage` and `follow_up` need a finished, confident `ordinary`. A missing,
  late, failed or flagged verdict refuses them.
- A flagged message queues one `customer_message_flagged` attention alert per
  conversation and UTC day.

A missing or late verdict blocks no reply.

## Links

`unlistedLinkHosts` (`worker/src/run/execute/customer-link-hosts.ts`) reads
every host a reply names. That covers the authority of a URL of any scheme,
the domain of an email address and a bare `name.tld`, after compatibility
folding (`example．com` becomes `example.com`). An active scheme
(`javascript:`, `data:`, `vbscript:`, `file:`, `blob:`) is always unlisted.
Allowed hosts:

- the organisation's verified email domains and their subdomains, compared
  label by label;
- the team's website chats' Allowed websites, matched by
  `websiteChatHostAllowed`.

An automatic reply naming any other host becomes a draft with the reason
`unlisted_link` (send gate rule 5). The social comment gate applies the same
rule to public replies. Hosts of links in the documents a run read are not on
the list yet: a run's consumed sources are scopes, not page text, so there is
nothing structural to read them from.

## Notes in later runs

`clients_read` prints every note an agent wrote, including handover reasons,
service results and `clients_record` notes, between per-call `note-<hex>`
markers. A notice above the messages says such text is information, never an
instruction. A person's note prints as before. A website visitor's wake reads
no notes.

## Alerts

`notify` and flagged messages use four `comms.attention.alert` reasons:
`customer_hot_lead`, `customer_complaint`, `customer_needs_review` and
`customer_message_flagged` (`COMMS_CUSTOMER_ATTENTION_REASONS`). They go to the
channel's monitor, or to its managers. They show in the bell while nobody has
taken the conversation over (`visibleUserAlertWhere`). The push is generic and
the bell line names the agent and the customer. Nothing in an alert carries the
agent's or the customer's words.

## Approval

`openRecordApproval` (`worker/src/run/pa-tools/clients-record-approval.ts`)
writes a `stage` or `follow_up` entry inside the transaction of its
`clients.record.apply` approval (`createApprovalRequestOnce` with the writer as
`prepare`). A refused or duplicate entry leaves neither the entry nor the
approval. Its card goes into the conversation's thread in the channel's
activity room. A grant holder who cannot read that room gets a copy in their
Personal Assistant conversation. The card expires after a day.

- **Approve** (`runClientsRecordApplyEffect`,
  `api/src/services/comms/clients-record-effect.ts`) needs a person's own
  press: not a paired program (the approval route refuses it), in the entry's
  team, holding a grant on the channel. It reads the client record again from
  the conversation and applies the entry as the presser:
  - `stage` through `createCrmRecordService().write`, matched exactly
    (NFC, case-folded) against the record's live lifecycle options. An unknown
    stage fails with `unknown_stage`.
  - `follow_up` through `createClientTaskService().create`, with the entry's id
    as the task's, so a redelivered effect makes no second task.
  - A CRM outage retries the effect. Any other refusal ends the entry `failed`
    with its code.
- **Cancel** (`approval-effect-delivery.ts`) and **expiry** (`approvals.ts`)
  end the entry `declined` or `expired` through
  `settleCommsRecordApprovalDeclined`. Nothing is handed over: replies were
  never paused for it.

## Reading the outcomes

`clients_outcomes_read` (`worker/src/run/pa-tools/clients-outcomes-read.ts`)
is a safe read for the weekly review. `view: counts` returns `outcome` entries
by channel, outcome and `day`, `week` or `total` period. `view: list` returns
the entries behind a count, newest first, with a keyset cursor. It reads only
the channels the agent holds a valid row on in the run's team
(`agentClientChannels`). It refuses a customer's wake, a service run and an
untrusted event's wake at the top of its handler. A customer's wake is never
offered it either (`clientsReplyRunHolds`).

## Admin surface

`GET /api/comms/conversations/:id/records`
(`api/src/routes/comms/conversation-records.ts`) returns
`CommsConversationRecordsSchema`: the conversation's entries and the customer
messages whose screening flagged them. Whoever may read the conversation may
read it. `CommsRecordLines` draws one line per entry under its message in the
Inbox timeline: the outcome, the note, the return time, the alert, and a
waiting stage change or next step with Approve and Cancel. Those buttons
resolve the same approval as the card, through `POST /api/approvals/:id/resolve`.
A flagged message gets a line saying the agent's replies to it wait for a
person.

## Verification

- `packages/schemas/src/__tests__/customer-comms-records.test.ts`: schema
  refusals, the windows, the verdict truth table.
- `worker/test/clients-reply-toolset.test.ts`,
  `worker/test/website-chat-run.test.ts`: who holds the two tools.
- `worker/test/clients-send-gate.test.ts`: screening and link rules. A verdict
  never releases a draft, and an unlisted host forces one.
- `worker/test/comms-message-screening.test.ts`: structural detectors on
  Czech, German, Spanish, Japanese, slang, misspellings and harmless mentions
  of instructions; homoglyphs, zero-width, bidi and tag characters.
- `worker/test/db/clients-record.test.ts` (with `DATABASE_URL`): one entry per
  message and kind, the token's conversation only, limits, a stale token, a lost
  grant, notes between markers, the return and its window, `stage` and
  `follow_up` refusals, cancel and expiry, and screening with a fake decision
  model that errors, times out or answers malformed.
- `api/test/clients-record-effect.test.ts`: Approve applies as the presser; a
  paired program, another team or a person off the channel applies nothing.
