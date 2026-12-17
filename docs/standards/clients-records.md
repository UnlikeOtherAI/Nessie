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
- A customer's wake acts on its own conversation only, on every channel kind,
  website chat included. `clients_reply`, `clients_handover`,
  `clients_services`, `clients_ask`, `clients_service_request`,
  `clients_read` and `clients_record` refuse any other conversation before
  they read anything (`customerWakeOwnConversation` in `clients-tools.ts`),
  and `handOverCommsConversation` refuses it again when its caller passes the
  wake's own conversation as `onlyConversationId`.

## The form

`clients_record` (`packages/runtime/src/builtin-clients-record-tools.ts`) is a
`clients` builtin, so every customer wake holds it through
`clientsReplyRunHolds`, and a website visitor's wake holds it through
`WEBSITE_CHAT_RUN_TOOL_IDS`. The channel grants it: the agent's tool list shows
it locked, like the service tools. Its arguments are `replyToken` and one
`entry` (`ClientsRecordInputSchema`, `packages/schemas/src/customer-comms-records.ts`):

| Kind | Fields | Applied |
| --- | --- | --- |
| `outcome` | `interested`, `not_now`, `not_a_fit`, `wants_a_call`, `won` (the customer agreed to buy, booked or ordered in this conversation), `complaint`, `spam` or `other` | At once, as a row. |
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

- the token's conversation is on this channel, and its revision and send
  fence are still the token's: a note, a take-over or a role change since the
  read makes the token stale (`CLIENTS_RECORD_CHANGED`);
- the agent's role and its pinned authority, prepared before the locks with
  `prepareRoleAuthority` and checked again under them: a role removed, turned
  to `read` or re-granted by someone else writes nothing (`CLIENTS_RECORD_ROLE`);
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
  a client record (`commsConversationClientRecord`) — the same record the tool
  froze before the locks, or the entry is refused — and a `follow_up` assignee
  holds a grant on the channel. The frozen record is stored on the entry
  (`clientRecordRef`) and in the approval's context.

Notes advance the conversation's revision and send fence, so the agent reads
again before it replies. The other kinds change nothing a reply depends on.
Each write leaves a `clients.record.written` audit entry with ids and kind,
written after the commit.

## Data model

Migrations `20261116202000_clients_customer_run_records` and
`20261116204000_clients_record_hardening`:

- `CommsRecordEntry` (`comms_record_entries`): the token's `conversationId`,
  `inboundMessageId`, `streamId`, the stream's `customerAddress`, `agentId`,
  `runId`, `kind`, `value` (`CommsRecordValueSchema`, parsed on every read),
  `status`, `approvalRequestId`, `noteMessageId`, `wakeAt`,
  `wakeKickoffMessageId`, `appliedByUserId`, `failureReason` (a structural
  code), `clientRecordRef` (a `stage` or `follow_up` entry's frozen
  `ClientTaskReference`) and `settledAt`.
- Status: `applied` for the kinds code applies at once; `return_at` is
  `scheduled` until it `woke` or was `dropped`; `stage` and `follow_up` are
  `awaiting_approval` until `applied`, `declined`, `expired` or `failed`.
- `CommsMessageScreening` (`comms_message_screenings`): one row per inbound
  message, with its channel (`endpointId`, indexed with `createdAt` for the
  daily cap), `state` (`pending`, `done`, `unavailable`), `verdict`,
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

Before anything is asked, the job skips a message no automatic reply can
follow: the channel's agent is not on **Replies automatically**, or its
website chat's automatic replies are paused (`websiteChatAutoRepliesPaused`).
The row ends `unavailable` with `skipped_no_automatic_reply`. Then it claims
the screening by counting the attempt. Every other message is screened: no
count per channel or day skips one, so a busy channel's automatic replies keep
going out. The former daily cap of 300 per channel, its `skipped_daily_cap`
reason and its `customer_screening_limit` alert are gone; outsiders' floods
are met by the public per-visitor limits and the reply caps instead.

1. Runs the structural detectors on the message: bidi controls, zero-width and
   tag characters, confusables on NFC text, encoded blobs and hidden markup.
   Any finding stores `uncertain` with its findings and asks nothing.
