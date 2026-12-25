# Calling agents with voice

Authoritative standard, moved verbatim out of
the former `CLAUDE.md` so it is read when the work touches this area
rather than loaded into every session. `CLAUDE.md` carries the one-line
summary and points here; **this file is the rule**.


When a signed-in call starts or reconnects, Nessie reads recent messages with
the caller's selected-team permissions and the same author directory used by
the conversation. The voice provider receives the roles and text of the turns.

The channel header's call button is **one control** whose behaviour follows the
conversation target: in an agent conversation or agent DM it starts a live
voice call with that agent; a shared room's General thread keeps its
provider-linked meeting. The target is an agent and thread pair admitted
through the selected team's conversation access rules and current binding;
the client cannot name a different thread after minting. The Personal
Assistant's existing no-target route remains valid, including native calls.
Structural, never a reading of content, and never a second phone glyph.
Web search, transcript compaction, stored files and realtime call-card scopes
use the admitted agent kind and the channel's actual visibility; none may
assume a Personal Assistant or private DM after admission.
### Fish Audio Live 3 browser calls

The call button prefers Fish for browsers advertising `supportsFish` when the
agent has no saved provider-specific voice. Nessie checks Ledger’s signed
`POST /v1/fish/call-availability` before automatic selection. Once the origin,
key and app grant are configured, Fish is primary. An explicit
`NESSIE_VOICE_PROVIDER=fish` requires Fish. A failed mint never retries through
another provider. Older clients keep their supported transport.

Under **About → Model → More options → Voice**, choosing one of the 12 Fish
presets selects Fish for a compatible browser. The device sends the preset’s
voice library reference ID in `session.start.voice.reference_id`. With
**Deployment default**, a Fish call uses the provider's default voice.

Nessie authenticates the caller, binds the agent and thread, checks call limits
and requests a credential through Ledger's signed `POST /v1/fish/live-token`.
The browser receives one origin-bound token with a 60-second redemption window.
It opens `wss://api.fish.audio/v1/duplex/converse` using the bearer subprotocol.
Fish enforces the connection duration. Reconnecting needs a new call.
The device sends 16 kHz PCM to Fish and plays its 24 kHz reply audio. Final caller
turns enter the bound conversation through the normal message route. Nessie sends
the agent's readable reply text to Fish for speech and records the spoken prefix
reported by Fish. Ledger holds usage for reconciliation with provider evidence.

### Native iOS and Android calls

The apps send `supportsFish: true`, a WebRTC offer and no provider, so the
server picks Fish, OpenAI or Gemini from the agent's voice, as for a browser.
An offer that is not needed is dropped before the call's audio starts. Fish runs
over the same socket as the browser, with its credential in the subprotocol
only; the apps report no usage for it.

An OpenAI call runs over WebRTC with the browser's protocol: sound both ways,
the `oai-events` channel, and Nessie's control socket for transcript batches,
`delegation.request` and `usage.report`. Voice, instructions and seeded history
are set by the server. The app makes a new offer a minute before the session
ends and closes the old connection once the new one is open. A lost connection
is renewed for up to 30 seconds, then the call ends and says so. Out of credits,
the app does what it does for Gemini: beeps, one more try, a goodbye, hang up.

- iOS: `OpenAiLiveClient`, `OpenAiPeer` and `OpenAiLiveProtocol` in
  `nessie-voice-call`. CallKit owns the audio session, so WebRTC runs with manual
  audio and starts sound only when CallKit activates it.
- Android: `OpenAiCall`, `OpenAiPeer` and `OpenAiProtocol` in `nessie-chat`.
  `VoiceAudio` holds the audio focus and the communication mode.
- WebRTC's own logging is off on both: it prints session descriptions and
  addresses. WebRTC errors are replaced before they leave the peer, because they
  can quote the description. Never log an offer or an answer.
- Library: `WebRTC-SDK` (CocoaPods) and `io.github.webrtc-sdk:android` (Maven),
  both 144.7559.15 from the same project, BSD 3-Clause. Before compression it adds
  11.9 MB to an iPhone (arm64), 12.1 MB to an arm64-v8a phone and 6.8 MB to an
  armeabi-v7a one. Raise both together, with the iOS stand-in
  `mobile/test/ios-module/WebRtcStandIn.swift`.
- Apps released before this send no offer. The server still answers them
  `VOICE_SDP_REQUIRED` for an OpenAI voice, and they ask again for `gemini`.

