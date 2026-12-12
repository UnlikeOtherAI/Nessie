import { z } from 'zod'

/**
 * Contracts for calling the Personal Assistant with live voice.
 *
 * The server brokers a one-use Gemini Live credential from Ledger and hands
 * the client everything it needs to open the socket itself: audio flows
 * device↔Google, and the deployment's `LEDGER_PROXY_TOKEN` never leaves the
 * server. Spec: `docs/plans/2026-09-02-gemini-voice-calling/overview.md`.
 */

/**
 * Whether this deployment can place voice calls at all.
 *
 * Voice needs Ledger configured to broker Google's ephemeral credential, and
 * a self-hosted instance without it has no way to make a call. The client asks
 * before offering the control, so an unconfigured deployment shows no call
 * button rather than one that always fails.
 *
 * Deliberately only reports *configuration*, not entitlement: whether the
 * deployment's Ledger key carries the right grants is knowable only by asking
 * Ledger, and that is a fixable ops state which deserves a visible, explained
 * failure rather than a silently hidden button.
 */
export const VoiceCapabilitySchema = z.object({
  available: z.boolean(),
})
export type VoiceCapability = z.infer<typeof VoiceCapabilitySchema>

export const VOICE_PROVIDERS = ['fish', 'openai', 'gemini'] as const
export const VoiceProviderSchema = z.enum(VOICE_PROVIDERS)
export type VoiceProvider = z.infer<typeof VoiceProviderSchema>

export const OPENAI_DEFAULT_MODEL = 'gpt-live-1.1'
export const GEMINI_DEFAULT_MODEL = 'gemini-4-live'

/** Fish Duplex expects the Voice Library reference ID in session.start. */
export const FISH_LIVE_VOICES = [
  { name: 'Clara', referenceId: '1c8ce946e6c847e6a3b32a88cce2a1e4' },
  { name: 'Nora', referenceId: 'ea43bb2019214265a675f69fe4bcc14e' },
  { name: 'Owen', referenceId: 'a47bfeff3bc1493cb92a04c8fe4eb762' },
  { name: 'Marco', referenceId: 'b905eff67d954eb7bbe0754e6e62b3ea' },
  { name: 'Milo', referenceId: 'f022291776c7474eb71403c454142ba6' },
  { name: 'Jonah', referenceId: 'c2bc3b0c9c7943f3a49e5b7cdb730792' },
  { name: 'Harper', referenceId: '95df3b76803249da8b36795a55e9a535' },
  { name: 'Patricia', referenceId: 'c4e84d4cd97b4153bcd78560460f1c61' },
  { name: 'Maddie', referenceId: '90f9c20fa030430c85ddf3b6608ed1ad' },
  { name: 'Ethan', referenceId: '283c705d24334216964ff9ec67c6b987' },
  { name: 'Tyler', referenceId: '6b352181d9064977b3ec46de5cf01b39' },
  { name: 'Brianna', referenceId: 'd50f7dccfb994c238f639be665dc325b' },
] as const

export const findFishLiveVoice = (name?: string | null) => FISH_LIVE_VOICES.find(voice => voice.name === name)

/**
 * OpenAI GPT-Live / Realtime voices offered when configuring an agent.
 *
 * `marin` is OpenAI's default across Live and Realtime sessions.
 */
export const GPT_LIVE_VOICES = [
  { name: 'marin', description: 'Natural and conversational. The default.' },
  { name: 'cedar', description: 'Calm, grounded, and steady.' },
  { name: 'pearl', description: 'Warm and natural.' },
  { name: 'quartz', description: 'Clear and natural.' },
  { name: 'ripple', description: 'Light and brisk.' },
  { name: 'halo', description: 'Measured and polite.' },
  { name: 'vesper', description: 'Calm and assured.' },
  { name: 'willow', description: 'Warm and fluent.' },
  { name: 'stone', description: 'Steady and concise.' },
  { name: 'gleam', description: 'Bright and friendly.' },
  { name: 'meridian', description: 'Balanced and articulate.' },
  { name: 'sage', description: 'Clear, measured, and thoughtful.' },
  { name: 'coral', description: 'Warm, expressive, and approachable.' },
  { name: 'ash', description: 'Direct, crisp, and focused.' },
  { name: 'verse', description: 'Bright, lively, and articulate.' },
  { name: 'ballad', description: 'Soft, gentle, and unhurried.' },
  { name: 'alloy', description: 'Neutral and even across topics.' },
  { name: 'echo', description: 'Deep, calm, and resonant.' },
  { name: 'shimmer', description: 'Light, clear, and upbeat.' },
] as const

