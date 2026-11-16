# Nessie Web Push (browser notifications)

Authoritative guide for browser Web Push — notifications delivered to a user's
browser (or installed PWA) from the admin SPA. Web Push is a **second push
transport that runs alongside** the existing native APNs/FCM device push, not a
replacement: the same worker dispatch pipeline now fans a notification out to
both native device tokens and browser subscriptions.

## Overview

When a channel message is dispatched, the worker's `handlePushDispatch`
pipeline resolves recipients (channel members minus the author, minus muted /
push-disabled / focus-mode / quiet-hours users), then delivers the notification
over every configured transport. Incoming calls use the same delivery core via
the single-recipient `call.ring-dispatch` job, with a deliberately different
surface rule: a call ring reaches every device even when one device is already
viewing the channel. Focus mode is stored in the user's server-side preferences,
so it applies to every registered device immediately at delivery; active clients
also refresh the shared preference while visible. Recipients who
were directly @mentioned in the message get distinct mention framing —
`<author> mentioned you in <channel>` as the title instead of the channel label
— while unmentioned members keep the standard framing. A muted channel
suppresses the push even for mentioned users, but the durable `UserAlert` row
(bell badge) is still created: a mention is never lost, just quiet.

- **Native** — APNs (Apple) and FCM (Android) via stored `DeviceToken` rows.
- **Browser** — Web Push via stored `WebPushSubscription` rows, encrypted and
  signed entirely in-process by `@nessie/push`.

The browser path uses the standard W3C Push API + Service Worker stack:

| Stage | Where | Responsibility |
|-------|-------|----------------|
| Subscribe | Admin SPA (`/settings/notifications`) | User opts in; browser mints a `PushSubscription` and the SPA registers it with the API |
| Store | API (`/api/push/web/*`) | Persists/removes the caller's tenant/user enrollment of a browser subscription |
| Encrypt + sign | Worker (`@nessie/push`) | Builds an RFC 8291 encrypted payload and an RFC 8292 VAPID JWT |
| Relay | Browser's push service | The endpoint URL in the subscription (Apple/Google/Mozilla-operated) |
| Display | Service worker (`admin/public/sw.js`) | Receives the `push` event, shows the notification, opens the deep link on click |

Web Push is **enabled only when all three VAPID settings are configured**
(`config.webPush.{publicKey,privateKey,subject}`). With any missing, the API
reports `enabled: false`, the SPA hides the opt-in, and the worker simply skips
the browser fan-out.

Message pushes use the sender's name as their title and the channel as their
destination context. They carry a text preview by default, including a
restricted agent reply only after the worker checks the addressed reader's
current disclosure access. The reply preview comes from the current message,
not a queued copy. **Settings › Notifications › Show message text** is a
recipient preference shared by native and browser push. Turning it off retains
the sender, context and deep link while replacing message text with generic
wording. A DeepWater notice's already generic wording remains unchanged.

## Native APNs response handling

The native sender in `@nessie/push` keeps HTTP/2 response chunks as bytes and
decodes UTF-8 once after concatenation. Calling `setEncoding('utf8')` on that
stream would produce strings, which `Buffer.concat` rejects in the asynchronous
end handler. An ordinary APNs rejection must return a classified push result,
not terminate the worker and interrupt unrelated agent or computer jobs.
The same session remains usable after a rejected notification.

`packages/push/test/http2-transport.test.ts` exercises the real transport against
a local HTTP/2 server: a nonempty `DeviceTokenNotForTopic` response through
`ApnsClient`, an empty success on the same connection, a UTF-8 character split
across DATA frames, and reconnect after close. Run it with the package suite:
`pnpm exec turbo run test --filter=@nessie/push --concurrency=1`.
These checks need no Apple credentials and send no external notifications.

## Standards and crypto

`@nessie/push` implements the full Web Push spec stack with **zero third-party
dependencies** — Node's built-in `crypto` only:

- **Payload encryption — RFC 8291.** Per message: an ephemeral ECDH P-256 key
  agreement against the subscription's `p256dh` public key, HKDF-SHA256 to
  derive the content-encryption key and nonce, then AES-128-GCM. The ciphertext
  is framed with the `aes128gcm` content coding of **RFC 8188**
  (`Content-Encoding: aes128gcm`).
