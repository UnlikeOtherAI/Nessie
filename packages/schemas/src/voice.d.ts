import { z } from 'zod';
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
export declare const VoiceCapabilitySchema: z.ZodObject<{
    available: z.ZodBoolean;
}, "strip", z.ZodTypeAny, {
    available: boolean;
}, {
    available: boolean;
}>;
export type VoiceCapability = z.infer<typeof VoiceCapabilitySchema>;
export declare const VOICE_PROVIDERS: readonly ["openai", "gemini"];
export declare const VoiceProviderSchema: z.ZodEnum<["openai", "gemini"]>;
export type VoiceProvider = z.infer<typeof VoiceProviderSchema>;
export declare const OPENAI_DEFAULT_MODEL = "gpt-live-1.1";
export declare const GEMINI_DEFAULT_MODEL = "gemini-4-live";
/**
 * OpenAI GPT-Live / Realtime voices offered when configuring an agent.
 *
 * `marin` is OpenAI's default across Live and Realtime sessions.
 */
export declare const GPT_LIVE_VOICES: readonly [{
    readonly name: "marin";
    readonly description: "Natural and conversational. The default.";
}, {
    readonly name: "cedar";
    readonly description: "Calm, grounded, and steady.";
}, {
    readonly name: "pearl";
    readonly description: "Warm and natural.";
}, {
    readonly name: "quartz";
    readonly description: "Clear and natural.";
}, {
    readonly name: "ripple";
    readonly description: "Light and brisk.";
}, {
    readonly name: "halo";
    readonly description: "Measured and polite.";
}, {
    readonly name: "vesper";
    readonly description: "Calm and assured.";
}, {
    readonly name: "willow";
    readonly description: "Warm and fluent.";
}, {
    readonly name: "stone";
    readonly description: "Steady and concise.";
}, {
    readonly name: "gleam";
    readonly description: "Bright and friendly.";
}, {
    readonly name: "meridian";
    readonly description: "Balanced and articulate.";
}, {
    readonly name: "sage";
    readonly description: "Clear, measured, and thoughtful.";
}, {
    readonly name: "coral";
    readonly description: "Warm, expressive, and approachable.";
}, {
    readonly name: "ash";
    readonly description: "Direct, crisp, and focused.";
}, {
    readonly name: "verse";
    readonly description: "Bright, lively, and articulate.";
}, {
    readonly name: "ballad";
    readonly description: "Soft, gentle, and unhurried.";
}, {
    readonly name: "alloy";
    readonly description: "Neutral and even across topics.";
}, {
    readonly name: "echo";
    readonly description: "Deep, calm, and resonant.";
}, {
    readonly name: "shimmer";
    readonly description: "Light, clear, and upbeat.";
}];
export declare const OPENAI_REALTIME_VOICES: readonly [{
    readonly name: "marin";
    readonly description: "Natural and conversational. The default.";
}, {
    readonly name: "cedar";
    readonly description: "Calm, grounded, and steady.";
}, {
    readonly name: "pearl";
    readonly description: "Warm and natural.";
}, {
    readonly name: "quartz";
    readonly description: "Clear and natural.";
}, {
    readonly name: "ripple";
    readonly description: "Light and brisk.";
}, {
    readonly name: "halo";
    readonly description: "Measured and polite.";
}, {
    readonly name: "vesper";
    readonly description: "Calm and assured.";
}, {
    readonly name: "willow";
    readonly description: "Warm and fluent.";
}, {
    readonly name: "stone";
    readonly description: "Steady and concise.";
}, {
    readonly name: "gleam";
    readonly description: "Bright and friendly.";
}, {
    readonly name: "meridian";
    readonly description: "Balanced and articulate.";
}, {
    readonly name: "sage";
    readonly description: "Clear, measured, and thoughtful.";
}, {
    readonly name: "coral";
    readonly description: "Warm, expressive, and approachable.";
}, {
    readonly name: "ash";
    readonly description: "Direct, crisp, and focused.";
}, {
    readonly name: "verse";
    readonly description: "Bright, lively, and articulate.";
}, {
    readonly name: "ballad";
    readonly description: "Soft, gentle, and unhurried.";
}, {
    readonly name: "alloy";
    readonly description: "Neutral and even across topics.";
}, {
    readonly name: "echo";
    readonly description: "Deep, calm, and resonant.";
}, {
    readonly name: "shimmer";
    readonly description: "Light, clear, and upbeat.";
}];
export declare const DEFAULT_OPENAI_VOICE_NAME = "marin";
export declare const OpenAiVoiceNameSchema: z.ZodEnum<["marin", "cedar", "pearl", "quartz", "ripple", "halo", "vesper", "willow", "stone", "gleam", "meridian", "sage", "coral", "ash", "verse", "ballad", "alloy", "echo", "shimmer"]>;
export type OpenAiVoiceName = z.infer<typeof OpenAiVoiceNameSchema>;
export declare const LEGACY_GEMINI_TO_OPENAI_VOICE: Record<'Charon' | 'Puck' | 'Kore' | 'Fenrir' | 'Aoede' | 'Leda' | 'Orus' | 'Zephyr', OpenAiVoiceName>;
/**
 * Gemini Live voices (`gemini-4-live` and earlier Gemini Live models).
 */