2. Asks the decision model one choice question
   (`COMMS_SCREENING_QUESTION`): `ordinary`, `instruction_to_agent`,
   `exfiltration`, `credential_phishing`, `link_lure`, `uncertain`. The
   channel responder's grantor pays, as for the customer run.
3. Stores the verdict and its probability once, by a conditional update, in
   the same transaction as its alert.

With no decision model, no payer, a message over the input limit, a malformed
answer, or three failed attempts (error or timeout), the row ends
`unavailable`.

The verdict has these effects and no others:

- An automatic reply needs a finished, confident `ordinary` (0.99 or above)
  for every customer message it answers: each one since the last reply to the
  conversation, counted rather than listed, so a flood cannot hide a flagged
  one (`coveredScreeningBlock` in `clients-send-gate.ts`). A flagged message
  makes the reply a draft with `screened_message`; an unavailable or skipped
  one with `screening_unavailable`. A screening still running is waited for,
  polling the row, for at most `COMMS_SCREENING_SEND_WAIT_MS` (8 seconds);
  then the reply is a draft with `screening_pending`. The send's claim asks
  the same question again after it claims the reply row, unless a person
  released that exact call (a consumed `clients_reply` approval whose frozen
  arguments are these). Email replies are always a person's Send, so the
  claim does not ask there.
- `stage` and `follow_up` need a finished, confident `ordinary`. A missing,
  late, failed or flagged verdict refuses them.
- A flagged message queues one `customer_message_flagged` attention alert per
  conversation and UTC day, and at most five an hour per channel, counted
  under the channel's alert lock in the transaction that settled the verdict.

## Links

`unlistedLinkHosts` (`worker/src/run/execute/customer-link-hosts.ts`) finds
every URL-like piece of a reply and reads its host with the URL parser, as a
browser would: a URL of any scheme (extra slashes, backslashes and
`https:host` included), a scheme-relative `//host`, the domain of an email
address, a bare `name.tld`, a dotted IPv4 address and an IPv6 literal. The
parser removes userinfo, lower-cases, writes IDN as punycode and normalises
numeric IPv4 forms; a trailing dot is dropped. Compatibility dots
(`example．com`, `example。com`) are folded first. An active scheme
(`javascript:`, `data:`, `vbscript:`, `file:`, `blob:`, `filesystem:`) is
always unlisted, and a piece with no single readable host is
`UNREADABLE_LINK`, which is never allowed. Allowed hosts:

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
`customer_message_flagged` (`COMMS_CUSTOMER_ATTENTION_REASONS`). The fifth,
`customer_screening_limit`, is no longer raised; it stays so alerts already
sent still read. They go to the
conversation's assignee while the assignee holds a role on the channel,
otherwise to the channel's monitor, or to its managers. They show in the bell
while nobody, or the reader as its assignee, has taken the conversation over
(`visibleUserAlertWhere`). A press opens the conversation; the conversation
route takes no message anchor, so it does not scroll to the message that
caused the alert. The push is generic and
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

The card's stored text is a fixed sentence with the channel's name
(`recordCardContent`); nothing a customer or the agent wrote is stored as the
card. The admin draws it from the entry, as the viewer reads the
conversation's records (`CommsRecordApprovalCard`, which renders the Inbox's
own `CommsRecordLines`), as literal text. A model that later reads the card —
in the activity thread or an approver's Personal Assistant conversation —
reads its customer's name or address, the proposed stage and the next step's
title between fresh `note-<hex>` markers under `CLIENTS_RECORD_CARD_NOTICE`
(`loadClientsRecordCardNotes`, joined to the card's state note in
`prompt-conversation.ts`), never as assistant prose.

