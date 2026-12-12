import {
  OPENAI_DEFAULT_MODEL,
  type OpenAiVoiceName,
  type VoiceSeedTurn,
} from '@nessie/schemas'

import {
  LedgerVoiceError,
  postLedgerJson,
  type LedgerVoiceCallInput,
} from './ledger-client.js'

/**
 * Ledger bridge for OpenAI GPT-Live (`gpt-live-1.1`) WebRTC sessions.
 *
 * Audio flows directly between the caller's device and OpenAI over WebRTC.
 * Neither Nessie nor Ledger attaches an OpenAI sideband connection or sees raw
 * audio frames, and no OpenAI credential or client secret is ever returned to
 * the app.
 */

export const DEFAULT_OPENAI_LIVE_MODEL = OPENAI_DEFAULT_MODEL

export const resolveOpenAiVoiceModel = (env: NodeJS.ProcessEnv = process.env): string =>
  env['NESSIE_VOICE_OPENAI_MODEL']?.trim() || DEFAULT_OPENAI_LIVE_MODEL

export const isOpenAiVoiceModel = (model: string | null | undefined): boolean =>
  typeof model === 'string' && /^gpt-(?:live|realtime)/iu.test(model)

const DEFAULT_OPENAI_MAX_DURATION_SECONDS = 1_800
const GPT_LIVE_MAX_INPUT_MESSAGES = 100
const GPT_LIVE_MAX_INPUT_CHARS = 24_000

export type OpenAiToolDeclaration = {
  type: 'function'
  name: string
  description: string
  parameters: Record<string, unknown>
}

export type GptLiveInputItem = {
  type: 'message'
  role: 'user' | 'assistant'
  content: Array<{
    type: 'input_text' | 'output_text'
    text: string
  }>
}

/** Shapes recent DM history into GPT-Live's `session.input` message array (bounded to API limits). */
export const toGptLiveInput = (turns: readonly VoiceSeedTurn[]): GptLiveInputItem[] => {
  const recent = turns.slice(-GPT_LIVE_MAX_INPUT_MESSAGES)
  const selected: GptLiveInputItem[] = []
  let chars = 0
  for (let i = recent.length - 1; i >= 0; i -= 1) {
    const turn = recent[i]!
    const trimmed = turn.text.trim()
    if (!trimmed) continue
    if (chars + trimmed.length > GPT_LIVE_MAX_INPUT_CHARS && selected.length > 0) break
    chars += trimmed.length
    const isAssistant = turn.role === 'model'
    selected.unshift({
      type: 'message',
      role: isAssistant ? 'assistant' : 'user',
      content: [{ type: isAssistant ? 'output_text' : 'input_text', text: trimmed }],
    })
  }
  return selected
}

export type OpenAiLiveSessionResult = {
  sessionId: string
  providerSessionId: string
  model: string
  voice: string
  sdpAnswer: string
  expiresAt: string
  newSessionExpiresAt: string
}

export type OpenAiLiveUsageResult = {
  acceptedSequence: number
  duplicate: boolean
  complete: boolean
  confirmed: boolean
}

const parseCreatedLiveSession = (payload: unknown): OpenAiLiveSessionResult => {
  const body = (payload ?? {}) as Record<string, unknown>
  const sessionId = body['sessionId']
  const providerSessionId = body['providerSessionId']
  const model = body['model']
  const voice = body['voice']
  const sdpAnswer = body['sdpAnswer']
  const expiresAt = body['expiresAt']
  const newSessionExpiresAt = body['newSessionExpiresAt']
  if (
    typeof sessionId !== 'string' || sessionId.length === 0
    || typeof model !== 'string' || model.length === 0
    || typeof voice !== 'string' || voice.length === 0
    || typeof sdpAnswer !== 'string' || sdpAnswer.length === 0
    || typeof expiresAt !== 'string' || expiresAt.length === 0
  ) {
    throw new LedgerVoiceError(
      'VOICE_LEDGER_RESPONSE_INVALID',
      'Ledger returned an invalid OpenAI Live WebRTC session.',
    )
  }
  return {
    sessionId,
    providerSessionId: typeof providerSessionId === 'string' && providerSessionId.length > 0
      ? providerSessionId
      : sessionId,
    model,
    voice,
    sdpAnswer,
    expiresAt,
    newSessionExpiresAt: typeof newSessionExpiresAt === 'string' && newSessionExpiresAt.length > 0
      ? newSessionExpiresAt
      : expiresAt,
  }
}

