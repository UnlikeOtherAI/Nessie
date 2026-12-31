# User alerts

Authoritative standard for durable `UserAlert` rows, bell reads, mentions, invitations, announcements, and push dispatch.

## Current invitation display

- Bell list, summary counts, and mark-read consume the request's application-owned human receipt for exact recipient/org/selected team. UOA-bound predicates use canonical role/team only (never stale local memberships); default predicate covers unbound local orgs/users only (keeps local metadata). Mark-read re-consumes receipt inside its effect tx (no upstream HTTP). Selected team applies independently of org admin role. Native global badge totals stay omitted for UOA endpoints (local SQL excludes bound orgs).
- Invitation page projects labels from one complete `/org/me` read using original signed subject/org/team/credential epoch via shared `readUoaOrgMe` (in-flight coalescing only; cleared on settlement; no org switch, reconciliation, profile write, or label cache). Missing/replaced proof → `403`; unavailable/malformed/incomplete/duplicate/conflicting target → `503`. All responses: `private, no-store`.
- `teamName`, `orgName`, `invitedBy` may be `null`; missing labels preserve row, ids, expiry, and action refs (UI must not invent names). Read-only projection is separate from lifecycle reconciliation below.

## Durable alerts and lifecycle

Bell doorway: desktop top bar, phone home header, account menu Alerts row ([native-shell.md](../navigation/native-shell.md) §10). API: `GET /api/v1/messaging/alerts`, `POST /api/v1/messaging/alerts/read`, realtime `alert.created` / `alert.read`.

A `knowledge_shared` alert opens `/knowledge-base/shared-with-me?pageId=<knowledgePageId>`. The recipient's current read determines access. Never derive a path through the owner's folders from an alert. Older alerts without a page ID open Shared with me. On web, an unavailable grant leaves that list usable, and a temporary failure offers Retry. Back follows the adjacent Alerts or bell visit.

On the web, `/alerts?unread=true` keeps the unread filter with the current page on reload and Back. Changing between all and unread alerts clears the previous list's pagination parameters in the same navigation and keeps the chosen page size.
When a successful unread list refresh confirms that the page no longer exists, replace its cursor with the first page and keep the filter and size. This includes an empty backward page when another device has read every newer alert but older ones remain. Check Next then Previous in the Alerts fixture with `?limit=10&unread=true&readElsewhere=newer`. Caller 21 should become the first unread row. A pending or rejected mark does not move the reader. The full list keeps its page when alerts are read.

The summary supplies the badge count. An unread row on the current list also enables Mark all read when the summary fails. Never use the number of rows on a partial page as the badge. The web bell and full list report a refused mark once. On iOS, retrying a mark repeats the write and retrying Load more reuses the failed cursor.

On both native apps a complete live first page replaces earlier pages, including when another device clears the unread list. A partial first page replaces all rows through its last alert. Keep the loaded tail and cursor only when that alert appears in the previous list with older rows after it. If there is no overlap, Load more uses the fresh cursor to avoid skipping alerts. On Android every later page appends to the refreshed list.

On iOS, a failed individual read shows Retry under that alert. Retry sends only its ID and leaves navigation alone. The unread dot clears as soon as the server confirms the write. A pending list refresh cannot restore that dot or an earlier count. Replacing the list retires its row requests.

Android Alerts, Threads and completed conversation triggers retry a failed continuation in the footer. Preserve the visible rows and request the same cursor again, unless a refresh supplied a new one. Cache the response for that cursor alone. Combining it with the current list at display time prevents a previous visit's rows from returning.

On Android, opening an alert starts its read before navigation. Keep that request within the original team until it finishes or the sign-in or team ends. Deduplicate only pending or confirmed reads of the same alert. If a read fails, Retry beside the row only marks it read and never navigates or accepts an invitation.

Regression coverage lives in `admin/e2e/alerts/run.mjs` (including `?limit=10&summary=offline&mark=retry`), the native chat `chat-alerts` checks and Android `AlertRefreshTest` and `FeedPagingTest`.

Channel lists, full channel reads and search results carry the viewer's own membership settings. A directory refresh replaces the listed row, so it must preserve both `muted` and `startWithLatestConversation`. A successful notification save updates the matching room from the returned `muted` value on web, iOS and Android. A second GET is unnecessary for confirmation. On web, settle older channel list and detail reads before applying the change to each cache. An initial read in another view must not hold up the switch. The Settings list only overrides mute during an unmute request, so later directory updates remain visible.

