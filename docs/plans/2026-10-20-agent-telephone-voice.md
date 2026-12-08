# Agent voice and Twilio telephone calls

Status: OpenAI telephone runtime, guest scheduling, transfer and private agent
speech history implemented; no live-call verification. Gemini and Inception
telephone transports remain unavailable until Ledger provides bounded paid
contracts for their audio paths.
Audit date: 20 October 2026. Repository base: `4eec58f582c71ffee866029eec1af1d459bc459d`.

21 October update: Agent Settings now has a separate telephone model and voice
selector backed by authenticated Ledger discovery. The selection is stored in
`agent_telephone_voice`; a new agent uses OpenAI `gpt-realtime-2.1` with the
`marin` voice until a different admitted choice is saved. Discovery exposes
Gemini and Inception as unavailable, and the UI cannot select them. The paid
runtime below independently enforces entitlement before starting media.
Organisation admins may choose the system Personal Assistant's telephone
model and voice. Its shared agent configuration applies to that assistant
throughout the organisation; ordinary agent edit controls remain read-only.
The selected-team number detail is the Calls doorway. Its list shows the
number's current and past call states, and managers can enter a domestic
destination once a call responder is selected. A call request uses one
idempotency key; after an uncertain response, the UI tells the manager to
check the list before trying again. An active call has hang-up and domestic
transfer controls. Participants can read saved agent speech where entitled;
it does not claim caller transcription or verified audio playback.

## Foundation checkpoint (20–21 October, before protocol 2 wiring)