export declare const GEMINI_LIVE_VOICES: readonly [{
    readonly name: "Charon";
    readonly description: "Low and even. The default.";
}, {
    readonly name: "Puck";
    readonly description: "Brighter and quicker.";
}, {
    readonly name: "Kore";
    readonly description: "Warm, unhurried.";
}, {
    readonly name: "Fenrir";
    readonly description: "Deep, deliberate.";
}, {
    readonly name: "Aoede";
    readonly description: "Light and airy.";
}, {
    readonly name: "Leda";
    readonly description: "Soft, close.";
}, {
    readonly name: "Orus";
    readonly description: "Firm and clear.";
}, {
    readonly name: "Zephyr";
    readonly description: "Crisp and energetic.";
}];
export declare const VOICE_NAMES: readonly ("marin" | "cedar" | "pearl" | "quartz" | "ripple" | "halo" | "vesper" | "willow" | "stone" | "gleam" | "meridian" | "sage" | "coral" | "ash" | "verse" | "ballad" | "alloy" | "echo" | "shimmer" | "Charon" | "Puck" | "Kore" | "Fenrir" | "Aoede" | "Leda" | "Orus" | "Zephyr")[];
export declare const DEFAULT_VOICE_NAME = "Charon";
/** A voice an agent may be assigned across OpenAI GPT-Live and Google Gemini Live. */
export declare const VoiceNameSchema: z.ZodEnum<["marin", "cedar", "pearl", "quartz", "ripple", "halo", "vesper", "willow", "stone", "gleam", "meridian", "sage", "coral", "ash", "verse", "ballad", "alloy", "echo", "shimmer", "Charon", "Puck", "Kore", "Fenrir", "Aoede", "Leda", "Orus", "Zephyr"]>;
export type VoiceName = z.infer<typeof VoiceNameSchema>;
export declare const VoiceOptionSchema: z.ZodObject<{
    name: z.ZodEnum<["marin", "cedar", "pearl", "quartz", "ripple", "halo", "vesper", "willow", "stone", "gleam", "meridian", "sage", "coral", "ash", "verse", "ballad", "alloy", "echo", "shimmer", "Charon", "Puck", "Kore", "Fenrir", "Aoede", "Leda", "Orus", "Zephyr"]>;
    description: z.ZodString;
}, "strip", z.ZodTypeAny, {
    name: "marin" | "cedar" | "pearl" | "quartz" | "ripple" | "halo" | "vesper" | "willow" | "stone" | "gleam" | "meridian" | "sage" | "coral" | "ash" | "verse" | "ballad" | "alloy" | "echo" | "shimmer" | "Charon" | "Puck" | "Kore" | "Fenrir" | "Aoede" | "Leda" | "Orus" | "Zephyr";
    description: string;
}, {
    name: "marin" | "cedar" | "pearl" | "quartz" | "ripple" | "halo" | "vesper" | "willow" | "stone" | "gleam" | "meridian" | "sage" | "coral" | "ash" | "verse" | "ballad" | "alloy" | "echo" | "shimmer" | "Charon" | "Puck" | "Kore" | "Fenrir" | "Aoede" | "Leda" | "Orus" | "Zephyr";
    description: string;
}>;
export type VoiceOption = z.infer<typeof VoiceOptionSchema>;
/**
 * One tool call the model made, dispatched server-side.
 *
 * `providerCallId` is Gemini's own id for the call and is the idempotency
 * key: a retry replays the stored result, and a replay carrying different
 * arguments is refused rather than served from cache.
 */