|Kind|Scope / rules|
|---|---|
|`mention`|Direct `@mention` written in message-create tx (self skipped, broadcast none, agent same; mute suppresses push only). Mention-framed push: `<author> mentioned you in <channel>`|
|`team_invitation`|Reconciled from verified UOA `/org/me`; follows recipient's current local org; **deleted** (not read-marked) when gone/accepted|
|`budget_alert`|Active owners, once per budget/period/kind ([tech-and-run-budgets.md](tech-and-run-budgets.md))|
|`clients_attention`|Channel managers/monitor while grant + cause hold; switch `pushClientsAttention` ([capability-health-alerts.md](capability-health-alerts.md))|
|`executor_session`|Pairing owner (wait/turn/fail/close → Dev page); switch `pushCodingSessions` ([live sessions](../executor-protocol/live-sessions.md#alerts), [Dev section](dev-section.md#the-bell-and-the-push-switch))|
|`agent_model_health`|Agent's owner, once until a run ends well again; opens the agent's page ([capability-health-alerts.md](capability-health-alerts.md#an-agents-ai-model))|
|`mail_delivery`|The sender alone, once per address an email came back from or per email that did not leave, Gmail and Microsoft 365 included; opens the mailbox or the customer's conversation, no push ([delivery](connected-mailboxes/delivery.md#who-hears-about-it))|
|`billing_attention`|Reconciled from verified UOA credits projection; typed attention kind only. Omitted field leaves rows; `[]` clears team. Per-recipient/team generation token drops stale overlapping responses; failed newest read preserves state. Requires active team membership|
|`billing_funding_request`|Written only after UOA authorizes & names recipients mapped to active org/team members. Uses `(user_id, event_key)` dedup + `billing_team_id`; no amount/card/UOA reason text in bell (Usage & billing owns remedy)|

## Watched tickets

`board_ticket_changed` (`notifyBoardWatchers`: 1/ticket webhook, 1/board sweep; bell only). `visibleUserAlertWhere`: ticket in org & non-archived, project non-deleted, recipient is project member or org owner/admin. `userAlertTeamWhere`: ticket's team. Opens board `?task=` (or board for sweep). Test: `packages/db/test/user-alert-visibility-postgres.test.ts` (`test:alerts`).

## Reading the bell

- Closed bell polls `GET /api/v1/messaging/alerts/summary` (15 s; admits reader + materialises missing announcements). Hover/focus warms 8-row page; open menu polls `GET /api/v1/messaging/alerts?limit=8` (15 s). Live invalidations apply to both.
- **One admission:** `admitAlertReader` consumes human-authority receipt once for visibility + announcements (mark-read re-consumes in tx).
- **Opt-in total:** `meta.total` returned only for `includeTotal=true`. Query booleans accept `true|false|1|0`; bad bool/limit/direction → `400`.
- **Windowed paging (`readVisibleAlertPage`):** never applies `LIMIT` directly onto ~115-join predicate (8–9 s planner lag); slices recipient's rows by index, filters window by id, widens until full/exhausted.
- **Shared visibility query:** PG groups recipient rows by kind (with unread filter if set); empty ends read. Kinds bound section-policy reads + final predicate. Billing kinds require fresh UOA decision per read (even already-read rows); failure hides financial notices.
- **Summary single pass:** reads ids/kinds/projects only when assignments/published docs need Board/Docs version stamps; else counts visible rows directly.
- **Tenant arms:** every predicate arm filters by resource `organizationId`, or reader's alert rows in org (`readerAlertsWhere`) when resource lacks one (triggers, calls, auto-membership, Agent Store versions).

## Who a mention can address

Active selected-team members are `@mention`able; only room readers are notified. UOA candidates come from live roster under human proof (unbound local: active local members). Pending, removed, principal-less, and context-free machine runs get none.

- **Composer:** `useChannelParticipants` → `useChannelMentions` uses full team directory (`mentionableUsers`, `GET /api/v1/identity/users`).
- **Server resolution:** `resolveMessageMentions` matches channel members + (if `isOpenMentionChannel` in `@nessie/runtime`: public, not DM, not system) current team directory (`listOpenChannelMentionCandidates` in local mode).
- **Private/protected channels:** non-members excluded from `metadata.mentions.userIds`, `UserAlert`, thread follow, `alert.created`, push, and `mentionUserIds`. `visibleUserAlertWhere` also hides stray non-member rows unless channel is open.
- **Open channel push:** `handlePushDispatch` rings mentioned active team non-members; jobs with explicit `recipientUserIds` (e.g. DeepWater) never widen beyond that list.
- **Server-authored notice:** DeepWater writes `mention` row with key `deep-water-<kind>:<runId>`, follows thread, queues push in notice tx, publishes `alert.created` post-commit (no `@` parsing).
- **Non-member choice card:** composers query `GET /api/v1/messaging/channels/:channelId/mention-audience`. Sender-only A2UI card keeps post/reply and offers: DM text only (files stay on post; client keeps per-DM idempotency key), add to channel (only if membership-manager; grants history), or post here only (omits outsiders from alerts). Dismiss keeps draft/files. Writer re-checks membership; choice/DM recipients stay out of shared metadata. Older senders + agents keep open-channel resolution.
- **Agent mentions:** `alertRecipients` (`worker/src/run/mention-alerts.ts`) queues `push.dispatch` under `push:mention:<message>` (per-device `push:message:<id>` dedupes requester also covered by `enqueueInteractiveReplyPush`). Queue errors logged without dropping row/`alert.created`.

Tests: `api/test/org-wide-mentions-postgres.test.ts`, `worker/test/mention-alerts.test.ts`, `worker/test/push-dispatch.test.ts`, `admin/test/org-wide-mentions.test.ts`.

Live progress is no alert: it writes no `UserAlert` row and has its own delivery ([live progress](live-progress.md)).

## Team invitations

- `UserAlert.organizationId` = **bell's org** (not inviting org, so user can see it). Inviting org rides in metadata (`organizationId`, `orgName`). Acceptance posts metadata org to `POST /api/v1/identity/team/invitations/:inviteId/accept` (ignores session active org).
- `GET /api/auth/me` re-reads `/org/me` when cache > `DIRECTORY_FRESH_MS` (60 s; TTL `DIRECTORY_TTL_MS` 30 m; `api/src/services/uoa-directory-cache.ts`). Guarded by 1 in-flight read/user + 60 s attempt cooldown stamped **before** request; `401`/`403` stops retries until login/rotation.
- `pendingInvites` = `undefined` (not `[]`) on missing/non-array/all-unparseable payload — `syncTeamInviteAlerts` skips reconciliation (since it deletes unlisted rows). Valid `[]` deletes all. Partial invites never invalidate directory.
- Push transports & two-layer dedup (enqueue idempotency key + `push_send_claims` per endpoint before provider call): [docs/web-push.md](../web-push.md).

## Mandatory announcements and confirmations

- Public standard channel with `mandatoryAnnouncements` (org/exact-team admin) or confirmation-required read-only post: freezes the channel's team audience in `AnnouncementDelivery` (author and guests excluded; `announcement-audience.ts`). UOA keyed by subject; bell row (`announcement:<message>`) materialises on first read post-login (queries only missing rows). No channel join required.
- `UserAlert.isAnnouncement` marks row (wire kind stays `mention`). 1 row/message/recipient covers direct mention too. Membership rechecked on read + push. Mute & mention/message prefs do not suppress push (global off, focus, quiet hours, dead endpoint still do).
- A channel settings conflict returns HTTP 409 with code `CHANNEL_ANNOUNCEMENT_POLICY` and `details.reason`. The clients explain which choice needs to change. `public_required` blocks mandatory announcements in a non-public room, `mandatory_enabled` and `confirmation_required` block protection, and `automation_attached` blocks read-only posting. Acknowledging a post does not remove its confirmation requirement.
- `AnnouncementDelivery.seenAt` = foreground viewport. Pressing Acknowledge sets both `acknowledgedAt` and `seenAt`. If the recipient's receipt cannot load, Retry fetches it again before either action is available.
- The author and current admins can view status. Only the posting admin, while still a channel member, can request a DM reminder for unconfirmed recipients. Count only `reminderPending` rows among those recipients as pending. Someone who has never been sent or queued a reminder contributes to none of the reminder totals.

## Agent Store review alerts

`agent_store` notifies super-admins (submissions) and publishing-team managers (decisions/removal); event-key dedup; live authority checked on read ([Agent Store](agent-store.md)).

## SMS application decisions

`sms_application_decision` (`alertSmsApplicationDecision`, in status-change tx from sweep / Check status / callback) notifies latest `submission` actor on approve/reject/expire. Key: `sms-application-decision:<application>:<status>`. Links `sms_application_id` (cascade delete). Visible to org owner/admin in any team. Bell only (no push/realtime).

## Planned work

`calendar_shift` tells a person that shifts were published for them, or that one of
theirs changed its time or place or was removed, and tells the planner that somebody declined. The row
lasts while the event does and still names the reader, or while the reader is its
planner; a removed shift's row keeps what it was
(`packages/db/src/user-alert-calendar.ts`). It opens the event's own page. The
rules are in [calendars kept in Nessie](nessie-calendars.md#the-bell).

## Supervisor concerns

- `supervisor_concern` ([safeguarding review](safeguarding-review.md#tell-a-supervisor)): run completion records `SupervisorConcern` + queues `supervisor.concern.deliver`. Under conversation lock, writes 1 row per live team admin accepting that kind (`supervisor-concern:<concernId>`, `actorUserId` = member; skipped if member or safeguarding case withholds conversation). Queues `supervisor.concern.push` (generic copy; off/focus/quiet suppress ring only). `visibleUserAlertWhere` checks current admin + org; `userAlertTeamWhere` checks team (deliberately ignores later case withholding so bell never shifts). Opens `/admin/people/:userId/conversations?conversation=<thread>`.
- `safeguarding_case` (`safeguarding-case:<caseId>`): written in case tx for safeguarding-flagged super users outside member's org (filed in reviewer's org). Visible to current reviewer while case open and org ≠ member's. No push. No realtime frame for either kind. Test: `test:supervisor-outcomes` ([gates](../testing/focused-gates/family-outcomes.md)).