The disconnected-runtime statements in this checkpoint describe the original
foundation. The current implementation and remaining gaps are recorded under
[Protocol 2 telephone runtime](#protocol-2-telephone-runtime-implementation-not-live-acceptance).

Implemented foundations on the integration branch: independent Twilio voice
capability parsing in number inventory, a claim-before-effect voice tool receipt,
bounded Media Streams wire/audio converters, browser voice admission for an
authorized agent conversation, and a distinct per-allocation voice agent
assignment on the selected team's number detail. The existing Personal
Assistant native call retains its route. These are not a callable telephone feature until the
admission, provider, call-control and UI paths below are connected and verified.
The branch also has separate `PhoneCall` and sequenced `PhoneCallEvent` storage
and a signed Twilio status receipt at `/api/voice/telephone/status?callId=…`.
Inbound admission records a call with no agent until a verified teammate's
configured responder is selected; `agentId` is nullable only for that interval.
No call intent or Twilio VoiceUrl points to this receipt yet. It cannot admit
or charge for a call on its own.
The Twilio Calls adapter now supports regional create/read/end/redirect
operations with fixed callbacks, bounded duration and recording off. No
application route invokes its paid create operation yet.
The regional phone-number adapter checks for an existing voice webhook, application
or trunk before assigning Nessie's voice handler. For calls-only IE1 numbers it
also checks the active US1 handler, sets `voiceRegion` to `ie1` through the
Twilio Routes v3 API, and reads the assigned region back. These operations
preserve the number's SMS webhook.
Profile now relays personal telephone state to UOA through the existing
customer-lifecycle actor credential. A person can save an unverified pending
number without an SMS sender, while an existing verified number remains active.
When an authorized same-country sender is ready, a dedicated prepaid SMS
dispatch sends the UOA-issued six-digit code without creating a Clients message
or persisting its text. The profile displays the verified badge, private/team
visibility switch and code entry. These changes have not been exercised against
the deployed UOA contract or a live Twilio sender; they do not yet admit calls.
Nessie's telephone service client signs UOA lookup and call admission requests
with a call-scoped assertion containing a number digest and no user principal.
It strictly parses routing and admission responses. The signed inbound webhook
pins an owned number and current team allocation before UOA lookup. Pending
and ambiguous member claims hear verification guidance and hang up. Verified
matches use UOA's call-bound `registered_caller_id` admission without sending
another SMS code. Nessie stores its short-lived subject, team and expiry on
the call, distinctly from a signed-in session or fresh telephone SMS proof.
After that admission, a team number uses its chosen team specialist. A
personal number uses its chosen specialist or resolves the owner's PA home in
the selected team. The caller's scope is frozen separately as team member,
personal owner, or personal guest. Unknown and unverified callers receive a
fixed verification explanation and no agent is assigned. Target selection
does not start a paid model or create a Clients conversation.
The older signed call-proof callback remains available for a later step-up,
but the normal incoming route does not invoke it. Admitted calls currently
hear unavailable because the paid telephone model runtime is unfinished.
No live VoiceUrl was changed.
The selected-team People roster relays UOA's optional verified, opted-in
`identity.telephoneNumber` to colleagues and labels it verified. The
organisation-wide roster does not include this field. UOA decides disclosure
on each roster read; Nessie keeps no colleague telephone profile copy.
Nessie now pins the Voice billing protocol to UOA commit
`c905303c89e49754bdd203aae7f9cd98bb0cd405` (Voice contract 2.0.0).
Its Voice runtime client
uses the dedicated machine key for grant reads, quotes and reservation
lifecycle operations; a human grant write uses the separate customer-lifecycle
actor path. Active grant reads now carry a fresh billing-only UOA subject,
token version, organisation and team. Nessie refuses a missing, expired or
revoked billing origin; it does not treat that tuple as caller or tool authority.
The strict quote parser requires a nullable fixed Media Streams tariff. A
request for streaming refuses a missing tariff; stream events must return the
same dispatch and Twilio CallSid. The customer rate is frozen at reservation
and disclosed separately from Twilio connectivity and model token charges.
Neither client is connected to a live call coordinator yet. UOA's
companion [fixed-rate branch](https://github.com/UnlikeOtherAI/UnlikeOtherAuthenticator/pull/119)
keeps live Voice closed until Nessie durably reports signed stream start/stop,
the fixed tariff and provider cutoff are configured and verified, and a real
call is reconciled against Twilio's invoice. It never infers a per-call stream
charge from the Call resource. Ledger's branch now has one bounded, prepaid, server-owned OpenAI
PCMU turn with provider usage receipts. Its model and audio/text/cache price
dimensions must be enabled in Ledger's verified catalogue before egress.
Nessie has not connected a telephone call to that turn. Gemini and Inception
telephone transports are unavailable.
The focused server gates are `test:telephone` on API and
`test:voice-provider` on team-admin, normally run through Turbo with
`DATABASE_URL` exported. On 21 October, 42 telephone API tests passed directly
on Maxis, including the updated UOA billing-origin response. The Turbo run
stopped before tests because that checkout lacks the private `@deep/agent`
worker dependency. The database intent gate still needs an exclusive migrated
`DATABASE_URL` and that dependency. The personal
profile's mock browser journey is
`pnpm --filter @nessie/admin test:e2e:telephone-profile` against
`pnpm --filter @nessie/admin dev:sms-review`; it passed at 390 and 1280 px on
Maxis, including same-country sender gating, code entry, the verified badge,
the removal action after verification, and colleague visibility after reload.
The selected-team number ownership, voice-agent assignment and independent SMS
destination passed the focused `--voice-destination-only` browser journey at
390 and 1280 px on Maxis after rebuilding the local schema bundle. The number's
call selector now puts Texts only first, followed by Personal Assistant and
eligible agents. It enables domestic calling when a call destination is chosen
and turns calling off when Texts only is chosen. The separate Allow calls
checkbox has been removed from both number screens; the concise charge note
appears beside the call selector.
The mock number setup journey passed before this selector change and needs a
repeat. The People view and live UOA profile relay require
separate verification. The UOA companion contract merged in
[UnlikeOtherAuthenticator PR #118](https://github.com/UnlikeOtherAI/UnlikeOtherAuthenticator/pull/118)
after its PostgreSQL integration suite and dependency audit passed. Its
[production deployment](https://github.com/UnlikeOtherAI/UnlikeOtherAuthenticator/actions/runs/39546504949)
promoted revision `1e34b55ee2861defc3379ea9e6ea263ebe6a5e88` and passed the
deployment health check. The live Nessie relay and provider operation have not
been verified.
An internal outbound intent claim now requires a reservation reference,
verified model snapshot, live team voice binding and matching provider account;
its idempotency key and reservation are unique before any Twilio effect. No
UOA or Ledger admission service is connected to that claim yet.
A durable outbound dispatch claim now allows one Calls.create attempt and
records accepted or uncertain results. Signed progress can settle an uncertain
dispatch by attaching its CallSid; a crash or lost response without CallSid
requires read-only provider reconciliation before any further action. No
application route invokes dispatch yet.
The signed outbound answer webhook now pins the provider CallSid to the paid
intent and validates the stored From/To. It currently returns unavailable
TwiML for every call, so no AI session or paid user-facing route is active.
The media lease helper creates a short-lived, deterministic nonce for signed
answer retries and claims one Twilio stream under a database lock. It refuses
unpaid calls, missing agent/model snapshots and expired caller admissions.
The fixed public media WebSocket endpoint validates Twilio's upgrade signature;
its bounded, serial frame handler claims the lease before opening a model.
The OpenAI Realtime backend is connected in the Protocol 2 implementation below;
production still refuses paid calls until its UOA Voice admission gate is configured.
In **Admin → Phone numbers → Add number**, the applicant chooses the destination
country and the legal business applying for the number. The wizard prefers
numbers that support both calls and texts and offers calls only or texts only
when available. For that use it lists the mobile, local, national and toll-free
types currently offered. The applicant checks the business address and document
requirements for the country and type. Any required approval applies to that
business, country and type. The monthly rental quote is for the selected type.
Availability can change before confirmation, and a business applying outside
its home country must meet the destination's requirements.

Calls start switched off even for a voice-capable number. Existing API callers
that omit the voice option also keep calls switched off. Choosing a call
responder and obtaining its scoped voice billing grant are separate from rental.
The number's call selector changes the stored voice
permission independently of SMS. Its off option reads **Texts only** on an
SMS-capable number and **Calls off** on a calls-only number. Selecting it
clears the specialist binding and blocks both call directions. Personal Assistant enables calls without a
specialist; a named agent enables calls and binds that specialist on the current
allocation. A billing reservation and an
explicit call request remain required before any outbound dial.
The setup and enable actions now confirm Twilio's low-risk permission for that
number's country, updating only that country when needed and reading it back.
Twilio's BulkCountryUpdates endpoint requires string values for all three risk
flags; the update enables low-risk calls and explicitly leaves both high-risk
classes off.
Outbound dispatch reads it again before dialing.
Legacy numbers start with voice permission off. This permission is a stored
customer choice, not proof that Twilio voice routing, account dialing permission,
AI admission or telephone billing is ready. Outbound intent and dispatch both
resolve the destination country through Twilio Basic Lookup and allow only the
provisioned number's country; a lookup failure refuses the call. Other countries
enabled on the shared Twilio account never override this per-number rule.

## Outcome and boundary

Give every Nessie agent a configurable voice mode, callable from its existing
conversation, and let each owned phone number assign SMS and voice independently.
Inbound and outbound telephone calls use that agent's instructions, conversation
services and authorized tools. A selected-team Calls view provides active-call
status, post-call transcript/history and a human transfer action. Model and voice choices
come from supported Ledger capabilities, including Gemini, OpenAI and Inception
where the actual provider and Ledger contracts support the requested mode.

The same agent does not imply the same caller authority. An external telephone
caller cannot inherit the signed-in member's private messages, memories, tools
or UOA identity. Reuse execution and disclosure services with the correct
principal and audience; never seed an incoming customer call from a private PA
thread. No phone-number purchase, live call or provider mutation was performed
for this plan. A 20 October 2026 read-only Twilio `IncomingPhoneNumbers` query
from the deployed API account confirmed that the existing UK number ending 4949
has `capabilities.voice=true` and `capabilities.sms=true`; its `voice_url` is
unset in both US1 and IE1 reads. On 21 October 2026 the installed account's
GB low-risk dialing permission was enabled through Twilio's global Voice API,
then read back as true; both high-risk classes remained disabled. These reads do
not prove Ledger entitlement, UOA telephone billing, or a functioning call.

The browser voice path now resolves the caller's display name through the
current UOA organisation directory (or the local profile for installs without
an identity provider), instead of reading Nessie's durable `User.displayName`
mirror. The wider UOA identity migration is still required: remove the
duplicate SSO profile fields from durable local storage and retain only stable
subjects and Nessie-specific references. Do not create a telephone-caller
`User` row or copy caller name, email or avatar into SSO profile fields.
External caller identity remains Clients contact data.
Telephone routing now uses UOA's call admission for live owner membership;
its local `User` lookup is only a stable PA-home reference. The wider migration
must replace local SSO profile and membership authority across existing paths
with UOA API reads and remove the duplicate columns and rows, without adding
another compatibility mirror.

### Personal telephone numbers and caller authority

Profile lets a signed-in member add or remove an E.164 telephone number and
choose whether colleagues in the selected team can see it. Visibility defaults
to private. A verified number carries a badge in the owner's profile and, only
when visibility is enabled, in that team's colleague view. **Verify my number**
appears only when the team owns at least one active SMS-capable Twilio number
in the personal number's country. It sends a fresh six-digit code from an owned
number and accepts that code in Nessie. Creation, paid SMS admission, delivery,
expiry, attempts and replay protection are server-owned. An ambiguous send or
unconfirmed code never marks the number verified.

UOA owns the personal number and verification state as profile and identity
data. Nessie must not add `User.phoneNumber`, a local verification flag, or a
parallel profile. The UOA companion API now has self-managed enrollment,
visibility and an audited team-scoped lookup that rechecks current membership
and revocation. Nessie may retain only stable UOA subjects and product-specific
call/routing references. The `User.displayName` migration above is required
before telephone calls share the browser voice context.

The UOA companion contract uses actor-bound `read`, `set`, `start`, `verify`,
`visibility` and `remove` actions under `/apps/v1/nessie/phone-profile/`.
`set` stores a pending number without sending. `start` issues a five-minute
challenge and returns the six digits only to Nessie's backend for a prepaid
Twilio SMS dispatch. A failed or ambiguous send leaves the number unverified.
The verified number and colleague visibility survive a pending replacement;
successful replacement resets visibility to private. Nessie never copies this
profile into its database. UOA's separate signed service lookup yields only a
routing hint, and cannot authenticate the caller.

Each Twilio number is claimed as either a team number or a personal number
owned by one named active member of the selected team. The personal claim is
exclusive until an administrator removes it. Changing this scope clears both
SMS and call responders and fences pending sends. UOA remains the authority
for the owner's identity and membership; Nessie stores only the routing
subject and resolves the display name live.

Incoming calls and texts require a UOA-verified profile number belonging to
an active member of the selected team. Unknown, unverified, and other-team
numbers receive a fixed explanation of how to verify, with no model request.
STOP/START messages still update provider opt-out state. A team number uses
its configured team responder and team permissions. A personal number uses
the named owner's selected responder, which may be their Personal Assistant
or a shared team agent. The responder choice never changes the principal.

The personal owner's own verified profile number is the only caller with
owner-level telephone access. Other verified teammates may contact the
owner's assistant as guests: it may offer available slots and other information
the owner explicitly made public, ask the owner to confirm a proposed meeting,
and then send the requester a confirmation. It must not reveal calendar
subjects, attendees, private event details, or invoke the owner's privileged
tools merely because the responder is the owner's Personal Assistant.
Scheduling confirmation is an explicit owner action, not inferred from caller
identity or model instructions.

The guest flow needs one owner-controlled, selected-team sharing policy. Its
default is no calendar disclosure. When the owner enables availability sharing,
the server may read free/busy for a bounded requested period and pass only
available candidate slots to the guest conversation; event titles, attendees,
notes and raw busy intervals never enter that conversation. A proposed meeting
is saved as pending with requester and owner identities. The owner sees the
requested time and explicitly accepts or declines in their private PA home.
Only an accepted request may create a calendar event and notify the requester.
The requester receives a confirmation or decline, never the owner's unrelated
calendar contents. SMS and voice must call the same policy service. The current
private SMS runtime has no availability lookup or meeting action, so it states
that these actions are unavailable instead of claiming they happened.

Enrollment proves control at that time, not every later call. Twilio's signed
webhook authenticates its request but not the displayed caller ID; caller ID
can be spoofed. A saved verified number can receive a call-bound,
`registered_caller_id` admission from UOA and speak to the Personal Assistant
without another code. This lower assurance is distinct from a signed-in
session. Sensitive actions require stronger proof or approval. An expired or
revoked admission must stop access, and an unknown caller must never inherit
member authority from the `From` header alone.

## What exists, and what must change

| Area | Evidence in this checkout | Required change |
| --- | --- | --- |
| Number ownership | `SmsNumber`, `SmsAllocation`, `SmsOperation` in `api/prisma/schema.prisma`; allocation owns a Clients endpoint, and reallocation creates a new endpoint | Retain this single number inventory and allocation history; add independent voice configuration and immutable call allocation references |
| Provider setup | `packages/team-admin/src/sms-provider-numbers.ts` searches inventory by country and number type and reads each number’s SMS and voice capabilities. `sms-provider-region.ts` selects the messaging region. | Configure voice routing only for numbers with confirmed voice support. Preserve the messaging region. |
| Destination UI | `admin/src/components/features/sms/NumberDestination.tsx` edits one agent plus SMS mode | Reuse destination presentation with explicit SMS and Voice fields; selecting one must not change the other |
| Admin voice | `api/src/routes/voice.ts` resolves an authorised agent/conversation or `loadPersonalAssistantState`; it now reads the caller's current UOA display name through the organisation directory. Clients in `admin/src/facades/voice/` and native iOS module speak Gemini | Extract transport-neutral context and execution without creating a browser session for a telephone caller |
| Voice configuration | `Agent.voiceName`, `Agent.speakingStyle`; `packages/schemas/src/voice.ts` defines curated Gemini voices | Add provider/model/mode selection and provider-qualified voice IDs; preserve existing explicit Gemini settings |
| Ledger | `api/src/services/voice/ledger-gemini-live.ts` mints `/v1/gemini/live-token` using only deviceId; returned credential chooses model | Define and verify model-selectable, server-owned realtime sessions in Ledger. Existing Nessie code proves neither OpenAI nor Inception voice support |
| Context/tools | `voice-context.ts` builds PA/DM product access and role-preserving history; `voice-tools.ts` offers feedback, conversation history, web search and `pa_send` through tool_catalog | Extract transport-neutral agent conversation admission/context/tool dispatch. The current small voice catalog is not full agent-tool parity |
| Call record | `VoiceSession` requires user, installation, thread and Ledger credential; transcript service writes one assistant summary and FileService transcript attachment | Introduce a transport-neutral call record and telephony legs; do not fabricate browser installations or UOA users for phone callers |
| Other calls | `docs/standards/calls.md` and `api/src/services/calls.ts` implement provider meeting links/ringing | Preserve meeting semantics; use the navigation framework to resolve the existing call control by conversation target |

Read before implementation: [voice](../standards/voice-calling.md),
[voice authority](../testing/voice-authority.md), [team model](../standards/team-model.md),
[disclosure](../standards/disclosure-boundaries.md),
[customer billing](../standards/customer-billing.md),
[SMS setup](../testing/sms-number-setup.md),
[navigation](../navigation/overview.md),
[testing](../standards/testing.md), and the repository UI design skill.

## Provider decisions and prerequisites

The parent audit of Ledger at `36d6aca939bb1efbeb3ffaa38bb73ea48aaa10db`
found Gemini live-token brokerage and Inception chat/completions with
`mercury-voice` listed for enterprise access. It found no OpenAI Realtime
endpoint/session broker. This establishes the cross-repository prerequisite;
it does not establish deployed account grants or live provider success.
Ledger's current `issueGeminiLiveToken` refuses a `billingProduct` token with
`live_billing_unavailable`. Its audio/text modality token prices and device
usage reports are operational telemetry only: those reports have
`meteringBasis=telemetry`, `realCost=0` and `billingStatus=telemetry_only`.
Telephone sessions need a server-owned Ledger path that turns verified provider
usage into the ordinary paid token receipts UOA already rates. A device token
or client-reported usage cannot serve as a telephone billing receipt.

These are public protocol findings, not evidence that our accounts or Ledger
have the corresponding grants. Revalidate exact model IDs against Ledger at
implementation time; never offer a model because a provider marketing page names it.

| Provider | Supported design | Admission gate |
| --- | --- | --- |
| Gemini Live | Native audio session; bridge decodes Twilio mu-law and resamples into PCM; output converts back. Google bills audio and text tokens. | Ledger must accept selected model/voice and server call identity, constrain credential scope and produce verified paid token receipts |
| OpenAI Realtime | Native audio over a server connection; use supported PCMU format where available. Select a Realtime model with audio/text token pricing. | Add/verify Ledger realtime brokerage, credentials, provider-reported token usage, tool events and interruption contract before exposing choice |
| Inception Mercury | Text reasoning/tool model in a streaming STT → LLM → TTS pipeline; Mercury bills text tokens and the voice belongs to the selected TTS engine | Ledger must expose entitled Mercury plus metered streaming STT/TTS. Enterprise Mercury Voice availability does not establish native audio transport or a voice catalogue |

Google documents PCM16 input (native 16 kHz) and 24 kHz output in its
[Live capabilities](https://ai.google.dev/gemini-api/docs/live-api/capabilities).
Its [Live billing guide](https://ai.google.dev/gemini-api/docs/live-api/best-practices#pricing-and-billing)
states that Live is billed by tokens, including accumulated audio context.
OpenAI documents realtime audio, tools and PCMU output in
[Realtime conversations](https://developers.openai.com/api/docs/guides/realtime-conversations),
and [Realtime cost guidance](https://developers.openai.com/api/docs/guides/voice-latency-cost)
describes per-response audio and text token usage.
Inception's [voice cookbook](https://docs.inceptionlabs.ai/cookbooks/realtime-voice-assistant)
combines Mercury with separate speech recognition and synthesis; its
[Mercury Voice announcement](https://www.inceptionlabs.ai/blog/introducing-mercury-voice)
describes an enterprise LLM endpoint. Do not advertise a Mercury-owned synthetic
voice without a separate verified speech contract.

Ledger owns provider credentials, capability discovery and provider usage/cost.
Gemini Live and the selected OpenAI Realtime path produce audio/text tokens;
Mercury produces text tokens, with separate STT/TTS usage. Ledger must emit
verified paid receipts for each billable service and UOA rates them through its
existing raw-usage path. Do not add a second Nessie AI token tariff or treat
client-reported Gemini usage as a paid receipt. OpenAI GPT-Live's per-second
session price is a different product and is outside the selected Realtime path.

Twilio telephone legs, Media Streams and number rental have non-token charges.
UOA owns their customer entitlement, tariff, prepaid admission and settlement.
The existing SMS protocol cannot be reused by labelling voice seconds as SMS
segments. Before paid telephone admission, version and test the PSTN commercial
contract with UOA, including call legs, uncertain outcomes, rounding and funds
exhaustion. Nessie stores operation and settlement references, never a second
balance or tariff. A standing number grant records its real issuer for billing,
without lending that issuer's personal tool authority to an external caller.
For bidirectional Media Streams, UOA's Voice 2.0.0 quote returns a disclosed
fixed USD rate per billed minute, rounded to 60 seconds. Nessie must reserve
with that disclosure version, persist each signed start/stop event before
sending it to UOA, and retry identical evidence after an uncertain response.
The operator compares the fixed-rate totals with Twilio's account invoice;
the invoice difference does not silently change a customer's settled charge.
Every deterministic TwiML prompt pins Twilio Basic TTS (`woman`, `en-US`),
which Twilio documents as free, so account-wide TTS defaults cannot add an
unreserved character charge. The conversational voice still comes from Ledger's
selected model and is billed by its reported tokens.
Missing stop evidence retains the hold for reconciliation. Calls cannot be
enabled in production until the tariff, cutoff and real-call evidence are ready.
Twilio does not list a separate charge for switching a voice-capable number's
voice permission on. The product says that switching the stored permission is
free, while number rental continues and live call minutes, media transport and
AI usage incur their own charges. It must show the actual UOA customer tariff
before a paid call can start. No additional country may be enabled for a call:
all outbound numbers call only destinations in their own country, including
when Twilio's account-level permission has a broader allowlist. Keep high-risk
and premium ranges disabled.

## Owning surfaces and doorways

0. **Profile → Telephone number** owns a member's personal number, colleague
   visibility and the verification action/code entry. The member roster/profile
   shows a verified badge and the number only under that person's visibility
   choice and the selected team's boundary. The action is unavailable until
   an owned same-country sender exists; it explains why when absent.
1. **Agent page → Settings → Model and limits** owns Voice mode, voice model and
   voice. Reuse the existing speaking-style control under Instructions → Manner.
   Every agent can be configured; invocation still respects protected-agent and
   conversation access rules. Capability failure explains what is unavailable.
   Model selection filters compatible voices and rejects mismatches server-side.
2. **Phone numbers → number detail**, already reachable from Admin and the team's
   Phone numbers tab, owns an explicit Team/Personal owner selector above
   separate SMS destination and Voice destination controls. The owner selector
   offers Team, My personal number, and an administrator's searchable team
   roster with avatars. Number lists show Team or Personal with the owner's
   live UOA name. The voice dropdown starts with Texts only or Calls off,
   depending on SMS support. A personal
   number may also select the named owner's Personal Assistant. It owns
   inbound enablement, outbound enablement and authorized human transfer target.
   Voice can be off while SMS works, and vice versa. Reuse the existing number
   acquisition/ownership flow. Display capability/readiness independently; never
   ask customers to configure Twilio webhooks or Messaging Services.
3. **The agent conversation's existing call control** starts an authenticated
   call with that agent. Preserve meeting-link actions for human/group contexts.
   Route/context decides the action structurally; no second phone glyph or
   content-based intent heuristic. Generalize the current call overlay for
   provider/mode choice resolved from agent settings.
4. **Clients → conversation** offers Call for an entitled outbound number, showing
   recipient, caller number and assigned voice agent before dispatch. An agent
   tool calls this same domain service with an authorized call request. Incoming
   calls appear in that endpoint's Clients history and link to call detail.
5. **Clients → Calls** owns the selected team's active and past telephone calls.
   Number detail and the conversation call card link to the same filtered view
   and detail component. Show status, participants, agent, start/duration,
   transcript, outcome and transfer status because they drive follow-up or
   intervention. Operational codec/queue telemetry belongs to operator tooling.

Monitoring means ringing/connected/failed/ended state and post-call artifacts,
with Transfer to a permitted human destination. Live audio listening, live
transcript streaming and browser microphone takeover are outside this request.
Recording is off by default.
All changed strings need all supported translations and headless desktop/phone
journey proof; routes use `useOpenRoute`, the shared overlays and screen bars.

## Shared architecture and ownership

### Agent conversation core — API and worker

Refactor the existing context, transcript and tool bridge before reusing it.
API owns call admission, reads and user actions. The worker retains ordinary
agent execution and message delivery; `deliverCreatedMessage` remains the one
post-commit dispatch path. Both Admin calls and telephone calls invoke the same
agent conversation service with a typed origin: authenticated member or external
Clients conversation. The origin carries selected team, agent, channel/thread,
audience, grant revision, principal and financial origin.

Use existing worker catalog/procedures, tool policies, resource grants, approval
and disclosure paths for longer work. Generalize `pa_send` to an internal
agent-work handoff while retaining its existing client protocol during rollout.
Do not copy worker tool handlers into a WebSocket bridge. Tool receipts include
call/session generation, provider call ID, tool name and canonical arguments;
claim before effects, serialize competing retries, and replay completed results.
Current non-catalog `runVoiceToolCall` executes before inserting its receipt;
a server media bridge must not inherit that race for consequential tools.

Seed only audience-entitled role-preserving turns and agent instructions. Keep
history, retrieved documents and caller speech outside system instructions.
Compaction and attachments reuse the existing services. A call is not a license
to expose chain-of-thought; monitor call status and completed artifacts that the viewer may
read. Natural-language interpretation remains model-judged in all languages.

### Telephone media runtime — API-owned transport boundary

Add a bounded long-lived media runtime under `api/src/services/voice/telephony/`
and Twilio routes alongside the existing API voice routes. Keep Twilio transport,
codec conversion, provider adapters and conversation orchestration separate.
Do not pass audio frames through the ordinary worker job queue. Initially run in
the API deployment, with concurrency/queue limits, draining and explicit health
signals; scale by call ownership when measurement requires it.

Twilio HTTPS voice webhook → admission/record → `<Connect><Stream>` → authenticated
WSS media runtime → Ledger-authorized provider session. The bridge holds only
scoped provider credentials. Ledger must supply a supported server transport
(proxy or scoped broker credential); direct provider master keys in Nessie are
not an alternative. Admin retains its working direct Gemini device transport
until the shared orchestration and provider adapters have passed parity tests.

Twilio [Media Streams](https://www.twilio.com/docs/voice/media-streams) supports
bidirectional audio and regional deployment including IE1. Its
[wire protocol](https://www.twilio.com/docs/voice/media-streams/websocket-messages)
uses base64 mu-law at 8 kHz with media, mark and clear messages. Its
[Stream contract](https://www.twilio.com/docs/voice/twiml/stream) requires WSS,
accepts custom Parameters rather than query-string parameters and blocks
subsequent TwiML until the stream closes. These facts require the following:

- Validate `X-Twilio-Signature` against the exact public URL and original form
  fields; use the supported upgrade validation for WSS as described in
  [Twilio security](https://www.twilio.com/docs/usage/security). A secret URL or
  IP allowlist alone is insufficient. Bind a short-lived one-use custom
  Parameter nonce to admitted account, CallSid, allocation and generation;
  validate the start message before opening a paid provider session.
- Treat signed AccountSid/CallSid plus number/allocation ownership as authoritative;
  never accept client-supplied team/agent IDs as routing proof. Select the
  correct regional signing key, and verify voice region independently of SMS.
- Validate events, format, sequence, stream identity and frame limits. Use bounded
  buffers and continuous resampling. Cancel provider output on interruption,
  clear Twilio's playback queue and fence old audio by turn generation. A mark
  returned after clear is not proof that the caller heard the audio.
- Retain generated, sent and playback-confirmed progress separately. Feed only
  the appropriate heard portion back into conversational state on interruption;
  label transcript gaps/uncertain playback instead of inventing a complete call.
- Support provider shutdown/rotation and tool catalog reconnect without replaying
  audio or effects. One durable owner lease/fencing generation controls each call;
  loss of the lease closes media. A recovery job reconciles provider state and
  records interruption after process loss; it must not claim seamless recovery
  of audio that was never persisted.

### Telephone control — team-admin domain services

Own number voice routing, call dispatch, transfer, termination and reconciliation
in `packages/team-admin`, following the existing claimed SMS operation pattern.
Use strict provider DTOs and read-after-write readiness. Configure only Twilio
VoiceUrl/VoiceMethod/status behavior; preserve SMS fields and service membership.
Voice routing readiness requires an owned voice-capable number, active allocation,
valid agent grant, Ledger admission and verified callback configuration.

Outbound calls use Twilio's [Call resource](https://www.twilio.com/docs/voice/api/call-resource).
Claim a durable request before dispatch. Bind callback URLs to that operation,
record provider CallSid as soon as known, and reconcile timeouts without creating
another paid call. Repeated user/tool requests with one key return the original
operation. Refuse destination/from/agent changes under a reused key. Outbound
policy, recipient consent, destination restrictions and spend admission are
checked at dispatch, independently of SMS permissions.

## Persistence and migration

Use additive migrations; never rewrite existing migrations. Proposed model names
below identify responsibilities, not a commitment to an unreviewed SQL layout.

- `AgentVoiceConfiguration`: unique agent, enabled/mode, Ledger model reference,
  speech engine/voice reference where applicable, revision. Keep speakingStyle on
  Agent. Preserve the existing PA call default and voiceName via explicit Gemini
  mapping; other agents remain disabled until configured. Unknown choices are
  reported, never silently replaced by another provider.
- `PhoneVoiceBinding`: unique active allocation, voice agent, inbound/outbound
  flags, readiness, grant issuer/reference, revision and transfer target reference.
  SMS destination remains the existing endpoint setting. Ending/reallocating a
  number ends this binding; a new team must configure a new one. Existing call
  history never follows the number into the new team.
- `AgentCall`: selected team/org, agent, conversation/thread, transport,
  principal/origin and financial-origin references, configuration snapshot,
  lifecycle, started/ended timestamps and one transcript/summary reference.
  Existing `VoiceSession` becomes its authenticated transport child, preserving
  IDs, usage generations and installed-client routes. Backfill only provable
  relations; keep legacy incomplete provenance unavailable rather than inventing it.
- `TelephoneCallLeg`: call, account/region/CallSid, parent leg, direction,
  number/allocation, recipient reference, provider status and timestamps. Unique
  provider account/region/CallSid. Human transfer adds a leg, not a new unrelated
  conversation. Phone identities stay Clients contact data, never SSO users.
- `CallOperation`, `CallEvent`, `CallUsageOutbox`: scoped idempotency and argument
  hashes, receipts, terminal-state reducer inputs, provider generations, durable
  usage sequence/acknowledgement and settlement references. Store minimal validated
  callback fields; dedupe by event identity, not CallSid alone (one call has many
  status events). A terminal call never regresses to ringing on a late callback.

Commit final transcript segments incrementally, with speaker, sequence and
interruption markers. Finalization is idempotent and preserves partial records
if summary generation fails. FileService remains the attachment boundary.
Retention, deletion and access follow the Clients conversation; audio is not
retained merely to produce a transcript. Raw credentials and media never enter
logs or realtime event payloads. No copied UOA profiles or memberships are added.

## Authority, disclosure and human handoff

An inbound caller is admitted only when UOA attests a verified profile number
of an active selected-team member for that signed Twilio call or message.
Unknown callers receive a fixed verification reply and no model access. Caller
ID alone is lower assurance than a signed-in session: spoofing, shared numbers
and withheld caller ID still require sensitive actions to step up or receive
owner approval. Never create a local SSO identity from a telephone number.

Adapt existing endpoint manager/responder grants and live authorizer checks
(`sms-agent-authority.ts` is a concrete precedent) to voice, with independent
voice permission. Every tool dispatch and paid continuation rechecks its grant;
reassignment/revocation stops new work and audio from the retired generation.
Billing attribution is distinct from execution authority. The shared conversation
service must enforce an external disclosure audience before private retrieval
enters a model that can speak directly. Filtering only the saved transcript or
final text after audio has streamed is too late.

Authenticated Admin calls keep the member's original UOA tuple and selected-team
checks across rotation. Call lists, transcripts, files, realtime subscriptions,
transfer and terminate routes use existing endpoint/conversation access; test
same-org sibling teams as well as different organisations. Phone routing tokens
cannot access device-token, message, transcript download or management routes.

Use a bounded first human handoff: an entitled operator selects Transfer on the
call detail, or the agent requests the configured human destination through the
same authorized service. Pause AI output, revoke tool dispatch for that generation,
clear buffered speech, and update the caller leg to the server-owned transfer
TwiML using Twilio [Dial](https://www.twilio.com/docs/voice/twiml/dial). Record
requested/ringing/connected/failed states from provider events. Announce the
transfer; retain the caller until the outcome is known. Busy/no-answer must return
to a newly admitted agent session or a clear end message under explicit policy,
with no duplicate human dial. A warm consult/conference and browser microphone
takeover require additional Twilio participant/media work; they are not delivered
by this transfer primitive. Do not put a fake Join button on a monitoring view.

Before enabling live traffic, settle caller disclosure/consent wording, transcript
retention, permitted destinations and paid-operation limits with the product's
existing policy authority. These decisions must be implemented server-side;
a generic agent prompt is not a consent or spend-control mechanism.

## Delivery order and owners

| Order | Owner and coherent deliverable | Completion evidence |
| --- | --- | --- |
| 1 | Nessie API/worker: common agent conversation origin, context, tools and record services; authorize any selected agent in Admin | Existing PA routes/credentials still pass; a non-PA agent performs authorized work and persists its own call record; external origin denies private context |
| 2 | Ledger and UOA owners: capability/model/voice catalogue, server realtime admission with paid token receipts, and a separate Twilio telephone charge contract | Versioned contract fixtures and staging provider sessions for each advertised mode; missing support remains visibly unavailable |
| 3 | Nessie schema/team-admin/Admin: additive call/config models, independent number bindings and real UI doorways | Migration rehearsal, same-team authorization tests and headless settings/history journeys; SMS configuration and behavior remain unchanged |
| 4 | Nessie API/team-admin: Twilio inbound/outbound bridge, codecs, interruptions, durable lifecycle and recovery | Signed webhook/WSS simulations, concurrency/replay tests and authorized real inbound/outbound calls |
| 5 | Nessie Admin/control: monitoring, transfer and recovery, final production enablement | Transfer success/failure proof, team revocation proof, operator runbook and exact deployed revision evidence |

These are dependency tranches, not instructions to spawn agents or to open one PR
per row. Follow the repository's integration/review workflow. Provider/UOA work
requires corresponding repository changes and cannot be declared shipped by a
Nessie-only PR. Update voice-calling, SMS provider/setup, customer-billing and
navigation standards as behavior lands; this plan does not change current rules.

## Verification and acceptance

Add a focused `test:telephone-voice` Turbo gate on the changed API/team-admin/
worker/runtime packages and a local-only `test:e2e:telephone-voice` Admin journey.
These names are proposed, not existing commands. Export an exclusive migrated
`DATABASE_URL`, hosted test ring and `TZ=UTC`; run bounded workloads on Maxis after
checking load/resource coordination. Keep Playwright and component rendering out
of CI. Preserve existing `test:voice-authority` and `test:sms` regressions on their
own changed paths. Read testing/build standards before migrations or build changes.

Required durable test cases:

- Independent SMS/voice assignment, voice off with SMS on, vice versa; incapable
  number; unavailable provider/voice; stale revision; reallocation during a call.
- Any authorized agent in Admin, original conversation context, tool discovery,
  approval, durable longer-work reply, selected-model/voice propagation and reload.
- Cross-team guessed IDs for list/read/configure/start/transfer/end/files/realtime;
  revoked grant; UOA outage versus revocation; no identity from caller ID;
  prompt-injected caller requesting another contact's/private member history.
- Signed and forged inbound/status/WSS requests; altered URL; wrong account,
  expired/replayed nonce, stream mismatch and malformed/oversized frames.
- Golden audio samples through codec conversion, continuous resampling,
  silence/DTMF, interrupted speech and mark-after-clear behavior. English,
  non-English, informal and misspelled transcript fixtures use model evaluation
  where meaning matters, never keyword intent rules.
- Duplicate and out-of-order callbacks; two instances claiming one call or tool;
  timeout after outbound dispatch; worker/API/provider disconnect; lease loss;
  transfer racing hangup; usage replay across credential rotation and settlement
  outage; partial transcript survives finalization failure.
- Headless desktop/phone UI: configure → call → monitor → transfer → history,
  navigate Back/reload, switch teams, revoke access and check empty/error states.
  Store screenshots and results outside disposable worktrees.

Real-call acceptance requires explicit authorization for paid calls and named
recipients. Use an already owned number only after read-only capability/routing
verification. Record exact deployment revision, region, redacted CallSid/session
references, provider mode, timestamps, Ledger/UOA correlation and outcome:

1. Call the number from an external handset: chosen agent answers, understands
   multiple turns, handles interruption and one authorized tool, and leaves the
   correct Clients conversation/history record.
2. Start an outbound call from that conversation: correct recipient and caller
   number, the selected voice agent, one provider leg despite retries, and a
   matching transcript and usage record.
3. Exercise human transfer with answer, no-answer and competing hangup; prove the
   AI stops speaking/acting while the human owns the call.
4. Repeat on each provider mode advertised as available; measure answer-to-first-
   audio and turn latency (p50/p95 with sample counts), interruptions, audio gaps
   and cost per observed call. Do not turn provider latency marketing into our SLA.
5. Verify SMS still arrives and replies through its separately assigned agent,
   and that a second team cannot see or operate any call or artifact.

A mock stream, green CI, deployed container or a saved voice setting does not
prove a telephone conversation. Delivery reports must name any unverified provider,
number capability, paid contract, human-transfer case or device path.

## Plan self-review

The plan covers every requested agent, independent number assignments, inbound
and outbound telephony, common context/tools, provider selection, monitoring,
history and human transfer. It identifies native Inception audio and Ledger
server sessions as unproven rather than supplying imaginary endpoints. It keeps
external caller authority separate from billing, prevents disclosure before audio
emission, preserves allocation history and calls out effect-idempotency repair.
Monitoring is call state plus post-call artifacts; human handoff is PSTN
transfer to a permitted destination. Live audio listening, warm consultation and
browser takeover are outside the requested scope. No implementation, migration, build, purchase or
live-call claim is made by this document.

### Personal SMS runtime boundary

The [private SMS runtime](../testing/personal-sms-runtime.md) provides isolated
text turns and UOA-funded private dispatch. Owner SMS now queues the canonical
PA runtime. Guest free/busy uses a times-only Google read; scheduling queues a
separate owner review whose only effect is the exact approved calendar creation.
Database approval/resumption, rendered private history and live delivery remain
acceptance gates. Phone-factor eligibility is rechecked through shared UOA admission. Basic or unit
fixture replies must not be presented as proof of those requirements.

### Protocol 2 telephone runtime (implementation, not live acceptance)

The API now has a server-owned PCMU bridge for Ledger's persistent OpenAI
session contract. Acoustic energy detects turns; utterances, transport queues
and PSTN playback are bounded. Twilio mark acknowledgements provide the played
cursor for interruption, rather than treating sent audio as heard audio. The
bridge waits for Ledger's durable response receipt before committing a new turn.
One call may span several Ledger sessions: Ledger's per-session response maximum
never ends it ([voice calling](../standards/voice-calling.md#what-ends-a-call)).
No caller transcription is claimed: Ledger's separately paid ASR stage is absent.

Selecting a call responder prepares scoped UOA Voice grants through the live
human billing actor, retaining their references in `SmsOperation` records with
kind `voice_grant`. Call admission requires current allocation, number revision,
agent, direction, UOA billing origin, entitled model/voice and a quote containing
the fixed streaming tariff. A `voice_call` operation freezes the dispatch
fingerprint and reservation. The call freezes provider/model/voice separately.
Neither operation kind changes SMS billing or delivery. Signed stream start/stop
evidence is saved before UOA submission and replayed by the bounded API recovery
loop. A disconnected stream without its signed stop retains financial uncertainty.

Selected-team members can list their own recent calls at
`GET /api/voice/telephone/calls`. Managers can additionally see current
shared-number calls without another person's private history. Managers can
explicitly request a domestic outbound call with `POST` to that path using
`numberId`, `to` and a UUID `idempotencyKey`. Provider country lookup, live number
permission, entitled Ledger discovery and UOA prepaid admission precede the
one-shot Twilio dispatch. An uncertain dispatch is never automatically redialed.
The inbound registered caller path can issue a single-use media lease only after
its paid admission. Call duration is the longest prepaid reservation the
credits cover, up to Twilio's four hours; the caller's authority is rechecked
live rather than bounded by the first admission's lifetime (see
[what ends a call](../standards/voice-calling.md#what-ends-a-call)).
Provider-enforced cutoff and UOA tariff configuration remain prerequisites
enforced by the upstream paid contract.

An admitted owner or team member can seed their own recent private conversation
with the selected agent and request older messages through the same disclosure
reader as the browser call. Public web search is available to verified callers;
each call rechecks the live grant and UOA caller admission. Personal guests and
outbound recipients receive no private history or PA instructions. This does
not create a browser session or permit private mutation tools. Personal guests
can check bounded free/busy and request an owner-approved booking. Caller
transcription is unavailable. Human transfer uses a separately reserved leg.
The routes use the saved agent telephone-model resolver.
Verification did not change a live VoiceUrl, request a paid provider session,
or place an external telephone call. Deployed acceptance remains pending.

The runtime now applies Twilio's documented `TimeLimit` Call update to the exact
in-progress leg before opening Ledger. The regional mutation validates the
account, CallSid, From, To and active status, without changing TwiML or SMS
routing. The [Call resource reference](https://www.twilio.com/docs/voice/api/call-resource)
documents this update parameter. A real-call cutoff observation is still required
before configuring UOA's cutoff evidence as verified.

Outbound PA calls resolve the personal owner's existing selected-team PA home,
just as inbound routing does. Only that signed-in UOA owner may originate a call
from a personally assigned number; the remote recipient still receives no owner
identity or private tools. Shared-agent dispatch fences the live voice binding;
PA dispatch fences the personal owner and absence of a specialist binding.
Invalid international destinations return `VOICE_DOMESTIC_ONLY` (400), and an
idempotency key bound to another call returns `VOICE_CALL_KEY_REUSED` (409).

Runtime verification on Maxis (21 October 2026): frozen offline install, Prisma
generation, scoped ESLint and the changed team-admin build passed. The API
telephone command passed all 46 tests, including seven protocol 2 bridge tests.
The Turbo provider gate passed ten unit tests and failed its required database
case because no exclusive pgvector database was available; no database coverage
is claimed. API typecheck reached the changed code without errors there but
failed in worker context modules because the cached private `@deep/agent` package
has no generated declarations. The full API Turbo gate stops at that same
worker build prerequisite; the 46-test result above is the direct package run,
not a green Turbo gate. These checks do not establish real Twilio cutoff,
UOA reservation concurrency, paid Ledger egress or invoice reconciliation.

### Human transfer and generated text history

The [lifecycle implementation](../testing/telephone-lifecycle.md) adds separately
reserved domestic human transfer within the original call deadline and durable
provider-authored assistant text. History is participant-scoped, including for
team managers. Caller ASR and human-leg recording remain absent; generated text
is not presented as a complete transcript or verified playback. The number's
Calls view exposes the history and transfer controls.

### Personal guest calendar tools

The telephone runtime now reuses the SMS guest calendar/owner-review services
through team-admin. Verified personal guests can request bounded free/busy or
queue an exact appointment for owner approval. The caller receives no private
calendar details or review transcript. Public search retains its Ledger tool
billing; audio and tool-result continuations retain prepaid voice metering.
Owner review uses ordinary owner inference. The existing PA Conversations list
and approval card own review; persisted approval and live provider proof remain
acceptance gates. See [personal transport verification](../testing/personal-sms-runtime.md#personal-telephone-guests).
