# iMessage on a Mac

While the owner's Mac is on and Nessie Computer runs, the iMessages that reach
that Mac's Messages app arrive in Nessie, and agents can send iMessages through
that Mac as its owner. Only a Mac offers it. Windows and Linux computers never
report it and Nessie never shows it there, not even a disabled control.

This file is the authoritative standard. The daemon half and its wire are in
the public executor repository: [`executor/docs/imessage.md`](../../executor/docs/imessage.md)
and `executor/packages/protocol/src/executor-imessage.ts`.

## Where the code lives

| Area | Code |
|---|---|
| Wire (heartbeat fields, delivery exchange, `imessage.send`) | `executor/packages/protocol/src/executor-imessage.ts`; heartbeat fields and the operation key in `executor.ts` |
| Mac daemon | `executor/src/imessage/` — `chat-database.ts` (read-only `chat.db`), `attributed-body.ts`, `messages-script.ts` (AppleScript), `imessage-bridge.ts`, `imessage-cursor.ts`, `imessage-delivery.ts`, `imessage-operation.ts`, `imessage-daemon.ts` |
| Storage | `ExecutorIMessage` and `ExecutorIMessageRecipient` (`api/prisma/migrations/20261111180000_executor_imessage`) |
| Switch, Mac report, health | `packages/executor-manage/src/imessage-state.ts`, `imessage-person.ts` |
| Delivery intake | `packages/executor-manage/src/imessage-intake.ts`; by mode in `api/src/services/imessage-delivery.ts`: the owner's home (`packages/team-admin/src/personal-imessage-inbox.ts`) or the owner-only Clients channel (`imessage-clients-channel.ts`) |
| Owner-only Clients channel | `packages/team-admin/src/comms-endpoint-owner.ts` (`commsEndpointVisibleTo`), `api/src/services/comms/access.ts` (`commsEndpointsForTeams`, `eligibleEndpointGrantees`) |
| Clients replies | `packages/team-admin/src/imessage-clients-reply.ts`, `packages/executor-manage/src/imessage-outbox.ts`, the `imessage` branch of `api/src/services/comms/reply.ts` |
| Sending authority | `packages/executor-manage/src/imessage-command.ts`, the chat binding in `executor-chat-binding.ts` |
| First-message approval | `worker/src/run/execute/imessage-send-gate.ts`; `IMESSAGE_SEND_TOOL_ID` in `packages/runtime/src/builtin-approval-gates.ts` |
| Routes | `api/src/routes/executor-imessage.ts`: `GET`/`PUT /api/executors/:executorId/imessage`; `executor-imessage-daemon-routes.ts`: `POST /api/executor-daemon/imessage/messages` and `/sent` |
| Computer page | `admin/src/components/features/executors/home/ComputerIMessagePanel.tsx`, `admin/src/facades/executors/imessage.ts` |

## The address and where messages go

The owner sets two things beside the switch on the Mac's Overview.

- **Address.** The Mac reports the addresses its signed-in account can be
  reached at — macOS keeps them in the `com.apple.madrid` preferences as
  `IMD-IDS-Aliases` (`selectedAliases`, read with `plutil`) — phone numbers
  first. The dropdown defaults to the first phone number, and to the first
  email address only when there is none. The chosen address is the channel's
  identity: its name in Clients and the address sends must come from. Inbound
  does not change: everything that reaches the account arrives, and each
  message records which of the owner's addresses it reached
  (`destination_caller_id`).
- **What Messages actually sends from.** AppleScript cannot choose the caller
  ID, and macOS 27 keeps "Start new conversations from" nowhere a program can
  read. Messages sends from a chat's own address in an existing chat, and from
  that setting in a new one, so the Mac reads the evidence from `chat.db`: the
  address of the owner's last message in that one-to-one chat, or of the first
  message of the newest chat the owner began. When that is not the chosen
  address the Mac reports `sends_from_other_address`, a health state like the
  others, and the Overview names both addresses and the remedy (set "Start new
  conversations from" in Messages › Settings › iMessage, or choose that address
  here). A send it predicts would leave from another address is refused before
  anything is sent (`IMESSAGE_SENDS_FROM_OTHER_ADDRESS`); a sent message reports
  the address `chat.db` recorded, never the chosen one by assumption. It fails
  closed: a send to somebody with no one-to-one chat history, on a Mac where
  the owner never began a chat, has no evidence of its address and is refused
  with the same code and remedy (start one conversation in Messages from the
  chosen address); so is any send while no address is chosen.
