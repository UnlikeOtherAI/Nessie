# The server side — channel, public API, intake, boundaries

Status: specification, 16 October 2026; the data, the shared contract and
the send (`packages/team-admin/src/comms-web-reply.ts`) are built, and the
routes, intake, the agent boundary and the CRM capture are being built to
this chapter. Shapes are in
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
  as — the creator; null stops the capture), `firstSeenAt`, `lastSeenAt`,
  `lastSeenOrigin`, `refusedOrigin`, `refusedAt`, `autoRepliesDay` +
  `autoRepliesCount` (the UTC-day budget, counted by `sendCommsWebReply`
  under the endpoint lock), `revision`.
- `CommsWebsiteChatEvent` (`comms_website_chat_events`) — `bigserial` id,
  conversation, message, kind `message`. Every writer inserts while holding
  the conversation's row lock until commit, so within a conversation id
  order is commit order: `after=<id>` never skips a row. A visitor's own
  message and every sent reply write one.
- `CommsWebsiteChatVisitor` — one per `(widget, visitorId)`:
  `visitorId`, `tokenHash`, `name`, `email`, `consentAcceptedAt`,
  `consentUrl`, `firstPageUrl`, `userAgent`, `createdAt`. A visitor's
  stream is `CommsStream` with `externalStreamId = visitorId`,
  `customerAddress = email ?? 'web:' + visitorId`, `customerDisplayName =
  name`; its identity is a `CommsContactIdentity` with provider `web`,
  `senderKey = visitorId`, and when an email was given a second `email`
  identity on the same contact, so the Inbox groups them.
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
| `GET /api/comms/website-chat/:endpointId/folder-candidates` | — | `{ spaces: { spaceId, name, visibility }[] }` — the team's knowledge spaces the manager may read, for **Answers from these folders** |

Every write takes the endpoint's advisory lock, validates with the
schemas, advances `revision`, records a `CommsActivity`
(`website_chat_changed`, with the keys that changed, never the values),
and — for `answerSources`, `limits` or a key rotation — advances the send
fence of the endpoint's conversations so a run that read the old
boundaries cannot send under them.

## Public routes (no session; the origin check on every one)

Base `/api/widget/v1/:key`. The route config is `public: true` as the
newsletter unsubscribe routes are. Every request must carry an `Origin`
(browsers always do on cross-origin `fetch`); its hostname is compared by
label with `limits.allowedDomains` (`*.a.b` matches `x.a.b`, never `a.b`
and never `xa.b`). A mismatch is `403 ORIGIN_NOT_ALLOWED`, stamps
`refusedOrigin/At` once per hour, and sets no CORS headers. A match sets
`Access-Control-Allow-Origin` to exactly that origin and `Vary: Origin`.
CORS for these routes is decided here, not by the admin-origin policy.