export declare const VoiceToolCallRequestSchema: z.ZodObject<{
    providerCallId: z.ZodString;
    name: z.ZodString;
    args: z.ZodRecord<z.ZodString, z.ZodUnknown>;
}, "strict", z.ZodTypeAny, {
    name: string;
    providerCallId: string;
    args: Record<string, unknown>;
}, {
    name: string;
    providerCallId: string;
    args: Record<string, unknown>;
}>;
export type VoiceToolCallRequest = z.infer<typeof VoiceToolCallRequestSchema>;
export declare const VoiceToolCallResponseSchema: z.ZodObject<{
    /** Handed back to the model verbatim as the function response. */
    result: z.ZodRecord<z.ZodString, z.ZodUnknown>;
    /** True when this was a retry answered from the stored result. */
    replayed: z.ZodBoolean;
    /** A provider-setup adapter, kept out of the model-visible function result. */
    catalog: z.ZodOptional<z.ZodObject<{
        revision: z.ZodString;
        sequence: z.ZodNumber;
        functionDeclarations: z.ZodArray<z.ZodRecord<z.ZodString, z.ZodUnknown>, "many">;
    }, "strip", z.ZodTypeAny, {
        revision: string;
        sequence: number;
        functionDeclarations: Record<string, unknown>[];
    }, {
        revision: string;
        sequence: number;
        functionDeclarations: Record<string, unknown>[];
    }>>;
}, "strip", z.ZodTypeAny, {
    result: Record<string, unknown>;
    replayed: boolean;
    catalog?: {
        revision: string;
        sequence: number;
        functionDeclarations: Record<string, unknown>[];
    } | undefined;
}, {
    result: Record<string, unknown>;
    replayed: boolean;
    catalog?: {
        revision: string;
        sequence: number;
        functionDeclarations: Record<string, unknown>[];
    } | undefined;
}>;
export type VoiceToolCallResponse = z.infer<typeof VoiceToolCallResponseSchema>;
export declare const VoiceInstallationPlatformSchema: z.ZodEnum<["web", "ios", "android"]>;
export type VoiceInstallationPlatform = z.infer<typeof VoiceInstallationPlatformSchema>;
/**
 * Body for `POST /api/voice/installations` — registers this browser or app.
 *
 * Deliberately carries no client-chosen identifier: Ledger reserves budget per
 * device slot, so a client that could name its own device could mint unlimited
 * slots. The id in the response is server-minted, and per-user caps are
 * enforced against it.
 */
export declare const RegisterVoiceInstallationRequestSchema: z.ZodObject<{
    platform: z.ZodEnum<["web", "ios", "android"]>;
    label: z.ZodOptional<z.ZodString>;
}, "strict", z.ZodTypeAny, {
    platform: "web" | "ios" | "android";
    label?: string | undefined;
}, {
    platform: "web" | "ios" | "android";
    label?: string | undefined;
}>;
export type RegisterVoiceInstallationRequest = z.infer<typeof RegisterVoiceInstallationRequestSchema>;
export declare const VoiceInstallationRecordSchema: z.ZodObject<{
    id: z.ZodString;
    platform: z.ZodEnum<["web", "ios", "android"]>;
    label: z.ZodOptional<z.ZodString>;
    lastSeenAt: z.ZodString;
    createdAt: z.ZodString;
}, "strip", z.ZodTypeAny, {
    id: string;
    platform: "web" | "ios" | "android";
    lastSeenAt: string;
    createdAt: string;
    label?: string | undefined;
}, {
    id: string;
    platform: "web" | "ios" | "android";
    lastSeenAt: string;
    createdAt: string;
    label?: string | undefined;
}>;
export type VoiceInstallationRecord = z.infer<typeof VoiceInstallationRecordSchema>;
/** Body for `POST /api/voice/sessions` — starts one call. */
export declare const StartVoiceSessionRequestSchema: z.ZodEffects<z.ZodObject<{
    installationId: z.ZodString;
    agentId: z.ZodOptional<z.ZodString>;
    threadId: z.ZodOptional<z.ZodString>;
    provider: z.ZodOptional<z.ZodEnum<["openai", "gemini"]>>;
    sdp: z.ZodOptional<z.ZodString>;
}, "strict", z.ZodTypeAny, {
    installationId: string;
    provider?: "openai" | "gemini" | undefined;
    agentId?: string | undefined;
    threadId?: string | undefined;
    sdp?: string | undefined;
}, {
    installationId: string;
    provider?: "openai" | "gemini" | undefined;
    agentId?: string | undefined;
    threadId?: string | undefined;
    sdp?: string | undefined;
}>, {
    installationId: string;
    provider?: "openai" | "gemini" | undefined;
    agentId?: string | undefined;
    threadId?: string | undefined;
    sdp?: string | undefined;
}, {
    installationId: string;
    provider?: "openai" | "gemini" | undefined;
    agentId?: string | undefined;
    threadId?: string | undefined;
    sdp?: string | undefined;
}>;
export type StartVoiceSessionRequest = z.infer<typeof StartVoiceSessionRequestSchema>;
/**
 * One short dictation request. The client owns no provider setting: it sends
 * only fixed-format PCM and a structural browser locale; Nessie and Ledger set
 * the Google recognition configuration.
 */
