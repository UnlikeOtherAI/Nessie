import { agentCoreTokenBudget, type CanonicalAgentCore } from '@nessie/knowledge'
import { VoiceSessionError } from './voice-session.js'

export const voiceAgentCore = async (
  agent: { systemManaged: boolean; speakingStyle?: string | null; systemPrompt?: string | null },
  read: () => Promise<CanonicalAgentCore | 'denied' | null>,
) => {
  if (!agent.systemManaged) {
    const core = await read()
    if (core === 'denied' || (core && (core.documents.length !== 2 || core.estimatedTokens > agentCoreTokenBudget()))) {
      throw new VoiceSessionError('VOICE_AGENT_CORE_UNAVAILABLE', 'Agent instructions are unavailable.', 403)
    }
    if (core) return { agentSystemPrompt: core.systemPrompt, agentSpeakingStyle: core.speakingStyle }
  }
  return { agentSystemPrompt: agent.systemPrompt ?? null, agentSpeakingStyle: agent.speakingStyle ?? null }
}
