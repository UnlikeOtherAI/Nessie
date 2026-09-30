import type {
  ConsolidationCandidateExtractor,
  ConsolidationExtractionInput,
} from '@nessie/memory'
import { completeLedgerAttribution } from '@nessie/runtime'
import {
  parseAgentId,
  parseChannelId,
  parseOrganizationId,
  parseProjectId,
  parseTaskId,
  parseTeamId,
  parseThreadId,
  parseUserId,
  type AuthorizedActionContext,
  type MemoryConsolidationInferenceOrigin,
} from '@nessie/schemas'

import { createMemoryUtilityInference, type MemoryInferenceDeps } from './memory-inference.js'
export const MEMORY_EXTRACTION_MAX_OUTPUT_TOKENS = 1_000

const actorContextFor = (
  origin: MemoryConsolidationInferenceOrigin,
): AuthorizedActionContext => ({
  actor: {
    actorId: origin.agentId,
    actorType: 'agent',
    roles: ['system'],
  },
  actionContext: {
    agentId: parseAgentId(origin.agentId),
    channelId: parseChannelId(origin.channelId),
    correlationId: origin.requestId,
    effectiveUserId: parseUserId(origin.userId),
    purpose: 'memory.consolidation.extract',
    requestId: origin.requestId,
    taskId: parseTaskId(origin.taskId),
    teamId: parseTeamId(origin.teamId),
    threadId: parseThreadId(origin.threadId),
    ...(origin.uoaIdentity ? { uoaIdentity: origin.uoaIdentity } : {}),
  },
  tenant: {
    channelId: parseChannelId(origin.channelId),
    organizationId: parseOrganizationId(origin.organizationId),
    ...(origin.projectId ? { projectId: parseProjectId(origin.projectId) } : {}),
    teamId: parseTeamId(origin.teamId),
  },
})

const extractionPrompt = (input: ConsolidationExtractionInput): string => JSON.stringify({
  instruction: [
    'Return JSON only.',
    'Extract durable facts, preferences, constraints, reasons, and intentions worth remembering.',
    'Judge meaning in the language used. Do not translate or romanize content.',
    'Every candidate must cite only message ids from the supplied messages.',
    'Return no candidate when the conversation contains nothing durable.',
  ].join(' '),
  limits: {
    candidates: 4,
    contentCharacters: 320,
    sourceMessageIdsPerCandidate: 12,
  },
  outputSchema: {
    candidates: [{
      content: 'string',
      importance: 'number from 0 to 1',
      memoryCategory: 'intent | reason | constraint | preference | fact',
      sourceMessageIds: ['message uuid'],
    }],
  },
  messages: input.messages,
})

export const createMemoryCandidateExtractor = (
  deps: MemoryInferenceDeps,
  input: { origin: MemoryConsolidationInferenceOrigin },
): ConsolidationCandidateExtractor => async (extraction) => {
  const infer = createMemoryUtilityInference(deps, {
    actorContext: actorContextFor(input.origin), attribution: completeLedgerAttribution(input.origin),
  })
  const result = await infer({
    messages: [{ content: extractionPrompt(extraction), role: 'user' }],
    maxOutputTokens: MEMORY_EXTRACTION_MAX_OUTPUT_TOKENS,
  })
  return JSON.parse(result.outputText)
}