export declare const VoiceDictationRequestSchema: z.ZodObject<{
    idempotencyKey: z.ZodString;
    audioBase64: z.ZodString;
    locale: z.ZodOptional<z.ZodString>;
}, "strict", z.ZodTypeAny, {
    idempotencyKey: string;
    audioBase64: string;
    locale?: string | undefined;
}, {
    idempotencyKey: string;
    audioBase64: string;
    locale?: string | undefined;
}>;
export type VoiceDictationRequest = z.infer<typeof VoiceDictationRequestSchema>;
export declare const VoiceDictationResponseSchema: z.ZodObject<{
    transcript: z.ZodString;
}, "strip", z.ZodTypeAny, {
    transcript: string;
}, {
    transcript: string;
}>;
export type VoiceDictationResponse = z.infer<typeof VoiceDictationResponseSchema>;
/**
 * One seeded conversation turn.
 *
 * `model` is Gemini's name for the assistant role. Seeded history is sent as
 * role-bearing turns rather than folded into the system instruction, so
 * nothing anyone typed in the DM is promoted to instruction authority.
 */
export declare const VoiceSeedTurnSchema: z.ZodObject<{
    role: z.ZodEnum<["user", "model"]>;
    text: z.ZodString;
}, "strip", z.ZodTypeAny, {
    role: "user" | "model";
    text: string;
}, {
    role: "user" | "model";
    text: string;
}>;
export type VoiceSeedTurn = z.infer<typeof VoiceSeedTurnSchema>;
/** Server-enforced ceilings for one call. */
export declare const VoiceSessionLimitsSchema: z.ZodObject<{
    maxDurationMs: z.ZodNumber;
    maxToolCalls: z.ZodNumber;
}, "strip", z.ZodTypeAny, {
    maxToolCalls: number;
    maxDurationMs: number;
}, {
    maxToolCalls: number;
    maxDurationMs: number;
}>;
export type VoiceSessionLimits = z.infer<typeof VoiceSessionLimitsSchema>;
/**
 * Which live transport runs this voice session.
 *
 * `openai-webrtc` uses a Ledger-minted single-use intermediary token (`ovt1_...`)
 * redeemed for a WebRTC SDP answer while Ledger's sideband meters provider usage;
 * `gemini-websocket` preserves the legacy Gemini BidiGenerateContent path.
 */
export declare const VoiceSessionTransportSchema: z.ZodEnum<["openai-webrtc", "gemini-websocket"]>;
export type VoiceSessionTransport = z.infer<typeof VoiceSessionTransportSchema>;
/**
 * Everything a client needs to open and run one call.
 *
 * For OpenAI GPT-Live WebRTC (`openai-webrtc`), Nessie/Ledger exchanges the
 * browser's SDP offer via `POST /v1/live/sessions` and returns `sdpAnswer`
 * with NO OpenAI credential (`accessToken: ''`).
 * For Gemini Live WebSocket (`gemini-websocket`), `accessToken` is Google's
 * ephemeral `uses: 1` `auth_tokens/...` credential locked to model and config.
 */
export declare const VoiceSessionCredentialSchema: z.ZodObject<{
    voiceSessionId: z.ZodString;
    ledgerSessionId: z.ZodString;
    provider: z.ZodDefault<z.ZodEnum<["openai", "gemini"]>>;
    transport: z.ZodDefault<z.ZodEnum<["openai-webrtc", "gemini-websocket"]>>;
    accessToken: z.ZodString;
    websocketUrl: z.ZodString;
    sdpAnswer: z.ZodOptional<z.ZodString>;
    streamPath: z.ZodDefault<z.ZodString>;
    model: z.ZodString;
    /** When the credential/session expires; client rotates before this. */
    expiresAt: z.ZodString;
    /** The new-session window — Ledger allows ~45 seconds. */
    newSessionExpiresAt: z.ZodString;
    voiceName: z.ZodString;
    systemInstruction: z.ZodString;
    seedTurns: z.ZodArray<z.ZodObject<{
        role: z.ZodEnum<["user", "model"]>;
        text: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        role: "user" | "model";
        text: string;
    }, {
        role: "user" | "model";
        text: string;
    }>, "many">;
    functionDeclarations: z.ZodArray<z.ZodRecord<z.ZodString, z.ZodUnknown>, "many">;
    catalogRevision: z.ZodString;
    catalogSequence: z.ZodNumber;
    limits: z.ZodObject<{
        maxDurationMs: z.ZodNumber;
        maxToolCalls: z.ZodNumber;
    }, "strip", z.ZodTypeAny, {
        maxToolCalls: number;
        maxDurationMs: number;
    }, {
        maxToolCalls: number;
        maxDurationMs: number;
    }>;
    channelId: z.ZodString;
    threadId: z.ZodString;
    agentId: z.ZodString;
    agentName: z.ZodString;
}, "strip", z.ZodTypeAny, {
    provider: "openai" | "gemini";
    agentId: string;
    channelId: string;
    functionDeclarations: Record<string, unknown>[];
    threadId: string;
    model: string;
    voiceSessionId: string;
    ledgerSessionId: string;
    transport: "openai-webrtc" | "gemini-websocket";
    accessToken: string;
    websocketUrl: string;
    streamPath: string;
    expiresAt: string;
    newSessionExpiresAt: string;
    voiceName: string;
    systemInstruction: string;
    seedTurns: {
        role: "user" | "model";
        text: string;
    }[];
    catalogRevision: string;
    catalogSequence: number;
    limits: {
        maxToolCalls: number;
        maxDurationMs: number;
    };
    agentName: string;
    sdpAnswer?: string | undefined;
}, {
    agentId: string;
    channelId: string;
    functionDeclarations: Record<string, unknown>[];
    threadId: string;
    model: string;
    voiceSessionId: string;
    ledgerSessionId: string;
    accessToken: string;
    websocketUrl: string;
    expiresAt: string;
    newSessionExpiresAt: string;
    voiceName: string;
    systemInstruction: string;
    seedTurns: {
        role: "user" | "model";
        text: string;
    }[];
    catalogRevision: string;
    catalogSequence: number;
    limits: {
        maxToolCalls: number;
        maxDurationMs: number;
    };
    agentName: string;
    provider?: "openai" | "gemini" | undefined;
    transport?: "openai-webrtc" | "gemini-websocket" | undefined;
    sdpAnswer?: string | undefined;
    streamPath?: string | undefined;
}>;
export type VoiceSessionCredential = z.infer<typeof VoiceSessionCredentialSchema>;
/**
 * Credential-only payload for `POST /api/voice/sessions/:id/rotate`.
 *
 * Rotation replaces the provider credential or WebRTC session for the *same* call:
 * the voice session id, its seeded context, and its transcript slot all survive.
 */
