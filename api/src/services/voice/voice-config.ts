import {
  GEMINI_DEFAULT_MODEL,
  DEFAULT_OPENAI_VOICE_NAME,
  DEFAULT_VOICE_NAME,
  findFishLiveVoice,
  GEMINI_LIVE_VOICES,
  GPT_LIVE_VOICES,
  LEGACY_GEMINI_TO_OPENAI_VOICE,
  OpenAiVoiceNameSchema,
  VoiceNameSchema,
  type OpenAiVoiceName,
  type VoiceName,
  type VoiceProvider,
  type VoiceSessionLimits,
} from '@nessie/schemas'

export const resolveGeminiVoiceModel = (env: NodeJS.ProcessEnv = process.env): string =>
  env['NESSIE_VOICE_GEMINI_MODEL']?.trim() || GEMINI_DEFAULT_MODEL

const DEFAULT_MAX_DURATION_MS = 30 * 60_000
const DEFAULT_MAX_TOOL_CALLS = 40

export const positiveInt = (raw: string | undefined, fallback: number): number => {
  const parsed = Number(raw)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback
}

/**
 * Advisory effort targets for one call.
 *
 * Historical wire fields remain positive targets. Neither the relay nor the native
 * client refuses work or ends a call when these targets are reached.
 */
export const resolveVoiceLimits = (env: NodeJS.ProcessEnv = process.env): VoiceSessionLimits => ({
  maxDurationMs: positiveInt(env['NESSIE_VOICE_MAX_DURATION_MS'], DEFAULT_MAX_DURATION_MS),
  maxToolCalls: positiveInt(env['NESSIE_VOICE_MAX_TOOL_CALLS'], DEFAULT_MAX_TOOL_CALLS),
})

const GEMINI_VOICE_SET = new Set<string>(GEMINI_LIVE_VOICES.map((voice) => voice.name))
const OPENAI_VOICE_SET = new Set<string>(GPT_LIVE_VOICES.map((voice) => voice.name))

/**
 * Selects which live-audio provider runs a call.
 *
 * Explicit caller preference wins, then the agent's saved voice family (a Gemini
 * voice routes to `gemini-4-live`, an OpenAI voice routes to `gpt-live-1.1`),
 * and finally the deployment default. Only Fish-capable clients select Fish.
 */
export const resolveCallProvider = (input: {
  supportsFish?: boolean | undefined
  requestedProvider?: VoiceProvider | undefined
  agentVoiceName?: string | null
  env?: NodeJS.ProcessEnv
}): VoiceProvider => {
  if (input.requestedProvider) return input.requestedProvider
  if (input.supportsFish && findFishLiveVoice(input.agentVoiceName)) return 'fish'
  if (input.agentVoiceName && GEMINI_VOICE_SET.has(input.agentVoiceName)) return 'gemini'
  if (input.agentVoiceName && OPENAI_VOICE_SET.has(input.agentVoiceName)) return 'openai'
  const envDefault = (input.env ?? process.env)['NESSIE_VOICE_PROVIDER']?.trim().toLowerCase()
  if (envDefault === 'gemini' || envDefault === 'openai') return envDefault
  return input.supportsFish && (!envDefault || envDefault === 'fish') ? 'fish' : 'openai'
}

/** Resolves an agent's voice selection onto a Gemini Live voice. */
export const resolveVoiceName = (
  agentVoiceName?: string | null,
  env: NodeJS.ProcessEnv = process.env,
): VoiceName => {
  if (agentVoiceName && GEMINI_VOICE_SET.has(agentVoiceName)) {
    return agentVoiceName as VoiceName
  }
  const deploymentDefault = VoiceNameSchema.safeParse(env['NESSIE_VOICE_GEMINI_VOICE']?.trim())
  if (deploymentDefault.success && GEMINI_VOICE_SET.has(deploymentDefault.data)) {
    return deploymentDefault.data
  }
  return DEFAULT_VOICE_NAME
}

/**
 * Resolves an agent's voice selection onto an OpenAI Realtime voice.
 *
 * Legacy Gemini voice choices stored on older agents map onto matching OpenAI
 * voices so existing agent configurations work without manual migration.
 */
export const resolveOpenAiVoiceName = (
  agentVoiceName?: string | null,
  env: NodeJS.ProcessEnv = process.env,
): OpenAiVoiceName => {
  const direct = OpenAiVoiceNameSchema.safeParse(agentVoiceName)
  if (direct.success) return direct.data
  if (agentVoiceName && agentVoiceName in LEGACY_GEMINI_TO_OPENAI_VOICE) {
    return LEGACY_GEMINI_TO_OPENAI_VOICE[agentVoiceName as keyof typeof LEGACY_GEMINI_TO_OPENAI_VOICE]
  }
  const deploymentDefault = OpenAiVoiceNameSchema.safeParse(env['NESSIE_VOICE_OPENAI_VOICE']?.trim())
  return deploymentDefault.success ? deploymentDefault.data : DEFAULT_OPENAI_VOICE_NAME
}
