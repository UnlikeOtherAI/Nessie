import { deriveMemoryConsolidationInferenceOrigin, parseAndVerifyMemoryConsolidationJobPayload } from '@nessie/memory'
import { attributionFromActorContext, LedgerAttributionError } from '@nessie/runtime'
import { MemoryConsolidationSourceSchema, type RunExecuteJobPayload, type RunMemoryConsolidateJobPayload } from '@nessie/schemas'

export const buildRunMemoryConsolidationJobPayload = (
  source: RunExecuteJobPayload,
): RunMemoryConsolidateJobPayload => {
  const launch = attributionFromActorContext(source.actorContext)
  const missing = [
    !launch.userId ? 'user_id' : null,
    !launch.teamId ? 'team_id' : null,
  ].filter((field): field is string => field !== null)
  if (missing.length > 0) {
    throw new LedgerAttributionError(missing)
  }
  const immutableSource = MemoryConsolidationSourceSchema.parse({
    agentId: source.agentId,
    channelId: launch.channelId,
    organizationId: launch.organizationId,
    ...(launch.projectId ? { projectId: launch.projectId } : {}),
    taskId: source.taskId,
    teamId: launch.teamId,
    threadId: source.threadId,
    userId: launch.userId,
    ...(launch.uoaIdentity ? { uoaIdentity: launch.uoaIdentity } : {}),
  })
  const origin = deriveMemoryConsolidationInferenceOrigin({
    runId: source.runId,
    source: immutableSource,
  })

  return parseAndVerifyMemoryConsolidationJobPayload({
    origin,
    runId: source.runId,
    source: immutableSource,
    taskId: source.taskId,
  })
}