export declare const RotateVoiceSessionRequestSchema: z.ZodObject<{
    sdp: z.ZodOptional<z.ZodString>;
}, "strict", z.ZodTypeAny, {
    sdp?: string | undefined;
}, {
    sdp?: string | undefined;
}>;
export type RotateVoiceSessionRequest = z.infer<typeof RotateVoiceSessionRequestSchema>;
export declare const VoiceSessionRotationSchema: z.ZodObject<Pick<{
    voiceSessionId: z.ZodString;
    ledgerSessionId: z.ZodString;
    provider: z.ZodDefault<z.ZodEnum<["openai", "gemini"]>>;
    transport: z.ZodDefault<z.ZodEnum<["openai-webrtc", "gemini-websocket"]>>;
    accessToken: z.ZodString;
    websocketUrl: z.ZodString;
    sdpAnswer: z.ZodOptional<z.ZodString>;
    streamPath: z.ZodDefault<z.ZodString>;
    model: z.ZodString;
    /** When the credential/session expires; client rotates before this. */
    expiresAt: z.ZodString;
    /** The new-session window — Ledger allows ~45 seconds. */
    newSessionExpiresAt: z.ZodString;
    voiceName: z.ZodString;
    systemInstruction: z.ZodString;
    seedTurns: z.ZodArray<z.ZodObject<{
        role: z.ZodEnum<["user", "model"]>;
        text: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        role: "user" | "model";
        text: string;
    }, {
        role: "user" | "model";
        text: string;
    }>, "many">;
    functionDeclarations: z.ZodArray<z.ZodRecord<z.ZodString, z.ZodUnknown>, "many">;
    catalogRevision: z.ZodString;
    catalogSequence: z.ZodNumber;
    limits: z.ZodObject<{
        maxDurationMs: z.ZodNumber;
        maxToolCalls: z.ZodNumber;
    }, "strip", z.ZodTypeAny, {
        maxToolCalls: number;
        maxDurationMs: number;
    }, {
        maxToolCalls: number;
        maxDurationMs: number;
    }>;
    channelId: z.ZodString;
    threadId: z.ZodString;
    agentId: z.ZodString;
    agentName: z.ZodString;
}, "provider" | "model" | "voiceSessionId" | "ledgerSessionId" | "transport" | "accessToken" | "websocketUrl" | "sdpAnswer" | "streamPath" | "expiresAt" | "newSessionExpiresAt"> & {
    catalogRevision: z.ZodString;
    catalogSequence: z.ZodNumber;
    functionDeclarations: z.ZodArray<z.ZodRecord<z.ZodString, z.ZodUnknown>, "many">;
}, "strip", z.ZodTypeAny, {
    provider: "openai" | "gemini";
    functionDeclarations: Record<string, unknown>[];
    model: string;
    voiceSessionId: string;
    ledgerSessionId: string;
    transport: "openai-webrtc" | "gemini-websocket";
    accessToken: string;
    websocketUrl: string;
    streamPath: string;
    expiresAt: string;
    newSessionExpiresAt: string;
    catalogRevision: string;
    catalogSequence: number;
    sdpAnswer?: string | undefined;
}, {
    functionDeclarations: Record<string, unknown>[];
    model: string;
    voiceSessionId: string;
    ledgerSessionId: string;
    accessToken: string;
    websocketUrl: string;
    expiresAt: string;
    newSessionExpiresAt: string;
    catalogRevision: string;
    catalogSequence: number;
    provider?: "openai" | "gemini" | undefined;
    transport?: "openai-webrtc" | "gemini-websocket" | undefined;
    sdpAnswer?: string | undefined;
    streamPath?: string | undefined;
}>;
export type VoiceSessionRotation = z.infer<typeof VoiceSessionRotationSchema>;
/** Body for `POST /api/voice/sessions/:id/webrtc` — exchanges a browser SDP offer on an active OpenAI session. */
export declare const ConnectVoiceWebrtcRequestSchema: z.ZodObject<{
    sdp: z.ZodString;
}, "strict", z.ZodTypeAny, {
    sdp: string;
}, {
    sdp: string;
}>;
export type ConnectVoiceWebrtcRequest = z.infer<typeof ConnectVoiceWebrtcRequestSchema>;
export declare const ConnectVoiceWebrtcResponseSchema: z.ZodObject<{
    sdp: z.ZodString;
}, "strip", z.ZodTypeAny, {
    sdp: string;
}, {
    sdp: string;
}>;
export type ConnectVoiceWebrtcResponse = z.infer<typeof ConnectVoiceWebrtcResponseSchema>;
/**
 * One turn's usage, relayed verbatim to Ledger.
 *
 * Gemini re-bills the accumulated context on every turn, so each report is a
 * cumulative snapshot rather than a delta — the field names mirror Google's
 * `usageMetadata` so nothing is reinterpreted on the way through.
 */
