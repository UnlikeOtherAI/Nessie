# User alerts — durable mention rows, the bell, and invitation reconciliation

Authoritative standard, moved verbatim out of [`AGENTS.md`](../../AGENTS.md) so
it is read when the work touches alerts rather than loaded into every session.
`AGENTS.md` → "Web Push & user alerts" carries the one-line summary and points
here; **this file is the rule.**

## Current invitation display

Bell list, attention counts and mark-read consume the request's existing
application-owned human receipt for the exact recipient, organisation and
selected team. UOA-bound predicates use only the resulting canonical role and
team facts; stale local organisation/team memberships never authorize them.
The default predicate is explicitly limited to unbound local organisations and
unbound local users. Mark-read repeats consumption inside its effect transaction,
without upstream HTTP. Every resource's existing product grant/lifecycle checks
remain, with the selected team applied independently of organisation admin role.
Personal/organisation-only notices retain their declared scope. Native global
badge totals remain omitted for UOA endpoints; local badge calculation happens
only after endpoint admission and its raw SQL excludes bound organisations.

After recipient, organisation and selected-team admission, an invitation page
projects its labels from one complete `/org/me` read using the original
recipient's signed subject, original organisation/team and credential epoch.
It does not switch to the inviting organisation, reconcile rows, write profiles
or use cached invitation labels. It uses the shared `readUoaOrgMe`: concurrent
reads of the same original subject/org/team/credential epoch share only the
request in flight; settlement removes it and a later read asks again. The full
raw pending-invitation list and existing refusal/outage classification survive
this coalescing. Genuine unbound local mode keeps its local
metadata. A bound recipient with missing/replaced proof fails closed (403);
unavailable, malformed, incomplete, duplicate or conflicting target data fails
the whole page (503). Both success and failure use `private, no-store`.

`teamName`, `orgName` and `invitedBy` may be null. A complete valid response
without an invitation retains the admitted row, stable invitation/org/team ids
and expiry with null labels. Missing stored labels never erase valid action
references. The bell is the owning surface and invitation row its doorway;
consumers must render nullable labels without inventing a person or name.
This read-only projection is separate from the existing invitation lifecycle
reconciliation described below.

## Durable alerts and lifecycle