export const resolveOpenAiMaxDurationSeconds = (maxDurationMs: number): number =>
  maxDurationMs > 0
    ? Math.min(1_800, Math.max(60, Math.ceil(maxDurationMs / 1000)))
    : DEFAULT_OPENAI_MAX_DURATION_SECONDS

/** Exchanges the browser WebRTC offer with OpenAI `/v1/live/sessions` through Ledger. */
export const createOpenAiLiveSession = async (
  input: LedgerVoiceCallInput & {
    callId: string
    deviceId: string
    model: string
    voice: OpenAiVoiceName
    instructions: string
    inputItems: GptLiveInputItem[]
    sdp: string
    maxDurationSeconds: number
  },
): Promise<OpenAiLiveSessionResult> => {
  const payload = await postLedgerJson({
    actorContext: input.actorContext,
    ledgerIdentity: input.ledgerIdentity,
    ...(input.env ? { env: input.env } : {}),
    ...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
    ...(input.timeoutSignalFactory ? { timeoutSignalFactory: input.timeoutSignalFactory } : {}),
    path: '/v1/voice/openai/live-sessions',
    body: {
      callId: input.callId,
      deviceId: input.deviceId,
      model: input.model,
      voice: input.voice,
      instructions: input.instructions,
      input: input.inputItems,
      offerSdp: input.sdp,
      maxDurationSeconds: input.maxDurationSeconds,
    },
    systemComponent: 'voice-call',
    acceptedStatuses: [400, 401, 402, 403, 429, 503],
    timeoutMs: 25_000,
  })
  return parseCreatedLiveSession(payload)
}

/** Relays OpenAI GPT-Live session duration (`seconds` / `standbySeconds`) and closure confirmation to Ledger. */
export const relayOpenAiLiveUsage = async (
  input: LedgerVoiceCallInput & {
    ledgerSessionId: string
    sequence: number
    seconds?: number
    standbySeconds?: number
    complete?: boolean
    confirmed?: boolean
  },
): Promise<OpenAiLiveUsageResult> => {
  const payload = await postLedgerJson({
    actorContext: input.actorContext,
    ledgerIdentity: input.ledgerIdentity,
    ...(input.env ? { env: input.env } : {}),
    ...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
    ...(input.timeoutSignalFactory ? { timeoutSignalFactory: input.timeoutSignalFactory } : {}),
    path: `/v1/voice/openai/live-sessions/${encodeURIComponent(input.ledgerSessionId)}/usage`,
    body: {
      sequence: input.sequence,
      ...(input.seconds !== undefined ? { seconds: input.seconds } : {}),
      ...(input.standbySeconds !== undefined ? { standbySeconds: input.standbySeconds } : {}),
      ...(input.complete !== undefined ? { complete: input.complete } : {}),
      ...(input.confirmed !== undefined ? { confirmed: input.confirmed } : {}),
    },
    idempotencyKey: `${input.ledgerSessionId}:${input.sequence}`,
    systemComponent: 'voice-call',
    acceptedStatuses: [409],
  })
  const body = (payload && typeof payload === 'object' && !Array.isArray(payload)
    ? payload
    : {}) as Record<string, unknown>
  if (
    !Number.isSafeInteger(body['acceptedSequence'])
    || body['acceptedSequence'] !== input.sequence
    || typeof body['duplicate'] !== 'boolean'
    || typeof body['complete'] !== 'boolean'
  ) {
    throw new LedgerVoiceError(
      'VOICE_LEDGER_RESPONSE_INVALID',
      'Ledger did not acknowledge OpenAI Live usage.',
    )
  }
  return {
    acceptedSequence: input.sequence,
    duplicate: body['duplicate'],
    complete: body['complete'],
    confirmed: body['confirmed'] === true,
  }
}

/** Best-effort server hangup for an OpenAI GPT-Live session when the app disconnects. */
export const hangupOpenAiLiveSession = async (
  input: LedgerVoiceCallInput & { ledgerSessionId: string },
): Promise<void> => {
  await postLedgerJson({
    actorContext: input.actorContext,
    ledgerIdentity: input.ledgerIdentity,
    ...(input.env ? { env: input.env } : {}),
    ...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
    ...(input.timeoutSignalFactory ? { timeoutSignalFactory: input.timeoutSignalFactory } : {}),
    path: `/v1/voice/openai/live-sessions/${encodeURIComponent(input.ledgerSessionId)}/hangup`,
    body: {},
    systemComponent: 'voice-call',
    acceptedStatuses: [404, 409, 503],
  })
}