export declare const VoiceUsageSnapshotSchema: z.ZodObject<{
    promptTokens: z.ZodNumber;
    cachedPromptTokens: z.ZodNumber;
    responseTokens: z.ZodNumber;
    toolUsePromptTokens: z.ZodNumber;
    thoughtTokens: z.ZodNumber;
    totalTokens: z.ZodNumber;
    inputModalities: z.ZodRecord<z.ZodString, z.ZodNumber>;
    cachedModalities: z.ZodRecord<z.ZodString, z.ZodNumber>;
    outputModalities: z.ZodRecord<z.ZodString, z.ZodNumber>;
    toolUsePromptModalities: z.ZodRecord<z.ZodString, z.ZodNumber>;
}, "strip", z.ZodTypeAny, {
    promptTokens: number;
    cachedPromptTokens: number;
    responseTokens: number;
    toolUsePromptTokens: number;
    thoughtTokens: number;
    totalTokens: number;
    inputModalities: Record<string, number>;
    cachedModalities: Record<string, number>;
    outputModalities: Record<string, number>;
    toolUsePromptModalities: Record<string, number>;
}, {
    promptTokens: number;
    cachedPromptTokens: number;
    responseTokens: number;
    toolUsePromptTokens: number;
    thoughtTokens: number;
    totalTokens: number;
    inputModalities: Record<string, number>;
    cachedModalities: Record<string, number>;
    outputModalities: Record<string, number>;
    toolUsePromptModalities: Record<string, number>;
}>;
export type VoiceUsageSnapshot = z.infer<typeof VoiceUsageSnapshotSchema>;
/** Body for `POST /api/voice/sessions/:id/usage`. */
export declare const ReportVoiceUsageRequestSchema: z.ZodObject<{
    sequence: z.ZodNumber;
    ledgerSessionId: z.ZodOptional<z.ZodString>;
    model: z.ZodString;
    usage: z.ZodNullable<z.ZodObject<{
        promptTokens: z.ZodNumber;
        cachedPromptTokens: z.ZodNumber;
        responseTokens: z.ZodNumber;
        toolUsePromptTokens: z.ZodNumber;
        thoughtTokens: z.ZodNumber;
        totalTokens: z.ZodNumber;
        inputModalities: z.ZodRecord<z.ZodString, z.ZodNumber>;
        cachedModalities: z.ZodRecord<z.ZodString, z.ZodNumber>;
        outputModalities: z.ZodRecord<z.ZodString, z.ZodNumber>;
        toolUsePromptModalities: z.ZodRecord<z.ZodString, z.ZodNumber>;
    }, "strip", z.ZodTypeAny, {
        promptTokens: number;
        cachedPromptTokens: number;
        responseTokens: number;
        toolUsePromptTokens: number;
        thoughtTokens: number;
        totalTokens: number;
        inputModalities: Record<string, number>;
        cachedModalities: Record<string, number>;
        outputModalities: Record<string, number>;
        toolUsePromptModalities: Record<string, number>;
    }, {
        promptTokens: number;
        cachedPromptTokens: number;
        responseTokens: number;
        toolUsePromptTokens: number;
        thoughtTokens: number;
        totalTokens: number;
        inputModalities: Record<string, number>;
        cachedModalities: Record<string, number>;
        outputModalities: Record<string, number>;
        toolUsePromptModalities: Record<string, number>;
    }>>;
    complete: z.ZodOptional<z.ZodBoolean>;
}, "strict", z.ZodTypeAny, {
    sequence: number;
    model: string;
    usage: {
        promptTokens: number;
        cachedPromptTokens: number;
        responseTokens: number;
        toolUsePromptTokens: number;
        thoughtTokens: number;
        totalTokens: number;
        inputModalities: Record<string, number>;
        cachedModalities: Record<string, number>;
        outputModalities: Record<string, number>;
        toolUsePromptModalities: Record<string, number>;
    } | null;
    ledgerSessionId?: string | undefined;
    complete?: boolean | undefined;
}, {
    sequence: number;
    model: string;
    usage: {
        promptTokens: number;
        cachedPromptTokens: number;
        responseTokens: number;
        toolUsePromptTokens: number;
        thoughtTokens: number;
        totalTokens: number;
        inputModalities: Record<string, number>;
        cachedModalities: Record<string, number>;
        outputModalities: Record<string, number>;
        toolUsePromptModalities: Record<string, number>;
    } | null;
    ledgerSessionId?: string | undefined;
    complete?: boolean | undefined;
}>;
export type ReportVoiceUsageRequest = z.infer<typeof ReportVoiceUsageRequestSchema>;
export declare const ReportVoiceUsageResponseSchema: z.ZodObject<{
    acceptedSequence: z.ZodNumber;
    duplicate: z.ZodBoolean;
    complete: z.ZodBoolean;
}, "strip", z.ZodTypeAny, {
    complete: boolean;
    acceptedSequence: number;
    duplicate: boolean;
}, {
    complete: boolean;
    acceptedSequence: number;
    duplicate: boolean;
}>;
export type ReportVoiceUsageResponse = z.infer<typeof ReportVoiceUsageResponseSchema>;
/** One spoken line, as the client heard it. */
export declare const VoiceTranscriptLineSchema: z.ZodObject<{
    speaker: z.ZodEnum<["user", "assistant"]>;
    text: z.ZodString;
    /** Milliseconds since the call started. */
    atMs: z.ZodNumber;
}, "strip", z.ZodTypeAny, {
    text: string;
    speaker: "user" | "assistant";
    atMs: number;
}, {
    text: string;
    speaker: "user" | "assistant";
    atMs: number;
}>;
export type VoiceTranscriptLine = z.infer<typeof VoiceTranscriptLineSchema>;
/**
 * Body for `POST /api/voice/sessions/:id/transcript` — ends the call and
 * writes its one durable record.
 *
 * The lines are client-reported (only the client heard the audio), which is
 * why the record renders as a client transcript and the server cross-checks it
 * against the usage turns it actually relayed for this session.
 */