Direct @mentions write durable per-recipient `UserAlert` rows in the
message-create transaction (self skipped, broadcast none, agent-authored
identical; mute suppresses push, never the row) and surface via
`GET /api/v1/messaging/alerts` + `POST /api/v1/messaging/alerts/read`, realtime
`alert.created`/`alert.read`, the admin top-bar bell, and mention-framed push
(`<author> mentioned you in <channel>`). `team_invitation` alerts are
reconciled from every verified UOA `/org/me` read, follow the user's current
local organisation for bell visibility, and are deleted—not read-marked—when
UOA no longer returns the invite or acceptance succeeds. A budget crossing its
warning level, or first stopping work, is a `budget_alert` row for every active
owner, once per budget, period and kind; its rules are in
[tech-and-run-budgets.md](tech-and-run-budgets.md). A Clients channel that
needs reconnecting, an agent that handed a customer back, or a customer's
paused automatic replies is a `clients_attention` row for the channel's
managers or monitor, shown while they hold a grant and the cause stands, with
its own `pushClientsAttention` switch; its rules are in
[capability-health-alerts.md](capability-health-alerts.md). A coding session
that starts waiting on its owner, finishes a turn, fails or closes is an
`executor_session` row for the computer's pairing owner, opening the session's
Dev page, with its own `pushCodingSessions` switch; its rules are in
[live sessions](../executor-protocol/live-sessions.md#alerts) and its bell
row in [the Dev section](dev-section.md#the-bell-and-the-push-switch). The bell stands on the
desktop top bar and a phone browser's home header, and the account menu every
shell opens carries an Alerts row
([native-shell.md](../navigation/native-shell.md) §10).

Customer billing uses two team-scoped kinds. `billing_attention` is reconciled
from the current recipient's verified UOA credits projection and contains only
a typed source attention kind. An omitted source field makes no claim and
leaves existing rows untouched; an explicitly empty list clears resolved rows
for that exact team. Overlapping credits reads reserve a per-recipient/team
generation before the upstream call; only a response holding the current
generation may reconcile rows, so a late older response is ignored. A failed
newest read leaves the previous alert state in place.
The cursor contains no billing data and does not grant visibility: reads still
require active membership in the selected team. `billing_funding_request` is written only after UOA
authorizes the request and returns its exact recipients; Nessie maps those
subjects to linked local accounts with active membership in the same
organisation and team. Both use the existing `(user_id, event_key)`
deduplication and a `billing_team_id` relation. Visibility checks the selected
team and live membership, so billing notices never follow a person into a
different team. Their bell copy contains no amount, card detail, or UOA reason
text; the shared Usage and billing screen owns the remedy.

## Watched tickets

`board_ticket_changed` tells a board's watchers that a ticket on it changed
(`notifyBoardWatchers`, one row per ticket for a webhook and one per board for
a sweep, bell only). Its arm in `visibleUserAlertWhere` asks the live rows what
the writer asked before writing: the ticket is in this organisation and not
archived, its project is not deleted, and the recipient is a member of that
project or an organisation owner or admin. `userAlertTeamWhere` scopes it to
the ticket's own team. The kind had no arm in either until 16 November 2026, so
every row the watch wrote was invisible and a board watch told nobody anything.
The row opens the ticket on its board (`?task=`), or the board for a sweep row
that names none. Coverage: `packages/db/test/user-alert-visibility-postgres.test.ts`
(`test:alerts`).

## Reading the bell

The closed bell polls `GET /api/v1/messaging/alerts/summary`. This still admits
the reader and materialises missing announcements. Pointer entry or keyboard
focus warms the eight-row page. Only the open menu polls
`GET /api/v1/messaging/alerts?limit=8`. Both reads use the same 15-second
interval and receive live invalidations. The full Alerts page and family
alerts retain their own readers. Each read makes one pass over visibility.

- **One admission per request.** `admitAlertReader` consumes the request's
  human-authority receipt once; the same decision gives `visibleUserAlertWhere`
  its current authority and the announcement filter its team. Mark-read still
  repeats consumption inside its own transaction.
- **The total is opt-in.** `meta.total` counts every matching record, a second
  full pass, so it is returned only for `includeTotal=true`. The Alerts page
  asks for it ("26–50 of 134"); the bell does not.
  Query booleans accept `true`/`false` and `1`/`0`; malformed booleans,
  non-integer limits and unknown pagination directions return 400.
- **The page's limit never meets the predicate.** The predicate compiles to
  about 115 joins; Postgres plans it in about a tenth of a second, but with a
  `LIMIT` its planner searched for 8–9 s locally. `readVisibleAlertPage` takes
  the limit on the recipient's own rows (one index range), applies the
  predicate to that window by id, and widens the window until the page is full
  or the rows run out, so the page is the one a single limited query returns.
- **The list and summary share a visibility query.** PostgreSQL first groups
  the recipient's rows by kind, applying the unread filter when requested.
  An empty result ends the read. The same kinds bound section-policy reads
  and the final visibility predicate. A billing kind requires a fresh UOA
  decision on every read that can include it, even for a previously read
  notice in the full list. A failure hides the financial notices.
- **The summary makes one pass over visible rows.** When there are assignments
  or published documents, the summary reads ids, kinds and projects for the
  Board and Docs version stamps. Otherwise PostgreSQL counts the visible rows
  directly. Both paths apply the same membership, lifecycle and team filters.
- **Every predicate arm names a tenant.** Each arm filters its resource by the
  resource's own `organizationId`, or — where the resource has none (triggers,
  calls, automatic-membership rules, Agent Store versions) — by the reader's
  own alert rows in this organisation (`readerAlertsWhere`), which the tested
  row always satisfies, so who sees what is unchanged. Together with the
  windowed page read, the list's visibility statement looks resources up by
  key instead of scanning every organisation's triggers, calls, approvals and
  workflow runs.

## Who a mention can address

**Anyone active in the selected team can be @mentioned; only somebody who can
read the room is ever notified.** UOA candidates come from the current team
roster under the original human proof and resolve to stable Nessie principal
references. An unbound local install reads active local team members. Pending
invitations, removed people and entries without a product principal are never
candidates. A context-free machine run does not acquire a human directory.

- **The composer offers everyone.** `useChannelParticipants` hands
  `useChannelMentions` the whole active directory (`mentionableUsers`, from
  `GET /api/v1/identity/users`) inside the selected team, not just the room's participants.
- **The server resolves against the room's audience.** `resolveMessageMentions`
  matches against the channel's members plus, for an **open** channel,
  the current selected-team directory. The local-install adapter is
  `listOpenChannelMentionCandidates`; UOA-backed API and worker paths reuse
  their owning application's live roster and profile readers.
  `isOpenMentionChannel` (`@nessie/runtime`) is the one definition: public, not
  a DM, not a system conversation. A person's channel composer further narrows
  delivery to the IDs admitted for that send.
- **A private or protected channel addresses members only.** A non-member named
  there is not in `metadata.mentions.userIds`, so they get no `UserAlert` row,
  no reply-thread follow, no `alert.created`, and — because push recipients are
  channel members and the job's `mentionUserIds` never names them — no push and
  no content snippet. `visibleUserAlertWhere` enforces the same rule on read: a
  `mention` row surfaces only while its recipient is a member of the channel or
  the channel is open, so even a stray row stays hidden.
- **An open channel rings a non-member.** `handlePushDispatch` adds the active
  selected-team members in `mentionUserIds` who never joined an open channel,
  framed as a mention; a private channel never widens its recipients. A job
  with explicit `recipientUserIds` (a DeepWater result naming its requester)
  follows the same rule for the mentioned people it addresses, and never rings
  anyone outside that list.
- **A server-authored notice may address one person.** A DeepWater result or
  notice is not a person's @mention, but it is written to the requester: the
  worker writes their `mention` row with a durable event key
  (`deep-water-<kind>:<runId>`), follows the reply thread and queues the push in
  the notice's own transaction, and publishes `alert.created` after commit —
  never by parsing an `@` out of the text.
- **A person chooses how to reach a nonmember.** The channel and reply composers
  send the selected teammate IDs to `GET /api/v1/messaging/channels/:channelId/mention-audience`.
  The read checks current team membership and channel membership in public and
  protected channels. A sender-only A2UI choice card appears before posting.
  Its three actions all keep the original post or reply. Direct delivery also
  sends just the authored text to each person's one-to-one DM. Files stay on the
  original post. Adding people uses the normal membership write and grants
  access to channel history. Only a sender with membership-management rights
  sees that option. Posting here alone omits outsiders from mention alerts.
  Dismissing the card keeps the draft and files. The client retains a separate
  idempotency key for each DM until delivery is acknowledged.
- **The selected IDs narrow the channel post's alerts.** The message writer
  checks current team and channel membership. The audience decision and DM
  recipients stay out of shared message metadata. Older senders and
  agent-authored messages retain the open-channel resolution above.

- **An agent's mention rings as a person's does.** The API queues the push
  with a person's message; an agent's message is written by the worker, where
  only a live turn's own requester was rung (`enqueueInteractiveReplyPush`).
  `alertRecipients` (`worker/src/run/mention-alerts.ts`) now queues
  `push.dispatch` for exactly the people it just alerted — the ones an agent
  @mentioned, or a card named as respondents — under `push:mention:<message>`.
  The dispatch applies the same mute, preferences, visible-surface and
  per-recipient disclosure checks, and its per-device `push:message:<id>` claim
  rings a requester who is also named once. A failure to queue is logged and
  never loses the bell row or `alert.created`.

Coverage: `api/test/org-wide-mentions-postgres.test.ts`,
`worker/test/mention-alerts.test.ts`, `worker/test/push-dispatch.test.ts`,
`admin/test/org-wide-mentions.test.ts`.

## Team invitations

A `team_invitation` row's `organizationId` is the **bell it appears in**, never
the invitation's own organisation. An invitation routinely arrives from an
organisation the recipient does not belong to yet, and `visibleUserAlertWhere`
requires an active membership of the row's organisation — so filing one under
the inviting organisation creates a row nobody can ever see. The invitation's
own organisation travels in the row's metadata (`organizationId`, and `orgName`
when UOA supplies it), which is what the switcher, bell and `/alerts` name on
the row so two organisations that both own a "General" can be told apart.
Acceptance posts that metadata organisation to
`POST /api/v1/identity/team/invitations/:inviteId/accept`, which never reads the session's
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

