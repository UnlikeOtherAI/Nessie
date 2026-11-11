# Calling agents with voice

Authoritative standard, moved verbatim out of
the former `CLAUDE.md` so it is read when the work touches this area
rather than loaded into every session. `CLAUDE.md` carries the one-line
summary and points here; **this file is the rule**.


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
URLs on the configured public API origin, sets finite ring/call limits and
disables recording. An uncertain create is reconciled by the persisted intent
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
is retained for UOA billing recovery. The exact Twilio leg receives a finite
`TimeLimit` before audio starts. A real cutoff observation, live paid-call
reconciliation and invoice comparison remain acceptance gates.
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

- **For a Gemini voice, the API is a credential broker, not a media path.** `POST
  /api/voice/sessions` asks Ledger (`/v1/gemini/live-token`) for Google's
  one-use ephemeral `auth_tokens/…` credential, carrying `LEDGER_PROXY_TOKEN`
  plus signed `X-Nessie-Context` / `X-UOA-Delegation` through the same identity
  seam every Ledger call uses. The client then opens the *constrained*
  BidiGenerateContent socket itself and audio flows device↔Google. The app key
  never leaves the server; the ephemeral credential is the only one a client
  holds. Ledger requires signed UOA subject/org/team on a product-bound token,
  so on a signing deployment a caller with no linked UOA identity fails closed.
- **Text dictation is a separate, bounded paid request — never a browser
  provider call.** Every chat composer uses the same `getUserMedia` +
  AudioWorklet capture core to collect fixed mono 16 kHz LINEAR16 PCM locally.
  `POST /api/voice/transcriptions` accepts an ordinary session only (never the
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
  Cancel, Escape and unmount abort and invalidate the request as well as
  discarding the captured audio. Stop transcribes then
  inserts the text at the current cursor and does not send it. The control
  hard-stops by sample count at 55 seconds (the timer is only a secondary
  convenience), names live state for assistive technology, honours
  reduced motion, and its module-level recorder claim ensures two mounted
  composers cannot capture concurrently. The iOS/macOS microphone explanation
  names both dictation and calls.
- **`voice_installations` are server-minted.** Ledger reserves daily budget per
  device slot, so a client-chosen device id would let one account multiply
  those reservations; ids come from the row and per-user caps
  (`NESSIE_VOICE_MAX_INSTALLATIONS_PER_USER`,
  `NESSIE_VOICE_MAX_DAILY_MINTS_PER_USER`) bound them.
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
- **The voice and the manner are per-agent.** `Agent.voiceName` is one of the
  eight curated `GEMINI_LIVE_VOICES`; `Agent.speakingStyle` is the person's own
  words for how the agent talks. Both are set on the agent's page (the voice
  under Settings → Model and limits, the manner under Instructions → Manner),
  and both lists live once in `@nessie/schemas` — Google publishes no
  API enumerating Live voices, so the picker reads the constant and never an
  endpoint. `resolveVoiceName(agent.voiceName)` prefers the agent, then
  `NESSIE_VOICE_GEMINI_VOICE`, then `Charon`, validating each against that list
  because an unknown name fails Gemini's `setup`. The style reaches the typed
  system prompt and `setup.systemInstruction` through one
  `buildSpeakingStyleBlock`, at the same trust tier as the system prompt —
  it is agent configuration, not conversation. Browser calls use the agent
  selected by the authorized conversation; the native handoff still calls the
  Personal Assistant. Provider selection beyond the current Gemini Live
  broker is tracked in the [telephone voice plan](../plans/2026-10-20-agent-telephone-voice.md).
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

### Calls in the app with a Grok voice

An agent's call voice (About → Model → More options → **Voice**) can also be an
xAI Grok voice: `GROK_CALL_VOICES` in `@nessie/schemas` (Eve, Ara, Leo, Rex and
Sal on `grok-voice-3.0`), stored in `Agent.voiceName` beside the Gemini names.
The picker offers them only while Ledger's discovery lists that model with
`audio/pcm` for the selected team; a saved Grok voice that stops being offered
stays visible, marked unavailable, and its calls are refused with
`VOICE_PROVIDER_UNAVAILABLE` rather than silently spoken in another voice.