export const OPENAI_REALTIME_VOICES = GPT_LIVE_VOICES
export const DEFAULT_OPENAI_VOICE_NAME = 'marin'

export const OpenAiVoiceNameSchema = z.enum([
  'marin', 'cedar', 'pearl', 'quartz', 'ripple', 'halo', 'vesper', 'willow',
  'stone', 'gleam', 'meridian', 'sage', 'coral', 'ash', 'verse', 'ballad',
  'alloy', 'echo', 'shimmer',
])
export type OpenAiVoiceName = z.infer<typeof OpenAiVoiceNameSchema>

export const LEGACY_GEMINI_TO_OPENAI_VOICE: Record<
  'Charon' | 'Puck' | 'Kore' | 'Fenrir' | 'Aoede' | 'Leda' | 'Orus' | 'Zephyr',
  OpenAiVoiceName
> = {
  Charon: 'cedar',
  Puck: 'ash',
  Kore: 'marin',
  Fenrir: 'echo',
  Aoede: 'coral',
  Leda: 'ballad',
  Orus: 'sage',
  Zephyr: 'verse',
}

/**
 * Gemini Live voices (`gemini-4-live` and earlier Gemini Live models).
 */
export const GEMINI_LIVE_VOICES = [
  { name: 'Charon', description: 'Low and even. The default.' },
  { name: 'Puck', description: 'Brighter and quicker.' },
  { name: 'Kore', description: 'Warm, unhurried.' },
  { name: 'Fenrir', description: 'Deep, deliberate.' },
  { name: 'Aoede', description: 'Light and airy.' },
  { name: 'Leda', description: 'Soft, close.' },
  { name: 'Orus', description: 'Firm and clear.' },
  { name: 'Zephyr', description: 'Crisp and energetic.' },
] as const

export const VOICE_NAMES = [
  ...FISH_LIVE_VOICES.map((voice) => voice.name),
  ...GPT_LIVE_VOICES.map((voice) => voice.name),
  ...GEMINI_LIVE_VOICES.map((voice) => voice.name),
] as const
export const DEFAULT_VOICE_NAME = 'Charon'

/** A voice an agent may be assigned across the supported call providers. */
export const VoiceNameSchema = z.enum([
  'marin', 'cedar', 'pearl', 'quartz', 'ripple', 'halo', 'vesper', 'willow',
  'stone', 'gleam', 'meridian', 'sage', 'coral', 'ash', 'verse', 'ballad',
  'alloy', 'echo', 'shimmer',
  'Charon', 'Puck', 'Kore', 'Fenrir', 'Aoede', 'Leda', 'Orus', 'Zephyr',
  ...FISH_LIVE_VOICES.map(voice => voice.name),
])
export type VoiceName = z.infer<typeof VoiceNameSchema>

export const VoiceOptionSchema = z.object({
  name: VoiceNameSchema,
  description: z.string().min(1),
})
export type VoiceOption = z.infer<typeof VoiceOptionSchema>

/**
 * One tool call the model made, dispatched server-side.
 *
 * `providerCallId` is Gemini's own id for the call and is the idempotency
 * key: a retry replays the stored result, and a replay carrying different
 * arguments is refused rather than served from cache.
 */
export const VoiceToolCallRequestSchema = z
  .object({
    providerCallId: z.string().min(1).max(200),
    name: z.string().min(1).max(120),
    args: z.record(z.string(), z.unknown()),
  })
  .strict()