- **Where messages go.** **Clients and my Personal Assistant** (the default,
  because Ondrej asked for the number to "automatically become available for
  me personally in the client section") or **Only my Personal Assistant**.
  Changing it moves only new messages; history stays where it is.

## The owner-only Clients channel

Clients mode keeps one `CommsEndpoint` per Mac, provider `imessage`, in the team
iMessage was switched on in, made the moment Clients mode is in force so its
doorway works before the first message. It is owner-only (`ownerUserId`, which
a CHECK requires for `imessage` and a restrictive foreign key never lets fall
to null): these are private messages read with Full Disk Access.

- **Visibility.** `commsEndpointVisibleTo` is applied at the chokepoint
  (`commsEndpointsForTeams`, which the conversation list, counts, search,
  overview and per-conversation access read through) and at every other
  person-facing endpoint read: the endpoint list and directory, sync, channels,
  activity rooms, the manager check, the reader check and the account
  attention count. Another member — an organisation owner or admin included —
  never sees the endpoint, its conversations, unread counts, search hits or
  contacts derived from it. The predicate is chosen per request
  (`commsEndpointsVisibleToActor`): a paired agent acting for the owner
  (`actionContext.agentCredentialId` — an MCP client, or a CLI agent on the
  device grant) reads shared channels only, so every MCP Clients tool and the
  REST API under an agent credential find nothing of it. Decision: the owner's
  own Personal Assistant is the only agent that reads or sends on this channel.
  The file check (`canAccessCommsMessageAttachment`) names the owner alone too.
- **No team machinery.** There is no enrolment, no responder step and no agent
  grant: the owner holds the one manager grant and is assigned every
  conversation; grant candidates and grants name the owner alone
  (`eligibleEndpointGrantees`). No agent may be added, no internal-event scope
  accepts it, and the provider lists that drive automatic replies, outreach,
  services, contact backfill and CRM suggestions never include `imessage`.
  Inbound never resolves a contact identity, so no team contact or CRM record
  learns who the owner talks to; showing a match against an existing team
  contact is a read the Clients reader already makes. CRM suggestion review
  never runs on it — the reply settlement skips its queue, the inbox's review
  poll reads shared channels only, and the review job refuses an owner-only
  message before any model is asked — so no message, the owner's own included,
  reaches Jev or an extraction model. Realtime `comms.updated` for its
  conversations goes to the owner's user scope only (`commsConversationAudience`,
  used by every publisher that announces one conversation).
- **Both directions.** In Clients mode the Mac also delivers the owner's own
  messages (`is_from_me`, written on the Mac, an iPhone or through Nessie) as
  outbound rows, so the thread mirrors the Messages chat. Messages' GUID is the
  provider id, deduplicated per stream. Personal Assistant mode still delivers
  only other people's messages.
