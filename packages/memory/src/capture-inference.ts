import { requireAdmittedTeamScope, withRefreshedTeamScope } from '@nessie/db'
import type { LedgerAttribution } from '@nessie/runtime'
import type { CaptureThoughtInput, CaptureConfig } from './capture.js'
import { getEmbedding } from './embed.js'
import { extractMetadata, type ThoughtMetadata } from './extract-metadata.js'
import { extractReasoning, type ReasoningExtraction } from './extract-reasoning.js'
import { gateExtraction } from './extraction-gate.js'

// Attribution for the embedding/extraction model calls. Ordinary captures
// derive it from the memory owner/scope; durable background jobs provide an
// immutable inferenceAttribution so storage scope cannot replace billing scope.
const buildCaptureAttribution = (input: CaptureThoughtInput): LedgerAttribution =>
  input.inferenceAttribution ?? ({
    organizationId: input.organizationId,
    userId:
      input.userId
      ?? (input.ownerType === 'user' ? input.ownerId : null),
    projectId: input.projectId ?? null,
    teamId: input.teamId ?? null,
    channelId: input.channelId ?? null,
    threadId: input.threadId ?? null,
    sessionId: input.sessionId ?? null,
    taskId: input.taskId ?? null,
    runId: input.runId ?? null,
    actorId: input.actorId ?? input.ownerId,
    actorType: input.actorType ?? input.ownerType,
    agentId:
      input.agentId
      ?? input.privateToAgentId
      ?? (input.ownerType === 'agent' ? input.ownerId : null),
    agentKind: input.agentKind ?? null,
    requestId: input.requestId ?? null,
    correlationId: input.correlationId ?? null,
    systemComponent: input.systemComponent ?? 'memory-capture',
    ...(input.toolCallId ? { toolCallId: input.toolCallId } : {}),
  })

type CaptureInference = {
  embedding: number[] | null
  metadata: ThoughtMetadata | null
  reasoning: ReasoningExtraction | null
}

/** Keep model IO outside pinned transactions and re-admit the original source before writing. */
export const withCaptureInference = async <T>(
  input: CaptureThoughtInput, config: CaptureConfig, body: (result: CaptureInference) => Promise<T>,
): Promise<T> => {
  const original = requireAdmittedTeamScope()
  return withRefreshedTeamScope(original, async (admitted) => {
    const usage = buildCaptureAttribution(input)
    const embedded = getEmbedding(input.content, config.modelClient, usage).catch(() => null)
    const gate = config.decisionClient ? await gateExtraction(config.decisionClient, input.content, usage) : null
    const [embedding, metadata, reasoning] = await Promise.all([
      embedded,
      gate?.metadata ?? extractMetadata(input.content, config.modelClient, usage).catch(() => null),
      gate?.skipReasoning ? null : extractReasoning(input.content, config.modelClient, usage).catch(() => null),
    ])
    return withRefreshedTeamScope(admitted, () => body({ embedding, metadata, reasoning }))
  })
}