export type VoiceToolCallRequest = z.infer<typeof VoiceToolCallRequestSchema>

export const VoiceToolCallResponseSchema = z.object({
  /** Handed back to the model verbatim as the function response. */
  result: z.record(z.string(), z.unknown()),
  /** True when this was a retry answered from the stored result. */
  replayed: z.boolean(),
  /** A provider-setup adapter, kept out of the model-visible function result. */
  catalog: z.object({ revision: z.string(), sequence: z.number().int().nonnegative(),
    functionDeclarations: z.array(z.record(z.string(), z.unknown())) }).optional(),
})
export type VoiceToolCallResponse = z.infer<typeof VoiceToolCallResponseSchema>

export const VoiceInstallationPlatformSchema = z.enum(['web', 'ios', 'android'])
export type VoiceInstallationPlatform = z.infer<typeof VoiceInstallationPlatformSchema>

/**
 * Body for `POST /api/v1/messaging/voice/installations` — registers this browser or app.
 *
 * Deliberately carries no client-chosen identifier: Ledger reserves budget per
 * device slot, so a client that could name its own device could mint unlimited
 * slots. The id in the response is server-minted, and per-user caps are
 * enforced against it.
 */
export const RegisterVoiceInstallationRequestSchema = z
  .object({
    platform: VoiceInstallationPlatformSchema,
    label: z.string().min(1).max(120).optional(),
  })
  .strict()
export type RegisterVoiceInstallationRequest = z.infer<
  typeof RegisterVoiceInstallationRequestSchema
>

export const VoiceInstallationRecordSchema = z.object({
  id: z.string().uuid(),
  platform: VoiceInstallationPlatformSchema,
  label: z.string().min(1).optional(),
  lastSeenAt: z.string().min(1),
  createdAt: z.string().min(1),
})
export type VoiceInstallationRecord = z.infer<typeof VoiceInstallationRecordSchema>

/** Body for `POST /api/v1/messaging/voice/sessions` — starts one call. */
export const StartVoiceSessionRequestSchema = z
  .object({
    installationId: z.string().uuid(),
    agentId: z.string().uuid().optional(),
    threadId: z.string().uuid().optional(),
    provider: VoiceProviderSchema.optional(),
    supportsFish: z.boolean().optional(),
    sdp: z.string().min(1).max(65_536).optional(),
  })
  .strict()
  .refine((value) => Boolean(value.agentId) === Boolean(value.threadId), {
    message: 'Agent and conversation must be selected together.',
  })
export type StartVoiceSessionRequest = z.infer<typeof StartVoiceSessionRequestSchema>

/**
 * One short dictation request. The client owns no provider setting: it sends
 * only fixed-format PCM and a structural browser locale; Nessie and Ledger set
 * the Google recognition configuration.
 */
export const VoiceDictationRequestSchema = z.object({
  idempotencyKey: z.string().uuid(),
  audioBase64: z.string().min(4).max(2_400_000),
  locale: z.string().min(2).max(35).optional(),
}).strict()
export type VoiceDictationRequest = z.infer<typeof VoiceDictationRequestSchema>

export const VoiceDictationResponseSchema = z.object({
  transcript: z.string(),
})
export type VoiceDictationResponse = z.infer<typeof VoiceDictationResponseSchema>

/**
 * One seeded conversation turn.
 *
 * `model` is Gemini's name for the assistant role. Seeded history is sent as
 * role-bearing turns rather than folded into the system instruction, so
 * nothing anyone typed in the DM is promoted to instruction authority.
 */
export const VoiceSeedTurnSchema = z.object({
  role: z.enum(['user', 'model']),
  text: z.string().min(1),
})
export type VoiceSeedTurn = z.infer<typeof VoiceSeedTurnSchema>

