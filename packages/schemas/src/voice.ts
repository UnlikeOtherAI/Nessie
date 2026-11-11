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

/**
 * The voices an agent can be given.
 *
 * A curated constant rather than a lookup, because Google publishes no API
 * that enumerates Gemini Live's prebuilt voices — the Live documentation
 * lists them as fixed names, and `models.get` does not return them. Routing
 * the question through Ledger would only put the same hardcoded list one hop
 * further away. Which voices to *offer* is a product choice regardless.
 *
 * `description` is what a person choosing one needs: what it sounds like.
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

export const VOICE_NAMES = GEMINI_LIVE_VOICES.map((voice) => voice.name)
export const DEFAULT_VOICE_NAME = 'Charon'

/** The voices Gemini Live accepts in `setup`; native calls only speak these. */
export const GeminiVoiceNameSchema = z.enum([
  'Charon', 'Puck', 'Kore', 'Fenrir', 'Aoede', 'Leda', 'Orus', 'Zephyr',
])
export type GeminiVoiceName = z.infer<typeof GeminiVoiceNameSchema>

/**
 * xAI Grok voices for in-app calls, on Ledger's audited `grok-voice-3.0`.
 * Choosing one runs the agent's browser calls through Nessie's server-owned
 * Ledger session instead of Gemini Live; native calls keep Gemini. Ledger's
 * discovery decides whether a team may use them, so the picker offers them
 * only when it lists this model.
 */
export const GROK_CALL_MODEL = 'grok-voice-3.0'
export const GROK_CALL_VOICES = [
  { name: 'Eve', providerVoice: 'eve', description: 'Energetic and upbeat.' },
  { name: 'Ara', providerVoice: 'ara', description: 'Warm and friendly.' },
  { name: 'Leo', providerVoice: 'leo', description: 'Authoritative and strong.' },
  { name: 'Rex', providerVoice: 'rex', description: 'Confident and clear.' },
  { name: 'Sal', providerVoice: 'sal', description: 'Smooth and balanced.' },
] as const
export const GrokVoiceNameSchema = z.enum(['Eve', 'Ara', 'Leo', 'Rex', 'Sal'])
export type GrokVoiceName = z.infer<typeof GrokVoiceNameSchema>

/** A voice an agent may be assigned. Validated against the curated sets. */
export const VoiceNameSchema = z.enum([...GeminiVoiceNameSchema.options, ...GrokVoiceNameSchema.options])
export type VoiceName = z.infer<typeof VoiceNameSchema>

/** The Grok voice an agent's in-app calls use, or null for Gemini Live. */
export const grokCallVoice = (voiceName: string | null | undefined) => {
  const parsed = GrokVoiceNameSchema.safeParse(voiceName)
  return parsed.success ? GROK_CALL_VOICES.find(voice => voice.name === parsed.data) ?? null : null
}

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
 * Body for `POST /api/voice/installations` — registers this browser or app.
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

/** Body for `POST /api/voice/sessions` — starts one call. */
export const StartVoiceSessionRequestSchema = z
  .object({
    installationId: z.string().uuid(),
    agentId: z.string().uuid().optional(),
    threadId: z.string().uuid().optional(),
    /** This client can stream call audio through Nessie (a browser can; native cannot yet). */
    serverMedia: z.literal(true).optional(),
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
 * Everything a client needs to open and run one call.
 *
 * `accessToken` is Google's one-use ephemeral credential (an `auth_tokens/…`
 * name), valid for a single new session started within seconds and expiring
 * within the half hour. It is the only credential a client ever holds.
 */
export const VoiceSessionCredentialSchema = z.object({
  voiceSessionId: z.string().uuid(),
  ledgerSessionId: z.string().min(1),
  accessToken: z.string().min(1),
  websocketUrl: z.string().url(),
  model: z.string().min(1),
  /** When the credential dies; the client rotates before this. */
  expiresAt: z.string().min(1),
  /** The socket must be opened before this — Ledger allows ~45 seconds. */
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
 * Credential-only payload for `POST /api/voice/sessions/:id/rotate`.
 *
 * Rotation replaces the Google credential for the *same* call: the voice
 * session id, its seeded context, and its transcript slot all survive. A
 * rotation that minted a new voice session would split the usage relay and
 * double the transcript.
 */
export const VoiceSessionRotationSchema = VoiceSessionCredentialSchema.pick({
  accessToken: true,
  expiresAt: true,
  model: true,
  newSessionExpiresAt: true,
  voiceSessionId: true,
  ledgerSessionId: true,
  websocketUrl: true,
}).extend({
  catalogRevision: z.string(),
  catalogSequence: z.number().int().nonnegative(),
  functionDeclarations: z.array(z.record(z.string(), z.unknown())),
})
export type VoiceSessionRotation = z.infer<typeof VoiceSessionRotationSchema>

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

/** Body for `POST /api/voice/sessions/:id/usage`. */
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
 * Body for `POST /api/voice/sessions/:id/transcript` — ends the call and
 * writes its one durable record.
 *
 * The lines are client-reported (only the client heard the audio), which is
 * why the record renders as a client transcript and the server cross-checks it
 * against the usage turns it actually relayed for this session.
 */
export const SubmitVoiceTranscriptRequestSchema = z
  .object({
    lines: z.array(VoiceTranscriptLineSchema).max(2_000),
    durationMs: z.number().int().nonnegative(),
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
})
export type VoiceCallMessageMetadata = z.infer<typeof VoiceCallMessageMetadataSchema>

/** Body for `POST /api/voice/sessions/:id/pa-send`. */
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
 * Query for `GET /api/voice/sessions/:id/replies`.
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