- **Clients replies.** The owner's Send goes through the ordinary reply
  lifecycle. Decision: it reaches the Mac in the heartbeat answer's
  `imessageOutbox` rather than as an `imessage.send` executor command, because
  every executor command belongs to an agent run (a binding needs a run and an
  agent candidate, and the daemon refuses a command without a run id) and a
  person pressing Send has neither; inventing a run would be a second authority
  path. Everything else is the same: the same Mac-side send with the same
  switch and address checks, and the same owner-only rule (only the channel's
  owner, only while iMessage is in force). The checks that can fail — the text
  (`ExecutorIMessageSendTextSchema`, the very schema the Mac checks: 1 to 4,000
  UTF-16 code units, so an emoji counts as two), owner, a group chat,
  "Only my Personal Assistant" mode (`IMESSAGE_ASSISTANT_ONLY`: the Mac collects
  Clients replies in Clients mode only), switch, a Mac that is off, asleep or
  paused (`IMESSAGE_MAC_OFFLINE`) — run before the reply is claimed, so a
  refusal keeps the draft and nothing is queued; the composer names each one in
  its own sentence. A claimed reply is handed to the Mac once
  (`providerDeliveryStatus = handed_to_mac`), sent, and settled from the Mac's
  signed report (`POST /api/executor-daemon/imessage/sent`, domain
  `nessie.executor.daemon.imessage_sent.v1`) with the address it left from. One
  the Mac never collects fails after two minutes; one it collected but never
  reported becomes `delivery_unknown` after ten. Nothing is resent.
  - The hand-over takes the channel's lock, the one recovery holds while it
    decides, and hands over only a reply still `dispatching`, so a reply the Mac
    holds is never also failed as never collected.
  - The heartbeat carries outbox items in a loose wire shape
    (`ExecutorIMessageOutboxWireItemSchema`) so no reply's content can fail the
    heartbeat; the Mac checks each item alone and reports one it cannot send as
    refused. It reports each outcome on its own, on every heartbeat until
    Nessie answers for it (20 attempts), so a report Nessie rejects holds back
    nothing else.
  - A send Messages never answered (the AppleScript timed out) is looked up in
    `chat.db`: reported `sent` if it is there, otherwise `unknown`, which
    settles as `delivery_unknown` — never `failed`, never resent.
  - In Clients mode the Mac also reads its own sent message back, so that copy
    can be stored before the report arrives. Settling the reply removes the copy
    first (as Meta's echo is removed), so the two never clash on the stream's
    provider id; a copy arriving after the reply settled adds nothing.
- **The Personal Assistant** — the only agent that reads or sends iMessages
  (see "Only the Personal Assistant" under Sending) — sends in both modes with
  `executor_imessage_send` and its first-message approval; in Clients mode what it sends comes back with
  the Mac's own messages, so it appears in that person's conversation. The
  owner's own Personal Assistant, acting for them, reads the channel through
  `clients_list` and `clients_read` only; no other agent does. Every read is
  stamped on the run as the owner's `user` scope, not the team's, so an answer
  built from it is disclosed to the owner alone
  ([disclosure boundaries](disclosure-boundaries.md)). No Clients action tool —
  reply, outbox, outreach, a question to a colleague, a service request — sees
  the channel at all; a read of it offers no reply token and points to
  `executor_imessage_send`. Nothing is copied into the PA home.

## Who may have it

These are the computer owner's private messages.

- **Off by default.** Only the computer's pairing owner reads or changes the
  switch. Anyone else, an organisation owner or admin included, gets
  `EXECUTOR_NOT_FOUND`, and the Overview never shows them the section.
- **Only on a computer that is theirs alone.** A private-scope computer can
  still be shared, so "private" here means private scope *and* no whole-team
  share, no project share and no named person besides the owner
  (`executorIsOwnersAlone`). Turning it on elsewhere is refused. A share made
  later suspends it (`inForce` false, the Overview says so, the Mac is told
  `enabled: false`); making the computer "Just me" again resumes it without a
  new switch.
- **Nothing becomes team-visible.** Messages go only to the owner, in the team
  the switch was turned on in: their owner-only Clients channel or their own
  Personal Assistant home.

### Local permission

The executor's rule is that a server-side grant never replaces a local one.
Here the local permissions are macOS's own, and only a person at the Mac can
give them: **Full Disk Access** for Nessie Computer, to read
`~/Library/Messages/chat.db`, and **Automation** permission for Nessie Computer
to control Messages, to send. Decision: no extra switch inside Nessie Computer.
Both macOS grants are explicit, Messages-specific in the Automation case, and
revocable in System Settings; a third local switch would add a step without
adding a person's decision. The owner's local off switches are revoking either
grant, pausing the team on the computer, or the Nessie switch itself.

Full Disk Access applies to everything Nessie Computer runs, including the
programs agents start on that Mac under its Access rules. This is why iMessage
is offered only while nobody else can use the computer. Sharing the Mac later
suspends iMessage but cannot take back the macOS grant, which only a person at
the Mac can do, so while it is suspended the Overview tells the owner to turn
off Full Disk Access for Nessie Computer as long as other people use the Mac
through Nessie.

## What the Mac reports

The daemon reports a state on every heartbeat once Nessie's answer has carried
`imessage` (so an older Nessie, which parses strictly, is never sent the
field):

| State | Meaning | Remedy shown on the Overview |
|---|---|---|
| `off` | The switch is off; the Mac reads and sends nothing | — |
| `ready` | `chat.db` opened and Messages answered with an enabled iMessage account | — |
| `needs_full_disk_access` | `chat.db` cannot be opened (macOS refuses even a `stat` without it) | Grant Full Disk Access to Nessie Computer |
| `needs_automation` | AppleScript to Messages was refused (`-1743`) | Allow Nessie Computer to control Messages |
| `messages_not_signed_in` | No `chat.db`, or no enabled iMessage account | Sign in to Messages |
| `sends_from_other_address` | Messages starts new conversations from another of the account's addresses | Change "Start new conversations from", or choose that address |

The remedy states are health reasons: entering one while the switch is
on bumps `healthRevision` and writes one `executor_imessage` bell alert to the
owner (`imessage-health:<executor>:<revision>`), by one conditional update so
replicas never ring twice. The bell shows it only while the switch is on and
the reason stands; granting the permission clears it, so nothing needs
deleting. Recovery is the person granting the permission; nothing auto-heals
it, and the switch never turns itself off.

Readers never see a state while iMessage is not in force. `reachable` says
whether the Mac takes work now (`executorTakesWork`: online, recently heard,
not paused).

## Receiving

- **Where.** In Clients mode, the owner-only Clients channel above. In
  Personal Assistant mode, one conversation per Messages chat in the owner's existing
  Personal Assistant home, titled `iMessage · <sender>` (a group: its name, or
  `iMessage · 👥 <first sender>`), exactly the model of personal SMS
  ([SMS inbox delivery](../testing/sms-inbox-delivery.md)): passive content,
  no human author, no agent author, no run, no reply. The feed labels each
  message with `personalIMessageSenderAddress`. A missing PA home answers
  `503 PERSONAL_IMESSAGE_INBOX_UNAVAILABLE`; the Mac keeps its cursor and
  tries again.
- **What.** Only `service = 'iMessage'` messages another person wrote. Not the
  owner's own, not SMS or RCS an iPhone relays (personal SMS is the Twilio
  feature; mixing them would put one person's texts in two places), not
  tapbacks, edits or group events. Group chats are delivered; sending is to
  one address only. Text comes from `message.text`, or the archived
  `attributedBody` when that is empty, cut at 8,000 characters with a mark.
- **Attachments.** Decision: placeholders only — `📷`, `🎬`, `🎤` or `📎` with
  the file's name — and the bytes stay on the Mac. Copying photos into the
  FileService would mean uploading the owner's private media to Nessie on
  every message, with storage accounting and a second retention question, for
  a first version whose job is to let the PA see that something arrived.
- **From when.** The switch's `enabledAt`. The Mac starts its cursor at the
  last row dated before it, and Nessie acknowledges and drops anything older,
  so switching on never imports history.
- **Within a second.** The daemon watches the Messages folder and looks again
  every 30 seconds in case a change was missed. Delivery is a signed,
  connection-bound exchange (`nessie.executor.daemon.imessage.v1`), admitted
  exactly as a command poll is.
- **Catch-up.** The cursor is the last `chat.db` row Nessie stored, kept in the
  team's owner-only folder on the Mac (`imessage.json`). Messages that arrived
  while the Mac was off, asleep or paused are delivered when it is back,
  bounded to the last seven days, 50 per request and 2,000 rows per pass.
  Nessie deduplicates on Messages' GUID (`clientMessageId = imessage:<guid>`),
  so a lost answer replays harmlessly. The cursor moves only past a batch
  Nessie stored in full, and never past a message Messages has not finished
  writing — one with neither text nor an attachment yet, as a photo is before
  its attachment row exists — while it is under two minutes old; the next pass
  reads it again. One still empty after that is passed over.
- **The switch reaches the Mac at once.** A trigger on `executor_imessages`
  rings the existing `heartbeat` doorbell topic; the heartbeat answer carries
  `{ enabled, since }`. No new topic: older daemons already route unknown
  needs to a heartbeat.

## Sending

`imessage.send` is a first-class executor operation (`executor_imessage_send`
to the model), taking `{ to, text }`: an E.164 phone number or an email
address, and up to 4,000 characters.

- **Only the Personal Assistant.** Decision: the person's own system-managed
  Personal Assistant is the only agent that reads or sends their iMessages. No
  other agent assigned to the Mac gets `executor_imessage_send`, whoever asks,
  even on the owner's own turn. One rule (`imessage-assistant.ts` in
  `@nessie/executor-manage`) answers it everywhere: the whole-suite grant of
  the Mac's Agents tab and a single operation grant leave `imessage.send` out
  for any other agent, and its tool out of that agent's policy; the chat turn
  binds it only for the Personal Assistant; and the command is refused for any
  other agent.