/** Server-enforced ceilings for one call. */
export const VoiceSessionLimitsSchema = z.object({
  maxDurationMs: z.number().int().positive(),
  maxToolCalls: z.number().int().nonnegative(),
})
export type VoiceSessionLimits = z.infer<typeof VoiceSessionLimitsSchema>

/**
 * Which live transport runs this voice session.
 *
 * `openai-webrtc` uses a Ledger-minted single-use intermediary token (`ovt1_...`)
 * redeemed for a WebRTC SDP answer while Ledger's sideband meters provider usage;
 * `gemini-websocket` preserves the legacy Gemini BidiGenerateContent path.
 */
export const VoiceSessionTransportSchema = z.enum(['openai-webrtc', 'gemini-websocket', 'fish-websocket'])
export type VoiceSessionTransport = z.infer<typeof VoiceSessionTransportSchema>

/**
 * Everything a client needs to open and run one call.
 *
 * For OpenAI GPT-Live WebRTC (`openai-webrtc`), Nessie/Ledger exchanges the
 * browser's SDP offer via `POST /v1/live/sessions` and returns `sdpAnswer`
 * with NO OpenAI credential (`accessToken: ''`).
 * For Gemini Live WebSocket (`gemini-websocket`), `accessToken` is Google's
 * ephemeral `uses: 1` `auth_tokens/...` credential locked to model and config.
 */
export const VoiceSessionCredentialSchema = z.object({
  voiceSessionId: z.string().uuid(),
  ledgerSessionId: z.string().min(1),
  provider: VoiceProviderSchema.default('gemini'),
  transport: VoiceSessionTransportSchema.default('gemini-websocket'),
  accessToken: z.string(),
  websocketUrl: z.string(),
  sdpAnswer: z.string().min(1).optional(),
  streamPath: z.string().min(1).default(''),
  model: z.string().min(1),
  /** When the credential/session expires; client rotates before this. */
  expiresAt: z.string().min(1),
  /** The new-session window — Ledger allows ~45 seconds. */
  newSessionExpiresAt: z.string().min(1),
  voiceName: z.string().min(1),
  systemInstruction: z.string().min(1),
  seedTurns: z.array(VoiceSeedTurnSchema),
  functionDeclarations: z.array(z.record(z.string(), z.unknown())),
  catalogRevision: z.string(),
  catalogSequence: z.number().int().nonnegative(),
  limits: VoiceSessionLimitsSchema,
  channelId: z.string().uuid(),
  threadId: z.string().uuid(),
  agentId: z.string().uuid(),
  agentName: z.string().min(1),
})
export type VoiceSessionCredential = z.infer<typeof VoiceSessionCredentialSchema>

/**
 * Credential-only payload for `POST /api/v1/messaging/voice/sessions/:id/rotate`.
 *
 * Rotation replaces the provider credential or WebRTC session for the *same* call:
 * the voice session id, its seeded context, and its transcript slot all survive.
 */
export const RotateVoiceSessionRequestSchema = z
  .object({
    sdp: z.string().min(1).max(65_536).optional(),
  })
  .strict()
export type RotateVoiceSessionRequest = z.infer<typeof RotateVoiceSessionRequestSchema>

export const VoiceSessionRotationSchema = VoiceSessionCredentialSchema.pick({
  accessToken: true,
  expiresAt: true,
  model: true,
  newSessionExpiresAt: true,
  provider: true,
  sdpAnswer: true,
  streamPath: true,
  transport: true,
  voiceSessionId: true,
  ledgerSessionId: true,
  websocketUrl: true,
}).extend({
  catalogRevision: z.string(),
  catalogSequence: z.number().int().nonnegative(),
  functionDeclarations: z.array(z.record(z.string(), z.unknown())),
})
export type VoiceSessionRotation = z.infer<typeof VoiceSessionRotationSchema>

/** Body for `POST /api/v1/messaging/voice/sessions/:id/webrtc` — exchanges a browser SDP offer on an active OpenAI session. */
export const ConnectVoiceWebrtcRequestSchema = z
  .object({
    sdp: z.string().min(1).max(65_536),
  })
  .strict()