## Mandatory announcements and confirmations

A public standard channel may have `mandatoryAnnouncements` enabled by an
organisation or exact-team administrator. An admin-authored post then freezes
the active organisation audience for a standalone channel, or the active team
audience for a project channel, in `AnnouncementDelivery` rows. A
confirmation-required post in a read-only channel uses the same audience even
when the mandatory setting is off. The author is excluded. UOA recipients are
keyed by subject, including those without a Nessie principal; their bell row
materialises on their first bell read after they sign in. That backfill asks
only for deliveries with no `announcement:<message>` row for the reader, so a
read with nothing missing writes nothing and needs no second authority check.
No channel join is required to receive the alert or read the public post.

`UserAlert.isAnnouncement` distinguishes the durable bell row from an ordinary
mention while preserving the `mention` wire kind for older clients. The alert
opens the exact post. One row per message/recipient also covers a direct
mention in that post. Current team or organisation membership is checked on
alert reads and push dispatch, so a removed person does not retain access to
an earlier announcement. Channel mute and ordinary message/mention push
preferences do not suppress an announcement push; global push off, focus,
quiet hours and unavailable device endpoints still do. The in-app alert is
the durable notification.

`AnnouncementDelivery.seenAt` means the exact post reached a foreground
viewport. `acknowledgedAt` records an explicit button press and also sets
`seenAt`. The post's author and current admins can see acknowledged, seen but
unacknowledged, and unseen people. The author can manually request one direct
message reminder to each currently eligible person who has not acknowledged;
the reminder is authored by the original sender and links to the exact post. Queue
retries use the receipt's `reminderMessageId` to avoid duplicate DMs.

