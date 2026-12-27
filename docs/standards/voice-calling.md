# Calling agents with voice

**Scope:** Browser/native live calls (Fish Audio Live 3, OpenAI `gpt-live-1.1`, Google `gemini-4-live`), Twilio/UOA telephone calls, dictation, voice credentials, and voice MCP tools.
**Gate:** `test:voice-provider`, `test:voice-intent` (`@nessie/team-admin`, exclusive migrated `DATABASE_URL`); refs [voice-authority.md](../testing/voice-authority.md), [boundary-protocol-delivery.md](../testing/boundary-protocol-delivery.md), [team-client-followup.md](../testing/team-client-followup.md).

## Transports and browser/native calls

- **Single call control:** Channel header button starts live voice call in agent conversation/DM, or provider-linked meeting in shared room's General thread. Target is an admitted `(agent, thread)` pair in selected team (client cannot swap thread post-mint; PA no-target route remains valid). Web search, compaction, files, and realtime cards use admitted agent kind + real channel visibility.
- **Seeded history:** Read with caller's selected-team permissions + author directory as role-preserving turns (never inside `setup.systemInstruction`). Keep small (Gemini Live re-bills accumulated context per turn).
- **Voice & style:** `Agent.voiceName` selects Fish preset (12 presets), OpenAI (`gpt-live-1.1`, default `marin`), or Google (`gemini-4-live`, default `Charon`), shared from `@nessie/schemas`. `Agent.speakingStyle` enters typed system prompt + live voice instruction via `buildSpeakingStyleBlock` (system-prompt trust tier).
- **Fish Audio Live 3:** Preferred when browser advertises `supportsFish` and agent has no saved provider-specific voice (checks Ledger `POST /v1/fish/call-availability`; `NESSIE_VOICE_PROVIDER=fish` requires Fish; failed mint never falls back to another provider). `POST /v1/fish/live-token` returns 1 origin-bound token (60s window) for `wss://api.fish.audio/v1/duplex/converse` (bearer subprotocol; 16 kHz PCM up, 24 kHz down; `session.start.voice.reference_id` for preset). Final caller turns enter normal message route; spoken prefix recorded; Ledger reconciles usage. Reconnect requires a new call.
- **Native iOS/Android calls:** Send `supportsFish: true`, WebRTC offer, no provider (unused offer dropped before audio; Fish reports no usage). OpenAI WebRTC uses `oai-events` + Nessie control socket (`transcript.batch`, `delegation.request`, `usage.report`), renewing 1 min pre-expiry (lost connection retried up to 30s).
  - iOS: `OpenAiLiveClient`, `OpenAiPeer`, `OpenAiLiveProtocol` (`nessie-voice-call`; CallKit owns manual audio). Android: `OpenAiCall`, `OpenAiPeer`, `OpenAiProtocol` (`nessie-chat`; `VoiceAudio` holds focus/comm mode).
  - Disable WebRTC logging and scrub peer errors (never log SDP offers/answers). Pin `WebRTC-SDK` / `io.github.webrtc-sdk:android` at `144.7559.15` (uncompressed: 11.9 MB iOS arm64, 12.1 MB arm64-v8a, 6.8 MB armeabi-v7a; bump with `mobile/test/ios-module/WebRtcStandIn.swift`). Legacy apps without offer receive `VOICE_SDP_REQUIRED` and fall back to `gemini`.