- **The switch gives it, with no Agents-tab step.** Decision: Ondrej asked for
  iMessage to be his Personal Assistant's with nothing else to do. Switching
  iMessage on, and every change to its mode or address while on, gives the
  owner's own system-managed Personal Assistant `imessage.send` on that Mac
  inside the switch's transaction (`setIMessageAssistantAccessInTransaction` in
  `@nessie/team-admin`): the private assignment a grant on a private computer
  needs, the grant and its tool, through the computer's own writers and the
  rule above. Switching off takes the grant and the tool back, and the
  assignment too when it held nothing else. While the Mac is shared, iMessage
  is suspended, so the chat turn offers no send and the command is refused
  until the Mac is the owner's alone again. Holding that grant, the assistant
  shows as an agent on the Mac's Agents tab with the one operation; removing
  it there takes the send away until iMessage is next switched on or changed.
- **Authority.** The existing binding and grant spine, no new path. A macOS
  daemon adds the operation to its descriptor (one new revision when an
  existing Mac first runs this version), and the availability candidates'
  operation-key CHECK admits it. The person's own live private chat turn binds
  it alongside the local-apps pair — only for their Personal Assistant, and
  only on a Mac that person paired with iMessage in force, never on
  another person's Mac they may use, so the approval card is always theirs.
  The command is refused when it is created and again when the Mac collects
  it unless the binding's person is the Mac's pairing owner and its agent is
  their Personal Assistant (`EXECUTOR_IMESSAGE_OWNER_ONLY`) and iMessage is in
  force (`EXECUTOR_IMESSAGE_OFF`). The person and the agent come from the
  binding's consumed candidate, never from the model.