- **Sender authentication — RFC 8292 (VAPID).** Each request carries a single
  `Authorization: vapid t=<ES256 JWT>, k=<base64url public key>` header. The
  JWT is ES256-signed with the instance private key; its `aud` is the push
  service origin, `sub` is the configured subject, and it carries a short
  expiry.

Relevant source: `packages/push/src/webpush.ts` (`sendWebPush`,
`WebPushClient`), `packages/push/src/webpush-crypto.ts` (RFC 8291/8188), and
`packages/push/src/vapid.ts` (RFC 8292 JWT). The keys interoperate byte-for-byte
with the conventional `web-push` library / browser formats.

## Configuration

One VAPID key pair per Nessie instance. The public key is served to browsers
(safe to expose); the private key signs every VAPID JWT and **must stay secret**.

| Setting | Env var | Value |
|---------|---------|-------|
| VAPID public key | `NESSIE_WEBPUSH_PUBLIC_KEY` | base64url of the 65-byte uncompressed P-256 point; served to browsers as the subscription `applicationServerKey` |
| VAPID private key | `NESSIE_WEBPUSH_PRIVATE_KEY` | base64url of the 32-byte P-256 private scalar; secret |
| VAPID subject | `NESSIE_WEBPUSH_SUBJECT` | a `mailto:` or `https:` URI identifying the sender (operator contact) |

All three map into `config.webPush` (`packages/config`). Web Push is active only
when all three are non-empty.

### Generating keys

```sh
node scripts/generate-vapid-keys.mjs
```

It prints the three `NESSIE_WEBPUSH_*` env lines (with a placeholder
`mailto:` subject to edit). Add them to your `.env` / deployment secrets. The
same key pair must be used by both the API (to advertise the public key) and the
worker (to sign) — they read the same config.

## Database

A new `WebPushSubscription` model (`web_push_subscriptions` table) stores one row
per browser subscription:

| Column | Notes |
|--------|-------|
| `id` | UUID primary key |
| `organization_id` | tenant scope (indexed) |
| `user_id` | owning user (indexed) |
| `endpoint` | push-service URL the worker POSTs to |
| `p256dh` | subscription public key (RFC 8291 ECDH peer) |
| `auth` | subscription auth secret (RFC 8291 HKDF salt input) |
| `user_agent` | best-effort UA string, clamped to 512 chars |
| `last_seen_at` | refreshed on each (re)subscribe |
| `created_at` | first seen |

Uniqueness is `(organization_id, user_id, endpoint)`. The browser-level
`PushSubscription` is shared state, while this row is one person's enrollment
of that endpoint in one organization. Re-subscribing in the same organization
is an idempotent upsert; the same person may explicitly enroll the same browser
in another organization without either enrollment overwriting the other.

The `PushProvider` enum gains a `webpush` member alongside `apns` and `fcm`;
every browser delivery attempt is logged to `push_deliveries` with
`provider = 'webpush'`.

## API endpoints

All three are authenticated and scoped to the calling user within their tenant
(`api/src/routes/web-push.ts`).

| Method + path | Body | Behaviour |
|---------------|------|-----------|
| `GET /api/push/web/config` | — | Returns `{ enabled, publicKey, registeredEndpoints }`. `registeredEndpoints` lists only the caller's current-organization enrollments, so the SPA can distinguish an existing browser `PushSubscription` from this tenant's registration. `publicKey` is `null` when web push is off. |
| `POST /api/push/web/subscribe` | the browser's `PushSubscription.toJSON()` (`{ endpoint, keys: { p256dh, auth } }`) | Validates the endpoint (`https` only, SSRF-guarded — see Security) and the key sizes (65-byte `p256dh`, 16-byte `auth`), then upserts the caller's enrollment by `(organizationId, userId, endpoint)`, records the UA, and evicts only this tenant/user's oldest rows beyond the cap. Returns `201` with the stored record. |
| `POST /api/push/web/unsubscribe` | `{ endpoint }` | Removes the caller's matching current-organization enrollment. Idempotent (missing row is not an error); returns `204`. It deliberately does not call browser `PushSubscription.unsubscribe()`, so removing organization A leaves an explicit organization B enrollment usable. |
| `POST /api/push/web/logout` | `{ endpoint }` | Removes every enrollment of that endpoint for the authenticated person before their session ends. A later person on the same browser starts unregistered and cannot receive the former person's payloads. |

## Worker delivery

