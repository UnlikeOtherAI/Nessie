# Arrival watches

"Tell me when Montage replies." A person asks their Personal Assistant to watch
for something that has not arrived yet. The assistant sets up a watch. When a
matching email or Slack message arrives, the assistant wakes with the person's
instructions, reads the message and tells them. Arrivals that do not match cost
no model call.

A watch for one arrival answers in the conversation where it was asked, like a
one-off reminder. One that repeats gets a conversation of its own, like a
repeating schedule, and does not see the chat it was asked in
([agent conversations](../plans/2026-12-17-agent-conversation-organisation.md),
`isStandingTrigger`). The person can ask for either to be moved. A watch that
has ended is no longer listed as reporting anywhere.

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
`watch_for` gives it, as a trusted argument of the write that creates the
trigger (`createAgentTrigger`'s `arrivalWatch`), after it has checked the
account and senders. The expiry sweep and `stop_watch`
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
  It is always loaded for the Personal Assistant, beside `schedule_task`
  (`ALWAYS_ACTIVE_IDS` in `packages/runtime/src/tool-catalog.ts`). Loaded on
  demand, it loses to `schedule_task`: a "tell me when Wei sends the pricing"
  request becomes an hourly check that wakes a model every hour instead of
  once on the arrival. Its schema (about 1.6 KB) is the price, paid only in
  the Personal Assistant's runs, since no other catalogue holds it.
  Slack ids come from `slack_conversations_list` and `slack_messages_search`
  (`fromId`). A model told "#suppliers" tends to try the Nessie lookups
  first, so an empty `channel_find` or `people_search` names those tools
  ([comms connector](comms-connector.md)).
- `list_watches` lists the person's watches with their state. It loads on
  demand, while `list_scheduled_tasks` is always loaded, so a
  "what are you watching?" question tends to reach the schedule list first.
  In a run that holds `list_watches` (the Personal Assistant's own), that
  list ends by pointing at it.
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
sender identity. Whether a message is the awaited one is the woken assistant's
call, made from its instructions. When it is not, the assistant says nothing,
finishing with the trigger runs' quiet mark (`POLICY_WORK_QUIET_MARK`), and the
watch keeps watching. The wake's kickoff says so after the person's
instructions (`arrivalKickoff`, `comms-arrival-prompt.ts`).

- **Email** reuses `comms.email.received` (`docs/standards/email-triggers.md`).
  Gmail and Outlook arrival payloads carry `senderAddressKey` and
  `senderDomainKey`, keyed digests (HMAC under the deployment's at-rest key
  ring, `keyedDigest`) of the From address and its domain. The payload never
  carries the address, and a digest cannot be reversed by guessing addresses
  without the key. IMAP arrivals carry UID ranges; for a watch with senders,
  the dispatcher reads the From headers live (`emailArrivalSenderFacts`) and
  admits only the matching UIDs, each a delivery of its own.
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
  watch that has ended or has passed `until`, and a one-shot watch while an
  earlier wake is in flight or after one acted.
- An email watch's wake keeps the unattended mail confinement, but the mail
  outcome judge does not decide whether it speaks (`isArrivalWatchWake`,
  `run-outcome.ts`): telling the person is what the wake is for.

## One telling per watch

A wake is a delivery and its run: the run it started, or the run it was
drained into when the conversation was busy. A budget continuation keeps the
trigger. `arrivalWakeSql` reads two facts from them:

- **In flight:** a delivery is pending, its kickoff still waits behind another
  turn in the conversation, or its run is still pending, running or waiting.
- **Acted:** a run of the watch told the person something, through its own
  reply (`run-reply:<run>`) or a card, or a delivered wake ended other than by
  completing (failed, cancelled, or no run found). A run that completed
  without a word decided the arrival was not the awaited one.

A one-shot watch wakes again only when neither holds, so a reply that is not
the awaited one costs one wake and the watch keeps watching. A trigger cannot
record its fire in the transaction that starts its run: changing `enabled` or
`config` advances its launch revision (`advance_trigger_launch_revision`) and
would invalidate that run. So a one-shot watch claims each wake through
`queueTriggerRun`'s `canCommit` hook: `claimArrivalWatch` locks the trigger
row, then reads the facts above before the new delivery exists. Two arrivals
racing for the same watch queue one run; the second finds the first in
flight. A retried delivery claims the same way (`arrivalWatchClaim`). Refused,
it keeps its retry lease and the next poll asks again, until the earlier wake
ends quietly or the watch ends and its retries stop. A `repeat` watch wakes for each match until it ends.

The state a person sees is read from the watch alone (`arrivalWatchState`):
`arrived` once the sweep has ended a one-shot watch on a wake that acted
(`arrivedAt`), `ended` when it has `endedAt` or has passed `until`, and
`watching` otherwise, including while a wake is still deciding. Pausing is not
ending: until its date a paused watch stays `watching`, its trigger status says
Paused, and Resume brings it back. A wake the pause overtook, waiting behind a
busy conversation or not yet started, is discarded by Resume, or by the worker
when it picks the wake up before that, and its delivery marked `skipped`, so it
does not count as one that acted (`packages/db/src/discarded-trigger-wakes.ts`).
A wake a run has already taken keeps its delivery. `stop_watch` ends a watch whether or not it is paused.
The trigger record carries the state as `watchState` (`trigger-core.ts`), just
as it carries `done`.

## Ending

`sweepArrivalWatches` (`arrival-watch-expiry.ts`) runs on the 15-second trigger
tick. It ends a one-shot watch whose wake acted, and any watch past `until`. It
waits while a wake is in flight. A watch that is not running ends only at
`until`, and without a notice: the person paused it, or it stopped on a problem
(`error`, `needs_reauthorization`) they were already told of. A watch with a wake
in flight and one whose wakes all ended quietly are not candidates, so neither
crowds out watches that are due. Ending sets
`enabled: false` and `watch.endedAt`, plus `watch.arrivedAt` for a one-shot
watch that ended on its arrival. After the commit the conversation it reported
into is announced (`conversation.updated`), as when `stop_watch` ends one.

When a watch reaches `until` without a wake that acted, the person gets one
line in the conversation the watch reports into. The platform writes it without
a model, in the person's language (`personNoticeLanguage`): "Nothing arrived for
"<label>" by <date>, so I've stopped watching for it." A repeating watch that
did wake says it ran until that date. An answered one-shot watch says nothing
more, because the assistant has already spoken.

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