- **OpenAI `gpt-live-1.1` (`openai-webrtc`):** SDP offer via `POST /api/v1/messaging/voice/sessions` (or `POST .../sessions/:sessionId/webrtc`) → Ledger `POST /v1/voice/openai/live-sessions` → OpenAI `POST /v1/live/sessions` (`delegation: { type: "client" }`, `store: false`), returns `sdpAnswer`. Zero OpenAI credentials reach browser; no server sideband. `session.delegation.created` triggers transcript flush + `delegation.request` on control WS → idempotent `VoiceToolCall` keyed by `delegationId` → `session.commentary.append` (`delegation_id`).
- **Google `gemini-4-live` (`gemini-websocket`):** `POST /api/v1/messaging/voice/sessions` (`provider: 'gemini'`) brokers Ledger `/v1/gemini/live-token` (`LEDGER_PROXY_TOKEN`, signed `X-Nessie-Context`/`X-UOA-Delegation`; fails closed without linked UOA identity) for ephemeral `auth_tokens/…`. Single-use `v1beta` token (`uses: 1`, ~45s start, 15m expiry) locked via `bidiGenerateContentSetup` + `fieldMask`. Wait ≤15s for setup ack before mic frames; clear playback on interrupt. Keep `accessToken` in closure memory; redact `access_token`/`token`/`key` via `redactRequestLogUrl`/`redactVoiceUrlSecrets`. Function calls go via WS `tool.request` or HTTP `/tool-call` (`providerCallId`).
- **Control WebSocket:** `/api/v1/messaging/voice/sessions/:sessionId/stream` (thread readers in selected team only; rechecks credential on actions/polling and status on live actions). JSON control frames only (`RAW_AUDIO_FORBIDDEN` rejects binary/audio fields). Numbered acked `transcript.batch`/`transcript.ack` mark interrupted calls `metadata.voiceCall.partial = true` (`-partial.md`). **Back to chat** (`VoiceCallDialog.tsx`) preserves call.
- **Sessions & billing:** `voice_installations` are server-minted (cap `NESSIE_VOICE_MAX_INSTALLATIONS_PER_USER`). One `voice_sessions` row spans credential `/rotate` calls (UOA tuple captured at mint; usage reports pin Ledger credential generation so replays target same generation; permanent failure isolates that call; storage refusal ends browser call; native persists pending metadata/seq across death). Client usage is telemetry, never verified billing.
- **Call record & compaction:** `POST …/transcript` conditionally flips `active → ended` (dedupes retries/tabs) and writes 1 `assistant` message (never `user`, which would wake PA via `resolvePersonalAssistantDecisions`) + `.md` attachment via `FileService`. `api/src/services/voice/voice-compaction.ts` summarizes untrusted delimited transcript (fails open to verbatim); `metadata.voiceCall.compacted` picks card copy; **Full transcript** opens in shared `Dialog` (never navigating `blob:` link).
- **Tools, `pa_send` & replay:** `pa_send` posts normal user message via voice-scoped `…/pa-send` and polls `…/replies` (thread fixed server-side; `deliverCreatedMessage` in `api/src/services/message-delivery.ts` handles post-commit fan-out; acks `working` immediately; Gemini `Idempotency-Key` = call id). Initial setup declares `tool_catalog`; list/open/load/release serializes on session row + reconnects with resumption handle and revision (strip JSON Schema `additionalProperties` for Gemini). Claim tool call before effect by `(providerCallId, toolName, canonicalArgHash)`; unresolved claim reports pending and never re-executes. `maxToolCalls`/`maxDurationMs` are advisory only.

## Text dictation

- Shared `getUserMedia` + AudioWorklet captures mono 16 kHz LINEAR16 PCM (≤1h hard-stop by sample count; module-level recorder claim prevents dual capture).
- Segment rule: close at ≥15s after 0.5s <1% full scale; at 30s split at centre of quietest 20ms window in last 5s (latest on tie; zero sample loss). Sequential paid requests (≤40/10m continuous; defaults 60/acct, 90/IP per 10m). Fail dictation if request fails or 2 segments queue.
- `POST /api/v1/messaging/voice/transcriptions` (ordinary session only, never device/call cred; 45s timeout) → Ledger `/v1/google-speech/transcriptions` (reserves 55s non-data-logging list-price estimate; settles `totalBilledTime` or PCM duration; never labelled provider actual; post-dispatch failure never auto-retried; Ledger stores hash/state/requestId/seconds/entry ref only, owns egress-IP-restricted Google key).
- Modifies draft only (blocks Send; preserves text/mentions/files/cursor; Cancel/Escape/hidden/unmount abort and discard; Stop transcribes tail and inserts without sending).

## Scope retirement and device credentials

- Browser installation refs, usage queues, and transcripts namespace by `(API origin, human, org, team)`; team switch retires call, stops drains, keeps transcript in original namespace.
- Native calls retire with session generation (`ChatVoiceProvisioner.retire`, `AgentCalls.retire`, via `retireScope`); late credentials start nothing; ended call delivers final usage/words silently.
- `VoiceDeviceCredential.uoaIdentity` stores provisioning subject, UOA org, team, token version (carried unchanged on rotation; bound legacy creds without proof must re-provision). Each request verifies live UOA role + explicit selected-team membership (org owner alone grants no sibling-team access). Outage → `503 UOA_AUTHORIZATION_UNAVAILABLE`; revocation → `401 VOICE_CREDENTIAL_REVOKED`. Reply lanes pass selected team, admitted actor, and identity display reader into disclosure reader.