export type ConnectVoiceWebrtcRequest = z.infer<typeof ConnectVoiceWebrtcRequestSchema>

export const ConnectVoiceWebrtcResponseSchema = z.object({
  sdp: z.string().min(1),
})
export type ConnectVoiceWebrtcResponse = z.infer<typeof ConnectVoiceWebrtcResponseSchema>

/** Per-modality token counts, exactly as Gemini reports them. */
const ModalityCountsSchema = z.record(z.string(), z.number().int().nonnegative())

/**
 * One turn's usage, relayed verbatim to Ledger.
 *
 * Gemini re-bills the accumulated context on every turn, so each report is a
 * cumulative snapshot rather than a delta — the field names mirror Google's
 * `usageMetadata` so nothing is reinterpreted on the way through.
 */
export const VoiceUsageSnapshotSchema = z.object({
  promptTokens: z.number().int().nonnegative(),
  cachedPromptTokens: z.number().int().nonnegative(),
  responseTokens: z.number().int().nonnegative(),
  toolUsePromptTokens: z.number().int().nonnegative(),
  thoughtTokens: z.number().int().nonnegative(),
  totalTokens: z.number().int().nonnegative(),
  inputModalities: ModalityCountsSchema,
  cachedModalities: ModalityCountsSchema,
  outputModalities: ModalityCountsSchema,
  toolUsePromptModalities: ModalityCountsSchema,
})
export type VoiceUsageSnapshot = z.infer<typeof VoiceUsageSnapshotSchema>

/** Body for `POST /api/v1/messaging/voice/sessions/:id/usage`. */
export const ReportVoiceUsageRequestSchema = z
  .object({
    sequence: z.number().int().positive(),
    // Older installed clients did not pin a credential generation. The API
    // resolves those reports only while the call has exactly one generation.
    ledgerSessionId: z.string().min(1).optional(),
    model: z.string().min(1),
    usage: VoiceUsageSnapshotSchema.nullable(),
    complete: z.boolean().optional(),
  })
  .strict()
export type ReportVoiceUsageRequest = z.infer<typeof ReportVoiceUsageRequestSchema>

export const ReportVoiceUsageResponseSchema = z.object({
  acceptedSequence: z.number().int().nonnegative(),
  duplicate: z.boolean(),
  complete: z.boolean(),
})
export type ReportVoiceUsageResponse = z.infer<typeof ReportVoiceUsageResponseSchema>

/** One spoken line, as the client heard it. */
export const VoiceTranscriptLineSchema = z.object({
  speaker: z.enum(['user', 'assistant']),
  text: z.string().min(1).max(4_000),
  /** Milliseconds since the call started. */
  atMs: z.number().int().nonnegative(),
})
export type VoiceTranscriptLine = z.infer<typeof VoiceTranscriptLineSchema>

/**
 * Body for `POST /api/v1/messaging/voice/sessions/:id/transcript` — ends the call and
 * writes its one durable record.
 *
 * The lines are client-reported (only the client heard the audio), which is
 * why the record renders as a client transcript and the server cross-checks it
 * against the usage turns it actually relayed for this session.
 */
/** Set when the app ended the call because its organisation ran out of credits. */
export const VoiceCallEndingSchema = z.literal('credits_exhausted')
export const SubmitVoiceTranscriptRequestSchema = z
  .object({
    lines: z.array(VoiceTranscriptLineSchema).max(2_000),
    durationMs: z.number().int().nonnegative(),
    endedFor: VoiceCallEndingSchema.optional(),
  })
  .strict()
export type SubmitVoiceTranscriptRequest = z.infer<typeof SubmitVoiceTranscriptRequestSchema>

export const SubmitVoiceTranscriptResponseSchema = z.object({
  messageId: z.string().uuid().nullable(),
})
export type SubmitVoiceTranscriptResponse = z.infer<typeof SubmitVoiceTranscriptResponseSchema>