`worker/src/control/web-push-delivery.ts` (`deliverWebPush`) is the browser
fan-out invoked from `handlePushDispatch` for the resolved recipient set:

1. Load every `WebPushSubscription` for the recipient user IDs.
2. Build the payload from the same native notification (title/body/data) and add
   a `data.url` deep link (`/channels/<channelId>`) the service worker opens on
   click.
3. For each subscription, call `sendWebPush` (RFC 8291 encrypt + RFC 8292 sign).
4. Log each attempt to `push_deliveries` as `provider: 'webpush'`
   (`sent` / `failed` / `dead`).
5. **Auto-prune dead subscriptions.** When the push service returns `404` or
   `410 Gone`, the subscription is deleted so it is never retried.

Step 3 is preceded by the send claim described under **One notification, one
device, one send** below — a subscription whose claim is already held is
skipped, not POSTed to again.

A provider failure never escapes the loop — one failed endpoint cannot abort the
rest — and the Prisma surface, sender, and SSRF guard are injected so it is
unit-testable without a live database or network
(`worker/test/web-push-delivery.test.ts`). The claim statements are the
deliberate exception: they sit outside that guard, so a database error taking or
completing a claim fails the job rather than sending unguarded.

### Who a reply rings

A message posted inside a reply thread (`payload.rootMessageId`) rings that
thread, not the whole room: the members who follow its root
(`MessageThreadFollow`: authoring the root, replying, or being mentioned in a
reply follows it) and the people the reply mentions, minus its author and
anyone who muted the room. In an open room a follower who never joined is rung
on the same terms as a mentioned non-member, without the mention framing; a
private or protected room never adds anyone. A top-level message, any message
in a direct message, an announcement and a job that names its
`recipientUserIds` keep their audience (`handlePushDispatch`,
`worker/test/push-dispatch-thread-audience.test.ts`).

### Who a run's answer rings

