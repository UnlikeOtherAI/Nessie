# User alerts — durable mention rows, the bell, and invitation reconciliation

Authoritative standard, moved verbatim out of [`AGENTS.md`](../../AGENTS.md) so
it is read when the work touches alerts rather than loaded into every session.
`AGENTS.md` → "Web Push & user alerts" carries the one-line summary and points
here; **this file is the rule.**

Direct @mentions prepare metadata-only recipient intents in the actual
message-create transaction. The message, intent and original-source queued
work commit together. The author cannot write another person's private
`UserAlert` row. The fixed consumer independently admits the exact original
registered recipient, checks the parent and current entitlement, and creates
that recipient's alert in an explicit recipient transaction. Original author
and recipient proofs are locked and checked again at commit.
`preparedRecipientUserIds` means queued metadata, never delivered alerts;
`unavailableRecipientUserIds` means an entitled candidate has no eligible
original endpoint. Ineligible candidates are omitted entirely. Neither result
authorizes a replacement or newest session.

Self mentions and broadcasts create no recipient intent. Agent-authored
messages retain their genuine original execution source. Mute suppresses push,
never an entitled durable alert. The consumer publishes `alert.created` only
after the recipient transaction commits. Alerts surface via
`GET /api/alerts` + `POST /api/alerts/read`, realtime
`alert.created`/`alert.read`, the admin top-bar bell, and mention-framed push
(`<author> mentioned you in <channel>`). `team_invitation` alerts are
reconciled from verified UOA `/org/me` reads under the same original human,
follow that person's admitted real Team for bell visibility, and are deleted—not read-marked—when
UOA no longer returns the invite or acceptance succeeds. A budget crossing its
warning level, or first stopping work, is a `budget_alert` for independently
fresh owners and admins, once per budget, period and kind; its rules are in
[tech-and-run-budgets.md](tech-and-run-budgets.md). A Clients channel that
needs reconnecting, an agent that handed a customer back, or a customer's
paused automatic replies is a `clients_attention` row for the channel's
managers or monitor, shown while they hold a grant and the cause stands, with
its own `pushClientsAttention` switch; its rules are in
[capability-health-alerts.md](capability-health-alerts.md). The bell stands on the
desktop top bar and a phone browser's home header, and the account menu every
shell opens carries an Alerts row
([native-shell.md](../navigation/native-shell.md) §10).

## Who a mention can address

**An active person in the original real Team can be @mentioned; only somebody
who can read the room is ever notified.** Candidates come from the live
original-Team directory. UOA owns identity and membership; local
`OrganizationMember`, profile joins and an author's remembered role cannot
authorize an SSO candidate. A pending invitation, inactive member or entry
without a stable product principal is not a notification candidate. A sibling
Team remains outside the audience even in the same organisation.

- **The composer offers everyone.** `useChannelParticipants` hands
  `useChannelMentions` the whole active directory (`mentionableUsers`, from
  `GET /api/users`), not the room's participants.
- **The server resolves against the room's audience.** `resolveMessageMentions`
  matches against the channel's members plus, for an **open** channel,
  `listOpenChannelMentionCandidates` — the live current-Team roster.
  `isOpenMentionChannel` (`@nessie/runtime`) is the one definition: public, not
  a DM, not a system conversation. The API's message create and the worker's
  agent-authored `createMessageMentionAlerts` both use it, so a person and an
  agent address exactly the same people.
- **A private or protected channel addresses members only.** A non-member named
  there is not in `metadata.mentions.userIds`, so they get no `UserAlert` row,
  no reply-thread follow, no `alert.created`, and — because push recipients are
  channel members and the job's `mentionUserIds` never names them — no push and
  no content snippet. `visibleUserAlertWhere` enforces the same rule on read: a
  `mention` row surfaces only while its recipient is a member of the channel or
  the channel is open, so even a stray row stays hidden.
- **An open channel may address a non-participant in the same Team.** Push delivery checks active
  original-Team people in `mentionUserIds` who never joined an open channel,
  framed as a mention; a private channel never widens its recipients. A job
  with explicit `recipientUserIds` (a DeepWater result naming its requester)
  follows the same rule for the mentioned people it addresses, and never rings
  anyone outside that list.
- **A server-authored notice may address one person.** A DeepWater result or
  notice retains its genuine original execution and exact requester. Its
  recipient effect requires that person's original admission and current
  source entitlement. A durable event key (`deep-water-<kind>:<runId>`) makes
  retries idempotent; parsing an `@` out of text never chooses the audience.
- **Invite before sending.** Before a draft that @mentions people is posted in
  a standard channel, the composer (`useMentionInviteGate`) asks
  `GET /api/channels/:channelId/mention-audience?userIds=…` which of them cannot
  read the room (`resolveChannelMentionAudience`). The server answers: an open
  channel, a DM and a system conversation have no outsiders (no prompt — DM
  membership is fixed); a private or protected channel's outsiders are the
  named active members with no `ChannelMember` row; an unknown id is dropped,
  and a reader who cannot see the channel gets `404 CHANNEL_NOT_FOUND`.
  `viewerCanAddMembers` is `canModifyChannel`, the gate
  `POST /api/channels/:channelId/members` applies, so the dialog never offers
  an invite the write would refuse — it says so and offers only "Send without
  inviting". **Invite and send** adds each person through that member write,
  then posts; **Send without inviting** posts unchanged; **Cancel** puts the
  draft back. Project membership plays no part: a channel's readers are decided
  by its visibility and membership alone (`getVisibleChannel`).