## Telephone (Twilio + UOA)

- **Number binding & UI:** `PhoneVoiceBinding` (keyed to `SmsAllocation`, own revision) verifies Twilio owned-number voice flag. Calls selector toggles Texts only vs responder (UOA grant + Twilio `VoiceUrl`, separate from SMS responder; reassigning personal number turns calls off, retires grant, clears `VoiceUrl`). Incomplete provider edit retries with current revision. `setup` or `active` numbers with valid voice capability/permission/binding/grant admit calls (paused/suspended/released refused).
- **Destinations & history:** Outbound calls and human transfers refuse any Nessie-owned number (checked pre-intent and pre-dial; released numbers allowed; refusal hides owner). Number detail owns Calls view (domestic place/state/end/transfer; `GET …/telephone/calls?numberId=` narrows to that number before the newest 50 are taken); participant-only saved agent speech labelled as generated text (not recording/caller transcript). **Profile → My calls** reuses view. **Admin → Phone numbers → Calls** shows monthly usage by UOA subject (managers only; live UOA roster supplies names; terminal `CallDuration` rounded per leg; missing duration/settlement stays unknown/pending).
- **Intents & provider:** `PhoneCall` + sequenced `PhoneCallEvent`; signed status webhook only updates existing intent, never moves terminal call back to ringing, and requires matching stored `From`/`To`. Twilio adapter (`api.dublin.ie1.twilio.com` for IE1): fixed callbacks on public API origin, finite ring timeout, `TimeLimit` = prepaid reservation (max `TWILIO_MAX_CALL_SECONDS` 14,400), recording disabled. Verify/enable domestic low-risk Dialing Permission (rechecked pre-`Calls.create`; per-number country check still blocks international incl. shared E.164 codes).
- **Prepaid claims & dispatch:** `claimOutboundPhoneCall` requires prepaid UOA reservation, selected-team authority, current binding, Ledger-verified model/voice; immutable snapshot per idempotency key. UOA Voice billing client uses `NESSIE_UOA_VOICE_RUNTIME_APP_KEY` (grants use live billing manager + customer lifecycle key). Separate durable `dispatchState` claim: uncertain `Calls.create` is non-retryable (signed callback attaches `CallSid`; disagreeing `CallSid` flags identity conflict).
- **Answer webhook:** Signed `/api/voice/telephone/answer` verifies account, `CallSid`, immutable From/To, UOA grant/quote/tariff/reservation, Ledger entitlement; issues 90s media lease nonce (same nonce on retry; first stream claims under row lock; live UOA admission checked at claim; `registered_caller_id` = 5-min assurance, never browser login or private mutations).
- **Media WS:** Registered `/realtime/twilio/media/` WS verifies Twilio signature vs fixed public WSS URL, claims call before opening Ledger OpenAI PCMU session, tracks mark acks for interruption, bounds frames/congestion, keeps start/stop evidence. Wire parsing in `api/src/services/voice/telephony/` ([plan](../plans/2026-10-20-agent-telephone-voice.md)).
- **Session chaining:** Ledger caps 1 protocol-2 session at `LEDGER_SESSION_MAX_RESPONSES` (32) and `LEDGER_SESSION_MAX_SECONDS` (900). Bridge closes session, awaits receipt, opens successor segment (freshly signed/admitted; ≤100 items / 256 KiB seeded w/ agent speech + tool results, no re-greet, no caller transcript). Admitted owner/member may seed own private thread (guests/outbound recipients get none). Tools: public web search + own older conversation (rechecks UOA admission). Model selection in About → Model → More options via Ledger `/v1/voice/models` (default `gpt-realtime-2.1`/`marin`; Gemini/Inception unavailable).
- **Personal number:** UOA-owned pending/verified/colleague-visibility state relayed via subject-bound request; dedicated prepaid SMS code (no Clients convo/transcript).

## What ends a call