`enqueueInteractiveReplyPush` (`worker/src/run/execute/reply-push.ts`) names
the recipients of an agent run's answer. A live turn rings the person who asked
it, flagged `interactiveReply`. A run nobody is waiting on — a reminder, a
schedule, a trigger, ticket work, a delegation — rings the person it acts for
(its actor context's effective user, else its human actor) and, in a
one-on-one room (`isSinglePersonRoom`), that room's one person. It never fans
out to a shared room's members. The dispatch's membership check decides
whether that person may read the room, so a non-member is never rung. The key
stays `push:reply:<runId>`, so a retried run never rings twice, and the device
claim `push:message:<id>` rings a person reached by two jobs for one message
once. A notice that only makes sense to someone waiting (an agent reacted to
your message) passes `liveTurnOnly`. So does the notice that a run was not
started (`terminalizeBudgetBlockedRun`: a budget block, or a model or
subscription that is unavailable): a schedule blocked on every fire must not
ring its person each time, and what stopped it raises its own alert once. A rolling watch status edit and a silent
completion are not pushed at all, and a hidden `system` kickoff is never a
push.dispatch message.

### The icon total

`loadPushBadgeCount` (`worker/src/control/push-badge.ts`) counts unread
messages in exactly the rooms the channel list can show:
`listedChannelWhere` (`@nessie/db`) is shared with the API's
`buildChannelListWhere`, which adds the selected team to it. A deleted room, a
dashboard's conversation and a Clients room never count. The total still spans
the organisation's rooms the person can see, and an organisation whose sign-in
is UOA's still gets no icon total (`docs/standards/user-alerts.md`).

### One notification, one device, one send

**The guarantee is that a send a provider accepted is never sent again.** It is
deliberately *not* exactly-once, and the difference matters — see "What is not
guaranteed" below. It takes two layers, because either alone is insufficient.

1. **Every enqueue carries a deterministic idempotency key.** `queue_jobs`
   upserts on it, so two enqueues for one notification collapse to one job:
   `push:<messageId>` from `api/src/services/message-delivery.ts`,
   `push:reply:<runId>` from a run's interactive reply,
   `attention:<alertId>`, `call:ring-dispatch:<callId>:<userId>`,
   `budget-alert:<scope>:<periodStart>:<kind>`. `enqueuePushDispatch` takes the
   key as a required argument so a caller cannot omit it.
2. **The handler claims each endpoint before it calls a provider.** A key on
   the enqueue does nothing about the *same* job being handed out twice — a
   dropped ack during a drain, a lease expiry, a nack-and-retry — so
   `worker/src/control/push-send-claim.ts` inserts a `push_send_claims` row
   with a unique `(organization_id, notification_key, endpoint_key)`. The
   winner sends; every later claimant **skips the send and still succeeds**,
   because a job whose work is already done is not a failed job.
   `notification_key` is the notification's own identity (`push:message:<id>`),
   mirroring layer 1; `endpoint_key` is a SHA-256 over the transport plus the
   device token or subscription endpoint, so no credential is copied into a
   second table.

The claim has a state, and only one of them is permanent:

- It is taken as `sending`, before the provider call.
- A **confirmed provider accept** promotes it to `sent`. Only `sent` blocks a
  later claimant forever, and that is what makes a duplicate impossible.
- A **definitive failure or a thrown send deletes it**, so the next redelivery
  of the job genuinely retries. This is not optional politeness: an incoming
  call fans out `push:call:ring:<callId>:<userId>:<revision>`, and a claim held
  after a failed send would mean the callee's phone never rings, with no in-app
  surface that rings later and no re-ring at that revision to save it.
  `push:budget:*` has the same shape.
- A `sending` claim left behind by a **killed process** is taken over by the
  next claimant once it is older than `PUSH_SEND_CLAIM_STALE_MS` (two minutes:
  far longer than any legitimate single-endpoint send, and shorter than the
  queue's 300 s lock TTL, so the first redelivery after a kill can actually take
  it). The take-over is part of the claim statement itself — an
  `INSERT … ON CONFLICT DO UPDATE … WHERE` — never a read-then-write.

**What is not guaranteed.** Past the stale horizon a genuinely in-flight send
can be sent a second time, and a process that dies *after* the provider accepted
but before the claim is promoted leaves a `sending` row a later delivery will
re-send. Both are deliberate: a duplicate ring is annoying, a ring that never
happens is a missed call.

`push_deliveries` is unchanged and is **not** the guard: it stays the post-send
outcome log ops reads, one row per attempt with the provider, the status and
the error code. Dead-endpoint pruning is unchanged too — it happens on the
claimed path, so a `410 Gone` still deletes the row. Claims are reaped by age
(`worker/src/control/push-claim-sweep.ts`, 24 hours — two orders of magnitude
past the longest window in which a job can still be redelivered), because
nothing else removes them and a busy organisation writes tens of thousands a
day. Proven against a real unique index in
`worker/test/db/push-dispatch-idempotency.test.ts` and
`worker/test/db/push-claim-sweep.test.ts`.

### Approval requests and due tasks

An approval request (`approval_requested`) and a client task that falls due
(`task_due`) ring the phone through `handleAttentionDispatch`
(`worker/src/control/attention-dispatch.ts`), the same job that already rang
assigned work, published knowledge and missed calls. Both use the existing
**Assigned work** switch (`pushAssignedWork`), and both carry generic copy in
every push language (`approvalRequestedTitle`/`Body`, `taskDueTitle`/`Body` in
`push-notification-copy.ts`): what is waiting for approval, and what the task
is, never reaches a lock screen.

- **An approval** opens the conversation its card is in: the recipient's own
  assistant copy when they were given one, otherwise the room the request came
  from. The card is found by its `approvalGate.approvalId`, bounded to those
  channels and to messages written since the request. The bell row is written
  just before the card, so a job that finds no card yet is retried after 3 s
  for up to two minutes, then rings nobody. The push is revalidated against
  the live request: still pending, not expired, same organisation. Endpoint
  admission and the card's own disclosure check decide each device, and the
  surface is the card's channel and thread, so an approver already looking at
  it is not rung.
- **A due task** opens `/comms/tasks/<id>` and is revalidated as the bell's
  `task_due` arm is: still assigned to the recipient, open, not archived, and
  due. Endpoints are admitted in the task's team (its project's team, else
  `Task.teamId`); a task with no team rings nobody. No push surface names the
  task page, so it bypasses surface suppression.

### Incoming calls

Calls use two durable worker topics, each scoped to exactly one current invitee:

- `call.ring-dispatch` rechecks active organization membership, channel
  membership, the call's still-ringing state and expiry, and the recipient's
  `pushIncomingCalls` preference before sending. Focus mode and quiet hours
  suppress both the ring and the later missed-call attention push.
