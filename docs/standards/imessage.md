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
| Delivery intake | `packages/executor-manage/src/imessage-intake.ts`; the owner's home in `packages/team-admin/src/personal-imessage-inbox.ts` |
| Sending authority | `packages/executor-manage/src/imessage-command.ts`, the chat binding in `executor-chat-binding.ts` |
| First-message approval | `worker/src/run/execute/imessage-send-gate.ts`; `IMESSAGE_SEND_TOOL_ID` in `packages/runtime/src/builtin-approval-gates.ts` |
| Routes | `api/src/routes/executor-imessage.ts`: `GET`/`PUT /api/executors/:executorId/imessage`, `POST /api/executor-daemon/imessage/messages` |
| Computer page | `admin/src/components/features/executors/home/ComputerIMessagePanel.tsx`, `admin/src/facades/executors/imessage.ts` |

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
- **Nothing becomes team-visible.** Received messages go only to the owner's
  own Personal Assistant home in the team the switch was turned on in.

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
is offered only while nobody else can use the computer.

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

The three remedy states are health reasons: entering one while the switch is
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

- **Where.** One conversation per Messages chat in the owner's existing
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
  Nessie stored in full.
- **The switch reaches the Mac at once.** A trigger on `executor_imessages`
  rings the existing `heartbeat` doorbell topic; the heartbeat answer carries
  `{ enabled, since }`. No new topic: older daemons already route unknown
  needs to a heartbeat.

## Sending

`imessage.send` is a first-class executor operation (`executor_imessage_send`
to the model), taking `{ to, text }`: an E.164 phone number or an email
address, and up to 4,000 characters.

- **Authority.** The existing binding and grant spine, no new path. A macOS
  daemon adds the operation to its descriptor (one new revision when an
  existing Mac first runs this version). The person's own live private chat
  turn binds it alongside the local-apps pair, but only when that person has
  iMessage switched on for a Mac of theirs. The command is refused when it is
  created and again when the Mac collects it unless the binding's person is
  the Mac's pairing owner (`EXECUTOR_IMESSAGE_OWNER_ONLY`) and iMessage is in
  force (`EXECUTOR_IMESSAGE_OFF`). The person comes from the binding's
  consumed candidate, never from the model.
- **Agents.** Access to a computer is the whole suite, so switching iMessage on
  re-applies the existing assignment of every agent already on that Mac
  through the Agents tab's own writer (`applyExecutorAgentAccessChange`),
  which adds the new operation and its tool policy. An agent assigned later
  gets it like any other operation.
- **First message to somebody new waits for approval.** Decision: a message to
  an address that has written to the owner from this Mac since the switch
  went on, or that an earlier agent-sent message reached, goes at once; the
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
  it but it did not appear in time.

## Verification

Focused checks:

- Executor: `node scripts/run-tests.mjs --test-concurrency=1 test/imessage-chat-database.test.ts test/imessage-bridge.test.ts`
  (in `executor/`): the reader against a fixture with Messages' schema, the
  archived-body decoder, the bridge's cursor, pause, permissions and send,
  AppleScript argv and the Mac-only operation.
- Admin: `test/sms-inbox-label.test.ts` covers the feed label.

Real-Mac verification and its limits for this change are recorded in the pull
request. A Mac needs Messages signed in, and the two macOS permissions granted
by a person at the Mac; neither can be granted over SSH.