export declare const SubmitVoiceTranscriptRequestSchema: z.ZodObject<{
    lines: z.ZodArray<z.ZodObject<{
        speaker: z.ZodEnum<["user", "assistant"]>;
        text: z.ZodString;
        /** Milliseconds since the call started. */
        atMs: z.ZodNumber;
    }, "strip", z.ZodTypeAny, {
        text: string;
        speaker: "user" | "assistant";
        atMs: number;
    }, {
        text: string;
        speaker: "user" | "assistant";
        atMs: number;
    }>, "many">;
    durationMs: z.ZodNumber;
}, "strict", z.ZodTypeAny, {
    lines: {
        text: string;
        speaker: "user" | "assistant";
        atMs: number;
    }[];
    durationMs: number;
}, {
    lines: {
        text: string;
        speaker: "user" | "assistant";
        atMs: number;
    }[];
    durationMs: number;
}>;
export type SubmitVoiceTranscriptRequest = z.infer<typeof SubmitVoiceTranscriptRequestSchema>;
export declare const SubmitVoiceTranscriptResponseSchema: z.ZodObject<{
    messageId: z.ZodNullable<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    messageId: string | null;
}, {
    messageId: string | null;
}>;
export type SubmitVoiceTranscriptResponse = z.infer<typeof SubmitVoiceTranscriptResponseSchema>;
/**
 * The `metadata.voiceCall` key stamped on a call-record message.
 *
 * Server-authored: a client never posts this. The admin keys its collapsed
 * call card on it, the way other metadata-rendered messages work.
 */
