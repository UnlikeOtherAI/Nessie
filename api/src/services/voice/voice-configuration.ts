import {
  DEFAULT_VOICE_NAME,
  VoiceNameSchema,
  type VoiceName,
  type VoiceSessionLimits,
} from '@nessie/schemas'

const DEFAULT_MAX_DURATION_MS = 30 * 60_000
const DEFAULT_MAX_TOOL_CALLS = 40

const positiveInt = (raw: string | undefined, fallback: number): number => {
  const parsed = Number(raw)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback
}

/** Advisory targets persisted on a session; neither relay nor client enforces them. */
export const resolveVoiceLimits = (env: NodeJS.ProcessEnv = process.env): VoiceSessionLimits => ({
  maxDurationMs: positiveInt(env['NESSIE_VOICE_MAX_DURATION_MS'], DEFAULT_MAX_DURATION_MS),
  maxToolCalls: positiveInt(env['NESSIE_VOICE_MAX_TOOL_CALLS'], DEFAULT_MAX_TOOL_CALLS),
})

/** The agent choice wins; the validated deployment default is the fallback. */
export const resolveVoiceName = (
  agentVoiceName?: string | null,
  env: NodeJS.ProcessEnv = process.env,
): VoiceName => {
  const agentChoice = VoiceNameSchema.safeParse(agentVoiceName)
  if (agentChoice.success) return agentChoice.data
  const deploymentDefault = VoiceNameSchema.safeParse(env['NESSIE_VOICE_GEMINI_VOICE']?.trim())
  return deploymentDefault.success ? deploymentDefault.data : DEFAULT_VOICE_NAME
}