- **Approve** (`runClientsRecordApplyEffect`,
  `api/src/services/comms/clients-record-effect.ts`) needs a person's own
  decision in the entry's team and a grant on the channel. A paired program
  can submit that decision for the person with `approvals_write`. Delivery
  requires the committed receipt for that person, connection, and entry's
  approval. It reads the client record again from
  the conversation; when that is no longer the frozen `clientRecordRef`, the
  entry ends `failed` with `record_changed` and nothing is applied. Otherwise
  it applies the entry as the presser:
  - `stage` through `createCrmRecordService().write`, matched exactly
    (NFC, case-folded) against the record's live lifecycle options. An unknown
    stage fails with `unknown_stage`.
  - `follow_up` through `createClientTaskService().create`, with the entry's id
    as the task's, so a redelivered effect makes no second task.
  - A CRM outage retries the effect. Any other refusal ends the entry `failed`
    with its code.
- **Cancel**, **expiry**, and **loss of the paired resolver's authority**
  end the entry `declined`, `expired`, or `failed` through the same
  settlement. Replies continue under their existing settings.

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

`GET /api/v1/comms/conversations/:id/records`
(`api/src/routes/comms/conversation-records.ts`) returns
`CommsConversationRecordsSchema`: the conversation's entries and the customer
messages whose screening flagged them. Whoever may read the conversation may
read it. A `stage` or `follow_up` entry carries its `proposal`, read as the
viewer: the frozen client record, its name and current stage from the
viewer's own CRM (`readClientForRecordLine`), and the assignee's name from the
people directory; a name that could not be read is null. `canDecide` is true
only for somebody who holds a role on the channel.

`CommsRecordLines` draws one line per entry under its message in the Inbox
timeline: the outcome, the note, the return time, the alert, and a stage
change or next step said whole — "proposes moving [client] from [stage] to
[stage]", or "proposes a next step for [client]: [title], assigned to
[person], due [date]" — labelled as the agent's suggestion. Approve and
Cancel resolve the same approval as the card, through
`POST /api/v1/workflows/approvals/:id/resolve`; they are offered only to a reader who may
decide, and Approve only when a next step's assignee can be named. Anyone
else reads "Waiting for a person who answers this channel". An applied line
says what happened ("Moved …", "Next step created for …"); a cancelled,
expired or failed one shows its own icon and its reason, and a failed or
expired one links to the client record. A flagged message's line says:
"Check this message before replying. It may contain instructions aimed at the
agent."

## Verification

- `packages/schemas/src/__tests__/customer-comms-records.test.ts`: schema
  refusals, the windows, the verdict truth table.
- `worker/test/clients-reply-toolset.test.ts`,
  `worker/test/website-chat-run.test.ts`: who holds the two tools.
- `worker/test/clients-send-gate.test.ts`: screening and link rules. A verdict
  never releases a draft, an unavailable or pending screening forces one after
  a bounded wait, a flood cannot hide a flagged message, and an unlisted host
  forces one.
- `worker/test/customer-link-hosts.test.ts`: hosts read by the URL parser —
  extra slashes, scheme-relative references, userinfo, IDN, trailing dots,
  case, IPv4 and IPv6 literals, bare domains — and unreadable links.
- `worker/test/clients-record-card.test.ts`: the stored card holds no customer
  text; a later run reads its fields between markers.
- `worker/test/db/clients-record-hardening.test.ts` (with `DATABASE_URL`): a
  customer's wake refused another conversation's handover, reply and services;
  the role and the token's revision re-checked under the locks; a website
  visitor refused `stage` and `follow_up`; alerts to the assignee; screening
  skipped without automatic replies and stopped at the daily cap.
- `worker/test/db/social-comment-gate.test.ts`: the link rule on public replies.
- `api/test/conversation-records.test.ts`: the whole action and `canDecide`.
- `worker/test/comms-message-screening.test.ts`: structural detectors on
  Czech, German, Spanish, Japanese, slang, misspellings and harmless mentions
  of instructions; homoglyphs, zero-width, bidi and tag characters.
- `worker/test/db/clients-record.test.ts` (with `DATABASE_URL`): one entry per
  message and kind, the token's conversation only, limits, a stale token, a lost
  grant, notes between markers, the return and its window, `stage` and
  `follow_up` refusals, cancel and expiry, and screening with a fake decision
  model that errors, times out or answers malformed.
- `api/test/clients-record-effect.test.ts`: Approve applies as the presser; a
  paired program, another team or a person off the channel applies nothing;
  a relinked conversation settles `record_changed`.
