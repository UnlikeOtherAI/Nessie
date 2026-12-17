# Arrival watches

"Tell me when Montage replies." A person asks their Personal Assistant to watch
for something that has not arrived yet. The assistant sets up a watch. When a
matching email or Slack message arrives, the assistant wakes in that
conversation with the person's instructions, reads the message and tells them.
Arrivals that do not match cost no model call.

## Shape

A watch is a private `event` trigger. Its target is the person's own PA
conversation, and its `config` holds:

- `events`: `comms.email.received` or `comms.slack.message`.
- `filter.connectionId`: the account. Optionally `filter.threadId` (a Gmail or
  Outlook thread, or a Slack thread) and `filter.conversationId` (a Slack
  channel or DM).
- `prompt`: the person's instructions, for example "summarise it in English,
  say nothing if it is only an out-of-office".
- `watch` (`ArrivalWatchSchema` in `packages/schemas/src/arrival-watches.ts`):
  `{version: 1, source, label, from?, until, repeat, endedAt?}`. `from` holds
  email addresses or `@domain`, or Slack member IDs; any one of them matches.
  `until` is 1–90 days away (30 by default).

`watch` is a server-owned config key (`trigger-config-identity.ts`). Only
`watch_for` writes it, in the same transaction that creates the trigger and
after it has checked the account and senders. The expiry sweep and `stop_watch`
end it. A generic trigger create, the trigger editor and the paired-agent
trigger write can neither turn an event trigger into a watch nor change one.

## Setting one up

The assistant has three tools (`packages/runtime/src/builtin-watch-tools.ts`,
`worker/src/run/watch-tools.ts`), offered only to the Personal Assistant and
working only in the person's own live turn:

- `watch_for` takes a label, instructions, the source, and one of `from`,
  `threadId` or `conversationId`. An email watch needs `from` or `threadId`,
  because watching every message in an account would wake the assistant for
  each one. A Slack thread needs its conversation. An IMAP mailbox has no
  thread ids, so a watch there names senders.
- `list_watches` lists the person's watches with their state.
- `stop_watch` ends one.

`resolveWatchAccount` (`worker/src/run/watch-accounts.ts`) picks the account.
It uses the only one the person has, or asks which one. Email covers connected
Gmail and Outlook accounts (with mail sync on) and personal IMAP mailboxes.
Slack covers the person's Slack connections in the selected team. A watch is
refused, with a link to the account's settings, when the assistant cannot read
that account's mail, or when it already reads the account's Inbox. In that
second case the mailbox routing already wakes it for every message.

## Matching without a model

Matching decides on structural facts only: account, thread, conversation and
sender identity. Whether a message is relevant is the woken assistant's call,
made from its instructions. The assistant may stay silent: unattended runs need
no written reply.

- **Email** reuses `comms.email.received` (`docs/standards/email-triggers.md`).
  Gmail and Outlook arrival payloads carry `senderAddressKey` and
  `senderDomainKey`, keyed digests (HMAC under the deployment's at-rest key
  ring, `keyedDigest`) of the From address and its domain. The payload never
  carries the address, and a digest cannot be reversed by guessing addresses
  without the key. IMAP arrivals carry UID ranges; for a watch with senders,
  the dispatcher reads the From headers live (`emailArrivalSenderFacts`) and
  admits only the matching UIDs.
- **Slack** imports (`comms-sync-page.ts`, and the webhook path in
  `comms-webhook.ts`) queue a `comms.slack.message` event for each new message
  from someone else. This happens only while the connection's owner has a live
  Slack watch on that connection, so Slack traffic costs nothing otherwise. The
  payload holds references and the sender's member ID. The text stays in the
  imported Slack, and the assistant reads it with `slack_thread_read` or
  `slack_messages_search`.
- `dispatchEventTriggers` (`trigger-events.ts`) admits a Slack arrival only
  from the `comms.slack` queue source, and only for a private PA home
  (`canReceivePersonalArrival`). A Slack event wakes watches only, never
  another event trigger. `openArrivalWatch` (`arrival-watch-gate.ts`) closes a
  watch that has ended, has passed `until`, or, if it does not repeat, already
  has a pending or delivered delivery.

## One wake per watch

A trigger cannot record that it fired in the transaction that starts its run.
Changing `enabled` or `config` advances its launch revision
(`advance_trigger_launch_revision`), and that would invalidate the run it had
just started. A one-shot watch therefore claims its single wake through
`queueTriggerRun`'s `canCommit` hook. `claimArrivalWatch` locks the trigger row
and commits the run only while the watch has no pending or delivered delivery.
Two arrivals racing for the same watch queue one run. The second finds the
claim taken. A `repeat` watch wakes once for each match until it ends.

The state a person sees is derived, never stored. `arrivalWatchState` gives
`arrived` once a match has been delivered (when `lastFiredAt` is stamped) and
`ended` when the watch has `endedAt` or has passed `until`. Otherwise it gives
`watching`. Pausing is not ending: a paused watch stays `watching`, its trigger
status says Paused, and Resume brings it back. `stop_watch` ends a watch
whether or not it is paused. The trigger record carries it as
`watchState` (`trigger-core.ts`), just as it carries `done`.

## Ending

`sweepArrivalWatches` (`arrival-watch-expiry.ts`) runs on the 15-second trigger
tick. It ends a watch that has arrived and does not repeat, and any watch past
`until`. It waits while a run of the watch, or a delivery, is still in flight.
Ending sets `enabled: false` and `watch.endedAt`.

When a watch reaches `until` without an arrival, the person gets one line in the
conversation. The platform writes it without a model, in the person's language
(`personNoticeLanguage`): "Nothing arrived for "<label>" by <date>, so I've
stopped watching for it." A repeating watch that did wake says it ran until
that date. An answered one-shot watch says nothing more, because the assistant
has already spoken.

## Where people see it

- **Home:** the watch's trigger page, `/admin/automations/triggers/<id>`. It
  shows Watching, Arrived or Ended, then the source, account, senders, thread
  or conversation, the instructions, the end date and whether it wakes once.
  A watch has no Edit and no Run now; the API refuses a manual fire. It can be
  paused and resumed while it is watching, but not once it has arrived or
  ended. A person changes a watch by asking
  their assistant.
- **Doorways:** `watch_for` and `list_watches` reply with the trigger link. The
  Personal Assistant's Triggers tab lists each watch with its state and a
  one-line summary. The person can open their own watch by id even without
  organisation admin rights (`trigger-readable.ts`), the same as their own
  email watches.
- **Programs:** `nessie_agent_triggers_list` returns watches with `watchState`.
  `nessie_agent_trigger_write` can switch one off or delete it.

## Limits and follow-ups

- Nessie rooms and Clients channels are not sources yet. A Nessie room message
  wakes agents through `createThreadMessage`, and a Clients message wakes only
  its responder (`queueClientsReplyRun`). Each needs its own content-free
  arrival event before it can be watched.
- Microsoft Teams has no ingest, so it cannot be watched.
- A Slack watch from specific people takes member IDs (`fromId` in Slack tool
  results). The assistant looks them up; the trigger page names the
  conversation, not the people.
- A paired-agent tool for creating a watch is a follow-up. Today only the
  Personal Assistant creates one, because it checks the account and senders
  first.

Tests: `worker/test/arrival-watch*.test.ts`, `packages/schemas/test/arrival-watches.test.ts`
and the payload assertions in `worker/test/comms-arrival-triggers.test.ts`.
