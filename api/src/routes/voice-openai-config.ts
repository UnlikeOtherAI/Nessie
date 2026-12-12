import type { VoiceSession } from '@prisma/client'
import {
  GEMINI_DEFAULT_MODEL,
  type AuthorizedActionContext,
  type VoiceSeedTurn,
} from '@nessie/schemas'

import { readAgentCoreForPerson } from '../services/agent-core-read.js'
import { organizationPersonNames } from '../services/organization-person-names.js'
import { toGptLiveInput } from '../services/voice/ledger-openai-live.js'
import { voiceAgentCore } from '../services/voice/voice-agent-core.js'
import {
  buildGptLiveInstructions,
  buildVoiceFunctionDeclarations,
  buildVoiceSystemInstruction,
  loadVoiceSeedTurns,
  resolveOpenAiVoiceName,
  resolveVoiceName,
  voiceToolNames,
} from '../services/voice/voice-context.js'
import {
  VoiceSessionError,
  type GeminiSessionConfig,
  type OpenAiSessionConfig,
} from '../services/voice/voice-session.js'
import { voiceSessionCatalog } from '../services/voice/voice-tools.js'

import { createKnowledgeAccess } from './knowledge-base-access.js'
import type { RouteDeps } from './types.js'

export const formatParticipantSeedTurns = (
  participantDisplayName: string | null | undefined,
  seedTurns: VoiceSeedTurn[],
): VoiceSeedTurn[] => (
  participantDisplayName
    ? [{ role: 'user', text: JSON.stringify({ participantDisplayName }) }, ...seedTurns]
    : seedTurns
)

export const resolveGeminiVoiceModel = (env: NodeJS.ProcessEnv = process.env): string =>
  env['NESSIE_VOICE_GEMINI_MODEL']?.trim() || GEMINI_DEFAULT_MODEL

const loadAgentAndChannelSeed = async (
  deps: RouteDeps,
  input: { billingContext: AuthorizedActionContext; session: VoiceSession },
) => {
  const { prisma } = deps
  const { billingContext, session } = input
  const teamId = billingContext.tenant.teamId
  if (!teamId) {
    throw new VoiceSessionError('VOICE_SESSION_TEAM_REVOKED', 'Call team is unavailable.', 403)
  }

  const [agent, channel, seedTurns, people] = await Promise.all([
    prisma.agent.findFirst({
      where: {
        id: session.agentId,
        deletedAt: null,
        OR: [{ organizationId: session.organizationId }, { organizationId: null }],
      },
      select: {
        id: true,
        name: true,
        voiceName: true,
        speakingStyle: true,
        systemPrompt: true,
        agentKind: true,
        systemManaged: true,
        visibility: true,
      },
    }),
    prisma.channel.findUnique({
      where: { id: session.channelId },
      select: { type: true, visibility: true },
    }),
    loadVoiceSeedTurns(prisma, {
      viewer: { actor: billingContext, personDisplays: deps.personDisplays },
      organizationId: session.organizationId,
      threadId: session.threadId,
      viewerUserId: session.userId,
    }),
    organizationPersonNames(
      prisma,
      {
        organizationId: session.organizationId,
        teamId,
        uoaIdentity: billingContext.actionContext.uoaIdentity,
      },
      deps.personDisplays,
    )([session.userId]),
  ])

  if (!agent || !channel) {
    throw new VoiceSessionError('VOICE_CONVERSATION_NOT_FOUND', 'Conversation not found.', 404)
  }

  const core = await voiceAgentCore(agent, () => readAgentCoreForPerson(
    deps, createKnowledgeAccess(deps), billingContext, agent.id,
  ))
  const fullSeedTurns = formatParticipantSeedTurns(people.get(session.userId), seedTurns)
  return { agent, channel, core, fullSeedTurns }
}

export const loadOpenAiRotationConfig = async (
  deps: RouteDeps,
  input: { billingContext: AuthorizedActionContext; session: VoiceSession },
): Promise<OpenAiSessionConfig> => {
  const { agent, channel, core, fullSeedTurns } = await loadAgentAndChannelSeed(deps, input)
  return {
    voice: resolveOpenAiVoiceName(agent.voiceName),
    instructions: buildGptLiveInstructions({
      agentName: agent.name,
      agentKind: agent.agentKind,
      agentVisibility: agent.visibility,
      agentSystemManaged: agent.systemManaged,
      conversationType: channel.type,
      conversationVisibility: channel.visibility,
      ...core,
    }),
    inputItems: toGptLiveInput(fullSeedTurns),
  }
}

export const loadGeminiRotationConfig = async (
  deps: RouteDeps,
  input: { billingContext: AuthorizedActionContext; session: VoiceSession },
): Promise<GeminiSessionConfig> => {
  const [{ agent, channel, core }, catalog] = await Promise.all([
    loadAgentAndChannelSeed(deps, input),
    voiceSessionCatalog(deps.prisma, input.session.id, input.session.model),
  ])
  return {
    model: input.session.model,
    voiceName: resolveVoiceName(agent.voiceName),
    systemInstruction: buildVoiceSystemInstruction({
      agentName: agent.name,
      agentKind: agent.agentKind,
      agentVisibility: agent.visibility,
      agentSystemManaged: agent.systemManaged,
      conversationType: channel.type,
      conversationVisibility: channel.visibility,
      ...core,
      toolNames: voiceToolNames(),
    }),
    functionDeclarations: catalog.functionDeclarations.length > 0
      ? catalog.functionDeclarations
      : buildVoiceFunctionDeclarations(),
    sessionDurationSeconds: 900,
  }
}