No count or duration cap ends a call; only hangup, exhausted credits, or the guards below do.

- **Phone calls:** Grant requests `PHONE_CALL_MAX_SECONDS` (14,400s; replaces older 240s grant per direction; outbound never drops inbound grant; UOA `BillingVoiceReservation` is unique per `CallSid` with no rolling extensions). `reservePhoneCallTime` tries rungs `14400 → 3600 → 900 → 240` under call row lock, stepping down on `BILLING_VOICE_INSUFFICIENT_CREDITS` (marks `creditLimited`) or UOA 503 policy cap. At T−60s plays 3 beeps after current sentence; at T−20s interrupts + opens 1-response Ledger session with `telephoneFarewellInstructions` (model says goodbye in call language), hangs up, records `endedFor` (`credits_exhausted` | `time_limit`). Human transfer reserves parent's remaining time.
- **Browser/app calls:** Session-by-session (≤30m OpenAI, ≤15m Gemini); renew at T−60s. Ledger `PREPAID_CREDIT_EXHAUSTED` → `402 VOICE_CREDITS_EXHAUSTED`: 3 beeps at T−60s, retry at T−35s (top-up continues), goodbye at T−20s, hang up with `endedFor: credits_exhausted`. Transient errors (network/5xx/429) retry every 5s. Native clients localize refusals by code.
- **Remaining guards:** Simultaneous calls (2/person, 5/team for browser/app; 1/phone voice grant), provider session lifetimes (renewed), Twilio 14,400s cap, UOA authority recheck every 15s (admission expiry is not a deadline), 1,024 output tokens/telephone reply (30s caller speech turn cap; neither ends call).
- **Outside Nessie:** Ledger returns bare 402 (no code, not treated as `credits_exhausted`) when `TokenService.dailyBudget` (`PROXY_TOKEN_USER_DAILY_QUOTA_USD`, $5 default) depletes in `services/openai-voice-authority.ts` or browser live repos. Rolling phone extension requires UOA support (`packages/billing-statement-protocol/src/voice-types.ts`). Billing UI requests UOA credits protocol `1.4.0` and displays pending reconciliation separately.

## Phone calls over MCP

Use team SMS directory ([SMS number tools](../plans/clients-sms-implementation.md#running-an-sms-number-over-mcp)); E.164 destination + idempotency key (reuse on retry).

| Tool | Scope | Action |
| --- | --- | --- |
| `nessie_clients_phone_call_list` | `clients_read` | List recent calls visible in team, or one number's (`numberId`). |
| `nessie_clients_phone_call_history_get` | `clients_read` | Call status + assistant-generated text (participant only). |
| `nessie_clients_phone_call_usage_get` | `clients_read` | Monthly usage (team managers only). |
| `nessie_clients_phone_call_place` | `clients_send` | Place prepaid call via number's responder. |
| `nessie_clients_phone_call_end` | `clients_write` | End connected call (team managers only). |
| `nessie_clients_phone_call_transfer` | `clients_send` | Transfer connected call (checks dest + remaining prepaid time). |

## Telephone profile over MCP

Uses connected person's UOA profile; shares verification rate limits with **Your settings › Profile**.

| Tool | Scope | Action |
| --- | --- | --- |
| `nessie_clients_telephone_profile_get` | `clients_read` | Read number, pending number, verification status, visibility. |
| `nessie_clients_telephone_profile_set` | `clients_write` | Save number without verifying. |
| `nessie_clients_telephone_profile_verification_start` | `clients_send` | Stage international number, send prepaid verification SMS; returns Profile form link + expiry. |
| `nessie_clients_telephone_profile_visibility_set` | `clients_write` | Set visibility (private or team). |
| `nessie_clients_telephone_profile_remove` | `clients_write` | Remove telephone number. |

## Agent telephone voice over MCP

Matches agent Settings permissions (PA telephone voice = org admin only).

| Tool | Scope | Action |
| --- | --- | --- |
| `nessie_agent_telephone_models_list` | `agents_read` | List Ledger-available telephone models and voices. |
| `nessie_agent_telephone_voice_get` | `agents_read` | Read agent's saved telephone voice choice. |
| `nessie_agent_telephone_voice_set` | `agents_write` | Save supported model/voice or disable saved choice. |