- `call.ring-cancel` bypasses those preference checks because it is silent
  protocol cleanup for a ring that might already be visible on another device.

Ring and cancel payloads carry `version: "1"`, `kind`, `callId`, `revision`,
and an internal channel path. This makes unrecognised future payloads safe for
older clients to ignore. Rings set native high priority and the
`incoming-calls` category/channel; cancel payloads share the call collapse id.

Native payloads deliberately contain **no meeting URI** and no action token.
They carry only the internal path
`/channels/:channelId?incomingCall=:callId`, preserving the mobile shell's
internal-path-only trust boundary. Browser Web Push is RFC 8291 encrypted, so
its payload may additionally carry the meeting URI and two compact signed
response tokens (accept and decline). A token binds the call id, recipient user
id, action, expiry, and call revision. `POST /api/calls/:callId/respond` is the
only unauthenticated call endpoint; it consumes a still-ringing invite exactly
once and returns `204` with no call record or meeting URI. The normal call
routes remain bearer-authenticated.

The version gate is a client safety boundary. A service worker handles only
`version: "1"` `call.ring` and `call.cancel` payloads; it ignores any other
`call.*` version rather than rendering a future cancel as an ordinary visible
notification. Ring notifications use a stable `call-<callId>` tag, show
**Accept** and **Decline** actions, require interaction, and renotify. Closing a
notification is deliberately local-only: it neither declines the invite nor
sends an action token.

On an **Accept** notification action, a warm service worker whose synchronous
active-recipient assertion matches the payload calls
`clients.openWindow(meetingUri)` before starting any async work, then posts the
supplied accept token to the response route under `event.waitUntil`. The worker
is registered with the admin bundle's configured API origin in its script URL,
so this token response reaches the API even when the admin and API have separate
production origins and the SPA is not running. If cross-origin `openWindow`
returns `null` or rejects, the worker opens the same-origin
`/channels/:channelId?acceptCall=:callId` fallback, where the app can offer a
real-click join.

After a service-worker restart the durable owner can be read only
asynchronously, after notification activation may already be lost. That cold
path synchronously opens the authenticated `?incomingCall=` doorway instead;
the signed-in app loads the call and verifies the invitee, but does not accept
it. The person must press **Accept** again in the incoming-call dialog, because
the notification recipient cannot be established synchronously after a worker
restart. A known different or logged-out recipient opens nothing and sends no
response token. A body click is never an implied accept; it opens
`/channels/:channelId?incomingCall=:callId` for the incoming-call dialog after
the owner check.

A cancel push closes all displayed notifications with its matching call tag.
Some Chromium push implementations require a notification per delivered push,
so the worker briefly creates and immediately closes a silent one after that
cleanup. This low-volume protocol cancellation is a valid exception to the
platform's penalty for habitual no-show push delivery.

The mobile shell keeps native call payloads internal: the normal
`pathFromPushData` rule still accepts only Nessie paths, and a ring opens
`/channels/:channelId?incomingCall=:callId`. It registers the server's
`incoming-calls` category as a dedicated high-importance Android channel and
iOS category. While the shell is alive, a versioned cancellation push locates
presented ring notifications by call id and dismisses only their identifiers;
it never clears every notification card to cancel one call.

## Security

- **SSRF.** A subscription `endpoint` is client-supplied and becomes an outbound
  POST target in the worker. Every endpoint passes the shared SSRF guard
  (`assertSafeUrl` from `@nessie/runtime`) — at subscribe time (reject with 400)
  and again before each send (skip the POST), the latter closing the
  DNS-rebinding window where a stored host is later repointed at an internal
  address. A send-time guard failure is a non-dead failure, not a prune: the
  guard throws the same error for a blocked host and a transient DNS hiccup, so
  pruning on it could destroy a valid subscription. `https` is required; real
  push services are always `https`.
- **Input bounds.** `endpoint`, `p256dh`, and `auth` are length- and
  format-validated at subscribe time, so structurally-invalid subscriptions
  (which could never be encrypted for) are rejected rather than failing forever.
- **Per-tenant/user cap.** A tenant/user enrollment keeps at most a small number
  of subscriptions (`MAX_WEB_PUSH_SUBSCRIPTIONS_PER_USER`); the oldest in that
  scope are evicted, bounding table growth and worker fan-out amplification
  without deleting another organization's enrollment.
