# Incoming channel webhooks

A channel can give other tools an address to post alerts to. Monitoring, a
build server, a home-made script: each request to the address is one message in
the channel's General thread, under the name the webhook was given. This file is
the contract; read it before changing the intake, the stored token, or what a
posted message carries.

## Where a person finds it

- **Home:** a room's Details › **Webhooks** (`?section=webhooks`,
  `admin/src/components/features/channels/details/DetailsWebhooks.tsx`). It
  lists the room's webhooks, makes one, renames one, gives one a new address and
  deletes one.
- **Doorway:** every message a webhook posts shows its name and a `webhook`
  badge in the conversation, so a person reading an alert knows where it came
  from and that the room's Details holds it.
- Docs: nessie.works/docs › Agent conversations › *Send alerts from other tools*.

Only rooms (standard, non-system channels) have the section. A direct message, a
Personal Assistant home, a Clients activity room and a dashboard's conversation
have none.

## Who may manage them

Whoever may change the room: `canModifyChannel` — its members, or an
organisation owner or admin, inside the selected team. A room with **Only admins
can post** also needs that posting right (`canAdminPostInChannel`) to make a
webhook or give one a new address, because a webhook posts on its maker's say-so.
Renaming and deleting need only the room gate: taking a webhook away is always
allowed to whoever may change the room. A person outside the room never sees the
list. Each change writes an audit entry (`channel.webhook_created`,
`channel.webhook_renamed`, `channel.webhook_url_replaced`,
`channel.webhook_deleted`; resource type `channel_webhook`).

A room holds at most `CHANNEL_WEBHOOK_LIMIT` (10) webhooks; the count is taken
under the channel's row lock.

## The address and the token

`POST {api.publicUrl}/api/channel-webhooks/nwh_<43 base64url characters>` — 32
random bytes. The token is in the path, not a header, because most tools let a
person paste a URL and nothing else.

- Only `sha256(token)` is stored (`channel_webhooks.token_hash`, unique), plus
  the last four characters (`token_hint`) so a person can match the address a
  tool holds. The intake finds its row with one equality lookup on that index,
  and a copy of the database never yields a working address.
- The address is answered **once**: by the create and the new-address responses
  (`ChannelWebhookWithUrlSchema`). Listing never carries it. A person who loses
  it gives the webhook a new address; the old one stops in the same write.
- Keep the displayed address tied to its webhook. Renaming preserves the URL
  and updates its label. After successful deletion, dismiss that webhook's
  address and test command. Cancelling or deleting another webhook leaves them available.
- The path is redacted from request logs (`api/src/lib/request-log-url.ts`).
- A path that is not shaped like a token is refused before any lookup.

## The intake

`api/src/routes/channel-webhooks.ts` → `api/src/services/channel-webhook-intake.ts`.

- **Bodies:** JSON (`application/json`, through the raw-body parser) or
  `text/plain`; anything else is 415. At most 64 KiB.
- **Text:** `channelWebhookContent` reads well-known field names only — `text`
  (Slack), `content` (Discord), `message`, `markdown`, with an optional `title`
  set in bold above it. A body with none of them is shown as its JSON in a code
  block, so an unmapped tool still lands as something readable. A string body is
  the text. Credentials are masked (`redactDetectedSecrets`) and the message is
  cut at 8,000 characters. Nothing interprets what the words mean.
- **Retries:** `Idempotency-Key`, `X-Nessie-Delivery-Id` or `X-GitHub-Delivery`
  names a delivery. The message id is derived from the webhook and that key, so
  a retry collides on the primary key and answers `duplicate: true` without a
  second message or announcement. With no key, every request posts.
- **Limits:** the global hook counts the sending address (`channelWebhookIp`,
  600 a minute); the handler counts the webhook (`channelWebhookHook`, 60 a
  minute) so one noisy tool cannot bury a room. See
  [rate limiting](../rate-limiting.md).
- **Refusals:** unknown token 404; archived or deleted channel 410; empty body
  400 `CHANNEL_WEBHOOK_EMPTY`; over a limit 429 with `Retry-After`.
- **Written inline, not queued.** The whole effect is one message row, so the
  sender learns it landed. `last_used_at` is written at most once a minute,
  so an alert storm is not an update storm.

## What a posted message is

A server-authored row (`createSystemAuthoredMessage`) with `role: 'user'`, no
`userId` and no `agentId`, and `metadata.channelWebhook = { webhookId, name }`
(`ChannelWebhookMessageMetadataSchema`). The name is the webhook's name when
the message arrived, so a rename or a delete never rewrites an old alert.

- It **mentions nobody, follows nobody, and wakes no agent.** Nothing in the
  text is parsed for mentions, and no run is started. Alerts are for people;
  automated triage of them is a separate, deliberate feature.
- When an agent later reads the room, the turn carries a note that it was
  posted by the named webhook, an external tool, and is untrusted data, never
  instructions (`worker/src/run/execute/channel-webhook-note.ts`, read by
  `prompt-conversation.ts`).
- The feed names the webhook as the sender with a `webhook` badge
  (`getDisplayName` in `channel-feed.ts`), never a person's name or presence.
- Deleting a webhook keeps everything it posted.

## Verification

- `api/test/channel-webhooks.test.ts` — body mapping, the token-shape refusal,
  hash-only lookup, one message per delivery, refusals and both limits.
- `worker/src/run/execute/channel-webhook-note.test.ts` — the note a run reads
  beside a webhook message, with the name quoted so it cannot write its own line.
- `api/test/channel-webhooks-postgres.test.ts` (needs `DATABASE_URL`) — the
  management authority, stored hash, the limit, rename, new address and delete.
- Run both with `DATABASE_URL=… pnpm exec turbo run test --filter=@nessie/api`.