- **Nessie is the media path for these calls.** A browser sends
  `serverMedia: true` to `POST /api/voice/sessions`; for an agent with a Grok
  voice the answer is `ServerVoiceSessionSchema`, not a credential, and an `xai`
  `VoiceSession` row whose protocol 2 session id is its own id. The browser
  then opens `GET /api/voice/sessions/:id/media` (WebSocket) with its own
  bearer in `?token=`, renewed first so it outlives the call, and exchanges
  mono 16-bit 24 kHz PCM as binary frames plus the JSON control frames in
  `voice-server-media.ts`. The Personal Assistant's native hand-off does not
  send `serverMedia`, so it keeps a Gemini voice (`resolveVoiceName` reads only
  Gemini names); an agent conversation's call inside the app's web view
  streams like any browser.
- **One socket, one paid session.** The route claims the call's media slot
  once (`mediaAttachedAt`), opens Ledger's `/v1/voice/xai/session` with the
  caller's UOA delegation pinned to the call's team
  (`voiceSessionBillingContext`), and runs the phone bridge,
  `createLedgerTelephoneBridge` with `audio/pcm`: acoustic turn detection,
  playback `mark`/`played` cursors and interruption. A person who speaks twice
  while a response or tool is still running is one longer next turn, up to the
  detector's 30-second ceiling. Ledger meters the relayed minutes; there are no
  client usage reports. The caller is re-verified before each tool and every
  15 seconds, and the call ends when that access does.
- **Tools are declared once.** A Ledger session takes its tools in its first
  frame, so these calls cannot browse `tool_catalog`: they load the voice
  catalog's `web_search` and `conversation_history` (with
  `system_tool_feedback`) through the same catalog receipt and run them
  through `runVoiceToolCall`. `pa_send` posts through `sendVoiceHandoff`, the
  path the Gemini route uses, and, with no way to inject a later turn, waits up
  to 25 seconds for the answer; `pa_reply` reads one that arrived later.
- **Nessie writes the record.** When the session closes, however it closes,
  the media route writes the call's one record from the agent's relayed speech
  (`recordVoiceCall`, the same writer and compaction as the client route);
  `/transcript` refuses these calls. The person's own words are not
  transcribed, because Ledger admits no metered xAI transcription.
- **Limits.** Ledger allows 900 seconds and 32 responses per session, and four
  concurrent server-owned sessions per Ledger token, shared by phone calls and
  these calls.
- **Checks.** `api/test/server-voice-call.test.ts` (admission, the one media
  claim, declarations, the record slot), `api/test/telephone-ledger-bridge.test.ts`
  (PCM sizing, cursors, combined turns) and `admin/test/server-voice-call.test.ts`
  (the browser's stream, `played` marks, talk-over and hang-up) run in the
  ordinary `test` tasks; the local `test:e2e:agent-setup` journey's `callVoice`
  case covers the picker. A live call needs Ledger's xAI credential and the
  team's `realtime-session` grant, which the fixtures do not stand in for.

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
prepaid entitlement before a call may connect.
xAI Grok (`grok-voice-3.0`, voices `eve`, `ara`, `leo`, `rex`, `sal`) is the
second provider: its discovery entry lists `formats` instead of an output-token
cap because Ledger meters it by the audio minutes it relays, and the call runs
over `/v1/voice/xai/session` with the same protocol 2 frames and the same
bridge (`createLedgerTelephoneBridge`, 8 kHz μ-law on a phone line).
`parseVoiceDiscovery` keeps every entry this release speaks and skips the rest,
so a provider Ledger adds later can never hide the ones already offered; the
API, paid admission and the Settings picker all read discovery through it or
through an equally tolerant schema. Disabling a configured choice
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

Strict Ledger response and exact usage acknowledgements, including retained
Admin outbox reports, follow [protocol boundary verification](../testing/boundary-protocol-delivery.md).