- **Tenant isolation.** Subscribe/unsubscribe are scoped to the calling
  `userId` + `organizationId`; the delivery query is org-scoped too. A user can
  never read, clobber, or delete another user's subscription.
- **VAPID key storage.** Unlike the APNs/FCM secrets (encrypted `PushSecretStore`),
  the single instance-wide VAPID key pair lives in env/config. This is a
  deliberate choice: it is one non-tenant key the worker needs at process start,
  not a per-tenant secret. If per-tenant VAPID keys are ever needed, move them
  into the secret store.
- **Shared browsers.** Settings never treats `PushManager.getSubscription()` as
  tenant enrollment. It enables an existing endpoint only after that signed-in
  person explicitly registers it for the current organization, and the config
  response never reveals another person's rows. Removing a tenant enrollment
  keeps the browser subscription alive for another enrolled tenant; a person
  who signs in later starts disabled until they explicitly enroll it. Existing
  rows for a former person continue only until that person removes their own
  enrollment or the push service reports the endpoint dead.

## Admin UI

- **Service worker** — `admin/public/sw.js` handles the `push` event
  (`showNotification` with the payload title/body/icon and a per-channel `tag`)
  and `notificationclick` (focus an existing tab on the deep-link URL or open a
  new one). Versioned incoming-call payloads additionally use the action and
  cancellation behaviour described above.
- **Web app manifest** — `admin/public/manifest.webmanifest` (standalone
  display, icons) makes the admin installable as a PWA, which is required for
  Web Push on iOS.
- **Opt-in toggle** — a "Browser notifications" control on
  `/settings/notifications`. It reads `GET /api/push/web/config`, compares its
  current browser endpoint with `registeredEndpoints`, and posts the JSON
  subscription only when the current person explicitly enables that tenant.
  Disabling removes the current tenant's API registration but leaves the shared
  browser `PushSubscription` intact for another explicit enrollment. Browser
  helpers live in `admin/src/lib/web-push.ts`; the API hooks in
  `admin/src/facades/web-push/hooks.ts`.
- **Account boundary** — logout removes the ending person's registrations for
  this browser endpoint and clears the service worker's active recipient. The
  worker renders only payloads addressed to that current recipient, so a later
  sign-in cannot inherit a former person's notification body.

### The open app follows the same rules

The admin raises its own banner and system notification for a new message
(`admin/src/facades/notifications/useMessageNotifications.ts`). It stays quiet
for a room the reader has muted (`ChannelRecord.muted`, the same
`ChannelMember.muted` push dispatch reads), mention or not, and for the exact
conversation that is visible and focused; `shouldSuppressMessageBanner` holds
both rules. Counts move either way: every `message.new`, `message.reply` and
`message.deleted` frame refreshes the channel list, so a deleted unread message
leaves its room's count at once. An edit (`message.updated`) changes nothing
unread and refreshes only the open thread.

`PushSurfacePresenceHeartbeat` reports the conversation on screen while the
window is visible and focused, and the server withholds that conversation's
push from every device for 70 s after a report. A window with no pointer, key,
wheel or touch input for five minutes (`PRESENCE_IDLE_MS`) reports no surface,
so a desk nobody is at stops holding back the phone; the first input, or
focusing the window, reports the surface again. Input only records a
timestamp, which the 25-second heartbeat reads. Native shells report their own
foreground and are not idled.

### The open app follows the notification settings

Settings › Notifications governs the open app's banner and desktop
notification the way it governs the push, with one rule:
`shouldSuppressPushForPreferences` and `isWithinPushQuietHours` live in
`packages/schemas/src/push-preferences.ts`, browser-safe beside
`UserPreferencesSchema`, and both the worker's dispatchers and the admin import
them from `@nessie/schemas`. For each new message the admin
(`shouldSuppressMessageForPreferences`,
`admin/src/facades/notifications/message-banner-preferences.ts`) judges the
interruption under **Mentions** when the frame names the signed-in person,
otherwise under **Channel messages**; quiet hours (in their saved time zone),
Focus and "notifications off" apply to both. Only the interruption stops:
unread counts, the channel list and the open thread still refresh first, as
for a muted room.