Coverage: `api/test/org-wide-mentions-postgres.test.ts`,
`worker/test/mention-alerts.test.ts`, `worker/test/push-dispatch.test.ts`,
`admin/test/org-wide-mentions.test.ts`.

## Team invitations

A `team_invitation` row's `organizationId` is the **bell it appears in**, never
the invitation's own organisation. An invitation routinely arrives from an
organisation the recipient does not belong to yet, and `visibleUserAlertWhere`
requires an active membership of the row's organisation — so filing one under
the inviting organisation creates a row nobody can ever see. The durable row
also has the exact admitted `teamId` and original human owner. Its metadata
contains only `inviteId`, external `organizationId` and external `teamId`.
Names, inviter and expiry come from the verified bounded UOA directory cache
when the bell is read; stored labels are ignored. Every stable reference must
match that current invitation before any details render.
Acceptance posts that metadata organisation to
`POST /api/team/invitations/:inviteId/accept`, which never reads the session's
active organisation.

The verified read that reconciles these rows is no longer only login and token
rotation. `GET /api/auth/me` re-reads `/org/me` when the cached directory is
older than `DIRECTORY_FRESH_MS` (60 s, beside the 30-minute `DIRECTORY_TTL_MS`
in `api/src/services/uoa-directory-cache.ts`). Two bounds keep that off the
critical path, and both are needed: one in-flight read per user collapses
overlapping calls, and an attempt cooldown of the same 60 s — stamped **before**
the request, so it applies however the attempt ends — bounds sequential ones. A
failed read does not refresh the copy's age, so without the second bound a stale
copy plus an unreachable UOA would hang the upstream timeout off every call. A
401/403 is UOA refusing the session's subject assertion; retrying cannot fix it,
so attempts stop until a login or rotation writes a verified directory.
Every leader and follower rechecks its own original admission around the read
and before returning. A retired original SID cannot borrow a replacement SID
to publish a provider answer or reconcile attention.

A failed read still reconciles nothing, and neither does a structurally partial
one. `pendingInvites` is `undefined` — not `[]` — when `/org/me` omits
`pending_invites`, returns a non-array, or returns a non-empty array nothing in
which parses; every caller of `syncTeamInviteAlerts` skips reconciliation on
`undefined`, because reconciliation DELETES every row the list does not mention.
A genuinely empty array is a verified "none pending" and does delete them. A
partial invitation list never invalidates the team directory in the same body.

Push transports (APNs/FCM and browser Web Push) are described in
[docs/web-push.md](../web-push.md), including the two-layer contract every
notification goes through — a deterministic enqueue idempotency key, then a
`push_send_claims` row claimed per endpoint before any provider is called, so a
redelivered job never rings a device twice for a send that was accepted, while a
send that never reached the provider is still retried.
Push dispatch keeps the original author claim for delivery, but reads each
recipient's unread badge only inside that recipient's separately registered
notification session. If that session cannot be verified for the same Team,
the worker does not ring the endpoint.

## Mandatory announcements and confirmations

A public standard channel may have `mandatoryAnnouncements` enabled by an
organisation owner/admin or exact-team administrator. An admin-authored post
freezes the active original-Team audience in `AnnouncementDelivery` rows and
prepares original recipient intents with the message. A standalone root and a
project channel have the same real-Team boundary. A
confirmation-required post in a read-only channel uses the same audience even
when the mandatory setting is off. The author is excluded. UOA recipients are
keyed by subject; their bell row may materialise under their own independently
admitted first visit. No current session or profile is substituted for an absent
original delivery endpoint. No channel join is required to receive the
alert or read the public post.

`UserAlert.isAnnouncement` distinguishes the durable bell row from an ordinary
mention while preserving the `mention` wire kind for older clients. The alert
opens the exact post. One row per message/recipient also covers a direct
mention in that post. Current team or organisation membership is checked on
alert reads and push dispatch, so a removed person does not retain access to
an earlier announcement. Channel mute and ordinary message/mention push
preferences do not suppress an announcement push; global push off, focus,
quiet hours and unavailable device endpoints still do. The in-app alert is
the durable notification. Task assignment and knowledge publication use the
same fixed metadata-intent path; superseded attention is retired only inside
the independently admitted recipient transaction. Knowledge sharing runs after
the actual grant commits and writes attention only under that sealed recipient
source; an unavailable recipient is not reported as delivered.

`AnnouncementDelivery.seenAt` means the exact post reached a foreground
viewport. `acknowledgedAt` records an explicit button press and also sets
`seenAt`. The post's author and current admins can see acknowledged, seen but
unacknowledged, and unseen people. The author can manually request one direct
message reminder to each currently eligible person who has not acknowledged;
the reminder is authored by the original sender and links to the exact post. Queue
retries use the receipt's `reminderMessageId` to avoid duplicate DMs. A recipient
login cannot enqueue a reminder by borrowing the author's identity.

The native prepare, endpoint bind/retire and recipient materialization purposes
must be installed and pass their genuine-source tests before release. Typed API
declarations, queued IDs and a successful build are not provider or recipient
effect evidence. Fixed interfaces and verification tiers live in the
[notification producer contract](../plans/2026-09-30-team-isolation/original-notification-producer.md).