- **First message to somebody new waits for approval.** Decision: a message to
  an address that has written to the owner from this Mac since the switch
  went on — in their Personal Assistant home, or in Clients mode on their
  iMessage channel — or that an earlier agent-sent message reached, goes at once; the
  first to anybody else asks the owner, in the conversation it came from, with
  the exact address and words (the structural gate, as Clients does for a
  first text). Approving it once makes the address known
  (`ExecutorIMessageRecipient`). Reason: the owner is always present (only
  their own live turn binds the tool), so asking every time would be noise,
  but a model misreading "text her" must not reach a stranger silently. The
  owner's own history on their phone is not consulted: reading which people
  they ever wrote to would send their address book to Nessie.
- **Offline.** A Mac that is off, asleep or paused is not available, so the
  run has no binding and the agent hears so; a command already made expires
  after 60 seconds as an unknown outcome. Nothing is queued for later.
- **On the Mac.** AppleScript through `/usr/bin/osascript` with the address and
  the text as `argv`, never inside the script, so nothing a model writes
  becomes AppleScript; an address never starts with `-`. The send is
  confirmed by finding the owner's new message to that address in `chat.db`
  within five seconds; its GUID is returned, or null when Messages accepted
  it but it did not appear in time. When AppleScript is stopped before it
  answers (its 20-second timeout), `chat.db` decides: the message there is
  `sent`; otherwise `IMESSAGE_SEND_UNCERTAIN` — it may or may not have gone,
  and the agent is told not to send it again.

## Verification

Focused checks:

- Executor: `node scripts/run-tests.mjs --test-concurrency=1 test/imessage-chat-database.test.ts test/imessage-bridge.test.ts`
  (in `executor/`): the reader against a fixture with Messages' schema, the
  archived-body decoder, the bridge's cursor and unfinished messages, pause,
  permissions, the sending-address evidence, sends Messages never answered,
  the outbox's per-item checks and reports, AppleScript argv and the Mac-only
  operation.
- Database, with `DATABASE_URL` exported: `api/test/imessage-owner-only-postgres.test.ts`
  (a teammate, an organisation admin and the owner's paired agent see nothing —
  lists, inbox, search, read, counts, the MCP tool, files — no CRM review is
  queued and its realtime audience is the owner),
  `packages/team-admin/test/imessage-clients-db.test.ts` and
  `imessage-clients-reply-db.test.ts` (the mirror, hand-over, the Mac's copy,
  uncertain sends, recovery against a hand-over in progress, composer refusals),
  `packages/executor-manage/test/executor-chat-binding.test.ts` (the Personal
  Assistant alone, on its owner's Mac alone; no other agent is granted the send),
  `packages/team-admin/test/imessage-assistant-access-db.test.ts` (switching on
  lets the assistant send with no Agents-tab step, switching off takes it back,
  an ordinary agent on the same Mac never can),
  `worker/test/comms-crm-suggestion-review.test.ts` and
  `worker/test/db/clients-imessage-pa.test.ts` (the PA's stamped reads).
- Unit: `worker/test/imessage-send-gate.test.ts`, admin
  `test/comms-reply-failure.test.ts` and `test/sms-inbox-label.test.ts`.

Real-Mac verification and its limits for this change are recorded in the pull
request. A Mac needs Messages signed in, and the two macOS permissions granted
by a person at the Mac; neither can be granted over SSH.
