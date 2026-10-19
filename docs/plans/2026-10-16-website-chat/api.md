# The server side — channel, public API, intake, boundaries

Status: built, 17 October 2026: the data, the admin and public routes,
intake, replies, the public-run boundary and the CRM capture. Shapes are in
`packages/schemas/src/website-chat.ts`; this chapter says what each route
does and what the server enforces. Everything reuses the Clients machinery
a Meta channel uses ([clients-meta-channels.md](../../standards/clients-meta-channels.md));
where this chapter is silent, that standard is the rule.

## Data

- `CommsEndpointProvider` gains `web`. A widget's endpoint has
  `externalAccountId = key`, `label` the channel name, `address` the first
  allowed domain or an empty string (the list prints "No website yet"),
  `status = active` from creation (there is nothing
  to connect), no mailbox and no Page connection (the CHECK admits a third
  kind: neither).
- `CommsWebsiteChatWidget` (`comms_website_chat_widgets`, migration
  `20261016140100_comms_website_chat`) — 1:1 with the endpoint: `key`
  (unique; `wc_` + 24 url-safe chars), `appearance`, `intake`, `limits`
  (JSON validated by the schemas on every write), `answerSpaceIds` (each a
  knowledge space of the endpoint's team, rechecked at read),
  `supportAgentId` (the team's Support agent, [support-agent.md](support-agent.md)),
  `crmIdentityUserId` (the person a visitor's email is written to the CRM
  as — the creator, until a manager takes it over; null stops the capture),
  `crmIdentityProblem` + `crmIdentityProblemAt` (why and since when visitors
  stopped reaching the CRM: `identity_lost` or `identity_refused`; null while
  they reach it) and `crmIdentityHealthRevision` (advanced by every
  transition into a problem, which keys its one alert; migration
  `20261019100000_website_chat_crm_identity_and_consent_text`), `firstSeenAt`, `lastSeenAt`,
  `lastSeenOrigin`, `refusedOrigin`, `refusedAt`, `autoRepliesDay` +
  `autoRepliesCount` (the UTC-day budget, counted by `sendCommsWebReply`
  under the endpoint lock), `revision`, `welcomeRevision` and
  `welcomePublisherUserId` (the manager who last changed the greeting; seeded
  from the latest recorded welcome edit, then the recorded creator, for older
  widgets).
- `WebsiteChatWelcomeTranslation` stores a successful public greeting by
  endpoint, welcome generation, exact source hash, canonical browser locale,
  selected provider/model and policy revision. `WebsiteChatWelcomeTranslationClaim`
  briefly coordinates a cold translation across API replicas; it expires
  without database or provider work being held open.
- `CommsWebsiteChatEvent` (`comms_website_chat_events`) — `bigserial` id,
  conversation, message, kind `message`. Every writer inserts while holding
  the conversation's row lock until commit, so within a conversation id
  order is commit order: `after=<id>` never skips a row. A visitor's own
  message and every sent reply write one.
- `CommsWebsiteChatVisitor` — one per `(widget, visitorId)`:
  `visitorId`, `tokenHash` (sha256 hex of the bearer; unique, so a token
  finds its one visitor by index — migration
  `20261016140200_comms_website_chat_visitor_token`), `name`, `email`,
  `consentAcceptedAt`, `consentUrl`, `consentText` (the widget's sentence
  beside the tick box when the visitor agreed, which a start that names the
  sentence it showed must match — see Starting; an agreement recorded before
  19 October 2026 has none), `firstPageUrl`, `crmCapturedAt`,
  `createdAt`. A visitor's stream is `CommsStream` with `externalStreamId =
  visitorId`, `customerAddress = email ?? 'web:' + visitorId`,
  `customerDisplayName = name`; every conversation the visitor starts is
  linked to that one stream. Its identity is a `CommsContactIdentity` with
  provider `web`, `providerScope` = the endpoint id (not the key, so a key
  rotation keeps its visitors) and `senderKey = visitorId`. An email typed
  into the form is not an `email` identity: an identity is a fact a
  transport supplied, and a typed address is a claim. The email is on the
  visitor and the stream, and the CRM capture links the contact to the CRM
  person it finds by that address (Intake, step 4).
- A web conversation's `CommsConversation` carries nothing new; the page
  URL is on the visitor and shown in Customer details.

## Admin routes (session, channel manager; organisation admin to create)

| Route | Body | Answer |
| --- | --- | --- |
| `POST /api/comms/website-chat` | `WebsiteChatCreateInputSchema` | `WebsiteChatCreateResponseSchema`; creates the endpoint and the widget with schema defaults, the first domain in `allowedDomains` when given |
| `GET /api/comms/website-chat/:endpointId` | — | `WebsiteChatWidgetSchema`, `scriptUrl` = `NESSIE_API_PUBLIC_URL + '/api/widget/v1/chat.js'` |
| `PATCH /api/comms/website-chat/:endpointId` | `WebsiteChatWidgetPatchSchema` | the widget; `409 REVISION_STALE` when `revision` is behind, with the live widget in `details` |
| `POST /api/comms/website-chat/:endpointId/key` | `{}` | `WebsiteChatKeyRotationSchema`; the old key answers `404` from then on |
| `DELETE /api/comms/website-chat/:endpointId` | `{ remove: true }` | `{ removed: true }`; the endpoint is disconnected, conversations stay in the Inbox |
| `GET /api/comms/website-chat/:endpointId/folder-candidates` | — | `{ spaces: { spaceId, name, visibility }[] }` — the team's knowledge spaces the manager may read whose visibility is `team` or `organization`, for **Answers from these folders** |
| `POST /api/comms/website-chat/:endpointId/support` | `{}` | `WebsiteChatSupportEnabledSchema`; see [The Support route](#the-support-route) |
| `POST /api/comms/website-chat/:endpointId/crm-identity` | `{}` | `WebsiteChatWidgetSchema`; the caller becomes the CRM identity, the problem is cleared and the revision advanced; see [When the CRM identity stops](#when-the-crm-identity-stops) |

Refusals, each with a stable code and words the page shows:

| Status | Code | When |
| --- | --- | --- |
| 403 | `FORBIDDEN` | creating without being an organisation admin, or for a team the caller is not in |
| 404 | `NOT_FOUND` | no website chat with that id the caller may manage |
| 409 | `REVISION_STALE` | the patch's `revision` is behind; `details` carries the live widget |
| 409 | `CHANNEL_REMOVED` | a write to a removed website chat |
| 409 | `FOLDER_NOT_AVAILABLE` | a picked folder is not among the candidates |
| 409 | `AGENT_NAME_CONFLICT` | the Support route, when a team agent already called Support exists |
| 409 | `RESPONDER_EXISTS` | the Support route, when another agent already drafts or replies on the channel |

Every write takes the endpoint's advisory lock, validates with the
schemas, advances `revision`, records a `CommsActivity`
(`website_chat_changed`, with the keys that changed, never the values),
and — for `answerSources`, `limits` or a key rotation — advances the send
fence of the endpoint's conversations so a run that read the old
boundaries cannot send under them. The widget record carries
`crmIdentityProblem` (`{ reason, since }` or null), read from the row and
never written by a patch.

## Public routes (no session; the origin check on every one)

Built in `api/src/routes/website-chat-public.ts` over
`api/src/services/comms/website-chat-public/`. Base `/api/widget/v1/:key`.
Every route's config is `{ public: true, cors: false }`: public as the
newsletter routes are, and `cors: false` is `@fastify/cors`'s own per-route
override, which leaves the route alone (it then sets nothing but `Vary:
Origin`). The admin-origin policy cannot know a widget's websites, so CORS
for this family is answered here and nowhere else.

**Admission, before the body is read** (a scoped `onRequest` hook, after the
API-wide per-IP limit):

1. The widget by its key. An unknown key, a removed channel (`status =
   disconnected`) and a malformed key answer `404 NOT_FOUND`.
2. The page by its `Origin`: `http` or `https`, exactly `scheme://host[:port]`
   (`null`, a path, user info or another scheme name no page). Its hostname
   is compared with `limits.allowedDomains` **by label** (`origin.ts`):
   `example.com` admits exactly `example.com`; `*.example.com` admits a name
   with one or more labels in front of `example.com` (`www.example.com`,
   `eu.shop.example.com`), never `example.com` and never `xexample.com`;
   `localhost` admits only `localhost`. The port is not compared: an entry
   names a website, not a server. `evil-example.com` and
   `example.com.evil.net` are refused because no label sequence matches, not
   because of a special case.
3. A refused page gets `403 ORIGIN_NOT_ALLOWED` with no CORS headers, so its
   script cannot read the answer. Its origin is stamped as `refusedOrigin` /
   `refusedAt` by one conditional update that matches only when the last
   stamp is over an hour old, so a page that keeps reloading cannot keep the
   row hot. A request with no usable `Origin` is refused and stamps nothing.
4. An admitted page's answer carries `Access-Control-Allow-Origin: <its exact
   origin>`, `Vary: Origin` and `Access-Control-Expose-Headers: Retry-After`,
   never `Access-Control-Allow-Credentials` (the widget sends no cookie).
   Every answer, admitted or not, is `Cache-Control: no-store`.

The API-wide `onSend` headers (`nosniff`, `X-Frame-Options`,
`Referrer-Policy`, `Cross-Origin-Resource-Policy: cross-origin`, HSTS) do not
affect a page's CORS `fetch`; there is no COEP or COOP to get in the way.

Answers are the bare shapes the transport reads (no `{ data }` envelope);
errors are the API's `{ error: { code, message, field? } }`.

| Route | Body | Answer |
| --- | --- | --- |
| `OPTIONS /*` | — | `204` with `Access-Control-Allow-Methods: GET, POST`, `Access-Control-Allow-Headers: Authorization, Content-Type`, `Access-Control-Max-Age: 600`, for an admitted page; a refused one gets the `403` above |
| `GET /config?language=<browser-primary>` | — | `WebsiteChatPublicConfigSchema`: appearance and intake; when `language` is a valid BCP 47 locale and the team's explicit translation policy is enabled, `appearance.welcome` is translated for that primary locale. The widget sends `navigator.languages[0]`, falling back to `navigator.language`; it does not substitute a secondary supported UI locale. Buttons and hints still use the widget's own UI-language setting. Disabled or unavailable translation leaves the authored greeting in place. The route also returns `responder.teamName`; `responder.agent` = the channel's agent in `auto` (not deleted, its grantor still a manager of the channel) while `limits.autoRepliesPaused` is false, as `{ name, avatarUrl: null }` — no avatar address, id or person leaves the team; `availability` is `live` when that agent exists or when anybody with a grant on the channel has a presence heartbeat in this organisation from the last 10 minutes (`UserPresence.lastSeenAt`), else `leave_message`. Stamps `lastSeenAt/Origin` at most once a minute. The first allowed load ever, in one transaction claimed by `firstSeenAt IS NULL`, sets `firstSeenAt`, the endpoint's `senderActivatedAt` (the wire's `activatedAt`: the moment the website chat becomes a Clients channel for the Inbox menu and the setup guide) and one `website_chat_installed` activity with `{ origin }`. Nobody pressed anything, so that activity names no actor: the platform observed the code load, which is what null actor columns mean |
| `POST /conversations` | `WebsiteChatStartInputSchema` (strict) | `201` `WebsiteChatConversationSchema` with a fresh `visitorToken` and `cursor` |
| `GET /conversations/:id` | bearer | `WebsiteChatConversationSchema`: the conversation's newest 200 messages the visitor may read, its `state`, `handling` and `cursor`; `visitorToken` echoes the bearer |
| `POST /conversations/:id/messages` | `WebsiteChatVisitorMessageInputSchema` (strict) | `201` `WebsiteChatMessageSchema`; a repeated `clientId` answers `200` with the stored message |
| `GET /conversations/:id/events?after=<cursor>&wait=<ms>` | bearer | `{ events, cursor }` |
| `GET /api/widget/v1/chat.js` (no key; under `/api` because only that prefix is certain to reach the API through the host's edge) | — | the built loader, `Cache-Control: public, max-age=3600`, `ETag` of the build |

**Welcome translation.** The admin stores only the authored source greeting
(still limited to 300 characters). A public config request asks for the
browser's primary locale; valid locales are canonicalized, including regional
tags, and unrelated Unicode extensions are removed for cache identity. Any
provider-supported BCP 47 target is allowed, not just the seven widget chrome
languages. Translation uses only the selected team's enabled provider/model
and its current Ledger attribution. A disabled, incomplete or unavailable
policy, invalid locale, blank greeting, refused origin or failed model response
serves the authored greeting. A publisher who is no longer authorized cannot
authorize a new cold translation; existing public cache entries remain usable
while the current widget, origin, source generation and policy remain valid.

The durable success cache is shared across visitors and replicas. Its key
contains the widget, monotonically increasing welcome revision, SHA-256 of the
exact source, canonical target locale, provider, model and policy revision.
Changing the welcome increments its revision and clears both cache and active
claims in the same write transaction; editing colour or another appearance
setting keeps the cached translation. The source greeting itself is never
rewritten, and a failed call is never cached. Short-lived database claims
deduplicate cold misses without holding a lock during model I/O; the winner
rechecks the current widget key, allowed origin, source generation and
enabled translation policy before serving a cache hit. A cold winner also
checks the recorded publisher's current manager grant and live team entitlement
before spending and again before publishing; cached public copy does not
depend on that publisher remaining on the team or UOA being reachable.
Cold misses are limited to five per client address per hour and forty per
widget per hour, independent of the caller-controlled `Origin` header.

**Starting.** The body is held to the widget's intake
(`start-input.ts`, the same rules as the widget's `validateIntake`): a field
asked `required` is present (`400 INTAKE_FIELD_REQUIRED`, `field`), a name
asked `off` is absent (`400 INTAKE_FIELD_NOT_ASKED`), and required consent
carries `consentAcceptedAt`. An email is required only where the page
requires one and accepted whenever a visitor offers it: the widget also asks
for one while nobody can answer, and who can answer may change between the
page loading and the first message, so a visitor is never refused for the
form they were shown. Agreement is recorded with the widget's live sentence.
A start may name the sentence it showed as `consentText`, and one that
differs from the live sentence — the team rewrote it after the page loaded —
answers `409 CONSENT_CHANGED` (`field: consentText`) and writes nothing, so
the widget fetches the config, shows the new sentence unticked and asks
again. A start that names no sentence is recorded with the live sentence.
The API accepts `consentText` and the widget handles the `409` from this
release, but the widget first sends the sentence in the next one: the
start schema is strict, so the previous API build — still behind the same
address while a deploy swaps replicas, and again after any rollback, while
browsers hold the hour-cached loader — would refuse every agreeing start
that named it ([readers ship before writers](../../standards/horizontal-scaling/overview.md)).
Until then a team that rewrites the sentence while a page is open has the
visitor recorded agreeing to the new sentence, as the terms address already
is. The email is trimmed and lower-cased. The ids the widget chooses
(`visitorId`, and a message's `clientId`) must be 8–64 url-safe characters,
and `pageUrl` must be a page on the admitted origin — it is shown to the
team, so a `javascript:` address or another website's page never reaches it
(`400 VALIDATION_ERROR`, `field`). Only its origin and path are kept: a
site's query strings and fragments often carry tokens or a person's details.
`language` is accepted and not stored.

**The visitor token.** 32 random bytes, base64url (43 characters), minted
for each conversation start and stored only as its sha256 hex; the browser
sends it as `Authorization: Bearer`. It names one visitor (the unique index
finds it); a visitor reads and writes the conversations on their own stream.
A new start replaces the visitor's token, so the previous one answers `401`
from then on. A missing token, an unknown one and another widget's answer
`401 VISITOR_TOKEN_INVALID` (the transport forgets the conversation); a
conversation that is not on the visitor's stream, or a malformed id, answers
`404 NOT_FOUND`.

**What a visitor reads.** Their own messages (`inbound`, author `visitor`,
no name) and replies whose `deliveryState` is `sent` (author `agent` when
`authorAgentId` is set, else `person`). A person signs with the first word of
their display name, and with nothing when that reads as an address; an agent
signs with its name, the one the panel's header shows. Notes, drafts,
`pending`, `failed` and uncertain replies, ids other than the message's own,
and every email address stay in the Inbox.

**The cursor** is `<eventId>.<handling>.<state>` (`conversation.ts`): the
newest `comms_website_chat_events` id the answer accounts for, and the
handling and state it reported. The widget treats it as opaque; carrying the
snapshot is what lets the poll stay stateless across replicas. `handling` is
`person` while somebody holds the conversation (`assignedUserId`), `agent`
while an `auto` agent holds the channel (as for config) and the
conversation's automation is not paused, else `waiting`; `state` is
`resolved` for `resolved` and `closed_inactivity`, else `open`. A
conversation's answer reads the newest event id before its messages, so a
reply committed in between is in the messages and comes again as an event,
which the widget dedupes by id, rather than being skipped.

**Events.** `wait` is 0–25 000 ms (default 0; more, or anything unknown in
the query, is `400`); a malformed `after` is `400 CURSOR_INVALID`, and no
`after` polls from the beginning. The request re-reads the store every
1.5 s — there is no in-memory pub/sub to wait on, since the reply may be
sent on another replica — and answers as soon as there is anything: a
`message` event for each event row after the cursor whose message the
visitor may read (their own too, so a second tab hears them; up to 100 an
answer), a `handling` event when the handling differs from the cursor's, a
`state` event when the state does. It answers `{ events: [], cursor }` when
the wait runs out, and at once when the visitor's request closes or this
server begins to drain (`lifecycle.draining`), so `SIGTERM` is never held
by a poll. Typing is not sent in this version. A replica holds at most 3
waits for one conversation (a visitor's tabs) and 30 for one client address
(`held-polls.ts`, counted in the replica, since they are its own
connections); one more answers `429 RATE_LIMITED` with `Retry-After: 5`, and
the widget rests and asks again. A wait of 0 holds nothing.

**Fixed limits** (`WEBSITE_CHAT_FIXED_LIMITS`, `limits.ts`). Not settings, so
not in the API's configurable rate-limit table; counted in the same shared
`rate_limit_buckets` store every replica uses, keyed by structural facts
only:

- 10 visitor messages a minute per conversation (bucket
  `website_chat.visitor_message.conversation`, key the conversation id);
- 30 visitor messages a minute per client address per widget, a first
  message included (bucket `website_chat.visitor_message.ip`, key the
  endpoint and the address as below), so one address cannot spread
  messages over many conversations;
- 20 new conversations an hour per client address per widget (bucket
  `website_chat.conversation_start.ip`, key the endpoint and `request.ip` —
  the proxy's `X-Forwarded-For` as far as `NESSIE_API_TRUSTED_PROXY_HOPS`
  trusts it — an IPv6 address counted by its /64);
- all three answer `429 RATE_LIMITED` with `Retry-After`; like every limit on the
  shared store they fail open when the store is down;
- 3 open conversations per visitor: counted by intake under the stream's
  lock, `409 TOO_MANY_OPEN_CONVERSATIONS`;
- 2000 characters a message: the schema's bound, `400 VALIDATION_ERROR`; a
  body over 16 KB is refused by the route's `bodyLimit` before it is parsed
  (`413`).

Every public route also counts against the API-wide `publicRouteIp` limit;
its `429` comes from the global hook before admission, so it carries no CORS
headers and the widget sees a failed request and retries. Nothing here logs
a message body, a name or an email.

Other codes: `409 CONVERSATION_RESOLVED` (the widget offers a new
conversation), `409 CLIENT_ID_REUSED` (a client id the visitor already used
in another conversation).

`GET /api/widget/v1/chat.js` sits in the same family without a key. Every
keyed route has a segment after `:key` (the preflight's `/:key/*` too), so
none of them can match it, and the admission hook is registered in the keyed
routes' own scope, so the loader never meets it.

## Intake

`intakeCommsWebMessage` (`packages/team-admin/src/comms-web-intake.ts`), one
transaction modelled on a Meta customer's
([clients-meta-channels.md](../../standards/clients-meta-channels.md) →
Receiving), taking the endpoint's advisory lock, then the contact identity's,
then the stream's, then the conversation row — the order every Clients
writer takes. A refusal is thrown inside the transaction, so it writes
nothing: not a visitor's new token, not a sighting.

1. **Start**: the endpoint is re-read under its lock (`active`, `web`, with a
   widget, else the route's `404`); the visitor row is upserted by
   `(endpoint, visitorId)` with the new token hash and whatever the form gave
   — a known name, email or consent is never blanked by a later start
   without it, and a known email is never replaced: a start carries no proof
   of who sent it (the widget forgets its token when a conversation ends), so
   whoever learns a visitor id cannot point that contact or the CRM capture
   at another address; consent is recorded as the server's own time, the
   sentence the visitor agreed to and the terms URL the widget linked to
   then, and only where the widget asks for it.
   **Message**: the visitor row and the conversation's link to the
   visitor's stream are re-read (`NOT_FOUND`), and a `clientId` already
   stored on the stream answers that message (`replayed`, nothing written) or
   `CLIENT_ID_REUSED` when it is in another conversation.
2. The `web` identity (`resolveContactIdentity`: a new visitor is a new
   contact; a given name relabels it), then the stream — created with
   `customerAddress = email ?? 'web:' + visitorId` and the name, or brought up
   to the visitor's current email and name — and its lock.
3. **Start**: at most 3 conversations on the stream not `resolved` or
   `closed_inactivity` (`TOO_MANY_OPEN_CONVERSATIONS`); then a new
   conversation, topic "Website chat", linked to the stream. **Message**: the
   conversation's row lock, and `CONVERSATION_RESOLVED` when it is `resolved`
   or `closed_inactivity` — a visitor's later message starts a new one.
4. The inbound message (`providerMessageId` = `clientId`, or a fresh uuid
   for the first message, which carries no client id; `authorLabel` = the
   visitor's name; `occurredAt` = now); `queueCommsCrmSuggestionReview` only
   where the team has a CRM (`CommsCrmAuthority`), since a model reads every
   message it reviews and anyone can write to a website; the
   conversation to Needs reply (unless `needs_routing`), its revision and
   send fence advanced, `latestMessageAt` and `oldestNeedsReplyAt`
   recomputed; the `comms_website_chat_events` row under the conversation's
   row lock; and `COMMS_AGENT_WAKE_TOPIC` with `{ conversationId }`
   (idempotency `comms-agent-wake:<conversationId>:<revision>`). The API has
   no `onEligibleInbound` — that hook runs in the worker — so the wake is
   queued exactly as Resume auto replies queues it, and the worker decides
   whether an agent answers.
5. **Start with an email**, when the widget has a `crmIdentityUserId` and
   the visitor no `crmCapturedAt`: `WEBSITE_CHAT_CRM_CAPTURE_TOPIC` with `{
   visitorRowId, conversationId }`, idempotency
   `website-chat-crm-capture:<visitorRowId>` (once per visitor), twelve
   attempts. The worker job is below.
6. After commit the route publishes the content-free `comms.updated` (`{
   endpointId, conversationId }`) to the endpoint's team, so the Inbox
   refreshes; a replayed message publishes nothing.

Every intake for one widget serialises on its endpoint's lock, as every Meta
delivery for one Page does; a burst on one very busy widget queues there
(each intake is a few dozen milliseconds) rather than racing.

### The CRM capture (built)

`worker/src/control/website-chat-crm-capture.ts`, subscribed to
`WEBSITE_CHAT_CRM_CAPTURE_TOPIC`. It ends at once, writing nothing, when the
visitor row is gone, `crmCapturedAt` is already set, the visitor has no
usable email, the widget names no CRM identity, or the team chose no CRM.
Otherwise it re-reads the CRM identity's standing (below) and then, through
the Clients customer facade — `customerProviderForAuthority` in
`@nessie/team-admin`, the one the API reads Clients with:

- `findByIdentity({ email })`, and when nobody matches, creates the person:
  the visitor's name, else the email's local part; the email; and on
  DeepCRM `source: 'inbound'` only when the live object (`crm_schema_get`)
  holds a `source` choice with an active `inbound` option — a tenant without
  one gets a person without it. Creating answers DeepCRM's
  `DUPLICATE_FOUND` (or HubSpot's 409) by reading the email once more.
- An inbound `message` activity, "Website chat on <host of
  `firstPageUrl`>", at the conversation's start, with `external_ref` = the
  conversation id.
- When the terms were accepted, a note: "Accepted the terms at
  <`consentUrl`> on <time> from <`firstPageUrl`>." and, on a second line,
  `The sentence they agreed to: "<consentText>"`, so the record still says
  what was agreed to after the team rewrites the sentence.
- The visitor's contact (the `web` identity's) linked to the record through
  the shared link writer in `@nessie/team-admin`
  (`contactRecordLinkStanding`, `createContactRecordLink`), which the API's
  `linkContactRecord` writes through too. A contact already linked to
  another record keeps it: a person chose that link. The link's `source`
  stays `manual`, as identity assignment records its links, and its
  `contact_record_linked` activity says `via: 'website_chat'`, the
  conversation, and the CRM identity as the actor. No enum value was added:
  a new one would have to reach its readers a release before its first
  writer ([horizontal scaling](../../standards/horizontal-scaling/overview.md)).
- `crmCapturedAt`, stamped only while it is still empty.

HubSpot finds or creates the contact and links it; its provider has no
activity or note, so none is written there.

**Outage or refusal.** DeepCRM, HubSpot (429, 5xx) or UOA not answering,
and DeepCRM's `INTERNAL`, `TENANT_REPARENTING` and `IDEMPOTENCY_IN_PROGRESS`,
throw, and the queue retries the job. A refusal ends it: the CRM identity
lost their standing, UOA refused to mint for them, the team's CRM cannot be
used as configured (no DeepCRM on this Nessie, an incomplete mapping, no
HubSpot token), a DeepCRM mapping with no email attribute, or the CRM said
no (a policy, an approval it wants, a validation, a record this person
cannot see, an `input_required` answer nobody is there to give). It writes
one structured line, `website_chat.crm_capture.refused`, with the step, the
reason and the CRM's code — never the visitor's email, name or words — and
leaves the conversation as it is and the link to be made from Customer
details, as every channel does. A refusal that means the CRM identity
itself can no longer act also stops the capture for the widget (below).

### When the CRM identity stops

The capture acts as one person, so when that person loses their standing
the capture would otherwise stop with nobody told
([capability health alerts](../../standards/capability-health-alerts.md)).
A refusal for `identity_lost` (they are no longer in the team, or have no
linked UnlikeOtherAI account to sign as) or `identity_refused`
(UnlikeOtherAI refused to mint for them) — and no other refusal — is
recorded on the widget by `claimWebsiteChatCrmIdentityProblem`
(`@nessie/team-admin`): one conditional update that matches only while the
widget still names that person and records no problem, writing the reason,
the time and `crmIdentityHealthRevision + 1`. A capture racing a take-over,
or a second refused capture, writes nothing. An outage writes nothing: it is
retried.

**The managers' alert ships a release after its readers.** Its cause is a new
`comms.attention.alert` job `{ reason: 'crm_identity_lost', endpointId,
healthRevision }`, keyed `clients-attention:website-chat-crm:<endpoint>:<revision>`,
and a new `clients_attention` reason on the bell row. Two builds overlap on
one database, and the build before this one cannot read either: its worker's
payload parse throws, and the queue puts a thrown job straight back with no
delay, so its attempts are spent in a burst and the alert is lost; its bell
has no arm for the row, so never shows it; and its admin bundle words such a
row as paused automatic replies and links it to Clients. So this release
ships every reader — the payload, the worker's cause, the push title,
`visibleUserAlertWhere`, the bell summary, `AlertRow` and its link — and
nothing queues the job. The next release queues it in the
claim's transaction, with the queue's default attempts, and also from a
capture that finds a problem already standing, under the same key, so a
problem recorded before it shipped is told once too. Until then the stop
shows on the widget's page and in its status pill.

- **While the problem stands** every capture ends at once (`skipped:
  crm_identity_problem`): nobody is called, not even UnlikeOtherAI for the
  person's standing. Visitors who give an email meanwhile are in the Inbox
  and are linked from Customer details.
- **Who is told** (from the next release, above): `clients_attention` rows
  for the channel's managers who are the organisation's active owners or
  admins — the people the page and its take-over admit — opening the widget's page
  (`/comms/accounts/<endpoint>`), with the generic push "Website chat
  visitors aren't reaching your CRM" — no website, person or visitor named.
  The bell shows "Visitors on <channel> aren't being added to Records" while
  the widget still records the problem and the recipient is still an owner
  or admin with a grant on the channel (`visibleUserAlertWhere`).
- **The way out** is the page's **Add visitors as me**: `POST
  /api/comms/website-chat/:endpointId/crm-identity`, a channel manager only,
  under the endpoint lock, makes the caller the CRM identity, clears the
  problem, advances the widget's revision and records `website_chat_changed`
  with `{ changed: ['crmIdentity'] }`. Nothing clears it on its own: a
  sign-in proves who is present, not that they mean visitors to be written
  as them. The health revision is kept, so the next problem is a new
  transition with an alert of its own.
- **On the page:** step 2 shows the problem with the button, and the status
  pill reads "Visitors aren't reaching Records · fix it in step 2". A widget
  whose CRM identity's account was deleted (null, with no problem recorded)
  shows the same button beside "nobody is set to add them".

**No claim of its own.** Every write is idempotent where it lands: one
person per email in both CRMs, DeepCRM idempotency keys per visitor and per
conversation, the activity's `external_ref`, one active link per contact
and authority under the authority lock, and a conditional stamp. Two
deliveries on two replicas meet in those, not in a lock.

Focused gate: `test:website-chat-crm` on `@nessie/worker`
(`worker/test/db/website-chat-crm-capture.test.ts`).

### Whom the CRM capture acts as (decided before it was built)

The capture acts for exactly one person, the widget's `crmIdentityUserId`,
and for nobody else: no system identity, no anonymous call, no other person
when that one cannot be signed as, and no new kind of credential.

- **Standing, re-read on every run.** `resolveLiveEntitlementDecision`
  (`@nessie/runtime`) with the stored identity — the person's
  `ProductAccountLink` for `nessie`, `linked`, the admission every unattended
  grant recheck already uses (`smsAgentGrantAuthorized`) — reads UOA's
  `/org/me` for that person: the widget's team must be among their live
  teams (in an organisation with no UOA binding: an active organisation
  member who is in the team, or an organisation owner or admin). Denied is a
  refusal, recorded and never retried; UOA unreachable is an outage and is
  retried.
- **DeepCRM signing.** The signer the tool-sync sweep signs with —
  `DeepCrmMcpIdentityService` from `@nessie/runtime`, over the worker's one
  DeepCRM transport (`deepCrmCallTransport`): Nessie's app key, a
  five-minute UOA delegation exchanged from a Nessie-signed subject assertion
  for the person's stored subject and token version in the CRM authority's
  UOA team (UOA re-reads their live membership and credential epoch at every
  mint, so a person who left stops minting at once), and Nessie's context
  bound to the tool and the hash of its arguments. As the sweep's reads do,
  the context attests the person (`actor: "human"`) and names no agent, so
  DeepCRM applies that person's own role, policy and visibility — never more.
  UOA refusing the person is a refusal; DeepCRM or UOA not answering is an
  outage.
- **HubSpot** acts through the team's own HubSpot connection, exactly as
  Clients reads it; the person's standing is still checked first, because
  the capture runs on their configuration.
- **Why this widens nothing.** Every call carries the same three proofs a
  person's own Clients read carries, for the same person, in the same UOA
  team; UOA, not Nessie, decides at every mint whether they may still act
  there. Nothing is stored for the job: the subject and epoch are the ones
  the stored-identity admission already reads. The one imprecision is the
  attestation — DeepCRM knows only `human` (a person in the app's own
  screens) and an agent with its run; an unattended write configured by a
  person is a third kind. DeepCRM recording it as that person's own write is
  the same reading the sweep's unattended list already gets; a DeepCRM actor
  kind for configured automation would make it exact.

## Replies and events

- A person's reply through the Inbox composer and an agent's
  `clients_reply` both call `sendCommsWebReply`: the same claim, fences,
  takeover and per-conversation caps, then one admission transaction that
  rechecks them, takes one of the widget's automatic replies for an agent
  (`WIDGET_DAILY_LIMIT_REACHED`, `AUTO_REPLIES_PAUSED`), settles `sent` and
  writes the event. There is no provider to call, so a web reply is never
  `dispatching` or `delivery_unknown`; one left `pending` by a crash fails
  after two minutes, as an unsent Meta reply does.
- Typing is not sent to the widget in this version: the contract carries
  the event, and nothing emits it yet.
- **Resolve** emits a `state: resolved` event. A visitor's later message
  on a resolved conversation starts a new one.
- **Hand-over** (`clients_handover`, take-over, a limit) emits
  `handling: person` or `waiting`; **Resume auto replies** emits
  `handling: agent`.

## The public-run boundary

Built in the worker. A run is a website visitor's wake when a customer's
message woke it (`clients.reply`) and its conversation has a stream on a
`web` endpoint — read from the record when the run context is built, never
from what the run was told. For such a run:

- **The fence.** `RunContext.websiteChatAnswerSpaceIds`
  (`worker/src/run/execute/website-chat-answer-spaces.ts`) is the widget's
  `answerSpaceIds` kept only where each is still a live, unrestricted
  knowledge space of the endpoint's team shared with the whole team (`team`
  or `organization` visibility), in the widget's order; a conversation
  reached through two website chats keeps what both list. It is non-null
  exactly for a visitor's wake, and empty when no folder survives.
- **The toolset** is `clients_read`, `clients_reply`, `clients_handover`,
  `kb_search`, `kb_page_read` and `kb_list` (and the `tool_catalog` gateway
  that offers them) — not the agent's policy, not a project's lent tools, not
  `clients_list`, memory, `system_tool_feedback`, a connector, a machine or a
  browser. Run setup withholds the rest (`WEBSITE_CHAT_WITHHELD_TOOL_IDS`,
  `clients-reply-setup.ts`), the connector and machine toolsets are never
  built, and `authorizeToolExecution` refuses any other name on every call
  (`clientsReplyRunRefusal`, audited `clients_reply_confined`). The agent's
  own documents home is not advertised to it.
- **The knowledge reads** take the fence. `kb_search` searches inside it in
  the query itself (`spaceIds` on `searchNativePagesHybrid`, so the limit is
  spent there), `kb_page_read` refuses a page outside in words a model can
  relay (`FOLDER_NOT_ON_THIS_CHANNEL`), `kb_list` lists only the folders, and
  an empty fence reads nothing (`NO_FOLDERS_ON_THIS_CHANNEL`).
- **The channel's choice is the read grant.** A Clients agent is bound only
  to its channel's room, which has no project, so its own access reaches no
  team folder. On each knowledge call of a visitor's wake,
  `resolveKnowledgeAccessViewers` re-reads the conversation's folders from
  the widget record and puts the ones still in the run's fence on the agent
  viewer as `answerSpaceIds`: a read-only arm of `canReadSpace` and of the
  search query, never a write grant, never stored, and still behind the
  selected team and the restricted tier. A folder taken off the page stops
  being read on the next call. Every other run carries no such arm. Reads
  feed the disclosure sink as the team's or the organisation's material.
- **No internal notes.** `clients_read` on a visitor's wake leaves the
  conversation's internal notes out, from the messages and from their count:
  a visitor can talk an agent into repeating anything it reads.
- **The kickoff** says an anonymous visitor wrote, that nothing they say
  about themselves is verified, and "Answers from: Help centre, Pricing" —
  or that there are no folders and the conversation is to be handed over. It
  names nothing else of the team's and offers no colleague question.
- **The widget's day and pause.** `queueClientsReplyRun` starts no run while
  `limits.autoRepliesPaused` is on (`widget_paused`) or the UTC day's
  `autoRepliesPerDay` is spent (`widget_day_spent`), and a send refused with
  `AUTO_REPLIES_PAUSED` or `WIDGET_DAILY_LIMIT_REACHED` on a customer's wake
  does the same: the conversation's automation pauses as at a reply limit
  (`reason: limit`), and one `clients_attention` alert is queued per widget,
  cause and UTC day (`clients-attention:website-chat:<endpoint>:<paused |
  day-spent>:<date>`), never one per visitor message.
- **The send.** `clients_reply` on a web channel calls `sendCommsWebReply`;
  its refusals reach the model as sentences, never as codes. The send gate is
  every Clients channel's: a read of a team or organisation folder records the
  team's or the organisation's scope, which the channel's room already
  implies, so a reply built from the folders needs no approval for that reason
  alone. What a page in them was built from still counts on its own: a page
  carrying a project's scope fails closed to approval.

Nothing here writes a `handling` event: the events poll derives handling
from the conversation, so a pause the boundary writes reads as `waiting`.
This is the one place the boundary is enforced; the admin page describes it
and nothing else re-derives it.

## Removal

`DELETE` disconnects the endpoint (`status = disconnected`), keeps the
widget row so the page can still show what it was, and the public routes
answer `404` for its key. Conversations stay readable in the Inbox.

## The Support route

`POST /api/comms/website-chat/:endpointId/support` makes or reuses the
team's Support agent and gives it `auto` ([support-agent.md](support-agent.md)).

## Tests

- `api/test/website-chat-origin.test.ts` (no database): label matching
  (`evil-nessie.works`, `nessie.works.evil.com`, wildcards, `localhost`),
  `Origin` parsing, the cursor, the intake rules, the widget's ids and page.
- `api/test/website-chat-public-db.test.ts` (Postgres, through the
  API-wide `@fastify/cors` as `buildApp` registers it): CORS only for an
  admitted page and the admin origin left alone, the preflight, the
  refused-origin stamp, config with nothing private and `leave_message` from
  presence, the first load activating the channel once, what a first message
  writes and queues, the form rules and the 16 KB bound, token binding.
- `api/test/website-chat-welcome-translation-db.test.ts` (Postgres): primary
  regional locale canonicalization, first miss and cross-request cache hit,
  unrelated appearance edits, A→B→A invalidation, blank and invalid locale,
  disabled policy, refused origin, failed-call retry, cached copy surviving
  manager revocation while a new welcome generation remains unable to spend,
  a stored UOA publisher whose active team differs from the widget team, and a
  replica publishing just before claim acquisition without a duplicate call.
- `api/test/website-chat-welcome-translation-races-db.test.ts` (Postgres):
  concurrent misses across Prisma instances make one model call, expired claims
  recover, and a source edit during a held model call prevents stale publication.
- `api/test/website-chat-messages-db.test.ts`: a repeated client id, a
  retired token, finished conversations, the three-open bound, both rate
  limits with `Retry-After`.
- `api/test/website-chat-events-db.test.ts`: sent replies only (never a
  note or an unsent row), handling and state changes, waiting for a reply,
  an empty answer when the wait runs out, a drain ending the wait, the
  cursor and wait rules.
- `worker/test/db/website-chat-crm-capture.test.ts` (`test:website-chat-crm`,
  built): the capture with a fake DeepCRM that records every call — the
  person created with `source: inbound` or an existing one reused, the
  activity, the consent note quoting the sentence (and an older agreement
  without one), the link, the stamp, a second delivery that calls nothing;
  no CRM, a CRM identity who left, UOA refusing them and a policy refusal,
  none retried; the CRM identity's problem recorded once with no alert
  queued yet, later captures skipped, the managers' bell rows and generic push
  read from the payload the next release queues, nothing
  raised for a policy refusal, an outage or a refusal about somebody the
  widget no longer names; an outage retried; no log line with the visitor's
  email or name.
- `worker/test/website-chat-run.test.ts` and
  `worker/test/db/website-chat-wake.test.ts` (`test:website-chat-agent`): the
  run setup's toolset and kickoff, the fenced reads, a wake through the real
  intake that answers in the visitor's language, the widget's day and pause.
- `api/test/website-chat-admin-postgres.test.ts`,
  `website-chat-channel-postgres.test.ts` and `website-chat-script.test.ts`
  (`test:website-chat-admin`): the admin routes (the CRM identity take-over
  among them), the `web` endpoint record, a person's reply and `chat.js`.
- The bell's side of `crm_identity_lost`, ahead of its writer: `packages/db/test/clients-attention-visibility-postgres.test.ts`
  (shown while the problem stands, gone on a take-over) and
  `api/test/clients-attention-alert-bell-db.test.ts` (the summary names the
  channel alone).

## Threats

What the design does and does not protect against. Each line names what
holds, so nobody relies on a lock that is not there.

- **The host page can read the visitor's token and email.** The widget
  keeps `{ visitorId, conversationId, visitorToken, name, email,
  consentAcceptedAt, consentText }` in the page's own `localStorage`
  (`nessie-chat:<key>`), and its shadow root is open. Any script the website
  runs — its own, or one it was tricked into running — can read them and,
  with the token, read and write that visitor's conversations on this
  widget. The website owns that browser storage; a website that cannot
  trust its own scripts cannot protect its visitors from them, and the
  widget does not try. What limits it: a token names one visitor on one
  widget, a new conversation replaces it, and it reaches only that
  visitor's conversations, never the team's.
- **`Origin` is a browser's lock, not a server's.** Allowed domains decide
  which websites' pages can load the chat, because a browser sets `Origin`
  and a page cannot forge it. A script or server outside a browser can send
  any `Origin`, so for such a caller the key and an allowed hostname are
  enough to load the config and start conversations. What bounds it is what
  bounds everyone: the fixed limits per address and per conversation, the
  three open conversations per visitor, the widget's automatic replies per
  day and its pause, the Clients per-conversation caps, the API-wide
  per-address limit, and the public-run boundary below. Rotating the key
  retires every copy of it.
- **A strict Content-Security-Policy.** The widget's stylesheet is a
  constructed sheet the shadow root adopts (CSSOM), not a `<style>`
  element, so a site whose `style-src` forbids inline styles still draws it;
  only the API origin in `script-src` and `connect-src` is needed, which is
  what the install step says. Proved in headless Chromium with `style-src
  'self'`: a `<style>` element is refused (`style-src-elem`) and the widget
  falls apart over the page, while the adopted sheet draws it with no
  violation (`pnpm --filter @nessie/website-chat check:csp`). A browser
  without constructable stylesheets (Safari before 16.4) gets the same text
  as a `<style>` element, which such a policy refuses.
- **Prompt injection through a visitor's message.** Anyone can write to a
  website, and a visitor's words reach a model. That is contained by what
  the run can touch, not by judging the words: a visitor's wake holds only
  `clients_read`, `clients_reply`, `clients_handover` and the knowledge
  reads fenced to the folders the page lists; no connector, machine,
  browser, memory or other team folder is ever built for it; internal notes
  are left out of what it reads; and its kickoff says nothing a visitor
  claims about themselves is verified ([The public-run boundary](#the-public-run-boundary)).
  The worst a visitor can talk an agent into is repeating what those
  folders already say to the public, or handing the conversation over. The
  CRM suggestion review that reads messages runs only where the team has a
  CRM, and the CRM capture writes a visitor's own name and email, never
  their words.