## Agent Store review alerts

`agent_store` alerts notify super-admins of submissions and publication
managers of decisions or removal. Their event keys deduplicate retries. Review
alerts are visible only to a current super-admin; manager alerts require the
publishing team and current management authority. See [Agent Store](agent-store.md).

## SMS application decisions

`sms_application_decision` tells the person who submitted a number application
(the actor of its latest `submission` operation) that the provider approved,
rejected or expired it. It is written by `alertSmsApplicationDecision` inside
the transaction that records the new status, whichever path saw it first: the
worker's review sweep, Check status or the provider's signed callback. The event
key `sms-application-decision:<application>:<status>` makes one decision one
row; another status is a new transition and a new row. The row points at the
application (`sms_application_id`, deleted with it) and is visible while its
recipient is still an owner or admin of that organisation, in any of its teams,
because applications are the organisation's. Its line names the country and
the next step, and it opens the application's page. No push or realtime frame
carries it.

## Planned work

`calendar_shift` tells a person that shifts were published for them, or that one of
theirs changed its time or place or was removed, and tells the planner that somebody declined. The row
lasts while the event does and still names the reader, or while the reader is its
planner; a removed shift's row keeps what it was
(`packages/db/src/user-alert-calendar.ts`). It opens the event's own page. The
rules are in [calendars kept in Nessie](nessie-calendars.md#the-bell).

## Supervisor concerns

`supervisor_concern` tells a team's admins that a supervised member's
conversation turned to something a supervisor should know
([safeguarding review](safeguarding-review.md#tell-a-supervisor)). A run's
completion records one `SupervisorConcern` (kind and reason line) and queues
`supervisor.concern.deliver`; the job reads the team's admins live and writes,
under the conversation's lock, one row per admin who takes the concern's kind
(`supervisor-concern:<concernId>`: one per admin per outcome, never one per
message), with the member as `actorUserId`. The member is never a recipient. A
row is not written while a safeguarding case withholds the conversation. Each
row queues `supervisor.concern.push`, whose generic copy names nobody; push
off, focus and quiet hours suppress the ring, never the row. Its arm in
`visibleUserAlertWhere` asks only that the reader is still an admin and the
concern is this organisation's; `userAlertTeamWhere` scopes it to the
concern's team. It deliberately does not ask whether the conversation is still
readable: a case opened later must not change the bell, its count or its list.
The row opens `/admin/people/:userId/conversations?conversation=<thread>`.

`safeguarding_case` tells a safeguarding reviewer that a case is waiting
(`safeguarding-case:<caseId>`). It is written in the case's own transaction for
every super user who holds the safeguarding flag and has no membership in the
member's organisation, filed in the reviewer's own organisation, and is visible
only to a current reviewer while the case is open and is not the
organisation being read. It names only the case and has no ring. No realtime
frame carries either kind. Coverage: `test:supervisor-outcomes`
([gates](../testing/focused-gates/family-outcomes.md)).