/**
 * The `metadata.voiceCall` key stamped on a call-record message.
 *
 * Server-authored: a client never posts this. The admin keys its collapsed
 * call card on it, the way other metadata-rendered messages work.
 */
export const VoiceCallMessageMetadataSchema = z.object({
  voiceSessionId: z.string().uuid(),
  durationMs: z.number().int().nonnegative(),
  turnCount: z.number().int().nonnegative(),
  /** Attachment holding the full transcript, when there was one to store. */
  transcriptAttachmentId: z.string().uuid().nullable(),
  partial: z.boolean().optional(),
  endedFor: VoiceCallEndingSchema.optional(),
})
export type VoiceCallMessageMetadata = z.infer<typeof VoiceCallMessageMetadataSchema>

// Older call records predate optional compaction and partial flags.
const recordedCall = VoiceCallMessageMetadataSchema.extend({
  compacted: z.boolean().optional(),
  partial: z.boolean().optional(),
})
export const readVoiceCallRecord = (metadata: unknown) => {
  const parsed = recordedCall.safeParse((metadata as { voiceCall?: unknown } | null)?.voiceCall)
  return parsed.success ? {
    compacted: parsed.data.compacted === true,
    partial: parsed.data.partial === true,
    endedFor: parsed.data.endedFor ?? null,
    transcriptAttachmentId: parsed.data.transcriptAttachmentId,
  } : null
}

/** Body for `POST /api/v1/messaging/voice/sessions/:id/pa-send`. */
export const VoiceSendToAssistantRequestSchema = z
  .object({
    text: z.string().min(1).max(4_000),
  })
  .strict()
export type VoiceSendToAssistantRequest = z.infer<typeof VoiceSendToAssistantRequestSchema>

export const VoiceSendToAssistantResponseSchema = z.object({
  messageId: z.string().uuid(),
  rootMessageId: z.string().uuid(),
})
export type VoiceSendToAssistantResponse = z.infer<typeof VoiceSendToAssistantResponseSchema>

/**
 * Query for `GET /api/v1/messaging/voice/sessions/:id/replies`.
 *
 * `after` is the id the `pa_send` returned, not a timestamp: the client knows
 * which hand-off it is waiting on, and a clock it read itself would drift
 * against the server's. Everything the assistant said after that message —
 * whether it answered in the hand-off's reply thread or top-level in the DM —
 * is a reply to it.
 */
export const VoiceAssistantRepliesQuerySchema = z
  .object({
    after: z.string().uuid(),
  })
  .strict()
export type VoiceAssistantRepliesQuery = z.infer<typeof VoiceAssistantRepliesQuerySchema>

/** A reply the assistant produced after a `pa_send`, polled by the client. */
export const VoiceAssistantReplySchema = z.object({
  messageId: z.string().uuid(),
  text: z.string(),
  createdAt: z.string().min(1),
})
export type VoiceAssistantReply = z.infer<typeof VoiceAssistantReplySchema>

export const VoiceAssistantRepliesResponseSchema = z.object({
  replies: z.array(VoiceAssistantReplySchema),
})
export type VoiceAssistantRepliesResponse = z.infer<typeof VoiceAssistantRepliesResponseSchema>

/**
 * The credential the native layer holds during a call.
 *
 * Minted by the WebView on an ordinary session and handed to the native side,
 * which refreshes it itself — a locked phone has no foreground WebView to ask.
 * The token is returned exactly once; the server keeps only its digest.
 */
export const VoiceDeviceTokenRequestSchema = z
  .object({ installationId: z.string().uuid() })
  .strict()
export type VoiceDeviceTokenRequest = z.infer<typeof VoiceDeviceTokenRequestSchema>

export const VoiceDeviceTokenSchema = z.object({
  token: z.string().min(1),
  expiresAt: z.string().min(1),
  installationId: z.string().uuid(),
  /** When the native side should start refreshing, not when it must. */
  refreshAfter: z.string().min(1),
})
export type VoiceDeviceToken = z.infer<typeof VoiceDeviceTokenSchema>