export declare const VoiceCallMessageMetadataSchema: z.ZodObject<{
    voiceSessionId: z.ZodString;
    durationMs: z.ZodNumber;
    turnCount: z.ZodNumber;
    /** Attachment holding the full transcript, when there was one to store. */
    transcriptAttachmentId: z.ZodNullable<z.ZodString>;
    partial: z.ZodOptional<z.ZodBoolean>;
}, "strip", z.ZodTypeAny, {
    voiceSessionId: string;
    durationMs: number;
    turnCount: number;
    transcriptAttachmentId: string | null;
    partial?: boolean | undefined;
}, {
    voiceSessionId: string;
    durationMs: number;
    turnCount: number;
    transcriptAttachmentId: string | null;
    partial?: boolean | undefined;
}>;
export type VoiceCallMessageMetadata = z.infer<typeof VoiceCallMessageMetadataSchema>;
export declare const readVoiceCallRecord: (metadata: unknown) => {
    compacted: boolean;
    partial: boolean;
    transcriptAttachmentId: string | null;
} | null;
/** Body for `POST /api/voice/sessions/:id/pa-send`. */
export declare const VoiceSendToAssistantRequestSchema: z.ZodObject<{
    text: z.ZodString;
}, "strict", z.ZodTypeAny, {
    text: string;
}, {
    text: string;
}>;
export type VoiceSendToAssistantRequest = z.infer<typeof VoiceSendToAssistantRequestSchema>;
export declare const VoiceSendToAssistantResponseSchema: z.ZodObject<{
    messageId: z.ZodString;
    rootMessageId: z.ZodString;
}, "strip", z.ZodTypeAny, {
    messageId: string;
    rootMessageId: string;
}, {
    messageId: string;
    rootMessageId: string;
}>;
export type VoiceSendToAssistantResponse = z.infer<typeof VoiceSendToAssistantResponseSchema>;
/**
 * Query for `GET /api/voice/sessions/:id/replies`.
 *
 * `after` is the id the `pa_send` returned, not a timestamp: the client knows
 * which hand-off it is waiting on, and a clock it read itself would drift
 * against the server's. Everything the assistant said after that message —
 * whether it answered in the hand-off's reply thread or top-level in the DM —
 * is a reply to it.
 */
export declare const VoiceAssistantRepliesQuerySchema: z.ZodObject<{
    after: z.ZodString;
}, "strict", z.ZodTypeAny, {
    after: string;
}, {
    after: string;
}>;
export type VoiceAssistantRepliesQuery = z.infer<typeof VoiceAssistantRepliesQuerySchema>;
/** A reply the assistant produced after a `pa_send`, polled by the client. */
export declare const VoiceAssistantReplySchema: z.ZodObject<{
    messageId: z.ZodString;
    text: z.ZodString;
    createdAt: z.ZodString;
}, "strip", z.ZodTypeAny, {
    createdAt: string;
    text: string;
    messageId: string;
}, {
    createdAt: string;
    text: string;
    messageId: string;
}>;
export type VoiceAssistantReply = z.infer<typeof VoiceAssistantReplySchema>;
export declare const VoiceAssistantRepliesResponseSchema: z.ZodObject<{
    replies: z.ZodArray<z.ZodObject<{
        messageId: z.ZodString;
        text: z.ZodString;
        createdAt: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        createdAt: string;
        text: string;
        messageId: string;
    }, {
        createdAt: string;
        text: string;
        messageId: string;
    }>, "many">;
}, "strip", z.ZodTypeAny, {
    replies: {
        createdAt: string;
        text: string;
        messageId: string;
    }[];
}, {
    replies: {
        createdAt: string;
        text: string;
        messageId: string;
    }[];
}>;
export type VoiceAssistantRepliesResponse = z.infer<typeof VoiceAssistantRepliesResponseSchema>;
/**
 * The credential the native layer holds during a call.
 *
 * Minted by the WebView on an ordinary session and handed to the native side,
 * which refreshes it itself — a locked phone has no foreground WebView to ask.
 * The token is returned exactly once; the server keeps only its digest.
 */
export declare const VoiceDeviceTokenRequestSchema: z.ZodObject<{
    installationId: z.ZodString;
}, "strict", z.ZodTypeAny, {
    installationId: string;
}, {
    installationId: string;
}>;
export type VoiceDeviceTokenRequest = z.infer<typeof VoiceDeviceTokenRequestSchema>;
export declare const VoiceDeviceTokenSchema: z.ZodObject<{
    token: z.ZodString;
    expiresAt: z.ZodString;
    installationId: z.ZodString;
    /** When the native side should start refreshing, not when it must. */
    refreshAfter: z.ZodString;
}, "strip", z.ZodTypeAny, {
    installationId: string;
    expiresAt: string;
    token: string;
    refreshAfter: string;
}, {
    installationId: string;
    expiresAt: string;
    token: string;
    refreshAfter: string;
}>;
export type VoiceDeviceToken = z.infer<typeof VoiceDeviceTokenSchema>;