The selected team's number detail assigns a voice agent through
`PhoneVoiceBinding`, keyed to the current `SmsAllocation`. It checks Twilio's
owned-number voice flag before saving and has its own revision. The Calls
selector is the number-level voice control after acquisition: Texts only disables calling;
a selected responder configures the UOA grant and Twilio VoiceUrl. Neither
choice changes the SMS responder. Reassigning a personal number turns calls
off, retires its prior grant and removes the VoiceUrl. An incomplete provider
change is retryable with the current number revision; a saved database choice
alone never admits a paid call.
The same number detail owns the Calls view: an authorised manager can place a
domestic call, see its state, end it, and transfer a connected call to a domestic
human number. Its history control appears only when the caller is entitled to
read the saved agent speech. The history labels this as generated agent text;
it is not a recording, proof of playback, or a caller transcript.
An outbound agent call or human transfer cannot target any Nessie-owned number,
including a number in another team or organisation. This is checked before
creating a call or transfer and again before Twilio dials. Released numbers are
no longer managed and may be called. The refusal does not disclose who owns the
destination.
The member's Profile → My calls lists only calls that member joined. It reuses
the same participant-scoped history view, so a member can reach saved speech
without permission to manage the Twilio number.
Admin → Phone numbers → Calls shows the selected team's monthly usage by UOA
subject: outbound initiator or verified inbound caller. Only team managers can
read this aggregate. The live UOA roster supplies display names; Nessie stores
only subjects. The number's Calls list shows the participant, connected duration
and settled telephone credits for calls the manager may already list. Personal
conversation history remains participant-only. Twilio's signed terminal
`CallDuration` is stored in seconds; billed minutes round each parent and
transfer leg separately. UOA settlement supplies telephone credits, while
Ledger bills model tokens separately. Missing duration or settlement stays
unknown or pending, never a fabricated zero-charge call.
Telephone progress records use `PhoneCall` with its allocation, team and agent
snapshot, plus sequenced `PhoneCallEvent` receipts. The signed status webhook
only updates an existing call intent and never routes a call by caller ID or
creates a customer session from a callback. A later callback sequence cannot
move a terminal call back to ringing. Signed progress also has to match the
intent's stored From and To, so a callback for another call leg cannot attach
its CallSid by changing only the callback query.
The Twilio Call adapter uses the configured Voice region and its regional API
key; the IE1 path is `api.dublin.ie1.twilio.com`. It permits fixed callback
URLs on the configured public API origin, sets a finite ring timeout, sends the
call's prepaid reservation duration as `TimeLimit` (no default; at most
Twilio's own 14,400-second maximum, `TWILIO_MAX_CALL_SECONDS`) and disables
recording. An uncertain create is reconciled by the persisted intent
and CallSid before any attempt to dial again.
Enabling calls during number purchase or later in number settings verifies that
the account permits low-risk dialing in that number's country. It updates
the one domestic country through Twilio's Dialing Permissions API when needed
without changing other account permissions,
then reads the result back. The outbound dispatcher reads that permission again
before its one-shot Calls.create claim. This account-level setting does not
authorize an international destination: the per-number country check still
rejects it, including shared E.164 country codes.
Run `DATABASE_URL=… pnpm exec turbo run test:voice-provider --filter=@nessie/team-admin`
for its regional endpoint, callback and uncertain-response contract; this
gate uses an injected provider and makes no live call.
`claimOutboundPhoneCall` requires a prepaid UOA reservation, selected-team
authority, the current voice binding and a Ledger-verified model/voice before
any Twilio request. It stores one immutable allocation and agent snapshot per
idempotency key; a reused key with changed arguments or a reused reservation
cannot create another call. `test:voice-intent` runs its database contract on
an exclusive migrated `DATABASE_URL`. The caller must still verify the UOA and
Ledger grants: this claim does not make either external authority available.
Nessie's UOA Voice billing client sends quote, reservation, claim, receipt and
release requests using only its `NESSIE_UOA_VOICE_RUNTIME_APP_KEY` machine key.
Creating a grant uses a live selected-team billing manager and the customer
lifecycle key. The client validates returned IDs and exact prepaid refusals;
it is not itself a reservation or permission to place a call.
Dispatch uses a separate durable `dispatchState` claim. After any uncertain
Calls.create response it leaves the operation non-retryable; a signed Twilio
status callback can prove acceptance and attach the CallSid. A duplicate
dispatcher never issues another Calls.create. Reconciliation is required for
an intent left claimed after process loss or with no provider CallSid.
If the signed callback and Calls.create response disagree on CallSid, dispatch
reports an identity conflict for investigation instead of treating either leg
as a successful retry target.
The signed outbound `/api/voice/telephone/answer` webhook checks the account,
CallSid and immutable caller/destination against the existing paid intent. It
can prove a previously uncertain dispatch. It issues a media stream only after
UOA grant, quote, fixed stream tariff, reservation and Ledger model entitlement
are pinned; otherwise it states that voice is unavailable and hangs up.
The media lease helper can issue a 90-second nonce only for a paid call with a
selected agent and model. A repeated signed answer gets the same nonce, while
the first matching stream start claims it under the call row lock. A verified
member's call-bound UOA admission must still be live at claim time. The
`registered_caller_id` assurance comes from the saved verified number and
Twilio's signed caller ID; it does not claim fresh SMS possession or create a
browser login. The registered
`/realtime/twilio/media/` WebSocket route validates Twilio's signature against
its fixed public WSS URL. Its socket handler serialises frames, claims the call
before opening Ledger's paid OpenAI PCMU session, bounds input and output, and
closes on malformed or congested media. Twilio mark acknowledgements establish
the playback cursor used for interruption. Signed stream start and stop evidence
is retained for UOA billing recovery. The exact Twilio leg receives the
reservation's duration as its `TimeLimit` before audio starts. A real cutoff
observation, live paid-call reconciliation and invoice comparison remain
acceptance gates.
A telephone call is never ended for its number of replies or its length.
Ledger admits and prepays at most 32 responses in one protocol 2 session
(`LEDGER_SESSION_MAX_RESPONSES`) and ends a session after at most 900 seconds
(`LEDGER_SESSION_MAX_SECONDS`), so when a call needs another response, or a
minute before its session would age out, the bridge ends the session, waits
for its receipt and opens a successor under the call id with a segment suffix. Each successor is signed and admitted
afresh, so a payer with no credit left is still refused. It carries the seeded
history, the agent's own speech and tool results, within Ledger's 100 items and
256 KiB, and tells the model not to greet again. Ledger transcribes no caller
speech, so a successor does not know what the caller said earlier in the call
and asks when it needs to. Caller speech during the changeover is kept.
The call's duration is the prepaid UOA reservation's; see
[what ends a call](#what-ends-a-call).
An admitted owner or team member may seed only their own private agent thread,
using the existing disclosure reader; a guest or outbound recipient receives no
private history. Telephone tools currently permit public web search and a
member's own older conversation. They recheck UOA admission at execution. A
verified telephone number is not a browser session and does not grant private
mutation tools. Gemini and Inception telephone backends remain unavailable in
Ledger discovery until their paid audio contracts are verified.
Spec and phasing:
[docs/plans/2026-09-02-gemini-voice-calling/overview.md](../plans/2026-09-02-gemini-voice-calling/overview.md).

Browser installation references, usage queues and transcripts belong to their
admitted API origin, human, organisation and Team. A Team switch retires the call
and stops its queue drains; teardown retains its transcript only in the original
Team namespace. A held submission cannot clear a replacement generation's queue.
The [browser retirement evaluation](../testing/team-client-followup.md) records
the source and rendered verification boundary.

A call in the iOS or Android app ends with the session generation that started it: a sign-out, a session the server
refuses, or another person or team (`ChatVoiceProvisioner.retire` and `AgentCalls.retire`, both called by the app
core's `retireScope`). A credential that arrives after that starts nothing. The ended call still delivers its last
usage and words. Neither it nor its failure is shown to whoever signs in next.

Native device credentials retain the original provisioning subject, UOA
organisation, team and token version in `VoiceDeviceCredential.uoaIdentity`.
Rotation carries that proof unchanged; account links may revoke access but
cannot supply missing proof or rewrite it after a team/epoch change. Bound
legacy credentials without valid proof require fresh signed-in provisioning.
Each request checks UOA's live role and explicit membership of the selected
local team's external team. An organisation owner role or a team-role entry
alone cannot grant sibling-team access. Unbound local pairing retains its
local membership/session checks. Authority outages return retryable
`503 UOA_AUTHORIZATION_UNAVAILABLE`; definite revocation returns
`401 VOICE_CREDENTIAL_REVOKED`. Both assistant reply lanes carry the selected
team, original admitted actor and the application identity display reader into
the existing message disclosure reader. Neither lane rebuilds authority from
a bare identity tuple or a local profile copy.
See [voice authority verification](../testing/voice-authority.md) for the
focused gate, immutable migration and verification limits.

- **The API is a credential broker, not a media path.** `POST
  /api/v1/messaging/voice/sessions` asks Ledger (`/v1/gemini/live-token`) for Google's
  one-use ephemeral `auth_tokens/…` credential, carrying `LEDGER_PROXY_TOKEN`
  plus signed `X-Nessie-Context` / `X-UOA-Delegation` through the same identity
  seam every Ledger call uses. The client then opens the *constrained*
  BidiGenerateContent socket itself and audio flows device↔Google. The app key
  never leaves the server; the ephemeral credential is the only one a client
  holds. Ledger requires signed UOA subject/org/team on a product-bound token,
  so on a signing deployment a caller with no linked UOA identity fails closed.
- **Text dictation is a series of separate, bounded paid requests — never a
  browser provider call.** Every chat composer uses the same `getUserMedia` +
  AudioWorklet capture core to collect fixed mono 16 kHz LINEAR16 PCM locally.
  A dictation runs until Stop, up to an hour; the composer cuts it into
  segments with the shared rule (close at 15 seconds or more once half a
  second is below 1 % of full scale; a segment that reaches 30 seconds without
  that pause splits at the centre of its quietest 20 ms window in the last 5
  seconds, latest on a tie, and carries the rest into the next segment, so no
  sample is lost) and sends each closed segment
  as its own request, one at a time, while the person keeps talking; Stop
  sends the open tail and inserts the joined text once. Each segment is metered
  and settled as its own request. If recognition fails or two segments are
  waiting, the dictation fails through the ordinary error rather than dropping
  audio. Continuous speech closes a segment at most every 15 seconds, at most
  40 requests per 10 minutes, so the defaults (60 per account and 90 per IP per
  10 minutes) let one person dictate for the full hour.
  `POST /api/v1/messaging/voice/transcriptions` accepts an ordinary session only (never the
  call/device credential), rate-limits both IP and account, then signs one
  request through Ledger's `/v1/google-speech/transcriptions` broker. Ledger
  reserves the maximum 55-second Google Speech-to-Text Standard
  non-data-logging **list-price estimate** before dispatching; it settles
  Google's `totalBilledTime`, or exact PCM duration if Google omits it. Google
  supplies duration, not invoice cost, so the request row is never labelled
  provider actual (including its monthly free tier); invoice reconciliation is
  a separate Ledger finance operation. No browser or
  Nessie process holds a Google credential, and neither audio nor transcript is
  stored for billing: Ledger retains only a content hash, state, provider
  request id, billed seconds and ledger entry reference. A post-dispatch
  failure remains an ambiguous reservation and is never auto-retried. Nessie
  waits up to 45 seconds for this route — longer than Ledger's bounded OAuth +
  recognition + settlement path — so a paid, settled transcript is not lost to
  the generic broker timeout. The
  restricted Google API key is owned by Ledger and must use Ledger's verified
  egress IP — do not assume the public Nessie web-server address is the caller.
- **Dictation changes the draft, not the conversation.** Recording blocks Send
  but preserves the current text, structured mentions, files and cursor;
  Cancel, Escape, a hidden tab and unmount abort and invalidate every segment
  request as well as discarding the captured audio. Stop transcribes the tail
  then inserts the whole text at the current cursor and does not send it. Only
  the open segment is held in memory. The control hard-stops by sample count at
  one hour and finishes normally, names live state (minutes and seconds past
  the first minute) for assistive technology, honours
  reduced motion, and its module-level recorder claim ensures two mounted
  composers cannot capture concurrently. The iOS/macOS microphone explanation
  names both dictation and calls.
- **`voice_installations` are server-minted.** Ledger reserves daily budget per
  device slot, so a client-chosen device id would let one account multiply
  those reservations; ids come from the row and a per-user cap
  (`NESSIE_VOICE_MAX_INSTALLATIONS_PER_USER`) bounds them. Nessie counts no
  calls or reconnects per day.
- **One call is one `voice_sessions` row across N credentials.** Rotation
  (`/rotate`) replaces Google's 30-minute credential in place so the usage
  stream and the single transcript slot stay attached; the socket resumes with
  Gemini's resumption handle rather than re-seeding context. The UOA tuple is
  captured at mint and every later relay re-signs against it, never against
  ambient team context that may have drifted mid-call.
  Each usage report also pins the Ledger credential generation that produced
  it. The call stores its generation IDs, so a queued report acknowledged by
  Ledger before a lost response still replays against that same generation
  after rotation. Browser and native clients persist unacknowledged reports;
  a permanent rejection remains a failed pending report for investigation.
  Failed reports block only their own call, so a new call can still report.
  Storage refusal ends the browser call with an explicit accounting error;
  native keeps pending metadata and sequence state across process death.
  A completion report omits usage when no final metadata exists. Completion
  closes the client stream; Ledger retains any reservation until the next
  issuance and reconciles provider cost separately. Client usage is telemetry,
  never provider verified billing by itself.
- **Context seeds as role-preserving turns**, never inside
  `setup.systemInstruction` — folding DM history into the highest-trust tier
  would let anything ever said in the DM read as an instruction. The seed is
  small on purpose: Gemini Live re-bills accumulated context on *every* turn.
- **The voice and the manner are per-agent.** `Agent.voiceName` selects from
  the Fish Live 3 presets, OpenAI voices (`gpt-live-1.1`, default `marin`),
  and Google voices (`gemini-4-live`, default `Charon`). The picker and API
  use the same catalogs in `@nessie/schemas`. `Agent.speakingStyle` is the
  person's own words for how the agent talks.
  The style reaches the typed system prompt and live voice instruction through
  one `buildSpeakingStyleBlock`, at the same trust tier as the system prompt.
  Browser calls use the agent selected by the authorized conversation; the native
  handoff still calls the Personal Assistant.
- **OpenAI and Google voices.** Selecting a voice family under **More options**
  takes precedence over the default Fish provider. Both transports keep the
  microphone open during playback and send audio directly to the selected provider.
  - **OpenAI `gpt-live-1.1` (`openai-webrtc`).** The browser acquires the
    microphone and sends its WebRTC SDP offer directly with `POST /api/v1/messaging/voice/sessions`
    (or via `POST /api/v1/messaging/voice/sessions/:sessionId/webrtc`). Nessie authorizes the
    workspace/agent/thread, checks per-user and per-workspace concurrency (`2`/`5`
    simultaneous calls), and creates the upstream session through
    Ledger (`POST /v1/voice/openai/live-sessions` → OpenAI `POST /v1/live/sessions`
    with `delegation: { type: "client" }` and `store: false`). Nessie returns the
    WebRTC `sdpAnswer` and exposes **zero OpenAI credentials** to the browser. No
    OpenAI server sideband is ever connected. GPT-Live emits client delegation IDs
    (`session.delegation.created`) without the caller's request text; the browser
    flushes any unacknowledged transcript fragments and sends `delegation.request`
    over `/api/v1/messaging/voice/sessions/:sessionId/stream`, and Nessie resolves the request
    from recent streamed transcripts, enforces existing permissions and approval
    cards, records an idempotent outcome keyed by `delegationId` in `VoiceToolCall`,
    and returns spoken commentary (`session.commentary.append` with `delegation_id`).
  - **Google `gemini-4-live` (`gemini-websocket`).** The browser waits for
    Google's setup acknowledgement before sending microphone frames. Setup fails
    if the provider does not acknowledge it within 15 seconds. The microphone
    continues streaming during speech, and an interruption clears queued playback.
    When an agent
    configures a Gemini voice or requests `provider: 'gemini'`, Nessie asks Ledger
    for a constrained `v1beta` single-use ephemeral token (`uses: 1`, ~45-second start
    window, 15-minute session expiry) locked via `bidiGenerateContentSetup` and
    `fieldMask` to the verified model, audio modality, voice, system instruction,
    tool declarations, and input/output transcription. The client keeps `accessToken`
    strictly in closure memory, redacts `access_token`, `token`, and `key` query
    secrets from logs/errors (`redactRequestLogUrl` and `redactVoiceUrlSecrets`),
    and forwards Gemini function calls over the control socket (`tool.request`) or
    HTTP `/tool-call` keyed by `providerCallId`.
  - **Single authenticated control WebSocket (`/api/v1/messaging/voice/sessions/:sessionId/stream`).**
    Every live browser call keeps one WebSocket open to Nessie carrying only
    validated JSON control frames. The socket opens only for a person who can read the call’s thread in the selected team.
    Actions and reply polling recheck the caller’s credential. Live actions also recheck the call status. Late usage reports use the same stored credential generations
    as the HTTP usage route, including after rotation.
    Raw audio stays on the provider connection (`RAW_AUDIO_FORBIDDEN` rejects binary frames and
    audio fields). Spoken turns from both participants stream incrementally in
    numbered, server-acknowledged batches (`transcript.batch` / `transcript.ack`)
    so dropped calls preserve what was heard and mark interrupted call records as
    **partial** (`metadata.voiceCall.partial = true`, `-partial.md` attachment).
    **Back to chat** (`VoiceCallDialog.tsx`) lets the user return to the live thread
    without disconnecting.
- **The call record is one message in the assistant's voice.** A `user`-role
  record would structurally wake the PA (`resolvePersonalAssistantDecisions`
  replies to every human turn in a PA DM) and one message role cannot carry two
  speakers, so `POST …/transcript` writes an `assistant` message holding a short
  summary with the full transcript as a `.md` attachment through the one
  `FileService` chokepoint. The `active → ended` conditional update is the claim,
  so a retry or two tabs racing a hang-up produce exactly one record.
- **Two artefacts: a compaction the agent carries, a transcript that is the
  truth.** The message content is generated
  (`api/src/services/voice/voice-compaction.ts`) — what was discussed and
  decided, filler dropped — because raw turns re-enter the assistant's context
  window on every later run in the DM. It **fails open** to the verbatim summary
  on any failure: a call is unreproducible, so summarisation may never cost the
  record. The transcript reaches the summariser as delimited, untrusted data in
  the user turn, never as instructions. `metadata.voiceCall.compacted` says
  which shape the content is; the card renders each as what it is plus a **Full
  transcript** control opening the attachment in the shared `Dialog` — never a
  navigating link, which is how a `blob:` URL destroyed mobile's nav state.
- **`pa_send` adds no authority.** The one declared function posts an ordinary
  user message, so the run is indistinguishable from a typed one and every
  existing gate applies. It acks `working` immediately (Gemini Live blocks
  until a tool responds) and the reply is spoken later; replies are polled
  through a viewer-entitled read rather than the thread SSE stream, which is
  cut structurally when a run consumes a privileged source. Both halves are
  **voice-scoped routes** (`…/pa-send`, `…/replies`) rather than the generic
  message routes, because the device credential is refused on those by design:
  a native call needs them and a stolen phone token must not become a write to
  any thread the person can see. What keeps that scope real is that the thread
  is the call's own and is never named by the caller. Web and native use the
  same two routes — one path, so neither can drift.
- **Voice declarations project the same execution catalog.** Gemini Live
  accepts tool declarations in its initial setup and cannot change them on an
  open socket ([Google's Live WebSockets reference](https://ai.google.dev/api/live)).
  The call begins with `tool_catalog`; list/open/load/release changes the
  server's selected IDs, and the web and native clients reconnect with a
  fresh constrained setup and Gemini's session-resumption handle after the
  prior function response has been sent. The ordinary `pa_send` route stays
  separate and is callable only after its schema is selected. Rotation returns
  the server catalog revision and declarations, so credential renewal and
  replay converge on the same snapshot. Server-side call IDs, usage accounting
  and live requester checks remain in force across reconnection. Gateway
  selection transitions serialize on the durable session row across API
  instances; reconnect installs only the revision returned by that row.
  The initial system instruction includes the same catalog's source-labelled
  capability directory. Its stable gateway schema describes discovery; the
  directory preserves discoverability of longer work, research and history
  without duplicating the catalog or treating its entries as permission.
  Gemini's `parameters` use its supported Schema fields, so JSON Schema
  `additionalProperties` is removed at this transport boundary
  ([FunctionDeclaration and Schema](https://ai.google.dev/api/generate-content#FunctionDeclaration)).
- **Claim a model tool call before its effect.** The provider call ID, tool
  name and recursively canonical argument hash identify one invocation.
  Catalog transitions and other tool claims serialize on the voice session
  row. A retry replays a completed result; an unresolved claim reports that
  its outcome is pending and never executes the effect a second time. This
  remains true if the original process dies between the effect and receipt.
- **The post-commit work of a message is one service, not one route's tail.**
  A message row on its own does nothing; `deliverCreatedMessage`
  (`api/src/services/message-delivery.ts`) is what wakes the agent, pushes to
  phones, alerts whoever was named, and announces it to open feeds. Both the
  composer's route and `pa-send` call it. Forking that sequence into the voice
  path is how you get a hand-off that writes a message, looks like it worked,
  and answers nothing.
- **Voice effort targets are advisory.** `maxToolCalls` and `maxDurationMs` remain
  historical session fields for guidance and accounting. The API and native
  client never refuse a tool, hand-off or credential rotation, or end a call
  because these targets were reached. A hand-off still uses Gemini's call id as
  `Idempotency-Key`, so replay is one message, one run and one accounted call.

### What ends a call

No count or duration ends a call: not calls, reconnects, tool calls, replies or
minutes. A call ends when somebody hangs up, when its credits run out, or for
one of the guards below.

**Phone calls are funded for as long as the credits last.** UOA reserves one
fixed duration per call leg and has no way to extend it (its
`BillingVoiceReservation` is unique per CallSid, a started inbound call cannot
be reserved again, and its voice requirements say "No rolling extensions are
supported"). So Nessie asks for as much as it can at admission:

- The number's voice grant asks UOA for 14,400 seconds (`PHONE_CALL_MAX_SECONDS`,
  Twilio's and UOA's longest call). A grant made earlier at 240 seconds is
  replaced when that direction is granted anew: an outbound call to that
  destination, or saving the number's Calls choice for inbound calls. An
  outbound call never takes the inbound grant away.
- `reservePhoneCallTime` reserves on rungs of 14,400, 3,600, 900 and 240
  seconds. It steps down when UOA refuses with `BILLING_VOICE_INSUFFICIENT_CREDITS`
  (and marks the call `creditLimited`), or when UOA's deployment policy quotes
  only shorter calls (a 503). 240 seconds stays the shortest call, so whether
  a call is admitted at all is decided exactly as before. A refused rung is
  advanced under the call's row lock, so webhook retries agree on one request.
- Twilio's `TimeLimit` is the reservation, set before audio starts.
- A minute before the funded end the bridge plays three short beeps into the
  media stream (after the agent's current sentence has played); the
  conversation goes on. Twenty seconds before the end it cuts off whatever the
  agent is saying and opens a one-response Ledger session whose instructions
  say why the call is ending (`telephoneFarewellInstructions`): the credits ran
  out, or the call reached the longest a call can last. The model says goodbye
  in the language the conversation has been in; code never picks the language
  or the words. Once the goodbye has played the call hangs up, and the
  call's billing record keeps `endedFor` (`credits_exhausted` or
  `time_limit`), which the number's Calls list, Profile → My calls and
  `nessie_clients_phone_call_list` show.
- A human transfer reserves its own leg for the parent's remaining time.

**Browser and app calls are funded session by session.** Each Ledger live
session is prepaid when it opens and lives up to 30 minutes (OpenAI) or 15
(Gemini); the client renews it a minute before it ends. When Ledger refuses a
renewal with `PREPAID_CREDIT_EXHAUSTED` (UOA's empty balance), the API answers
`402 VOICE_CREDITS_EXHAUSTED` and the browser call carries on until the current
session runs out: three beeps a minute before, one more renewal 35 seconds
before (a top-up keeps the call going), the model told to say goodbye in the
call's language 20 seconds before, then the app hangs up and the call record
carries `endedFor: credits_exhausted`. A renewal refused for a passing reason
(network, 5xx, 429) is retried every five seconds while time remains. The iOS
and Android call engines answer the same refusal the same way, and renew a
minute before expiry too; neither ends a call on `maxDurationMs` or refuses a
tool at `maxToolCalls`. Both say every refusal in the person's language from its
code, never the server's English.

The guards that remain:

- **Simultaneous calls**: 2 per person and 5 per team for app and browser
  calls, and one per telephone voice grant. These guard shared capacity.
- **Provider session lifetimes**: an app or browser call's credential or WebRTC
  session expires (up to 30 minutes) and the client renews it. A Ledger
  telephone session holds 32 responses and 900 seconds and is replaced as above.
- **Provider maximum**: Twilio ends a call at 14,400 seconds, its own limit.
- **Authority and funding**: a revoked caller or grant (rechecked with UOA every
  15 seconds; the first admission's expiry is not a deadline), and Ledger or UOA
  refusing to admit paid work because the credits have run out.
- **Per-reply output**: a telephone reply is at most 1,024 output tokens, a
  limit on one spoken answer rather than on the call. Caller speech is sent as
  a turn after a pause or after 30 seconds of talk, and anything said before
  the agent can answer joins the waiting turn; neither ends the call.

**Outside Nessie.** Ledger also refuses voice with a bare 402 once a token's
daily budget (`TokenService.dailyBudget`, per-user tokens default to
`PROXY_TOKEN_USER_DAILY_QUOTA_USD`, 5 USD) is spent: `services/openai-voice-authority.ts`
for telephone sessions, the OpenAI and Gemini live repositories for browser
sessions. That refusal carries no code, so Nessie does not treat it as credits
running out; a call that meets it ends as before. Removing it is a Ledger
change. A cleaner phone path needs UOA to extend a live reservation (see the
reservation contract in `packages/billing-statement-protocol/src/voice-types.ts`).

The billing screen requests UOA credits protocol 1.4.0 and displays UOA's pending-reconciliation status beside the confirmed balance. That status does not turn client-reported voice counts into paid provider evidence.

Telephone Media Streams wire parsing and G.711/PCM conversion are bounded in
`api/src/services/voice/telephony/`. Their presence does not enable a number
or authorize a caller. A signed Twilio admission, one-use call binding, Ledger
provider session and durable call lifecycle must all precede live routing;
see [the telephone integration plan](../plans/2026-10-20-agent-telephone-voice.md).

An agent's About tab (Model → More options) chooses its telephone model and voice independently of
its text model and the existing device-call voice. The API reads Ledger's
authenticated `/v1/voice/models` discovery and accepts only an available
model/voice pair. Gemini and Inception are displayed as unavailable while
Ledger has no paid telephone transport for them. An unconfigured agent uses
the OpenAI `gpt-realtime-2.1`/`marin` default; Ledger still checks the model and
prepaid entitlement before a call may connect. Disabling a configured choice
blocks calls for that agent. Number call routing is controlled separately on
the number's page. Voice admission accepts an owned number in `setup` or
`active` when its voice capability, call permission, binding and paid grant
are valid. SMS sender readiness does not disable a separately enabled call.
Paused, suspended and released numbers cannot place or receive calls.

The personal number in Profile is UOA-owned. Nessie relays its pending,
verified and colleague-visibility state through a subject-bound UOA request.
The verification code is delivered by a dedicated prepaid SMS operation, with
no Clients conversation or transcript. A verified caller ID can receive a
five-minute UOA `registered_caller_id` admission for ordinary Personal
Assistant conversation and context. That lower-assurance call principal is
explicit; sensitive actions require stronger proof under their own policy.
Unknown external callers have no member authority.

### Phone calls over MCP

Use the selected team’s SMS directory to find a voice-enabled number. Team
managers place and transfer calls through the same prepaid admission as the Call
and Transfer buttons. Each call or transfer takes an E.164 destination and an
idempotency key. Keep the key when retrying the same request.

| Tool | Scope | What it does |
| --- | --- | --- |
| `nessie_clients_phone_call_list` | `clients_read` | Read recent calls the granting person can see in this team. |
| `nessie_clients_phone_call_history_get` | `clients_read` | Read a call’s status and assistant-generated text, available only to its participant. |
| `nessie_clients_phone_call_usage_get` | `clients_read` | Read monthly usage for a team the granting person manages. |
| `nessie_clients_phone_call_place` | `clients_send` | Place a prepaid call using the number’s configured responder and permitted destination. |
| `nessie_clients_phone_call_end` | `clients_write` | End a connected call in a team the granting person manages. |
| `nessie_clients_phone_call_transfer` | `clients_send` | Transfer a connected call after checking destination and remaining prepaid time. |

Set the answering agent or change ownership through the
[SMS number tools](../plans/clients-sms-implementation.md#running-an-sms-number-over-mcp).

### Telephone profile over MCP

These tools use the connected person’s UnlikeOtherAI profile. The verification
tool returns a link to the code form in **Your settings › Profile** and the time
the challenge expires. The person opens the link and types the code from the
SMS. Profile and MCP share the same verification rate limits.

| Tool | Scope | What it does |
| --- | --- | --- |
| `nessie_clients_telephone_profile_get` | `clients_read` | Reads the person’s number, pending number, verification status and visibility. |
| `nessie_clients_telephone_profile_set` | `clients_write` | Saves a number without verifying it, as Profile does when the team cannot send a code. |
| `nessie_clients_telephone_profile_verification_start` | `clients_send` | Stages the number in international format and sends a prepaid verification SMS. |
| `nessie_clients_telephone_profile_visibility_set` | `clients_write` | Sets visibility to private or to the team. |
| `nessie_clients_telephone_profile_remove` | `clients_write` | Removes the person’s telephone number. |

### Agent telephone voice over MCP

The voice tools use the permissions from the agent’s Settings page. A person
who can see the agent can read its choice. Saving requires edit access, and
only an organisation admin can set the Personal Assistant’s telephone voice.

| Tool | Scope | What it does |
| --- | --- | --- |
| `nessie_agent_telephone_models_list` | `agents_read` | Lists telephone models and voices available through Ledger. |
| `nessie_agent_telephone_voice_get` | `agents_read` | Reads the agent’s saved telephone voice choice. |
| `nessie_agent_telephone_voice_set` | `agents_write` | Saves a supported model and voice or disables the saved choice. |

Strict Ledger response and exact usage acknowledgements, including retained
Admin outbox reports, follow [protocol boundary verification](../testing/boundary-protocol-delivery.md).