| Route | Body | Answer |
| --- | --- | --- |
| `GET /config` | — | `WebsiteChatPublicConfigSchema`; stamps `lastSeenAt/Origin` at most once a minute, and on the first allowed load sets the endpoint's `activatedAt` (the moment the website chat becomes a Clients channel: the Inbox menu and the setup guide read it); `availability` is `leave_message` when the channel has no responder agent in `auto` and no person with a responder grant has been online in the last 10 minutes |
| `POST /conversations` | `WebsiteChatStartInputSchema` | `WebsiteChatConversationSchema` with a fresh `visitorToken` (random 32 bytes, stored hashed, bound to `visitorId` and the conversation) and `cursor`, the events position after the messages it carries; the first message is stored and intake runs |
| `GET /conversations/:id` | bearer token | the conversation (last 200 messages) and its `cursor`, or `404` when the token does not match; `403 ORIGIN_NOT_ALLOWED` keeps the browser's memory of the conversation |
| `POST /conversations/:id/messages` | `WebsiteChatVisitorMessageInputSchema` | `WebsiteChatMessageSchema`; `clientId` is unique per conversation and a repeat answers the stored message |
| `GET /conversations/:id/events?after=<cursor>&wait=<ms≤25000>` | bearer token | `{ events, cursor }`; holds up to `wait` for the first event; typing events come from the reader's existing typing route (`services/comms/typing.ts`) and the agent's run start |
| `GET /api/widget/v1/chat.js` (no key; under `/api` because only that prefix is certain to reach the API through the host's edge) | — | the built loader, `Cache-Control: public, max-age=3600`, `ETag` of the build |

Fixed limits (`WEBSITE_CHAT_FIXED_LIMITS`), answered with `429` and a
`Retry-After`: 10 messages a minute per conversation, 20 new
conversations an hour per client address (the proxy's `X-Forwarded-For`,
as the rate limiter already reads it), 3 open conversations per
visitor. A message over 2000 characters is `400`. Nothing here ever logs
a message body.

## Intake

Inside one transaction under the endpoint's lock, as a Meta message
([clients-meta-channels.md](../../standards/clients-meta-channels.md) → Receiving):

1. Find or create the visitor row, the stream, the contact identity
   (`web`), the email identity when an email is given, the conversation.
2. Store the message (`direction = inbound`, `provider message id =
   clientId`), reopen the conversation to Needs reply, advance revision
   and fence, run `onEligibleInbound` — which queues the agent wake
   exactly as it does for every channel.
3. When an email was given and the widget has a CRM identity, the same
   transaction queues `WEBSITE_CHAT_CRM_CAPTURE_TOPIC` with
   `{ visitorRowId, conversationId }`. The CRM capture is below.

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
  <`consentUrl`> on <time> from <`firstPageUrl`>."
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
details, as every channel does.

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
  `answerSpaceIds` kept only where each is still a live knowledge space of
  the endpoint's team, in the widget's order; a conversation reached through
  two website chats keeps what both list. It is non-null exactly for a
  visitor's wake, and empty when no folder survives.
- **The toolset** is `clients_read`, `clients_reply`, `clients_handover`,
  `kb_search`, `kb_page_read` and `kb_list` (and the `tool_catalog` gateway
  that offers them) — not the agent's policy, not a project's lent tools, not
  `clients_list`, memory, `system_tool_feedback`, a connector, a machine or a
  browser. Run setup withholds the rest (`WEBSITE_CHAT_WITHHELD_TOOL_IDS`,
  `clients-reply-setup.ts`), the connector and machine toolsets are never
  built, and `authorizeToolExecution` refuses any other name on every call
  (`clientsReplyRunRefusal`, audited `clients_reply_confined`). The agent's
  own documents home is not advertised to it.
- **The knowledge reads** take the fence and only ever take away: each read
  inside it still passes every access gate and feeds the disclosure sink.
  `kb_search` searches inside the fence in the query itself (`spaceIds` on
  `searchNativePagesHybrid`, so the limit is spent there), `kb_page_read`
  refuses a page outside in words a model can relay
  (`FOLDER_NOT_ON_THIS_CHANNEL`), `kb_list` lists only the folders, and an
  empty fence reads nothing (`NO_FOLDERS_ON_THIS_CHANNEL`). The fence grants
  nothing: an agent that cannot read a listed folder by its own access reads
  nothing from it.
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
  its refusals reach the model as sentences, never as codes. The send gate
  counts the widget's folders as material the channel already publishes, so a
  reply built from them needs no approval for that reason alone; what a page
  in them was built from still counts on its own.

`handling` events for the widget are not emitted here; they belong to the
outbound events. This is the one place the boundary is enforced; the admin
page describes it and nothing else re-derives it.

## Removal

`DELETE` disconnects the endpoint (`status = disconnected`), keeps the
widget row so the page can still show what it was, and the public routes
answer `404` for its key. Conversations stay readable in the Inbox.

## The Support route

`POST /api/comms/website-chat/:endpointId/support` makes or reuses the
team's Support agent and gives it `auto` ([support-agent.md](support-agent.md)).

## Tests to write

- `api/test/website-chat-public.test.ts`: origin matching by label (the
  `evil-nessie.works` case, `*.` cases), the fixed limits, the token
  binding, a repeated `clientId`, `leave_message` from presence.
- `api/test/website-chat-intake.test.ts` (Postgres): visitor, stream,
  identities, conversation, the wake and the CRM capture queued in the
  transaction.
- `worker/test/db/website-chat-crm-capture.test.ts` (`test:website-chat-crm`,
  built): the capture with a fake DeepCRM that records every call — the
  person created with `source: inbound` or an existing one reused, the
  activity, the consent note, the link, the stamp, a second delivery that
  calls nothing; no CRM, a CRM identity who left, UOA refusing them and a
  policy refusal, none retried; an outage retried; no log line with the
  visitor's email or name.
- `worker/test/db/website-chat-wake.test.ts`: the boundary (see
  [support-agent.md](support-agent.md)).
- Upgrade path: the `web` enum value and the two tables.