Who a message mentions comes from the frame, never from its text.
`message.new` and `message.reply` carry an optional `mentionUserIds`
(`MessageMentionUserIdsSchema`): the people the writer handed to the `mention`
alerts and to `push.dispatch`, card respondents included, sorted, and omitted
when the message alerts nobody. The writer resolves the list once and passes
it down — `createThreadMessage` → `deliverCreatedMessage` for a person's send;
`resolveMessageMentionRecipients` then `alertMentionedRecipients`
(`worker/src/run/mention-alerts.ts`) for a run's answer and the assistant's
`send_message`; `respondentUserIds` for a card. A restricted message carries
the list too: the `mention` `alert.created` frames already name the same
people on the same scopes, so it discloses nothing new. The field is optional
in both directions of a rollout — a frame from an older publisher reads as an
ordinary message, and an older admin ignores the field. Approval copies, the
DeepCRM and Clients service approval cards and a conversation's opener alert
nobody as mentioned and carry none.

**An announcement is judged as the push judges it.** The push rings an
announcement's audience under `announcements`, which no switch turns off. The
frame carries `isAnnouncement: true` (`MessageIsAnnouncementSchema`, set by the
envelope from the announced message's own `isAnnouncement`), and the open app
judges that message under the same kind: Channel messages and Mentions do not
silence its banner; quiet hours, Focus and "notifications off" do.

**A redelivered run answer announces what was first announced.** A run's
answer is announced under the key `…:message-created`, and a keyed publish
refuses a replay whose payload differs from the stored one (`publishWsEvent`).
The mention list is the one part of that frame resolved from live data, and
the build that announced first may predate the field. So
`executeRunCompletionFollowup` reads the stored frame back
(`readAnnouncedMentionUserIds`, `worker/src/run/execute/realtime.ts`) and, when
there is one, announces its list rather than the one it has just resolved; a
follow-up retried after the room's people changed, or across a deploy, replays
cleanly. A directory read that fails does not hold the answer back: the answer
is announced naming nobody and the error is rethrown afterwards, so the
redelivery writes the alerts. The alerts always go to the people the current
attempt resolved.

Known difference: a DeepWater notice (`worker/src/control/deepwater-announce.ts`)
addresses its requester by an explicit alert and carries no `mentionUserIds`,
so the open app judges its banner under Channel messages while the push rings
the requester.

## Local development

1. Generate keys with `node scripts/generate-vapid-keys.mjs` and set the three
   `NESSIE_WEBPUSH_*` vars in your local env.
2. Run `pnpm dev` (API 5454 + admin 5455). The admin dev origin
   `http://localhost:5455` is a **secure context exemption**, so the Push API
   and service worker work without TLS in local dev.
3. Open `/settings/notifications`, enable **Browser notifications**, accept the
   permission prompt, and send a channel message to a different user to see the
   notification.

Rebuild the worker (`pnpm --filter @nessie/worker build`) after worker changes —
in local mode the API runs the worker embedded from its built `dist`.

## Browser and iOS caveats

- **HTTPS required.** Service workers and the Push API only run in a secure
  context. Production is HTTPS via Caddy; `localhost` is exempt for dev.
- **Safari on macOS.** Open `https://app.nessie.works/settings/notifications`,
  keep the Nessie push preferences enabled, turn on **Browser notifications**,
  and allow the `app.nessie.works` prompt in Safari. Nessie then stores that
  Safari profile's subscription and the worker sends its encrypted Web Push
  payload to Apple's browser push service. Each Safari profile and device needs
  its own opt-in.
- **Badges.** An active Nessie web app mirrors the same authoritative attention
  total onto the browser's Badging API when available. The service worker also
  applies the absolute `badge` supplied with a Web Push payload, so an
  installed Home Screen Nessie app can update its icon while it is backgrounded.
  On Apple platforms this requires notification permission; regular Safari tabs
  do not expose an app-icon badge, whereas installed web apps do.
- **iOS needs an installed PWA.** Safari on iOS/iPadOS delivers Web Push **only
  to a Home Screen-installed PWA** (Add to Home Screen), and only on iOS
  16.4+. A regular Safari tab cannot subscribe. The web app manifest exists to
  make this install path work.
- **User gesture required.** Browsers only allow the permission prompt from a
  user interaction, so the opt-in must be triggered by the toggle, not on load.
- **Dead subscriptions self-heal.** Subscriptions expire or are revoked by the
  browser; the worker prunes any the push service reports as `404`/`410`, so no
  manual cleanup is needed.
</content>
</invoke>
